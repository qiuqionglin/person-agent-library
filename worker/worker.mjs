#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { pendingInbox, receiveTransfer, inboxReceipt, syncDirectory } from './inbox.mjs';
import { openWakeChannel } from './wake-channel.mjs';
import { workerInventory } from './inventory.mjs';
import { readLocalQueries, runLocalQuery } from './local-mcp.mjs';
import { nativePlist, plistAvailable, runNativePlist } from './native-plist.mjs';

const toolId = /^[a-z][a-z0-9_.-]{0,63}$/;
const mimeTypes = new Set(['text/plain', 'text/csv', 'application/json', 'image/svg+xml', 'image/png', 'application/pdf', 'application/octet-stream']);
const outputLimit = 1024 * 1024;
const digest = data => createHash('sha256').update(data).digest('hex');

export async function readConfig(file) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let conf;
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size > 8192 || (st.mode & 0o077) !== 0 || st.uid !== process.getuid()) {
      throw Error('配置文件必须由当前用户持有，权限应为 0600。');
    }
    conf = JSON.parse(await handle.readFile('utf8'));
  } finally { await handle.close(); }
  const url = new URL(conf.origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') throw Error('Relay 地址须为 HTTPS 站点根地址，开发用 HTTP 仅允许回环地址。');
  if (typeof conf.token !== 'string' || !/^[a-zA-Z0-9_.~-]{16,512}$/.test(conf.token)) throw Error('设备令牌格式无效。');
  if (conf.wasmtime!==undefined || conf.tools_dir!==undefined) {
    if (typeof conf.wasmtime!=='string' || typeof conf.tools_dir!=='string' || !path.isAbsolute(conf.wasmtime) || !path.isAbsolute(conf.tools_dir)) {
      throw Error('启用 WASI 时，wasmtime 与 tools_dir 都须为绝对路径。');
    }
    await fs.access(conf.wasmtime, constants.X_OK);
    if (!(await fs.stat(conf.wasmtime)).isFile() || !(await fs.stat(conf.tools_dir)).isDirectory()) throw Error('请检查 Wasmtime 程序与工具目录。');
  }
  if (conf.codex!==undefined) {
    if (typeof conf.codex!=='string' || !path.isAbsolute(conf.codex)) throw Error('codex 必须是本机可执行程序的绝对路径。');
    await fs.access(conf.codex,constants.X_OK);
    if (!(await fs.stat(conf.codex)).isFile()) throw Error('codex 路径必须为程序文件。');
  }
  if (conf.native_plist !== undefined && typeof conf.native_plist !== 'boolean') throw Error('native_plist 须为布尔值。');
  const mcpQueries=await readLocalQueries(conf.mcp_queries);
  const instance = digest(url.origin + '\n' + conf.token).slice(0,24);
  return { origin: url.origin, token: conf.token, mcpQueries, nativePlist:conf.native_plist===true, shareInventory:conf.share_inventory===true, wasmtime: conf.wasmtime, codex:conf.codex, toolsDir: conf.tools_dir,
    inbox: path.join(path.dirname(path.resolve(file)), 'inbox-' + instance),
    outbox: path.join(path.dirname(path.resolve(file)), 'pending-' + instance) };
}

function readU32(bytes, cursor) {
  let n = 0;
  for (let i=0; i<5 && cursor.offset<bytes.length; i++) {
    const byte = bytes[cursor.offset++];
    if (i===4 && byte>15) break;
    n += (byte & 127) * 2**(7*i);
    if (!(byte & 128)) return n;
  }
  throw Error('无效的 Wasm 区段长度');
}

