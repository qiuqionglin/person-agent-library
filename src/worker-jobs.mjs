// Device credentials are separate from browser sessions and from Agent access tokens.
// This queue delivers bounded, side-effect-free document processing jobs at most once.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';
import { db, tables } from './store.mjs';
import { HttpError, assert, randToken, sha256, uid } from './util.mjs';
import { wakeWorker, dropWorkerChannel, workerChannelState } from './worker-channel-signals.mjs';

const MINUTE = 60_000;
const ONLINE = 45_000;
const RUN_LIMIT = 2 * MINUTE;
const QUEUE_LIMIT = 15 * MINUTE;
const RETENTION = 24 * 60 * MINUTE;
const MAX_OUTPUT = 1024 * 1024;
const TOOL_ID = /^[a-z][a-z0-9_.-]{0,63}$/i;
const FILE_NAME = /^[a-z0-9][a-z0-9_.-]{0,119}$/i;
const FORMATS = new Set(['text/plain','text/csv','application/json','application/octet-stream','image/svg+xml','image/png','application/pdf']);
const TEXT_INPUT_FORMATS = new Set(['text/plain','text/csv','application/json']);
const MAX_INPUT = 32 * 1024;
const TRANSFER = 'artifact/transfer';
const CODEX_TEXT = 'codex.text';
const PLIST_TOOL = 'macos:plutil';
const MCP_QUERY_ID = /^mcp:[a-z][a-z0-9_-]{0,39}$/;
let connection;

async function database() {
  if (connection) return connection;
  const { DatabaseSync } = await import('node:sqlite').catch(() => {
    throw new HttpError(503, '设备任务需要支持 node:sqlite 的 Node.js 运行环境');
  });
  if (connection) return connection;
  const file = path.join(config.dataDir, 'worker-jobs.sqlite');
  fs.closeSync(fs.openSync(file, 'a', 0o600));
  const sql = new DatabaseSync(file);
  try {
    sql.exec(`
      PRAGMA busy_timeout=3000;
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS workers(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, agent_id TEXT NOT NULL,
        token_hash TEXT UNIQUE, created INTEGER NOT NULL, revoked INTEGER,
        seen INTEGER NOT NULL DEFAULT 0, tools TEXT NOT NULL DEFAULT '[]'
      );
      CREATE TABLE IF NOT EXISTS jobs(
        id TEXT PRIMARY KEY, worker_id TEXT NOT NULL REFERENCES workers(id), agent_id TEXT NOT NULL,
        request_id TEXT NOT NULL, request_hash TEXT NOT NULL, tool_id TEXT NOT NULL,
        args TEXT NOT NULL, input TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL,
        updated INTEGER NOT NULL, output TEXT, error TEXT, result_hash TEXT,
        UNIQUE(agent_id,request_id)
      );
      CREATE INDEX IF NOT EXISTS jobs_worker_state ON jobs(worker_id,state,created);
      CREATE INDEX IF NOT EXISTS jobs_record_order ON jobs(updated DESC,id DESC);
      CREATE TABLE IF NOT EXISTS job_input_artifacts(
        task_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
        source_task_id TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS worker_inventory(
        worker_id TEXT PRIMARY KEY REFERENCES workers(id) ON DELETE CASCADE, inventory TEXT NOT NULL
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS worker_features(
        worker_id TEXT PRIMARY KEY REFERENCES workers(id) ON DELETE CASCADE,
        accept_transfer INTEGER NOT NULL DEFAULT 0, codex_text INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS job_transfers(
        task_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
        source_task_id TEXT NOT NULL, dispatched_output TEXT
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS job_events(
        task_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        sequence INTEGER NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL,
        kind TEXT NOT NULL, PRIMARY KEY(task_id,sequence)
      ) WITHOUT ROWID;
      -- Old releases stored only the latest state. Expose that single observation honestly.
      INSERT INTO job_events(task_id,sequence,state,at,kind)
        SELECT j.id,1,j.state,j.updated,'snapshot' FROM jobs j
        WHERE NOT EXISTS (SELECT 1 FROM job_events e WHERE e.task_id=j.id);
      CREATE TRIGGER IF NOT EXISTS jobs_on_create AFTER INSERT ON jobs BEGIN
        INSERT INTO job_events VALUES(NEW.id,1,NEW.state,NEW.created,'transition');
      END;
      CREATE TRIGGER IF NOT EXISTS jobs_on_state AFTER UPDATE OF state ON jobs
      WHEN NEW.state <> OLD.state BEGIN
        INSERT INTO job_events(task_id,sequence,state,at,kind)
          SELECT NEW.id,coalesce(max(sequence),0)+1,NEW.state,NEW.updated,'transition'
          FROM job_events WHERE task_id=NEW.id;
      END;
      COMMIT;
    `);
    connection = sql;
    return sql;
  } catch (error) {
    sql.close();
    throw error;
  }
}

