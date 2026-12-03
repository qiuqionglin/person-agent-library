// 网站账号的真实浏览器层（Chrome DevTools Protocol，无需第三方依赖）
//
// 1. 登录会话（LoginSession）：在服务器启动 Chromium，打开目标网站，把页面画面实时推到网页（截屏流），
//    用户在网页上点击 / 输入 / 滚动，操作转发给浏览器。用户自己完成登录（包括验证码）后，
//    Relay 抓取该站点的 Cookie，加密保存为账号会话。Relay 全程不接触密码字段的值。
// 2. 读取（browsePage）：Agent 请求读取页面时，用保存的会话在无头浏览器打开页面，提取正文返回。
//    Cookie 只在服务器内部使用，不返回给 Agent。
// 3. 会话检测（checkSession）：打开网站首页，判断是否仍处于登录状态（是否被重定向到登录页 / 出现登录表单）。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.mjs';
import { uid, HttpError } from './util.mjs';
import { checkTarget, htmlToText } from './net.mjs';

const CANDIDATES = [
  () => config.browser.executable,
  () => process.env.CHROME_PATH,
  () => path.join(os.homedir(), '.cache/ms-playwright/chromium-1208/chrome-linux64/chrome'),
  ...['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].map((p) => () => p),
];

export function findChrome() {
  for (const get of CANDIDATES) {
    const p = get();
    if (p && fs.existsSync(p)) return p;
  }
  // 再在 playwright 缓存目录里找任意版本
  const base = path.join(os.homedir(), '.cache/ms-playwright');
  if (fs.existsSync(base)) {
    for (const d of fs.readdirSync(base).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
      const p = path.join(base, d, 'chrome-linux64/chrome');
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

export function browserAvailable() {
  return !!findChrome();
}

/* ---------------- CDP 连接 ---------------- */

class CDPConn {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Set();
    ws.onmessage = (e) => {
      const m = JSON.parse(typeof e.data === 'string' ? e.data : e.data.toString());
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      } else if (m.method) {
        for (const fn of this.listeners) fn(m);
      }
    };
    ws.onclose = () => {
      for (const { reject } of this.pending.values()) reject(new Error('浏览器连接已关闭'));
      this.pending.clear();
      this.closed = true;
    };
  }

  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = () => reject(new Error('无法连接浏览器调试端口'));
    });
    return new CDPConn(ws);
  }

  send(method, params = {}, sessionId) {
    if (this.closed) return Promise.reject(new Error('浏览器连接已关闭'));
    const id = ++this.id;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    this.ws.send(JSON.stringify(msg));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`浏览器响应超时：${method}`));
      }, 45000).unref?.();
    });
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

// 沙箱：root 运行时 Chromium 必须关闭沙箱；容器里通常也需要（宿主机禁止非特权用户命名空间）。
// BROWSER_NO_SANDBOX=1 显式关闭；未设置时若检测到沙箱相关的启动失败，会自动关闭沙箱重试一次并记住。
let sandboxDisabled = process.getuid?.() === 0 || ['1', 'true', 'yes'].includes(String(process.env.BROWSER_NO_SANDBOX || '').toLowerCase());

/** 启动一个独立的 Chromium（每次使用独立的临时用户目录，互不影响） */
async function launchChrome(opts = {}) {
  try {
    return await launchOnce(opts);
  } catch (e) {
    // 首次启动失败（不论具体原因）都关闭沙箱重试一次：Ubuntu 23.10+ 默认禁止非特权用户命名空间，
    // 报错末尾常被 crashpad 的输出盖住，不能只靠报错文本判断。
    if (!sandboxDisabled && !/启动超时/.test(e.message)) {
      console.warn('[relay:browser] 首次启动失败，改为关闭沙箱重试：' + e.message.slice(0, 200));
      sandboxDisabled = true;
      return launchOnce(opts);
    }
    throw e;
  }
}