// A WASI library without a command entry point exits successfully without running anything in Wasmtime.
async function hasCommandExport(handle, size) {
  let offset = 8;
  while (offset < size) {
    const header = Buffer.alloc(6);
    const {bytesRead} = await handle.read(header,0,header.length,offset);
    const cursor = {offset:1};
    const length = readU32(header.subarray(0,bytesRead),cursor);
    offset += cursor.offset;
    if (offset+length>size) return false;
    if (header[0]===7) {
      if (length>512*1024) return false;
      const exports = Buffer.alloc(length);
      const r=await handle.read(exports,0,length,offset);
      if (r.bytesRead!==length) return false;
      const c={offset:0}, count=readU32(exports,c);
      for(let i=0;i<count;i++) {
        const n=readU32(exports,c);
        if(c.offset+n+1>length) return false;
        const start=n===6 && exports.toString('ascii',c.offset,c.offset+n)==='_start';
        c.offset+=n;
        const kind=exports[c.offset++];
        readU32(exports,c);
        if(start && kind===0) return true;
      }
      return false;
    }
    offset += length;
  }
  return false;
}

async function moduleTool(dir, id) {
  const modulePath = path.join(dir, id + '.wasm');
  const handle = await fs.open(modulePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.size < 8 || st.size > 64 * 1024 * 1024) throw Error('模块大小无效');
    const header = Buffer.alloc(8);
    await handle.read(header, 0, header.length, 0);
    if (!header.equals(Buffer.from([0,97,115,109,1,0,0,0]))) throw Error('需要 WASI Preview 1 核心 wasm 模块');
    if (!await hasCommandExport(handle, st.size)) throw Error('模块需要导出 _start 命令入口');
  } finally { await handle.close(); }
  let meta = {};
  try {
    const m = await fs.open(path.join(dir, id + '.json'), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await m.stat();
      if (!info.isFile() || info.size > 4096) throw Error('工具元数据无效');
      meta = JSON.parse(await m.readFile('utf8'));
    } finally { await m.close(); }
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const { description = id, mime_type = 'text/plain', filename = id + '.txt' } = meta;
  if (typeof description !== 'string' || !description.trim() || /[\x00-\x1f\x7f]/.test(description) || Buffer.byteLength(description)>256 ||
      !mimeTypes.has(mime_type) || typeof filename !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(filename)) {
    throw Error('工具元数据无效');
  }
  return { id, description, filename, mime_type, modulePath };
}

export async function discover(dir) {
  const map = new Map();
  const entries = await fs.readdir(dir, {withFileTypes:true});
  for (const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !entry.name.endsWith('.wasm')) continue;
    const id = entry.name.slice(0, -5);
    if (!toolId.test(id) || id==='codex.text') continue;
    try { map.set(id, await moduleTool(dir,id)); }
    catch { continue; } // A partially installed or invalid module is not advertised.
    if (map.size >= 32) break;
  }
  return map;
}

async function availableTools(conf) {
  const tools = conf.toolsDir ? await discover(conf.toolsDir) : new Map();
  if (conf.nativePlist && await plistAvailable()) tools.set(nativePlist.id,nativePlist);
  for (const query of conf.mcpQueries||[]) tools.set(query.id,query);
  return tools;
}

