// GitHub 同步：把能力库（Skill / Prompt / MCP / Workflow / 资料）与网站收藏存到一个私有仓库，
// 让 GitHub 充当数据的存储后端。
//
// 能力和链接是可编辑的文本，上传原件是 Git 二进制对象：
//   manifest.json / README.md / sites.json
//   skills/<名称>/SKILL.md + relay.json + 附属文件
//   prompts|tools|workflows|resources/<名称>/...
// 不包含任何密码、令牌、Cookie、API Key —— 这些只保存在本机加密的数据文件里。
//
// 推送用 Git Data API 一次提交完成（不会给每个文件产生一条提交记录），
// 拉取时按「同名覆盖」导回，本地已有的内容会先进历史版本，不会被直接丢掉。
import http from 'node:http';
import https from 'node:https';
import { config } from './config.mjs';
import { db, tables } from './store.mjs';
import { seal, unseal } from './secrets.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { documentPath, documentRef, hasOriginal, saveOriginal, MAX_DOCUMENT_BYTES } from './documents.mjs';
import { gitHead, gitTree, gitReadBlob, gitWriteBlob, gitPublish } from './github-git.mjs';
import { exportBundle, importBundle } from './importer.mjs';
import { saveSite, normalizeSiteUrl } from './library.mjs';
import { normalizeLoginPath } from './site-login.mjs';
import { HttpError, iso, uid } from './util.mjs';

const settings = () => {
  if (!db.db.settings || typeof db.db.settings !== 'object') db.db.settings = {};
  return db.db.settings;
};

export function githubSettings() {
  const s = settings();
  if (config.github.managedRepo) {
    s.github ||= {};
    Object.assign(s.github, { repo: config.github.managedRepo, branch: config.github.managedBranch, auto: true });
  }
  return s.github || null;
}

/** 给界面的状态视图：永远不返回令牌本身 */
export function githubStatus() {
  const g = githubSettings();
  return {
    connected: !!(g?.repo && (g.tokenSealed || config.github.managedRepo)),
    managed: !!config.github.managedRepo,
    repo: g?.repo || '',
    branch: g?.branch || '',
    auto: !!g?.auto,
    hasToken: !!g?.tokenSealed,
    lastPushAt: g?.lastPushAt || null,
    lastPullAt: g?.lastPullAt || null,
    lastCommit: g?.lastCommit || null,
    lastError: g?.lastError || null,
  };
}

/** 保存连接配置。token 不传表示沿用已保存的令牌，传空字符串表示清除。 */
export function saveGithubConfig(input = {}) {
  if (config.github.managedRepo) throw new HttpError(409, '本台服务器的资料仓库由部署配置管理');
  const s = settings();
  const g = s.github || {};
  if (input.repo !== undefined) {
    const repo = String(input.repo || '')
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new HttpError(400, '仓库格式应为「用户名/仓库名」，例如 qiuyu/skills');
    g.repo = repo;
  }
  if (input.branch !== undefined) g.branch = String(input.branch || '').trim().replace(/[^\w./-]/g, '').slice(0, 200);
  if (input.token !== undefined) {
    const t = String(input.token || '').trim();
    g.tokenSealed = t ? seal(t) : null;
  }
  if (input.auto !== undefined) g.auto = !!input.auto;
  g.repo ||= '';
  g.branch ||= '';
  s.github = g;
  db.save();
  return githubStatus();
}

function requireConfig() {
  const g = githubSettings();
  if (!g?.repo) throw new HttpError(400, '请先填写 GitHub 仓库（格式：用户名/仓库名）');
  if (!g?.tokenSealed && !config.github.managedRepo) throw new HttpError(400, '请先填写 GitHub 访问令牌');
  return g;
}

function apiUrl(path) {
  return config.github.apiBase.replace(/\/$/, '') + path;
}

