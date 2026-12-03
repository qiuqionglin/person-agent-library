// Local Relay plus two real worker profiles exercise opt-in, native conversion and delivery.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { plistAvailable, runNativePlist } from '../worker/native-plist.mjs';
import { readConfig, tick } from '../worker/worker.mjs';

const dir = await fs.mkdtemp(path.join(tmpdir(), 'relay-plist-check-'));
Object.assign(process.env, {DATA_DIR:path.join(dir, 'data'), DEMO:'0', SEED:'0', WORKFLOW_SCHEDULER:'0', RELAY_GIT_REPO:'', ACCESS_LOG:'0'});
const jobs = await import('../src/worker-jobs.mjs');
const { db } = await import('../src/store.mjs');
const { createServer } = await import('../src/server.mjs');
const agent = 'plist-test';
db.db.agents.push({id:agent, name:'Plist test', exec:[]});
const server = createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const origin = 'http://127.0.0.1:'+server.address().port;
async function profile(name, config) {
  const device = await jobs.createWorker(name, agent);
  const pathname = path.join(dir, name+'.json');
  await fs.writeFile(pathname,JSON.stringify({origin, token:device.token, ...config}),{mode:0o600});
  const conf = await readConfig(pathname);
  assert.equal(await tick(conf),false);
  return {device,conf};
}
const toolId = 'macos:plutil';
try {
  const enabled = await profile('source',{native_plist:true});
  const receiver = await profile('receiver',{});
  const invalid=path.join(dir,'invalid.json');
  await fs.writeFile(invalid,JSON.stringify({origin,token:receiver.device.token,native_plist:'true'}),{mode:0o600});
  await assert.rejects(readConfig(invalid),/native_plist/);
  const catalog = (await jobs.listDeviceTools(agent)).devices;
  assert.deepEqual(catalog.find(d=>d.id===receiver.device.id).tools,[]);
  const auth = 'Bearer '+receiver.device.token;
  for (const tool of [{id:'codex.text'}, {id:toolId}, {id:'other',provider:'macos-plutil'}]) {
    await assert.rejects(jobs.pollWorker(auth,[{description:'bad marker',...tool}]),e=>e.status===400);
  }
  const spec = {device_id:enabled.device.id,tool_id:toolId,request_id:'native-xml',input:'{"list":["芒果",1.25,true]}'};
  await assert.rejects(jobs.submitDeviceJob(agent,{...spec,device_id:receiver.device.id}),e=>e.status===404);
  for (const args of [['--help'],['xml1','binary1'],['/tmp/document.plist']]) {
    await assert.rejects(jobs.submitDeviceJob(agent,{...spec,args}),e=>e.status===400);
    await assert.rejects(runNativePlist(args,spec.input),/格式/);
  }
  for (const input of ['true','{}extra','[null]','{"n":1e400}','{"x":9007199254740992}']) {
    await assert.rejects(runNativePlist([],input),/JSON|属性列表|数字/);
  }
  await assert.rejects(runNativePlist([],JSON.stringify({'a\x01':'bad key'})),/XML/);
  if (process.platform==='darwin') {
    assert.equal(await plistAvailable(),true);
    assert(catalog.find(d=>d.id===enabled.device.id).tools.some(t=>t.id===toolId && t.provider==='macos-plutil'));
    await assert.rejects(runNativePlist([],spec.input,AbortSignal.abort()),{name:'AbortError'});
    for (const format of ['xml1','binary1']) {
      const args=format==='xml1'?[]:[format];
      const input=format==='xml1'?spec.input:'[{"colours":["red","黄"]},5,true]';
      const request={...spec,args,input,request_id:'native-'+format};
      const {task_id}=await jobs.submitDeviceJob(agent,request);
      assert.equal(await tick(enabled.conf),true);
      assert.equal((await jobs.submitDeviceJob(agent,request)).task_id,task_id);
      assert.equal(await tick(enabled.conf),false);
      const result=await jobs.getDeviceJob(agent,task_id);
      assert.equal(result.state,'succeeded',result.error);
      const output=result.output, bytes=Buffer.from(output.data_base64,'base64');
      assert.equal(output.filename,'document.plist');
      assert.equal(output.sha256,createHash('sha256').update(bytes).digest('hex'));
      assert.equal(output.mime_type,format==='xml1'?'text/plain':'application/octet-stream');
      if(format==='xml1') assert.match(bytes.toString('utf8'),/^<\?xml/);
      else {
        assert.equal(bytes.subarray(0,8).toString(),'bplist00');
        const delivery=await jobs.submitArtifactTransfer(agent,{source_task_id:task_id,target:{device_id:receiver.device.id},idempotency_key:'deliver-plist'});
        assert.equal(await tick(receiver.conf),true);
        const received=await jobs.observeDeviceJob(agent,delivery.task_id);
        assert.equal(received.state,'succeeded');
        const pathOnDisk=path.join(receiver.conf.inbox,received.delivery.inbox_path);
        assert.deepEqual(await fs.readFile(pathOnDisk),bytes);
      }
      const roundtrip=spawnSync('/usr/bin/plutil',['-convert','json','-o','-','--','-'],{input:bytes,encoding:'utf8'});
      assert.equal(roundtrip.status,0,roundtrip.stderr);
      assert.deepEqual(JSON.parse(roundtrip.stdout),JSON.parse(input));
    }
    console.log('PASS macOS native XML and binary plist, native readback, distinct receive-only profile, idempotency, and byte-exact inbox delivery.');
  } else {
    assert.equal(await plistAvailable(),false);
    assert.deepEqual(catalog.find(d=>d.id===enabled.device.id).tools,[]);
    console.log('PASS capability unavailable on this platform; macOS native execution skipped.');
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await fs.rm(dir,{recursive:true,force:true});
}
