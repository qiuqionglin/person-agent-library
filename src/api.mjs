import { json, readJson } from './server.mjs';
import { catalog, executionRecords } from './resources.mjs';
import fs from 'node:fs';
import { MAX_DOCUMENT_BYTES, documentLink, documentName, documentPath, documentRef, documentText, hasOriginal, saveOriginal } from './documents.mjs';
import { previewPage } from './preview.mjs';
import { issueDeviceTicket, claimDeviceTicket, devicePolicy, deviceAttempt } from './device.mjs';
import { siteLoginLinks, siteLoginUrl, loginVerificationKey } from './site-login.mjs';
import { bookmarkProject, importProject, projectRequest, projects } from './projects.mjs';
import {
  listWorkers, createWorker, revokeWorker, authenticateWorker, pollWorker, finishWorkerJob,
  listWorkerTasks, workerTaskOutput, observeWorkerTask, interruptWorkerTask, workerTaskControl,
} from './worker-jobs.mjs';
import { config } from './config.mjs';
import { db, tables, logEvent, needsSetup, createOwner, hasDemoData, clearDemoData } from './store.mjs';
import {
  currentUser, login, logout, checkLogin, issueAccessToken,
  loginThrottled, recordLoginFailure, clearLoginFailures, usingDefaultPassword,
  changePassword, updateProfile, listSessions, revokeSession, sessionIdOf,
} from './auth.mjs';
import {
  KINDS, listCollections, getCollection, listAbilities, listTrash, getAbility, listAgents, getAgent,
  listSites, getSite, createAbility, updateAbility, deleteAbility, restoreAbility, purgeAbility,
  setAbilityEnabled, restoreVersion, saveCollection, deleteCollection, saveAgent, deleteAgent,
  agentAccessSummary, authorized, createSite, saveSite, saveAccount, setAccountState, deleteSite,
  summary, detail, searchAbilities, siteSummariesFor, executionView, findAccount,
  saveAccountSession, saveAccountCredentials, accountView, applyExecution,
} from './library.mjs';
import { HttpError, assert, clampStr, iso, clientIp } from './util.mjs';
import { handleOAuth } from './oauth.mjs';
import { executeAbility, executionMode, listApprovals, approveAndRun, rejectApproval } from './executor.mjs';
import { probeUpstream, closeUpstream, resultText } from './upstream.mjs';
import { runWorkflow, listRuns, getRun, describeSchedule, nextRunTime } from './workflow.mjs';
import { parseImport, exportSkill, exportLibrary, importLibrary, exportBundle, importBundle } from './importer.mjs';
import { startLogin, getLoginSession, browserAvailable, siteDomain } from './browser.mjs';
import { githubStatus, saveGithubConfig, testGithub, syncGithub, ensureOriginal, githubFile } from './github.mjs';
import {
  siteRead, siteFetch, verifyAccount, listSiteApprovals, approveSiteRequest, rejectSiteRequest,
} from './sites.mjs';

function indexParam(params, key, fallback) {
  if (!params.has(key)) return fallback;
  const value = params.get(key);
  assert(/^\d{1,12}$/.test(value), 400, '分页参数无效');
  return Number(value);
}

const ok = (res, body = {}) => json(res, 200, body);

async function stored(res, body) {
  if (!config.github.managedRepo) return ok(res, body);
  db.flushSync();
  try {
    const result = await syncGithub();
    return ok(res, { ...body, storage: { state: 'saved', commit: result.commit } });
  } catch (e) {
    return json(res, 202, { ...body, storage: { state: 'pending', error: e.message } });
  }
}

async function restoreOriginals(abilities) {
  for (const ability of abilities) if (ability.document) await ensureOriginal(ability);
}

const TOKEN_VIEW = (t) => ({
  id: t.id,
  agentId: t.agentId,
  agentName: t.agentName,
  name: t.name,
  prefix: t.prefix,
  createdAt: t.createdAt,
  lastUsedAt: t.lastUsedAt,
  callCount: t.callCount || 0,
  revokedAt: t.revokedAt,
  expiresAt: t.expiresAt,
  oauth: !!t.oauth,
});

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, defaultPassword: usingDefaultPassword(u), onboarded: !!u.onboardedAt });

function abilityListItem(a) {
  return {
    ...summary(a),
    ...(a.kind === 'Resource' ? { source: a.source, fileName: a.document?.name } : {}),
    enabled: a.enabled,
    updatedAt: a.updatedAt,
    mode: executionMode(a),
    schedule: a.workflow?.schedule?.enabled ? describeSchedule(a.workflow.schedule.every) : null,
  };
}

function siteView(s) {
  return {
    ...s,
    domain: siteDomain(s.url),
    login: siteLoginLinks(s),
    accounts: s.accounts.map(a => {
      const view = accountView(a);
      if (view.devicePaired && view.state === 'active') view.login = siteLoginLinks(s, a.id);
      return view;
    }),
    links: (s.links || []).map((id) => {
      const a = getAbility(id);
      return a ? { id, name: a.name, kind: a.kind } : null;
    }).filter(Boolean),
  };
}