async function launchOnce({ width = 1280, height = 800 } = {}) {
  const exe = findChrome();
  if (!exe) throw new HttpError(501, '服务器上没有找到 Chrome/Chromium。请安装后设置 CHROME_PATH。');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-browser-'));
  const args = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--disable-dev-shm-usage', '--disable-extensions', '--disable-sync',
    '--disable-background-networking', '--password-store=basic', '--lang=zh-CN',
    '--hide-scrollbars', '--mute-audio',
    '--disable-breakpad', '--disable-crash-reporter',
  ];
  if (sandboxDisabled) args.push('--no-sandbox');
  // Chromium 不读取 http(s)_proxy 环境变量，需要显式传入
  const proxy = process.env.BROWSER_PROXY || process.env.https_proxy || process.env.HTTPS_PROXY || process.env.http_proxy || process.env.HTTP_PROXY;
  if (proxy) {
    args.push(`--proxy-server=${proxy}`);
    const bypass = (process.env.no_proxy || process.env.NO_PROXY || '').split(',').map((x) => x.trim()).filter(Boolean);
    args.push(`--proxy-bypass-list=${['<local>', ...bypass].join(';')}`);
  }
  // Chromium 的崩溃上报器需要可写的 HOME（systemd / 容器 / nobody 用户常常没有），
  // 统一指向本次的临时用户目录，和 --user-data-dir 一样用完即删。
  const homeDir = path.join(userDir, 'home');
  fs.mkdirSync(path.join(homeDir, '.config'), { recursive: true });
  fs.mkdirSync(path.join(homeDir, '.cache'), { recursive: true });
  const env = { ...process.env, HOME: homeDir, XDG_CONFIG_HOME: path.join(homeDir, '.config'), XDG_CACHE_HOME: path.join(homeDir, '.cache') };
  const proc = spawn(exe, [...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'], env });
  let stderr = '';
  let wsUrl;
  try {
    wsUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('浏览器启动超时')), 20000);
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
        if (m) { clearTimeout(timer); resolve(m[1]); }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        console.warn(`[relay:browser] Chromium 退出（${code}），stderr：\n${stderr.slice(-4000)}`);
        // 给界面的报错优先展示 FATAL 行（真正原因），完整输出在服务日志里
        const fatal = stderr.split('\n').find((l) => /FATAL|No usable sandbox/.test(l));
        reject(new Error(`浏览器异常退出（${code}）：${(fatal || stderr.slice(-400)).trim().slice(0, 600)}`));
      });
    });
  } catch (e) {
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    fs.rm(userDir, { recursive: true, force: true }, () => {});
    throw e;
  }
  const conn = await CDPConn.open(wsUrl);
  const kill = () => {
    conn.close();
    try { proc.kill('SIGKILL'); } catch { /* ignore */ }
    setTimeout(() => fs.rm(userDir, { recursive: true, force: true }, () => {}), 500);
  };
  return { conn, proc, kill };
}

/** 新建一个页面并附加会话（flatten 模式） */
async function newPage(conn, { width, height }) {
  const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => conn.send(method, params, sessionId);
  await s('Page.enable');
  await s('Network.enable');
  await s('Runtime.enable');
  await s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  return { targetId, sessionId, s };
}

async function waitLoad(conn, sessionId, timeoutMs) {
  return new Promise((resolve) => {
    const off = conn.on((m) => {
      if (m.sessionId === sessionId && (m.method === 'Page.loadEventFired' || m.method === 'Page.frameStoppedLoading')) {
        off(); clearTimeout(t); resolve(true);
      }
    });
    const t = setTimeout(() => { off(); resolve(false); }, timeoutMs);
  });
}

/* ---------------- 域名范围 ---------------- */

/** 站点的注册域（粗略：取最后两段；常见二级后缀取三段） */
export function siteDomain(url) {
  const host = new URL(url).hostname.toLowerCase();
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const sld2 = parts.slice(-2).join('.');
  if (/^(com|net|org|gov|edu|co|ac)\.(cn|uk|jp|hk|tw|au|kr)$/.test(sld2)) return parts.slice(-3).join('.');
  return sld2;
}

export function hostAllowed(url, domain, siteBase) {
  try {
    const target = new URL(url);
    if (siteBase && (target.protocol !== siteBase.protocol || target.port !== siteBase.port)) return false;
    const h = target.hostname.toLowerCase();
    return h === domain || h.endsWith('.' + domain);
  } catch { return false; }
}

/* ---------------- 登录会话（远程画面） ---------------- */

const sessions = new Map(); // id -> LoginSession

