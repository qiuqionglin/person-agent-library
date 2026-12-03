import { DB } from './db.mjs';
import { config } from './config.mjs';
import { seedAbilities, seedAgents, seedCollections, seedSites } from './seed.mjs';
import { starterAbilities, starterAgents, starterCollections, siteAccessGuide } from './starter.mjs';
import { uid, iso, hashPassword } from './util.mjs';

export const db = new DB(config.dbFile).open();
const COLLECTIONS = 'collections';
const ABILITIES = 'abilities';
const AGENTS = 'agents';
const SITES = 'sites';
const LOGS = 'logs';
const USERS = 'users';
const SESSIONS = 'sessions';
const TOKENS = 'accessTokens';
const GRANTS = 'authorizeGrants';

const ensure = () => {
  for (const k of [COLLECTIONS, ABILITIES, AGENTS, SITES, LOGS, USERS, SESSIONS, TOKENS, GRANTS]) {
    if (!Array.isArray(db.db[k])) db.db[k] = [];
  }
};
ensure();

export const tables = { COLLECTIONS, ABILITIES, AGENTS, SITES, LOGS, USERS, SESSIONS, TOKENS, GRANTS };

/** 是否还没有任何账号（首次运行，需要在网页上设置） */
export function needsSetup() {
  return db.db[USERS].length === 0;
}

/** 创建第一个账号 */
export function createOwner({ email, name, password }) {
  const user = {
    id: uid('user'),
    email: String(email).trim(),
    name: String(name || '我').trim().slice(0, 40) || '我',
    passwordHash: hashPassword(password),
    passwordChangedAt: iso(),
    role: 'owner',
    createdAt: iso(),
  };
  db.db[USERS].push(user);
  db.save();
  return user;
}

/**
 * 写入演示数据（能力、集合、Agent、网站）。
 * applyExecution 由调用方传入（library.mjs 依赖本模块，不能反向 import）。
 */
/** 写入一组能力 / 集合 / Agent / 网站；tags 会记录在记录上，便于日后清理 */
function writeSeed(applyExecution, { collections, abilities, agents, sites = [] }, demo) {
  const tag = demo ? 'demo' : 'starter';
  for (const c of collections) db.db[COLLECTIONS].push({ ...c, seed: tag, createdAt: iso() });
  for (const a of abilities) {
    const { collections: cols, http, workflow, upstream, ready, ...rest } = a;
    const rec = {
      ...rest,
      assets: a.assets || [],
      collectionIds: cols || [],
      keywords: a.keywords || '',
      requireApproval: false,
      version: a.version || 1,
      versions: [],
      seed: tag,
      updatedAt: iso(),
      createdAt: iso(),
    };
    applyExecution(rec, { http, workflow, upstream });
    db.db[ABILITIES].push(rec);
  }
  for (const g of agents) db.db[AGENTS].push({ ...g, seed: tag, createdAt: iso() });
  for (const s of sites) {
    db.db[SITES].push({
      ...s,
      seed: tag,
      accounts: s.accounts.map((acc) => ({
        ...acc,
        id: uid('acc'),
        sessionSealed: null,
        credentialsSealed: null,
        connectedAt: acc.state === 'active' ? iso() : null,
        createdAt: iso(),
      })),
      createdAt: iso(),
    });
  }
}

/** 空库时写入起始内容：演示模式写示例数据，正式版写入门内容 */
export function seedLibrary(applyExecution, demo = false) {
  if (db.db[ABILITIES].length || db.db[COLLECTIONS].length) return false;
  if (demo) {
    writeSeed(applyExecution, { collections: seedCollections, abilities: seedAbilities, agents: seedAgents, sites: seedSites }, true);
  } else {
    writeSeed(applyExecution, { collections: starterCollections, abilities: starterAbilities, agents: starterAgents }, false);
  }
  db.flushSync();
  return true;
}

/** 清空演示数据：删除标记为 demo 的记录及其关联（不影响用户自己创建的内容） */
export function clearDemoData() {
  const stat = { abilities: 0, collections: 0, agents: 0, sites: 0, logs: 0 };
  const demoAbil = new Set(db.db[ABILITIES].filter((a) => a.seed === 'demo').map((a) => a.id));
  stat.abilities = demoAbil.size;
  db.db[ABILITIES] = db.db[ABILITIES].filter((a) => a.seed !== 'demo');
  const demoCols = new Set(db.db[COLLECTIONS].filter((c) => c.seed === 'demo').map((c) => c.id));
  stat.collections = demoCols.size;
  db.db[COLLECTIONS] = db.db[COLLECTIONS].filter((c) => c.seed !== 'demo');
  for (const a of db.db[ABILITIES]) a.collectionIds = (a.collectionIds || []).filter((id) => !demoCols.has(id));
  stat.agents = db.db[AGENTS].filter((g) => g.seed === 'demo').length;
  db.db[AGENTS] = db.db[AGENTS].filter((g) => g.seed !== 'demo');
  stat.sites = db.db[SITES].filter((s) => s.seed === 'demo').length;
  db.db[SITES] = db.db[SITES].filter((s) => s.seed !== 'demo');
  for (const g of db.db[AGENTS]) g.exec = (g.exec || []).filter((id) => !demoAbil.has(id));
  // 演示期间产生的使用记录也清掉，避免残留 "示例" 字样
  stat.logs = db.db[LOGS].length;
  db.db[LOGS].length = 0;
  db.save();
  return stat;
}

