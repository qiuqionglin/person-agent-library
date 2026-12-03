import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { readLoginKey, verifiedLoginTarget } from './manual-login.mjs';
import { connectDaily, dailyPage, dailyAction, disconnectDaily, inspectSitePage } from './daily.mjs';

const folder = process.env.RELAY_DEVICE_HOME || path.join(os.homedir(), 'Library/Application Support/Relay Local Browser');
const origin = new URL(process.env.RELAY_DEVICE_ORIGIN).origin;
const agent = process.env.RELAY_DEVICE_AGENT;
if (!agent || (!origin.startsWith('https:') && !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin))) throw new Error('请配置本机 Agent 和可信 Relay 地址');
process.umask(0o077);
fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
const file = path.join(folder, 'accounts.json'), socket = path.join(folder, 'browser.sock');
const records = new Map((fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []).map(a => [a.accountId, a]));
const browsers = new Map();
const connections = new Map();
const policyRequests = new WeakMap();
const run = promisify(execFile);
const roles = new Set(['button','link','textbox','searchbox','checkbox','radio','combobox','tab','menuitem']);
const store = () => {
  fs.writeFileSync(file + '.tmp', JSON.stringify([...records.values()]), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
};
function valid(b) {
  if (!b || !/^[a-zA-Z0-9_-]{1,100}$/.test(b.accountId) || !/^[a-zA-Z0-9_-]{1,100}$/.test(b.siteId)) throw Error('本机账号标识无效');
  const u = new URL(b.url);
  if (!['https:','http:'].includes(u.protocol) || u.username || u.password || !Array.isArray(b.grants) ||
      !['read','work','write','full'].includes(b.scope)) throw Error('资料库返回的授权无效');
  return { siteId:b.siteId, accountId:b.accountId, site:String(b.site), alias:String(b.alias), url:u.origin+'/',
    scope:b.scope, grants:b.grants.filter(g=>typeof g==='string'), active:b.active===true };
}
async function relay(route, data, timeout) {
  return fetch(origin + '/api/device/' + route, { method:'POST', redirect:'error', headers:{'content-type':'application/json'},
    body:JSON.stringify(data), signal:AbortSignal.timeout(timeout) });
}
async function syncPolicy(rec, force) {
  if (records.get(rec.accountId)!==rec || (!force && (rec.lastCheck || 0) + 30000 > Date.now())) return;
  rec.lastCheck = Date.now();
  try {
    const browser = { profile:rec.profile, state:connections.get(rec.accountId) || 'standby' };
    const r = await relay('policy', { siteId:rec.siteId, accountId:rec.accountId, token:rec.token, browser }, 1800);
    if (records.get(rec.accountId) !== rec) return;
    if (r.status===401 || r.status===403 || r.status===404) { rec.active=false; rec.grants=[]; store(); return; }
    if (!r.ok) return;
    const info=valid((await r.json()).binding);
    if (info.accountId!==rec.accountId || info.siteId!==rec.siteId || info.url!==rec.url) { rec.active=false; rec.grants=[]; }
    else Object.assign(rec, info);
    store();
  } catch { /* The user's most recently paired local policy remains available offline. */ }
}
async function refresh(rec, force = false) {
  const previous = policyRequests.get(rec) || Promise.resolve();
  const next = previous.then(() => syncPolicy(rec,force));
  policyRequests.set(rec,next);
  try { await next; } finally { if (policyRequests.get(rec)===next) policyRequests.delete(rec); }
}
function allowed(value, record) {
  try {
    const url = new URL(value), base = new URL(record.url);
    return !url.username && !url.password && url.protocol===base.protocol && url.port===base.port &&
      (url.hostname===base.hostname || url.hostname.endsWith('.'+base.hostname));
  } catch { return false; }
}
async function reportConnection(rec, state) {
  if (records.get(rec.accountId) !== rec || connections.get(rec.accountId) === state) return;
  connections.set(rec.accountId, state);
  await refresh(rec,true);
}

async function managedPage(state, rec, first) {
  const page=first || await state.ctx.newPage();
  await page.route('**/*', route=>{
    const req=route.request();
    if (state.automated && !allowed(req.url(),rec) && (req.isNavigationRequest() || !['GET','HEAD','OPTIONS'].includes(req.method()))) return route.abort();
    return route.continue();
  });
  return page;
}
async function localWindow(rec) {
  const cached = browsers.get(rec.accountId);
  if (cached) {
    const state = await cached;
    const alive = state.shared ? state.ctx.connected : state.ctx.browser()?.isConnected() !== false;
    if (alive) return state;
    if (browsers.get(rec.accountId) === cached) browsers.delete(rec.accountId);
  }
  const pending = (async()=>{
    await reportConnection(rec,'connecting');
    const closed = () => {
      if (browsers.get(rec.accountId)!==pending) return;
      browsers.delete(rec.accountId);
      const bound = records.get(rec.accountId);
      if (bound) void reportConnection(bound,'standby');
    };
    if (rec.profile === 'daily') {
      const state = await connectDaily(rec,allowed);
      state.ctx.once('disconnected',closed);
      try {
        await dailyPage(state,rec,allowed,{manual:true});
        await reportConnection(rec,'ready');
        return state;
      } catch (error) { await disconnectDaily(state).catch(()=>{}); throw error; }
    }
    const profile = path.join(folder, 'profiles', rec.accountId);
    const ctx = await chromium.launchPersistentContext(profile, { channel:'chrome',
      headless:false, viewport:null, serviceWorkers:'block',
      handleSIGTERM:false, handleSIGINT:false, handleSIGHUP:false,
      ignoreDefaultArgs:['--use-mock-keychain','--password-store=basic'],
      args:['--no-first-run','--no-default-browser-check'] });
    const state={ctx, shared:false, automated:false};
    state.page=await managedPage(state,rec,ctx.pages()[0]);
    ctx.once('close',closed);
    await reportConnection(rec,'ready');
    return state;
  })();
  browsers.set(rec.accountId, pending);
  try { return await pending; } catch(e) {
    if (browsers.get(rec.accountId)===pending) browsers.delete(rec.accountId);
    await reportConnection(rec,e.code==='CHROME_PERMISSION'?'permission':'unavailable');
    throw e;
  }
}
async function show(rec, target, manual) {
  const window=await localWindow(rec);
  if (window.shared) {
    const page=await dailyPage(window,rec,allowed,{url:target,manual,select:!target});
    await page.bringToFront();
    return page;
  }
  if (window.page.isClosed()) window.page=await managedPage(window,rec);
  window.automated=!manual;
  const page=window.page;
  if (target || page.url()==='about:blank') await page.goto(target || rec.url, {waitUntil:'commit',timeout:25000});
  await page.bringToFront();
  return page;
}
async function pair(uri) {
  const link=new URL(uri);
  if(link.protocol!=='relay-local-browser:' || link.host!=='connect' || !/^\/[a-f0-9]{64}$/.test(link.pathname)) throw Error('本机连接链接无效');
  const profile=link.searchParams.get('profile')==='daily' ? 'daily' : 'dedicated';
  const r=await relay('claim',{ticket:link.pathname.slice(1),profile},8000);
  if(!r.ok) throw Error('本机连接链接过期，请在 Relay 重新获取');
  const {binding,token}=await r.json(); const rec=valid(binding);
  rec.profile=profile;
  if(!rec.active || !/^[a-f0-9]{64}$/.test(token)) throw Error('本机账号尚未获授权');
  const old=records.get(rec.accountId);
  if(old && old.url!==rec.url) throw Error('网站地址已更改，请为这个地址新建本机账号');
  if (old && (old.profile!==rec.profile || rec.profile==='daily') && browsers.has(rec.accountId)) {
    const previous=await browsers.get(rec.accountId);
    browsers.delete(rec.accountId);
    if(previous.shared) await disconnectDaily(previous, true); else await previous.ctx.close();
  }
  connections.delete(rec.accountId);
  Object.assign(rec,{token,lastCheck:0});records.set(rec.accountId,rec);store();
  await reportConnection(rec,'connecting');
  try {
    await show(rec,undefined,true);
    await reportConnection(rec,'ready');
  } catch (error) {
    await reportConnection(rec,error.code==='CHROME_PERMISSION'?'permission':'unavailable');
    throw error;
  }
  return {opened:true,site:rec.site};
}

async function manualLogin(uri) {
  const target=verifiedLoginTarget(uri,readLoginKey(folder));
  const rec=records.get(target.account);
  if (!rec?.active || rec.profile!=='dedicated' || new URL(target.url).origin!==new URL(rec.url).origin) throw Error('当前网站账号没有绑定这个专用窗口，请刷新网站详情');
  await show(rec,target.url,true);
  return {opened:true};
}
async function confirmAction(rec, action, label) {
  if(rec.scope==='full') return;
  if(rec.scope!=='write') throw Error('此账号仅可浏览。更改页面需要可提交或完全访问权限。');
  const program='on run argv\n display dialog (item 1 of argv) with title "Relay 本机操作确认" buttons {"取消","允许本次"} default button "取消" cancel button "取消" giving up after 90\n if gave up of result then error number -128\nend run';
  try { await run('/usr/bin/osascript',['-e',program,'--',rec.site+' · '+rec.alias+'\n'+action+'「'+label+'」'],{timeout:95000}); }
  catch { throw Error('本次操作未获得本机用户确认'); }
}
async function snapshot(page,rec) {
  const bodyHandle=await page.waitForSelector('body',{timeout:8000});
  await bodyHandle?.dispose();
  return page.evaluate(inspectSitePage,{site:rec.url});
}
async function perform(name, args) {
  if(name==='list_accounts'){
    await Promise.all([...records.values()].map(rec=>refresh(rec)));
    return [...records.values()].filter(r=>r.active && r.grants.includes(agent)).map(({accountId,site,alias,url,scope,profile})=>({accountId,site,alias,url,scope,profile}));
  }
  const rec=records.get(args.accountId);
  if(!rec) throw Error('请先在 Relay 网站页为该账号连接这台 Mac');
  await refresh(rec);
  if(!rec.active || !rec.grants.includes(agent)) throw Error('此本机 Agent 未获该账号授权');
  if(name==='open_site'){
    const target=args.path ? new URL(args.path,rec.url).href : undefined;
    if(target && !allowed(target,rec)) throw Error('地址超出此账号的网站范围');
    const page=await show(rec,target,false);
    return {opened:true,site:rec.site,atSite:allowed(page.url(),rec)};
  }
  const state=await localWindow(rec);state.automated=true;
  if (!rec.active || !rec.grants.includes(agent)) throw Error('此本机 Agent 未获该账号授权');
  const page=state.shared ? await dailyPage(state,rec,allowed) :
    state.page.isClosed() || state.page.url()==='about:blank' ? await show(rec,undefined,false) : state.page;
  if(page.isClosed() || !allowed(page.url(),rec)) throw Error('请先打开站内页面；单点登录和验证码由用户在 Mac 窗口中完成。');
  if(name==='read_page') {
    const view=await snapshot(page,rec);
    if(!allowed(view.url,rec)) throw Error('页面已离开授权网站');
    return view;
  }
  if(!['click','fill'].includes(name) || !roles.has(args.role) || typeof args.label!=='string' || !args.label.trim() || args.label.length>180) throw Error('请选择页面上有名称的控件');
  if(name==='fill' && (!['textbox','searchbox'].includes(args.role) || typeof args.text!=='string' || args.text.length>16000)) throw Error('填写参数无效');
  const scope=rec.scope;
  await confirmAction(rec,name==='click'?'点击':'填写',args.label);
  if(records.get(rec.accountId)!==rec || !rec.active || !rec.grants.includes(agent) || rec.scope!==scope || !allowed(page.url(),rec)) throw Error('当前页面或账号授权已变化');
  if (state.shared) {
    const own=await dailyPage(state,rec,allowed,{edit:true});
    if (records.get(rec.accountId)!==rec || !rec.active || !rec.grants.includes(agent) || rec.scope!==scope) throw Error('当前账号授权已变化');
    await dailyAction(own,rec,allowed,name,args);
    return {executed:true,site:rec.site,atSite:allowed(own.url(),rec)};
  }
  let locator=page.getByRole(args.role,{name:args.label,exact:true});
  if (['textbox','searchbox'].includes(args.role) && !await locator.count()) locator=page.getByPlaceholder(args.label,{exact:true});
  if(name==='click') await locator.click({timeout:6000});
  else {
    const protectedInput=await locator.evaluate(el=>el.type==='password' || /password|one-time-code|cc-/.test(el.autocomplete || ''),undefined,{timeout:6000});
    if(protectedInput) throw Error('登录密码、验证码及支付信息请在 Mac 上手动填写');
    await locator.fill(args.text,{timeout:6000});
  }
  return {executed:true,site:rec.site,atSite:allowed(page.url(),rec)};
}
async function performWithReconnect(name, args) {
  try { return await perform(name,args); }
  catch (error) {
    const read = name === 'read_page' || name === 'open_site';
    const closed = /TargetClose|TargetClosed/.test(error.name) ||
      /Target closed|browser has been closed|browser has disconnected|connection closed|session closed/i.test(error.message);
    if (!read || !closed) throw error;
    return perform(name,args);
  }
}
let queue=Promise.resolve();
const server=http.createServer(async(req,res)=>{
  try {
    if(req.method!=='POST' || req.url!=='/local') throw Error('无效的本机操作');
    let bytes=0;const chunks=[];
    for await(const chunk of req){bytes+=chunk.length;if(bytes>65536)throw Error('请求过大');chunks.push(chunk);}
    const {name,args={}}=JSON.parse(Buffer.concat(chunks).toString());
    const result=queue.then(()=>{
      if (name==='pair') return pair(args.uri);
      if (name==='manual_login') return manualLogin(args.uri);
      return performWithReconnect(name,args);
    });
    queue=result.catch(()=>{});
    res.end(JSON.stringify({result:await result}));
  } catch(e){res.end(JSON.stringify({error:e.message.slice(0,700)}));}
});
if(fs.existsSync(socket)){
  const active=await new Promise(resolve=>{const s=net.connect(socket);s.once('connect',()=>{s.end();resolve(true);});s.once('error',()=>resolve(false));});
  if(active) throw Error('本机浏览器服务已经运行');
  fs.unlinkSync(socket);
}
function heartbeat(force = false) { return Promise.allSettled([...records.values()].map(rec=>refresh(rec,force))); }
server.listen(socket,()=>{fs.chmodSync(socket,0o600);void heartbeat(true);});
const timer=setInterval(()=>void heartbeat(),60000);timer.unref();
async function stop(){clearInterval(timer);server.close();await Promise.allSettled([...browsers.values()].map(async b=>{const w=await b; if(w.shared) await disconnectDaily(w);else await w.ctx.close();}));process.exit(0);}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