function atomic(sql, action) {
  sql.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    sql.exec('COMMIT');
    return result;
  } catch (error) {
    sql.exec('ROLLBACK');
    throw error;
  }
}

function sweep(sql, now) {
  // A lost receipt after dispatch can mean that the file was already published.
  sql.prepare("UPDATE jobs SET state='unconfirmed',error='收件设备的落盘回执尚未核实',updated=? WHERE state='running' AND tool_id=? AND updated<=?")
    .run(now,TRANSFER,now-RUN_LIMIT);
  sql.prepare(`UPDATE jobs SET state='expired',input='',
    error=CASE WHEN state='cancelling' THEN '设备未在期限内确认停止' ELSE '任务超时' END,updated=?
    WHERE (state='queued' AND created<=?) OR (state IN ('running','cancelling') AND updated<=?)`)
    .run(now, now - QUEUE_LIMIT, now - RUN_LIMIT);
  sql.prepare("DELETE FROM jobs WHERE state NOT IN ('queued','running','cancelling') AND updated<=?").run(now - RETENTION);
  sql.prepare('DELETE FROM workers WHERE revoked IS NOT NULL AND revoked<=? AND NOT EXISTS (SELECT 1 FROM jobs WHERE worker_id=workers.id)').run(now - RETENTION);
}

function activeAgent(id) {
  return typeof id === 'string' && db.db[tables.AGENTS].some(a => a.id === id);
}

function boundedText(value, bytes) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= bytes && !/[\u0000-\u001f\u007f]/.test(value);
}

function validTools(tools) {
  assert(Array.isArray(tools) && tools.length<=81,400,'设备工具清单无效');
  const ids = new Set();
  let queries=0,wasi=0;
  return tools.map(tool => {
    assert(tool && boundedText(tool.id,64) && !ids.has(tool.id),400,'工具标识无效或重复');
    let provider;
    if (MCP_QUERY_ID.test(tool.id)) {
      assert(tool.provider==='local-mcp' && ++queries<=16,400,'本机 MCP 查询无效或过多');
      provider='local-mcp';
    } else if (tool.id===PLIST_TOOL) {
      assert(tool.provider==='macos-plutil',400,'原生工具来源无效');
      provider='macos-plutil';
    } else {
      assert(TOOL_ID.test(tool.id) && tool.id!==CODEX_TEXT && (tool.provider===undefined || tool.provider==='wasi') && ++wasi<=64,400,'工具来源或标识无效');
    }
    assert(boundedText(tool.description,512),400,'工具说明无效');
    ids.add(tool.id);
    return {id:tool.id,description:tool.description,...(provider?{provider}:{})};
  });
}

