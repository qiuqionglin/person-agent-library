// 验证启动流程：正常加载、接口被拦截、脚本加载失败三种情况都能在页面上看到结果（不会白屏）
import { spawn } from 'node:child_process';

const BASE = process.env.RELAY_URL || 'http://localhost:7077';
const PORT = 9355;
const shell = process.env.CHROME || '/root/.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(shell, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const t = list.find((x) => x.type === 'page');
      if (t) return t.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error('CDP 未就绪');
}

const wsUrl = await connect();
const ws = new WebSocket(wsUrl);
await new Promise((r) => { ws.onopen = r; });
let id = 0;
const pending = new Map();
const handlers = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  for (const h of handlers) h(m);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;

await send('Page.enable');
await send('Network.enable');
await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

let block = null; // { match: RegExp, mode: 'html' | 'fail' }
handlers.push(async (m) => {
  if (m.method !== 'Fetch.requestPaused') return;
  const { requestId, request } = m.params;
  if (block && block.match.test(request.url)) {
    if (block.mode === 'fail') return send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' });
    const body = Buffer.from('<html><body>Gateway login required</body></html>').toString('base64');
    return send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body });
  }
  send('Fetch.continueRequest', { requestId });
});

const state = async () => ({
  bootGone: await ev('!document.getElementById("boot")'),
  bootErr: await ev('document.getElementById("boot")?.className === "err"'),
  msg: (await ev('document.querySelector("#boot pre")?.textContent || ""')).split('\n')[0],
  login: await ev('!!document.querySelector("#loginform")'),
});

const results = [];
async function scenario(name, rule, expect) {
  block = rule;
  await send('Network.clearBrowserCache');
  await send('Network.clearBrowserCookies');
  await send('Page.navigate', { url: BASE + '/' });
  await sleep(2500);
  const s = await state();
  const ok = expect(s);
  results.push(`${ok ? '✓' : '✗'} ${name}  →  ${s.bootGone ? (s.login ? '显示登录页' : '启动层已移除') : s.bootErr ? '显示错误：' + s.msg : '仍在加载'}`);
}

await scenario('正常加载', null, (s) => s.bootGone && s.login);
await scenario('/api/config 被网关拦截（返回 HTML）', { match: /\/api\/config/, mode: 'html' }, (s) => s.bootErr && /不是 JSON/.test(s.msg));
await scenario('/api/config 连接失败', { match: /\/api\/config/, mode: 'fail' }, (s) => s.bootErr && /无法连接/.test(s.msg));
await scenario('app.js 加载失败', { match: /\/app\.js/, mode: 'fail' }, (s) => s.bootErr && /资源加载失败/.test(s.msg));

console.log(results.join('\n'));
chrome.kill();
process.exit(results.some((r) => r.startsWith('✗')) ? 1 : 0);
