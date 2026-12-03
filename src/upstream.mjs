// 上游执行层：把 Relay 里的「MCP 工具」能力真正连到上游服务并转发调用。
//
// 一个 MCP 能力可以绑定一个上游（ability.upstream）：
//   { transport: 'http' | 'sse' | 'stdio', url, command, args, cwd,
//     headersSealed, envSealed,            // 机密：请求头 / 环境变量（加密存储）
//     tool,                                // 可选：只暴露上游的某一个工具；为空则暴露上游全部工具
//     lastTools: [{name, description, inputSchema}], lastCheckedAt, lastError }
//
// HTTP 工具（不是 MCP 协议的普通 REST 接口）绑定 ability.http：
//   { method, url (支持 {{参数}} 模板), headersSealed, bodyTemplate, inputSchema }
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { config } from './config.mjs';
import { unseal, redact, secretValues } from './secrets.mjs';
import { checkTarget, safeFetch } from './net.mjs';
import { HttpError } from './util.mjs';

const pool = new Map(); // abilityId -> { client, transport, key, lastUsed, stderr }

function upstreamKey(up) {
  return JSON.stringify([up.transport, up.url, up.command, up.args, up.cwd, up.headersSealed, up.envSealed]);
}

function secretsOf(up) {
  return [...secretValues(unseal(up.headersSealed)), ...secretValues(unseal(up.envSealed))];
}

function cleanError(e, up) {
  const msg = e?.message || String(e);
  return redact(msg, secretsOf(up)).slice(0, 600);
}

async function makeTransport(up) {
  const headers = unseal(up.headersSealed) || {};
  if (up.transport === 'stdio') {
    if (!config.upstream.allowStdio) throw new HttpError(403, '本实例已禁用本地命令方式的上游（ALLOW_STDIO_MCP=0）');
    if (!up.command) throw new HttpError(400, '缺少要启动的命令');
    const env = { ...getDefaultEnvironment(), ...(unseal(up.envSealed) || {}) };
    const t = new StdioClientTransport({
      command: up.command,
      args: Array.isArray(up.args) ? up.args : [],
      cwd: up.cwd || undefined,
      env,
      stderr: 'pipe',
    });
    return t;
  }
  if (!up.url) throw new HttpError(400, '缺少上游 MCP 地址');
  const u = await checkTarget(up.url);
  const requestInit = { headers };
  if (up.transport === 'sse') return new SSEClientTransport(u, { requestInit, eventSourceInit: { fetch: (url, init) => fetch(url, { ...init, headers: { ...(init?.headers || {}), ...headers } }) } });
  return new StreamableHTTPClientTransport(u, { requestInit });
}

async function connect(abilityId, up) {
  const key = upstreamKey(up);
  const cached = pool.get(abilityId);
  if (cached && cached.key === key) {
    cached.lastUsed = Date.now();
    return cached;
  }
  if (cached) await closeOne(abilityId);

  const transport = await makeTransport(up);
  let stderr = '';
  const client = new Client({ name: 'relay', version: '1.0.0' }, { capabilities: {} });
  const timeout = withTimeout(config.upstream.timeoutMs, '连接上游超时');
  try {
    const p = client.connect(transport);
    if (transport.stderr) transport.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-4000); });
    await Promise.race([p, timeout.promise]);
  } catch (e) {
    try { await client.close(); } catch { /* ignore */ }
    const extra = stderr ? `\n上游输出：${stderr.trim().split('\n').slice(-5).join('\n')}` : '';
    throw new HttpError(502, `无法连接上游：${cleanError(e, up)}${redact(extra, secretsOf(up))}`);
  } finally {
    timeout.clear();
  }
  const entry = { client, transport, key, lastUsed: Date.now(), getStderr: () => stderr };
  pool.set(abilityId, entry);
  return entry;
}

function withTimeout(ms, message) {
  let timer;
  const promise = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return { promise, clear: () => clearTimeout(timer) };
}

async function closeOne(abilityId) {
  const e = pool.get(abilityId);
  pool.delete(abilityId);
  if (e) { try { await e.client.close(); } catch { /* ignore */ } }
}

export async function closeUpstream(abilityId) {
  await closeOne(abilityId);
}

export async function closeAllUpstreams() {
  await Promise.all([...pool.keys()].map(closeOne));
}

// 空闲连接定时回收
const reaper = setInterval(() => {
  const now = Date.now();
  for (const [id, e] of pool) if (now - e.lastUsed > config.upstream.idleCloseMs) closeOne(id);
}, 30000);
reaper.unref?.();

