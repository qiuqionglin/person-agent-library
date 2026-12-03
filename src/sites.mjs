// 网站操作：Agent 通过 MCP 使用已连接的网站账号
//   site_read  — 用账号会话打开页面，返回正文（browser 方式用浏览器；api / public 方式直接 HTTP 获取）
//   site_fetch — 以账号身份调用站内 HTTP 接口，写入按账号的 write 或 full 授权执行。
// Cookie / 凭证只在服务器内部使用，任何返回值都会把凭证值替换为 [已隐藏]。
import { db, tables, logEvent } from './store.mjs';
import { config } from './config.mjs';
import { uid, iso, HttpError } from './util.mjs';
import { unseal, redact, secretValues } from './secrets.mjs';
import { safeFetch, htmlToText } from './net.mjs';
import { browsePage, siteDomain, hostAllowed, checkSession } from './browser.mjs';
import { getSite, checkSiteOperation, setAccountState, authorized } from './library.mjs';

const SITE_APPROVALS = 'siteApprovals';
if (!Array.isArray(db.db[SITE_APPROVALS])) db.db[SITE_APPROVALS] = [];

/** 某个 Agent 可用的网站账号（给 discover / list_sites 用） */
export function sitesForAgent(agent) {
  const out = [];
  for (const s of db.db[tables.SITES]) {
    for (const a of s.accounts) {
      if (!(a.grants || []).includes(agent.id)) continue;
      out.push({
        site_id: s.id,
        account_id: a.id,
        site: s.name,
        url: s.url,
        description: s.desc,
        account: a.alias,
        mode: a.mode,
        scope: a.mode === 'public' ? 'read' : a.scope,
        status: a.state === 'active' ? (a.mode === 'device' && !a.devicePolicyHash ? '待绑定 Mac' : '可用') : a.state === 'expired' ? '登录已过期' : '未连接',
        linked_abilities: (s.links || []).map((id) => db.db[tables.ABILITIES].find((x) => x.id === id && authorized(agent,x))?.name).filter(Boolean),
      });
    }
  }
  return out;
}

function pickAccount(siteId, accountId, agent) {
  const s = getSite(siteId) || db.db[tables.SITES].find((x) => x.name === siteId);
  if (!s) throw new HttpError(404, `网站不存在：${siteId}`);
  let a;
  if (accountId) a = s.accounts.find((x) => x.id === accountId || x.alias === accountId);
  else a = s.accounts.find((x) => (x.grants || []).includes(agent?.id) && x.state === 'active')
    || s.accounts.find((x) => (x.grants || []).includes(agent?.id));
  if (!a) throw new HttpError(404, `「${s.name}」没有此 Agent 可用的账号`);
  return { site: s, account: a };
}

function credentials(account) {
  const session = unseal(account.sessionSealed);
  const headers = unseal(account.credentialsSealed) || {};
  const cookies = session?.cookies || [];
  return { cookies, headers, secrets: [...secretValues(headers), ...cookies.map((c) => c.value)] };
}

function localBrowserAction(site, account, url) {
  return { status: 'requires_local_browser', executed: false, site_id: site.id, account_id: account.id, url,
    message: '此账号在用户的 Mac 上登录。请调用本机 relay_local_browser 的 open_site、read_page 或页面操作工具，按本机返回的结果报告执行状态。' };
}