function validateInventory(value) {
  if (value===undefined || value===null) return null;
  assert(value && !Array.isArray(value) && typeof value==='object' && Object.keys(value).every(k=>k==='applications'||k==='services'),400,'设备资源信息无效');
  const clean={};
  for(const [key,max] of [['applications',128],['services',64]]) {
    const entries=value[key];
    assert(Array.isArray(entries) && entries.length<=max && entries.every(v=>typeof v==='string' && boundedText(v,96) && v===v.trim() &&
      /^[\p{L}\p{M}\p{N} _().+&'-]+$/u.test(v)),400,'设备资源名称无效或过多');
    clean[key]=[...new Set(entries)].sort();
  }
  return JSON.stringify(clean);
}

function publicDevice(row) {
  const online = row.revoked == null && row.seen > Date.now() - ONLINE;
  return { id: row.id, name: row.name, online, channel: online ? (workerChannelState(row.id) ? 'wss' : 'https') : null, transfer_supported: !!row.transfer_supported, codex_text: !!row.codex_text, tools: JSON.parse(row.tools),
    ...(row.inventory && row.revoked==null ? {inventory:JSON.parse(row.inventory)} : {}) };
}

export async function listWorkers() {
  const sql = await database();
  return { devices: sql.prepare('SELECT id,name,agent_id,seen,revoked,tools,(SELECT accept_transfer FROM worker_features r WHERE r.worker_id=workers.id) AS transfer_supported,(SELECT codex_text FROM worker_features r WHERE r.worker_id=workers.id) AS codex_text,(SELECT inventory FROM worker_inventory r WHERE r.worker_id=workers.id) AS inventory FROM workers ORDER BY created,id').all().map(row => ({
    ...publicDevice(row), agent_id: row.agent_id, last_seen: row.seen || null, revoked: row.revoked != null,
  })) };
}

export async function createWorker(name, agentId) {
  assert(boundedText(name, 120) && name.trim().length, 400, '请填写设备名称');
  assert(activeAgent(agentId), 400, 'Agent 不存在');
  const sql = await database();
  return atomic(sql, () => {
    const now = Date.now();
    sweep(sql, now);
    assert(sql.prepare('SELECT count(*) AS n FROM workers WHERE revoked IS NULL').get().n < 32, 429, '已达到设备数量上限');
    const id = uid('worker');
    const token = 'rwd_' + randToken(32);
    sql.prepare('INSERT INTO workers(id,name,agent_id,token_hash,created) VALUES (?,?,?,?,?)')
      .run(id, name.trim(), agentId, sha256(token), now);
    return { id, token };
  });
}

export async function revokeWorker(id) {
  const sql = await database();
  const result = atomic(sql, () => {
    assert(sql.prepare('SELECT id FROM workers WHERE id=?').get(id), 404, '设备不存在');
    const now = Date.now();
    sql.prepare("UPDATE workers SET revoked=coalesce(revoked,?),token_hash=NULL,tools='[]' WHERE id=?").run(now, id);
    sql.prepare("UPDATE jobs SET state='expired',input='',error='设备已撤销',updated=? WHERE worker_id=? AND state IN ('queued','running','cancelling')").run(now, id);
    return { ok: true };
  });
  dropWorkerChannel(id);
  return result;
}

function requireCredential(credential) {
  assert(typeof credential === 'string' && credential.length === 54 &&
    /^Bearer rwd_[a-zA-Z0-9_-]{43}$/i.test(credential) && credential.slice(7, 11) === 'rwd_', 401, '设备凭据无效');
}

function authorizedWorker(sql, credential) {
  requireCredential(credential);
  const row = sql.prepare('SELECT id,agent_id FROM workers WHERE token_hash=? AND revoked IS NULL')
    .get(sha256(credential.slice(7)));
  assert(row && activeAgent(row.agent_id), 401, '设备凭据无效');
  return row;
}

// Bound repeated failed lookups without sharing a throttle with owner sign-in.
const failedAuth = new Map();

export async function authenticateWorker(credential, source = '') {
  requireCredential(credential);
  // Anonymous requests cannot create new storage in an unconfigured instance.
  assert(connection || fs.existsSync(path.join(config.dataDir,'worker-jobs.sqlite')), 401, '设备凭据无效');
  const ip = String(source).slice(0, 64);
  const now = Date.now();
  const bucket = failedAuth.get(ip);
  assert(!bucket || bucket.until <= now || bucket.count < 90, 429, '设备认证过于频繁，请稍后重试');
  try {
    return authorizedWorker(await database(), credential);
  } catch (error) {
    if (error.status === 401) {
      if (bucket && bucket.until > now) bucket.count++;
      else {
        if (failedAuth.size >= 1024) failedAuth.delete(failedAuth.keys().next().value);
        failedAuth.set(ip,{count:1,until:now+MINUTE});
      }
    }
    throw error;
  }
}

export async function listDeviceTools(agentId) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  const sql = await database();
  return { devices: sql.prepare('SELECT id,name,seen,revoked,tools,(SELECT accept_transfer FROM worker_features r WHERE r.worker_id=workers.id) AS transfer_supported,(SELECT codex_text FROM worker_features r WHERE r.worker_id=workers.id) AS codex_text,(SELECT inventory FROM worker_inventory r WHERE r.worker_id=workers.id) AS inventory FROM workers WHERE agent_id=? AND revoked IS NULL ORDER BY created,id')
    .all(agentId).map(publicDevice) };
}

function resultView(row) {
  const result = { task_id: row.id, state: row.state };
  if (row.output) result.output = JSON.parse(row.output);
  if (row.output && row.tool_id===TRANSFER) result.delivery = {device_id:row.worker_id,inbox_path:row.id+'/'+result.output.filename};
  if (row.error) result.error = row.error;
  return result;
}

function sourceArtifact(sql, agentId, sourceId) {
  const source = sql.prepare(`SELECT j.worker_id,j.state,j.output FROM jobs j JOIN workers w ON w.id=j.worker_id
    WHERE j.id=? AND j.agent_id=? AND w.agent_id=? AND w.revoked IS NULL`).get(sourceId,agentId,agentId);
  assert(source,404,'输入产物不存在');
  assert(source.state === 'succeeded' && source.output,409,'输入产物尚不可用');
  return {workerId:source.worker_id, output:JSON.parse(source.output)};
}

function referencedInput(sql, agentId, sourceId) {
  const {output} = sourceArtifact(sql,agentId,sourceId);
  assert(TEXT_INPUT_FORMATS.has(output.mime_type),415,'输入产物须为纯文本、CSV 或 JSON');
  assert(output.data_base64.length <= 4 * Math.ceil(MAX_INPUT / 3),413,'输入产物超过 32 KiB');
  const bytes = Buffer.from(output.data_base64,'base64');
  assert(bytes.length <= MAX_INPUT,413,'输入产物超过 32 KiB');
  let value;
  try { value = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); }
  catch { throw new HttpError(400,'输入产物须为有效 UTF-8 文本'); }
  assert(!value.includes('\0'),400,'输入产物含有空字符');
  return value;
}

function checkQueueCapacity(sql, deviceId) {
  assert(sql.prepare("SELECT count(*) AS n FROM jobs WHERE worker_id=? AND state IN ('queued','running','cancelling')").get(deviceId).n < 8,429,'设备队列已满');
  assert(sql.prepare('SELECT count(*) AS n FROM jobs').get().n < 256,429,'设备任务存储已满，请稍后重试');
}

export async function submitArtifactTransfer(agentId, request) {
  assert(activeAgent(agentId),403,'无权使用设备');
  const {source_task_id:sourceId, target, idempotency_key:key} = request || {};
  const deviceId = target?.device_id;
  assert(boundedText(sourceId,100) && boundedText(deviceId,100) && boundedText(key,128) && /^[a-zA-Z0-9_.:-]+$/.test(key),400,'传输参数无效');
  assert(Object.keys(target).length===1 && Object.keys(request).every(k=>['source_task_id','target','idempotency_key'].includes(k)),400,'传输目标只接受设备 ID');
  const digest = sha256(JSON.stringify([TRANSFER,sourceId,deviceId]));
  const sql = await database();
  const result = atomic(sql,()=>{
    const now=Date.now();
    sweep(sql,now);
    const device=sql.prepare('SELECT seen FROM workers WHERE id=? AND agent_id=? AND revoked IS NULL').get(deviceId,agentId);
    assert(device,404,'设备不存在');
    const prior=sql.prepare('SELECT id,state,request_hash FROM jobs WHERE agent_id=? AND request_id=?').get(agentId,key);
    if (prior) {
      assert(prior.request_hash===digest,409,'相同请求标识对应不同参数');
      return {task_id:prior.id,state:prior.state};
    }
    assert(device.seen>now-ONLINE && sql.prepare('SELECT 1 FROM worker_features WHERE worker_id=? AND accept_transfer=1').get(deviceId),409,'目标设备离线或尚未提供收件箱');
    const source=sourceArtifact(sql,agentId,sourceId);
    assert(source.workerId!==deviceId,400,'请选择其他收件设备');
    checkQueueCapacity(sql,deviceId);
    const id=uid('job');
    sql.prepare("INSERT INTO jobs(id,worker_id,agent_id,request_id,request_hash,tool_id,args,input,state,created,updated) VALUES(?,?,?,?,?,?,'[]','','queued',?,?)")
      .run(id,deviceId,agentId,key,digest,TRANSFER,now,now);
    sql.prepare('INSERT INTO job_transfers(task_id,source_task_id) VALUES(?,?)').run(id,sourceId);
    return {task_id:id,state:'queued'};
  });
  if (result.state==='queued') wakeWorker(deviceId);
  return result;
}

export async function submitDeviceJob(agentId, request, {codexText=false} = {}) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  assert(request && typeof request === 'object' && !Array.isArray(request), 400, '任务参数无效');
  const { device_id, tool_id, args = [], input = '', request_id, input_task_id } = request;
  const hasReference = Object.hasOwn(request,'input_task_id');
  assert((tool_id===CODEX_TEXT)===codexText,400,'请通过专用的文本委派接口提交');
  if (codexText) assert(!hasReference && Array.isArray(args) && args.length===1 &&
    ['summary','action_items'].includes(args[0]) && typeof input==='string' && Buffer.byteLength(input)<=8192,400,'文本委派参数无效');
  assert(boundedText(device_id, 100) && boundedText(tool_id,64) && (TOOL_ID.test(tool_id) || tool_id===PLIST_TOOL || MCP_QUERY_ID.test(tool_id)), 400, '任务目标无效');
  assert(boundedText(request_id,128) && /^[a-zA-Z0-9_.:-]{1,128}$/.test(request_id), 400, '请求标识无效');
  assert(Array.isArray(args) && args.length <= 16 && args.every(arg => boundedText(arg,256)), 400, '工具参数无效');
  if (MCP_QUERY_ID.test(tool_id)) {
    assert(args.length===0 && input==='' && !hasReference && Object.keys(request).every(k=>['device_id','tool_id','request_id','args','input'].includes(k)),400,'本机固定查询不接收远端输入或参数');
  }
  if (tool_id===PLIST_TOOL) assert(args.length===0 || (args.length===1 && ['xml1','binary1'].includes(args[0])),400,'属性列表格式须为 xml1 或 binary1。');
  if (hasReference) {
    assert(!Object.hasOwn(request,'input') && boundedText(input_task_id,100),400,'请选择文本输入或有效的输入产物任务 ID');
  } else {
    assert(typeof input === 'string' && !input.includes('\0') && Buffer.byteLength(input) <= MAX_INPUT, 400, '输入须为最多 32 KiB 的文本');
  }
  // Keep the original inline request digest. A reference is tied to an immutable source job,
  // so a retry can find its existing receipt even if that source has since expired.
  const digest = sha256(JSON.stringify([device_id,tool_id,args,hasReference ? {input_task_id} : input]));
  const sql = await database();
  const result = atomic(sql, () => {
    const now = Date.now();
    sweep(sql, now);
    const device = sql.prepare('SELECT seen,tools FROM workers WHERE id=? AND agent_id=? AND revoked IS NULL').get(device_id,agentId);
    assert(device, 404, '设备不存在');
    const prior = sql.prepare('SELECT id,state,request_hash FROM jobs WHERE agent_id=? AND request_id=?').get(agentId,request_id);
    if (prior) {
      assert(prior.request_hash === digest, 409, '相同请求标识对应不同参数');
      return { task_id: prior.id, state: prior.state };
    }
    assert(device.seen > now - ONLINE, 409, '设备离线');
    if (codexText) assert(sql.prepare('SELECT 1 FROM worker_features WHERE worker_id=? AND codex_text=1').get(device_id),409,'设备未提供文本委派');
    else assert(JSON.parse(device.tools).some(tool => tool.id === tool_id), 404, '设备工具不存在');
    if (hasReference) referencedInput(sql,agentId,input_task_id);
    checkQueueCapacity(sql,device_id);
    const id = uid('job');
    sql.prepare("INSERT INTO jobs(id,worker_id,agent_id,request_id,request_hash,tool_id,args,input,state,created,updated) VALUES (?,?,?,?,?,?,?,?,'queued',?,?)")
      .run(id, device_id, agentId, request_id, digest, tool_id, JSON.stringify(args), input, now, now);
    if (hasReference) sql.prepare('INSERT INTO job_input_artifacts(task_id,source_task_id) VALUES(?,?)').run(id,input_task_id);
    return { task_id: id, state: 'queued' };
  });
  if (result.state === 'queued') wakeWorker(device_id);
  return result;
}