/** GitHub 请求用的代理：GITHUB_PROXY 或环境里的 https_proxy（很多服务器直连 GitHub 会超时） */
function proxyFor(target) {
  const raw = process.env.GITHUB_PROXY || process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY || '';
  if (!raw) return null;
  const u = new URL(target);
  if (u.protocol !== 'https:') return null; // 只给 https（真实 GitHub）走代理，本机模拟测试不受影响
  const skip = (process.env.no_proxy || process.env.NO_PROXY || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (skip.some((x) => x === u.hostname || (x.startsWith('.') && u.hostname.endsWith(x)))) return null;
  return new URL(raw);
}

/** 通过 HTTP 代理的 CONNECT 隧道发请求；只在设置了代理且目标是 https 时使用 */
function requestViaProxy(target, { method, headers, body, timeoutMs, proxy }) {
  return new Promise((resolve, reject) => {
    const u = new URL(target);
    const auth = proxy.username
      ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64') }
      : {};
    const connectReq = http.request({
      host: proxy.hostname,
      port: proxy.port || 80,
      method: 'CONNECT',
      path: `${u.hostname}:${u.port || 443}`,
      headers: auth,
      timeout: timeoutMs,
    });
    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error(`代理返回 HTTP ${res.statusCode}`)); return; }
      const req = https.request({
        host: u.hostname,
        port: u.port || 443,
        path: u.pathname + u.search,
        method,
        headers,
        socket,
        servername: u.hostname,
        timeout: timeoutMs,
      }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, ok: r.statusCode >= 200 && r.statusCode < 300, headers: r.headers, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('timeout', () => req.destroy(new Error('请求超时')));
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
    connectReq.on('timeout', () => connectReq.destroy(new Error('连接超时')));
    connectReq.on('error', reject);
    connectReq.end();
  });
}

/** 调用 GitHub REST API；出错时转成中文的 HttpError。 */
async function gh(method, path, body, { allow404 = false } = {}) {
  const g = requireConfig();
  const token = unseal(g.tokenSealed);
  if (!token) throw new HttpError(400, 'GitHub 访问令牌无法读取，请重新填写');
  const headers = {
    authorization: 'Bearer ' + token,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'relay-agent-hub',
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const url = apiUrl(path);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const proxy = proxyFor(url);
  let r;
  try {
    if (proxy) {
      r = await requestViaProxy(url, { method, headers, body: payload, timeoutMs: config.github.timeoutMs, proxy });
    } else {
      const res = await fetch(url, {
        method,
        headers,
        body: payload,
        signal: AbortSignal.timeout(config.github.timeoutMs),
      });
      r = { status: res.status, ok: res.ok, headers: Object.fromEntries(res.headers), text: await res.text() };
    }
  } catch (e) {
    const reason = e?.cause?.code || e?.cause?.message || e.message;
    throw new HttpError(502, `连接 GitHub 失败（${reason}）。如果这台机器访问 GitHub 需要代理，请设置 HTTPS_PROXY 或 GITHUB_PROXY`);
  }
  const text = r.text;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 响应 */ }
  if (allow404 && r.status === 404) return { status: 404, data };
  if (!r.ok) {
    const msg = String(data?.message || text || '').slice(0, 300);
    if (r.status === 401) throw new HttpError(401, 'GitHub 访问令牌无效或已过期，请重新填写');
    if (r.status === 403 && /rate limit/i.test(msg)) {
      const reset = Number(r.headers['x-ratelimit-reset']) * 1000;
      throw new HttpError(429, `GitHub 接口暂时限流${reset ? `，约 ${new Date(reset).toLocaleTimeString('zh-CN')} 后恢复` : ''}，请稍后再试`);
    }
    if (r.status === 404) throw new HttpError(404, `GitHub 仓库不存在，或令牌没有访问它的权限（${msg}）`);
    if (r.status === 409 || r.status === 422) throw new HttpError(r.status, `GitHub 拒绝了这次写入：${msg}`);
    throw new HttpError(502, `GitHub 返回 HTTP ${r.status}：${msg}`);
  }
  return { status: r.status, data };
}

async function resolveBranch() {
  const g = requireConfig();
  if (g.branch) return g.branch;
  const { data } = await gh('GET', `/repos/${g.repo}`);
  g.branch = data.default_branch || 'main';
  db.save();
  return g.branch;
}