function cookieHeader(cookies, url) {
  const host = new URL(url).hostname;
  return cookies
    .filter((c) => { const d = c.domain.replace(/^\./, ''); return host === d || host.endsWith('.' + d); })
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

function resolveUrl(site, path, account) {
  const base = new URL(site.url);
  const u = path ? new URL(path, base) : base;
  const full = account.scope === 'full';
  const domain = full ? base.hostname : siteDomain(site.url);
  const siteBase = full ? base : undefined;
  const checkAddress = target => {
    if (!hostAllowed(target.href, domain, siteBase)) {
      throw new HttpError(403, `只能访问 ${domain} 授权范围内的地址`);
    }
  };
  checkAddress(u);
  return { url: u.href, domain, siteBase, checkRedirect: checkAddress };
}

/* ---------------- 读取页面 ---------------- */

export async function siteRead(agent, { site_id, account_id, path, wait_ms, max_chars } = {}, { owner = false } = {}) {
  const { site, account } = pickAccount(site_id, account_id, agent);
  if (!owner) {
    const perm = checkSiteOperation(site, account, agent, 'read');
    if (!perm.allowed) {
      logEvent({ agentName: agent?.name, agentId: agent?.id, action: 'website', name: site.name, result: `已阻止：${perm.reason}` });
      throw new HttpError(403, perm.reason);
    }
  }
  const { url, domain, siteBase, checkRedirect } = resolveUrl(site, path, account);
  if (account.mode === 'device') return localBrowserAction(site, account, url);
  const { cookies, headers, secrets } = credentials(account);
  const maxChars = Math.min(Math.max(Number(max_chars) || 20000, 500), 100000);
  let page;
  try {
    if (account.mode === 'browser') {
      page = await browsePage({ url, cookies, domain, siteBase, waitMs: wait_ms ?? 1500, maxChars });
      if (page.loginLikely && cookies.length) {
        setAccountState(site.id, account.id, 'expired', '读取时被重定向到登录页');
      }
    } else {
      const h = { ...headers };
      const r = await safeFetch(url, { headers: h, checkRedirect });
      const isHtml = /html/i.test(r.contentType);
      const parsed = isHtml ? htmlToText(r.text, r.url) : { title: '', text: r.text, links: [] };
      page = {
        url: r.url,
        title: parsed.title,
        status: r.status,
        text: parsed.text.length > maxChars ? parsed.text.slice(0, maxChars) + `\n…（已截断，共 ${parsed.text.length} 字符）` : parsed.text,
        links: parsed.links.filter((l) => hostAllowed(l.url, domain, siteBase)).slice(0, 40),
        loginLikely: false,
      };
      if (r.status === 401 || r.status === 403) setAccountState(site.id, account.id, 'expired', `接口返回 HTTP ${r.status}`);
    }
  } catch (e) {
    logEvent({ agentName: agent?.name || '我（网页）', agentId: agent?.id, action: 'website', name: site.name, result: `读取失败：${redact(e.message, secrets).slice(0, 160)}` });
    throw new HttpError(e.status || 502, redact(e.message, secrets));
  }
  logEvent({
    agentName: agent?.name || '我（网页）', agentId: agent?.id, action: 'website', name: site.name,
    result: `读取 ${new URL(page.url).pathname} · ${page.text.length} 字${page.loginLikely ? ' · 疑似未登录' : ''}`,
  });
  return {
    site: site.name,
    account: account.alias,
    url: redact(page.url, secrets),
    title: page.title,
    text: redact(page.text, secrets),
    links: page.links,
    note: page.loginLikely ? '页面看起来需要登录：账号会话可能已失效，请提醒用户在 Relay 中重新登录。' : undefined,
  };
}

/* ---------------- 站内接口 ---------------- */

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function siteFetch(agent, { site_id, account_id, path, method = 'GET', body, headers: extra } = {}, { approved = false, owner = false } = {}) {
  const { site, account } = pickAccount(site_id, account_id, agent);
  const m = String(method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', ...WRITE_METHODS].includes(m)) throw new HttpError(400, `不支持的方法：${m}`);
  const op = WRITE_METHODS.has(m) ? 'write' : 'read';
  const perm = owner ? { allowed: true } : checkSiteOperation(site, account, agent, op);
  if (!perm.allowed) {
    logEvent({ agentName: agent?.name, agentId: agent?.id, action: 'website', name: site.name, result: `已阻止：${perm.reason}` });
    throw new HttpError(403, perm.reason);
  }
  const { url, checkRedirect } = resolveUrl(site, path, account);
  if (account.mode === 'device') return localBrowserAction(site, account, url);
  if (perm.needsApproval && !approved) {
    const ap = createSiteApproval(site, account, agent, { site_id: site.id, account_id: account.id, path, method: m, body, headers: extra });
    return {
      status: 'needs_approval',
      approval_id: ap.id,
      message: `向「${site.name}」${m} ${path || '/'} 属于对外提交，需要用户在 Relay「待确认」中批准后才会执行。请告知用户，然后用 check_approval 查看结果。`,
    };
  }
  const { cookies, headers, secrets } = credentials(account);
  const h = { ...headers };
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) if (!/^(cookie|authorization|host)$/i.test(k)) h[k] = String(v);
  }
  if (cookies.length) h.Cookie = cookieHeader(cookies, url);
  let payload;
  if (body !== undefined && !['GET', 'HEAD'].includes(m)) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = typeof body === 'string' ? 'text/plain' : 'application/json';
  }
  let r;
  try {
    r = await safeFetch(url, { method: m, headers: h, body: payload, checkRedirect });
  } catch (e) {
    throw new HttpError(e.status || 502, redact(e.message, secrets));
  }
  if (r.status === 401) setAccountState(site.id, account.id, 'expired', '接口返回 HTTP 401');
  let data = null;
  if (/json/i.test(r.contentType)) { try { data = JSON.parse(r.text); } catch { /* ignore */ } }
  logEvent({ agentName: agent?.name || '我（网页）', agentId: agent?.id, action: 'website', name: site.name, result: `${m} ${new URL(url).pathname} → HTTP ${r.status}` });
  const text = data ? undefined : redact(r.text, secrets).slice(0, 100000);
  return {
    status: r.status,
    ok: r.ok,
    url: redact(r.url, secrets),
    content_type: r.contentType,
    data: data ? JSON.parse(redact(JSON.stringify(data), secrets)) : undefined,
    text,
    truncated: r.truncated || undefined,
  };
}

