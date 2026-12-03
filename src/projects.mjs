import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { config } from './config.mjs';
import { assert, HttpError } from './util.mjs';

const root = path.join(config.dataDir, 'git-projects');
const locks = new Set();
const jobs = new Map();
const queues = new Map();
const revisions = new Map();
const limit = 1024 * 1024;
const repoPath = id => path.join(root, id, 'repo');
const rev = id => {
  if (!revisions.has(id)) revisions.set(id, randomUUID());
  return revisions.get(id);
};
const trim = bytes => bytes.toString().trimEnd();
const list = bytes => bytes.toString().split('\0').filter(Boolean);

function git(cwd, args, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const env = { PATH: process.env.PATH, HOME: root, LANG: 'C', GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https',
      GIT_EDITOR: 'true', GIT_LITERAL_PATHSPECS: '1', GIT_LFS_SKIP_SMUDGE: '1' };
    for (const name of ['HTTPS_PROXY','HTTP_PROXY','NO_PROXY','https_proxy','http_proxy','no_proxy']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const args2 = ['-c','core.hooksPath=/dev/null','-c','protocol.file.allow=never',
      '-c','http.followRedirects=false','-c','credential.helper=','-c','core.quotePath=false',
      '-c','user.name=Relay','-c','user.email=relay@localhost',...args];
    execFile('git', args2, { cwd, env, timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' },
      (err, stdout, stderr) => err ? reject(new HttpError(409, trim(stderr).slice(-700) || trim(stdout).slice(-700) || 'Git 操作未完成')) : resolve(stdout));
  });
}

