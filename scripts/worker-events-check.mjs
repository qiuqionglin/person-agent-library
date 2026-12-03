// Isolated lifecycle checks, including a real process reopen of a pre-journal task DB.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
const dir = mode === 'reopen' ? process.env.DATA_DIR : await fs.mkdtemp(path.join(os.tmpdir(),'relay-worker-events-'));
Object.assign(process.env,{DATA_DIR:dir, DEMO:'0', SEED:'0', RELAY_GIT_REPO:''});
const { db } = await import('../src/store.mjs');
const {
  createWorker, revokeWorker, pollWorker, submitDeviceJob, getDeviceJob, finishWorkerJob,
  workerTaskControl, observeDeviceJob, observeWorkerTask, interruptWorkerTask, interruptDeviceJob,
} = await import('../src/worker-jobs.mjs');
const agent='agent-a', outsider='agent-b';
const states = result => result.events.map(e => e.state);
const withStatus = n => e => e.status === n;
if (mode === 'reopen') {
  const watched=await observeDeviceJob(agent,process.argv[3]);
  assert.deepEqual(states(watched),['succeeded']);
  assert.equal(watched.events[0].kind,'snapshot');
  assert.equal(watched.next_cursor,1);
  assert.deepEqual((await observeDeviceJob(agent,process.argv[3],1)).events,[]);
  assert.equal(watched.output.size_bytes,4);
  process.exitCode=0;
} else {
  try {
    db.db.agents.push({id:agent},{id:outsider});
    db.flushSync();
    const dev = await createWorker('Jobs',agent);
    const other = await createWorker('Other',outsider);
    const cred='Bearer '+dev.token;
    const tools=[{id:'echo',description:'Document fixture'}];
    const bytes=Buffer.from('ABCD');
    const output={filename:'a.txt',mime_type:'text/plain',data_base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')};
    await pollWorker(cred,tools);
    const enqueue = async request_id => (await submitDeviceJob(agent,{request_id,device_id:dev.id,tool_id:'echo',input:'hi'})).task_id;
    const queued = await enqueue('queued');
    await assert.rejects(observeDeviceJob(outsider,queued),withStatus(404));
    await assert.rejects(interruptDeviceJob(outsider,queued),withStatus(404));
    await assert.rejects(interruptWorkerTask(other.id,queued),withStatus(404));
    await assert.rejects(observeWorkerTask(other.id,queued),withStatus(404));
    const pending=await observeDeviceJob(agent,queued);
    assert.equal(pending.next_cursor,1);
    assert.deepEqual(states(pending),['queued']);
    assert.ok(Date.parse(pending.events[0].at));
    await assert.rejects(observeDeviceJob(agent,queued,2),withStatus(400));
    await assert.rejects(observeDeviceJob(agent,queued,'1'),withStatus(400));
    await assert.rejects(workerTaskControl(cred,queued),withStatus(404));
    assert.equal((await interruptWorkerTask(dev.id,queued)).state,'cancelled');
    assert.equal((await interruptDeviceJob(agent,queued)).state,'cancelled');
    const delta=await observeWorkerTask(dev.id,queued,1);
    assert.deepEqual(states(delta),['cancelled']);
    assert.equal(delta.next_cursor,2);
    assert.deepEqual((await observeDeviceJob(agent,queued,2)).events,[]);
    assert.deepEqual(await pollWorker(cred,tools),{job:null});

    const running=await enqueue('cancel-running');
    assert.equal((await pollWorker(cred,tools,true)).job.control,true);
    assert.deepEqual(await workerTaskControl(cred,running),{cancel:false});
    await assert.rejects(workerTaskControl('Bearer '+other.token,running),withStatus(404));
    await assert.rejects(finishWorkerJob(cred,{task_id:running,cancelled:true}),withStatus(409));
    assert.equal((await interruptDeviceJob(agent,running)).state,'cancelling');
    const waiting=await enqueue('waiting');
    assert.equal((await pollWorker(cred,tools)).job,null);
    assert.deepEqual(await workerTaskControl(cred,running),{cancel:true});
    await assert.rejects(finishWorkerJob(cred,{task_id:running,cancelled:false}),withStatus(400));
    assert.deepEqual(await finishWorkerJob(cred,{task_id:running,cancelled:true}),{ok:true});
    assert.deepEqual(await finishWorkerJob(cred,{task_id:running,cancelled:true}),{ok:true});
    assert.deepEqual(states(await observeDeviceJob(agent,running)),['queued','running','cancelling','cancelled']);
    assert.deepEqual(await getDeviceJob(agent,running),{task_id:running,state:'cancelled'});

    const legacy=await pollWorker(cred,tools);
    assert.ok(!('control' in legacy.job));
    assert.equal(legacy.job.task_id,waiting);
    await interruptWorkerTask(dev.id,waiting);
    // Old Worker finished before seeing a request to stop. Its receipt is acknowledged, its bytes discarded.
    assert.deepEqual(await finishWorkerJob(cred,{task_id:waiting,output}),{ok:true});
    assert.deepEqual(await finishWorkerJob(cred,{task_id:waiting,output}),{ok:true});
    assert.equal((await getDeviceJob(agent,waiting)).output,undefined);

    const saved=await enqueue('succeeded');
    await pollWorker(cred,tools);
    await finishWorkerJob(cred,{task_id:saved,output});
    assert.equal((await interruptDeviceJob(agent,saved)).state,'succeeded');
    const seen=await observeDeviceJob(agent,saved,1);
    assert.deepEqual(states(seen),['running','succeeded']);
    assert.equal(seen.output.size_bytes,bytes.length);
    assert.equal(seen.output.sha256,output.sha256);
    assert.ok(!('data_base64' in seen.output));

    const lost=await enqueue('lost');
    await pollWorker(cred,tools,true);
    await interruptDeviceJob(agent,lost);
    const sqlite=new DatabaseSync(path.join(dir,'worker-jobs.sqlite'));
    sqlite.prepare('UPDATE jobs SET updated=0 WHERE id=?').run(lost);
    const expired=await observeDeviceJob(agent,lost);
    assert.equal(expired.state,'expired');
    assert.match(expired.error,/未.*确认/);
    await assert.rejects(finishWorkerJob(cred,{task_id:lost,output}),withStatus(409));
    sqlite.prepare('UPDATE jobs SET updated=0 WHERE id=?').run(lost);
    await pollWorker(cred,tools);
    assert.equal(sqlite.prepare('SELECT count(*) AS n FROM job_events WHERE task_id=?').get(lost).n,0);

    const sink=await createWorker('Second device',agent);
    const sinkCred='Bearer '+sink.token;
    await pollWorker(sinkCred,tools);
    const transfer = (source, key) => ({device_id:sink.id,tool_id:'echo',input_task_id:source,request_id:key});
    const addSource = async (key, raw, mime_type) => {
      const task=await enqueue(key);
      assert.equal((await pollWorker(cred,tools)).job.task_id,task);
      const bytes=Buffer.from(raw);
      await finishWorkerJob(cred,{task_id:task,output:{filename:'source.txt',mime_type,
        data_base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')}});
      return task;
    };
    // The actual bytes, including the UTF-8 BOM, survive the read grant and the destination claim.
    const text='\ufeff第一行,文本\n';
    const csv=await addSource('sourceCSV',text,'text/csv');
    const ref=transfer(csv,'transfer');
    await assert.rejects(submitDeviceJob(agent,{...ref,input:''}),withStatus(400));
    await assert.rejects(submitDeviceJob(agent,transfer('missing','missing-source')),withStatus(404));
    const invalid=await addSource('badUTF8',[0xc3,0x28],'text/plain');
    await assert.rejects(submitDeviceJob(agent,transfer(invalid,'invalid')),withStatus(400));
    const binary=await addSource('binary','abc','image/png');
    await assert.rejects(submitDeviceJob(agent,transfer(binary,'format')),withStatus(415));
    const oversized=await addSource('large',Buffer.alloc(32769,65),'application/json');
    await assert.rejects(submitDeviceJob(agent,transfer(oversized,'size')),withStatus(413));
    const foreignCred='Bearer '+other.token;
    await pollWorker(foreignCred,tools);
    const foreignSrc=await submitDeviceJob(outsider,{device_id:other.id,tool_id:'echo',request_id:'foreign'});
    await pollWorker(foreignCred,tools);
    await finishWorkerJob(foreignCred,{task_id:foreignSrc.task_id,output});
    await assert.rejects(submitDeviceJob(agent,transfer(foreignSrc.task_id,'foreign-read')),withStatus(404));
    const dest=await submitDeviceJob(agent,ref);
    await assert.rejects(submitDeviceJob(agent,{...ref,input_task_id:saved}),withStatus(409));
    const delivery=(await pollWorker(sinkCred,tools)).job;
    assert.equal(delivery.task_id,dest.task_id);
    assert.equal(delivery.input,text);
    assert.equal(delivery.input_task_id,undefined);
    await finishWorkerJob(sinkCred,{task_id:dest.task_id,output});
    const pendingTransfer=await submitDeviceJob(agent,transfer(csv,'awaiting-claim'));

    // Remove only the additive event objects, recreating the legacy on-disk format.
    sqlite.exec('DROP TRIGGER jobs_on_create; DROP TRIGGER jobs_on_state; DROP TABLE job_events');
    sqlite.close();
    const self=fileURLToPath(import.meta.url);
    for (let i=0;i<2;i++) execFileSync(process.execPath,[self,'reopen',saved],{env:process.env,stdio:'pipe'});
    await revokeWorker(dev.id);
    assert.deepEqual(await submitDeviceJob(agent,ref),{task_id:dest.task_id,state:'succeeded'});
    await assert.rejects(submitDeviceJob(agent,transfer(csv,'new-after-revoke')),withStatus(404));
    assert.deepEqual(await pollWorker(sinkCred,tools),{job:null});
    assert.equal((await getDeviceJob(agent,pendingTransfer.task_id)).state,'failed');
    await assert.rejects(observeDeviceJob(agent,saved),withStatus(404));
    await assert.rejects(workerTaskControl(cred,saved),withStatus(401));
    console.log('PASS: event cursors, scoped cancellation, old Worker race, expiry, receipt replay, retention, historical migration, process reopen and authorized cross-device artifact input.');
  } finally {
    db.flushSync();
    await fs.rm(dir,{recursive:true,force:true});
  }
}
