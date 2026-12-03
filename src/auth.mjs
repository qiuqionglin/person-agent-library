import { db, tables } from './store.mjs';
import { config } from './config.mjs';
import { uid, iso, randToken, sha256, hashPassword, verifyPassword, safeEqual, setCookie, clearCookie, readCookies, clientIp } from './util.mjs';

const COOKIE = 'relay_sid';

export function findUserByEmail(email) {
  return db.db[tables.USERS].find((u) => u.email.toLowerCase() === String(email || '').toLowerCase());
}
export function findUserById(id) {
  return db.db[tables.USERS].find((u) => u.id === id);
}

export function ownerUser() {
  return db.db[tables.USERS].find((u) => u.role === 'owner') || db.db[tables.USERS][0];
}

export function createUser({ email, name, password, role = 'member' }) {
  const user = {
    id: uid('user'),
    email: String(email).trim(),
    name: String(name || email).trim(),
    passwordHash: hashPassword(password),
    role,
    createdAt: iso(),
  };
  db.db[tables.USERS].push(user);
  db.save();
  return user;
}

/** 通过 Cookie 会话解析当前登录用户 */
export function currentUser(req) {
  const sid = readCookies(req)[COOKIE];
  if (!sid) return null;
  const hash = sha256(sid);
  const rec = db.db[tables.SESSIONS].find((s) => s.tokenHash === hash && s.expiresAt > Date.now());
  if (!rec) return null;
  return findUserById(rec.userId) || null;
}

export function login(req, res, user) {
  const token = randToken(32);
  db.db[tables.SESSIONS].push({
    id: uid('sess'),
    userId: user.id,
    tokenHash: sha256(token),
    createdAt: iso(),
    expiresAt: Date.now() + config.sessionTtlDays * 864e5,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    ip: clientIp(req),
  });
  // 清理过期会话
  db.db[tables.SESSIONS] = db.db[tables.SESSIONS].filter((s) => s.expiresAt > Date.now());
  db.save();
  const secure = config.appOrigin.startsWith('https') && !config.demoMode;
  setCookie(res, COOKIE, token, { maxAge: config.sessionTtlDays * 864e3, secure });
  return user;
}

export function logout(req, res) {
  const sid = readCookies(req)[COOKIE];
  if (sid) {
    const hash = sha256(sid);
    const i = db.db[tables.SESSIONS].findIndex((s) => s.tokenHash === hash);
    if (i >= 0) db.db[tables.SESSIONS].splice(i, 1);
    db.save();
  }
  clearCookie(res, COOKIE);
}

export function checkLogin(email, password) {
  const user = findUserByEmail(email);
  if (!user || !verifyPassword(password, user.passwordHash)) return null;
  return user;
}

/* ---------------- 登录限速：同一来源 10 分钟内最多失败 10 次 ---------------- */

const failures = new Map(); // ip -> [timestamps]
export function loginThrottled(ip) {
  const now = Date.now();
  const arr = (failures.get(ip) || []).filter((t) => now - t < 10 * 60e3);
  failures.set(ip, arr);
  return arr.length >= 10;
}
export function recordLoginFailure(ip) {
  const arr = failures.get(ip) || [];
  arr.push(Date.now());
  failures.set(ip, arr.slice(-20));
}
export function clearLoginFailures(ip) {
  failures.delete(ip);
}

/* ---------------- 账号设置 ---------------- */

/** 是否还在使用初始默认密码（提醒用户修改） */
export function usingDefaultPassword(user) {
  return !!user && !user.passwordChangedAt && verifyPassword('relay', user.passwordHash);
}

export function sessionIdOf(req) {
  const sid = readCookies(req)[COOKIE];
  if (!sid) return null;
  const hash = sha256(sid);
  return db.db[tables.SESSIONS].find((s) => s.tokenHash === hash)?.id || null;
}

