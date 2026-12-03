// Lose a real HTTP receipt after file publication and restart the receiver process.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-receipt-restart-'));
Object.assign(process.env, { DATA_DIR: path.join(root, 'data'), DEMO: '0', SEED: '0',
  WORKFLOW_SCHEDULER: '0', RELAY_GIT_REPO: '', ACCESS_LOG: '0' });
const { db } = await import('../src/store.mjs');
const jobs = await import('../src/worker-jobs.mjs');
const { createServer } = await import('../src/server.mjs');
const { readConfig } = await import('../worker/worker.mjs');
const workerCLI = fileURLToPath(new URL('../worker/worker.mjs', import.meta.url));
const configPath = path.join(root,'receiver.json');
const agent = 'restart-fixture';
db.db.agents.push({ id: agent, name: 'Restart fixture', exec: [] });

const server = createServer();
const [handler] = server.listeners('request');
server.removeListener('request', handler);
let offline = true, lostReceipts = 0;
server.on('request',(req,res) => {
  if (offline && req.url === '/api/worker/result') {
    lostReceipts++;
    req.socket.destroy();
    return;
  }
  handler.call(server, req, res);
});

let child;
function start() {
  child = spawn(process.execPath, [workerCLI, 'run', configPath], {stdio:'ignore'});
}
async function stop() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child,'exit');
  child.kill('SIGKILL');
  await exit;
}
async function until(check) {
  const deadline = Date.now()+18000;
  do {
    if (await check()) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw Error('Timed out while checking device receipt recovery.');
}

try {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const source=await jobs.createWorker('Source',agent);
  const target=await jobs.createWorker('Receiver',agent);
  const auth='Bearer '+source.token, tools=[{id:'test-file',description:'Fixture file'}];
  await jobs.pollWorker(auth,tools);
  const original=await jobs.submitDeviceJob(agent,{device_id:source.id,tool_id:'test-file',input:'',request_id:'original'});
  await jobs.pollWorker(auth,tools);
  const bytes=Buffer.from([0,1,254,255,0]);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  await jobs.finishWorkerJob(auth,{task_id:original.task_id,output:{filename:'fixture.bin',
    mime_type:'application/octet-stream',data_base64:bytes.toString('base64'),sha256}});
  await fs.writeFile(configPath,JSON.stringify({origin,token:target.token}),{mode:0o600});
  const {inbox}=await readConfig(configPath);
  start();
  await until(async()=>(await jobs.listDeviceTools(agent)).devices.some(d=>d.id===target.id && d.transfer_supported));
  const spec={source_task_id:original.task_id,target:{device_id:target.id},idempotency_key:'deliver-once'};
  const {task_id}=await jobs.submitArtifactTransfer(agent,spec);
  await until(()=>lostReceipts>0);
  await stop();
  assert.equal((await jobs.observeDeviceJob(agent,task_id)).state,'running');
  const file=path.join(inbox,task_id,'fixture.bin'), before=await fs.stat(file,{bigint:true});
  assert.deepEqual(await fs.readFile(file),bytes);
  assert.equal((await jobs.submitArtifactTransfer(agent,spec)).task_id,task_id);
  offline=false;
  start();
  await until(async()=>(await jobs.observeDeviceJob(agent,task_id)).state==='succeeded');
  const result=await jobs.observeDeviceJob(agent,task_id);
  const after=await fs.stat(file,{bigint:true});
  assert.deepEqual(result.events.map(e=>e.state),['queued','running','succeeded']);
  assert.equal(result.output.sha256,sha256);
  assert.equal(before.ino,after.ino);
  assert.equal(before.mtimeNs,after.mtimeNs);
  assert.deepEqual(await fs.readdir(inbox),[task_id]);
  console.log('PASS: broken receipt socket, receiver process killed and restarted, original task confirmed, original file/inode/mtime preserved.');
} finally {
  await stop();
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(root,{recursive:true,force:true});
}
