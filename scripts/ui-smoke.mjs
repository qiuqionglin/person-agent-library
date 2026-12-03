// 前端冒烟：headless Chrome 走一遍新界面（真实执行、待确认、运行记录、设置、网站连接）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT || 9333);
const BASE = process.env.RELAY_URL || 'http://localhost:7077';
const shell = process.env.CHROME || '/root/.cache/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell';
const outDir = path.resolve('scripts/shots');
fs.mkdirSync(outDir, { recursive: true });

const chrome = spawn(shell, ['--headless', `--remote-debugging-port=${PORT}`, '--no-sandbox', '--disable-gpu', '--window-size=1440,1000', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      if (list.length) return list;
    } catch { /* retry */ }
    await sleep(150);
  }
  throw new Error('CDP 未就绪');
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; }
  static async connect(url) {
    const c = new CDP(null);
    c.ws = new WebSocket(url);
    await new Promise((res, rej) => { c.ws.onopen = res; c.ws.onerror = rej; });
    c.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.id && c.pending.has(msg.id)) {
        const { resolve, reject } = c.pending.get(msg.id);
        c.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) c.events.push(msg);
    };
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => { if (this.pending.delete(id)) reject(new Error(`超时：${method}`)); }, 30000);
    });
  }
  async ev(expr) {
    const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || '页面异常');
    return r.result.value;
  }
  async click(sel, ms = 8000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const ok = await this.ev(`(()=>{const el=${sel};if(!el)return false;el.click();return true})()`);
      if (ok) return true;
      await sleep(120);
    }
    throw new Error(`点击失败：${sel}`);
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(data, 'base64'));
  }
}

const problems = [];
const steps = [];
const step = (name, ok, detail = '') => steps.push({ name, ok: !!ok, detail });

