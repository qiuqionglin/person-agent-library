// Received files are inert data. Relay supplies an artifact and a job identity, never a local path.
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const maxBytes = 1024 * 1024;
const maxItems = 128;
const taskPattern = /^job_[a-z0-9]{1,80}$/;
const filenamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;
const note = '.relay-pending.json';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

async function privateDirectory(dir, create = false) {
  if (create) {
    try { await fs.mkdir(dir,{mode:0o700}); }
    catch(e) { if (e.code!=='EEXIST') throw e; }
  }
  const st=await fs.lstat(dir);
  if (!st.isDirectory() || st.uid!==process.getuid() || (st.mode & 0o077)) {
    throw Error('收件箱必须是当前用户专用目录');
  }
}

async function writePrivate(file, bytes) {
  const handle=await fs.open(file,'wx',0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
}

async function readVerified(file, size, hash) {
  const handle=await fs.open(file,constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const st=await handle.stat();
    if (!st.isFile() || st.size!==size || sha(await handle.readFile())!==hash) throw Error('收件文件校验不符');
  } finally { await handle.close(); }
}

export async function syncDirectory(dir) {
  const handle=await fs.open(dir,constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { await handle.sync(); }
  finally { await handle.close(); }
}

export async function pendingInbox(inbox) {
  await privateDirectory(inbox,true);
  const pending=[];
  for (const d of await fs.readdir(inbox,{withFileTypes:true})) {
    if (!d.isDirectory() || !taskPattern.test(d.name)) continue;
    const record=path.join(inbox,d.name,note);
    try {
      const st=await fs.lstat(record);
      if (st.isFile() && st.size<=512 && st.uid===process.getuid()) pending.push(record);
    } catch(e) { if(e.code!=='ENOENT') throw e; }
  }
  if (pending.length) await syncDirectory(inbox);
  return pending;
}

export async function receiveTransfer(inbox, job) {
  const a=job.artifact;
  if (!taskPattern.test(job.task_id) || !a || typeof a.filename!=='string' || !filenamePattern.test(a.filename) ||
      typeof a.data_base64!=='string' || a.data_base64.length>4*Math.ceil(maxBytes/3) ||
      typeof a.sha256!=='string' || !/^[a-f0-9]{64}$/.test(a.sha256)) throw Error('收件文件元数据无效');
  const bytes=Buffer.from(a.data_base64,'base64');
  if (bytes.length>maxBytes || bytes.toString('base64')!==a.data_base64 || sha(bytes)!==a.sha256) throw Error('收件文件完整性校验失败');
  await privateDirectory(inbox,true);
  const target=path.join(inbox,job.task_id);
  const receipt={task_id:job.task_id,received:{sha256:a.sha256,size_bytes:bytes.length}};

  // Idempotent publication: an existing file may be acknowledged only after verifying its bytes.
  const existing=await fs.lstat(target).catch(e=>{ if (e.code!=='ENOENT') throw e; });
  if (existing) {
    await privateDirectory(target);
    await readVerified(path.join(target,a.filename),bytes.length,a.sha256);
    return receipt;
  }
  const entries=await fs.readdir(inbox);
  if (entries.length>=maxItems) throw Error('设备收件箱已满，请整理收件箱后重新提交');
  const tmp=await fs.mkdtemp(path.join(inbox,'.stage-'));
  try {
    const file=path.join(tmp,a.filename);
    await writePrivate(file,bytes);
    await readVerified(file,bytes.length,a.sha256);
    await writePrivate(path.join(tmp,note),JSON.stringify(receipt));
    await syncDirectory(tmp);
    // Files and their durable delivery receipt become visible together.
    await fs.rename(tmp,target);
  } finally {
    await fs.rm(tmp,{force:true,recursive:true});
  }
  return receipt;
}

export function inboxReceipt(inbox, taskId) {
  if (!taskPattern.test(taskId)) throw Error('收件任务标识无效');
  return path.join(inbox,taskId,note);
}
