// Standalone fixture. Real Git verifies that branch edits preserve ancestry and content.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const workspace=await fs.mkdtemp(path.join(os.tmpdir(),'relay-project-check-'));
process.env.DATA_DIR=workspace;
const { bookmarkProject, projectRequest }=await import('../src/projects.mjs');
try {
  const p=await bookmarkProject('https://github.com/example/fixture');
  assert.equal(p.ready,false);
  assert.equal((await bookmarkProject(p.url+'.git')).id,p.id);
  const dir=path.join(workspace,'git-projects',p.id,'repo');
  await fs.mkdir(dir);
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trimEnd();
  git('init','-q','-b','main');
  git('config','user.name','Fixture');git('config','user.email','fixture@localhost');
  await fs.writeFile(path.join(dir,'story.txt'),'base\n');
  git('add','.');git('commit','-qm','base');
  const query=new URLSearchParams();
  const state=()=>projectRequest(p.id,'state',query);
  async function change(action,body={}) {
    return projectRequest(p.id,'change',query,{action,revision:(await state()).revision,...body});
  }
  await change('branch',{name:'draft'});
  await change('save',{path:'story.txt',content:'draft\n'});
  await change('commit',{message:'draft'});
  await change('switch',{ref:'refs/heads/main'});
  await assert.rejects(change('deleteBranch',{ref:'refs/heads/draft'}),/未合并/);
  await change('save',{path:'story.txt',content:'main\n'});
  await change('commit',{message:'main'});
  let s=await change('merge',{ref:'refs/heads/draft'});
  assert.deepEqual(s.conflicts,['story.txt']);
  await change('abort');
  assert.equal(git('show','HEAD:story.txt'),'main');
  s=await change('merge',{ref:'refs/heads/draft'});
  const old=s.revision;
  await change('resolve',{path:'story.txt',side:'theirs'});
  await change('commit',{message:'merge draft'});
  assert.equal(git('show','HEAD:story.txt'),'draft');
  assert.equal(git('rev-list','--parents','-1','HEAD').split(' ').length,3);
  await change('deleteBranch',{ref:'refs/heads/draft'});
  await change('rename',{name:'release'});
  assert.equal((await state()).branch,'release');
  await assert.rejects(change('save',{revision:old,path:'story.txt',content:'outdated'}),/变化/);
  console.log('Git project check passed');
} finally { await fs.rm(workspace,{recursive:true,force:true}); }