/** 分支当前指向的提交与根目录树；空仓库返回 null */
async function headInfo(repo, branch) {
  if (config.github.managedRepo) return gitHead(repo, branch);
  const ref = await gh('GET', `/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, undefined, { allow404: true });
  if (ref.status === 404) return null;
  const commitSha = ref.data.object.sha;
  const commit = await gh('GET', `/repos/${repo}/git/commits/${commitSha}`);
  return { commitSha, treeSha: commit.data.tree.sha };
}

/* ================= 同步引擎（双向、三方比对） =================
 *
 * 仓库里每个能力是一个文件夹（skills/<名>/SKILL.md + relay.json …），网站收藏在 sites.json，集合在 manifest.json。
 * 每次同步完记下「基线」：每个能力在仓库里的文件夹和内容指纹、以及对应的提交。下一次同步时三方比较：
 *   只有本地改了      → 写进仓库
 *   只有仓库改了      → 更新本地（旧内容进历史版本）
 *   两边都改了        → 以仓库为准；本地那份另存为「（本机冲突副本）」，两份都不丢
 *   一边删了另一边没动 → 两边都删（本地进回收站，仓库可从提交历史找回）
 *   一边删了另一边改了 → 保留改过的那份
 * 内容指纹只取「会写进仓库的内容」（不含时间戳 / 版本号 / 密钥），所以同样的内容在任何机器上都得到同样的指纹。
 */

const MANAGED_DIRS = ['skills', 'prompts', 'tools', 'workflows', 'resources'];
const catalogFile = '资料目录.md';
const SYNC_FILES = ['manifest.json', 'sites.json', 'README.md', catalogFile];
const isDocumentPath = (p) => /^documents\/[a-f0-9]{64}\/[^/]+$/.test(p);
const originalPath = doc => 'documents/' + doc.sha256 + '/' + doc.name;
const isAbilityPath = (p) => MANAGED_DIRS.some((d) => p.startsWith(d + '/')) && p.split('/').length >= 3;
const dirOf = (p) => p.split('/').slice(0, 2).join('/');
const hashOf = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);

/** 一个能力文件夹的指纹：路径（相对文件夹）+ 内容，排序后取哈希 */
function folderHash(files) {
  return hashOf(files.map((f) => `${f.rel}\u0000${f.content}`).sort().join('\u0001'));
}

/** 把一组「仓库路径 → 内容」按能力文件夹分组 */
function groupByFolder(files) {
  const out = new Map();
  for (const f of files) {
    if (!isAbilityPath(f.name)) continue;
    const dir = dirOf(f.name);
    if (!out.has(dir)) out.set(dir, []);
    out.get(dir).push({ name: f.name, rel: f.name.slice(dir.length + 1), content: f.content });
  }
  return out;
}

/** 文件夹里 relay.json 记录的能力 id（没有 relay.json 的是手工加的普通文件夹） */
function folderId(list) {
  const meta = list.find((f) => f.rel === 'relay.json');
  if (!meta) return null;
  try { return JSON.parse(meta.content).id || null; } catch { return null; }
}

/** 本地快照：每个能力导出成仓库里的样子，算好指纹 */
function localSnapshot(dirHints) {
  const bundle = exportBundle({ sync: true, dirHints });
  const byId = new Map();
  const groups = groupByFolder(bundle.files);
  const originals = new Map(db.db[tables.ABILITIES].filter(a => a.document && !a.deletedAt).map(a => [a.id, a.document]));
  for (const [id, dir] of Object.entries(bundle.dirs)) {
    const list = groups.get(dir) || [];
    byId.set(id, { id, dir, files: list, hash: folderHash(list), document: originals.get(id) });
  }
  const manifest = bundle.files.find((f) => f.name === 'manifest.json')?.content || '';
  return { byId, manifest, sites: sitesFile(), count: bundle.count };
}

function libraryCatalog(snapshot) {
  const link = path => './' + path.split('/').map(encodeURIComponent).join('/');
  const sections = new Map([['resources','资料'], ['skills','Skills'], ['prompts','Prompts'], ['workflows','Workflows'], ['tools','工具']]);
  const lines = ['# 资料目录', '', '点标题查看正文、链接与备注。上传的文档可以直接打开原件。'];
  for (const [folder, title] of sections) {
    const items = [...snapshot.byId.values()].filter(x => x.dir.startsWith(folder + '/'));
    if (!items.length) continue;
    lines.push('', '## ' + title, '');
    for (const x of items.sort((a, b) => a.dir.localeCompare(b.dir, 'zh'))) {
      const meta = JSON.parse(x.files.find(f => f.rel === 'relay.json').content);
      const label = meta.name.replace(/[\r\n]/g, ' ').replace(/([\\\[\]])/g, '\\$1');
      const source = x.document ? ' · [原件](' + link(originalPath(x.document)) + ')' : '';
      lines.push('- [' + label + '](' + link(x.dir) + ')' + source);
    }
  }
  return lines.join('\n') + '\n';
}

/** 网站收藏：只同步名称、地址、说明、标记和颜色；登录状态与账号不进仓库 */
function sitesFile() {
  const sites = db.db[tables.SITES]
    .map(({ name, url, desc, mark, color, loginPath }) => ({ name, url, desc: desc || '', mark: mark || '', color: color || '', ...(loginPath ? { loginPath } : {}) }))
    .sort((x, y) => (x.url < y.url ? -1 : x.url > y.url ? 1 : 0));
  return JSON.stringify({ format: 'relay-sites@1', sites }, null, 2);
}

function parseSites(content) {
  try {
    const d = JSON.parse(content);
    return Array.isArray(d?.sites) ? d.sites.filter((s) => s && s.url) : [];
  } catch { return []; }
}

async function listTree(repo, treeSha) {
  if (config.github.managedRepo) return gitTree(treeSha);
  const tree = await gh('GET', `/repos/${repo}/git/trees/${treeSha}?recursive=1`);
  if (tree.data.truncated) throw new HttpError(502, '仓库文件太多，GitHub 没有返回完整列表；请减少仓库里与 Relay 无关的文件');
  return tree.data.tree || [];
}

async function readBlob(repo, sha) {
  if (config.github.managedRepo) return gitReadBlob(sha);
  const b = await gh('GET', `/repos/${repo}/git/blobs/${sha}`);
  return Buffer.from(b.data.content || '', b.data.encoding === 'base64' ? 'base64' : 'utf8');
}

async function writeBlob(repo, content, binary = false) {
  if (config.github.managedRepo) return gitWriteBlob(content);
  const b = await gh('POST', `/repos/${repo}/git/blobs`, binary
    ? { content: content.toString('base64'), encoding: 'base64' } : { content, encoding: 'utf-8' });
  return b.data.sha;
}

async function readRemote(repo, head) {
  if (!head) return { files: [], shas: new Map() };
  const all = (await listTree(repo, head.treeSha)).filter(e => e.type === 'blob');
  const entries = all.filter(e => isAbilityPath(e.path) || SYNC_FILES.includes(e.path));
  const shas = new Map(all.map(e => [e.path, e.sha]));
  if (all.some(e => isDocumentPath(e.path) && e.size > MAX_DOCUMENT_BYTES)) throw new HttpError(413, '仓库文档超过单个原件 20 MiB 上限');
  const cache = new Map();
  const files = [];
  const queue = [...entries];
  const worker = async () => {
    while (queue.length) {
      const e = queue.shift();
      if (e.size > 2 * 1024 * 1024) continue; // 超大文件不当作能力内容
      let content = cache.get(e.sha);
      if (content === undefined) {
        content = (await readBlob(repo, e.sha)).toString('utf8');
        cache.set(e.sha, content);
      }
      if (content.includes('\u0000')) continue; // 二进制文件（图片等）不参与同步
      files.push({ name: e.path, content });
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, worker));
  return { files, shas };
}

/** 仓库里的集合（manifest.json）补到本地：按名称，只增不删 */
function applyRemoteCollections(content, baseManifest) {
  let created = 0;
  let base = new Map();
  try { base = new Map((JSON.parse(baseManifest || '{}').collections || []).map((c) => [c.name, c])); } catch { /* 没有基线 */ }
  try {
    const m = JSON.parse(content);
    for (const c of m.collections || []) {
      if (!c?.name) continue;
      const local = db.db[tables.COLLECTIONS].find((x) => x.name === c.name);
      if (!local) {
        db.db[tables.COLLECTIONS].push({ id: uid('col'), name: String(c.name).slice(0, 80), desc: String(c.desc || '').slice(0, 300), color: c.color || '#6e79bd', createdAt: iso() });
        created++;
        continue;
      }
      const b = base.get(c.name);
      const remoteChanged = !b || (b.desc || '') !== (c.desc || '') || (b.color || '') !== (c.color || '');
      // 本机这边没有说明（比如刚从能力的 relay.json 建出来的空集合）也以仓库为准
      if ((remoteChanged || !local.desc) && c.desc && local.desc !== c.desc) local.desc = String(c.desc).slice(0, 300);
      if (remoteChanged && c.color && local.color !== c.color) local.color = c.color;
    }
  } catch { /* manifest 损坏时不影响能力本身 */ }
  return created;
}

/**
 * 网站收藏的三方合并（按地址对应）：
 *   仓库新增 → 本地新增；仓库删了且本地没改 → 本地删（只删没有账号的站点，已登录的不动）；
 *   名称/说明改动 → 以改动的一方为准
 */
function mergeSites(baseList, remoteList, stat) {
  const key = (s) => { try { return normalizeSiteUrl(s.url); } catch { return null; } };
  const sig = (s) => JSON.stringify([s.name || '', s.desc || '', s.mark || '', s.color || '', s.loginPath || '']);
  const base = new Map(baseList.map((s) => [key(s), s]).filter(([k]) => k));
  const remote = new Map(remoteList.map((s) => [key(s), s]).filter(([k]) => k));
  for (const [url, r] of remote) {
    let loginPath;
    try { loginPath = normalizeLoginPath(r.loginPath, url); } catch { continue; }
    const local = db.db[tables.SITES].find((s) => s.url === url);
    const b = base.get(url);
    if (!local) {
      if (b && sig(b) === sig(r)) continue; // 本地删掉了、仓库没改：保持删除
      try { saveSite({ name: r.name, url, desc: r.desc, mark: r.mark, color: r.color, loginPath }); stat.sitesCreated++; } catch { /* 无效地址跳过 */ }
      continue;
    }
    const remoteChanged = !b || sig(b) !== sig(r);
    if (remoteChanged && sig(local) !== sig(r)) {
      Object.assign(local, { name: String(r.name || local.name).slice(0, 100), desc: String(r.desc || '').slice(0, 400), mark: String(r.mark || local.mark).slice(0, 4), color: r.color || local.color, loginPath });
      stat.sitesUpdated++;
    }
  }
  for (const [url, b] of base) {
    if (remote.has(url)) continue;
    const i = db.db[tables.SITES].findIndex((s) => s.url === url);
    if (i < 0) continue;
    const local = db.db[tables.SITES][i];
    const untouched = sig(local) === sig(b);
    const hasAccounts = (local.accounts || []).some((a) => a.sessionSealed || a.credentialsSealed);
    if (untouched && !hasAccounts) { db.db[tables.SITES].splice(i, 1); stat.sitesDeleted++; }
  }
}

/** 本地能力 → 回收站（仓库那边删了），可在 30 天内恢复 */
function trashLocal(id) {
  const a = db.db[tables.ABILITIES].find((x) => x.id === id);
  if (!a || a.deletedAt) return false;
  a.deletedAt = iso();
  a.enabled = false;
  return true;
}

/** 两边都改了：把本地这份复制成独立的一项（新 id），再由仓库版本覆盖原来那项 */
function forkLocalCopy(id) {
  const a = db.db[tables.ABILITIES].find((x) => x.id === id);
  if (!a) return null;
  const copy = JSON.parse(JSON.stringify(a));
  copy.id = uid('ability');
  copy.name = `${a.name}（本机冲突副本）`.slice(0, 120);
  copy.enabled = false;
  copy.versions = [];
  copy.version = 1;
  copy.createdAt = iso();
  copy.updatedAt = iso();
  db.db[tables.ABILITIES].unshift(copy);
  return copy;
}

export function githubFile(ability) {
  if (!ability?.document) return null;
  const g = githubSettings();
  if (!g || g.base?.repo !== g.repo || g.base?.branch !== g.branch) return null;
  const path = originalPath(ability.document);
  const blob = g.base.originals?.[path];
  if (!blob) return null;
  const url = 'https://github.com/' + g.repo + '/blob/' + g.base.commit + '/' + path.split('/').map(encodeURIComponent).join('/');
  return { blob, url };
}

async function downloadOriginal(repo, branch, doc, blob) {
  let bytes;
  try { bytes = await readBlob(repo, blob); }
  catch (e) {
    if (!config.github.managedRepo) throw e;
    await headInfo(repo, branch);
    bytes = await readBlob(repo, blob);
  }
  saveOriginal(doc.name, bytes.toString('base64'), doc);
}

export async function ensureOriginal(ability) {
  if (hasOriginal(ability?.document)) return true;
  const ref = githubFile(ability);
  if (!ref) return false;
  const g = githubSettings();
  await downloadOriginal(g.repo, g.branch, ability.document, ref.blob);
  return true;
}

async function syncOriginals(repo, branch, snapshot, known, previous) {
  const originals = {}, entries = [];
  for (const item of snapshot.byId.values()) {
    if (!item.document) continue;
    const doc = documentRef(item.document);
    const path = originalPath(doc);
    if (originals[path]) continue;
    const blob = known.get(path);
    if (blob) {
      if (!hasOriginal(doc) || blob !== previous[path]) await downloadOriginal(repo, branch, doc, blob);
      originals[path] = blob;
    } else {
      if (!hasOriginal(doc)) throw new HttpError(409, '原件「' + doc.name + '」尚未入库，请从持有原件的服务器恢复');
      const bytes = await fs.readFile(documentPath(doc));
      if (bytes.length !== doc.size || crypto.createHash('sha256').update(bytes).digest('hex') !== doc.sha256)
        throw new HttpError(409, '原件校验失败：' + doc.name);
      originals[path] = await writeBlob(repo, bytes, true);
      entries.push({ path, mode: '100644', type: 'blob', sha: originals[path] });
    }
  }
  for (const path of Object.keys(previous)) {
    if (!(path in originals) && known.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
  }
  return { originals, entries };
}

async function publish(repo, branch, head, entries, message) {
  if (config.github.managedRepo) return gitPublish(repo, branch, head, entries, message);
  const tree = await gh('POST', `/repos/${repo}/git/trees`, { tree: entries, ...(head ? { base_tree: head.treeSha } : {}) });
  const body = { message, tree: tree.data.sha, ...(head ? { parents: [head.commitSha] } : {}) };
  try {
    const commit = await gh('POST', `/repos/${repo}/git/commits`, body);
    if (head) await gh('PATCH', `/repos/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, { sha: commit.data.sha });
    else await gh('POST', `/repos/${repo}/git/refs`, { ref: 'refs/heads/' + branch, sha: commit.data.sha });
    return { commitSha: commit.data.sha, treeSha: tree.data.sha };
  } catch (e) {
    if (e.status === 422 || e.status === 409) throw new HttpError(409, '资料仓库有了新提交，待重新同步');
    throw e;
  }
}

