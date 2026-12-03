// Device credentials are separate from browser sessions and from Agent access tokens.
// This queue delivers bounded, side-effect-free document processing jobs at most once.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';
import { db, tables } from './store.mjs';
import { HttpError, assert, randToken, sha256, uid } from './util.mjs';

const MINUTE = 60_000;
const ONLINE = 45_000;
const RUN_LIMIT = 2 * MINUTE;
const QUEUE_LIMIT = 15 * MINUTE;
const RETENTION = 24 * 60 * MINUTE;
const MAX_OUTPUT = 1024 * 1024;
const TOOL_ID = /^[a-z][a-z0-9_.-]{0,63}$/i;
const FILE_NAME = /^[a-z0-9][a-z0-9_.-]{0,119}$/i;
const FORMATS = new Set(['text/plain','text/csv','application/json','application/octet-stream','image/svg+xml','image/png','application/pdf']);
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
  sql.prepare("UPDATE jobs SET state='expired',input='',error='任务超时',updated=? WHERE (state='queued' AND created<=?) OR (state='running' AND updated<=?)")
    .run(now, now - QUEUE_LIMIT, now - RUN_LIMIT);
  sql.prepare("DELETE FROM jobs WHERE state NOT IN ('queued','running') AND updated<=?").run(now - RETENTION);
  sql.prepare('DELETE FROM workers WHERE revoked IS NOT NULL AND revoked<=? AND NOT EXISTS (SELECT 1 FROM jobs WHERE worker_id=workers.id)').run(now - RETENTION);
}

function activeAgent(id) {
  return typeof id === 'string' && db.db[tables.AGENTS].some(a => a.id === id);
}

function boundedText(value, bytes) {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= bytes && !/[\u0000-\u001f\u007f]/.test(value);
}

function validTools(tools) {
  assert(Array.isArray(tools) && tools.length <= 64, 400, '设备工具清单无效');
  const ids = new Set();
  return tools.map(tool => {
    assert(tool && boundedText(tool.id,64) && TOOL_ID.test(tool.id) && !ids.has(tool.id), 400, '工具标识无效或重复');
    assert(boundedText(tool.description, 512), 400, '工具说明无效');
    ids.add(tool.id);
    return { id: tool.id, description: tool.description };
  });
}

function publicDevice(row) {
  return { id: row.id, name: row.name, online: row.revoked == null && row.seen > Date.now() - ONLINE, tools: JSON.parse(row.tools) };
}

