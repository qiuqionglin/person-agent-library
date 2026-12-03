// GitHub 双向同步端到端测试（不需要真的连 GitHub）：
// 在本机起一个模拟的 GitHub API（可以直接改仓库文件，模拟在 GitHub 网页上编辑），验证
//   1. 连接、令牌校验、空仓库首次同步
//   2. 本地改 → 推送；GitHub 上改 → 拉取，且拉取后不会被下一次推送冲掉
//   3. 两边都改：以仓库为准，本机版本另存为副本；删除双向传播（本地进回收站）
//   4. GitHub 上手工新建的 Skill 文件夹会被导入；改名不搬家
//   5. 换机器恢复（id 一致）、两台机器经仓库互相同步、自动同步（推送 + 定期拉取）
//   6. 密钥、令牌、时间戳不进仓库
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const GH_PORT = 7391;
const A_PORT = 7094;
const B_PORT = 7093;
const results = [];
let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${extra !== '' ? ' — ' + extra : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- 模拟 GitHub API ---------------- */
const blobs = new Map();
const trees = new Map();
const commits = new Map();
const refs = new Map(); // branch -> commit sha
const shaOf = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
let apiCalls = 0;

const ghServer = http.createServer(async (req, res) => {
  apiCalls++;
  const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (!/^Bearer \w+/.test(req.headers.authorization || '')) return send(401, { message: 'Bad credentials' });
  if ((req.headers.authorization || '').includes('bad-token')) return send(401, { message: 'Bad credentials' });
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const body = await new Promise((resolve) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });

  let m;
  if (p === '/repos/test/skills' && req.method === 'GET') {
    return send(200, { full_name: 'test/skills', default_branch: 'main', private: true });
  }
  if (p.startsWith('/repos/') && !p.startsWith('/repos/test/skills/')) return send(404, { message: 'Not Found' });

  if ((m = p.match(/^\/repos\/test\/skills\/git\/ref\/heads\/(.+)$/)) && req.method === 'GET') {
    const branch = decodeURIComponent(m[1]);
    if (!refs.has(branch)) return send(404, { message: 'Not Found' });
    return send(200, { ref: `refs/heads/${branch}`, object: { sha: refs.get(branch) } });
  }
  if (p === '/repos/test/skills/git/blobs' && req.method === 'POST') {
    const content = body.encoding === 'base64' ? Buffer.from(body.content, 'base64') : String(body.content);
    const sha = shaOf(content);
    blobs.set(sha, content);
    return send(201, { sha });
  }
  if (p === '/repos/test/skills/git/trees' && req.method === 'POST') {
    const entries = new Map();
    if (body.base_tree && trees.has(body.base_tree)) {
      for (const e of trees.get(body.base_tree)) entries.set(e.path, e);
    }
    for (const e of body.tree || []) {
      if (e.sha === null) entries.delete(e.path);
      else entries.set(e.path, { path: e.path, mode: '100644', type: 'blob', sha: e.sha });
    }
    const list = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
    const sha = shaOf(list);
    trees.set(sha, list);
    return send(201, { sha });
  }
  if (p === '/repos/test/skills/git/commits' && req.method === 'POST') {
    if (!trees.has(body.tree)) return send(422, { message: 'bad tree' });
    const sha = shaOf({ tree: body.tree, parents: body.parents || [], msg: body.message, n: commits.size });
    commits.set(sha, { sha, tree: body.tree, message: body.message, parents: body.parents || [] });
    return send(201, commits.get(sha));
  }
  if ((m = p.match(/^\/repos\/test\/skills\/git\/commits\/(\w+)$/)) && req.method === 'GET') {
    const c = commits.get(m[1]);
    if (!c) return send(404, { message: 'Not Found' });
    return send(200, { sha: c.sha, message: c.message, tree: { sha: c.tree } });
  }
  if (p === '/repos/test/skills/git/refs' && req.method === 'POST') {
    const branch = String(body.ref || '').replace(/^refs\/heads\//, '');
    if (!branch || !commits.has(body.sha)) return send(422, { message: 'bad ref' });
    refs.set(branch, body.sha);
    return send(201, { ref: body.ref, object: { sha: body.sha } });
  }
  if ((m = p.match(/^\/repos\/test\/skills\/git\/refs\/heads\/(.+)$/)) && req.method === 'PATCH') {
    const branch = decodeURIComponent(m[1]);
    if (!refs.has(branch)) return send(404, { message: 'Not Found' });
    if (!commits.has(body.sha)) return send(422, { message: 'bad sha' });
    refs.set(branch, body.sha);
    return send(200, { ref: `refs/heads/${branch}`, object: { sha: body.sha } });
  }
  if ((m = p.match(/^\/repos\/test\/skills\/git\/trees\/(\w+)$/)) && req.method === 'GET') {
    const t = trees.get(m[1]);
    if (!t) return send(404, { message: 'Not Found' });
    return send(200, { sha: m[1], tree: t, truncated: false });
  }
  if ((m = p.match(/^\/repos\/test\/skills\/git\/blobs\/(\w+)$/)) && req.method === 'GET') {
    if (!blobs.has(m[1])) return send(404, { message: 'Not Found' });
    return send(200, { sha: m[1], content: Buffer.from(blobs.get(m[1])).toString('base64'), encoding: 'base64' });
  }
  return send(404, { message: 'Not Found: ' + p });
});
await new Promise((r) => ghServer.listen(GH_PORT, '127.0.0.1', r));

/* ---------------- 两个 Relay 实例 ---------------- */
const procs = [];
function startRelay(port, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  const p = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, DEMO: '1',
      GITHUB_API_BASE: `http://127.0.0.1:${GH_PORT}`,
      GITHUB_SYNC_TICK_MS: '250',
      GITHUB_SYNC_POLL_MS: '500',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  p.stderr.on('data', (d) => process.stderr.write(`[relay:${port}] ${d}`));
  procs.push(p);
  return p;
}
async function waitUp(port) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/healthz`); if (r.ok) return; } catch { /* retry */ }
    await sleep(200);
  }
  throw new Error(`Relay ${port} 启动失败`);
}
async function session(port) {
  const r = await fetch(`http://127.0.0.1:${port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@relay.local', password: 'relay' }) });
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return async (p, method = 'GET', body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
}

const dirA = path.join(os.tmpdir(), 'relay-gh-a');
const dirB = path.join(os.tmpdir(), 'relay-gh-b');
startRelay(A_PORT, dirA);
startRelay(B_PORT, dirB);
await Promise.all([waitUp(A_PORT), waitUp(B_PORT)]);
const a = await session(A_PORT);
const b = await session(B_PORT);


/** 模拟在 GitHub 网页上编辑：改 / 删仓库里的文件并提交到 main */
function remoteEdit(changes, message = 'edit on github') {
  const headSha = refs.get('main');
  const baseTree = commits.get(headSha).tree;
  const entries = new Map(trees.get(baseTree).map((e) => [e.path, e]));
  for (const [p, content] of Object.entries(changes)) {
    if (content === null) { for (const k of [...entries.keys()]) if (k === p || k.startsWith(p + '/')) entries.delete(k); continue; }
    const sha = shaOf(content);
    blobs.set(sha, content);
    entries.set(p, { path: p, mode: '100644', type: 'blob', sha });
  }
  const list = [...entries.values()].sort((x, y) => x.path.localeCompare(y.path));
  const tsha = shaOf(list);
  trees.set(tsha, list);
  const csha = shaOf({ tree: tsha, parents: [headSha], msg: message, n: commits.size });
  commits.set(csha, { sha: csha, tree: tsha, message, parents: [headSha] });
  refs.set('main', csha);
}
const remotePaths = () => trees.get(commits.get(refs.get('main')).tree).map((e) => e.path);
const remoteFile = (p) => { const e = trees.get(commits.get(refs.get('main')).tree).find((x) => x.path === p); return e ? blobs.get(e.sha) : undefined; };

try {
  // ---------- 准备内容 ----------
  await a('/demo', 'DELETE');
  const SECRET = 'sk-gh-secret-' + Math.random().toString(36).slice(2);
  const col = (await a('/collections', 'POST', { name: '写作', desc: '写作相关' })).collection;
  const skill = (await a('/abilities', 'POST', {
    name: 'paper-review', kind: 'Skill', desc: '审阅论文', enabled: true, collectionIds: [col.id],
    body: '# 论文审阅\n1. 读摘要', assets: [{ name: 'templates/review.md', content: '# 审稿意见' }],
  })).ability;
  const weather = (await a('/abilities', 'POST', {
    name: 'weather', kind: 'MCP', desc: '查天气', enabled: true, body: '查天气',
    http: { method: 'GET', url: 'https://api.example.com/weather?city={{city}}', params: [{ name: 'city', required: true }], headers: { 'X-API-Key': SECRET } },
  })).ability;
  const site = (await a('/sites', 'POST', { name: 'arXiv', url: 'https://arxiv.org/', loginPath: '/login', desc: '论文' })).site;
  check('实例 A 准备好内容', !!col && !!skill && !!weather && !!site);

  // ---------- 连接 ----------
  const st0 = await a('/github');
  check('初始未连接', st0.github.connected === false && st0.github.hasToken === false);
  const badRepo = await a('/github', 'PUT', { repo: 'not a repo' });
  check('仓库格式校验', badRepo.status === 400, badRepo.error);
  const cfg = await a('/github', 'PUT', { repo: 'test/skills', branch: 'main', token: 'ghp_test_token', auto: false });
  check('保存连接', cfg.github.connected === true && cfg.github.repo === 'test/skills');
  check('接口不回传令牌', !JSON.stringify(cfg).includes('ghp_test_token'));
  const t = await a('/github/test', 'POST');
  check('测试连接：私有、分支尚不存在', t.ok && t.private === true && t.branchExists === false, JSON.stringify(t).slice(0, 120));
  await a('/github', 'PUT', { token: 'bad-token' });
  const badTest = await a('/github/test', 'POST');
  check('无效令牌给出明确提示', badTest.status === 401 && /令牌/.test(badTest.error || ''), badTest.error);
  await a('/github', 'PUT', { token: 'ghp_test_token' });

  // ---------- 首次同步：空仓库 ----------
  const s1 = await a('/github/sync', 'POST');
  check('首次同步：全部推送', s1.status === 200 && s1.pushed === 2 && s1.pulled === 0 && !!s1.commit, JSON.stringify(s1).slice(0, 160));
  const p1 = remotePaths();
  check('Skill 是标准 SKILL.md 目录', p1.includes('skills/paper-review/SKILL.md') && p1.includes('skills/paper-review/relay.json') && p1.includes('skills/paper-review/templates/review.md'));
  check('网站登录路径与集合写入仓库', p1.includes('sites.json') && p1.includes('manifest.json') && JSON.parse(remoteFile('sites.json')).sites.some((x) => x.url === 'https://arxiv.org/' && x.loginPath === '/login'));
  const allText = [...blobs.values()].join('\n');
  check('密钥 / 令牌没有写进仓库', !allText.includes(SECRET) && !allText.includes('ghp_test_token'));
  check('仓库内容不含时间戳和版本号', !/"(updatedAt|createdAt|versions|exportedAt)"/.test(allText));
  const c1 = commits.size;

  // ---------- 没有变化：不产生提交 ----------
  const s2 = await a('/github/sync', 'POST');
  check('两边一致时不产生提交', s2.pushed === 0 && s2.pulled === 0 && commits.size === c1, JSON.stringify(s2).slice(0, 120));

  // ---------- 本地修改 → 推送 ----------
  await a(`/abilities/${skill.id}`, 'PUT', { body: '# 论文审阅\n1. 读摘要\n2. 查实验' });
  const s3 = await a('/github/sync', 'POST');
  check('本地修改推送到仓库', s3.pushed === 1 && s3.pulled === 0 && remoteFile('skills/paper-review/SKILL.md').includes('2. 查实验'));

  // ---------- 在 GitHub 网页上修改 → 拉取，且不会被下次推送冲掉 ----------
  remoteEdit({ 'skills/paper-review/SKILL.md': remoteFile('skills/paper-review/SKILL.md') + '\n3. GitHub 上加的一步' });
  const s4 = await a('/github/sync', 'POST');
  const sk4 = (await a(`/abilities/${skill.id}`)).ability;
  check('GitHub 上的修改拉到本地', s4.pulled === 1 && s4.pushed === 0 && sk4.content.includes('GitHub 上加的一步'), JSON.stringify(s4).slice(0, 120));
  check('被替换的本地内容进了历史版本', (sk4.versions || []).some((v) => v.reason === 'github'));
  const s4b = await a('/github/sync', 'POST');
  check('拉取后再同步不会冲掉仓库的修改', s4b.pushed === 0 && remoteFile('skills/paper-review/SKILL.md').includes('GitHub 上加的一步'));

  // ---------- 两边都改：仓库为准，本机版本另存副本 ----------
  remoteEdit({ 'skills/paper-review/SKILL.md': '# 论文审阅（仓库版）' });
  await a(`/abilities/${skill.id}`, 'PUT', { body: '# 论文审阅（本机版）' });
  const s5 = await a('/github/sync', 'POST');
  const list5 = (await a('/abilities')).abilities;
  const main5 = (await a(`/abilities/${skill.id}`)).ability;
  const copy5 = list5.find((x) => x.name === 'paper-review（本机冲突副本）');
  check('冲突：仓库版本生效', s5.conflicts === 1 && main5.content.includes('仓库版'), JSON.stringify(s5).slice(0, 140));
  check('冲突：本机版本另存为副本', !!copy5 && (await a(`/abilities/${copy5.id}`)).ability.content.includes('本机版'));
  const sc = await a('/github/sync', 'POST');
  check('冲突副本在同一个提交里推到仓库', remotePaths().some((p) => p.startsWith('skills/paper-review（本机冲突副本）/')) && sc.pushed === 0, JSON.stringify(sc).slice(0, 120));

  // ---------- 本地删除 → 仓库删除 ----------
  await a(`/abilities/${copy5.id}`, 'DELETE');
  await a('/github/sync', 'POST');
  check('本地删除后仓库同步删除', !remotePaths().some((p) => p.includes('本机冲突副本')));

  // ---------- GitHub 上删除 → 本地进回收站 ----------
  remoteEdit({ 'tools/weather': null });
  const s6 = await a('/github/sync', 'POST');
  const trash6 = (await a('/trash')).abilities || (await a('/trash')).items || [];
  check('GitHub 上删除的能力在本地进回收站', s6.deletes >= 1 && !(await a('/abilities')).abilities.some((x) => x.id === weather.id), JSON.stringify(s6).slice(0, 120));
  check('回收站里可以找回', JSON.stringify(trash6).includes(weather.id));

  // ---------- 在 GitHub 上新建一个普通 Skill 文件夹（没有 relay.json） ----------
  remoteEdit({ 'skills/git-helper/SKILL.md': '---\nname: git-helper\ndescription: 整理 git 提交\n---\n# Git 助手' });
  await a('/github/sync', 'POST');
  check('GitHub 上手工新建的 Skill 导入本地', (await a('/abilities')).abilities.some((x) => x.name === 'git-helper' && x.kind === 'Skill'));

  // ---------- 改名不搬家 ----------
  await a(`/abilities/${skill.id}`, 'PUT', { name: '论文审阅' });
  await a('/github/sync', 'POST');
  const p7 = remotePaths();
  check('改名后仍在原文件夹', p7.includes('skills/paper-review/SKILL.md') && !p7.some((x) => x.startsWith('skills/论文审阅/')) && JSON.parse(remoteFile('skills/paper-review/relay.json')).name === '论文审阅');

  // ---------- 另一台机器：从仓库恢复 ----------
  await b('/demo', 'DELETE');
  await b('/github', 'PUT', { repo: 'test/skills', branch: 'main', token: 'ghp_test_token' });
  check('实例 B 初始为空', (await b('/abilities')).abilities.length === 0);
  const sb = await b('/github/sync', 'POST');
  const listB = (await b('/abilities')).abilities;
  check('换机器：能力从仓库恢复', sb.pulled >= 2 && listB.some((x) => x.name === '论文审阅') && listB.some((x) => x.name === 'git-helper'), JSON.stringify(sb).slice(0, 140));
  check('换机器：能力 id 保持一致', listB.some((x) => x.id === skill.id));
  check('换机器：集合、网站及登录路径恢复', (await b('/collections')).collections.some((c) => c.name === '写作') && (await b('/sites')).sites.some((x) => x.login.url === 'https://arxiv.org/login'));
  check('换机器：集合说明不被清空', (await b('/collections')).collections.find((c) => c.name === '写作')?.desc === '写作相关' && JSON.parse(remoteFile('manifest.json')).collections.find((c) => c.name === '写作')?.desc === '写作相关');
  const cB = commits.size;
  check('换机器后两边一致，不产生多余提交', (await b('/github/sync', 'POST')).pushed === 0 && commits.size === cB);

  // ---------- 两台机器来回改 ----------
  const bSkill = listB.find((x) => x.id === skill.id);
  await b(`/abilities/${bSkill.id}`, 'PUT', { body: '# 论文审阅\nB 机器改的' });
  await b('/github/sync', 'POST');
  await a('/github/sync', 'POST');
  check('B 的修改经仓库到达 A', (await a(`/abilities/${skill.id}`)).ability.content.includes('B 机器改的'));

  // 文档超过旧的文本读取上限，仍须逐字节保存并能在另一台机器恢复。
  const bytes = crypto.randomBytes(2 * 1024 * 1024 + 17);
  const digest = crypto.createHash('sha256').update(bytes).digest('hex');
  const name = '课程原件.bin';
  const file = (await a('/documents', 'POST', { type: 'file', fileName: name, data: bytes.toString('base64') })).ability;
  await a('/github/sync', 'POST');
  const remoteOriginal = remoteFile('documents/' + digest + '/' + name);
  check('GitHub 保存真实原件字节', Buffer.isBuffer(remoteOriginal) && remoteOriginal.equals(bytes));
  await b('/github/sync', 'POST');
  const cachePath = path.join(dirB, 'documents', digest);
  check('另一台机器恢复原件', fs.existsSync(cachePath) && fs.readFileSync(cachePath).equals(bytes));
  fs.rmSync(cachePath, { force: true });
  const download = await b('/abilities/' + file.id + '/document');
  check('缓存缺失时下载会从仓库恢复', download.status === 200 && fs.readFileSync(cachePath).equals(bytes));

  // ---------- 自动同步 ----------
  await b('/github', 'PUT', { auto: true });
  await sleep(600);
  const before = commits.size;
  await b('/abilities', 'POST', { name: 'auto-sync-one', kind: 'Prompt', desc: '自动同步', body: 'auto {{x}}', enabled: true });
  let autoOk = false;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    if (remotePaths().some((p) => p.startsWith('prompts/auto-sync-one/'))) { autoOk = true; break; }
  }
  check('自动同步：本地改动自动推送', autoOk, `提交数 ${before} → ${commits.size}`);
  const after = commits.size;
  await sleep(1200);
  check('自动同步：没有变化不产生提交', commits.size === after, `提交数 ${after} → ${commits.size}`);
  remoteEdit({ 'prompts/auto-sync-one/prompt.md': 'auto {{x}} 仓库改过' });
  let pulledOk = false;
  for (let i = 0; i < 40; i++) {
    await sleep(150);
    const lst = (await b('/abilities')).abilities.find((x) => x.name === 'auto-sync-one');
    if (lst && (await b(`/abilities/${lst.id}`)).ability.content.includes('仓库改过')) { pulledOk = true; break; }
  }
  check('自动同步：定期拉取 GitHub 上的改动', pulledOk);

  // ---------- 断开 ----------
  const off = await b('/github', 'DELETE');
  check('断开后不再有令牌', off.github.connected === false && off.github.hasToken === false);
  check('断开只影响本机', (await a('/github')).github.connected === true);

  // ---------- 错误提示 ----------
  await a('/github', 'PUT', { repo: 'test/missing' });
  const wrongTest = await a('/github/test', 'POST');
  check('仓库不存在时提示清楚', wrongTest.status === 404 && /仓库不存在|权限/.test(wrongTest.error || ''), wrongTest.error);
} finally {
  for (const p of procs) { try { p.kill('SIGKILL'); } catch { /* ignore */ } }
  ghServer.close();
  fs.rmSync(dirA, { recursive: true, force: true });
  fs.rmSync(dirB, { recursive: true, force: true });
}

console.log(results.join('\n'));
console.log(`\n通过 ${results.length - failed} · 失败 ${failed}`);
process.exit(failed ? 1 : 0);