let syncQueue = Promise.resolve();
export function syncGithub(options = {}) {
  const result = syncQueue.then(() => performSync(options));
  syncQueue = result.catch(error => {
    const g = githubSettings();
    if (g) { g.lastError = error.message; db.save(); }
  });
  return result;
}

async function performSync({ message }) {
  const g = requireConfig();
  const repo = g.repo;
  const branch = await resolveBranch();
  const head = await headInfo(repo, branch);
  const base = g.base && g.base.repo === repo && g.base.branch === branch ? g.base : { abilities: {}, sites: [] };
  const baseAb = base.abilities || {};
  // 分支没有新提交时跳过下载：直接用上次的基线比对（本地没变就什么都不做）
  const remoteUnchanged = !!(head && base.commit && base.originals && base.treeSha === head.treeSha);
  const remote = remoteUnchanged ? { files: [], shas: new Map() } : await readRemote(repo, head);
  const remoteGroups = groupByFolder(remote.files);
  const remoteById = new Map();
  if (remoteUnchanged) {
    for (const [id, x] of Object.entries(baseAb)) remoteById.set(id, { dir: x.dir, list: [], hash: x.hash });
  } else {
    for (const [dir, list] of remoteGroups) {
      const id = folderId(list);
      if (id && !remoteById.has(id)) remoteById.set(id, { dir, list, hash: folderHash(list) });
    }
  }

  // 本地快照：沿用仓库里已有的文件夹名，改名不搬家
  const hints = {};
  for (const [id, r] of remoteById) hints[id] = r.dir;
  const local = localSnapshot(hints);

  const stat = { pushed: 0, pulled: 0, conflicts: 0, deletes: 0, sitesCreated: 0, sitesUpdated: 0, sitesDeleted: 0, collections: 0, files: 0, commit: null };
  const changed = new Map();   // 文件夹 → 文件列表；null 表示整夹删除
  const toImport = [];          // 要写回本地的仓库文件
  const trashed = [];           // 本地进回收站的 id

  // ---------- 能力：三方比对 ----------
  const ids = new Set([...local.byId.keys(), ...remoteById.keys(), ...Object.keys(baseAb)]);
  for (const id of ids) {
    const L = local.byId.get(id) || null;
    const R = remoteById.get(id) || null;
    const B = baseAb[id] || null;
    const lh = L?.hash, rh = R?.hash, bh = B?.hash;
    if (L && R) {
      if (lh === rh) continue;
      if (B && lh === bh) { toImport.push(...R.list); stat.pulled++; }               // 只有仓库改
      else if (B && rh === bh) { changed.set(L.dir, L.files); stat.pushed++; }        // 只有本地改
      else if (B) { forkLocalCopy(id); toImport.push(...R.list); stat.pulled++; stat.conflicts++; } // 两边都改
      else { toImport.push(...R.list); stat.pulled++; }                              // 没有基线（换机器）：以仓库为准
    } else if (L && !R) {
      if (B && lh === bh) { if (trashLocal(id)) { trashed.push(id); stat.deletes++; } } // 仓库删了、本地没动
      else { changed.set(L.dir, L.files); stat.pushed++; }                            // 本地新增 / 本地改过
    } else if (!L && R) {
      if (B && rh === bh) { changed.set(R.dir, null); stat.deletes++; }               // 本地删了、仓库没动
      else { toImport.push(...R.list); stat.pulled++; }                               // 新能力 / 本地删了但仓库改过
    }
  }

  // 仓库里没有 relay.json 的文件夹（直接在 GitHub 上手工加的）：当作新内容导入
  const loose = [];
  for (const [dir, list] of remoteGroups) {
    if (remoteById.size && [...remoteById.values()].some((r) => r.dir === dir)) continue;
    if (!folderId(list) && list.some((f) => /^skill\.md$/i.test(f.rel) || /\.(md|txt)$/i.test(f.rel))) loose.push(...list);
  }

  // 先补集合（带说明和颜色），再导入能力
  const remoteManifest = remote.files.find((f) => f.name === 'manifest.json')?.content || '';
  if (!remoteUnchanged && remoteManifest) stat.collections = applyRemoteCollections(remoteManifest, base.manifestText || '');
  if (loose.length) {
    try { importBundle(loose, { mode: 'skip' }); stat.pulled++; } catch { /* 无法识别时忽略 */ }
  }

  // 写回本地（同名以仓库为准，旧内容进历史版本；本地刚刚另存的副本不受影响）
  if (toImport.length) {
    importBundle(toImport, { mode: 'overwrite', matchById: true, reason: 'github' });
  }

  // ---------- 集合 ----------
  const localAfter = localSnapshot(hints); // 本地状态可能刚被更新过

  // 本次同步里本地新出现、仓库还没有的能力（冲突副本、GitHub 上手工新建后导入的文件夹）：同一个提交里一起推上去
  for (const [id, x] of localAfter.byId) {
    if (remoteById.has(id) || changed.has(x.dir)) continue;
    const looseHere = !remoteUnchanged && remoteGroups.has(x.dir) && !folderId(remoteGroups.get(x.dir));
    changed.set(x.dir, x.files); // 手工文件夹也补上 relay.json，之后就能按 id 对应
    if (!looseHere) stat.pushed++;
  }
  const remoteManifestHash = remoteUnchanged ? base.manifest : hashOf(remoteManifest);

  // ---------- 网站收藏 ----------
  const remoteSites = remote.files.find((f) => f.name === 'sites.json')?.content || '';
  if (!remoteUnchanged) mergeSites(base.sites || [], parseSites(remoteSites), stat);
  const localSites = sitesFile();
  const remoteSitesHash = remoteUnchanged ? base.sitesHash : hashOf(remoteSites);

  // ---------- 汇总要写入仓库的文件 ----------
  const place = new Map(); // path -> content
  for (const list of changed.values()) {
    for (const f of list || []) place.set(f.name, f.content);
  }
  if (hashOf(localAfter.manifest) !== remoteManifestHash) place.set('manifest.json', localAfter.manifest);
  if (hashOf(localSites) !== remoteSitesHash) place.set('sites.json', localSites);
  const catalog = config.github.managedRepo ? libraryCatalog(localAfter) : '';
  const remoteCatalog = remoteUnchanged ? base.catalogHash : hashOf(remote.files.find(f => f.name === catalogFile)?.content || '');
  if (catalog && hashOf(catalog) !== remoteCatalog) place.set(catalogFile, catalog);
  // 需要删除仓库里的旧文件时（整夹删除 / 文件夹里删了附属文件），必须知道仓库现有路径；
  // 前面为了省流量跳过了下载的话，这里补一次轻量的文件列表。
  let remotePaths = [...remote.shas.keys()];
  if (changed.size && !remotePaths.length && head) {
    remotePaths = (await listTree(repo, head.treeSha)).filter((e) => e.type === 'blob').map((e) => e.path);
  }
  const deletions = [];
  for (const [dir, list] of changed) {
    for (const path of remotePaths) {
      if (path.startsWith(dir + '/') && !(list || []).some((f) => f.name === path)) deletions.push({ path, mode: '100644', type: 'blob', sha: null });
    }
  }
  const known = remoteUnchanged ? new Map(Object.entries(base.originals)) : remote.shas;
  const binaries = await syncOriginals(repo, branch, localAfter, known, base.originals || {});
  stat.files = place.size + binaries.entries.length;

  // ---------- 提交 ----------
  let commitSha = head?.commitSha || null;
  let treeSha = head?.treeSha || null;
  if (place.size || deletions.length || binaries.entries.length) {
    const entries = [...binaries.entries, ...deletions];
    for (const [path, content] of place) {
      entries.push({ path, mode: '100644', type: 'blob', sha: await writeBlob(repo, content) });
    }
    const parts = [];
    if (stat.pushed) parts.push(`推送 ${stat.pushed}`);
    if (stat.pulled) parts.push(`拉取 ${stat.pulled}`);
    if (stat.conflicts) parts.push(`冲突 ${stat.conflicts}`);
    if (stat.deletes) parts.push(`删除 ${stat.deletes}`);
    if (place.has('manifest.json')) parts.push('更新集合');
    if (place.has('sites.json')) parts.push('更新网站收藏');
    const msg = message || `Relay 同步：${parts.join(' · ') || '整理'}`;
    ({ commitSha, treeSha } = await publish(repo, branch, head, entries, msg));
  }

  // ---------- 记基线 ----------
  const last = localAfter;
  g.base = {
    repo, branch, commit: commitSha, treeSha, originals: binaries.originals, catalogHash: catalog && hashOf(catalog),
    abilities: Object.fromEntries([...last.byId].map(([id, x]) => [id, { dir: x.dir, hash: x.hash }])),
    sites: parseSites(localSites),
    sitesHash: hashOf(localSites),
    manifest: hashOf(last.manifest),
    manifestText: last.manifest,
  };
  g.lastPushAt = iso();
  g.lastPullAt = iso();
  g.lastCommit = commitSha ? String(commitSha).slice(0, 7) : g.lastCommit;
  g.lastError = null;
  db.save();
  if (trashed.length) db.save();
  stat.commit = g.lastCommit;
  stat.count = last.count;
  return stat;
}