/** 修改密码：校验旧密码，作废该用户除当前会话以外的所有登录 */
export function changePassword(user, oldPassword, newPassword, keepSessionId) {
  if (!verifyPassword(oldPassword, user.passwordHash)) return { ok: false, reason: '当前密码不正确' };
  if (String(newPassword || '').length < 8) return { ok: false, reason: '新密码至少 8 位' };
  if (newPassword === oldPassword) return { ok: false, reason: '新密码不能与当前密码相同' };
  user.passwordHash = hashPassword(newPassword);
  user.passwordChangedAt = iso();
  db.db[tables.SESSIONS] = db.db[tables.SESSIONS].filter((s) => s.userId !== user.id || s.id === keepSessionId);
  db.save();
  return { ok: true };
}

export function updateProfile(user, { name, email }) {
  if (email !== undefined) {
    const e = String(email).trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(e)) return { ok: false, reason: '邮箱格式不正确' };
    const other = findUserByEmail(e);
    if (other && other.id !== user.id) return { ok: false, reason: '该邮箱已被使用' };
    user.email = e;
  }
  if (name !== undefined) user.name = String(name).trim().slice(0, 40) || user.name;
  db.save();
  return { ok: true };
}

/** 列出当前用户的登录会话（设备） */
export function listSessions(user, currentId) {
  return db.db[tables.SESSIONS]
    .filter((s) => s.userId === user.id && s.expiresAt > Date.now())
    .map((s) => ({ id: s.id, createdAt: s.createdAt, userAgent: s.userAgent || '', ip: s.ip || '', current: s.id === currentId }));
}

export function revokeSession(user, id) {
  const before = db.db[tables.SESSIONS].length;
  db.db[tables.SESSIONS] = db.db[tables.SESSIONS].filter((s) => !(s.userId === user.id && s.id === id));
  db.save();
  return before !== db.db[tables.SESSIONS].length;
}

export function requireUser(req) {
  const u = currentUser(req);
  return u;
}

/* ---------------- Agent 访问令牌 ---------------- */

export function issueAccessToken(agent, { name, expiresInDays } = {}) {
  const token = 'rly_' + randToken(36);
  const rec = {
    id: uid('tok'),
    agentId: agent.id,
    agentName: agent.name,
    name: name || `${agent.name} 令牌`,
    tokenHash: sha256(token),
    prefix: token.slice(0, 12),
    createdAt: iso(),
    lastUsedAt: null,
    callCount: 0,
    revokedAt: null,
    expiresAt: expiresInDays ? Date.now() + expiresInDays * 864e5 : null,
  };
  db.db[tables.TOKENS].push(rec);
  db.save();
  return { token, record: rec };
}

export function tokenFromRequest(req) {
  const h = req.headers.authorization || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  const url = new URL(req.url, 'http://x');
  return url.searchParams.get('token') || '';
}

export function verifyAccessToken(raw) {
  if (!raw) return null;
  const hash = sha256(raw);
  const rec = db.db[tables.TOKENS].find((t) => safeEqual(t.tokenHash, hash));
  if (!rec || rec.revokedAt) return null;
  if (rec.expiresAt && rec.expiresAt < Date.now()) return null;
  const agent = db.db[tables.AGENTS].find((a) => a.id === rec.agentId);
  if (!agent) return null;
  rec.lastUsedAt = iso();
  rec.callCount = (rec.callCount || 0) + 1;
  db.save();
  return { token: rec, agent };
}

/* ---------------- OAuth 授权码（供 MCP 客户端 OAuth 流程使用） ---------------- */

export function issueAuthorizeGrant({ agentId, codeChallenge, redirectUri, clientId, scope }) {
  const code = randToken(32);
  const rec = {
    id: uid('grant'),
    codeHash: sha256(code),
    agentId,
    clientId: clientId || null,
    redirectUri: redirectUri || null,
    scope: scope || 'relay',
    codeChallenge: codeChallenge || null,
    used: false,
    createdAt: iso(),
    expiresAt: Date.now() + config.authorizeTtlSeconds * 1000,
  };
  db.db[tables.GRANTS].push(rec);
  db.save();
  return code;
}

export function consumeAuthorizeGrant(code) {
  const hash = sha256(code);
  const rec = db.db[tables.GRANTS].find((g) => safeEqual(g.codeHash, hash));
  if (!rec || rec.used || rec.expiresAt < Date.now()) return null;
  rec.used = true;
  db.save();
  return rec;
}

