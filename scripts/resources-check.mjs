// End-to-end catalog contract using a real MCP SDK client and stdio upstream.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const folder=await fs.mkdtemp(path.join(os.tmpdir(),'relay-catalog-'));
const password=randomUUID();
Object.assign(process.env,{DATA_DIR:folder, DEMO:'0', SEED:'0', RELAY_GIT_REPO:'', WORKFLOW_SCHEDULER:'0',
  OWNER_EMAIL:'owner@example.test', OWNER_PASSWORD:password, ACCESS_LOG:'0'});
const {createServer}=await import('../src/server.mjs');
const {db,logEvent}=await import('../src/store.mjs');
const {issueAccessToken,createUser}=await import('../src/auth.mjs');
const {createAbility,saveCollection}=await import('../src/library.mjs');
const {closeAllUpstreams}=await import('../src/upstream.mjs');
const {createWorker,pollWorker}=await import('../src/worker-jobs.mjs');
const {bookmarkProject}=await import('../src/projects.mjs');
const server=createServer().listen(0,'127.0.0.1'); await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const agents=['alpha','beta'].map(id=>({id,name:id,exec:[],collections:[],allRead:false}));
db.db.agents.push(...agents);
const clients=[];
async function connect(agent) {
  const token=issueAccessToken(agent).token;
  const client=new Client({name:'fixture',version:'1.0.0'});
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  clients.push(client);return client;
}
const unpack=r=>JSON.parse(r.content[0].text);
async function login(email) {
  const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
  assert.equal(r.status,200);return {cookie:r.headers.getSetCookie()[0].split(';')[0]};
}
try {
  const collection=saveCollection({name:'fixture'});
  agents[0].collections.push(collection.id);
  const input={enabled:true,collectionIds:[collection.id]};
  const note=createAbility({...input,name:'Fixture note',kind:'Resource',body:'Notebook page'});
  const svc=createAbility({...input,name:'Math service',kind:'MCP',body:'private connector config marker',
    upstream:{transport:'stdio',command:process.execPath,args:[fileURLToPath(new URL('./fixtures/echo-mcp-server.mjs',import.meta.url))]}});
  const skill=createAbility({...input,name:'Method',kind:'Skill',body:'Test method'});
  const hidden=createAbility({...input,name:'Hidden item',enabled:false,kind:'Prompt'});
  const otherCollection=saveCollection({name:'Private collection marker'});
  skill.collectionIds.push(otherCollection.id);
  db.db.sites.push(
    {id:'only-owner-site',name:'Private site marker',url:'https://private.example',links:[skill.id],accounts:[]},
    {id:'granted-site',name:'Granted site',url:'https://shared.example',links:[skill.id,hidden.id],
      accounts:[{id:'granted-account',alias:'Fixture',mode:'device',state:'active',devicePolicyHash:'internal-policy-marker',scope:'read',grants:[agents[0].id]}]}
  );
  createAbility({...input,name:'Template',kind:'Prompt',body:'Hello {{name}}'});
  createAbility({...input,name:'Workflow',kind:'Workflow'});
  agents[0].exec.push(svc.id);
  await bookmarkProject('https://github.com/example/fixture');
  const device=await createWorker('Office',agents[0].id);
  await pollWorker('Bearer '+device.token,[{id:'format',description:'Formatter'},{id:'mcp:fixture',provider:'local-mcp',description:'This device query'}],true,true,true,{applications:['Fixture Local App'],services:['Fixture Local MCP']});
  const client=await connect(agents[0]), other=await connect(agents[1]);
  const call=(name,args={},c=client)=>c.callTool({name,arguments:args});
  const toolList=await client.listTools();for(const n of ['discover','load','invoke','execute','observe','interrupt','transfer','delegate']) assert(toolList.tools.some(t=>t.name===n));
  const legacy=unpack(await call('discover',{query:'fixture'}));assert.equal(Object.hasOwn(legacy,'resources'),false);
  db.db.workflowRuns.push({id:'owner-run',agentId:null,steps:[],output:'Owner workflow output'});
  db.db.approvals.push({id:'owner-approval',agentId:null,status:'approved',result:{text:'Owner approval result'}});
  assert((await call('run_status',{run_id:'owner-run'})).isError);
  assert((await call('check_approval',{approval_id:'owner-approval'})).isError);
  const method=unpack(await call('load',{ids:[skill.id]})).loaded[0];
  assert(!method.collections.includes('Private collection marker'));
  assert.deepEqual(method.sites.map(s=>s.id),['granted-site']);
  assert(!unpack(await call('list_collections')).collections.some(c=>c.id===otherCollection.id));
  assert.deepEqual(unpack(await call('list_sites')).sites[0].linked_abilities,[skill.name]);
  const result=unpack(await call('discover',{query:'',unified:true,limit:50}));
  assert.equal(result.resources.length,result.resource_total);
  assert.equal(new Set(result.resources.map(r=>r.id)).size,result.resources.length);
  assert(!result.resources.some(r=>r.type==='Project'||r.native_id==='beta'||r.name==='Hidden item'));
  assert(!JSON.stringify(result).includes('private connector config marker'));
  const service=result.resources.find(r=>r.native_id===svc.id), application=result.resources.find(r=>r.provider==='wasi' && r.native_id==='format');
  assert(service.operations.includes('invoke') && application.device_id===device.id);
  agents[0].exec=[];
  const readOnly=unpack(await call('load',{ids:[service.id]})).loaded[0];
  assert.deepEqual(readOnly.operations,['load']);assert.equal(readOnly.invocation,undefined);
  assert.equal(unpack(await call('load',{ids:[svc.id]})).loaded[0].invocation,undefined);
  assert((await call('invoke',{id:service.id,tool:'add',arguments:{a:1,b:2}})).isError);
  agents[0].exec.push(svc.id);
  const siteAccount=result.resources.find(r=>r.provider==='website');
  assert.equal(siteAccount.status,'bound');assert.deepEqual(siteAccount.operations,['load']);
  assert(!JSON.stringify(siteAccount).includes('internal-policy-marker'));
  const unregistered=result.resources.filter(r=>r.status==='discovered');
  assert.deepEqual(unregistered.map(r=>r.name).sort(),['Fixture Local App','Fixture Local MCP']);
  for (const r of unregistered) {
    assert.deepEqual(r.operations,['load']);
    assert.equal(unpack(await call('load',{ids:[r.id]})).loaded[0].invocation,undefined);
    assert((await call('invoke',{id:r.id})).isError);
    assert(unpack(await call('load',{ids:[r.id]},other)).loaded[0].error);
  }
  const codex=result.resources.find(r=>r.provider==='codex');
  assert(codex?.type==='Agent' && codex.device_id===device.id && codex.operations.includes('delegate'));
  assert.equal(unpack(await call('load',{ids:[codex.id]})).loaded[0].invocation.task,'summary');
  assert.equal(unpack(await call('discover',{unified:true,resource_types:['Agent']},other)).resources.some(r=>r.provider==='codex'),false);
  assert.equal((await call('invoke',{id:service.id,tool:'add',arguments:{a:3,b:7}})).content[0].text,'10');
  const loaded=unpack(await call('load',{ids:[service.id,result.resources.find(x=>x.native_id===note.id).id,skill.id]})).loaded;
  assert(!JSON.stringify(loaded).includes('private connector config marker'));assert.equal(loaded[1].content,'Notebook page');
  const miss=unpack(await call('load',{ids:[service.id,application.id]},other));assert(miss.loaded.every(x=>x.error));
  assert((await call('invoke',{id:service.id,tool:'add',arguments:{a:3,b:7}},other)).isError);
  const foreign=unpack(await call('discover',{unified:true,resource_types:['Service','Application','Project']},other)); assert.equal(foreign.resource_total,0);
  const filtered=unpack(await call('discover',{resource_types:['Application'],query:'format'}));
  assert.deepEqual(filtered.resources.map(x=>x.id),[application.id]);
  const task=unpack(await call('invoke',{id:application.id,arguments:{request_id:'fixture',input:'sample'}}));
  const same=unpack(await call('execute',{target:{device_id:device.id},action:{type:'wasi.run',id:'format',input:'sample'},idempotency_key:'fixture'}));
  assert.equal(task.task_id,same.task_id);assert.equal(unpack(await call('observe',{task_id:task.task_id})).state,'queued');
  assert.equal(unpack(await call('interrupt',{task_id:task.task_id})).state,'cancelled');
  logEvent({action:'discover',agentName:'alpha',name:'sensitive-search-marker',result:'secret-output-marker',tokenId:'sensitive-token-marker'});
  createUser({email:'member@example.test',password});
  const member=await login('member@example.test'),owner=await login('owner@example.test');
  for(const url of ['/api/resources','/api/execution-records']) {
    assert.equal((await fetch(base+url)).status,401); assert.equal((await fetch(base+url,{headers:member})).status,403);
  }
  const get=async u=>(await fetch(base+u,{headers:owner})).json();
  const all=await get('/api/resources?limit=200');assert(all.resources.some(r=>r.type==='Project'));assert(all.resources.some(r=>r.name==='Hidden item'&&r.status==='disabled'));
  const set=await get('/api/resources?type=Project&status=bookmarked&limit=1');
  assert.equal(set.total,1);assert.equal(set.resources[0].type,'Project');assert.deepEqual((await get('/api/resources?offset=9999')).resources,[]);
  const records=await get('/api/execution-records?limit=200');assert(records.records.some(r=>r.task_id===task.task_id&&r.state==='cancelled'));
  assert(records.records.some(r=>r.kind==='activity'));const text=JSON.stringify(records);
  for(const s of ['sensitive-search-marker','secret-output-marker','sensitive-token-marker',device.token]) assert(!text.includes(s));
  const queryService=result.resources.find(r=>r.provider==='local-mcp');
  assert(queryService.type==='Service' && queryService.operations.includes('invoke'));
  assert.deepEqual(unpack(await call('load',{ids:[queryService.id]})).loaded[0].invocation.arguments,{request_id:'<unique-id>'});
  const action={type:'mcp.query',id:'mcp:fixture'}, target={device_id:device.id};
  const runQuery=a=>call('execute',{target,action:a,idempotency_key:'query-one'});
  for (const bad of [{...action,input:'injected'},{...action,args:['injected']},{...action,input_task_id:task.task_id},{...action,type:'wasi.run'}]) {
    assert((await runQuery(bad)).isError);
  }
  assert((await call('invoke',{id:queryService.id,tool:'replacement',arguments:{request_id:'query-one'}})).isError);
  assert((await call('invoke',{id:queryService.id,arguments:{request_id:'query-one'}},other)).isError);
  const queryTask=unpack(await runQuery(action));
  const sameQuery=unpack(await call('invoke',{id:queryService.id,arguments:{request_id:'query-one'}}));
  assert.equal(typeof queryTask.task_id,'string');assert.equal(queryTask.task_id,sameQuery.task_id);
  const {DatabaseSync}=await import('node:sqlite');
  const history=new DatabaseSync(path.join(folder,'worker-jobs.sqlite'));
  const stamp=Date.now()-60_000;
  try {
    const add=history.prepare("INSERT INTO jobs(id,worker_id,agent_id,request_id,request_hash,tool_id,args,input,state,created,updated) VALUES(?,?,?,?,'sample','format','[]','','succeeded',?,?)");
    history.exec('BEGIN');
    for(let i=0;i<260;i++) {
      const key='older_record_'+i;
      add.run(key,device.id,agents[0].id,key,stamp-i,stamp-i);
    }
    history.exec('COMMIT');
  } finally {history.close();}
  const old=await get('/api/execution-records?kind=task&query=older_record_259');
  assert.equal(old.total,1);assert.equal(old.records[0].id,'older_record_259');
  const fullPage=await get('/api/execution-records?kind=task&query=office%20alpha&offset=261&limit=1');
  assert.equal(fullPage.total,262);assert.equal(fullPage.records[0].id,'older_record_259');
  const mixed=await get('/api/execution-records?query=alpha&offset=260&limit=4');
  assert(mixed.total>=261 && mixed.records.length===Math.min(4,mixed.total-260));
  assert.equal((await fetch(base+'/api/resources?offset=-2',{headers:owner})).status,400);
  console.log('PASS: typed discovery and pagination, scoped native/unified IDs, owner catalog, activity/task records, actual dynamic MCP invocation, device execution and legacy contracts.');
} finally {
  for(const c of clients) await c.close();await closeAllUpstreams();
  await new Promise(r=>server.close(r));db.flushSync();await fs.rm(folder,{recursive:true,force:true});
}
