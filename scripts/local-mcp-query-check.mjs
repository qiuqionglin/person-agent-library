import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { readConfig,tick } from '../worker/worker.mjs';
import { runLocalQuery } from '../worker/local-mcp.mjs';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'relay-local-query-'));
Object.assign(process.env,{DATA_DIR:path.join(dir,'data'),DEMO:'0',SEED:'0',WORKFLOW_SCHEDULER:'0',RELAY_GIT_REPO:'',ACCESS_LOG:'0'});
const {db}=await import('../src/store.mjs');
const {createServer}=await import('../src/server.mjs');
const jobs=await import('../src/worker-jobs.mjs');
const agent='query-owner',other='query-other';
db.db.agents.push({id:agent,name:'Owner',exec:[]},{id:other,name:'Other',exec:[]});
const server=createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const fixture=fileURLToPath(new URL('./fixtures/local-query-mcp.mjs',import.meta.url));
const trace=path.join(dir,'stdio-trace');
const origin='http://127.0.0.1:'+server.address().port;
const device=await jobs.createWorker('query-device',agent);
const configPath=path.join(dir,'test.json');
async function config(scenario,args,slug='fixture') {
  const query={id:slug,description:'Fixture public description',command:process.execPath,args:[fixture,scenario,trace],tool:'inspect'};
  if(args!==undefined) query.tool_args=args;
  await fs.writeFile(configPath,JSON.stringify({origin,token:device.token,mcp_queries:[query]}),{mode:0o600});
  return readConfig(configPath);
}
async function called() {
  const lines=await fs.readFile(trace,'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
  return lines.split('\n').filter(Boolean).map(line=>JSON.parse(line)).filter(m=>m.method==='tools/call').map(m=>m.params);
}
const run=(query,args=[],input='',signal)=>runLocalQuery(query,args,input,signal);
try {
  const {mcpQueries:[fixed]}=await config('fixed',{account:'test-bound-account'});
  const positive=await run(fixed);
  assert.equal(positive.filename,'fixture.txt');
  assert.equal(positive.mime_type,'text/plain');
  const data=Buffer.from(positive.data_base64,'base64');
  assert.match(data.toString('utf8'),/fixture reply: 海岸/);
  assert.equal(positive.sha256,createHash('sha256').update(data).digest('hex'));
  assert.deepEqual(await called(),[{name:'inspect',arguments:{account:'test-bound-account'}}]);
  for (const [scenario,fields] of [['unannotated'],['writable'],['required'],['fixed',{account:42}],['empty',{other:'hidden'}]]) {
    const {mcpQueries:[query]}=await config(scenario,fields);
    await assert.rejects(run(query));
    assert.equal((await called()).length,1,scenario+' must not invoke');
  }
  for (const [args,input] of [[['external'],''],[[],'{"account":"different"}']]) {
    await assert.rejects(run(fixed,args,input));
    assert.equal((await called()).length,1,'caller parameters must not reach fixed query');
  }
  const {mcpQueries:[error]}=await config('stderr');
  await assert.rejects(run(error),e=>!String(e.message).includes('SYNTHETIC_PRIVATE'));
  const {mcpQueries:[large]}=await config('large');
  await assert.rejects(run(large));
  const {mcpQueries:[slow]}=await config('slow');
  const ctl=new AbortController();
  const count=(await called()).length;
  const stopped=assert.rejects(run(slow,[],'',ctl.signal));
  try {
    for (let n=0;n<200 && (await called()).length===count;n++) await delay(20);
    assert.equal((await called()).length,count+1);
    if (process.platform!=='win32') {
      for(let n=0;n<150 && !await fs.stat(trace+'.ready').catch(()=>null);n++) await delay(20);
      assert.ok(await fs.stat(trace+'.ready'));
    }
  } finally {ctl.abort();}
  await stopped;
  if (process.platform!=='win32') {
    await delay(900);
    await assert.rejects(fs.stat(trace+'.orphan'),{code:'ENOENT'});
  }

  const conf=await config('empty');
  const id=conf.mcpQueries[0].id;
  assert.equal(id,'mcp:fixture');
  assert.equal(await tick(conf),false);
  const deviceInfo=(await jobs.listDeviceTools(agent)).devices.find(d=>d.id===device.id);
  const advertised=deviceInfo.tools.find(t=>t.id===id);
  assert.deepEqual(Object.keys(advertised).sort(),['description','id','provider']);
  assert.equal(advertised.provider,'local-mcp');
  assert.ok(!JSON.stringify(advertised).includes(dir));
  assert.ok(!(await jobs.listDeviceTools(other)).devices.some(d=>d.id===device.id));
  const request={device_id:device.id,tool_id:id,request_id:'fixed-query',args:[],input:''};
  await assert.rejects(jobs.submitDeviceJob(other,request));
  for(const extra of [{args:['other']},{input:'different'},{input_task_id:'job_source'},{tool_args:{account:'changed'}}]) {
    const injected={...request,...extra};
    if(extra.input_task_id) delete injected.input;
    await assert.rejects(jobs.submitDeviceJob(agent,injected),e=>e.status===400);
  }
  const before=(await called()).length;
  const {task_id}=await jobs.submitDeviceJob(agent,request);
  assert.equal(await tick(conf),true);
  assert.equal((await jobs.submitDeviceJob(agent,request)).task_id,task_id);
  assert.equal(await tick(conf),false);
  const result=await jobs.getDeviceJob(agent,task_id);
  assert.equal(result.state,'succeeded',result.error);
  assert.deepEqual(result.output,positive);
  assert.equal((await called()).length,before+1);
  await assert.rejects(jobs.getDeviceJob(other,task_id));
  const unsafe=await config('unannotated');
  const failed=await jobs.submitDeviceJob(agent,{...request,request_id:'unsafe-tool'});
  await tick(unsafe);
  const rejected=await jobs.getDeviceJob(agent,failed.task_id);
  assert.equal(rejected.state,'failed');
  assert.ok(!rejected.output);
  assert.equal((await called()).length,before+1);
  console.log('PASS local read-only MCP via real stdio and task queue, fixed arguments, runtime schema checks, cancellation, output limit, sanitized errors, device binding and idempotent result.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(dir,{recursive:true,force:true});
}
