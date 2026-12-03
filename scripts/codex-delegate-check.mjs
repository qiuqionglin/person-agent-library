import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {runCodexText} from '../worker/codex-delegate.mjs';

const dir=await fs.mkdtemp(path.join(os.tmpdir(),'relay-sample-test-'));
try {
  const test=path.join(dir,'codex-fixture');
  // Test endpoint deliberately offers a tool call as one possible sampling outcome.
  // Prove that user text never enters the executable turn and no fallback turn follows.
  await fs.writeFile(test, `#!${process.execPath}
const {createInterface}=require('node:readline');
let started=false;
function send(object){console.log(JSON.stringify(object))}
createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line);
  const ok=result=>send({id:m.id,result});
  const bad=()=>send({id:m.id,error:{code:-1,message:'invalid fixture call'}});
  if(m.method==='initialize')return ok({});
  if(m.method==='initialized')return;
  if(m.method==='thread/start')return m.params.sandbox==='read-only' && m.params.environments.length===0 ? ok({thread:{id:'own-thread'}}) :bad();
  if(m.method==='turn/start'){
    if(started || m.params.input[0].text!=='Reply with exactly READY. Do not call any tool.' || m.params.environments.length!==0)return bad();
    started=true;ok({turn:{id:'seed'}});
    return send({method:'turn/completed',params:{turn:{id:'seed',status:'completed'}}});
  }
  if(m.method==='thread/sample'){
    const p=m.params;
    if(!started||!p.disableMcp||p.expectedTurnId!=='seed'||p.threadId!=='own-thread')return bad();
    if(p.prompt.includes('SLEEP_TEST'))return;
    return ok({text:p.prompt.includes('TOOL_TEST')?null:'checked'});
  }
  if(m.method==='thread/archive' && m.params.threadId==='own-thread')return ok({});
  bad();
});`,{mode:0o700});
  const ok=await runCodexText(test,'summary','TEST TEXT');
  assert.equal(Buffer.from(ok.data_base64,'base64').toString(),'checked');
  assert.equal(ok.sha256,createHash('sha256').update('checked').digest('hex'));
  await assert.rejects(runCodexText(test,'summary','TOOL_TEST'),/没有返回/);
  await assert.rejects(runCodexText(test,'summary','x'.repeat(8193)),/输入无效/);
  await assert.rejects(runCodexText(test,'other','input'),/输入无效/);
  const ctrl=new AbortController();
  const pending=runCodexText(test,'action_items','SLEEP_TEST',ctrl.signal);
  const timer=setTimeout(()=>ctrl.abort(),300);
  try {await assert.rejects(pending,/取消/);}finally{clearTimeout(timer);}
  console.log('PASS: native Codex uses only text sampling for user input; tool attempts, unsupported tasks and cancellation handled.');
} finally {await fs.rm(dir,{recursive:true,force:true});}