class LoginSession {
  constructor({ siteUrl, ownerId, width = 1280, height = 800 }) {
    this.id = uid('bls');
    this.siteUrl = siteUrl;
    this.domain = siteDomain(siteUrl);
    this.ownerId = ownerId;
    this.width = width;
    this.height = height;
    this.frame = null; // 最新一帧（base64 JPEG）
    this.frameSeq = 0;
    this.url = siteUrl;
    this.title = '';
    this.status = 'starting';
    this.error = null;
    this.waiters = new Set();
    this.lastActive = Date.now();
  }

  async start() {
    const target = await checkTarget(this.siteUrl);
    const { conn, kill } = await launchChrome({ width: this.width, height: this.height });
    this.conn = conn;
    this.kill = kill;
    const page = await newPage(conn, { width: this.width, height: this.height });
    this.page = page;
    conn.on((m) => {
      if (m.sessionId !== page.sessionId) return;
      if (m.method === 'Page.screencastFrame') {
        this.frame = m.params.data;
        this.frameSeq++;
        page.s('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
        for (const w of this.waiters) w();
        this.waiters.clear();
      } else if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) {
        this.url = m.params.frame.url;
      }
    });
    await page.s('Page.navigate', { url: target.toString() });
    await waitLoad(conn, page.sessionId, config.browser.navTimeoutMs);
    await page.s('Page.startScreencast', { format: 'jpeg', quality: 62, maxWidth: this.width, maxHeight: this.height, everyNthFrame: 1 });
    this.status = 'ready';
    this.timer = setInterval(() => {
      if (Date.now() - this.lastActive > config.browser.loginTimeoutMs) this.close('timeout');
    }, 15000);
    this.timer.unref?.();
  }

  touch() { this.lastActive = Date.now(); }

  /** 等待新帧（长轮询），最多 ms 毫秒 */
  async nextFrame(afterSeq, ms = 8000) {
    this.touch();
    if (this.frameSeq > afterSeq && this.frame) return;
    await new Promise((resolve) => {
      const w = () => resolve();
      this.waiters.add(w);
      setTimeout(() => { this.waiters.delete(w); resolve(); }, ms).unref?.();
    });
  }