export async function runTool(runtime, tool, args, input, signal) {
  signal?.throwIfAborted();
  if (!Array.isArray(args) || args.length > 16 || args.some(a => typeof a !== 'string' || a.includes('\0') || Buffer.byteLength(a) > 256) ||
      typeof input !== 'string' || Buffer.byteLength(input) > 32768) throw Error('工具输入超出范围');
  const scratch = await fs.mkdtemp(path.join(tmpdir(), 'relay-wasi-'));
  // Wasmtime treats everything after the core module path as guest argv, including --dir, --env and --help.
  // No host preopens, networking, secret environment, precompiled native modules, or host executables.
  const command = ['run','-W','fuel=200000000','-W','timeout=14s','-W','max-memory-size=67108864',
    '-W','max-table-elements=100000','-W','max-memories=1','-W','max-tables=4',tool.modulePath,...args];
  try {
    signal?.throwIfAborted();
    return await new Promise((resolve,reject)=>{
      const child = spawn(runtime, command, { cwd: scratch, env: {}, shell:false, stdio:['pipe','pipe','pipe'] });
      const onExit = () => child.kill('SIGKILL');
      process.once('exit',onExit);
      const chunks = [], helpStderr = [];
      const help = args.length === 1 && ['-h','--help'].includes(args[0]);
      let received = 0, stderrBytes = 0, failure;
      function stop(reason) {
        if (!failure) { failure = reason; child.kill('SIGKILL'); }
      }
      const cancel = () => stop('任务已取消');
      signal?.addEventListener('abort',cancel,{once:true});
      const timer = setTimeout(()=>stop('工具执行超时'), 15000);
      child.stdout.on('data',buf=>{
        received += buf.length;
        if (received > outputLimit) stop('工具输出超过 1 MiB');
        else if (!failure) chunks.push(buf);
      });
      child.stderr.on('data',buf=>{
        stderrBytes += buf.length;
        if (stderrBytes > 65536) stop('工具错误输出超过上限');
        else if (help) helpStderr.push(buf);
      });
      child.stdin.on('error',()=>{ /* guest may finish before reading all stdin */ });
      child.once('error',()=>{failure = '无法启动本机 Wasmtime';});
      child.once('close',code=>{
        signal?.removeEventListener('abort',cancel);
        process.off('exit',onExit);
        clearTimeout(timer);
        if (failure || code !== 0) { reject(Error(failure || 'WASI 工具执行失败（退出码 ' + code + '）')); return; }
        const data = help && !received ? Buffer.concat(helpStderr) : Buffer.concat(chunks);
        if (help && data.length === 0) { reject(Error('此工具未返回帮助文本')); return; }
        resolve({ filename: help ? tool.id+'-help.txt' : tool.filename, mime_type: help ? 'text/plain' : tool.mime_type,
          data_base64: data.toString('base64'), sha256: digest(data) });
      });
      child.stdin.end(input);
    });
  } finally { await fs.rm(scratch,{recursive:true,force:true}); }
}