export async function getDeviceJob(agentId, taskId) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  assert(boundedText(taskId,100), 400, '任务标识无效');
  const sql = await database();
  return atomic(sql, () => {
    sweep(sql, Date.now());
    const row = sql.prepare('SELECT j.id,j.worker_id,j.tool_id,j.state,j.output,j.error FROM jobs j JOIN workers w ON w.id=j.worker_id WHERE j.id=? AND j.agent_id=? AND w.revoked IS NULL').get(taskId,agentId);
    assert(row, 404, '任务不存在');
    return resultView(row);
  });
}

// Public event cursors are local to one job. Statements in the same transaction see the
// same lifecycle state, last event and artifact metadata, even while a Worker reconnects.
export async function observeDeviceJob(agentId, taskId, after = 0) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  return observeJob(await database(),taskId,after,'j.agent_id',agentId);
}

export async function observeWorkerTask(workerId, taskId, after = 0) {
  assert(boundedText(workerId,100),400,'设备标识无效');
  return observeJob(await database(),taskId,after,'w.id',workerId);
}

function observeJob(sql, taskId, after, binding, subject) {
  assert(boundedText(taskId,100), 400, '任务标识无效');
  assert(Number.isSafeInteger(after) && after >= 0, 400, '事件游标无效');
  return atomic(sql, () => {
    sweep(sql, Date.now());
    const job = sql.prepare(`SELECT j.worker_id,j.tool_id,j.state,j.error,
        json_extract(j.output,'$.filename') AS filename, json_extract(j.output,'$.mime_type') AS mime_type,
        json_extract(j.output,'$.sha256') AS sha256,
        length(json_extract(j.output,'$.data_base64')) AS encoded_length,
        substr(json_extract(j.output,'$.data_base64'),-2) AS tail
      FROM jobs j JOIN workers w ON w.id=j.worker_id
      WHERE j.id=? AND ${binding}=? AND w.revoked IS NULL`).get(taskId,subject);
    assert(job, 404, '任务不存在');
    const last = sql.prepare('SELECT max(sequence) AS sequence FROM job_events WHERE task_id=?').get(taskId);
    assert(after <= last.sequence, 400, '事件游标超出此任务范围');
    const rows = sql.prepare('SELECT sequence,state,at,kind FROM job_events WHERE task_id=? AND sequence>? ORDER BY sequence LIMIT 64').all(taskId,after);
    const events = rows.map(e => ({...e, at:new Date(e.at).toISOString()}));
    const result = {task_id:taskId,state:job.state,events,next_cursor:events.at(-1)?.sequence ?? after};
    if (job.filename) {
      const size = 3 * (job.encoded_length / 4) - (job.tail.match(/=/g) || []).length;
      result.output = {filename:job.filename,mime_type:job.mime_type,sha256:job.sha256,size_bytes:size};
      if (job.tool_id===TRANSFER) result.delivery={device_id:job.worker_id,inbox_path:taskId+'/'+job.filename};
    }
    if (job.error) result.error = job.error;
    return result;
  });
}