  async info() {
    try {
      const r = await this.page.s('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
      this.title = r.result?.value || '';
    } catch { /* ignore */ }
    return { url: this.url, title: this.title, status: this.status };
  }

  /** 转发用户输入 */
  async input(ev) {
    this.touch();
    const s = this.page.s;
    const x = Math.max(0, Math.min(this.width, Number(ev.x) || 0));
    const y = Math.max(0, Math.min(this.height, Number(ev.y) || 0));
    switch (ev.type) {
      case 'click': {
        await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await s('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        break;
      }
      case 'move':
        await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        break;
      case 'wheel':
        await s('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: Number(ev.dx) || 0, deltaY: Math.max(-2000, Math.min(2000, Number(ev.dy) || 0)) });
        break;
      case 'text':
        if (typeof ev.text === 'string' && ev.text.length <= 2000) await s('Input.insertText', { text: ev.text });
        break;
      case 'key': {
        const KEYS = {
          Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
          Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
          Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
          Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
          ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
          ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
          ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
          ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
          Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
        };
        const k = KEYS[ev.key];
        if (!k) break;
        await s('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
        await s('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
        break;
      }
      case 'navigate': {
        const u = await checkTarget(String(ev.url || ''));
        await s('Page.navigate', { url: u.toString() });
        break;
      }
      case 'back':
        await s('Runtime.evaluate', { expression: 'history.back()' });
        break;
      case 'reload':
        await s('Page.reload', {});
        break;
      default:
        throw new HttpError(400, '未知的操作');
    }
  }

  /** 收集该站点（及子域）的 Cookie */
  async captureCookies() {
    const r = await this.page.s('Network.getAllCookies');
    const cookies = (r.cookies || []).filter((c) => {
      const d = c.domain.replace(/^\./, '').toLowerCase();
      return d === this.domain || d.endsWith('.' + this.domain);
    }).map((c) => ({
      name: c.name, value: c.value, domain: c.domain, path: c.path,
      expires: c.expires, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite,
    }));
    return cookies;
  }

  close(reason = 'closed') {
    if (this.status === 'closed') return;
    this.status = 'closed';
    this.closeReason = reason;
    clearInterval(this.timer);
    for (const w of this.waiters) w();
    this.waiters.clear();
    try { this.kill?.(); } catch { /* ignore */ }
    sessions.delete(this.id);
  }
}

export async function startLogin({ siteUrl, ownerId, width, height }) {
  // 同一用户同时只保留一个登录窗口，避免占满资源
  for (const s of sessions.values()) if (s.ownerId === ownerId) s.close('replaced');
  const ls = new LoginSession({ siteUrl, ownerId, width, height });
  sessions.set(ls.id, ls);
  try {
    await ls.start();
  } catch (e) {
    ls.close('error');
    throw e instanceof HttpError ? e : new HttpError(502, `打开浏览器失败：${e.message}`);
  }
  return ls;
}

export function getLoginSession(id, ownerId) {
  const s = sessions.get(id);
  if (!s || s.ownerId !== ownerId) return null;
  return s;
}

export function closeAllBrowsers() {
  for (const s of sessions.values()) s.close('shutdown');
}

/* ---------------- 使用会话读取页面 ---------------- */

/**
 * 用会话 Cookie 打开页面并提取正文。
 * 只允许访问该站点域名（及子域）下的地址。
 * 返回 { url, title, text, links, loginLikely }
 */
export async function browsePage({ url, cookies = [], domain, siteBase, waitMs = 1500, maxChars = 30000 }) {
  const target = await checkTarget(url);
  if (domain && !hostAllowed(target.toString(), domain, siteBase)) {
    throw new HttpError(403, `此账号只能访问 ${domain} 下的页面`);
  }
  const { conn, kill } = await launchChrome({ width: 1280, height: 900 });
  try {
    const page = await newPage(conn, { width: 1280, height: 900 });
    if (cookies.length) {
      await page.s('Network.setCookies', {
        cookies: cookies.map((c) => ({
          name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
          secure: !!c.secure, httpOnly: !!c.httpOnly, sameSite: c.sameSite || undefined,
          expires: c.expires > 0 ? c.expires : undefined,
        })),
      });
    }
    // 只允许站内跳转：跨站的主框架导航会被拦截
    let blockedNav = null;
    if (domain) {
      await page.s('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] });
      conn.on((m) => {
        if (m.sessionId !== page.sessionId || m.method !== 'Fetch.requestPaused') return;
        const { requestId, request, frameId } = m.params;
        const ok = hostAllowed(request.url, domain, siteBase) || /^(about|data|blob):/.test(request.url);
        if (ok) page.s('Fetch.continueRequest', { requestId }).catch(() => {});
        else {
          blockedNav = request.url;
          page.s('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        }
        void frameId;
      });
    }
    const loaded = waitLoad(conn, page.sessionId, config.browser.navTimeoutMs);
    const nav = await page.s('Page.navigate', { url: target.toString() });
    if (nav.errorText && !blockedNav) throw new HttpError(502, `打开页面失败：${nav.errorText}`);
    await loaded;
    await new Promise((r) => setTimeout(r, Math.min(Math.max(Number(waitMs) || 0, 0), 8000)));
    const r = await page.s('Runtime.evaluate', {
      expression: `(() => {
        const pw = !!document.querySelector('input[type=password]');
        return { url: location.href, title: document.title, html: document.documentElement.outerHTML, pw };
      })()`,
      returnByValue: true,
    });
    const v = r.result?.value || {};
    const page2 = htmlToText(v.html || '', v.url || url);
    const text = page2.text.length > maxChars ? page2.text.slice(0, maxChars) + `\n…（已截断，共 ${page2.text.length} 字符）` : page2.text;
    const loginLikely = !!v.pw || /(^|\/)(login|signin|sign-in|passport|account\/login)/i.test(new URL(v.url || url).pathname);
    return {
      url: v.url || url,
      title: v.title || page2.title,
      text,
      links: page2.links.filter((l) => !domain || hostAllowed(l.url, domain, siteBase)).slice(0, 40),
      loginLikely,
      blockedNavigation: blockedNav,
    };
  } finally {
    kill();
  }
}

/** 检查会话是否仍有效：打开站点首页，看是否出现登录表单 */
export async function checkSession({ url, cookies, domain, siteBase }) {
  const r = await browsePage({ url, cookies, domain, siteBase, waitMs: 1200, maxChars: 2000 });
  return { valid: !r.loginLikely, url: r.url, title: r.title };
}