/** 连接上游并列出工具；用于界面上的「测试连接」 */
export async function probeUpstream(abilityId, up) {
  const t0 = Date.now();
  await closeOne(abilityId); // 测试时总是重新连接，保证读到最新配置
  const { client } = await connect(abilityId, up);
  const timeout = withTimeout(config.upstream.timeoutMs, '读取工具列表超时');
  try {
    const r = await Promise.race([client.listTools(), timeout.promise]);
    const tools = (r.tools || []).map((t) => ({
      name: t.name,
      description: (t.description || '').slice(0, 500),
      inputSchema: t.inputSchema || { type: 'object' },
    }));
    return { ok: true, tools, server: client.getServerVersion?.() || null, ms: Date.now() - t0 };
  } catch (e) {
    throw new HttpError(502, `读取上游工具失败：${cleanError(e, up)}`);
  } finally {
    timeout.clear();
  }
}

/**
 * 调用上游 MCP 工具。
 * toolName：上游工具名；若能力绑定了固定工具，则以绑定的为准。
 * 返回 MCP CallToolResult（content / structuredContent / isError）
 */
export async function callUpstreamTool(abilityId, up, toolName, args = {}) {
  const name = up.tool || toolName;
  if (!name) {
    const names = (up.lastTools || []).map((t) => t.name);
    throw new HttpError(400, `请指定要调用的上游工具（tool 参数）。可用：${names.join(', ') || '先在 Relay 中测试连接以获取工具列表'}`);
  }
  if (up.tool && toolName && toolName !== up.tool) {
    throw new HttpError(403, `此能力只允许调用上游工具「${up.tool}」`);
  }
  let entry;
  try {
    entry = await connect(abilityId, up);
  } catch (e) {
    throw e instanceof HttpError ? e : new HttpError(502, cleanError(e, up));
  }
  const timeout = withTimeout(config.upstream.timeoutMs, `调用上游工具超时（${Math.round(config.upstream.timeoutMs / 1000)} 秒）`);
  try {
    const result = await Promise.race([
      entry.client.callTool({ name, arguments: args || {} }),
      timeout.promise,
    ]);
    entry.lastUsed = Date.now();
    return result;
  } catch (e) {
    // 连接可能已失效：丢弃缓存，下次重连
    await closeOne(abilityId);
    throw new HttpError(502, `上游工具调用失败：${cleanError(e, up)}`);
  } finally {
    timeout.clear();
  }
}

/* ---------------- HTTP 工具 ---------------- */

/** 把 {{name}} 替换为参数值；inUrl 时做 URL 编码 */
export function fillTemplate(tpl, args, { inUrl = false, inJson = false } = {}) {
  return String(tpl ?? '').replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k) => {
    const v = k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), args);
    if (v === undefined || v === null) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (inUrl) return encodeURIComponent(s);
    if (inJson) return JSON.stringify(s).slice(1, -1);
    return s;
  });
}

export function templateVars(...tpls) {
  const out = new Set();
  for (const t of tpls) for (const m of String(t || '').matchAll(/\{\{\s*([\w-]+)(?:\.[\w.-]+)?\s*\}\}/g)) out.add(m[1]);
  return [...out];
}

/** 执行 HTTP 工具；返回 { status, ok, contentType, data, text, truncated, url } */
export async function callHttpTool(http, args = {}) {
  if (!http?.url) throw new HttpError(400, 'HTTP 工具未配置地址');
  const method = (http.method || 'GET').toUpperCase();
  const url = fillTemplate(http.url, args, { inUrl: true });
  const headers = { ...(unseal(http.headersSealed) || {}) };
  let body;
  if (!['GET', 'HEAD'].includes(method)) {
    if (http.bodyTemplate) {
      body = fillTemplate(http.bodyTemplate, args, { inJson: /^\s*[{[]/.test(http.bodyTemplate) });
    } else {
      body = JSON.stringify(args || {});
    }
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
  }
  const secrets = secretValues(unseal(http.headersSealed));
  let r;
  try {
    r = await safeFetch(url, { method, headers, body });
  } catch (e) {
    throw new HttpError(e.status || 502, redact(e.message, secrets));
  }
  let data = null;
  if (/json/i.test(r.contentType)) {
    try { data = JSON.parse(r.text); } catch { /* 保留 text */ }
  }
  return {
    status: r.status,
    ok: r.ok,
    url: redact(r.url, secrets),
    contentType: r.contentType,
    data,
    text: data ? undefined : redact(r.text, secrets).slice(0, 200000),
    truncated: r.truncated,
  };
}

/** 把执行结果统一转成 MCP CallToolResult */
export function toToolResult(payload, isError = false) {
  if (payload && Array.isArray(payload.content)) return payload;
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return { content: [{ type: 'text', text }], isError };
}

/** CallToolResult → 纯文本（用于记录、Workflow 步骤间传递） */
export function resultText(r) {
  if (!r) return '';
  if (typeof r === 'string') return r;
  if (r.structuredContent) return JSON.stringify(r.structuredContent);
  if (Array.isArray(r.content)) {
    return r.content.map((c) => (c.type === 'text' ? c.text : c.type === 'resource' ? (c.resource?.text || '') : `[${c.type}]`)).join('\n');
  }
  return JSON.stringify(r);
}