async function main() {
  const targets = await listTargets();
  const page = targets.find((t) => t.type === 'page') || targets[0];
  const cdp = await CDP.connect(page.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');

  const collect = () => {
    for (const e of cdp.events.splice(0)) {
      if (e.method === 'Runtime.exceptionThrown') problems.push('exception: ' + (e.params.exceptionDetails.exception?.description || e.params.exceptionDetails.text).split('\n')[0]);
      if (e.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(e.params.type)) problems.push('console.error: ' + e.params.args.map((a) => a.value ?? a.description ?? '').join(' ').split('\n')[0]);
      if (e.method === 'Log.entryAdded' && e.params.entry.level === 'error' && !/favicon/.test(e.params.entry.text || '')) problems.push('log.error: ' + e.params.entry.text.split('\n')[0]);
      if (e.method === 'Network.responseReceived' && e.params.response.status >= 500 && !/favicon/.test(e.params.response.url)) problems.push(`HTTP ${e.params.response.status} ${e.params.response.url}`);
    }
  };
  const go = async (hash) => {
    await cdp.ev(`(async()=>{location.hash=${JSON.stringify(hash)};await new Promise(r=>setTimeout(r,700));return 1})()`);
    await sleep(550);
  };

  await cdp.send('Page.navigate', { url: BASE + '/' });
  await sleep(1800);
  collect();
  await cdp.shot('01-login');
  step('登录页', await cdp.ev('!!document.querySelector("#loginform")'));

  await cdp.ev(`document.querySelector('#l-email').value='owner@relay.local';document.querySelector('#l-pass').value='relay';document.querySelector('#loginform').requestSubmit();`);
  await sleep(2200);
  collect();
  step('登录后进入能力库', await cdp.ev('!document.querySelector("#app").hidden && !!document.querySelector("#gallery")'));
  await cdp.shot('02-gallery');
  step('卡片数量', await cdp.ev('document.querySelectorAll("#gallery .card").length >= 10'), await cdp.ev('document.querySelectorAll("#gallery .card").length'));
  step('导航含待确认', await cdp.ev('[...document.querySelectorAll("#nav button")].some(b=>b.textContent.includes("待确认"))'));
  step('默认密码提示', await cdp.ev('!!document.querySelector("#banner")'));
  step('入门向导', await cdp.ev('document.querySelectorAll("#onboarding .ob-step").length===3'));

  // 抽屉：执行配置
  await cdp.click(`document.querySelector('[data-id="mcp-arxiv"]')`);
  await sleep(900);
  collect();
  step('侧滑详情打开', await cdp.ev('!!document.querySelector("#dw.show .drawer-title h2")'));
  await cdp.click(`document.querySelector('#dw [data-dtab="exec"]')`);
  await sleep(400);
  step('HTTP 工具执行配置', await cdp.ev('(document.querySelector("#h-url")?.value||"").includes("export.arxiv.org")'), await cdp.ev('(document.querySelector("#h-url")?.value||"").slice(0,50)'));
  await cdp.click(`document.querySelector('#dw [data-dtab="run"]')`);
  await sleep(400);
  step('运行面板有参数输入', await cdp.ev('!!document.querySelector("#ri-query")'));
  await cdp.shot('03-drawer-run');

  // 真实运行 arXiv（网络）
  await cdp.ev(`document.querySelector('#ri-query').value='retrieval augmented generation';document.querySelector('#ri-max').value='1';`);
  await cdp.click(`document.querySelector('#run-go')`);
  let ran = false;
  for (let i = 0; i < 45; i++) {
    await sleep(1000);
    if (await cdp.ev('!!document.querySelector(".run-result")')) { ran = true; break; }
  }
  collect();
  const runText = await cdp.ev('(document.querySelector(".run-result")?.textContent||"").slice(0,200)');
  step('界面真实运行 HTTP 工具', ran && /arxiv|entry/i.test(runText), runText.replace(/\s+/g, ' ').slice(0, 60));
  await cdp.shot('04-run-result');
  await cdp.click(`document.querySelector('#dw [data-close-drawer]')`);
  await sleep(400);

  // 原始内容 / 资源
  await cdp.click(`document.querySelector('[data-id="skill-paper"]')`);
  await sleep(700);
  await cdp.click(`document.querySelector('#dw [data-dtab="raw"]')`);
  await sleep(300);
  step('原始内容', await cdp.ev('(document.querySelector("#dw .code")?.textContent||"").length>20'));
  await cdp.click(`document.querySelector('#dw [data-dtab="assets"]')`);
  await sleep(300);
  await cdp.click(`document.querySelector('#dw [data-asset="0"]')`);
  await sleep(600);
  step('资源预览', await cdp.ev('!!document.querySelector(".modal .code")'));
  await cdp.click(`document.querySelector('#modalroot .modal-head [data-close]')`);
  await cdp.click(`document.querySelector('#dw [data-close-drawer]')`);
  await sleep(400);

  // 搜索 / 筛选 / 集合
  await cdp.ev(`(()=>{const q=document.querySelector('#q');q.value='原型';q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(800);
  step('搜索过滤', await cdp.ev('document.querySelectorAll("#gallery .card").length>=1 && document.querySelectorAll("#gallery .card").length<10'), await cdp.ev('document.querySelectorAll("#gallery .card").length'));
  await cdp.ev(`(()=>{const q=document.querySelector('#q');q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(700);
  await cdp.click(`document.querySelector('#kinds [data-kind="Prompt"]')`);
  await sleep(400);
  step('类型筛选', await cdp.ev('document.querySelectorAll("#gallery .card").length===2'), await cdp.ev('document.querySelectorAll("#gallery .card").length'));
  await cdp.click(`document.querySelector('#kinds [data-kind="all"]')`);
  await sleep(300);
  await cdp.click(`document.querySelector('#colstrip [data-col="research"]')`);
  await sleep(900);
  collect();
  step('进入集合', await cdp.ev('(document.querySelector(".page-head h1")?.textContent||"").includes("科研")'));
  await cdp.shot('05-collection');
  await go('#library');

  // 导入
  await cdp.click(`document.querySelector('#btn-add')`);
  await cdp.click(`document.querySelector('[data-ex="Skill"]')`);
  await cdp.click(`document.querySelector('#btn-parse')`);
  await sleep(900);
  collect();
  step('导入解析', await cdp.ev('document.querySelector("#aname")?.value === "paper-review"'));
  await cdp.shot('06-import-form');
  await cdp.click(`document.querySelector('#modalroot .modal-head [data-close]')`);
  await sleep(300);

  // 集合页
  await go('#collections');
  step('集合页', await cdp.ev('document.querySelectorAll(".colpanel:not(.colpanel-new)").length===3 && !!document.querySelector("#newcol-card")'));
  await cdp.shot('07-collections');

  // 网站页
  await go('#sites');
  collect();
  step('网站页', await cdp.ev('document.querySelectorAll(".sitecard").length===4'));
  await cdp.click(`document.querySelector('[data-site="site-github"]')`);
  await sleep(700);
  await cdp.ev(`(()=>{const tabs=[...document.querySelectorAll('#sitecenter [data-acc]')];const t=tabs.find(x=>x.textContent.includes('我的账号'));t&&t.click();})()`);
  await sleep(600);
  step('浏览器账号分开提供本机登录和服务器会话', await cdp.ev('!!document.querySelector("#sitecenter a[data-human-login]") && !!document.querySelector("#sitecenter button[data-server-login]")'));
  step('选择账号', await cdp.ev('document.querySelector("#sitecenter").textContent.includes("未登录")'));
  await cdp.shot('08-site-account');
  await cdp.click(`document.querySelector('[data-site="site-arxiv"]')`);
  await sleep(600);
  step('公开账号同样可以直接打开本机登录', await cdp.ev('!!document.querySelector("#sitecenter a[data-human-login]") && !document.querySelector("#sitecenter [data-server-login]")'));

  const loginHref = await cdp.ev('document.querySelector("[data-human-login]").href');
  const firstEvent = cdp.events.length;
  for (const mode of ['device', 'browser']) {
    await cdp.click('document.querySelector("[data-newacc]")');
    await cdp.ev(`document.querySelector("#aalias").value = "ui-smoke-${mode}"`);
    await cdp.click(`document.querySelector('[data-m="${mode}"]')`);
    const saved = cdp.ev(`new Promise(resolve => {
      const form = document.querySelector('#site-account-form');
      const observer = new MutationObserver(() => { if (!form.isConnected) { observer.disconnect(); resolve(true); } });
      observer.observe(document.querySelector('#modalroot'), {childList: true, subtree: true});
      form.requestSubmit();
    })`);
    await saved;
    step(`保存 ${mode} 账号保留站内的本机登录入口`, await cdp.ev(`document.querySelector('[data-human-login]').href === ${JSON.stringify(loginHref)} && !document.querySelector('#rb-screen,#device-link')`));
    const account = await cdp.ev('document.querySelector("#sitecenter [data-acc].on").dataset.acc');
    await cdp.ev(`fetch('/api/sites/site-arxiv/accounts/' + ${JSON.stringify(account)}, {method:'DELETE'})`);
  }
  const implicitLaunch = cdp.events.slice(firstEvent).some(event => event.method === 'Network.requestWillBeSent' &&
    /\/accounts\/[^/]+\/(?:server-login|login|device-link)$/.test(event.params.request.url));
  step('保存账号没有启动服务器会话或发起本机配对', !implicitLaunch);

  // 接入页
  await go('#agents');
  collect();
  step('连接 Agent 页', await cdp.ev('!!document.querySelector(".hero") && document.querySelector("h1").textContent.includes("连接")'));
  await cdp.click(`[...document.querySelectorAll('[data-host]')].find(b=>b.dataset.host==='cursor')`);
  await sleep(300);
  step('切换宿主', await cdp.ev('document.querySelector("#cmd").textContent.includes("mcpServers")'));
  await cdp.shot('09-agents');
  await cdp.click(`document.querySelector('[data-token-agent]')`);
  await cdp.click(`document.querySelector('[data-newtoken]')`);
  await sleep(700);
  collect();
  step('生成令牌', await cdp.ev('(document.querySelector("[data-freshtoken]")?.textContent||"").startsWith("rly_")'));
  await cdp.shot('10-token');

  // 待确认
  await go('#approvals');
  collect();
  step('待确认页', await cdp.ev('document.querySelector("h1").textContent.includes("待确认")'));
  await cdp.shot('11-approvals');

  // 运行记录
  await go('#runs');
  collect();
  step('运行记录页', await cdp.ev('document.querySelector("h1").textContent.includes("运行记录")'));
  await cdp.shot('12-runs');

  // 设置
  await go('#settings');
  collect();
  step('设置页', await cdp.ev('!!document.querySelector("#pw-save") && !!document.querySelector("#bk-export")'));
  step('设置页提供清空演示数据', await cdp.ev('!!document.querySelector("#demo-clear")'));
  await cdp.click(`document.querySelector('#bk-trash')`);
  await sleep(500);
  step('回收站弹窗', await cdp.ev('!!document.querySelector(".modal") && document.querySelector(".modal-head h2").textContent.includes("回收站")'));
  await cdp.click(`document.querySelector('#modalroot .modal-head [data-close]')`);
  await cdp.shot('13-settings');

  // 试用（选一个 Prompt，验证"无需调用"）
  await go('#trial');
  await sleep(400);
  await cdp.ev(`(()=>{const t=document.querySelector('#trialtask');t.value='审核这篇文案的重复表达';t.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await cdp.click(`document.querySelector('#btn-discover')`);
  await sleep(900);
  collect();
  step('试用发现', await cdp.ev('document.querySelectorAll(".cand").length>0'), await cdp.ev('document.querySelectorAll(".cand").length'));
  await cdp.ev(`(()=>{let n=0;while(document.querySelector('[data-choose]:checked')&&n++<20){document.querySelector('[data-choose]:checked').click();}const row=[...document.querySelectorAll('.cand')].find(r=>r.textContent.includes('内容审核'));if(row)row.querySelector('[data-choose]').click();return 1})()`);
  await sleep(400);
  await cdp.click(`document.querySelector('#btn-load')`);
  await sleep(700);
  await cdp.click(`document.querySelector('#btn-invoke')`);
  await sleep(1500);
  collect();
  step('试用真实调用（内容型）', await cdp.ev('[...document.querySelectorAll(".callout")].some(c=>c.textContent.includes("无需调用"))'));
  await cdp.shot('14-trial');

  // 记录
  await go('#logs');
  collect();
  step('使用记录页', await cdp.ev('document.querySelectorAll("table.log tbody tr").length>0'), await cdp.ev('document.querySelectorAll("table.log tbody tr").length'));
  await cdp.shot('15-logs');

  // 移动端
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await go('#library');
  await sleep(700);
  const overflow = await cdp.ev('document.documentElement.scrollWidth - window.innerWidth');
  step('移动端无横向溢出', overflow <= 1, `${overflow}px`);
  await cdp.shot('16a-mobile-gallery');
  await cdp.click(`document.querySelector('[data-id="skill-paper"]')`);
  await sleep(700);
  collect();
  step('移动端抽屉', await cdp.ev('!!document.querySelector("#dw.show .drawer-title h2")'));
  await cdp.shot('16b-mobile-drawer');
  await cdp.click(`document.querySelector('#dw [data-close-drawer]')`);
  await sleep(300);
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  // 深色
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await go('#library');
  await sleep(600);
  await cdp.shot('17a-dark-gallery');
  await cdp.click(`document.querySelector('[data-id="mcp-arxiv"]')`);
  await sleep(700);
  await cdp.click(`document.querySelector('#dw [data-dtab="exec"]')`);
  await sleep(400);
  collect();
  await cdp.shot('17b-dark-exec');

  console.log('\n步骤：');
  for (const s of steps) console.log(`  ${s.ok ? '✓' : '✗'} ${s.name}${s.detail !== '' && s.detail !== undefined ? ' — ' + s.detail : ''}`);
  const uniq = [...new Set(problems)];
  console.log(`\n控制台 / 网络问题：${uniq.length}`);
  for (const p of uniq.slice(0, 20)) console.log('  ! ' + p);
  console.log(`\n截图：${outDir}`);
  const bad = steps.filter((x) => !x.ok).length + uniq.length;
  chrome.kill();
  process.exit(bad ? 1 : 0);
}

main().catch((e) => { console.error(e); chrome.kill(); process.exit(2); });
