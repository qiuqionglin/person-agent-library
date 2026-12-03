import { db, tables } from './store.mjs';
import { uid, iso, tokenize, clampStr, err, assert } from './util.mjs';
import { seal, unseal } from './secrets.mjs';
import { normalizeWorkflow, describeSchedule } from './workflow.mjs';
import { executionMode, computeReady } from './executor.mjs';
import fs from 'node:fs';
import { documentRef, documentPath, hasOriginal, originalUri } from './documents.mjs';
import { previewKind } from './preview.mjs';
import { normalizeLoginPath } from './site-login.mjs';

export const KINDS = ['Skill', 'Prompt', 'MCP', 'Workflow', 'Resource'];

export const listCollections = () => db.db[tables.COLLECTIONS];
export const getCollection = (id) => db.db[tables.COLLECTIONS].find((c) => c.id === id);
export const listAbilities = ({ includeDeleted = false } = {}) => db.db[tables.ABILITIES].filter((a) => includeDeleted || !a.deletedAt);
export const listTrash = () => db.db[tables.ABILITIES].filter((a) => a.deletedAt);
export const getAbility = (id, { includeDeleted = false } = {}) => db.db[tables.ABILITIES].find((a) => a.id === id && (includeDeleted || !a.deletedAt));
export const listAgents = () => db.db[tables.AGENTS];
export const getAgent = (id) => db.db[tables.AGENTS].find((a) => a.id === id);
export const listSites = () => db.db[tables.SITES];
export const getSite = (id) => db.db[tables.SITES].find((s) => s.id === id);

export function bumpVersion(ability, reason, prev) {
  ability.versions = ability.versions || [];
  ability.versions.unshift({
    version: prev?.version ?? 0,
    name: prev?.name,
    body: prev?.body,
    desc: prev?.desc,
    kind: prev?.kind,
    savedAt: iso(),
    reason,
  });
  if (ability.versions.length > 50) ability.versions.length = 50;
}

export function normalizeAbility(input, prev) {
  const kind = KINDS.includes(input.kind) ? input.kind : (prev?.kind || 'Prompt');
  assert(!prev?.document || kind === 'Resource', 400, '带原件的条目需要保留为资料类型');
  const document = kind === 'Resource' ? documentRef(input.document ?? prev?.document) : undefined;

  const collectionIds = Array.isArray(input.collectionIds)
    ? [...new Set(input.collectionIds.map(String))].filter((id) => getCollection(id))
    : (prev?.collectionIds || []);

  return {
    name: clampStr(input.name ?? prev?.name, 120).trim() || '未命名能力',
    kind,
    desc: clampStr(input.desc ?? prev?.desc, 400),
    collectionIds,
    enabled: input.enabled !== undefined ? !!input.enabled : (prev?.enabled ?? false),
    requireApproval: input.requireApproval !== undefined ? !!input.requireApproval : (prev?.requireApproval ?? false),
    body: clampStr(input.body ?? prev?.body, 400_000),
    assets: Array.isArray(input.assets)
      ? input.assets.filter((x) => x && x.name).slice(0, 100).map((x) => ({
        name: clampStr(x.name, 300),
        content: clampStr(x.content, 400_000),
      }))
      : (prev?.assets || []),
    source: clampStr(input.source ?? prev?.source, kind === 'Resource' ? 8192 : 300),
    ...(document ? { document } : {}),
    deps: clampStr(input.deps ?? prev?.deps, 1000),
    keywords: clampStr(input.keywords ?? prev?.keywords, 500),
  };
}

/** 能力的执行配置（上游 MCP / HTTP 接口 / Workflow），由 applyExecution 写入 */
export function applyExecution(a, input) {
  if (input.upstream !== undefined) a.upstream = normalizeUpstream(input.upstream, a.upstream);
  if (input.http !== undefined) a.http = normalizeHttp(input.http, a.http);
  if (input.workflow !== undefined) a.workflow = normalizeWorkflow(input.workflow);
  if (a.kind !== 'MCP') { delete a.upstream; delete a.http; }
  if (a.kind !== 'Workflow') delete a.workflow;
  a.ready = computeReady(a);
}