async function call(conf, action, data, signal) {
  const timeout=AbortSignal.timeout(18000);
  const response = await fetch(conf.origin + '/api/worker/' + action, {
    method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal,timeout]) : timeout,
    headers: { authorization: 'Bearer ' + conf.token, 'content-type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const err = Error('Relay HTTP ' + response.status);
    err.status = response.status;
    throw err;
  }
  const chunks = [];
  let received = 0;
  for await (const chunk of response.body) {
    received += chunk.length;
    if (received > (action==='poll' && data.transfer ? 1450 : 256) * 1024) throw Error('Relay 响应过大');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

// Scope saved deliveries to this origin and device credential. Retrying a receipt never runs a guest twice.
async function deliver(conf, file) {
  let receipt;
  try { receipt = JSON.parse(await fs.readFile(file,'utf8')); }
  catch(e) { if (e.code === 'ENOENT') return; throw e; }
  try { await call(conf,'result',receipt); }
  catch(e) { if (![404,409,410].includes(e.status)) throw e; }
  await fs.rm(file,{force:true});
}

async function saveReceipt(conf, result) {
  const file = path.join(conf.outbox, digest(result.task_id)+'.json');
  const temp = path.join(conf.outbox, randomUUID()+'.tmp');
  const handle = await fs.open(temp,'wx',0o600);
  try {
    await handle.writeFile(JSON.stringify(result));
    await handle.sync();
  } finally { await handle.close(); }
  await fs.rename(temp,file);
  return file;
}

// Poll only during a cancellable computation. Link the receipt to the subprocess
// close event: a cancellation request alone does not establish that execution stopped.
function monitorCancellation(conf, job, controller) {
  const finished = new AbortController();
  let timer;
  async function check() {
    try {
      const control = await call(conf,'control',{task_id:job.task_id},finished.signal);
      if (control.cancel === true) controller.abort();
    } catch(error) {
      if ([401,403,404,410].includes(error.status)) controller.abort();
    } finally {
      if (!finished.signal.aborted && !controller.signal.aborted) timer=setTimeout(check,500);
    }
  }
  if (job.control === true) timer=setTimeout(check,250);
  return () => { clearTimeout(timer); finished.abort(); };
}

export async function tick(conf) {
  await fs.mkdir(conf.outbox,{recursive:true,mode:0o700});
  for (const entry of await fs.readdir(conf.outbox)) {
    if (/^[0-9a-f]{64}\.json$/.test(entry)) await deliver(conf,path.join(conf.outbox,entry));
  }
  if (conf.inbox) {
    for (const receipt of await pendingInbox(conf.inbox)) await deliver(conf,receipt);
  }
  const tools = await availableTools(conf);
  const {job} = await call(conf,'poll',{inventory:await workerInventory(conf),control:true,transfer:!!conf.inbox,codex_text:!!conf.codex,tools:[...tools.values()].map(({id,description,provider})=>provider ? {id,description,provider} : {id,description})});
  if (!job) return false;
  if (typeof job.task_id !== 'string' || !job.task_id || job.task_id.length>128) throw Error('Relay 任务 ID 无效');
  if (job.kind==='artifact.transfer') {
    if (!conf.inbox) throw Error('设备收件箱尚未配置');
    let receipt;
    try { receipt = await receiveTransfer(conf.inbox,job); }
    catch(e) {
      const error=e.code?'收件箱未能完成文件写入':e.message.slice(0,160);
      await deliver(conf,await saveReceipt(conf,{task_id:job.task_id,error}));
      return true;
    }
    // The inbox marker survives a crash between publication and delivery; saveReceipt
    // also supports the idempotent case in which the original marker was acknowledged.
    await syncDirectory(conf.inbox);
    await deliver(conf,await saveReceipt(conf,receipt));
    await fs.rm(inboxReceipt(conf.inbox,job.task_id),{force:true});
    return true;
  }
  let result;
  const controller = new AbortController();
  const stopMonitoring = monitorCancellation(conf,job,controller);
  try {
    if (job.codex_text===true) {
      if (!conf.codex || job.tool_id!=='codex.text' || job.args?.length!==1) throw Error('设备尚未启用此文本委派');
      const {runCodexText}=await import('./codex-delegate.mjs');
      result={task_id:job.task_id,output:await runCodexText(conf.codex,job.args[0],job.input,controller.signal)};
    } else {
      const tool = tools.get(job.tool_id);
      if (!tool) throw Error('设备上没有此工具');
      let output;
      if (tool.provider==='local-mcp') output=await runLocalQuery(tool,job.args,job.input,controller.signal);
      else if (tool.id===nativePlist.id) output=await runNativePlist(job.args,job.input,controller.signal);
      else output=await runTool(conf.wasmtime,tool,job.args,job.input,controller.signal);
      result = {task_id:job.task_id,output};
    }
  } catch(e) {
    result = controller.signal.aborted ? {task_id:job.task_id,cancelled:true} : {task_id:job.task_id,error:e.code ? '设备未能准备本次隔离执行环境' : e.message.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,160)};
  } finally { stopMonitoring(); }
  const file = await saveReceipt(conf,result);
  await deliver(conf,file);
  return true;
}

async function main() {
  const [op, file] = process.argv.slice(2);
  if (!['run','check'].includes(op) || !file) throw Error('用法：node worker/worker.mjs run|check CONFIG.json');
  const conf = await readConfig(file);
  if (op === 'check') {
    const tools = await availableTools(conf);
    console.log(JSON.stringify({origin:conf.origin,tools:[...tools.keys()],inbox:conf.inbox},null,2));
    return;
  }
  process.once('SIGINT',()=>process.exit(0));
  process.once('SIGTERM',()=>process.exit(0));
  const wake = openWakeChannel(conf);
  let retry = 1000;
  try {
    while (!wake.stopped) {
      try {
        const busy = await tick(conf);
        retry = 1000;
        if (!busy) await wake.wait();
      } catch(e) {
        if (e.status===401 || e.status===403) { console.error('设备授权已失效，Worker 已停止。'); return; }
        console.error(e.message);
        await sleep(retry);
        retry = Math.min(30000,2*retry);
      }
    }
  } finally { wake.close(); }
}

// Node canonicalizes the module URL. macOS /var and user-facing launcher paths can be symlinks.
const entry = process.argv[1] && await fs.realpath(process.argv[1]).catch(() => null);
if (entry && entry === fileURLToPath(import.meta.url)) {
  main().catch(e=>{console.error(e.message);process.exitCode=1;});
}