/** 是否还有演示数据 */
export function hasDemoData() {
  return db.db[ABILITIES].some((a) => a.seed === 'demo')
    || db.db[COLLECTIONS].some((c) => c.seed === 'demo')
    || db.db[SITES].some((s) => s.seed === 'demo');
}

/**
 * 启动时初始化：
 *   - OWNER_EMAIL + OWNER_PASSWORD 都设置时直接建号（适合自动化部署）
 *   - DEMO 模式下用默认账号 owner@relay.local / relay（界面会提醒修改）
 *   - 否则等待用户在网页上完成首次设置
 */
export function ensureSeed(applyExecution) {
  if (config.seed && applyExecution) seedLibrary(applyExecution, config.demoMode);
  if (db.db[USERS].length) return;
  if (process.env.OWNER_EMAIL && process.env.OWNER_PASSWORD) {
    createOwner({ email: process.env.OWNER_EMAIL, name: process.env.OWNER_NAME || '我', password: process.env.OWNER_PASSWORD });
  } else if (config.demoMode) {
    const u = createOwner({ email: 'owner@relay.local', name: '我', password: 'relay' });
    delete u.passwordChangedAt; // 标记为默认密码，界面提醒修改
    db.save();
  }
}

/** 旧版数据迁移（原型阶段的 'demo' 状态、local/cloud 连接方式等） */
export function migrate(applyExecution) {
  let changed = false;
  const guide = db.db[ABILITIES].find(a => a.id === 'starter-guide' && a.seed === 'starter' && a.version === 1 && !a.deletedAt);
  if (guide) {
    const template = starterAbilities.find(a => a.id === guide.id);
    const old = '你在 Relay 里登录过的网站，Agent 可以以此身份读取页面；发布、提交这类操作需要你逐次确认。';
    if (guide.body === template.body.replace(siteAccessGuide, old)) {
      Object.assign(guide, { body: template.body, version: template.version, updatedAt: iso() });
      changed = true;
    }
  }
  const flow = db.db[ABILITIES].find((a) => a.id === 'starter-flow');
  if (applyExecution && flow?.seed === 'starter' && flow.version === 1 && !flow.enabled && !flow.deletedAt
      && flow.name === '调研与写作' && flow.workflow?.steps?.length === 1 && flow.workflow.steps[0].id === 'draft'
      && flow.workflow.output === '{{steps.draft.output}}' && !flow.workflow.schedule
      && !db.db[AGENTS].some((agent) => agent.exec?.includes(flow.id))) {
    const { name, desc, body, deps, version, workflow } = starterAbilities.find((a) => a.id === flow.id);
    Object.assign(flow, { name, desc, body, deps, version, updatedAt: iso() });
    applyExecution(flow, { workflow });
    changed = true;
  }
  // 旧版演示数据没有 seed 标记：按已知 id 补上，让「清空演示数据」能识别
  const demoIds = {
    abilities: new Set(seedAbilities.map((a) => a.id)),
    collections: new Set(seedCollections.map((c) => c.id)),
    agents: new Set(seedAgents.map((g) => g.id)),
    sites: new Set(seedSites.map((x) => x.id)),
  };
  for (const [table, ids] of Object.entries(demoIds)) {
    for (const rec of db.db[table] || []) {
      if (rec.seed === undefined && ids.has(rec.id)) { rec.seed = 'demo'; changed = true; }
    }
  }
  for (const s of db.db[SITES]) {
    for (const a of s.accounts || []) {
      if (a.mode === 'local' || a.mode === 'cloud') { a.mode = 'browser'; changed = true; }
      if (a.state === 'demo') {
        // 原型里的「模拟授权」并没有真实凭证：公开访问视为可用，其余回到未连接
        a.state = a.mode === 'public' ? 'active' : 'pending';
        changed = true;
      }
      if (a.sessionSealed === undefined) { a.sessionSealed = null; changed = true; }
      if (a.credentialsSealed === undefined) { a.credentialsSealed = null; changed = true; }
    }
  }
  if (changed) db.save();
}

export function logEvent({ agentName, agentId, action, name, result, tokenId }) {
  db.db[LOGS].unshift({
    id: uid('log'),
    time: iso(),
    agentName: agentName || '未知 Agent',
    agentId: agentId || null,
    tokenId: tokenId || null,
    action,
    name: name || '',
    result: result || '',
  });
  if (db.db[LOGS].length > 5000) db.db[LOGS].length = 5000;
  db.save();
}