/** 机密字段：值为 undefined 表示保持原值，null / {} 表示清空 */
function mergeSecret(next, prevSealed) {
  if (next === undefined) return prevSealed || null;
  if (next === null) return null;
  if (typeof next !== 'object' || Array.isArray(next)) throw err(400, '凭证格式应为 { 名称: 值 }');
  const prev = unseal(prevSealed) || {};
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    const key = clampStr(k, 120).trim();
    if (!key) continue;
    // 前端回显时用 "••••" 占位，表示沿用旧值
    if (v === '••••' && prev[key] !== undefined) out[key] = prev[key];
    else if (v !== '' && v !== null && v !== undefined) out[key] = clampStr(v, 8000);
  }
  return Object.keys(out).length ? seal(out) : null;
}

function normalizeUpstream(u, prev) {
  if (!u) return undefined;
  const transport = ['http', 'sse', 'stdio'].includes(u.transport) ? u.transport : 'http';
  const out = {
    transport,
    url: transport === 'stdio' ? '' : clampStr(u.url, 2000).trim(),
    command: transport === 'stdio' ? clampStr(u.command, 500).trim() : '',
    args: transport === 'stdio' ? (Array.isArray(u.args) ? u.args : splitArgs(u.args)).map((x) => clampStr(x, 1000)).slice(0, 50) : [],
    cwd: transport === 'stdio' ? clampStr(u.cwd, 500).trim() : '',
    tool: clampStr(u.tool, 120).trim(),
    headersSealed: mergeSecret(u.headers, prev?.headersSealed),
    envSealed: mergeSecret(u.env, prev?.envSealed),
    lastTools: Array.isArray(prev?.lastTools) ? prev.lastTools : [],
    lastCheckedAt: prev?.lastCheckedAt || null,
    lastError: prev?.lastError || null,
  };
  if (transport !== 'stdio' && out.url && !/^https?:\/\//i.test(out.url)) throw err(400, '上游地址需以 http:// 或 https:// 开头');
  return out;
}

function splitArgs(s) {
  if (!s) return [];
  const out = [];
  for (const m of String(s).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

function normalizeHttp(h, prev) {
  if (!h) return undefined;
  const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(h.method || '').toUpperCase()) ? String(h.method).toUpperCase() : 'GET';
  const url = clampStr(h.url, 2000).trim();
  if (url && !/^https?:\/\//i.test(url)) throw err(400, 'HTTP 接口地址需以 http:// 或 https:// 开头');
  const params = (Array.isArray(h.params) ? h.params : [])
    .filter((p) => p && /^[\w-]{1,40}$/.test(String(p.name || '')))
    .slice(0, 30)
    .map((p) => ({ name: String(p.name), description: clampStr(p.description, 200), required: !!p.required, type: ['string', 'number', 'boolean'].includes(p.type) ? p.type : 'string' }));
  return {
    method,
    url,
    bodyTemplate: clampStr(h.bodyTemplate, 20000),
    params,
    headersSealed: mergeSecret(h.headers, prev?.headersSealed),
  };
}

/** 给前端的执行配置视图：机密只返回键名，值用占位符 */
export function executionView(a) {
  const mask = (sealed) => {
    const v = unseal(sealed);
    return v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).map((k) => [k, '••••'])) : {};
  };
  const out = { mode: executionMode(a), requireApproval: !!a.requireApproval };
  if (a.upstream) {
    const { headersSealed, envSealed, ...rest } = a.upstream;
    out.upstream = { ...rest, headers: mask(headersSealed), env: mask(envSealed) };
  }
  if (a.http) {
    const { headersSealed, ...rest } = a.http;
    out.http = { ...rest, headers: mask(headersSealed) };
  }
  if (a.workflow) {
    out.workflow = {
      ...a.workflow,
      scheduleText: a.workflow.schedule?.enabled ? describeSchedule(a.workflow.schedule.every) : '',
    };
  }
  return out;
}

export function createAbility(input, id = uid('ability')) {
  const rec = normalizeAbility(input, null);
  const ability = { ...rec, id, version: 1, createdAt: iso(), updatedAt: iso(), versions: [] };
  applyExecution(ability, input);
  db.db[tables.ABILITIES].unshift(ability);
  db.save();
  return ability;
}

export function updateAbility(id, input) {
  const a = getAbility(id);
  assert(a, 404, '能力不存在');
  const prev = { ...a };
  const next = normalizeAbility(input, a);
  bumpVersion(a, 'edit', prev);
  Object.assign(a, next, { version: a.version + 1, updatedAt: iso() });
  applyExecution(a, input);
  db.save();
  return a;
}

/** 删除 = 移入回收站（30 天内可恢复）；权限与关联先保留，恢复后原样生效 */
export function deleteAbility(id) {
  const a = getAbility(id);
  assert(a, 404, '能力不存在');
  a.deletedAt = iso();
  a.enabled = false;
  db.save();
  return a;
}

export function restoreAbility(id) {
  const a = getAbility(id, { includeDeleted: true });
  assert(a && a.deletedAt, 404, '回收站中没有该能力');
  delete a.deletedAt;
  a.updatedAt = iso();
  db.save();
  return a;
}

/** 彻底删除：同时清理 Agent 调用白名单与网站关联 */
export function purgeAbility(id) {
  const i = db.db[tables.ABILITIES].findIndex((a) => a.id === id && a.deletedAt);
  assert(i >= 0, 404, '回收站中没有该能力');
  const [a] = db.db[tables.ABILITIES].splice(i, 1);
  for (const g of db.db[tables.AGENTS]) g.exec = (g.exec || []).filter((x) => x !== id);
  for (const s of db.db[tables.SITES]) s.links = (s.links || []).filter((x) => x !== id);
  db.save();
  if (a.document && !db.db[tables.ABILITIES].some((x) => x.document?.sha256 === a.document.sha256)) {
    db.flushSync();
    fs.rmSync(documentPath(a.document), { force: true });
  }
  return a;
}

/** 清理超过 30 天的回收站条目 */
export function sweepTrash(days = 30) {
  const cutoff = Date.now() - days * 864e5;
  for (const a of listTrash()) if (Date.parse(a.deletedAt) < cutoff) purgeAbility(a.id);
}

export function setAbilityEnabled(id, enabled) {
  const a = getAbility(id);
  assert(a, 404, '能力不存在');
  a.enabled = !!enabled;
  a.updatedAt = iso();
  db.save();
  return a;
}

export function restoreVersion(id, version) {
  const a = getAbility(id);
  assert(a, 404, '能力不存在');
  const v = (a.versions || []).find((x) => x.version === version);
  assert(v, 404, '该版本不存在');
  const prev = { ...a };
  bumpVersion(a, `restore-v${version}`, prev);
  Object.assign(a, {
    name: v.name, body: v.body, desc: v.desc, kind: v.kind || a.kind,
    version: a.version + 1, updatedAt: iso(),
  });
  db.save();
  return a;
}

/* ---------------- 集合 ---------------- */

export function saveCollection(input, id) {
  if (id) {
    const c = getCollection(id);
    assert(c, 404, '集合不存在');
    c.name = clampStr(input.name, 80).trim() || c.name;
    c.desc = clampStr(input.desc, 300);
    if (input.color) c.color = clampStr(input.color, 20);
    if (Array.isArray(input.abilityIds)) applyMembership(id, input.abilityIds);
    db.save();
    return c;
  }
  const colors = ['#5f8aab', '#a67dae', '#759e75', '#c39859', '#6e79bd', '#4c9c87'];
  const c = {
    id: uid('col'),
    name: clampStr(input.name, 80).trim() || '新集合',
    desc: clampStr(input.desc, 300),
    color: clampStr(input.color, 20) || colors[db.db[tables.COLLECTIONS].length % colors.length],
    createdAt: iso(),
  };
  db.db[tables.COLLECTIONS].push(c);
  if (Array.isArray(input.abilityIds)) applyMembership(c.id, input.abilityIds);
  db.save();
  return c;
}

function applyMembership(collectionId, abilityIds) {
  const keep = new Set(abilityIds.map(String));
  for (const a of db.db[tables.ABILITIES]) {
    const has = a.collectionIds.includes(collectionId);
    const want = keep.has(a.id);
    if (has && !want) a.collectionIds = a.collectionIds.filter((x) => x !== collectionId);
    if (!has && want) a.collectionIds = [...a.collectionIds, collectionId];
  }
}

export function deleteCollection(id) {
  const i = db.db[tables.COLLECTIONS].findIndex((c) => c.id === id);
  assert(i >= 0, 404, '集合不存在');
  db.db[tables.COLLECTIONS].splice(i, 1);
  for (const a of db.db[tables.ABILITIES]) a.collectionIds = a.collectionIds.filter((x) => x !== id);
  for (const g of db.db[tables.AGENTS]) g.collections = (g.collections || []).filter((x) => x !== id);
  db.save();
}

/* ---------------- 权限判定 ---------------- */

export function authorized(agent, ability) {
  if (!agent || !ability || !ability.enabled || ability.deletedAt) return false;
  if (agent.allRead) return true;
  return (ability.collectionIds || []).some((id) => (agent.collections || []).includes(id));
}

export function execAllowed(agent, ability) {
  if (!authorized(agent, ability)) return false;
  if (!['MCP', 'Workflow'].includes(ability.kind)) return false;
  if (!(agent.exec || []).includes(ability.id)) return false;
  return !!executionMode(ability);
}

/* ---------------- 检索（discover） ---------------- */

const KIND_BOOST = { Skill: 1.15, Prompt: 1.1, MCP: 1.05, Workflow: 1.0, Resource: 0.95 };

export function searchAbilities(agent, query, { collectionId = null, kind = null, limit = 8 } = {}) {
  const q = String(query || '').toLowerCase().trim();
  const qTokens = tokenize(q);
  const qSet = new Set(qTokens);
  const results = [];

  for (const a of db.db[tables.ABILITIES]) {
    if (!authorized(agent, a)) continue;
    if (collectionId && !a.collectionIds.includes(collectionId)) continue;
    if (kind && a.kind !== kind) continue;

    let score = 0;
    const name = a.name.toLowerCase();
    if (q && name === q) score += 20;
    else if (q && name.includes(q)) score += 10;

    const docTokens = tokenize([a.name, a.desc, a.keywords, a.kind, a.kind === 'Resource' ? a.source : '', a.document?.name].join(' '));
    const docSet = new Set(docTokens);
    for (const t of qSet) if (docSet.has(t)) score += t.length > 1 ? 2 : 0.5;

    const kwTokens = tokenize(a.keywords || '');
    for (const t of kwTokens) if (qSet.has(t)) score += 1.5;

    const bodyTokens = tokenize(a.body.slice(0, 4000));
    const bodySet = new Set(bodyTokens);
    for (const t of qSet) if (bodySet.has(t)) score += 0.3;
    if (q && a.kind === 'Resource' && a.body.toLowerCase().includes(q)) score += 2;

    if (!q) score = 0.01;
    if (score > 0) results.push({ ability: a, score: score * (KIND_BOOST[a.kind] || 1) });
  }

  results.sort((x, y) => y.score - x.score || x.ability.name.localeCompare(y.ability.name));
  return results.slice(0, limit).map((r) => ({ ability: r.ability, score: Math.round(r.score * 100) / 100 }));
}

export function summary(a, agent) {
  const mode = executionMode(a);
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    description: a.desc,
    collections: a.collectionIds.filter(id=>!agent||agent.allRead||agent.collections?.includes(id)).map((id) => getCollection(id)?.name).filter(Boolean),
    assets: a.assets.map((x) => x.name),
    executable: mode === 'mcp' || mode === 'http' || mode === 'workflow',
    ready: a.ready,
    requireApproval: !!a.requireApproval,
    version: a.version,
  };
}

