import crypto from 'node:crypto';
import { config } from './config.mjs';
import { json, readBody } from './server.mjs';
import { db, tables, logEvent } from './store.mjs';
import { currentUser, login, checkLogin, issueAuthorizeGrant, consumeAuthorizeGrant } from './auth.mjs';
import { listAgents, getAgent } from './library.mjs';
import { uid, iso, randToken, sha256, clampStr } from './util.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function formParse(raw) {
  const out = {};
  for (const [k, v] of new URLSearchParams(raw || '')) out[k] = v;
  return out;
}

function s256(verifier) {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

function page(title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · person agent library</title>
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml" sizes="any"><style>
:root{--bg:#f7f8fa;--ink:#17232b;--muted:#67747e;--line:#e5e9ec;--accent:#126c5b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 Inter,-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:28px;max-width:440px;width:100%;box-shadow:0 14px 45px #162c2418}
h1{font-size:20px;margin:0 0 6px;letter-spacing:-.4px}p{color:var(--muted);margin:0 0 18px;font-size:13px}
label{display:block;font-size:12px;font-weight:600;margin:14px 0 5px}
input{width:100%;border:1px solid #dce3e6;border-radius:8px;padding:9px 11px;font:inherit}
button{font:inherit;border:0;border-radius:8px;padding:10px 16px;font-weight:600;cursor:pointer;width:100%;margin-top:18px}
.primary{background:var(--accent);color:#fff}.ghost{background:#f2f5f4;color:#33464f;margin-top:8px}
.scope{border:1px solid var(--line);border-radius:9px;padding:12px 14px;font-size:12px;color:#4a5b65;background:#f9fbfa}
.scope b{display:block;color:var(--ink);font-size:13px;margin-bottom:4px}
.err{color:#b23c3c;font-size:12px;margin-top:10px}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:20px}.logo{display:block;width:32px;height:32px;flex:none}
</style></head><body><div class="card"><div class="brand"><img class="logo" src="/assets/favicon.svg" width="32" height="32" alt=""><b>person agent library</b></div>${body}</div></body></html>`;
}

const html = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
  res.end(body);
};

function mcpAuthError(res) {
  res.writeHead(401, {
    'Content-Type': 'application/json',
    'WWW-Authenticate': `Bearer resource_metadata="${config.oauth.issuer}/.well-known/oauth-protected-resource"`,
  });
  res.end(JSON.stringify({ error: 'unauthorized', message: '需要能力库访问令牌（Bearer）' }));
}

export async function handleOAuth(req, res, url) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = req.method;

  if (p === '/oauth/register' && m === 'POST') {
    if (!config.oauth.allowDynamicClientRegistration) return json(res, 404, { error: 'not_supported' });
    const body = JSON.parse(await readBody(req) || '{}');
    const clientId = 'relay_client_' + randToken(12);
    db.db.clients = db.db.clients || [];
    db.db.clients.push({
      clientId,
      clientSecret: body.token_endpoint_auth_method === 'client_secret_post' ? randToken(24) : null,
      name: clampStr(body.client_name || 'MCP 客户端', 120),
      redirectUris: Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [],
      createdAt: iso(),
    });
    db.save();
    return json(res, 201, {
      client_id: clientId,
      client_secret: db.db.clients.at(-1).clientSecret || undefined,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      redirect_uris: body.redirect_uris || [],
      token_endpoint_auth_method: body.token_endpoint_auth_method || 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    });
  }

  if (p === '/oauth/authorize') {
    if (m === 'GET') {
      const params = Object.fromEntries(url.searchParams);
      const user = currentUser(req);
      if (!user) return html(res, 200, loginPage(params, ''));
      return html(res, 200, consentPage(user, params, ''));
    }
    if (m === 'POST') {
      const form = formParse(await readBody(req));
      const action = form.action || 'approve';
      if (action === 'login') {
        const user = checkLogin(form.email, form.password);
        if (!user) return html(res, 200, loginPage(form, '邮箱或密码不正确'));
        login(req, res, user);
        return html(res, 200, consentPage(user, form, ''));
      }
      if (action === 'deny') {
        const redirect = form.redirect_uri;
        if (redirect) {
          const u = new URL(redirect);
          u.searchParams.set('error', 'access_denied');
          if (form.state) u.searchParams.set('state', form.state);
          res.writeHead(302, { Location: u.toString() });
          return res.end();
        }
        return html(res, 200, page('已拒绝', '<h1>已拒绝授权</h1><p>你可以关闭此页面。</p>'));
      }
      const user = currentUser(req);
      if (!user) return html(res, 401, loginPage(form, '登录状态已失效，请重新登录'));
      let agent = getAgent(form.agent_id);
      if (!agent) {
        const first = listAgents()[0];
        agent = first ? { id: first.id, name: first.name } : null;
      }
      if (!agent) {
        const created = (await import('./library.mjs')).saveAgent({ name: clampStr(form.client_name || 'MCP 客户端', 80) });
        agent = created;
      }
      const code = issueAuthorizeGrant({
        agentId: agent.id,
        clientId: form.client_id || null,
        redirectUri: form.redirect_uri || null,
        codeChallenge: form.code_challenge || null,
        scope: form.scope || 'relay',
      });
      logEvent({ agentName: agent.name, agentId: agent.id, action: 'authorize', name: 'OAuth 授权', result: `已批准 ${form.client_name || 'MCP 客户端'} 的访问` });
      const redirect = form.redirect_uri;
      if (!redirect) {
        return html(res, 200, page('授权码', `<h1>授权成功</h1><p>把下面的授权码交给客户端：</p><div class="scope"><b>code</b><code>${esc(code)}</code></div>`));
      }
      const u = new URL(redirect);
      u.searchParams.set('code', code);
      if (form.state) u.searchParams.set('state', form.state);
      res.writeHead(302, { Location: u.toString() });
      return res.end();
    }
  }

  if (p === '/oauth/token' && m === 'POST') {
    const body = formParse(await readBody(req));

    if (body.grant_type === 'refresh_token') {
      const t = db.db[tables.TOKENS].find((x) => x.refreshToken === body.refresh_token && !x.revokedAt);
      if (!t) return json(res, 400, { error: 'invalid_grant', error_description: 'refresh token 无效' });
      const agent = getAgent(t.agentId);
      if (!agent) return json(res, 400, { error: 'invalid_grant', error_description: '关联的 Agent 配置已删除' });
      // 轮换：旧令牌作废，签发新的
      t.revokedAt = iso();
      const access = randToken(36);
      const record = {
        id: uid('tok'), agentId: agent.id, agentName: agent.name,
        name: t.name, tokenHash: sha256(access), prefix: access.slice(0, 12),
        createdAt: iso(), lastUsedAt: null, callCount: 0, revokedAt: null,
        expiresAt: Date.now() + 3600e3, refreshToken: randToken(32), clientId: t.clientId, oauth: true,
      };
      db.db[tables.TOKENS].push(record);
      db.save();
      return json(res, 200, {
        access_token: access, token_type: 'Bearer', expires_in: 3600,
        refresh_token: record.refreshToken, scope: 'relay',
      });
    }

    const grant = consumeAuthorizeGrant(body.code || '');
    if (!grant) return json(res, 400, { error: 'invalid_grant', error_description: '授权码无效或已过期' });
    if (grant.codeChallenge) {
      const verifier = body.code_verifier || '';
      const method = grant.codeChallenge.startsWith('S256:') ? 'S256' : 'S256';
      const expected = grant.codeChallenge.replace(/^S256:/, '');
      const calc = method === 'S256' ? s256(verifier) : verifier;
      if (calc !== expected) return json(res, 400, { error: 'invalid_grant', error_description: 'PKCE 校验失败' });
    }
    const agent = getAgent(grant.agentId);
    if (!agent) return json(res, 400, { error: 'invalid_grant', error_description: '关联的 Agent 配置已删除' });
    const access = randToken(36);
    const record = {
      id: uid('tok'),
      agentId: agent.id,
      agentName: agent.name,
      name: `${grant.clientId || 'OAuth 客户端'} 授权`,
      tokenHash: sha256(access),
      prefix: access.slice(0, 12),
      createdAt: iso(),
      lastUsedAt: null,
      callCount: 0,
      revokedAt: null,
      expiresAt: Date.now() + 3600e3,
      refreshToken: randToken(32),
      clientId: grant.clientId,
      oauth: true,
    };
    db.db[tables.TOKENS].push(record);
    db.save();
    logEvent({ agentName: agent.name, agentId: agent.id, action: 'authorize', name: 'OAuth 令牌', result: '已签发 access token' });
    return json(res, 200, {
      access_token: access,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: record.refreshToken,
      scope: grant.scope || 'relay',
    });
  }

  if (p === '/oauth/revoke' && m === 'POST') {
    const body = formParse(await readBody(req));
    const hash = sha256(body.token || '');
    const t = db.db[tables.TOKENS].find((x) => x.tokenHash === hash);
    if (t) { t.revokedAt = iso(); db.save(); }
    return json(res, 200, {});
  }

  return json(res, 404, { error: 'not_found' });
}

function loginPage(form, error) {
  const hidden = Object.entries(form).filter(([k]) => !['email', 'password', 'action'].includes(k))
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return page('授权登录', `<h1>登录个人能力库</h1><p>授权 Agent 访问你的个人能力库前，请先登录。</p>
<form method="post" action="/oauth/authorize">${hidden}
<input type="hidden" name="action" value="login">
<label>邮箱</label><input name="email" type="email" value="${esc(form.email || '')}" autocomplete="username" required>
<label>密码</label><input name="password" type="password" autocomplete="current-password" required>
<button class="primary" type="submit">登录并继续</button>
${error ? `<div class="err">${esc(error)}</div>` : ''}
</form>`);
}

function consentPage(user, form, error) {
  const agents = listAgents();
  const current = getAgent(form.agent_id) || agents[0];
  const hidden = Object.entries(form).filter(([k]) => !['action', 'agent_id'].includes(k))
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
  return page('授权', `<h1>授权访问</h1><p>${esc(form.client_name || 'MCP 客户端')} 请求以 <b>${esc(user.name || user.email)}</b> 的身份使用你的能力库。</p>
<form method="post" action="/oauth/authorize">${hidden}
<input type="hidden" name="action" value="approve">
<label>以此 Agent 的身份使用</label>
<select name="agent_id" style="width:100%;border:1px solid #dce3e6;border-radius:8px;padding:9px 11px;font:inherit">
${agents.map((g) => `<option value="${esc(g.id)}" ${current?.id === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}
</select>
<div class="scope" style="margin-top:16px"><b>将获得</b>发现已授权能力、读取说明与资源、调用已授权的 MCP 工具。不会获得你的密码、网站 Cookie 或第三方凭证。</div>
<button class="primary" type="submit">允许访问</button>
</form>
<form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="action" value="deny"><button class="ghost" type="submit">拒绝</button></form>
${error ? `<div class="err">${esc(error)}</div>` : ''}`);
}