/** 测试连接：返回仓库名与分支；分支不存在时会在第一次同步时创建 */
export async function testGithub() {
  const g = requireConfig();
  if (config.github.managedRepo) return { ok: true, repo: g.repo, branch: g.branch, branchExists: !!(await headInfo(g.repo, g.branch)) };
  const { data } = await gh('GET', `/repos/${g.repo}`);
  if (!g.branch) {
    g.branch = data.default_branch || 'main';
    db.save();
  }
  const head = await headInfo(g.repo, g.branch);
  return { ok: true, repo: data.full_name || g.repo, branch: g.branch, private: !!data.private, branchExists: !!head, defaultBranch: data.default_branch || 'main' };
}

// 「立即推送」与「从仓库拉取」都走同一套双向合并：任何一边的改动都不会被另一边直接覆盖掉
export const pushGithub = (opts) => syncGithub(opts);
export const pullGithub = (opts) => syncGithub(opts);

/* ---------------- 自动同步 ---------------- */

// 本地内容变化（按导出内容的指纹判断）时立即同步；没变化时每隔一段时间也同步一次，用来拿到别处的改动。
function localFingerprint() {
  const g = githubSettings();
  const hints = Object.fromEntries(Object.entries(g?.base?.abilities || {}).map(([id, x]) => [id, x.dir]));
  const s = localSnapshot(hints);
  return hashOf([...s.byId.values()].map((x) => x.id + x.hash).sort().join('|') + s.manifest + s.sites);
}

