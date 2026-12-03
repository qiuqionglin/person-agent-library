import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { connect, launch } from 'puppeteer-core';
import { acceptsDailyTarget, ensureDailyBrowser, dailyPage, dailyAction, disconnectDaily, inspectSitePage } from './daily.mjs';

const chrome = process.env.RELAY_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const allowed = (url, record) => {
  try { return new URL(url).origin === new URL(record.url).origin; } catch { return false; }
};

test('Only the selected site is initialized when attaching to a daily browser', () => {
  const record = {url:'https://example.test/'};
  const target = (type,url) => ({type:()=>type,url:()=>url});
  for (const type of ['tab','page']) {
    assert.ok(acceptsDailyTarget(target(type,'https://example.test/account'),record,allowed));
    assert.equal(acceptsDailyTarget(target(type,'https://unrelated.test/suspended'),record,allowed),false);
  }
  assert.equal(acceptsDailyTarget(target('page','about:blank'),record,allowed),false);
  assert.ok(acceptsDailyTarget(target('page','about:blank'),record,allowed,true));
});

test('Closing a site tab and then quitting Chrome preserves the test login and relaunches only on demand',
  {skip:!existsSync(chrome),timeout:90000}, async () => {
    const profile=await mkdtemp(path.join(os.tmpdir(),'relay-reconnect-test-'));
    let writes=0, launches=0, app, state;
    const site=http.createServer((req,res) => {
      const loggedIn=(req.headers.cookie||'').split('; ').includes('relay_fixture=1');
      if(req.method==='POST'){
        if(req.url==='/login') res.setHeader('Set-Cookie','relay_fixture=1; Path=/; HttpOnly; SameSite=Strict; Max-Age=600');
        else if(req.url==='/change' && loggedIn) writes++;
        res.writeHead(303,{Location:'/'});res.end();return;
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
      res.end(loggedIn ? '<h1>Signed in</h1><form method="post" action="/change"><button>Record once</button></form>' :
        '<h1>Signed out</h1><form method="post" action="/login"><button>Sign in</button></form>');
    });
    await new Promise(resolve=>site.listen(0,'127.0.0.1',resolve));
    const record={url:'http://127.0.0.1:'+site.address().port+'/'};
    const fixture={
      port:async()=>app?.connected ? Number(new URL(app.wsEndpoint()).port) : null,
      launch:async()=>{
        launches++;
        app=await launch({executablePath:chrome,userDataDir:profile,headless:true,defaultViewport:null,
          args:process.platform==='linux' && process.getuid()===0 ? ['--no-sandbox'] : []});
      }
    };
    async function attach() {
      await ensureDailyBrowser(fixture);
      const session={shared:true,creating:false,automated:false,ownedPage:null,page:null};
      // This endpoint belongs exclusively to the temporary browser launched above.
      session.ctx=await connect({browserWSEndpoint:app.wsEndpoint(),defaultViewport:null,
        targetFilter:t=>acceptsDailyTarget(t,record,allowed,session.creating)});
      return session;
    }
    try {
      state=await attach();
      let page=await dailyPage(state,record,allowed);
      assert.match((await page.evaluate(inspectSitePage,{site:record.url})).text,/Signed out/);
      await dailyAction(page,record,allowed,'click',{role:'button',label:'Sign in'});
      await dailyAction(page,record,allowed,'click',{role:'button',label:'Record once'});
      assert.equal(writes,1);
      await page.close();
      page=await dailyPage(state,record,allowed);
      assert.match((await page.evaluate(inspectSitePage,{site:record.url})).text,/Signed in/);
      assert.equal(launches,1);
      const closed=once(state.ctx,'disconnected');
      const originalPid=app.process().pid;
      await app.close();await closed;state=null;
      assert.equal(await fixture.port(),null);
      assert.equal(launches,1);
      state=await attach();
      assert.notEqual(app.process().pid,originalPid);
      page=await dailyPage(state,record,allowed);
      assert.match((await page.evaluate(inspectSitePage,{site:record.url})).text,/Signed in/);
      await ensureDailyBrowser(fixture);
      assert.equal(launches,2);
      assert.equal(writes,1);
    } finally {
      if(state) await disconnectDaily(state).catch(()=>{});
      if(app?.connected) await app.close();
      site.closeAllConnections();await new Promise(resolve=>site.close(resolve));
      await rm(profile,{recursive:true,force:true});
    }
  });