/** Agent 调用 invoke 时需要知道的参数说明 */
export function invocationSpec(a) {
  const mode = executionMode(a);
  if (mode === 'mcp') {
    const tools = (a.upstream.lastTools || []).filter((t) => !a.upstream.tool || t.name === a.upstream.tool);
    return {
      how: a.upstream.tool
        ? `invoke({ id: "${a.id}", arguments: {...} })，固定调用上游工具 ${a.upstream.tool}`
        : `invoke({ id: "${a.id}", tool: "<上游工具名>", arguments: {...} })`,
      tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      note: tools.length ? undefined : '尚未读取上游工具列表；可直接按名称调用，或请用户在 Relay 中点「测试连接」。',
    };
  }
  if (mode === 'http') {
    const props = Object.fromEntries((a.http.params || []).map((p) => [p.name, { type: p.type, description: p.description }]));
    return {
      how: `invoke({ id: "${a.id}", arguments: {...} })`,
      method: a.http.method,
      inputSchema: { type: 'object', properties: props, required: (a.http.params || []).filter((p) => p.required).map((p) => p.name) },
    };
  }
  if (mode === 'workflow') {
    return {
      how: `invoke({ id: "${a.id}", arguments: {...} })，会按顺序执行 ${a.workflow.steps.length} 个步骤并返回结果`,
      inputs: a.workflow.inputs,
      steps: a.workflow.steps.map((st) => st.title || st.id),
    };
  }
  if (a.kind === 'Prompt') {
    const vars = [...new Set([...a.body.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => m[1]))];
    return vars.length ? { how: `invoke({ id: "${a.id}", arguments: { ${vars.map((v) => `${v}: "…"`).join(', ')} } }) 返回填好变量的提示词`, variables: vars } : undefined;
  }
  return undefined;
}