/* ---------------- 网站操作审批 ---------------- */

function createSiteApproval(site, account, agent, request) {
  const key = JSON.stringify([site.id, account.id, agent?.id, request.method, request.path, request.body ?? null]);
  const existing = db.db[SITE_APPROVALS].find((x) => x.key === key && x.status === 'pending' && x.expiresAt > Date.now());
  if (existing) return existing;
  const ap = {
    id: uid('sap'),
    key,
    kind: 'site',
    siteId: site.id,
    siteName: site.name,
    accountId: account.id,
    accountAlias: account.alias,
    agentId: agent?.id || null,
    agentName: agent?.name || '未知 Agent',
    request,
    status: 'pending',
    createdAt: iso(),
    expiresAt: Date.now() + config.approvalTtlMs,
    decidedAt: null,
    result: null,
  };
  db.db[SITE_APPROVALS].unshift(ap);
  if (db.db[SITE_APPROVALS].length > 500) db.db[SITE_APPROVALS].length = 500;
  db.save();
  logEvent({ agentName: ap.agentName, agentId: ap.agentId, action: 'approval', name: site.name, result: `等待用户审批：${request.method} ${request.path || '/'}` });
  return ap;
}

export function listSiteApprovals({ status } = {}) {
  const now = Date.now();
  for (const ap of db.db[SITE_APPROVALS]) if (ap.status === 'pending' && ap.expiresAt < now) ap.status = 'expired';
  return db.db[SITE_APPROVALS].filter((x) => !status || x.status === status);
}

export function getSiteApproval(id) {
  return db.db[SITE_APPROVALS].find((x) => x.id === id);
}

export async function approveSiteRequest(id) {
  const ap = getSiteApproval(id);
  if (!ap) throw new HttpError(404, '审批请求不存在');
  if (ap.status === 'pending' && ap.expiresAt < Date.now()) ap.status = 'expired';
  if (ap.status !== 'pending') throw new HttpError(409, '该请求已处理或已过期');
  const agent = db.db[tables.AGENTS].find((g) => g.id === ap.agentId) || null;
  ap.status = 'approved';
  ap.decidedAt = iso();
  db.save();
  try {
    const r = await siteFetch(agent, ap.request, { approved: true });
    ap.result = { ok: r.ok, status: r.status, text: JSON.stringify(r.data ?? r.text ?? '').slice(0, 20000) };
  } catch (e) {
    ap.result = { ok: false, error: e.message };
  }
  db.save();
  return ap;
}

export function rejectSiteRequest(id) {
  const ap = getSiteApproval(id);
  if (!ap) throw new HttpError(404, '审批请求不存在');
  if (ap.status !== 'pending') throw new HttpError(409, '该请求已处理');
  ap.status = 'rejected';
  ap.decidedAt = iso();
  db.save();
  logEvent({ agentName: ap.agentName, agentId: ap.agentId, action: 'approval', name: ap.siteName, result: '用户已拒绝' });
  return ap;
}

/* ---------------- 会话检测 ---------------- */

export async function verifyAccount(siteId, accountId) {
  const site = getSite(siteId);
  if (!site) throw new HttpError(404, '网站不存在');
  const account = site.accounts.find((x) => x.id === accountId);
  if (!account) throw new HttpError(404, '账号不存在');
  if (account.mode === 'device') throw new HttpError(409, '请在配对的 Mac 浏览器中查看登录状态');
  const { cookies, headers } = credentials(account);
  const { domain, siteBase, checkRedirect } = resolveUrl(site, '', account);
  if (account.mode === 'public') {
    const r = await safeFetch(site.url, { checkRedirect });
    setAccountState(site.id, account.id, r.ok ? 'active' : 'expired', r.ok ? null : `HTTP ${r.status}`);
    return { valid: r.ok, detail: `HTTP ${r.status}` };
  }
  if (account.mode === 'api') {
    if (!Object.keys(headers).length) return { valid: false, detail: '尚未填写凭证' };
    const r = await safeFetch(site.url, { headers, checkRedirect });
    const valid = r.status !== 401 && r.status !== 403;
    setAccountState(site.id, account.id, valid ? 'active' : 'expired', valid ? null : `HTTP ${r.status}`);
    return { valid, detail: `HTTP ${r.status}` };
  }
  if (!cookies.length) return { valid: false, detail: '尚未登录' };
  const r = await checkSession({ url: site.url, cookies, domain, siteBase });
  setAccountState(site.id, account.id, r.valid ? 'active' : 'expired', r.valid ? null : '页面要求重新登录');
  return { valid: r.valid, detail: r.title };
}
