// Run after installing the device/ package; use CHROME_PATH for a custom browser executable.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const requireDevice = createRequire(new URL('../device/package.json', import.meta.url));
const { chromium } = requireDevice('playwright-core');
const dir = await fs.mkdtemp(path.join(os.tmpdir(),'relay-resource-ui-'));
Object.assign(process.env, {DATA_DIR:dir, DEMO:'0', SEED:'0', RELAY_GIT_REPO:'', WORKFLOW_SCHEDULER:'0',
  ACCESS_LOG:'0', APP_ORIGIN:'http://127.0.0.1', PUBLIC_URL:''});
const {createServer} = await import('../src/server.mjs');
const {createOwner,db} = await import('../src/store.mjs');
const {createUser} = await import('../src/auth.mjs');
const {createAbility} = await import('../src/library.mjs');
const {createWorker,pollWorker,submitDeviceJob,finishWorkerJob} = await import('../src/worker-jobs.mjs');
const owner='admin@example.test', member='user@example.test', password=randomUUID();
const server=createServer().listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try {
  createOwner({email:owner,password,name:'Owner'});
  createUser({email:member,password,name:'Member'});
  db.db.agents.push({id:'qa-agent',name:'Catalog Agent',exec:[],allRead:true,collections:[]});
  for(let n=0;n<32;n++)createAbility({name:'Catalog Skill '+String(n).padStart(2,'0'),kind:'Skill',body:'UI fixture',enabled:true});
  const worker=await createWorker('Catalog Workstation','qa-agent');
  const workerAuth='Bearer '+worker.token;
  const description='Convert a document <img src=x onerror="document.body.dataset.injected=1">';
  const tools=[{id:'qa-convert',description},{id:'qa-live',description:'Live task'}];
  await pollWorker(workerAuth,tools);
  const task=await submitDeviceJob('qa-agent',{device_id:worker.id,tool_id:'qa-convert',request_id:'ui-resource-test',input:'test'});
  await pollWorker(workerAuth,tools);
  const bytes=Buffer.from('Verified output');
  await finishWorkerJob(workerAuth,{task_id:task.task_id,output:{filename:'test.txt',mime_type:'text/plain',
    data_base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')}});
  browser=await chromium.launch({ executablePath:process.env.CHROME_PATH || (process.platform==='darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined),
    headless:true,args:['--disable-background-networking','--no-first-run'] });
  const errors=[];
  async function login(email) {
    const context=await browser.newContext({acceptDownloads:true});
    const response=await context.request.post(origin+'/api/auth/login',{data:{email,password}});
    assert.equal(response.status(),200);
    const page=await context.newPage();page.setDefaultTimeout(5500);
    page.on('pageerror',e=>errors.push(String(e)));
    return {page,context};
  }
  const {page}=await login(owner);
  await page.goto(origin+'/#resources');
  await page.getByRole('heading',{name:'统一资源'}).waitFor();
  const type=page.getByRole('combobox',{name:'资源类型'});
  await type.selectOption('Skill');
  await page.getByText('共 32 项资源').waitFor();
  await page.getByRole('button',{name:'下一页'}).click();
  await page.getByText('第 2 / 2 页').waitFor();
  await page.getByRole('button',{name:'上一页'}).click();
  await page.getByText('第 1 / 2 页').waitFor();
  await type.selectOption('Application');
  const search=page.getByRole('searchbox');
  await search.fill('qa-convert');
  await page.getByText(description,{exact:true}).waitFor();
  assert.equal(await page.locator('.catalog-entry img').count(),0);
  const state=page.getByRole('combobox',{name:'资源状态'});
  const available=await state.locator('option').allTextContents();
  assert(available.includes('可用') || available.includes('在线'));
  await state.selectOption({label:available.includes('可用')?'可用':'在线'});
  await page.getByText('共 1 项资源').waitFor();
  await page.getByRole('link',{name:'设备详情'}).click();
  await page.getByText('最近任务与文件').waitFor();
  await page.locator('details[data-tasks][open]').waitFor();
  const live=await submitDeviceJob('qa-agent',{device_id:worker.id,tool_id:'qa-live',request_id:'ui-live-test',input:'test'});
  assert.equal((await pollWorker(workerAuth,tools)).job.task_id,live.task_id);
  await page.getByRole('button',{name:'记录',exact:true}).click();
  await page.getByRole('heading',{name:'执行与调用记录'}).waitFor();
  await page.getByRole('combobox',{name:'记录类别'}).selectOption('task');
  const liveRow=page.locator('tr').filter({hasText:'qa-live'});
  await liveRow.getByText('任务记录').click();await liveRow.locator('li').filter({hasText:'运行中'}).waitFor();
  await finishWorkerJob(workerAuth,{task_id:live.task_id,output:{filename:'live.txt',mime_type:'text/plain',
    data_base64:bytes.toString('base64'),sha256:createHash('sha256').update(bytes).digest('hex')}});
  await liveRow.getByRole('link',{name:'live.txt'}).waitFor();
  await liveRow.locator('li').filter({hasText:'已完成'}).waitFor();
  const row=page.locator('tr').filter({hasText:'qa-convert'});
  await row.getByText('任务记录').click();
  await row.locator('li').filter({hasText:'已完成'}).waitFor();
  const [file]=await Promise.all([page.waitForEvent('download'),row.getByRole('link',{name:'test.txt'}).click()]);
  assert.deepEqual(await fs.readFile(await file.path()),bytes);
  await page.getByRole('link',{name:'使用记录'}).click();await page.locator('#logfilter').waitFor();
  await page.getByRole('link',{name:'执行与调用'}).click();await page.getByRole('heading',{name:'执行与调用记录'}).waitFor();
  const {page:guest,context:other}=await login(member);
  await guest.goto(origin+'/#resources');
  await guest.getByText('此页面仅向所有者开放。').waitFor();
  assert.equal(await guest.locator('[data-nav=resources]').count(),0);
  assert.equal((await other.request.get(origin+'/api/resources')).status(),403);
  assert.equal((await other.request.get(origin+'/api/execution-records')).status(),403);
  await guest.goto(origin+'/#logs');await guest.locator('#logfilter').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: resource search, type and status filters, pagination, escaped metadata, task timeline and download, legacy logs, member restrictions.');
} finally {
  await browser?.close();
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  db.flushSync();await fs.rm(dir,{recursive:true,force:true});
}
