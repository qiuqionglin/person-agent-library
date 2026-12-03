// Use the deployed Git transport with an isolated bare repository. No network or account needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-archive-check-'));
try {
  const remote = path.join(root, 'remote.git');
  const git = (...args) => execFileSync('git', args);
  git('init', '--bare', '--quiet', remote);
  Object.assign(process.env, { DATA_DIR: path.join(root,'data'), SEED:'0', DEMO:'0',
    RELAY_GIT_REPO: 'example/library', RELAY_GIT_REMOTE: remote, RELAY_GIT_BRANCH: 'main' });
  const { db } = await import('../src/store.mjs');
  const { archiveWorkerOutput } = await import('../src/worker-archive.mjs');
  const { deleteAbility, listAbilities } = await import('../src/library.mjs');
  const { syncGithub } = await import('../src/github.mjs');
  const jobs = await import('../src/worker-jobs.mjs');
  const agent = 'archive-test-agent';
  db.db.agents.push({id:agent, name:'Archive test', exec:[]});
  const worker = await jobs.createWorker('Documents', agent);
  const credential = 'Bearer ' + worker.token;
  const tools = [{id:'render',description:'Document converter'}];
  await jobs.pollWorker(credential, tools);
  const {task_id} = await jobs.submitDeviceJob(agent, { device_id:worker.id, tool_id:'render', request_id:'archive-test', input:'input' });
  await assert.rejects(archiveWorkerOutput(worker.id,task_id), e => e.status === 404);
  const {job} = await jobs.pollWorker(credential, tools);
  assert.equal(job.task_id, task_id);
  const data = Buffer.from('归档验收\n');
  const hash = createHash('sha256').update(data).digest('hex');
  await jobs.finishWorkerJob(credential, { task_id, output:{
    filename:'report.txt', mime_type:'text/plain', data_base64:data.toString('base64'), sha256:hash } });
  await assert.rejects(archiveWorkerOutput('wrong-device',task_id), e => e.status === 404);
  const archived = await Promise.all([archiveWorkerOutput(worker.id,task_id), archiveWorkerOutput(worker.id,task_id)]);
  assert.deepEqual(archived.map(a => a.created).sort(), [false,true]);
  const a = archived[0].ability;
  assert.equal(archived[1].ability.id, a.id);
  assert.equal(a.enabled, false);
  assert.equal(a.kind, 'Resource');
  assert.equal(a.body, data.toString());
  assert.equal(a.document.sha256,hash);
  const {commit} = await syncGithub();
  assert.ok(commit);
  const bytes = git('--git-dir',remote,'show','main:documents/'+hash+'/report.txt');
  assert.deepEqual(bytes, data);
  const metadata = git('--git-dir',remote,'ls-tree','-r','--name-only','main').toString().split('\n').filter(n => n.endsWith('/relay.json'));
  assert.ok(metadata.some(f => JSON.parse(git('--git-dir',remote,'show','main:'+f)).id === a.id));
  deleteAbility(a.id);
  await assert.rejects(archiveWorkerOutput(worker.id,task_id), e => e.status === 409);
  assert.equal(listAbilities({includeDeleted:true}).filter(x => x.id === a.id).length, 1);
  db.flushSync();
  console.log('PASS: owner archive converges by task, validates bytes, persists one Git resource and original, respects trash.');
} finally {
  await fs.rm(root,{recursive:true,force:true});
}