let timer = null;
let busy = false;
let lastFp = null;
let lastPollAt = 0;
let autoErrorNoted = false;

export function startGithubAutoSync() {
  if (timer) return;
  const tick = async () => {
    const g = githubSettings();
    if (!g?.auto || !g?.repo || (!g?.tokenSealed && !config.github.managedRepo) || busy) return;
    let fp;
    try { fp = localFingerprint(); } catch { return; }
    const due = Date.now() - lastPollAt >= config.github.pollMs;
    if (fp === lastFp && !due) return;
    busy = true;
    try {
      await syncGithub({ message: fp !== lastFp ? 'Relay 自动同步' : undefined });
      lastFp = fp;
      lastPollAt = Date.now();
      autoErrorNoted = false;
    } catch (e) {
      const gg = githubSettings();
      if (gg) { gg.lastError = e.message; db.save(); }
      if (!autoErrorNoted) { console.warn('[relay:github] 自动同步失败：' + e.message); autoErrorNoted = true; }
      lastPollAt = Date.now(); // 失败后按轮询间隔重试，不刷屏
    } finally {
      busy = false;
    }
  };
  timer = setInterval(tick, config.github.tickMs);
  timer.unref?.();
  if (config.github.managedRepo) void tick();
}

export function stopGithubAutoSync() {
  if (timer) { clearInterval(timer); timer = null; }
}