export function detail(a, agent) {
  return {
    ...summary(a, agent),
    content: a.body,
    source: a.source,
    ...(a.document ? { document: { name: a.document.name, size: a.document.size, available: hasOriginal(a.document), uri: originalUri(a), preview: previewKind(a.document) } } : {}),
    requirements: a.deps,
    enabled: a.enabled,
    updatedAt: a.updatedAt,
    invocation: !agent || a.kind==='Prompt' || execAllowed(agent,a) ? invocationSpec(a) : undefined,
  };
}

export function siteSummariesFor(abilityId, agent) {
  const out = [];
  for (const s of db.db[tables.SITES]) {
    if (agent && !s.accounts?.some(a=>a.grants?.includes(agent.id))) continue;
    if ((s.links || []).includes(abilityId)) out.push({ id: s.id, name: s.name, url: s.url });
  }
  return out;
}

/* ---------------- Agent 配置 ---------------- */

export function saveAgent(input, id) {
  if (id) {
    const g = getAgent(id);
    assert(g, 404, 'Agent 配置不存在');
    if (input.name !== undefined) g.name = clampStr(input.name, 80).trim() || g.name;
    if (input.allRead !== undefined) g.allRead = !!input.allRead;
    if (Array.isArray(input.collections)) g.collections = input.collections.filter((c) => getCollection(c));
    if (Array.isArray(input.exec)) g.exec = input.exec.filter((x) => getAbility(x));
    db.save();
    return g;
  }
  const g = {
    id: uid('agent'),
    name: clampStr(input.name, 80).trim() || '新 Agent',
    allRead: input.allRead !== undefined ? !!input.allRead : true,
    collections: Array.isArray(input.collections)
      ? input.collections.filter((c) => getCollection(c))
      : db.db[tables.COLLECTIONS].map((c) => c.id),
    exec: Array.isArray(input.exec) ? input.exec.filter((x) => getAbility(x)) : [],
    createdAt: iso(),
  };
  db.db[tables.AGENTS].push(g);
  db.save();
  return g;
}

