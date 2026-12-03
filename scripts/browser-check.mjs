// 端到端验证「浏览器登录」：
//   起一个本地测试网站（/login 表单 → 设置会话 Cookie → /private 需要登录才能看）
//   → 在 Relay 里为它建账号 → 打开远程浏览器 → 通过 /api/browser/:id/input 点击、输入、提交
//   → 保存会话 → Agent 用 site_read 读取 /private，确认拿到的是登录后的内容、且看不到 Cookie
//
// 测试网站跑在 127.0.0.1，需要以 ALLOW_PRIVATE_NETWORK=1 启动 Relay（默认禁止访问内网地址）。
import http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.RELAY_URL || 'http://localhost:7077';
const SITE_PORT = Number(process.env.TEST_SITE_PORT || 7181);
const SECRET = 'sess-' + Math.random().toString(36).slice(2);
const results = [];
let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 测试网站 ----------
const site = http.createServer((req, res) => {
  const cookie = req.headers.cookie || '';
  const authed = cookie.includes(`sid=${SECRET}`);
  if (req.url === '/login' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const p = new URLSearchParams(body);
      if (p.get('user') === 'alice' && p.get('pass') === 'pw123') {
        res.writeHead(302, { 'Set-Cookie': `sid=${SECRET}; Path=/; HttpOnly`, Location: '/private' });
      } else {
        res.writeHead(302, { Location: '/login?err=1' });
      }
      res.end();
    });
    return;
  }
  if (req.url.startsWith('/login')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>登录</title><body style="font:16px sans-serif;padding:30px">
      <h1>测试站登录</h1>
      <form method="post" action="/login">
        <input id="u" name="user" placeholder="用户名" style="display:block;margin:8px 0;padding:8px;width:240px">
        <input id="p" name="pass" type="password" placeholder="密码" style="display:block;margin:8px 0;padding:8px;width:240px">
        <button id="go" type="submit" style="padding:8px 20px">登录</button>
      </form></body>`);
    return;
  }
  if (req.url === '/private') {
    if (!authed) { res.writeHead(302, { Location: '/login' }); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>我的收藏</title><body><main><h1>Alice 的私人收藏</h1><p>只有登录后才能看到这段内容：秘密配方 42 号。</p><a href="/private/2">下一页</a></main></body>');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>测试站</title><body><a href="/login">去登录</a> ${authed ? '已登录' : '未登录'}</body>`);
});
await new Promise((r) => site.listen(SITE_PORT, '127.0.0.1', r));

try {
  // ---------- Relay 网页端 ----------
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.RELAY_EMAIL || 'owner@relay.local', password: process.env.RELAY_PASSWORD || 'relay' }) });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const web = async (p, method = 'GET', body) => {
    const r = await fetch(BASE + '/api' + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, ...(await r.json().catch(() => ({}))) };
  };

  const s = await web('/sites', 'POST', { name: '登录测试站', url: `http://127.0.0.1:${SITE_PORT}/`, desc: '端到端测试' });
  check('添加测试网站', s.status === 200, s.error);
  const siteId = s.site.id;
  const acc = await web(`/sites/${siteId}/accounts`, 'POST', { alias: 'alice', mode: 'browser', scope: 'read', grants: ['agent-claude'] });
  const accId = acc.account.id;
  check('新建浏览器登录账号', acc.account.state === 'pending');

  // ---------- 打开远程浏览器 ----------
  const ls = await web(`/sites/${siteId}/accounts/${accId}/server-login`, 'POST', { url: `http://127.0.0.1:${SITE_PORT}/login`, width: 800, height: 600 });
  check('打开远程浏览器', ls.status === 200 && !!ls.session?.id, ls.error);
  const sid = ls.session.id;
  const f1 = await web(`/browser/${sid}/frame?after=0`);
  check('收到浏览器画面', !!f1.frame && f1.frame.length > 1000 && f1.title === '登录', `${f1.title} · ${f1.frame?.length || 0} 字节`);

  // 用户在画面上点击输入框、输入、提交（坐标按页面布局估算：先找元素位置）
  // 这里通过 navigate 前的 DOM 读取不了（远程），所以用已知布局：h1 下第一个输入框
  const input = (ev) => web(`/browser/${sid}/input`, 'POST', ev);
  // 页面布局：h1 在 y≈80，用户名输入框在 y≈144，密码在 y≈185
  await input({ type: 'click', x: 150, y: 144 });
  await input({ type: 'text', text: 'alice' });
  await input({ type: 'key', key: 'Tab' });
  await input({ type: 'text', text: 'pw123' });
  await input({ type: 'key', key: 'Enter' });
  let f2;
  for (let i = 0; i < 20; i++) {
    await sleep(300);
    f2 = await web(`/browser/${sid}/frame?after=${f1.seq}`);
    if (f2.title === '我的收藏') break;
  }
  check('在远程画面中完成登录', f2.title === '我的收藏', `当前页面：${f2.title} ${f2.url}`);

  const fin = await web(`/browser/${sid}/finish`, 'POST', {});
  check('保存会话', fin.status === 200 && fin.cookies >= 1 && fin.account.state === 'active' && fin.account.hasSession, fin.error || `${fin.cookies} 项`);
  check('网页接口不回传 Cookie 值', !JSON.stringify(fin).includes(SECRET));

  // ---------- Agent 使用 ----------
  const tok = await web('/agents/agent-claude/tokens', 'POST', {});
  const client = new Client({ name: 'browser-check', version: '1.0.0' }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + tok.token } } }));
  const text = (r) => r.content.map((c) => c.text || '').join('\n');
  const listed = JSON.parse(text(await client.callTool({ name: 'list_sites', arguments: {} }))).sites;
  check('Agent 看到已连接的账号', listed.some((x) => x.site_id === siteId && x.status === '可用'));
  const read = await client.callTool({ name: 'site_read', arguments: { site_id: siteId, path: '/private' } });
  const readText = text(read);
  check('Agent 用会话读到登录后的内容', !read.isError && readText.includes('秘密配方 42 号'), read.isError ? readText.slice(0, 120) : '');
  check('Agent 拿不到 Cookie', !readText.includes(SECRET));

  // 未授权的 Agent
  const tok2 = await web('/agents/agent-codex/tokens', 'POST', {});
  const codex = new Client({ name: 'browser-check-2', version: '1.0.0' }, { capabilities: {} });
  await codex.connect(new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + tok2.token } } }));
  const denied = await codex.callTool({ name: 'site_read', arguments: { site_id: siteId, account_id: accId, path: '/private' } });
  check('未授权的 Agent 不能用此账号', denied.isError && /未获准/.test(text(denied)), text(denied).slice(0, 80));

  // 检查会话有效性
  const ver = await web(`/sites/${siteId}/accounts/${accId}/verify`, 'POST', {});
  check('会话检查：有效', ver.valid === true, JSON.stringify(ver).slice(0, 100));

  // 断开后 Agent 不能再用
  await web(`/sites/${siteId}/accounts/${accId}/disconnect`, 'POST', {});
  const after = await client.callTool({ name: 'site_read', arguments: { site_id: siteId, path: '/private' } });
  check('断开后 Agent 不能再读取', after.isError);

  await client.close();
  await codex.close();
  await web(`/sites/${siteId}`, 'DELETE');
} finally {
  site.close();
}

console.log(results.join('\n'));
console.log(`\n通过 ${results.length - failed} · 失败 ${failed}`);
process.exit(failed ? 1 : 0);