export async function handleApi(req, res, url) {
  const p = url.pathname.replace(/^\/api/, '');
  const m = req.method;
  const ip = clientIp(req);

  if (p.startsWith('/oauth/')) return handleOAuth(req, res, url);

  /* ================= 公开接口 ================= */
  if (m === 'GET' && p === '/device/login-key') {
    return ok(res, { publicKey: loginVerificationKey() });
  }

  if (m === 'POST' && p === '/device/claim') {
    const body = await readJson(req, 2048);
    return ok(res, claimDeviceTicket(body.ticket, body.profile));
  }
  if (m === 'POST' && p === '/device/policy') {
    const body = await readJson(req, 2048);
    return ok(res, devicePolicy(body.siteId, body.accountId, body.token, body.browser));
  }

  if (p === '/worker/poll' || p === '/worker/result' || p === '/worker/control') {
    assert(m === 'POST', 405, '请求方式不正确');
    const credential = req.headers.authorization;
    await authenticateWorker(credential, ip);
    assert(req.headers['content-type']?.split(';')[0].trim() === 'application/json', 415, '请发送 JSON');
    res.setHeader('Cache-Control','no-store');
    if (p === '/worker/poll') {
      const body = await readJson(req, 64 * 1024);
      return ok(res, await pollWorker(credential, body?.tools, body?.control === true, body?.transfer === true, body?.codex_text === true, body?.inventory));
    }
    if (p === '/worker/control') {
      const body = await readJson(req, 1024);
      return ok(res, await workerTaskControl(credential, body?.task_id));
    }
    return ok(res, await finishWorkerJob(credential, await readJson(req, 1450 * 1024)));
  }

  if (p === '/config') {
    return ok(res, {
      demo: config.demoMode,
      needsSetup: needsSetup(),
      appOrigin: config.appOrigin,
      publicUrl: config.publicUrl || config.appOrigin,
      mcpEndpoint: `${config.publicUrl || config.appOrigin}/mcp`,
      oauthIssuer: config.oauth.issuer,
      kinds: KINDS,
      features: { browser: browserAvailable(), stdioMcp: config.upstream.allowStdio, scheduler: config.workflow.schedulerEnabled },
      version: 2,
      firstRun: !needsSetup(),
    });
  }

  if (p === '/auth/setup' && m === 'POST') {
    assert(needsSetup(), 409, '已经设置过账号，请直接登录');
    const body = await readJson(req);
    const email = String(body.email || '').trim();
    assert(/^[^\s@]+@[^\s@]+$/.test(email), 400, '请输入有效的邮箱');
    assert(String(body.password || '').length >= 8, 400, '密码至少 8 位');
    const user = createOwner({ email, name: body.name, password: body.password });
    login(req, res, user);
    return ok(res, { user: publicUser(user) });
  }

  if (p === '/auth/login' && m === 'POST') {
    assert(!loginThrottled(ip), 429, '尝试次数过多，请 10 分钟后再试');
    const body = await readJson(req);
    const user = checkLogin(body.email, body.password);
    if (!user) {
      recordLoginFailure(ip);
      throw new HttpError(401, '邮箱或密码不正确');
    }
    clearLoginFailures(ip);
    login(req, res, user);
    return ok(res, { user: publicUser(user) });
  }
  if (p === '/auth/logout' && m === 'POST') {
    logout(req, res);
    return ok(res, { ok: true });
  }
  if (p === '/auth/session' && m === 'GET') {
    const u = currentUser(req);
    return ok(res, { user: u ? publicUser(u) : null, needsSetup: needsSetup() });
  }

  /* ================= 以下需要登录 ================= */

  const user = currentUser(req);
  assert(user, 401, '需要登录');

  if (p === '/resources' || p === '/execution-records') {
    assert(user.role === 'owner', 403, '仅所有者可以浏览统一资源和执行记录');
    assert(m === 'GET',405,'请求方式不正确');
    res.setHeader('Cache-Control','no-store');
    const params=url.searchParams;
    const common={query:params.get('query')||'',limit:indexParam(params,'limit',50),offset:indexParam(params,'offset',0)};
    if(p==='/execution-records') return ok(res,await executionRecords({...common,kind:params.get('kind')}));
    const type=params.get('type');
    return ok(res,await catalog({owner:true},{...common,types:type?[type]:undefined,status:params.get('status')}));
  }

  if (p === '/workers' || p.startsWith('/workers/')) {
    assert(user.role === 'owner', 403, '仅所有者可以管理执行设备');
    res.setHeader('Cache-Control', 'no-store');
    if (m === 'GET' && p === '/workers') return ok(res, await listWorkers());
    const recent = /^\/workers\/([\w-]+)\/tasks$/.exec(p);
    if (m === 'GET' && recent) return ok(res, await listWorkerTasks(recent[1]));
    const events = /^\/workers\/([\w-]+)\/tasks\/([\w-]+)\/events$/.exec(p);
    if (m === 'GET' && events) {
      const after = url.searchParams.get('after') ?? '0';
      assert(/^\d{1,16}$/.test(after) && Number.isSafeInteger(Number(after)), 400, '事件游标无效');
      return ok(res, await observeWorkerTask(events[1], events[2], Number(after)));
    }
    const artifact = /^\/workers\/([\w-]+)\/tasks\/([\w-]+)\/output$/.exec(p);
    if (m === 'GET' && artifact) {
      const output = await workerTaskOutput(artifact[1], artifact[2]);
      const bytes = Buffer.from(output.data_base64, 'base64');
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': bytes.length,
        'Content-Disposition': 'attachment; filename="' + output.filename + '"',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(bytes);
    }
    const revoke = /^\/workers\/([\w-]+)\/revoke$/.exec(p);
    const taskAction = /^\/workers\/([\w-]+)\/tasks\/([\w-]+)\/(interrupt|archive)$/.exec(p);
    assert(m === 'POST' && (p === '/workers' || revoke || taskAction), 405, '请求方式不正确');
    const origin = req.headers.origin;
    assert((!origin || [config.appOrigin,config.publicUrl].includes(origin)) &&
      !['cross-site','same-site'].includes(req.headers['sec-fetch-site']) &&
      req.headers['content-type']?.split(';')[0].trim() === 'application/json', 403, '请从 Relay 的设备页面操作');
    const body = await readJson(req, 2048);
    if (revoke) return ok(res, await revokeWorker(revoke[1]));
    if (taskAction) {
      const [, deviceId, taskId, action] = taskAction;
      if (action === 'interrupt') return ok(res, await interruptWorkerTask(deviceId, taskId));
      const { archiveWorkerOutput } = await import('./worker-archive.mjs');
      const { ability, created } = await archiveWorkerOutput(deviceId, taskId);
      return stored(res, { id: ability.id, created });
    }
    return ok(res, await createWorker(body?.name,body?.agent_id));
  }

  if ((p === '/projects' || p.startsWith('/projects/')) && m === 'POST') {
    assert(req.headers['content-type']?.split(';')[0].trim() === 'application/json' && req.headers['sec-fetch-site'] !== 'cross-site', 403, '请从 Relay 项目页面提交');
  }
  if (p === '/projects' && m === 'GET') return ok(res, { projects: await projects() });
  if (p === '/projects' && m === 'POST') return ok(res, await bookmarkProject((await readJson(req)).url));
  const projectRoute = /^\/projects\/([a-f0-9]{24})\/(state|tree|file|history|diff|change|import)$/.exec(p);
  if (projectRoute) {
    const [, id, action] = projectRoute;
    if (m === 'POST' && action === 'import') return ok(res, await importProject(id, (await readJson(req)).revision));
    if (m === 'POST' && action === 'change') return ok(res, await projectRequest(id, action, url.searchParams, await readJson(req, 7 * 1024 * 1024)));
    if (m === 'GET' && !['change', 'import'].includes(action)) return ok(res, await projectRequest(id, action, url.searchParams));
    throw new HttpError(405, '请求方式不正确');
  }

  /* ---------- 账号设置 ---------- */
  if (p === '/account' && m === 'GET') {
    return ok(res, { user: publicUser(user), sessions: listSessions(user, sessionIdOf(req)) });
  }
  if (p === '/account' && m === 'PUT') {
    const body = await readJson(req);
    const r = updateProfile(user, body);
    assert(r.ok, 400, r.reason);
    return ok(res, { user: publicUser(user) });
  }
  if (p === '/account/password' && m === 'POST') {
    const body = await readJson(req);
    const r = changePassword(user, body.oldPassword, body.newPassword, sessionIdOf(req));
    assert(r.ok, 400, r.reason);
    return ok(res, { ok: true });
  }
  let mm = p.match(/^\/account\/sessions\/([^/]+)$/);
  if (mm && m === 'DELETE') {
    assert(revokeSession(user, mm[1]), 404, '会话不存在');
    return ok(res, { ok: true });
  }

  /* ---------- 入门引导 ---------- */
  if (p === '/onboarding' && m === 'GET') {
    const ov = { done: !!user.onboardedAt, doneAt: user.onboardedAt || null };
    return ok(res, ov);
  }
  if (p === '/onboarding' && m === 'POST') {
    user.onboardedAt = iso();
    db.save();
    return ok(res, { done: true, doneAt: user.onboardedAt });
  }

  /* ---------- 演示数据 ---------- */
  if (p === '/demo' && m === 'GET') return ok(res, { demo: config.demoMode, hasDemoData: hasDemoData() });
  if (p === '/demo' && m === 'DELETE') {
    const stat = clearDemoData();
    logEvent({ agentName: '我（网页）', action: 'backup', name: '清空演示数据', result: `能力 ${stat.abilities} · 集合 ${stat.collections} · 网站 ${stat.sites}` });
    return stored(res, { stat });
  }

  /* ---------- 概览 ---------- */
  if (p === '/overview' && m === 'GET') {
    const abilities = listAbilities();
    const tokens = db.db[tables.TOKENS].filter((t) => !t.revokedAt && (!t.expiresAt || t.expiresAt > Date.now()));
    const accounts = listSites().flatMap((s) => s.accounts);
    return ok(res, {
      abilities: abilities.length,
      storageRepo: config.github.managedRepo || null,
      storageError: config.github.managedRepo ? githubStatus().lastError : null,
      enabled: abilities.filter((a) => a.enabled).length,
      executable: abilities.filter((a) => a.enabled && ['mcp', 'http', 'workflow'].includes(executionMode(a))).length,
      collections: listCollections().length,
      agents: listAgents().length,
      tokens: tokens.length,
      sites: listSites().length,
      accounts: accounts.length,
      accountsActive: accounts.filter((a) => a.state === 'active').length,
      approvals: listApprovals({ status: 'pending' }).length + listSiteApprovals({ status: 'pending' }).length,
      trash: listTrash().length,
      byKind: KINDS.reduce((acc, k) => ({ ...acc, [k]: abilities.filter((a) => a.kind === k).length }), {}),
      recent: db.db[tables.LOGS].slice(0, 5),
    });
  }

  /* ---------- 能力 ---------- */

  if (p === '/documents/restore-original' && m === 'POST') {
    const body = await readJson(req, Math.ceil(MAX_DOCUMENT_BYTES * 4 / 3) + 128 * 1024);
    const ref = documentRef(body.document);
    assert(ref, 400, '缺少原件信息');
    saveOriginal(ref.name, body.data, ref);
    return ok(res, { ok: true });
  }

  if (p === '/documents' && m === 'POST') {
    const body = await readJson(req, Math.ceil(MAX_DOCUMENT_BYTES * 4 / 3) + 128 * 1024);
    const common = { kind: 'Resource', desc: body.note, collectionIds: body.collectionIds, enabled: body.enabled === true };
    let input;
    if (body.type === 'link') {
      const source = documentLink(body.url);
      assert(source, 400, '请输入完整的 HTTP 或 HTTPS 文档链接');
      input = { ...common, name: String(body.title || '').trim() || new URL(source).hostname, source, body: source };
    } else {
      assert(body.type === 'file', 400, '请选择文档或链接');
      const fileName = documentName(body.fileName);
      assert(fileName && fileName !== '.' && fileName !== '..', 400, '请选择要保存的文档');
      const document = saveOriginal(fileName, body.data);
      input = { ...common, name: String(body.title || '').trim() || fileName, source: fileName, document, body: await documentText(document) };
      if (!hasOriginal(document)) saveOriginal(fileName, body.data, document);
    }
    const a = createAbility(input);
    return stored(res, { ability: abilityListItem(a) });
  }

  mm = p.match(/^\/abilities\/([^/]+)\/document\/preview$/);
  if (mm && m === 'GET') {
    const ability = getAbility(mm[1]);
    const doc = ability?.document;
    assert(await ensureOriginal(ability), 404, '此服务器上没有该原件');
    const page = url.searchParams.get('page') ?? '1';
    assert(/^[1-9]\d{0,5}$/.test(page), 400, '页码无效');
    const preview = await previewPage(doc, Number(page));
    res.writeHead(200, {
      'Content-Type': preview.mime, 'Content-Length': preview.data.length,
      'X-Preview-Pages': String(preview.pages), 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    return res.end(preview.data);
  }

  mm = p.match(/^\/abilities\/([^/]+)\/document$/);
  if (mm && (m === 'GET' || m === 'HEAD')) {
    const ability = getAbility(mm[1]);
    const doc = ability?.document;
    assert(await ensureOriginal(ability), 404, '此服务器上没有该原件');
    const name = encodeURIComponent(doc.name.toWellFormed()).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16));
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Disposition': "attachment; filename*=UTF-8''" + name,
      'Content-Length': doc.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
    });
    if (m === 'HEAD') return res.end();
    const stream = fs.createReadStream(documentPath(doc));
    res.once('close', () => stream.destroy());
    stream.on('error', () => res.destroy()).pipe(res);
    return;
  }
  if (p === '/abilities' && m === 'GET') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const kind = url.searchParams.get('kind') || 'all';
    const filter = url.searchParams.get('filter') || 'all';
    const collection = url.searchParams.get('collection') || 'all';
    const arr = listAbilities().filter((a) =>
      (collection === 'all' || a.collectionIds.includes(collection))
      && (kind === 'all' || a.kind === kind)
      && (filter === 'all' || (filter === 'enabled' && a.enabled) || (filter === 'config' && a.ready === 'config') || (filter === 'off' && !a.enabled))
      && (!q || [a.name, a.desc, a.kind, a.keywords, a.kind === 'Resource' ? a.source : '', a.document?.name, a.collectionIds.map((c) => getCollection(c)?.name).join(' ')].join(' ').toLowerCase().includes(q)
        || (a.kind === 'Resource' && a.body.toLowerCase().includes(q))));
    return ok(res, { abilities: arr.map(abilityListItem), total: listAbilities().length });
  }
  if (p === '/abilities' && m === 'POST') {
    const body = await readJson(req, 8 * 1024 * 1024);
    const a = createAbility(body);
    return stored(res, { ability: abilityListItem(a) });
  }
  if (p === '/abilities/import' && m === 'POST') {
    const body = await readJson(req, 8 * 1024 * 1024);
    return ok(res, await parseImport(body));
  }
  if (p === '/trash' && m === 'GET') {
    return ok(res, { abilities: listTrash().map((a) => ({ ...abilityListItem(a), deletedAt: a.deletedAt })) });
  }

  mm = p.match(/^\/abilities\/([^/]+)$/);
  if (mm) {
    const id = mm[1];
    if (m === 'GET') {
      const a = getAbility(id);
      assert(a, 404, '能力不存在');
      const info = detail(a);
      const original = githubFile(a);
      if (original) Object.assign(info.document, { available: true, githubUrl: original.url });
      const last = a.kind === 'Workflow' ? listRuns({ abilityId: id, limit: 1 })[0] : null;
      return ok(res, {
        ability: {
          ...info,
          keywords: a.keywords,
          collectionIds: a.collectionIds,
          execution: executionView(a),
          ...(last ? { lastRun: { id: last.id, status: last.status, startedAt: last.startedAt } } : {}),
          sites: siteSummariesFor(a.id),
          versions: (a.versions || []).map((v) => ({ version: v.version, savedAt: v.savedAt, reason: v.reason })),
        },
      });
    }
    if (m === 'PUT' || m === 'PATCH') {
      const body = await readJson(req, 8 * 1024 * 1024);
      const a = updateAbility(id, body);
      if (body.upstream !== undefined) await closeUpstream(id); // 配置变了，断开旧连接
      return stored(res, { ability: abilityListItem(a) });
    }
    if (m === 'DELETE') {
      const a = deleteAbility(id);
      await closeUpstream(id);
      return stored(res, { ok: true, trashed: a.id });
    }
  }
  mm = p.match(/^\/abilities\/([^/]+)\/restore$/);
  if (mm && m === 'POST') return stored(res, { ability: abilityListItem(restoreAbility(mm[1])) });
  mm = p.match(/^\/abilities\/([^/]+)\/purge$/);
  if (mm && m === 'DELETE') { purgeAbility(mm[1]); return ok(res, { ok: true }); }

  mm = p.match(/^\/abilities\/([^/]+)\/enabled$/);
  if (mm && m === 'PUT') {
    const body = await readJson(req);
    return stored(res, { ability: abilityListItem(setAbilityEnabled(mm[1], body.enabled)) });
  }
  mm = p.match(/^\/abilities\/([^/]+)\/versions\/(\d+)\/restore$/);
  if (mm && m === 'POST') return stored(res, { ability: abilityListItem(restoreVersion(mm[1], Number(mm[2]))) });
  mm = p.match(/^\/abilities\/([^/]+)\/assets\/(\d+)$/);
  if (mm && m === 'GET') {
    const a = getAbility(mm[1]);
    assert(a, 404, '能力不存在');
    const asset = a.assets[Number(mm[2])];
    assert(asset, 404, '资源不存在');
    return ok(res, { name: asset.name, content: asset.content });
  }
  mm = p.match(/^\/abilities\/([^/]+)\/export$/);
  if (mm && m === 'GET') {
    const a = getAbility(mm[1]);
    assert(a, 404, '能力不存在');
    if (a.kind === 'Resource' && (a.document || documentLink(a.source))) {
      await ensureOriginal(a);
      const bundle = exportBundle({ ids: [a.id] });
      const dir = bundle.dirs[a.id];
      return ok(res, { folder: dir.split('/')[1], files: bundle.files.filter((f) => f.name.startsWith(dir + '/')).map((f) => ({ ...f, name: f.name.slice(dir.length + 1) })) });
    }
    return ok(res, exportSkill(a));
  }

  // 测试上游连接：读取工具列表并缓存
  mm = p.match(/^\/abilities\/([^/]+)\/probe$/);
  if (mm && m === 'POST') {
    const a = getAbility(mm[1]);
    assert(a, 404, '能力不存在');
    assert(a.upstream && (a.upstream.url || a.upstream.command), 400, '请先填写上游服务地址或命令');
    try {
      const r = await probeUpstream(a.id, a.upstream);
      a.upstream.lastTools = r.tools;
      a.upstream.lastCheckedAt = iso();
      a.upstream.lastError = null;
      db.save();
      logEvent({ agentName: '我（网页）', action: 'probe', name: a.name, result: `连接成功，${r.tools.length} 个工具，${r.ms}ms` });
      return ok(res, { ok: true, tools: r.tools, server: r.server, ms: r.ms });
    } catch (e) {
      a.upstream.lastError = e.message;
      a.upstream.lastCheckedAt = iso();
      db.save();
      logEvent({ agentName: '我（网页）', action: 'probe', name: a.name, result: `连接失败：${e.message.slice(0, 120)}` });
      throw e;
    }
  }

  // 用户本人在网页上运行一次（不受 Agent 授权限制，但遵守启用状态）
  mm = p.match(/^\/abilities\/([^/]+)\/run$/);
  if (mm && m === 'POST') {
    const a = getAbility(mm[1]);
    assert(a, 404, '能力不存在');
    const body = await readJson(req);
    const r = await executeAbility(a, { tool: body.tool, arguments: body.arguments || {} }, { owner: true, via: 'web' });
    return ok(res, {
      status: r.status,
      reason: r.reason,
      ms: r.ms,
      text: resultText(r.result).slice(0, 200000),
      isError: !!r.result?.isError,
      runId: r.run?.id,
    });
  }

  /* ---------- Workflow 运行记录 ---------- */
  if (p === '/runs' && m === 'GET') {
    const abilityId = url.searchParams.get('ability') || undefined;
    return ok(res, { runs: listRuns({ abilityId, limit: 100 }).map(({ steps, output, ...r }) => ({ ...r, stepCount: steps.length, failed: steps.filter((s) => s.status === 'error').length })) });
  }
  mm = p.match(/^\/runs\/([^/]+)$/);
  if (mm && m === 'GET') {
    const r = getRun(mm[1]);
    assert(r, 404, '运行记录不存在');
    return ok(res, { run: r });
  }

  /* ---------- 待确认（审批） ---------- */
  if (p === '/approvals' && m === 'GET') {
    const status = url.searchParams.get('status') || undefined;
    const tools = listApprovals({ status }).map((x) => ({ ...x, kind: 'ability', key: undefined }));
    const sites = listSiteApprovals({ status }).map((x) => ({ ...x, key: undefined }));
    const all = [...tools, ...sites].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200);
    return ok(res, { approvals: all });
  }
  mm = p.match(/^\/approvals\/([^/]+)\/(approve|reject)$/);
  if (mm && m === 'POST') {
    const [, id, action] = mm;
    if (id.startsWith('sap_')) {
      const r = action === 'approve' ? await approveSiteRequest(id) : rejectSiteRequest(id);
      return ok(res, { approval: { ...r, key: undefined } });
    }
    if (action === 'approve') {
      const r = await approveAndRun(id);
      return ok(res, { approval: { ...r.approval, key: undefined }, status: r.execution.status, text: resultText(r.execution.result).slice(0, 20000) });
    }
    return ok(res, { approval: { ...rejectApproval(id), key: undefined } });
  }

  /* ---------- 集合 ---------- */
  if (p === '/collections' && m === 'GET') {
    return ok(res, {
      collections: listCollections().map((c) => ({
        ...c,
        abilityCount: listAbilities().filter((a) => a.collectionIds.includes(c.id)).length,
        agentCount: listAgents().filter((g) => g.allRead || (g.collections || []).includes(c.id)).length,
      })),
    });
  }
  if (p === '/collections' && m === 'POST') {
    const body = await readJson(req);
    return stored(res, { collection: saveCollection(body) });
  }
  mm = p.match(/^\/collections\/([^/]+)$/);
  if (mm) {
    if (m === 'PUT') {
      const body = await readJson(req);
      return stored(res, { collection: saveCollection(body, mm[1]) });
    }
    if (m === 'DELETE') {
      deleteCollection(mm[1]);
      return stored(res, { ok: true });
    }
    if (m === 'GET') {
      const c = getCollection(mm[1]);
      assert(c, 404, '集合不存在');
      return ok(res, { collection: c });
    }
  }

  /* ---------- Agent 配置与令牌 ---------- */
  if (p === '/agents' && m === 'GET') {
    return ok(res, {
      agents: listAgents().map((g) => ({
        ...g,
        access: agentAccessSummary(g),
        tokenCount: db.db[tables.TOKENS].filter((t) => t.agentId === g.id && !t.revokedAt && (!t.expiresAt || t.expiresAt > Date.now())).length,
        lastUsedAt: db.db[tables.TOKENS].filter((t) => t.agentId === g.id && t.lastUsedAt).map((t) => t.lastUsedAt).sort().pop() || null,
      })),
    });
  }
  if (p === '/agents' && m === 'POST') {
    const body = await readJson(req);
    return ok(res, { agent: saveAgent(body) });
  }
  mm = p.match(/^\/agents\/([^/]+)$/);
  if (mm) {
    if (m === 'PUT') {
      const body = await readJson(req);
      return ok(res, { agent: saveAgent(body, mm[1]) });
    }
    if (m === 'DELETE') {
      deleteAgent(mm[1]);
      return ok(res, { ok: true });
    }
  }
  mm = p.match(/^\/agents\/([^/]+)\/tokens$/);
  if (mm) {
    const agent = getAgent(mm[1]);
    assert(agent, 404, 'Agent 配置不存在');
    if (m === 'GET') return ok(res, { tokens: db.db[tables.TOKENS].filter((t) => t.agentId === agent.id).map(TOKEN_VIEW) });
    if (m === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const { token, record } = issueAccessToken(agent, { name: body.name, expiresInDays: body.expiresInDays ?? config.accessTokenTtlDays });
      return ok(res, { token, record: TOKEN_VIEW(record) });
    }
  }
  mm = p.match(/^\/tokens\/([^/]+)$/);
  if (mm && m === 'DELETE') {
    const t = db.db[tables.TOKENS].find((x) => x.id === mm[1]);
    assert(t, 404, '令牌不存在');
    t.revokedAt = iso();
    db.save();
    return ok(res, { ok: true });
  }

  /* ---------- 网站与账号 ---------- */
  if (p === '/sites' && m === 'GET') return ok(res, { sites: listSites().map(siteView) });
  if (p === '/sites' && m === 'POST') {
    const body = await readJson(req);
    const { site, created } = createSite(body);
    const result = { site: siteView(site), created };
    return created ? stored(res, result) : ok(res, result);
  }
  mm = p.match(/^\/sites\/([^/]+)$/);
  if (mm) {
    if (m === 'PUT') {
      const body = await readJson(req);
      return stored(res, { site: siteView(saveSite(body, mm[1])) });
    }
    if (m === 'DELETE') {
      deleteSite(mm[1]);
      return stored(res, { ok: true });
    }
  }
  mm = p.match(/^\/sites\/([^/]+)\/accounts$/);
  if (mm && m === 'POST') {
    const body = await readJson(req);
    return ok(res, { account: accountView(saveAccount(mm[1], body)) });
  }
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)$/);
  if (mm) {
    if (m === 'PUT') {
      const body = await readJson(req);
      return ok(res, { account: accountView(saveAccount(mm[1], body, mm[2])) });
    }
    if (m === 'DELETE') {
      const s = getSite(mm[1]);
      assert(s, 404, '网站不存在');
      s.accounts = s.accounts.filter((a) => a.id !== mm[2]);
      db.save();
      return ok(res, { ok: true });
    }
  }
  // 断开（清除会话与凭证）
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/device-link$/);
  if (mm && m === 'POST') {
    const { site, account } = findAccount(mm[1], mm[2]);
    return ok(res, issueDeviceTicket(site, account));
  }
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/device-link\/([a-f0-9]{32})$/);
  if (mm && m === 'GET') {
    const { site, account } = findAccount(mm[1], mm[2]);
    return ok(res, deviceAttempt(site, account, mm[3]));
  }
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/disconnect$/);
  if (mm && m === 'POST') {
    const a = setAccountState(mm[1], mm[2], 'revoked');
    logEvent({ agentName: '我（网页）', action: 'website', name: getSite(mm[1]).name, result: `已断开「${a.alias}」并清除会话` });
    return ok(res, { account: accountView(a) });
  }
  // 公开访问：直接启用
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/activate$/);
  if (mm && m === 'POST') {
    const { account } = findAccount(mm[1], mm[2]);
    assert(['public', 'device'].includes(account.mode), 400, '此连接方式需要先登录');
    return ok(res, { account: accountView(setAccountState(mm[1], mm[2], 'active', null)) });
  }
  // API 方式：保存凭证
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/credentials$/);
  if (mm && m === 'PUT') {
    const body = await readJson(req);
    const a = saveAccountCredentials(mm[1], mm[2], body.headers);
    return ok(res, { account: accountView(a) });
  }
  // 检查会话 / 凭证是否仍然有效
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/verify$/);
  if (mm && m === 'POST') {
    const r = await verifyAccount(mm[1], mm[2]);
    const { account } = findAccount(mm[1], mm[2]);
    return ok(res, { ...r, account: accountView(account) });
  }
  // 用户本人试读页面（验证会话可用）
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/read$/);
  if (mm && m === 'POST') {
    const body = await readJson(req);
    const r = await siteRead(null, { site_id: mm[1], account_id: mm[2], path: body.path, max_chars: 4000 }, { owner: true });
    return ok(res, r);
  }
  // 测试某个 Agent 能否以某种操作使用此账号（只判定权限，不执行）
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/check$/);
  if (mm && m === 'POST') {
    const body = await readJson(req);
    const { site, account } = findAccount(mm[1], mm[2]);
    const g = getAgent(body.agentId);
    const { checkSiteOperation } = await import('./library.mjs');
    const op = ['read', 'work', 'write'].includes(body.op) ? body.op : 'read';
    return ok(res, checkSiteOperation(site, account, g, op));
  }

  /* ---------- 浏览器登录（远程画面） ---------- */
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/login$/);
  if (mm && m === 'POST') {
    const { site, account } = findAccount(mm[1], mm[2]);
    const bound = account.mode === 'device' && account.state === 'active' && account.devicePolicyHash;
    return json(res, 409, { error: '登录入口已更新，请刷新网站详情后点「打开官网」。', login: siteLoginLinks(site, bound ? account.id : undefined) });
  }
  mm = p.match(/^\/sites\/([^/]+)\/accounts\/([^/]+)\/server-login$/);
  if (mm && m === 'POST') {
    const { site, account } = findAccount(mm[1], mm[2]);
    assert(account.mode === 'browser', 400, '此账号的连接方式须为「服务器浏览器」');
    assert(browserAvailable(), 501, '服务器上没有可用的 Chrome/Chromium，请安装后设置 CHROME_PATH');
    const body = await readJson(req).catch(() => ({}));
    const width = Math.min(Math.max(Number(body.width) || 1200, 360), 1600);
    const height = Math.min(Math.max(Number(body.height) || 760, 400), 1200);
    const ls = await startLogin({ siteUrl: siteLoginUrl(site, body.url || site.loginPath), ownerId: user.id, width, height });
    ls.siteId = site.id;
    ls.accountId = account.id;
    logEvent({ agentName: '我（网页）', action: 'website', name: site.name, result: `连接服务器会话（${account.alias}）` });
    return ok(res, { session: { id: ls.id, width: ls.width, height: ls.height, domain: ls.domain } });
  }
  mm = p.match(/^\/browser\/([^/]+)\/frame$/);
  if (mm && m === 'GET') {
    const ls = getLoginSession(mm[1], user.id);
    assert(ls, 404, '登录窗口已关闭');
    const after = Number(url.searchParams.get('after') || 0);
    await ls.nextFrame(after, 8000);
    if (ls.status === 'closed') throw new HttpError(410, '登录窗口已关闭');
    const info = await ls.info();
    return ok(res, { seq: ls.frameSeq, frame: ls.frame, ...info });
  }
  mm = p.match(/^\/browser\/([^/]+)\/input$/);
  if (mm && m === 'POST') {
    const ls = getLoginSession(mm[1], user.id);
    assert(ls, 404, '登录窗口已关闭');
    const body = await readJson(req);
    await ls.input(body);
    return ok(res, { ok: true });
  }
  // 完成登录：保存 Cookie 并关闭窗口
  mm = p.match(/^\/browser\/([^/]+)\/finish$/);
  if (mm && m === 'POST') {
    const ls = getLoginSession(mm[1], user.id);
    assert(ls, 404, '登录窗口已关闭');
    const cookies = await ls.captureCookies();
    ls.close('finished');
    if (!cookies.length) throw new HttpError(400, '没有获取到该网站的登录信息（Cookie）。请确认已经在窗口中登录成功。');
    const a = saveAccountSession(ls.siteId, ls.accountId, cookies);
    logEvent({ agentName: '我（网页）', action: 'website', name: getSite(ls.siteId).name, result: `登录完成，保存 ${cookies.length} 项会话信息（加密）` });
    return ok(res, { account: accountView(a), cookies: cookies.length });
  }
  mm = p.match(/^\/browser\/([^/]+)$/);
  if (mm && m === 'DELETE') {
    const ls = getLoginSession(mm[1], user.id);
    if (ls) ls.close('cancelled');
    return ok(res, { ok: true });
  }

  /* ---------- 记录 ---------- */
  if (p === '/logs' && m === 'GET') {
    const action = url.searchParams.get('action') || 'all';
    const limit = Math.min(Number(url.searchParams.get('limit') || 200), 1000);
    const arr = db.db[tables.LOGS].filter((x) => action === 'all' || x.action === action).slice(0, limit);
    return ok(res, { logs: arr, total: db.db[tables.LOGS].length });
  }
  if (p === '/logs' && m === 'DELETE') {
    db.db[tables.LOGS].length = 0;
    db.save();
    return ok(res, { ok: true });
  }

  /* ---------- 批量导出 / 导入（文件夹形式，标准 SKILL.md） ---------- */
  if (p === '/bundle' && m === 'GET') {
    const ids = url.searchParams.get('ids');
    const selected = ids ? ids.split(',').filter(Boolean) : undefined;
    await restoreOriginals(selected ? selected.map(id => getAbility(id)).filter(Boolean) : listAbilities());
    const r = exportBundle({ ids: selected });
    logEvent({ agentName: '我（网页）', action: 'backup', name: '导出能力', result: `${r.count} 项能力，${r.files.length} 个文件` });
    return ok(res, r);
  }
  if (p === '/bundle' && m === 'POST') {
    const body = await readJson(req, 64 * 1024 * 1024);
    const mode = ['skip', 'copy', 'overwrite'].includes(body.mode) ? body.mode : 'skip';
    const stat = importBundle(body.files, { mode });
    logEvent({ agentName: '我（网页）', action: 'backup', name: '批量导入能力', result: `新增 ${stat.created} · 更新 ${stat.updated} · 跳过 ${stat.skipped} · 新集合 ${stat.collections}` });
    return stored(res, { stat });
  }

  /* ---------- 备份 ---------- */
  /* ---------- GitHub 同步 ---------- */
  if (p === '/github' && m === 'GET') return ok(res, { github: githubStatus() });
  if (p === '/github' && m === 'PUT') {
    const body = await readJson(req);
    const st = saveGithubConfig({ repo: body.repo, branch: body.branch, token: body.token, auto: body.auto });
    return ok(res, { github: st });
  }
  if (p === '/github' && m === 'DELETE') {
    saveGithubConfig({ repo: '', branch: '', token: '', auto: false });
    logEvent({ agentName: '我（网页）', action: 'backup', name: 'GitHub 同步', result: '已断开' });
    return ok(res, { github: githubStatus() });
  }
  if (p === '/github/test' && m === 'POST') return ok(res, await testGithub());
  // 立即同步：双向合并（旧的 /push、/pull 路径保留为同一操作）
  if (['/github/sync', '/github/push', '/github/pull'].includes(p) && m === 'POST') {
    const r = await syncGithub();
    const parts = [`推送 ${r.pushed}`, `拉取 ${r.pulled}`];
    if (r.conflicts) parts.push(`冲突 ${r.conflicts}（本机版本另存为副本）`);
    if (r.deletes) parts.push(`删除 ${r.deletes}`);
    if (r.sitesCreated || r.sitesUpdated || r.sitesDeleted) parts.push(`网站 +${r.sitesCreated}/~${r.sitesUpdated}/-${r.sitesDeleted}`);
    logEvent({ agentName: '我（网页）', action: 'backup', name: 'GitHub 同步', result: `${parts.join(' · ')}${r.commit ? ` → ${r.commit}` : ''}` });
    return ok(res, { ...r, github: githubStatus() });
  }

  if (p === '/backup' && m === 'GET') {
    await restoreOriginals(listAbilities());
    return ok(res, exportLibrary());
  }
  if (p === '/backup' && m === 'POST') {
    const body = await readJson(req, 32 * 1024 * 1024);
    const stat = importLibrary(body.data, { overwrite: !!body.overwrite });
    logEvent({ agentName: '我（网页）', action: 'backup', name: '导入备份', result: `能力 ${stat.abilities} · 集合 ${stat.collections} · Agent ${stat.agents} · 网站 ${stat.sites} · 跳过 ${stat.skipped}` });
    return stored(res, { stat });
  }

  /* ---------- 试用：以某个 Agent 的身份，走与 MCP 完全相同的逻辑（真实执行） ---------- */
  mm = p.match(/^\/trial\/(discover|load|invoke)$/);
  if (mm && m === 'POST') {
    const body = await readJson(req);
    const g = getAgent(body.agentId);
    assert(g, 404, 'Agent 配置不存在');
    if (mm[1] === 'discover') {
      const results = searchAbilities(g, body.task || '', { limit: 6 });
      logEvent({ agentName: g.name, agentId: g.id, action: 'discover', name: clampStr(body.task, 120), result: `返回 ${results.length} 项候选（网页试用）` });
      return ok(res, { results: results.map((r) => ({ ...summary(r.ability), score: r.score, mode: executionMode(r.ability) })) });
    }
    if (mm[1] === 'load') {
      const loaded = [];
      for (const id of Array.isArray(body.ids) ? body.ids : []) {
        const a = getAbility(id);
        if (!a || !authorized(g, a)) continue;
        loaded.push(detail(a));
        logEvent({ agentName: g.name, agentId: g.id, action: 'load', name: a.name, result: `读取 v${a.version}（网页试用）` });
      }
      return ok(res, { loaded });
    }
    // invoke：真实执行
    const a = getAbility(body.id);
    assert(a, 404, '能力不存在');
    const r = await executeAbility(a, { tool: body.tool, arguments: body.arguments || {} }, { agent: g, via: 'trial' });
    return ok(res, {
      status: r.status,
      reason: r.reason,
      approvalId: r.approvalId,
      ms: r.ms,
      text: resultText(r.result).slice(0, 60000),
      isError: !!r.result?.isError,
      runId: r.run?.id,
    });
  }

  throw new HttpError(404, '未知接口');
}

export { nextRunTime, runWorkflow, applyExecution };