function interruptJob(sql, taskId, binding, subject) {
  assert(boundedText(taskId,100), 400, '任务标识无效');
  return atomic(sql, () => {
    const now = Date.now();
    sweep(sql, now);
    const job = sql.prepare(`SELECT j.state,j.tool_id FROM jobs j JOIN workers w ON w.id=j.worker_id
      WHERE j.id=? AND ${binding}=? AND w.revoked IS NULL`).get(taskId,subject);
    assert(job,404,'任务不存在');
    assert(!(job.tool_id===TRANSFER && job.state==='running'),409,'文件已交付目标设备，请通过任务回执核对落盘状态');
    const next = {queued:'cancelled',running:'cancelling'}[job.state];
    if (next) sql.prepare("UPDATE jobs SET state=?,input='',updated=? WHERE id=?").run(next,now,taskId);
    return {task_id:taskId,state:next || job.state};
  });
}

export async function interruptDeviceJob(agentId, taskId) {
  assert(activeAgent(agentId),403,'无权使用设备');
  return interruptJob(await database(),taskId,'j.agent_id',agentId);
}

export async function interruptWorkerTask(workerId, taskId) {
  assert(boundedText(workerId,100),400,'设备标识无效');
  return interruptJob(await database(),taskId,'w.id',workerId);
}

