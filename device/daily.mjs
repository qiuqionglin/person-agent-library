import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { connect } from 'puppeteer-core';

const run = promisify(execFile);
async function listeningPort() {
  const file = path.join(os.homedir(), 'Library/Application Support/Google/Chrome/DevToolsActivePort');
  let contents;
  try { contents = await readFile(file, 'utf8'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
  const port = Number(contents.split('\n')[0]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  // A normal quit can leave an old discovery file until the next Chrome launch.
  return new Promise(resolve => {
    const socket = net.connect({host:'127.0.0.1',port});
    const finish = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(400, () => finish(null));
    socket.once('error', () => finish(null));
    socket.once('connect', () => finish(port));
  });
}

const macChrome = {
  port: listeningPort,
  launch: () => run('/usr/bin/open', ['-g','-n','-b','com.google.Chrome'], {timeout:8000}),
};

// Called only for an account operation. Checking a binding or sending a heartbeat
// must never bring back a browser that the owner has just quit.
export async function ensureDailyBrowser(platform = macChrome) {
  let port = await platform.port();
  if (port) return port;
  await platform.launch();
  for (let attempt=0; attempt<32; attempt++) {
    await delay(250);
    port = await platform.port();
    if (port) return port;
  }
  throw Object.assign(Error('Mac 已尝试打开日常 Chrome。请在 chrome://inspect/#remote-debugging 启用远程调试，并在 Chrome 提示时允许连接。绑定已保留。'), {code:'CHROME_PERMISSION'});
}

// Production always uses Chrome's own permission-gated, loopback-only endpoint.
export function acceptsDailyTarget(target, account, allowed, creating = false) {
  const type = target.type();
  if (type !== 'tab' && type !== 'page') return false;
  const url = target.url();
  return allowed(url, account) || (type === 'tab' && !url) || (creating && (!url || url === 'about:blank'));
}

export async function connectDaily(account, allowed) {
  const port = await ensureDailyBrowser();
  const state = { shared:true, creating:false, automated:false, ownedPage:null, page:null, ctx:null };
  let expired = false;
  let timer;
  const pending = connect({
    browserWSEndpoint: 'ws://localhost:' + port + '/devtools/browser',
    defaultViewport: null,
    protocolTimeout: 12000,
    targetFilter: target => acceptsDailyTarget(target, account, allowed, state.creating),
  }).then(async browser => {
    if (expired) { await browser.disconnect(); throw Error('连接已到期'); }
    return browser;
  });
  try {
    state.ctx = await Promise.race([pending, new Promise((_, reject) => {
      timer = setTimeout(() => { expired = true; reject(Error('日常 Chrome 的连接等待超时，请查看 Chrome 的连接提示。')); }, 60000);
    })]);
  } catch (error) {
    if (/forbidden|denied|\b403\b/i.test(error.message)) {
      throw Object.assign(Error('日常 Chrome 拒绝了这次连接。请在 Chrome 的提示中允许后重试。'), {code:'CHROME_PERMISSION'});
    }
    throw error;
  } finally { clearTimeout(timer); }
  return state;
}

async function existingPage(state, account, allowed) {
  const candidates = state.ctx.targets().filter(t => t.type() === 'page' && allowed(t.url(), account)).reverse();
  let fallback;
  for (const target of candidates) {
    try {
      const page = await target.page();
      if (!page || page.isClosed() || !allowed(page.url(), account)) continue;
      const visible = await page.evaluate(() => document.visibilityState === 'visible');
      if (visible) return page;
      fallback ||= page;
    } catch { /* A tab can close or be suspended while the user is switching windows. */ }
  }
  return fallback;
}

async function ownPage(state, account, allowed) {
  if (state.ownedPage && !state.ownedPage.isClosed()) return state.ownedPage;
  state.creating = true;
  let page;
  try { page = await state.ctx.newPage(); } finally { state.creating = false; }
  try {
    page.on('request', request => {
      if (request.isInterceptResolutionHandled()) return;
      const blocked = state.automated && !allowed(request.url(), account) &&
        (request.isNavigationRequest() || !['GET','HEAD','OPTIONS'].includes(request.method()));
      void (blocked ? request.abort('blockedbyclient') : request.continue()).catch(() => {});
    });
    await page.setRequestInterception(true);
    state.ownedPage = page;
    return page;
  } catch (error) { await page.close().catch(() => {}); throw error; }
}

export async function dailyPage(state, account, allowed, { url, manual = false, edit = false, select = false } = {}) {
  if (url && !allowed(url, account)) throw Error('地址超出此账号的网站范围');
  state.automated = !manual;
  let page = state.page;
  if (!url && !edit && (select || !page || page.isClosed() || !allowed(page.url(), account))) {
    page = await existingPage(state, account, allowed);
  }
  if (url || edit || !page || page.isClosed()) {
    const source = page && !page.isClosed() && allowed(page.url(), account) ? page.url() : account.url;
    page = await ownPage(state, account, allowed);
    if (url || !allowed(page.url(), account) || edit && state.page !== page) {
      await page.goto(url || source, { waitUntil:'domcontentloaded', timeout:25000 });
    }
  }
  state.page = page;
  return page;
}

// Runs in the selected page. The control names returned to the Agent are also
// the names used to resolve an action, including custom labels and placeholders.
export function inspectSitePage({site, control}) {
  const base=new URL(site);
  if (location.protocol!==base.protocol || location.port!==base.port ||
      (location.hostname!==base.hostname && !location.hostname.endsWith('.'+base.hostname))) throw Error('页面已离开授权网站');
  const nodes=document.body.querySelectorAll('a[href],button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=combobox],[role=textbox],[role=searchbox]');
  const controls = [], matches = [];
  const normalize = text => text.trim().replace(/\s+/g,' ');
  for (const el of nodes) {
    if (!el.getClientRects().length || el.disabled || el.type==='password' || el.type==='hidden') continue;
    const tag=el.tagName.toLowerCase();
    const role=el.getAttribute('role') || ({a:'link',button:'button',textarea:'textbox',select:'combobox'})[tag] ||
      ({checkbox:'checkbox',radio:'radio',search:'searchbox',submit:'button',button:'button'})[el.type] || 'textbox';
    const labelled=(el.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.textContent||'').join(' ').trim();
    const placeholder=el.getAttribute('placeholder') || '';
    const label=normalize(labelled || el.getAttribute('aria-label') || [...el.labels||[]].map(l=>l.innerText).join(' ') || el.innerText || placeholder || el.title || '');
    if (control && role===control.role && (label===normalize(control.label) || (['textbox','searchbox'].includes(role) && placeholder===control.label))) matches.push(el);
    if (!control) {
      controls.push({role,label:label.slice(0,160)});
      if (controls.length===100) break;
    }
  }
  if (control) {
    if (matches.length!==1) throw Error('请指定一个名称唯一的可见控件');
    return matches[0];
  }
  return { title:document.title, url:location.href, text:document.body.innerText.slice(0,24000), controls };
}

// Use the same role/name contract as the dedicated browser. Operate only in an
// Agent-owned tab, leaving the owner's existing tabs and their login flows alone.
export async function dailyAction(page, account, allowed, name, args) {
  const handle = await page.evaluateHandle(inspectSitePage, {site:account.url,control:{role:args.role,label:args.label}});
  try {
    if (!allowed(page.url(), account)) throw Error('页面已离开授权网站');
    if (name === 'click') {
      const navigates = await handle.evaluate(el => {
        const link = el.closest('a[href]');
        return (link && !link.download && (!link.target || link.target === '_self')) ||
          !!(el.form && (el.type === 'submit' || el.type === 'image'));
      });
      const navigation = navigates ? page.waitForNavigation({waitUntil:'domcontentloaded', timeout:6000}).catch(error => {
        // An SPA may handle a link or submit entirely in the current document.
        if (error.name !== 'TimeoutError') throw error;
      }) : null;
      await Promise.all([navigation, handle.asLocator().setTimeout(6000).click()]);
    } else {
      if (await handle.evaluate(el => el.type === 'password' || /password|one-time-code|cc-/.test(el.autocomplete || ''))) throw Error('登录密码、验证码及支付信息请在 Mac 上手动填写');
      await handle.asLocator().setTimeout(6000).fill(args.text);
    }
  } finally { await handle.dispose(); }
}

export async function disconnectDaily(state, keepPage = false) {
  try { if (!keepPage && state.ownedPage && !state.ownedPage.isClosed()) await state.ownedPage.close(); }
  finally { await state.ctx.disconnect(); }
}