export async function listWorkers() {
  const sql = await database();
  return { devices: sql.prepare('SELECT id,name,agent_id,seen,revoked,tools FROM workers ORDER BY created,id').all().map(row => ({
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
  return atomic(sql, () => {
    assert(sql.prepare('SELECT id FROM workers WHERE id=?').get(id), 404, '设备不存在');
    const now = Date.now();
    sql.prepare("UPDATE workers SET revoked=coalesce(revoked,?),token_hash=NULL,tools='[]' WHERE id=?").run(now, id);
    sql.prepare("UPDATE jobs SET state='expired',input='',error='设备已撤销',updated=? WHERE worker_id=? AND state IN ('queued','running')").run(now, id);
    return { ok: true };
  });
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
    authorizedWorker(await database(), credential);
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
  return { devices: sql.prepare('SELECT id,name,seen,revoked,tools FROM workers WHERE agent_id=? AND revoked IS NULL ORDER BY created,id')
    .all(agentId).map(publicDevice) };
}

function resultView(row) {
  const result = { task_id: row.id, state: row.state };
  if (row.output) result.output = JSON.parse(row.output);
  if (row.error) result.error = row.error;
  return result;
}

export async function submitDeviceJob(agentId, request) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  assert(request && typeof request === 'object' && !Array.isArray(request), 400, '任务参数无效');
  const { device_id, tool_id, args = [], input = '', request_id } = request;
  assert(boundedText(device_id, 100) && boundedText(tool_id,64) && TOOL_ID.test(tool_id), 400, '任务目标无效');
  assert(boundedText(request_id,128) && /^[a-zA-Z0-9_.:-]{1,128}$/.test(request_id), 400, '请求标识无效');
  assert(Array.isArray(args) && args.length <= 16 && args.every(arg => boundedText(arg,256)), 400, '工具参数无效');
  assert(typeof input === 'string' && !input.includes('\0') && Buffer.byteLength(input) <= 32 * 1024, 400, '输入须为最多 32 KiB 的文本');
  const digest = sha256(JSON.stringify([device_id,tool_id,args,input]));
  const sql = await database();
  return atomic(sql, () => {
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
    assert(JSON.parse(device.tools).some(tool => tool.id === tool_id), 404, '设备工具不存在');
    assert(sql.prepare("SELECT count(*) AS n FROM jobs WHERE worker_id=? AND state IN ('queued','running')").get(device_id).n < 8, 429, '设备队列已满');
    assert(sql.prepare('SELECT count(*) AS n FROM jobs').get().n < 256, 429, '设备任务存储已满，请稍后重试');
    const id = uid('job');
    sql.prepare("INSERT INTO jobs(id,worker_id,agent_id,request_id,request_hash,tool_id,args,input,state,created,updated) VALUES (?,?,?,?,?,?,?,?,'queued',?,?)")
      .run(id, device_id, agentId, request_id, digest, tool_id, JSON.stringify(args), input, now, now);
    return { task_id: id, state: 'queued' };
  });
}

export async function getDeviceJob(agentId, taskId) {
  assert(activeAgent(agentId), 403, '无权使用设备');
  assert(boundedText(taskId,100), 400, '任务标识无效');
  const sql = await database();
  return atomic(sql, () => {
    sweep(sql, Date.now());
    const row = sql.prepare('SELECT j.id,j.state,j.output,j.error FROM jobs j JOIN workers w ON w.id=j.worker_id WHERE j.id=? AND j.agent_id=? AND w.revoked IS NULL').get(taskId,agentId);
    assert(row, 404, '任务不存在');
    return resultView(row);
  });
}

export async function pollWorker(credential, tools) {
  const catalog = validTools(tools);
  const sql = await database();
  return atomic(sql, () => {
    const device = authorizedWorker(sql, credential);
    const now = Date.now();
    sweep(sql, now);
    sql.prepare('UPDATE workers SET seen=?,tools=? WHERE id=?').run(now, JSON.stringify(catalog), device.id);
    if (sql.prepare("SELECT id FROM jobs WHERE worker_id=? AND state='running'").get(device.id)) return { job: null };
    const rows = sql.prepare("SELECT id,tool_id,args,input FROM jobs WHERE worker_id=? AND state='queued' ORDER BY created,id").all(device.id);
    for (const row of rows) {
      if (!catalog.some(tool => tool.id === row.tool_id)) {
        sql.prepare("UPDATE jobs SET state='failed',error='设备已移除此工具',input='',updated=? WHERE id=?").run(now,row.id);
        continue;
      }
      // A lost poll response must not lead to a second execution.
      sql.prepare("UPDATE jobs SET state='running',input='',updated=? WHERE id=?").run(now,row.id);
      return { job: {task_id:row.id, tool_id:row.tool_id, args:JSON.parse(row.args), input:row.input} };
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
  assert(body && boundedText(body.task_id,100) && (Object.hasOwn(body,'error') !== Object.hasOwn(body,'output')), 400, '结果格式无效');
  let output = null, error = null;
  if (Object.hasOwn(body,'output')) output = JSON.stringify(validateOutput(body.output));
  else {
    assert(boundedText(body.error,1024), 400, '错误说明无效');
    error = body.error;
  }
  const digest = sha256(JSON.stringify([output,error]));
  const sql = await database();
  return atomic(sql, () => {
    const device = authorizedWorker(sql, credential);
    const now = Date.now();
    sweep(sql, now);
    const row = sql.prepare('SELECT state,result_hash FROM jobs WHERE id=? AND worker_id=?').get(body.task_id,device.id);
    assert(row, 404, '任务不存在');
    if (row.result_hash) {
      assert(row.result_hash === digest, 409, '任务已有其他结果');
      return { ok: true };
    }
    assert(row.state === 'running', 409, '任务不再接受结果');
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