export async function workerTaskControl(credential, taskId) {
  assert(boundedText(taskId,100),400,'任务标识无效');
  const sql = await database();
  return atomic(sql, () => {
    const device = authorizedWorker(sql, credential);
    sweep(sql, Date.now());
    const job = sql.prepare('SELECT state FROM jobs WHERE id=? AND worker_id=?').get(taskId,device.id);
    assert(job && job.state !== 'queued',404,'没有此设备已领取的任务');
    return {cancel:job.state !== 'running'};
  });
}

export async function pollWorker(credential, tools, controlSupported = false, transferSupported = false, codexTextSupported = false, inventory) {
  const catalog = validTools(tools);
  const names = validateInventory(inventory);
  const sql = await database();
  return atomic(sql, () => {
    const device = authorizedWorker(sql, credential);
    const now = Date.now();
    sweep(sql, now);
    if (names!==null) sql.prepare(`INSERT INTO worker_inventory(worker_id,inventory) VALUES(?,?)
      ON CONFLICT(worker_id) DO UPDATE SET inventory=excluded.inventory WHERE inventory<>excluded.inventory`).run(device.id,names);
    else sql.prepare('DELETE FROM worker_inventory WHERE worker_id=?').run(device.id);
    sql.prepare('UPDATE workers SET seen=?,tools=? WHERE id=?').run(now, JSON.stringify(catalog), device.id);
    sql.prepare(`INSERT INTO worker_features(worker_id,accept_transfer,codex_text) VALUES(?,?,?)
      ON CONFLICT(worker_id) DO UPDATE SET accept_transfer=excluded.accept_transfer,codex_text=excluded.codex_text`)
      .run(device.id,Number(transferSupported===true),Number(codexTextSupported===true));
    if (sql.prepare("SELECT id FROM jobs WHERE worker_id=? AND state IN ('running','cancelling')").get(device.id)) return { job: null };
    const rows = sql.prepare(`SELECT j.id,j.tool_id,j.args,j.input,r.source_task_id FROM jobs j
      LEFT JOIN job_input_artifacts r ON r.task_id=j.id
      WHERE j.worker_id=? AND j.state='queued' ORDER BY j.created,j.id`).all(device.id);
    for (const row of rows) {
      if (row.tool_id===TRANSFER) {
        const transfer=sql.prepare('SELECT source_task_id FROM job_transfers WHERE task_id=?').get(row.id);
        let artifact;
        try {
          assert(transferSupported && transfer,409,'设备不支持文件传输');
          artifact=sourceArtifact(sql,device.agent_id,transfer.source_task_id).output;
        } catch (error) {
          if (!(error instanceof HttpError)) throw error;
          sql.prepare("UPDATE jobs SET state='failed',error='来源文件已失效或设备不支持传输',updated=? WHERE id=?").run(now,row.id);
          continue;
        }
        sql.prepare('UPDATE job_transfers SET dispatched_output=? WHERE task_id=?').run(JSON.stringify(artifact),row.id);
        sql.prepare("UPDATE jobs SET state='running',updated=? WHERE id=?").run(now,row.id);
        return {job:{task_id:row.id,kind:'artifact.transfer',artifact}};
      }
      if (row.tool_id===CODEX_TEXT ? !codexTextSupported : !catalog.some(tool => tool.id === row.tool_id)) {
        sql.prepare("UPDATE jobs SET state='failed',error='设备已移除此工具',input='',updated=? WHERE id=?").run(now,row.id);
        continue;
      }
      let input = row.input;
      if (row.source_task_id) {
        try { input = referencedInput(sql,device.agent_id,row.source_task_id); }
        catch (error) {
          if (!(error instanceof HttpError)) throw error;
          sql.prepare("UPDATE jobs SET state='failed',input='',error='输入产物已不可用',updated=? WHERE id=?").run(now,row.id);
          continue;
        }
      }
      // A lost poll response must not lead to a second execution.
      sql.prepare("UPDATE jobs SET state='running',input='',updated=? WHERE id=?").run(now,row.id);
      const job = {task_id:row.id, tool_id:row.tool_id, args:JSON.parse(row.args), input};
      if (controlSupported) job.control = true;
      if (row.tool_id===CODEX_TEXT) job.codex_text = true;
      return { job };
    }
    return { job: null };
  });
}

