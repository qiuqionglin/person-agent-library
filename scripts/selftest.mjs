// 端到端自检：登录、能力 CRUD、权限判定、MCP JSON-RPC、OAuth PKCE
import { verifiedLoginUrl, verifiedLoginTarget } from '../device/manual-login.mjs';
const B = process.env.RELAY_URL || 'http://localhost:7077';

let pass = 0;
let fail = 0;
const results = [];
function check(name, cond, extra = '') {
  if (cond) { pass++; results.push(`  ✓ ${name}`); } else { fail++; results.push(`  ✗ ${name} ${extra}`); }
}

const jar = new Map();
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}
function saveCookies(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [kv] = c.split(';');
    const i = kv.indexOf('=');
    jar.set(kv.slice(0, i), kv.slice(i + 1));
  }
}

async function req(path, { method = 'GET', body, headers = {}, redirect = 'follow' } = {}) {
  const h = { ...headers };
  if (jar.size) h.cookie = cookieHeader();
  const isForm = body instanceof URLSearchParams;
  if (body !== undefined && !isForm) h['content-type'] = 'application/json';
  const res = await fetch(B + path, {
    method, headers: h, redirect,
    body: body === undefined ? undefined : (isForm || typeof body === 'string' ? body : JSON.stringify(body)),
  });
  saveCookies(res);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

async function main() {
  console.log(`Relay 自检 → ${B}\n`);

  const health = await req('/healthz');
  check('健康检查', health.status === 200 && health.json?.ok);

  const anon = await req('/api/overview');
  check('未登录访问被拒绝', anon.status === 401);

  const bad = await req('/api/auth/login', { method: 'POST', body: { email: 'owner@relay.local', password: 'nope' } });
  check('错误密码被拒绝', bad.status === 401);

  const login = await req('/api/auth/login', { method: 'POST', body: { email: 'owner@relay.local', password: 'relay' } });
  check('登录成功', login.status === 200 && login.json?.user?.role === 'owner');

  const ov = await req('/api/overview');
  check('概览接口', ov.status === 200 && ov.json.abilities >= 10, JSON.stringify(ov.json || ov.text).slice(0, 120));

  /* ---------- 能力 CRUD ---------- */
  const created = await req('/api/abilities', {
    method: 'POST',
    body: {
      name: '自检用能力', kind: 'Skill', desc: '自检', body: '# 自检\n步骤一',
      enabled: false, collectionIds: ['dev'], assets: [{ name: 'a.md', content: 'hi' }],
    },
  });
  check('新建能力', created.status === 200 && created.json.ability.id, created.text.slice(0, 120));
  const aid = created.json?.ability?.id;

  const updated = await req(`/api/abilities/${aid}`, { method: 'PUT', body: { name: '自检用能力 v2' } });
  check('编辑能力并升版本', updated.status === 200 && updated.json.ability.version === 2);

  const restored = await req(`/api/abilities/${aid}/versions/1/restore`, { method: 'POST' });
  check('回滚版本', restored.status === 200 && restored.json.ability.name === '自检用能力');

  /* ---------- 权限：集合限制 ---------- */
  const agent = await req('/api/agents', {
    method: 'POST', body: { name: '自检 Agent', allRead: false, collections: ['dev'], exec: [] },
  });
  const gid = agent.json?.agent?.id;
  check('新建 Agent（仅 dev 集合）', agent.status === 200 && gid);

  const tokRes = await req(`/api/agents/${gid}/tokens`, { method: 'POST', body: {} });
  const token = tokRes.json?.token;
  check('签发访问令牌', tokRes.status === 200 && token?.startsWith('rly_'));

  const mcp = async (payload, auth = token) => {
    const r = await fetch(B + '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(auth ? { authorization: 'Bearer ' + auth } : {}) },
      body: JSON.stringify(payload),
    });
    return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
  };

  const noAuth = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, null);
  check('MCP 无令牌返回 401 + WWW-Authenticate', noAuth.status === 401 && /resource_metadata/.test(noAuth.headers.get('www-authenticate') || ''));

  const badTok = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'rly_deadbeef');
  check('MCP 伪造令牌被拒绝', badTok.status === 401);

  const init = await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
  check('MCP initialize', init.status === 200 && init.json?.result?.serverInfo?.name === 'relay');

  const tools = await mcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const names = (tools.json?.result?.tools || []).map((t) => t.name);
  check('MCP tools/list', ['discover', 'load', 'read_resource', 'invoke', 'list_collections'].every((n) => names.includes(n)), names.join(','));

  const call = (name, args) => mcp({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } });
  const parse = (r) => JSON.parse(r.json.result.content[0].text);

  const disc = parse(await call('discover', { query: '原型设计', limit: 20 }));
  const discIds = disc.results.map((x) => x.id);
  check('discover 只返回 dev 集合内能力', discIds.includes('skill-web') && !discIds.includes('skill-paper'), discIds.join(','));

  const discEmpty = parse(await call('discover', { query: '精读论文', limit: 20 }));
  check('集合外能力不可发现', discEmpty.total === 0, JSON.stringify(discEmpty.results?.map((x) => x.id)));

  const loadBad = await call('load', { ids: ['skill-paper'] });
  const loadBadBody = parse(loadBad);
  check('越权 load 返回错误项', loadBadBody.loaded[0].error === 'not_found_or_unauthorized');

  const loadOk = parse(await call('load', { ids: ['skill-web'] }));
  check('授权 load 成功', loadOk.loaded[0].id === 'skill-web' && loadOk.loaded[0].content.includes('网页原型'));

  const res = parse(await call('read_resource', { id: 'skill-web', path: 'references/ui-checklist.md' }));
  check('read_resource 成功', res.content?.includes('UI 检查'));

  const resMissing = await call('read_resource', { id: 'skill-web', path: 'nope.md' });
  check('read_resource 缺失资源报错', parse(resMissing).error === 'resource_not_found');

  const invSkill = await call('invoke', { id: 'skill-web' });
  check('Skill 调用返回正文', !invSkill.json.result.isError && invSkill.json.result.content[0].text.includes('网页原型'));

  const invUnauthorized = await call('invoke', { id: 'mcp-arxiv' });
  check('越权 invoke 被阻止', parse(invUnauthorized).status === 'blocked');

  const missingArg = await mcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'load', arguments: {} } });
  check('缺参返回 -32602', missingArg.json?.error?.code === -32602);

  const unknownTool = await mcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope', arguments: {} } });
  check('未知工具返回 -32602', unknownTool.json?.error?.code === -32602);

  const unknownMethod = await mcp({ jsonrpc: '2.0', id: 5, method: 'nope/nope' });
  check('未知方法返回 -32601', unknownMethod.json?.error?.code === -32601);

  const batch = await mcp([{ jsonrpc: '2.0', id: 6, method: 'ping' }, { jsonrpc: '2.0', id: 7, method: 'tools/list' }]);
  check('批量请求', Array.isArray(batch.json) && batch.json.length === 2);

  const notif = await fetch(B + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  });
  check('通知返回 202', notif.status === 202);

  /* ---------- 执行权限（真实调用 GitHub API） ---------- */
  await req(`/api/agents/${gid}`, { method: 'PUT', body: { exec: ['mcp-github'] } });
  // 真实请求 GitHub 搜索接口；未登录时可能被限速（403），限速响应同样说明调用确实发出了
  let invOk = await call('invoke', { id: 'mcp-github', arguments: { q: 'model context protocol', per_page: 1 } });
  let invOkText = invOk.json.result.content.map((c) => c.text).join('\n');
  if (invOk.json.result.isError && /403/.test(invOkText)) {
    await new Promise((r) => setTimeout(r, 2500));
    invOk = await call('invoke', { id: 'mcp-github', arguments: { q: 'model context protocol', per_page: 1 } });
    invOkText = invOk.json.result.content.map((c) => c.text).join('\n');
  }
  const realCall = /full_name/.test(invOkText) || /HTTP 403|rate limit/i.test(invOkText);
  check('授权的 HTTP 工具真实调用', realCall, invOkText.slice(0, 80));

  await req('/api/abilities/mcp-github/enabled', { method: 'PUT', body: { enabled: false } });
  const invDisabled = parse(await call('invoke', { id: 'mcp-github', arguments: { q: 'x' } }));
  check('停用后调用被阻止', invDisabled.status === 'blocked');
  await req('/api/abilities/mcp-github/enabled', { method: 'PUT', body: { enabled: true } });

  /* ---------- 令牌吊销 ---------- */
  const tokList = await req(`/api/agents/${gid}/tokens`);
  const tokId = tokList.json.tokens[0].id;
  await req(`/api/tokens/${tokId}`, { method: 'DELETE' });
  const afterRevoke = await mcp({ jsonrpc: '2.0', id: 1, method: 'ping' });
  check('吊销后令牌失效', afterRevoke.status === 401);

  /* ---------- OAuth PKCE ---------- */
  const verifier = 'x'.repeat(50);
  const challenge = await import('node:crypto').then((c) => c.createHash('sha256').update(verifier).digest('base64url'));
  const redirectUri = 'http://127.0.0.1:9/cb';
  const authPage = await req('/oauth/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: 'test', redirect_uri: redirectUri, state: 'st', code_challenge: challenge, code_challenge_method: 'S256', client_name: '自检客户端',
  }), { redirect: 'manual' });
  check('OAuth authorize 展示授权页', authPage.status === 200 && authPage.text.includes('授权访问'));

  const approve = await fetch(B + '/oauth/authorize', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    redirect: 'manual',
    body: new URLSearchParams({
      action: 'approve', client_id: 'test', redirect_uri: redirectUri, state: 'st', code_challenge: challenge, agent_id: gid,
    }),
  });
  const loc = approve.headers.get('location') || '';
  check('OAuth 授权后 302 回客户端', approve.status === 302 && loc.startsWith(redirectUri));
  const code = new URL(loc).searchParams.get('code');

  const tokBad = await req('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, code_verifier: 'wrong' }),
  });
  check('PKCE 错误 verifier 被拒绝', tokBad.status === 400);

  const approve2 = await fetch(B + '/oauth/authorize', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    redirect: 'manual',
    body: new URLSearchParams({ action: 'approve', client_id: 'test', redirect_uri: redirectUri, code_challenge: challenge, agent_id: gid }),
  });
  const code2 = new URL(approve2.headers.get('location')).searchParams.get('code');
  const tokOk = await req('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, code_verifier: verifier }),
  });
  check('PKCE 正确 verifier 换到令牌', tokOk.status === 200 && tokOk.json?.access_token);
  const oauthCall = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_collections', arguments: {} } }, tokOk.json?.access_token);
  check('OAuth 令牌可用于 MCP', oauthCall.json?.result?.content?.[0]?.text?.includes('collections'));

  const replay = await req('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: code2, code_verifier: verifier }),
  });
  check('授权码不可重放', replay.status === 400);

  const reg = await req('/oauth/register', { method: 'POST', body: { client_name: 'c', redirect_uris: [redirectUri] } });
  check('动态客户端注册', reg.status === 201 && reg.json?.client_id);

  /* ---------- 网站与账号 ---------- */
  const site = await req('/api/sites', { method: 'POST', body: { name: '自检站', url: 'https://example.com/path?token=1', loginPath: '/enter', desc: '' } });
  check('网站地址规范化并去掉查询参数', site.status === 200 && site.json.site.url === 'https://example.com/', site.text.slice(0, 120));
  const evil = await req('/api/sites', { method: 'POST', body: { name: 'x', url: 'javascript:alert(1)' } });
  check('拒绝非 http(s) 地址', evil.status === 400);

  const sid = site.json.site.id;
  const humanLogin = site.json.site.login;
  const { publicKey } = (await req('/api/device/login-key')).json;
  check('人工登录仅签署站内官网地址', humanLogin.url === 'https://example.com/enter' && verifiedLoginUrl(humanLogin.mac, publicKey) === humanLogin.url);
  const changed = new URL(humanLogin.mac);
  changed.searchParams.set('url', 'https://example.org/enter');
  let rejected = false;
  try { verifiedLoginUrl(changed.href, publicKey); } catch { rejected = true; }
  check('本机拒绝签名与实际地址不符的链接', rejected);
  const invalidLogin = await req(`/api/sites/${sid}`, { method: 'PUT', body: { url: site.json.site.url, loginPath: 'https://example.org/' } });
  check('网站不允许把登录路径指到其他网站', invalidLogin.status === 400);
  const rename = await req(`/api/sites/${sid}`, { method: 'PUT', body: { url: site.json.site.url, name: '自检站' } });
  check('常规编辑保留登录入口', rename.json.site.login.url === humanLogin.url);
  const repeatedSites = await Promise.all(Array.from({ length: 5 }, () => req('/api/sites', {
    method: 'POST', body: { name: '重复点击', url: 'https://EXAMPLE.com:443/another' },
  })));
  check('重复添加相同网址复用已有网站', repeatedSites.every(r => r.json?.created === false && r.json.site.id === sid && r.json.site.name === '自检站'));
  const accountBody = { alias: '工作号', mode: 'api', scope: 'read', grants: [gid], requestId: crypto.randomUUID().replaceAll('-', '') };
  const [acc, retry] = await Promise.all([1, 2].map(() => req(`/api/sites/${sid}/accounts`, { method: 'POST', body: accountBody })));
  check('新建账号（未连接）', acc.status === 200 && acc.json.account.state === 'pending');
  const accId = acc.json.account.id;
  check('同一次添加账号重试只创建一条', accId === retry.json.account.id && (await req('/api/sites')).json.sites.find(s => s.id === sid).accounts.length === 1);

  const t1 = await req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId: gid, op: 'read' } });
  check('未连接账号的使用被阻止', t1.json.allowed === false);

  const cred = await req(`/api/sites/${sid}/accounts/${accId}/credentials`, { method: 'PUT', body: { headers: { Authorization: 'Bearer test-secret-abc' } } });
  check('保存 API 凭证后账号可用', cred.status === 200 && cred.json.account.state === 'active' && cred.json.account.credentialKeys.includes('Authorization'));
  check('凭证不回传明文', !cred.text.includes('test-secret-abc'));
  const t2 = await req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId: gid, op: 'read' } });
  check('只读操作允许', t2.json.allowed === true);
  const t3 = await req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId: gid, op: 'write' } });
  check('只读账号写操作被阻止', t3.json.allowed === false);
  const t4 = await req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId: 'agent-codex', op: 'read' } });
  check('未授权 Agent 被阻止', t4.json.allowed === false);
  await req(`/api/sites/${sid}/accounts/${accId}`, { method: 'PUT', body: { alias: '工作号', mode: 'api', scope: 'write', grants: [gid] } });
  const t5 = await req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId: gid, op: 'write' } });
  check('可提交账号的写操作需要逐次确认', t5.json.allowed === true && t5.json.needsApproval === true);
  const full = await req(`/api/sites/${sid}/accounts/${accId}`, { method: 'PUT', body: { alias: '工作号', mode: 'api', scope: 'full', grants: [gid] } });
  const writeCheck = (agentId) => req(`/api/sites/${sid}/accounts/${accId}/check`, { method: 'POST', body: { agentId, op: 'write' } });
  const direct = await writeCheck(gid);
  check('完全访问允许授权 Agent 直接提交', full.json.account.scope === 'full' && direct.json.allowed && direct.json.needsApproval === false);
  check('完全访问仍按 Agent 授权', !(await writeCheck('agent-codex')).json.allowed);
  const dc = await req(`/api/sites/${sid}/accounts/${accId}/disconnect`, { method: 'POST' });
  check('断开后凭证清除', dc.json.account.state === 'revoked' && dc.json.account.credentialKeys.length === 0);
  check('断开完全访问账号后立即停止授权', !(await writeCheck(gid)).json.allowed);
  const device = (await req(`/api/sites/${sid}/accounts`, { method: 'POST', body: { alias: 'Mac', scope: 'read', grants: [gid] } })).json.account;
  const deviceRoute = `/api/sites/${sid}/accounts/${device.id}`;
  check('新增账号默认使用本机且等待单独授权', device.mode === 'device' && !device.devicePaired && !device.hasSession);
  const remoteAccount = (await req(`/api/sites/${sid}/accounts`, { method: 'POST', body: { alias: '旧服务器账号', mode: 'browser', scope: 'read' } })).json.account;
  const retired = await req(`/api/sites/${sid}/accounts/${remoteAccount.id}/login`, { method: 'POST' });
  check('旧登录入口返回本机链接', retired.status === 409 && retired.json.login.url === humanLogin.url && !retired.json.session);
  check('本机账号无法启动服务器会话', (await req(deviceRoute + '/server-login', { method: 'POST' })).status === 400);
  const link = await req(deviceRoute + '/device-link', { method: 'POST' });
  const attempt = deviceRoute + '/device-link/' + link.json.attemptId;
  const secondLink = (await req(deviceRoute + '/device-link', {method:'POST'})).json;
  check('另一个窗口打开连接面板后，已显示的未用链接仍然有效', (await req(attempt)).json.state === 'waiting');
  check('连接进度仅授权网页可读', (await fetch(B + attempt)).status === 401);
  const ticket = new URL(link.json.openUrl).pathname.slice(1);
  const claim = await req('/api/device/claim', { method: 'POST', body: { ticket, profile:'daily' } });
  check('本机配对绑定站点与 Agent', claim.status === 200 && claim.json.binding.siteId === sid && claim.json.binding.grants.includes(gid));
  check('本机配对链接只能使用一次', (await req('/api/device/claim', { method: 'POST', body: { ticket } })).status === 403);
  const received = (await req(attempt)).json;
  check('Mac 领取后网页能看到当前连接，而非旧账号状态', received.state === 'connecting' && received.profile === 'daily');
  check('过时窗口显示链接已被替换', (await req(deviceRoute + '/device-link/' + secondLink.attemptId)).json.state === 'replaced');
  const policy = { siteId: sid, accountId: device.id, token: claim.json.token };
  check('本机能同步当前权限', (await req('/api/device/policy', { method: 'POST', body: policy })).json.binding.scope === 'read');
  const getDeviceView = async () => (await req('/api/sites')).json.sites.find(s => s.id === sid).accounts.find(a => a.id === device.id);
  const bound = await getDeviceView();
  const target = verifiedLoginTarget(bound.login.mac, publicKey);
  check('已绑定账号的人工登录链接签署网址和账号', target.account === device.id && target.url === humanLogin.url && !bound.deviceBrowser);
  const wrong = new URL(bound.login.mac); wrong.searchParams.set('account', 'other');
  let refused = false;
  try { verifiedLoginTarget(wrong.href, publicKey); } catch { refused = true; }
  check('拒绝把登录链接换给另一个账号', refused);
  const browser = {profile:'daily',state:'permission'};
  const fake = await req('/api/device/policy', { method:'POST', body:{...policy,token:'0'.repeat(64),browser} });
  check('浏览器状态须由已绑定的 Mac 报告', fake.status === 403 && !(await getDeviceView()).deviceBrowser);
  await req('/api/device/policy', { method:'POST', body:{...policy,browser} });
  const status = (await getDeviceView()).deviceBrowser;
  check('页面能区分已绑定与 Chrome 待授权', status?.profile === 'daily' && status.state === 'permission' && status.checkedAt > 0);
  check('连接面板显示这次尝试的实际结果', (await req(attempt)).json.state === 'permission');
  await req('/api/device/policy', {method:'POST', body:{...policy,browser:{profile:'daily',state:'standby'}}});
  const standby = await getDeviceView();
  check('关闭浏览器只切换到待命，保留绑定与授权', standby.devicePaired && standby.deviceBrowser.state === 'standby' && standby.scope === device.scope && standby.grants.includes(gid));
  await req('/api/device/policy', {method:'POST', body:{...policy,browser:{profile:'daily',state:'ready'}}});
  check('同一绑定可重新连接，无需重新配对', (await req(attempt)).json.state === 'ready');
  const localRead = await req(deviceRoute + '/read', { method: 'POST', body: { path: '/' } });
  check('服务器将本机网页交给本机执行', localRead.json.status === 'requires_local_browser' && localRead.json.executed === false);
  await req(deviceRoute + '/disconnect', { method: 'POST' });
  check('断开后不再沿用这个账号的浏览器状态和链接', !(await getDeviceView()).deviceBrowser && !(await getDeviceView()).login);
  check('断开后旧设备授权失效', (await req('/api/device/policy', { method: 'POST', body: policy })).status === 403);

  const newCol = await req(`/api/collections`, { method: 'POST', body: { name: '自检集合', desc: '', abilityIds: [aid] } });
  const colId = newCol.json?.collection?.id;
  const cols = await req('/api/collections');
  check('新建集合', cols.json.collections.some((c) => c.name === '自检集合'));
  const inCol = await req(`/api/abilities?collection=${colId}`);
  check('集合成员写入', inCol.json.abilities.some((a) => a.id === aid));

  await req(`/api/collections/${colId}`, { method: 'DELETE' });
  const afterDel = await req(`/api/abilities/${aid}`);
  check('删除集合后能力保留且引用被清除', afterDel.status === 200 && !afterDel.json.ability.collections.includes('自检集合'));

  const badJson = await fetch(B + '/api/abilities', { method: 'POST', headers: { 'content-type': 'application/json', cookie: cookieHeader() }, body: '{oops' });
  check('非法 JSON 返回 400', badJson.status === 400);

  const traversalRaw = await fetch(B + '/assets/%2e%2e/%2e%2e/src/config.mjs');
  const traversalBody = await traversalRaw.text();
  check('静态资源目录穿越不泄露源码', !traversalBody.includes('export const config'), String(traversalRaw.status));

  /* ---------- 清理（测试创建的数据全部删除，不污染演示库） ---------- */
  await req(`/api/abilities/${aid}`, { method: 'DELETE' });
  await req(`/api/agents/${gid}`, { method: 'DELETE' });
  await req(`/api/sites/${sid}`, { method: 'DELETE' });
  const leftover = await req('/api/collections');
  check('清理后无残留集合', !leftover.json.collections.some((c) => c.name === '自检集合'));

  console.log(results.join('\n'));
  console.log(`\n通过 ${pass} · 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('自检异常：', e);
  process.exit(2);
});
