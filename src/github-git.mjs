// Server-managed GitHub storage uses a repository-scoped deploy key and a bare object cache.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { config } from './config.mjs';
import { HttpError } from './util.mjs';

const cacheDir = path.join(config.dataDir, 'github-cache.git');
let ready;

function git(args, { input, env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      encoding: 'buffer', timeout: 90000, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0',
        ...(process.env.RELAY_GIT_SSH_COMMAND ? { GIT_SSH_COMMAND: process.env.RELAY_GIT_SSH_COMMAND } : {}), ...env },
    }, (err, stdout, stderr) => {
      if (err) {
        const message = stderr.toString().trim().slice(-450);
        const conflict = /non-fast-forward|fetch first|failed to update ref/i.test(message);
        reject(new HttpError(conflict ? 409 : 502, conflict ? '资料仓库有了新提交，待重新同步' : 'Git 资料仓库访问失败：' + (message || '连接超时')));
      } else resolve(stdout);
    });
    child.stdin.on('error', () => {}); // The process callback reports any early exit.
    child.stdin.end(input);
  });
}

async function prepare() {
  try { await fs.access(path.join(cacheDir, 'HEAD')); return; }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!ready) ready = git(['init', '--bare', '--quiet', cacheDir]).finally(() => { ready = null; });
  return ready;
}

const run = (args, opts) => git(['--git-dir', cacheDir, ...args], opts);
const trim = value => value.toString('utf8').trim();

async function remoteCommand(repo, command, refs) {
  if (process.env.RELAY_GIT_REMOTE) return run([...command, process.env.RELAY_GIT_REMOTE, ...refs]);
  try { return await run([...command, 'ssh://git@ssh.github.com:443/' + repo + '.git', ...refs]); }
  catch (e) {
    if (!/timed out|reset by peer|connection (refused|closed)|could not resolve|unreachable/i.test(e.message)) throw e;
    return run([...command, 'git@github.com:' + repo + '.git', ...refs]);
  }
}

export async function gitHead(repo, branch) {
  await prepare();
  try {
    await remoteCommand(repo, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head'],
      ['+refs/heads/' + branch + ':refs/relay/storage']);
  } catch (e) {
    if (/couldn't find remote ref/.test(e.message)) return null;
    throw e;
  }
  const output = trim(await run(['rev-parse', 'refs/relay/storage', 'refs/relay/storage^{tree}']));
  const [commitSha, treeSha] = output.split('\n');
  return { commitSha, treeSha };
}

export async function gitTree(treeSha) {
  const result = await run(['ls-tree', '-r', '-l', '-z', treeSha]);
  return result.toString('utf8').split('\0').filter(Boolean).map(line => {
    const i = line.indexOf('\t');
    const [mode, type, sha, size] = line.slice(0, i).trim().split(/\s+/);
    return { path: line.slice(i + 1), sha, type, mode, size: Number(size) };
  });
}

export async function gitReadBlob(sha) {
  await prepare();
  return run(['cat-file', 'blob', sha]);
}
export async function gitWriteBlob(bytes) {
  return trim(await run(['hash-object', '-w', '--stdin'], { input: bytes }));
}

export async function gitPublish(repo, branch, head, entries, message) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'relay-git-index-'));
  const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
  try {
    await run(['read-tree', head?.treeSha || '--empty'], { env });
    const records = entries.map(e => (e.sha ? '100644 ' + e.sha : '0 ' + '0'.repeat(40)) + '\t' + e.path + '\0').join('');
    await run(['update-index', '-z', '--index-info'], { env, input: records });
    const treeSha = trim(await run(['write-tree'], { env }));
    const args = ['-c','user.name=Relay','-c','user.email=relay@users.noreply.github.com','commit-tree',treeSha];
    if (head) args.push('-p', head.commitSha);
    const commitSha = trim(await run(args, { input: message + '\n' }));
    await remoteCommand(repo, ['push', '--quiet'], [commitSha + ':refs/heads/' + branch]);
    await run(['update-ref', 'refs/relay/storage', commitSha]);
    return { commitSha, treeSha };
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
