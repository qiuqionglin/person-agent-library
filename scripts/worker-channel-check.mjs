// Isolated loopback transport test. The guest waits on a WASI clock with no host capabilities.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { openWakeChannel } from '../worker/wake-channel.mjs';
import { tick } from '../worker/worker.mjs';

const runtime = process.argv[2];
assert(runtime && path.isAbsolute(runtime),'supply local Wasmtime path');
const dir=await fs.mkdtemp(path.join(tmpdir(),'relay-wake-check-'));
Object.assign(process.env,{DATA_DIR:dir,DEMO:'0',SEED:'0',WORKFLOW_SCHEDULER:'0',RELAY_GIT_REPO:'',ACCESS_LOG:'0'});
const { db } = await import('../src/store.mjs');
const jobs = await import('../src/worker-jobs.mjs');
const { createServer } = await import('../src/server.mjs');
const { workerChannelState } = await import('../src/worker-channel-signals.mjs');
const agentId='agent-test';
db.db.agents.push({id:agentId,name:'test',exec:[]});
const server=createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
let activeSocket;
server.on('upgrade',(_,socket)=>{ activeSocket=socket; });
const toolsDir=path.join(dir,'tools');
await fs.mkdir(toolsDir);
const sevenSeconds=Buffer.from('AGFzbQEAAAABDAJgBH9/f38Bf2AAAAImARZ3YXNpX3NuYXBzaG90X3ByZXZpZXcxC3BvbGxfb25lb2ZmAAADAgEBBQMBAAEHEwIGbWVtb3J5AgAGX3N0YXJ0AAEKHAEaAEEYQoCM7okaNwMAQQBBwABBAUGAARAAGgs=','base64');
await fs.writeFile(path.join(toolsDir,'timer.wasm'),sevenSeconds);
const clients=[];
async function until(check,ms=3000) {
  const end=Date.now()+ms;
  do { if(await check()) return; await sleep(20); } while(Date.now()<end);
  throw Error('等待设备状态超时');
}
try {
  const device=await jobs.createWorker('test',agentId);
  const conf={origin,token:device.token,toolsDir,wasmtime:runtime,outbox:path.join(dir,'pending')};
  const wrong=new WebSocket(origin.replace('http:','ws:')+'/ws/v1/worker');
  wrong.onopen=()=>wrong.send(JSON.stringify({v:1,type:'hello',token:'rwd_'+'x'.repeat(43)}));
  const denied = await new Promise((r,j)=>{ wrong.onclose=r; wrong.onerror=j; });
  assert.equal(denied.code,4003);
  assert(!workerChannelState(device.id));

  const first=openWakeChannel(conf);clients.push(first);
  await until(()=>first.connected);
  const second=openWakeChannel(conf);clients.push(second);
  await until(()=>first.stopped && second.connected);
  assert(workerChannelState(device.id));
  assert.equal(await tick(conf),false);
  assert.equal((await jobs.listWorkers()).devices.find(d=>d.id===device.id).channel,'wss');
  await second.wait(); // drain registration wake, then require the job wake
  const start=Date.now();
  const signal=second.wait();
  const task=await jobs.submitDeviceJob(agentId,{device_id:device.id,tool_id:'timer',input:'',args:[],request_id:randomUUID()});
  await signal;
  assert(Date.now()-start<2000,'poll timer masked a missed wake');
  const running=tick(conf);
  await until(async()=>(await jobs.getDeviceJob(agentId,task.task_id)).state==='running');
  await sleep(100);
  assert.equal((await jobs.interruptDeviceJob(agentId,task.task_id)).state,'cancelling');
  await running;
  assert.equal((await jobs.getDeviceJob(agentId,task.task_id)).state,'cancelled');
  assert(Date.now()-start<4500,'the WASI timer finished naturally rather than being stopped');

  activeSocket.destroy(); // drop the underlying connection without notifying the Worker in advance
  await until(()=>!second.connected && !workerChannelState(device.id));
  assert.equal(await tick(conf),false);
  assert.equal((await jobs.listWorkers()).devices.find(d=>d.id===device.id).channel,'https');
  await until(()=>second.connected && workerChannelState(device.id),5000);
  await jobs.revokeWorker(device.id);
  await until(()=>second.stopped && !workerChannelState(device.id));
  await assert.rejects(tick(conf),e=>e.status===401);
  console.log('PASS authenticated wake, replacement, genuine job delivery, stopped WASI child, HTTPS fallback and revoke');
} finally {
  for(const c of clients)c.close();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(dir,{recursive:true,force:true});
}