function validateOutput(output) {
  assert(output && boundedText(output.filename,120) && FILE_NAME.test(output.filename), 400, '文件名无效');
  assert(FORMATS.has(output.mime_type), 400, '文件类型不受支持');
  assert(typeof output.data_base64 === 'string' && output.data_base64.length <= 4*Math.ceil(MAX_OUTPUT/3), 413, '单份产物上限为 1 MiB');
  const bytes = Buffer.from(output.data_base64, 'base64');
  assert(bytes.length <= MAX_OUTPUT && bytes.toString('base64') === output.data_base64, 400, '文件编码无效');
  assert(typeof output.sha256 === 'string' && sha256(bytes) === output.sha256, 400, '文件摘要不匹配');
  return { filename:output.filename, mime_type:output.mime_type, data_base64:output.data_base64, sha256:output.sha256 };
}

export async function finishWorkerJob(credential, body) {
  assert(body && boundedText(body.task_id,100) && ['error','output','cancelled','received'].filter(k=>Object.hasOwn(body,k)).length === 1, 400, '结果格式无效');
  const cancellation = Object.hasOwn(body,'cancelled');
  const received = Object.hasOwn(body,'received');
  let output = null, error = null;
  if (cancellation) assert(body.cancelled === true, 400, '停止回执无效');
  else if (received) {
    assert(body.received && /^[a-f0-9]{64}$/.test(body.received.sha256) &&
      Number.isSafeInteger(body.received.size_bytes) && body.received.size_bytes>=0 && body.received.size_bytes<=MAX_OUTPUT,400,'无效的收件回执');
  } else if (Object.hasOwn(body,'output')) output = JSON.stringify(validateOutput(body.output));
  else {
    assert(boundedText(body.error,1024), 400, '错误说明无效');
    error = body.error;
  }
  const digest = sha256(received ? JSON.stringify(['received',body.received.sha256,body.received.size_bytes]) : cancellation ? 'cancelled' : JSON.stringify([output,error]));
  const sql = await database();
  return atomic(sql, () => {
    const device = authorizedWorker(sql, credential);
    const now = Date.now();
    sweep(sql, now);
    const row = sql.prepare('SELECT state,tool_id,result_hash FROM jobs WHERE id=? AND worker_id=?').get(body.task_id,device.id);
    assert(row, 404, '任务不存在');
    if (row.result_hash) {
      assert(row.result_hash === digest, 409, '任务已有其他结果');
      return { ok: true };
    }
    if (row.tool_id===TRANSFER) {
      assert((received || error) && ['running','unconfirmed'].includes(row.state),409,'传输任务不接受此回执');
      if (received) {
        const saved=sql.prepare('SELECT dispatched_output FROM job_transfers WHERE task_id=?').get(body.task_id);
        assert(saved?.dispatched_output,409,'缺少派发记录');
        const artifact=JSON.parse(saved.dispatched_output);
        assert(artifact.sha256===body.received.sha256 && Buffer.byteLength(artifact.data_base64,'base64')===body.received.size_bytes,400,'收件摘要或大小不符');
        output=saved.dispatched_output;
      }
      sql.prepare("UPDATE jobs SET state=?,output=?,error=?,result_hash=?,updated=? WHERE id=?")
        .run(received?'succeeded':'failed',output,error,digest,now,body.task_id);
      sql.prepare('UPDATE job_transfers SET dispatched_output=NULL WHERE task_id=?').run(body.task_id);
      return {ok:true};
    }
    assert(!received,400,'此任务不是文件传输');
    if (row.state === 'cancelling') {
      // A normal receipt from an older Worker also proves its guest has finished. The
      // cancel request won the transaction race, so discard its output instead of publishing it.
      sql.prepare("UPDATE jobs SET state='cancelled',output=NULL,error=NULL,result_hash=?,updated=? WHERE id=?")
        .run(digest,now,body.task_id);
      return {ok:true};
    }
    assert(row.state === 'running' && !cancellation, 409, '任务不再接受结果');
    sql.prepare('UPDATE jobs SET state=?,output=?,error=?,result_hash=?,updated=? WHERE id=?')
      .run(output === null ? 'failed' : 'succeeded',output,error,digest,now,body.task_id);
    return { ok: true };
  });
}