export function deleteAgent(id) {
  const i = db.db[tables.AGENTS].findIndex((a) => a.id === id);
  assert(i >= 0, 404, 'Agent 配置不存在');
  db.db[tables.AGENTS].splice(i, 1);
  db.db[tables.TOKENS].forEach((t) => { if (t.agentId === id) t.revokedAt = t.revokedAt || iso(); });
  db.save();
}

export function agentAccessSummary(agent) {
  const abilities = db.db[tables.ABILITIES].filter((a) => authorized(agent, a));
  return {
    discoverable: abilities.length,
    executable: abilities.filter((a) => execAllowed(agent, a)).length,
    byKind: KINDS.reduce((acc, k) => ({ ...acc, [k]: abilities.filter((a) => a.kind === k).length }), {}),
  };
}

/* ---------------- 网站与账号 ---------------- */

// 连接方式：
//   browser — 在 Relay 打开的远程浏览器里亲自登录，保存会话 Cookie（加密）
//   api     — 填写 API Key / Token 等请求头（加密），Agent 通过 site_fetch 以该身份请求站内接口
//   public  — 无需登录，只读公开页面
export const ACCOUNT_MODES = ['device', 'browser', 'api', 'public'];
export const ACCOUNT_SCOPES = ['read', 'work', 'write', 'full'];
// 账号状态：pending 未连接 / active 已连接 / expired 需要重新登录 / revoked 已断开
export const ACCOUNT_STATES = ['pending', 'active', 'expired', 'revoked'];

const LEGACY_MODE = { local: 'browser', cloud: 'browser' };

export function normalizeSiteUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw err(400, '请输入有效的网站地址'); }
  if (!['https:', 'http:'].includes(u.protocol)) throw err(400, '只支持 http(s) 地址');
  if (u.username || u.password) throw err(400, '地址中不要包含登录信息');
  return u.origin + '/';
}

