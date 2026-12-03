import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.mjs';
import { HttpError, clientIp } from './util.mjs';
import { db, ensureSeed, migrate } from './store.mjs';
import { applyExecution, sweepTrash } from './library.mjs';
import { startScheduler, stopScheduler } from './workflow.mjs';
import { closeAllUpstreams } from './upstream.mjs';
import { startGithubAutoSync, stopGithubAutoSync } from './github.mjs';
import { closeAllBrowsers } from './browser.mjs';
import { handleApi } from './api.mjs';
import { attachWorkerChannel } from './worker-channel.mjs';
import { handleMcp } from './mcp.mjs';
import './executor.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.join(root, 'public');
const assetsDir = path.join(root, 'assets');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

export function json(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(data),
    ...headers,
  });
  res.end(data);
}

export function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let overLimit = false;
    const chunks = [];
    req.on('data', (c) => {
      if (overLimit) return;
      size += c.length;
      if (size > limit) {
        overLimit = true;
        chunks.length = 0;
        reject(new HttpError(413, '请求体过大'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!overLimit) resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

export async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === 'object') return v;
    throw new Error();
  } catch {
    throw new HttpError(400, '请求体不是合法的 JSON');
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

/**
 * 静态文件：不使用强缓存。每次都向服务器校验（no-cache + ETag），
 * 文件没变时返回 304，变了立刻拿到新版本，避免浏览器拿旧 app.js 配新 index.html 导致白屏。
 */
function sendFile(req, res, file, extraHeaders = {}) {
  const stat = fs.statSync(file);
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
    ETag: etag,
    ...extraHeaders,
  };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  res.end(fs.readFileSync(file));
}

/** 前端资源版本号：取 public/ 与 assets/ 下文件的最新修改时间，前端一改动 URL 就变 */
function assetVersion() {
  let latest = 0;
  for (const dir of [publicDir, assetsDir]) {
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, name));
      if (st.isFile() && st.mtimeMs > latest) latest = st.mtimeMs;
    }
  }
  return Math.floor(latest).toString(36);
}

/** 首页：注入资源版本号后返回，永不缓存 */
function sendIndex(req, res) {
  const file = path.join(publicDir, 'index.html');
  if (!fs.existsSync(file)) return false;
  const html = fs.readFileSync(file, 'utf8').replaceAll('__V__', assetVersion());
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(html),
    ...SECURITY_HEADERS,
  });
  res.end(req.method === 'HEAD' ? undefined : html);
  return true;
}

function serveStatic(req, res, pathname) {
  const norm = path.posix.normalize(pathname);
  if (!norm.startsWith('/') || norm.includes('..')) return false;
  let rel = decodeURIComponent(norm);
  if (rel === '/' || rel === '/index.html') return sendIndex(req, res);
  if (rel.includes('..') || rel.includes('\0')) return false;
  const file = path.join(publicDir, rel);
  if (!file.startsWith(publicDir)) return false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return false;
  sendFile(req, res, file, SECURITY_HEADERS);
  return true;
}

function serveAsset(req, res, pathname) {
  const norm = path.posix.normalize(pathname);
  if (!norm.startsWith('/assets/')) return false;
  const rel = decodeURIComponent(norm.replace(/^\/assets\//, ''));
  if (!rel || rel.includes('..')) return false;
  const file = path.join(assetsDir, rel);
  if (!file.startsWith(assetsDir) || !fs.existsSync(file)) return false;
  sendFile(req, res, file);
  return true;
}

export function createServer() {
  ensureSeed(applyExecution);
  migrate(applyExecution);
  sweepTrash();
  startScheduler();
  startGithubAutoSync();
  const sweeper = setInterval(() => sweepTrash(), 6 * 3600e3);
  sweeper.unref?.();
  const server = http.createServer(async (req, res) => {
    if (config.accessLog) {
      const t0 = Date.now();
      res.on('finish', () => {
        // 只记录路径，不记录查询参数（避免把 ?token= 写进日志）
        const p = (req.url || '').split('?')[0];
        console.log(`${new Date().toISOString()} ${clientIp(req)} ${req.method} ${p} ${res.statusCode} ${Date.now() - t0}ms`);
      });
    }
    const url = new URL(req.url, config.appOrigin);
    const pathname = url.pathname;
    const rawPath = req.url.split('?')[0];
    if (/(^|\/)\.\.(\/|$)/.test(rawPath) || rawPath.includes('\0')) {
      return json(res, 400, { error: 'bad_path' });
    }
    try {
      if (pathname.startsWith('/assets/')) {
        if (serveAsset(req, res, pathname)) return;
        return json(res, 404, { error: 'not_found' });
      }
      if (pathname === '/mcp' || pathname.startsWith('/mcp')) {
        return await handleMcp(req, res, url);
      }
      if (pathname.startsWith('/api/')) {
        return await handleApi(req, res, url);
      }
      if (pathname.startsWith('/oauth/')) {
        // OAuth 授权服务器端点同时挂在 /api/oauth/*，这里兼容客户端直接用根路径
        return await handleApi(req, res, new URL('/api' + pathname, config.appOrigin));
      }
      if (pathname === '/.well-known/oauth-protected-resource') {
        return json(res, 200, {
          resource: `${config.oauth.issuer}/mcp`,
          authorization_servers: [config.oauth.issuer],
          bearer_methods_supported: ['header'],
        });
      }
      if (pathname === '/.well-known/oauth-authorization-server') {
        return json(res, 200, {
          issuer: config.oauth.issuer,
          authorization_endpoint: `${config.oauth.issuer}/oauth/authorize`,
          token_endpoint: `${config.oauth.issuer}/oauth/token`,
          registration_endpoint: config.oauth.allowDynamicClientRegistration ? `${config.oauth.issuer}/oauth/register` : undefined,
          grant_types_supported: ['authorization_code', 'refresh_token'],
          scopes_supported: ['relay'],
          response_types_supported: ['code'],
          code_challenge_methods_supported: ['S256', 'plain'],
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        });
      }
      if (pathname === '/ws/v1/worker') {
        return json(res,426,{error:'需要设备 WebSocket 连接'},{Upgrade:'websocket'});
      }
      if (pathname === '/healthz') {
        return json(res, 200, { ok: true, release: config.release, demo: config.demoMode, uptime: Math.round(process.uptime()), time: new Date().toISOString() });
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (serveStatic(req, res, pathname)) return;
        // SPA 回退
        if (sendIndex(req, res)) return;
      }
      json(res, 404, { error: 'not_found' });
    } catch (e) {
      if (res.headersSent) return;
      if (e instanceof HttpError) return json(res, e.status, { error: e.message, detail: e.detail });
      console.error('[relay] 未处理异常', e);
      json(res, 500, { error: '服务内部错误' });
    }
  });

  server.on('clientError', (e, socket) => {
    socket.destroy();
  });

  const closeWorkerChannel = attachWorkerChannel(server);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    closeWorkerChannel();
    stopScheduler();
    stopGithubAutoSync();
    closeAllBrowsers();
    try { db.flushSync(); } catch (e) { console.error('[relay] 保存数据失败', e); }
    await Promise.race([closeAllUpstreams(), new Promise((r) => setTimeout(r, 1000))]);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}