export async function listWorkerTasks(deviceId) {
  const sql = await database();
  return atomic(sql, () => {
    assert(sql.prepare('SELECT id FROM workers WHERE id=? AND revoked IS NULL').get(deviceId), 404, '设备不存在');
    sweep(sql, Date.now());
    const rows = sql.prepare("SELECT id AS task_id,state,tool_id,created,error,json_extract(output,'$.filename') AS filename FROM jobs WHERE worker_id=? ORDER BY created DESC,id DESC LIMIT 30").all(deviceId);
    return { tasks: rows.map(({created,...task}) => ({...task, created_at:new Date(created).toISOString()})) };
  });
}

export async function workerTaskOutput(deviceId, taskId) {
  const sql = await database();
  return atomic(sql, () => {
    sweep(sql, Date.now());
    const row = sql.prepare("SELECT j.output FROM jobs j JOIN workers w ON w.id=j.worker_id WHERE w.id=? AND w.revoked IS NULL AND j.id=? AND j.state='succeeded'").get(deviceId,taskId);
    assert(row, 404, '产物不存在');
    return JSON.parse(row.output);
  });
}

// Records page exposes labels and timestamps; raw guest diagnostics, inputs and bytes stay out.
export async function listExecutionRecords({limit=256,offset=0,query='',agentId}={}) {
  assert(Number.isSafeInteger(limit) && limit>0 && Number.isSafeInteger(offset) && offset>=0,400,'分页参数无效');
  if (agentId!==undefined) assert(activeAgent(agentId),403,'无权使用设备');
  const words=String(query||'').trim().slice(0,256).toLowerCase().split(/\s+/).filter(Boolean);
  const sql=await database();
  return atomic(sql,()=>{
    sweep(sql,Date.now());
    const params=[];
    let from='FROM jobs j JOIN workers w ON w.id=j.worker_id ';
    if (words.length) {
      // Fold free-form device and Agent names in JavaScript. SQLite's lower() handles ASCII IDs.
      const agents=new Map(db.db[tables.AGENTS].map(a=>[a.id,a.name]));
      const devices=sql.prepare('SELECT id,name,agent_id FROM workers WHERE revoked IS NULL AND (? IS NULL OR agent_id=?)').all(agentId??null,agentId??null);
      const labels=Object.fromEntries(devices.map(d=>[d.id,[d.name,agents.get(d.agent_id)].filter(Boolean).join(' ').toLowerCase()]));
      from+='JOIN json_each(?) label ON label.key=w.id ';
      params.push(JSON.stringify(labels));
    }
    from+='WHERE w.revoked IS NULL AND (? IS NULL OR j.agent_id=?)';
    params.push(agentId??null,agentId??null);
    for(const word of words) {
      from+=" AND instr(lower(j.id || ' ' || j.tool_id || ' ' || j.state) || ' ' || label.value,?)>0";
      params.push(word);
    }
    const total=sql.prepare('SELECT count(*) AS n '+from).get(...params).n;
    const rows=sql.prepare(`SELECT j.id AS task_id,w.id AS device_id,w.name AS device_name,j.agent_id,j.tool_id,j.state,
      j.created,j.updated,json_extract(j.output,'$.filename') AS filename,j.error IS NOT NULL AS has_error
      ${from} ORDER BY j.updated DESC,j.id DESC LIMIT ? OFFSET ?`).all(...params,limit,offset);
    return {total,tasks:rows.map(({created,updated,has_error,...task})=>({...task,created_at:new Date(created).toISOString(),
      updated_at:new Date(updated).toISOString(),error:has_error?'任务执行未成功':null}))};
  });
}