function siteOrigin(site) {
  // 旧备份中的地址可能仍带有路径。
  try { return normalizeSiteUrl(site.url); } catch { return null; }
}

export function createSite(input) {
  const url = normalizeSiteUrl(input.url);
  const existing = listSites().find(s => siteOrigin(s) === url);
  if (existing) return { site: existing, created: false };
  const s = {
    id: uid('site'),
    name: clampStr(input.name, 100).trim() || new URL(url).hostname,
    url,
    loginPath: normalizeLoginPath(input.loginPath, url),
    desc: clampStr(input.desc, 400),
    mark: clampStr(input.mark, 4) || (clampStr(input.name, 100).trim() || 'W').slice(0, 1),
    color: clampStr(input.color, 20) || '#526d65',
    accounts: [],
    links: Array.isArray(input.links) ? input.links.filter((x) => getAbility(x)) : [],
    createdAt: iso(),
  };
  db.db[tables.SITES].unshift(s);
  db.save();
  return { site: s, created: true };
}

export function saveSite(input, id) {
  if (!id) return createSite(input).site;
  const url = normalizeSiteUrl(input.url);
  const s = getSite(id);
  assert(s, 404, '网站不存在');
  const loginPath = normalizeLoginPath(input.loginPath ?? (siteOrigin(s) === url ? s.loginPath : ''), url);
  if (siteOrigin(s) !== url) {
    assert(!listSites().some(other => other.id !== id && siteOrigin(other) === url), 409, '这个网站地址已存在，请打开已有的网站');
    // 换了域名：旧会话与授权全部作废
    s.accounts.forEach((a) => { a.state = 'pending'; a.grants = []; a.sessionSealed = null; a.credentialsSealed = null; delete a.devicePolicyHash; });
  }
  Object.assign(s, {
    name: clampStr(input.name, 100).trim() || s.name,
    url,
    loginPath,
    desc: clampStr(input.desc, 400),
    mark: clampStr(input.mark, 4) || (clampStr(input.name, 100).trim() || s.name).slice(0, 1),
    color: clampStr(input.color, 20) || s.color,
  });
  if (Array.isArray(input.links)) s.links = input.links.filter((x) => getAbility(x));
  db.save();
  return s;
}

export function findAccount(siteId, accountId) {
  const s = getSite(siteId);
  assert(s, 404, '网站不存在');
  const a = s.accounts.find((x) => x.id === accountId);
  assert(a, 404, '账号不存在');
  return { site: s, account: a };
}

export function saveAccount(siteId, input, accountId) {
  const s = getSite(siteId);
  assert(s, 404, '网站不存在');
  const current = accountId ? findAccount(siteId, accountId).account : null;
  const requestedMode = input.mode ?? current?.mode ?? 'device';
  const mode = ACCOUNT_MODES.includes(requestedMode) ? requestedMode : LEGACY_MODE[requestedMode];
  assert(ACCOUNT_MODES.includes(mode), 400, '未知的账号连接方式');
  const scope = mode !== 'public' && ACCOUNT_SCOPES.includes(input.scope) ? input.scope : 'read';
  const initialState = mode === 'public' || mode === 'device' ? 'active' : 'pending';
  if (current) {
    const a = current;
    if (a.mode !== mode) {
      a.state = initialState; a.sessionSealed = null; a.credentialsSealed = null;
      a.cookieCount = 0; a.connectedAt = null; a.lastCheckedAt = null; a.lastError = null;
      delete a.devicePolicyHash;
    }
    Object.assign(a, {
      alias: clampStr(input.alias, 80).trim() || a.alias,
      mode, scope,
      grants: Array.isArray(input.grants) ? input.grants.filter((g) => getAgent(g)) : a.grants,
    });
    db.save();
    return a;
  }
  let id;
  if (input.requestId !== undefined) {
    assert(typeof input.requestId === 'string' && /^[0-9a-f]{32}$/.test(input.requestId), 400, '账号保存请求标识无效');
    id = 'acc_' + input.requestId;
    const saved = s.accounts.find(a => a.id === id);
    if (saved) return saved;
  }
  const a = {
    id: id || uid('acc'),
    alias: clampStr(input.alias, 80).trim() || '新账号',
    mode, scope,
    grants: Array.isArray(input.grants) ? input.grants.filter((g) => getAgent(g)) : [],
    state: initialState,
    sessionSealed: null,
    credentialsSealed: null,
    connectedAt: mode === 'public' ? iso() : null,
    createdAt: iso(),
  };
  s.accounts.push(a);
  db.save();
  return a;
}

