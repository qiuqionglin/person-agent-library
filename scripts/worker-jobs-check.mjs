// Queue/auth regression cases with a real local HTTP server and an isolated SQLite file.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const dir = await fs.mkdtemp(path.join(os.tmpdir(),'relay-worker-jobs-'));
const password = randomUUID();
Object.assign(process.env, { DATA_DIR:dir, APP_ORIGIN:'http://localhost', PUBLIC_URL:'',
  OWNER_EMAIL:'owner@example.test', OWNER_PASSWORD:password, RELAY_GIT_REPO:'',
  WORKFLOW_SCHEDULER:'0', ACCESS_LOG:'0', DEMO:'0', SEED:'0' });
const { createServer } = await import('../src/server.mjs');
const { createUser } = await import('../src/auth.mjs');
const { db } = await import('../src/store.mjs');
const { getDeviceJob, submitDeviceJob, listDeviceTools, authenticateWorker } = await import('../src/worker-jobs.mjs');
db.db.agents.push({id:'agent-testa',name:'A',exec:[]},{id:'agent-testb',name:'B',exec:[]});
const server = createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const base = 'http://127.0.0.1:'+server.address().port;
const owner = '/api/workers';
const poll = '/api/worker/poll';
const result = '/api/worker/result';
async function request(pathname, body, options={}) {
  return fetch(base+pathname,{method:body ? 'POST' : 'GET', headers:{...(body && {'content-type':'application/json'}),...options}, body:body && JSON.stringify(body)});
}
async function cookie(email) {
  const r=await request('/api/auth/login',{email,password});
  assert.equal(r.status,200);
  return {cookie:r.headers.get('set-cookie').split(';')[0]};
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const agent = 'agent-testa';
  const other = 'agent-testb';
  const create = {name:'Test device',agent_id:agent};
  assert.equal((await request(owner)).status,401);
  assert.equal((await request(poll,{tools:[]})).status,401);
  const invalid='Bearer rwd_'+'A'.repeat(43);
  assert.equal((await request(poll,{tools:[]},{authorization:invalid})).status,401);
  await assert.rejects(fs.access(path.join(dir,'worker-jobs.sqlite')),e=>e.code==='ENOENT');
  createUser({email:'member@example.test',password});
  const member=await cookie('member@example.test');
  assert.equal((await request(owner,create,member)).status,403);
  const admin=await cookie('owner@example.test');
  assert.equal((await request(owner,create,{...admin,origin:'https://another-origin.test'})).status,403);
  assert.equal((await request(owner,{...create,agent_id:'missing'},admin)).status,400);
  const registered=await request(owner,create,admin);
  assert.equal(registered.status,200);
  const {id,token}=await registered.json();
  const auth={authorization:'Bearer '+token};
  const extra=await (await request(owner,{name:'Other',agent_id:other},admin)).json();
  const otherDevice={authorization:'Bearer '+extra.token};
  const tools=[{id:'doc-format',description:'Document fixture'}];
  const job={device_id:id,tool_id:tools[0].id,args:['-a'],input:'hello',request_id:'one'};
  assert.equal((await request(poll,{tools},admin)).status,401);
  await assert.rejects(submitDeviceJob(agent,job),e=>e.status===409);
  assert.deepEqual(await (await request(poll,{tools},auth)).json(),{job:null});
  const visible=await listDeviceTools(agent);
  assert.equal(visible.devices.length,1);
  assert.equal(visible.devices[0].online,true);
  assert.equal(visible.devices[0].tools[0].id,tools[0].id);
  assert.ok(!JSON.stringify(await (await request(owner,null,admin)).json()).includes(token));
  await assert.rejects(submitDeviceJob(other,job),e=>e.status===404);
  await assert.rejects(submitDeviceJob(agent,{...job,input:'A'.repeat(32769)}),e=>e.status===400);
  const accepted=await submitDeviceJob(agent,job);
  assert.equal(accepted.state,'queued');
  assert.deepEqual(await submitDeviceJob(agent,job),accepted);
  await assert.rejects(submitDeviceJob(agent,{...job,input:'changed'}),e=>e.status===409);
  const {task_id}=accepted;
  await assert.rejects(getDeviceJob(other,task_id),e=>e.status===404);
  const polls=await Promise.all([request(poll,{tools},auth),request(poll,{tools},auth)]);
  const tasks=(await Promise.all(polls.map(r=>r.json()))).map(x=>x.job).filter(Boolean);
  assert.deepEqual(tasks,[{task_id,tool_id:'doc-format',args:['-a'],input:'hello'}]);
  const bytes=Buffer.from('processed');
  const output={filename:'test.txt',mime_type:'text/plain',data_base64:bytes.toString('base64'),sha256:hash(bytes)};
  assert.equal((await request(result,{task_id,output},otherDevice)).status,404);
  assert.equal((await request(result,{task_id,error:''},auth)).status,400);
  assert.equal((await request(result,{task_id,error:'failed',output},auth)).status,400);
  assert.equal((await request(result,{task_id,output:{...output,sha256:'wrong'}},auth)).status,400);
  assert.equal((await request(result,{task_id,output:{...output,filename:'../output'}},auth)).status,400);
  assert.equal((await request(result,{task_id,output},auth)).status,200);
  assert.equal((await request(result,{task_id,output},auth)).status,200);
  assert.equal((await request(result,{task_id,error:'other'},auth)).status,409);
  assert.deepEqual(await getDeviceJob(agent,task_id),{task_id,state:'succeeded',output});
  const download=owner+'/'+id+'/tasks/'+task_id+'/output';
  assert.equal((await request(download,null,member)).status,403);
  const file=await request(download,null,admin);
  assert.equal(file.headers.get('content-type'),'application/octet-stream');
  assert.match(file.headers.get('content-disposition'),/^attachment;/);
  assert.equal(await file.text(),bytes.toString());
  const tasksList=await (await request(owner+'/'+id+'/tasks',null,admin)).json();
  assert.equal(tasksList.tasks[0].filename,'test.txt');
  assert.ok(!JSON.stringify(tasksList).includes(output.data_base64));
  const stale=await submitDeviceJob(agent,{...job,request_id:'two'});
  await request(poll,{tools},auth);
  const maintenance=new DatabaseSync(path.join(dir,'worker-jobs.sqlite'));
  maintenance.prepare('UPDATE jobs SET updated=0 WHERE id=?').run(stale.task_id);
  maintenance.close();
  assert.equal((await getDeviceJob(agent,stale.task_id)).state,'expired');
  assert.equal((await request(result,{task_id:stale.task_id,output},auth)).status,409);
  assert.deepEqual(await (await request(poll,{tools},auth)).json(),{job:null});
  assert.equal((await request(owner+'/'+id+'/revoke',{},admin)).status,200);
  assert.equal((await request(poll,{tools},auth)).status,401);
  assert.equal((await request(download,null,admin)).status,404);
  assert.equal((await listDeviceTools(agent)).devices.length,0);
  await assert.rejects(getDeviceJob(agent,task_id),e=>e.status===404);
  for (let i=0;i<90;i++) await assert.rejects(authenticateWorker(invalid,'fixture-rate'),e=>e.status===401);
  await assert.rejects(authenticateWorker(invalid,'fixture-rate'),e=>e.status===429);
  console.log('Verified device bindings, job idempotency, scope, single dispatch, lease expiry, integrity, owner downloads and revocation.');
} finally {
  await new Promise(resolve=>server.close(resolve));
  db.flushSync();
  await fs.rm(dir,{recursive:true,force:true});
}