async function exists(file) {
  try { await fs.lstat(file); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

export async function bookmarkProject(url) {
  const m = /^https:\/\/github\.com\/([a-z\d-]+)\/([\w.-]+?)\/?$/i.exec(String(url || '').trim().replace(/\.git\/?$/i, ''));
  assert(m && !['.','..'].includes(m[2]), 400, '请输入 GitHub 仓库首页地址');
  const name = m[1] + '/' + m[2];
  const id = createHash('sha256').update(name.toLowerCase()).digest('hex').slice(0,24);
  const dir = path.join(root, id);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const meta = { id, name, url: 'https://github.com/' + name, created: new Date().toISOString() };
  const temp = path.join(dir, randomUUID()+'.tmp');
  await fs.writeFile(temp, JSON.stringify(meta));
  try { await fs.link(temp, path.join(dir, 'project.json')); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
  finally { await fs.unlink(temp); }
  return project(id);
}

async function project(id) {
  assert(/^[a-f0-9]{24}$/.test(id), 404, '项目不存在');
  const file = path.join(root,id,'project.json');
  assert(await exists(file), 404, '项目不存在');
  return { ...JSON.parse(await fs.readFile(file,'utf8')), ready: await exists(repoPath(id)), job: jobs.get(id) || null, revision: rev(id) };
}

export async function projects() {
  await fs.mkdir(root,{recursive:true,mode:0o700});
  const ids = (await fs.readdir(root)).filter(s => /^[a-f0-9]{24}$/.test(s));
  const items = await Promise.all(ids.map(async id => (await exists(path.join(root,id,'project.json'))) ? project(id) : null));
  return items.filter(Boolean).sort((a,b)=>a.name.localeCompare(b.name));
}

function checkRevision(id, expected) {
  assert(!locks.has(id),409,'项目正在处理，请稍后刷新');
  assert(expected === rev(id),409,'项目已有变化，请刷新后重试');
}

export async function importProject(id, expected) {
  const p = await project(id);
  if (p.ready || jobs.get(id)?.active) return p;
  checkRevision(id, expected);
  locks.add(id);
  jobs.set(id,{active:true, label:'正在克隆仓库和提交历史'});
  const dir = path.join(root,id);
  // Publish only a complete clone. A failed or interrupted import can be retried.
  (async () => {
    const tmp = path.join(dir,'cloning');
    try {
      await fs.rm(tmp,{recursive:true,force:true});
      await git(dir,['clone','--origin','upstream','--',p.url+'.git',tmp],20*60*1000);
      await fs.rename(tmp,repoPath(id));
      jobs.delete(id);
    } catch (e) {
      jobs.set(id,{active:false,error:e.message});
      await fs.rm(tmp,{recursive:true,force:true}).catch(()=>{});
    } finally { revisions.set(id,randomUUID()); locks.delete(id); }
  })();
  return project(id);
}

async function state(id) {
  const p = await project(id);
  if (!p.ready || locks.has(id)) return {...p,busy:locks.has(id)};
  return {...p,...await repositoryStatus(repoPath(id))};
}

async function repositoryStatus(dir) {
  const raw = await Promise.all([
    git(dir,['symbolic-ref','--short','HEAD']),
    git(dir,['for-each-ref','--format=%(refname)%09%(symref)','refs/heads','refs/remotes/upstream']),
    git(dir,['status','--porcelain=v1','--no-renames','-z','--untracked-files=all']),
    exists(path.join(dir,'.git','MERGE_HEAD')),exists(path.join(dir,'.git','CHERRY_PICK_HEAD')),
  ]);
  const refs=trim(raw[1]).split('\n').filter(Boolean).filter(s=>!s.split('\t')[1]).map(s=>s.split('\t')[0]);
  const changes=list(raw[2]).map(s=>({status:s.slice(0,2),path:s.slice(3)}));
  const conflicts=changes.filter(c=>/^(DD|AU|UD|UA|DU|AA|UU)$/.test(c.status)).map(c=>c.path);
  return {branch:trim(raw[0]),refs,changes,conflicts,operation:raw[3]?'merge':raw[4]?'cherry-pick':null};
}

async function validBranch(dir,name) {
  assert(typeof name==='string' && name && !name.startsWith('-') && !name.startsWith('@') && !/[\u0000-\u0020]/.test(name),400,'无效分支名');
  await git(dir,['check-ref-format','--branch',name]);
}

function parts(name,allowRoot=false) {
  assert(typeof name==='string' && !name.includes('\\') && !/[\u0000-\u001f]/.test(name),400,'无效路径');
  if (allowRoot && name==='') return [];
  const bits=name.split('/');
  assert(bits.every(b=>b && b!=='.' && b!=='..' && b.toLowerCase()!=='.git'),400,'无效项目路径');
  return bits;
}

async function safePath(dir,name,allowRoot=false) {
  let target=dir;
  for (const bit of parts(name,allowRoot)) {
    target=path.join(target,bit);
    if (await exists(target)) assert(!(await fs.lstat(target)).isSymbolicLink(),400,'符号链接不能作为编辑路径');
  }
  return target;
}

async function fileView(dir,name) {
  const file=await safePath(dir,name);
  if (!await exists(file)) return {path:name,content:'',missing:true};
  const st=await fs.stat(file);
  assert(st.isFile() && st.size<=limit,400,'网页编辑支持 1 MiB 以内的 UTF-8 文本文件');
  const bytes=await fs.readFile(file);
  let content;
  try { content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes); } catch {}
  assert(content!==undefined && !content.includes('\0'),400,'此文件为二进制，无法作为文本编辑');
  return {path:name,content};
}

async function checkedRef(dir,ref) {
  assert(typeof ref==='string' && /^refs\/(heads|remotes\/upstream)\//.test(ref) && !/[\s\u0000-\u001f]/.test(ref),400,'请选择项目分支');
  await git(dir,['check-ref-format',ref]);
  await git(dir,['show-ref','--verify','--quiet',ref]);
  return ref;
}

async function browse(dir,query) {
  const name=query.get('path')||'';
  const location=await safePath(dir,name,true);
  const entries=(await fs.readdir(location,{withFileTypes:true})).filter(e=>e.name.toLowerCase()!=='.git')
    .map(e=>({name:e.name,type:e.isDirectory()?'dir':e.isFile()?'file':'link'}))
    .sort((a,b)=>Number(b.type==='dir')-Number(a.type==='dir')||a.name.localeCompare(b.name));
  return {path:name,entries};
}

async function history(dir,query) {
  const ref=query.get('ref');
  if (ref) await checkedRef(dir,ref);
  const skip=Number(query.get('skip')||0);
  assert(Number.isSafeInteger(skip)&&skip>=0,400,'历史分页无效');
  if (!ref && !(await git(dir,['for-each-ref','--count=1','refs/heads'])).length) return {commits:[]};
  const out=await git(dir,['log','-40','--skip='+skip,'--format=%H%x00%an%x00%as%x00%s',ref||'HEAD','--']);
  return {commits:trim(out).split('\n').filter(Boolean).map(l=>{
    const [sha,author,date,subject]=l.split('\0'); return {sha,author,date,subject};
  })};
}

async function change(dir,b,s) {
  const clean = () => assert(!s.operation && !s.changes.length,409,'请先提交当前修改或完成合并');
  switch (b.action) {
    case 'fetch':
      await git(dir,['fetch','--prune','upstream'],180000); break;
    case 'branch':
      clean();
      await validBranch(dir,b.name);
      await git(dir,['switch','-c',b.name,...(b.ref?[await checkedRef(dir,b.ref)]:[])]); break;
    case 'rename':
      clean();
      await validBranch(dir,b.name);
      await git(dir,['branch','-m',b.name]); break;
    case 'deleteBranch':
      clean();
      assert(b.ref?.startsWith('refs/heads/'),400,'请选择本地分支');
      await checkedRef(dir,b.ref);
      assert(b.ref!=='refs/heads/'+s.branch,409,'请先切换到其他分支');
      await git(dir,['merge-base','--is-ancestor',b.ref,'HEAD']).catch(()=>{throw new HttpError(409,'此分支还有未合并的提交');});
      await git(dir,['branch','-d','--',b.ref.slice(11)]); break;
    case 'switch':
      clean();
      assert(b.ref?.startsWith('refs/heads/'),400,'请选择本地分支');
      await checkedRef(dir,b.ref); await git(dir,['switch','--',b.ref.slice(11)]); break;
    case 'save': {
      const file=await safePath(dir,b.path);
      assert(typeof b.content==='string' && !b.content.includes('\0') && Buffer.byteLength(b.content)<=limit,400,'文件超过文本编辑范围');
      if (await exists(file)) {
        assert(!b.create,409,'同名文件已存在');
        await fileView(dir,b.path);
      }
      await fs.mkdir(path.dirname(file),{recursive:true});
      const tmp=await fs.mkdtemp(path.join(dir,'.git','edit-'));
      try {
        const staged=path.join(tmp,'file');
        const mode=await exists(file)?(await fs.stat(file)).mode:0o644;
        await fs.writeFile(staged,b.content,{mode}); await fs.rename(staged,file);
      } finally { await fs.rm(tmp,{recursive:true,force:true}); }
      await git(dir,['add','--',b.path]); break;
    }
    case 'remove': {
      await safePath(dir,b.path);
      await git(dir,['rm','-f','--',b.path]); break;
    }
    case 'commit':
      assert(!s.conflicts.length,409,'请先处理冲突文件');
      assert(typeof b.message==='string' && b.message.trim() && b.message.length<=10000,400,'请填写提交说明');
      await git(dir,['commit','-m',b.message]); break;
    case 'merge': {
      clean();
      const ref=await checkedRef(dir,b.ref);
      try { await git(dir,['merge','--no-ff','--no-commit',ref]); }
      catch(e) { if (!await exists(path.join(dir,'.git','MERGE_HEAD'))) throw e; }
      break;
    }
    case 'pick':
      clean();
      assert(/^[a-f0-9]{40}$/.test(b.sha),400,'请选择一条提交');
      try { await git(dir,['cherry-pick',b.sha]); }
      catch(e) { if (!await exists(path.join(dir,'.git','CHERRY_PICK_HEAD'))) throw e; }
      break;
    case 'resolve': {
      assert(s.conflicts.includes(b.path),409,'文件不再有冲突');
      assert(['ours','theirs'].includes(b.side),400,'请选择版本');
      parts(b.path);
      await safePath(dir,path.posix.dirname(b.path)==='.'?'':path.posix.dirname(b.path),true);
      const staged=trim(await git(dir,['ls-files','-u','--',b.path]));
      const stage=b.side==='ours'?'2':'3';
      if (staged.split('\n').some(l=>l.split('\t')[0].endsWith(' '+stage))) {
        await git(dir,['checkout','--'+b.side,'--',b.path]); await git(dir,['add','--',b.path]);
      } else { await git(dir,['rm','-f','--',b.path]); }
      break;
    }
    case 'abort':
      assert(s.operation,409,'没有待处理的合并');
      await git(dir,[s.operation,'--abort']); break;
    default: throw new HttpError(400,'未知的 Git 操作');
  }
}

// Reads and writes share the same per-repository lock. The revision guards stale browser tabs.
export async function projectRequest(id,action,query,body) {
  const previous = queues.get(id) || Promise.resolve();
  const next = previous.catch(() => {}).then(() => dispatch(id,action,query,body));
  queues.set(id,next);
  try { return await next; }
  finally { if (queues.get(id) === next) queues.delete(id); }
}

async function dispatch(id,action,query,body) {
  if (action==='state') return state(id);
  const p=await project(id);
  assert(p.ready,409,'请先导入代码');
  if (action==='change') checkRevision(id,body.revision);
  assert(!locks.has(id),409,'项目正在处理，请稍后刷新');
  locks.add(id);
  const dir=repoPath(id);
  try {
    if (action==='tree') return await browse(dir,query);
    if (action==='file') return await fileView(dir,query.get('path'));
    if (action==='history') return await history(dir,query);
    if (action==='diff') {
      const ref=query.get('ref');
      if(ref) await checkedRef(dir,ref);
      const file=query.get('path');
      const args=['diff','--no-ext-diff','--no-textconv','--no-renames'];
      if(file) parts(file); else args.push('--name-only','-z');
      args.push(...(ref?['HEAD...'+ref]:['--cached']),'--');
      if(file)args.push(file);
      const bytes=await git(dir,args);
      return file?{text:bytes.subarray(0,262144).toString()+(bytes.length>262144?'\n… 差异超过预览长度。':'')}:{files:list(bytes)};

    }
    assert(action==='change',404,'未知项目接口');
    const s=await repositoryStatus(dir);
    await change(dir,body,s);
  } finally {
    if(action==='change') revisions.set(id,randomUUID());
    locks.delete(id);
  }
  return state(id);
}