/** 浏览器登录完成：保存会话 Cookie */
export function saveAccountSession(siteId, accountId, cookies) {
  const { account } = findAccount(siteId, accountId);
  assert(account.mode === 'browser', 409, '账号已切换连接方式，请在本机浏览器登录');
  account.sessionSealed = seal({ cookies, savedAt: iso() });
  account.cookieCount = cookies.length;
  account.state = 'active';
  account.connectedAt = iso();
  account.lastCheckedAt = iso();
  account.lastError = null;
  db.save();
  return account;
}

/** API 方式：保存请求头凭证 */
export function saveAccountCredentials(siteId, accountId, headers) {
  const { account } = findAccount(siteId, accountId);
  assert(account.mode === 'api', 400, '只有 API 方式的账号需要填写凭证');
  const sealed = mergeSecret(headers, account.credentialsSealed);
  assert(sealed, 400, '请至少填写一个请求头，例如 Authorization');
  account.credentialsSealed = sealed;
  account.state = 'active';
  account.connectedAt = iso();
  account.lastError = null;
  db.save();
  return account;
}

export function setAccountState(siteId, accountId, state, error) {
  const { account } = findAccount(siteId, accountId);
  assert(ACCOUNT_STATES.includes(state), 400, '无效状态');
  account.state = state;
  if (state === 'revoked') { account.sessionSealed = null; account.credentialsSealed = null; account.cookieCount = 0; delete account.devicePolicyHash; }
  if (error !== undefined) account.lastError = error;
  account.lastCheckedAt = iso();
  db.save();
  return account;
}

export function accountView(a) {
  const { sessionSealed, credentialsSealed, devicePolicyHash, deviceBrowser, ...rest } = a;
  const creds = unseal(credentialsSealed);
  return {
    ...rest,
    mode: ACCOUNT_MODES.includes(a.mode) ? a.mode : (LEGACY_MODE[a.mode] || 'browser'),
    scope: a.mode === 'public' ? 'read' : a.scope,
    hasSession: !!sessionSealed,
    ...(a.mode === 'device' ? { devicePaired: !!devicePolicyHash, ...(devicePolicyHash && deviceBrowser ? { deviceBrowser } : {}) } : {}),
    credentialKeys: creds && typeof creds === 'object' ? Object.keys(creds) : [],
    grantNames: (a.grants || []).map((g) => getAgent(g)?.name).filter(Boolean),
  };
}

export function deleteSite(id) {
  const i = db.db[tables.SITES].findIndex((s) => s.id === id);
  assert(i >= 0, 404, '网站不存在');
  db.db[tables.SITES].splice(i, 1);
  db.save();
}

/**
 * 网站操作的权限判定。
 * op: read（读取页面 / GET 接口）| work（生成内容、编辑草稿等不对外生效的操作）| write（发布 / 提交 / 删除 / 购买等）
 * 返回 { allowed, needsApproval?, reason }
 */
export function checkSiteOperation(site, account, agent, op) {
  if (!agent || !(account.grants || []).includes(agent.id)) return { allowed: false, reason: `此 Agent 未获准使用「${account.alias}」` };
  if (account.state === 'expired') return { allowed: false, reason: '账号登录已过期，需要用户在 Relay 中重新登录' };
  if (account.state !== 'active') return { allowed: false, reason: '账号尚未连接或已断开' };
  if (account.mode === 'public' && op !== 'read') return { allowed: false, reason: '公开访问只允许读取' };
  if (!['read', 'work', 'write'].includes(op)) return { allowed: false, reason: '未知操作' };
  if (account.scope === 'full') return { allowed: true, needsApproval: false, reason: '此网站账号已授予完全访问' };
  if ((op === 'work' && !['work', 'write'].includes(account.scope)) || (op === 'write' && account.scope !== 'write')) {
    return { allowed: false, reason: `操作超出账号授权范围（当前：${{ read: '只读', work: '交互与草稿', write: '可提交' }[account.scope]}）` };
  }
  if (op === 'write') return { allowed: true, needsApproval: true, reason: '对外提交类操作需要用户逐次确认' };
  return { allowed: true, reason: '授权通过' };
}
