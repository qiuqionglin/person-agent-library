import { config } from './config.mjs';
import { ensureOriginal, githubFile } from './github.mjs';
import { hasOriginal, originalBase64, originalMime, originalUri } from './documents.mjs';
import { json, readBody } from './server.mjs';
import { db, tables, logEvent } from './store.mjs';
import { verifyAccessToken, tokenFromRequest } from './auth.mjs';
import {
  listCollections, getCollection, getAbility, searchAbilities, summary, detail,
  authorized, siteSummariesFor, agentAccessSummary, KINDS,
} from './library.mjs';
import { executeAbility, getApproval } from './executor.mjs';
import { getRun } from './workflow.mjs';
import { sitesForAgent, siteRead, siteFetch, getSiteApproval } from './sites.mjs';

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'relay', version: '2.0.0' };

function originalResource(a) {
  return { uri: originalUri(a), mimeType: originalMime(a.document), blob: originalBase64(a.document) };
}

const TOOLS = [
  {
    name: 'discover',
    title: '发现能力',
    description:
      '搜索当前 Agent 被授权访问的个人能力（Skill / Prompt / MCP 工具 / Workflow / 资料）。只返回已启用的能力摘要；返回的 id 可传给 load、read_resource 或 invoke。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '任务或关键词，中英文均可；留空则列出全部可发现能力' },
        collection: { type: 'string', description: '可选：限定集合 id 或集合名称' },
        kind: { type: 'string', enum: KINDS, description: '可选：限定能力类型' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: '返回条数，默认 8' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'load',
    title: '加载能力',
    description: '按 id 加载一项或多项能力的完整说明（Skill 正文、Prompt 模板、Workflow 步骤等）。有附属资源时，用 read_resource 读取。',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 20 },
      },
      required: ['ids'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_resource',
    title: '读取资源',
    description: '读取能力的附属文件（模板、检查清单等）。不传 path 时列出该能力的全部资源。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '能力 id' },
        path: { type: 'string', description: '资源名，例如 templates/research-note.md' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'invoke',
    title: '调用工具或工作流',
    description:
      '真实执行一个已授权的能力：MCP 工具会转发到上游服务，HTTP 工具会请求对应接口，Workflow 会按步骤运行，Prompt 会返回填好变量的提示词。'
      + '调用前会检查：能力已启用、属于授权集合、此 Agent 被允许调用、执行配置完整。参数格式见 load 返回的 invocation 字段。'
      + '若返回 needs_approval，说明此能力需要用户确认，请提醒用户在 Relay 中批准，然后用 check_approval 查看结果。',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '能力 id' },
        tool: { type: 'string', description: '上游 MCP 工具名（能力未固定工具时需要）' },
        arguments: { type: 'object', description: '工具 / Workflow 入参', additionalProperties: true },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_approval',
    title: '查看审批结果',
    description: '查看 invoke / site_fetch 返回的待确认请求的状态；用户批准后会自动执行，这里返回执行结果。',
    inputSchema: {
      type: 'object',
      properties: { approval_id: { type: 'string' } },
      required: ['approval_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_status',
    title: '查看 Workflow 运行',
    description: '按运行编号查看 Workflow 每一步的输入、输出与错误。',
    inputSchema: {
      type: 'object',
      properties: { run_id: { type: 'string' } },
      required: ['run_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_sites',
    title: '列出可用网站账号',
    description: '列出用户授权给当前 Agent 的网站账号（已登录的个人账号、API 凭证或公开访问）及其状态与权限范围。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'site_read',
    title: '读取网站页面',
    description:
      '以用户授权的网站账号身份打开页面并返回正文与站内链接（登录状态由 Relay 在服务器上保持，不会把 Cookie 交给你）。只能访问该网站域名下的地址。',
    inputSchema: {
      type: 'object',
      properties: {
        site_id: { type: 'string', description: 'list_sites 返回的 site_id（也可用网站名称）' },
        account_id: { type: 'string', description: '可选：指定账号' },
        path: { type: 'string', description: '站内路径或完整地址，例如 /explore 或 https://www.example.com/a/b' },
        max_chars: { type: 'integer', minimum: 500, maximum: 100000 },
      },
      required: ['site_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'site_fetch',
    title: '调用网站接口',
    description:
      '以已授权的网站账号请求站内 HTTP 接口。GET 和 HEAD 用于读取。POST、PUT、PATCH、DELETE 属于对外提交。「可提交」需要用户逐次批准，「完全访问」会直接执行。',
    inputSchema: {
      type: 'object',
      properties: {
        site_id: { type: 'string' },
        account_id: { type: 'string' },
        path: { type: 'string', description: '站内路径或完整地址' },
        method: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        body: { description: '请求体（对象会按 JSON 发送）' },
        headers: { type: 'object', additionalProperties: { type: 'string' }, description: '附加请求头（不能覆盖 Cookie / Authorization）' },
      },
      required: ['site_id', 'path'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_collections',
    title: '列出集合',
    description: '列出能力集合及当前 Agent 在每个集合中可发现的能力数量。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
];

function textResult(obj, isError = false) {
  return {
    content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }],
    isError,
  };
}

function unauthorized(res) {
  res.writeHead(401, {
    'Content-Type': 'application/json',
    'WWW-Authenticate': `Bearer resource_metadata="${config.oauth.issuer}/.well-known/oauth-protected-resource"`,
  });
  res.end(JSON.stringify({ error: 'unauthorized', message: '需要 Relay 访问令牌（Authorization: Bearer …）' }));
}

async function callTool(ctx, name, args) {
  const { agent, token } = ctx;

  if (name === 'discover') {
    const q = String(args.query || '');
    let collectionId = null;
    if (args.collection) {
      collectionId = getCollection(args.collection)?.id
        || listCollections().find((c) => c.name === args.collection)?.id
        || null;
    }
    const limit = Math.min(Math.max(Number(args.limit) || 8, 1), 50);
    const results = searchAbilities(agent, q, { collectionId, kind: args.kind, limit });
    logEvent({
      agentName: agent.name, agentId: agent.id, tokenId: token.id, action: 'discover',
      name: q || '(全部)', result: `返回 ${results.length} 项候选`,
    });
    return textResult({
      query: q,
      total: results.length,
      results: results.map((r) => ({ ...summary(r.ability), score: r.score })),
      hint: results.length ? '用 load 读取说明与调用参数（invocation 字段），read_resource 读取附属文件，invoke 真实执行工具或工作流；需要登录网站时用 list_sites / site_read。' : '没有命中的能力。可换关键词，或由用户在 Relay 中启用能力 / 放宽此 Agent 的集合权限。',
    });
  }

  if (name === 'load') {
    const loaded = [];
    for (const id of args.ids || []) {
      const a = getAbility(id);
      if (!a || !authorized(agent, a)) {
        loaded.push({ id, error: config.mcpHideUnauthorized ? 'not_found_or_unauthorized' : (a ? 'forbidden' : 'not_found') });
        continue;
      }
      const d = detail(a);
      loaded.push({ ...d, sites: siteSummariesFor(a.id) });
      logEvent({
        agentName: agent.name, agentId: agent.id, tokenId: token.id, action: 'load',
        name: a.name, result: `读取 v${a.version}${a.assets.length ? `，含 ${a.assets.length} 个资源` : ''}`,
      });
    }
    return textResult({ loaded });
  }

  if (name === 'read_resource') {
    const a = getAbility(args.id);
    if (!a || !authorized(agent, a)) {
      return textResult({ error: config.mcpHideUnauthorized ? 'not_found_or_unauthorized' : (a ? 'forbidden' : 'not_found') }, true);
    }
    const resources = a.assets.map((x) => ({ path: x.name, size: x.content.length }));
    if (hasOriginal(a.document) || githubFile(a)) {
      const path = 'original/' + a.document.name;
      if (args.path === path) {
        await ensureOriginal(a);
        return { content: [{ type: 'resource', resource: originalResource(a) }] };
      }
      resources.push({ path, size: a.document.size });
    }
    if (!args.path) return textResult({ id: a.id, name: a.name, resources });
    const asset = a.assets.find((x) => x.name === args.path)
      || a.assets.find((x) => x.name.replace(/^\.\//, '') === String(args.path).replace(/^\.\//, ''));
    if (!asset) return textResult({ error: 'resource_not_found', available: resources.map((x) => x.path) }, true);
    logEvent({ agentName: agent.name, agentId: agent.id, tokenId: token.id, action: 'read_resource', name: `${a.name} / ${asset.name}`, result: `${asset.content.length} 字符` });
    return textResult({ id: a.id, path: asset.name, content: asset.content });
  }

  if (name === 'invoke') {
    const a = getAbility(args.id);
    if (!a) return textResult({ status: 'blocked', reason: '能力不存在' }, true);
    if (!authorized(agent, a) && config.mcpHideUnauthorized) {
      logEvent({ agentName: agent.name, agentId: agent.id, tokenId: token.id, action: 'invoke', name: a.name, result: '已阻止：未授权' });
      return textResult({ status: 'blocked', reason: '能力不存在或不可用。' }, true);
    }
    const r = await executeAbility(a, { tool: args.tool, arguments: args.arguments || {} }, { agent, via: 'mcp', tokenId: token.id });
    if (r.status === 'needs_approval') {
      return textResult({ status: 'needs_approval', approval_id: r.approvalId, message: r.reason });
    }
    if (r.status === 'blocked') return textResult({ status: 'blocked', reason: r.reason }, true);
    // 直接返回上游的 content（保留图片、结构化数据等）
    const out = { content: Array.isArray(r.result?.content) ? r.result.content : [{ type: 'text', text: String(r.reason || '') }], isError: r.status !== 'ok' };
    if (r.result?.structuredContent) out.structuredContent = r.result.structuredContent;
    if (r.run) out.content.push({ type: 'text', text: `（Workflow 运行编号：${r.run.id}，可用 run_status 查看每一步）` });
    return out;
  }

  if (name === 'check_approval') {
    const id = String(args.approval_id || '');
    const ap = id.startsWith('sap_') ? getSiteApproval(id) : getApproval(id);
    if (!ap || (ap.agentId && ap.agentId !== agent.id)) return textResult({ error: '审批请求不存在' }, true);
    if (ap.status === 'pending' && ap.expiresAt < Date.now()) ap.status = 'expired';
    const label = { pending: '等待用户确认', approved: '已批准并执行', rejected: '用户已拒绝', expired: '已过期' }[ap.status] || ap.status;
    return textResult({ approval_id: ap.id, status: ap.status, label, result: ap.result || undefined });
  }

  if (name === 'run_status') {
    const r = getRun(String(args.run_id || ''));
    if (!r || (r.agentId && r.agentId !== agent.id)) return textResult({ error: '运行记录不存在' }, true);
    return textResult({
      run_id: r.id, workflow: r.abilityName, status: r.status, error: r.error, started_at: r.startedAt, ms: r.ms,
      steps: r.steps.map((st) => ({ id: st.id, title: st.title, status: st.status, ms: st.ms, error: st.error, output: st.output?.slice(0, 4000) })),
      output: r.output,
    });
  }

  if (name === 'list_sites') {
    const sites = sitesForAgent(agent);
    return textResult({ sites, hint: sites.length ? 'mode=device 的账号由本机 relay_local_browser 操作；其他账号用 site_read 读取页面，用 site_fetch 调用站内接口。' : '用户还没有把任何网站账号授权给此 Agent。' });
  }

  if (name === 'site_read') {
    try {
      return textResult(await siteRead(agent, args));
    } catch (e) {
      return textResult({ error: e.message }, true);
    }
  }

  if (name === 'site_fetch') {
    try {
      const r = await siteFetch(agent, args);
      return textResult(r, r.status !== 'needs_approval' && r.ok === false);
    } catch (e) {
      return textResult({ error: e.message }, true);
    }
  }

  if (name === 'list_collections') {
    const access = agentAccessSummary(agent);
    return textResult({
      collections: listCollections().map((c) => ({
        id: c.id,
        name: c.name,
        description: c.desc,
        discoverable: db.db[tables.ABILITIES].filter((a) => authorized(agent, a) && a.collectionIds.includes(c.id)).length,
      })),
      executable: access.executable,
    });
  }

  return textResult({ error: `未知工具：${name}` }, true);
}

function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } };
}

export async function handleMcp(req, res, url) {
  // 客户端探测 / 打开链接
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
      'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
    });
    return res.end();
  }
  if (req.method === 'GET') {
    res.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'method_not_allowed', message: '此 MCP 端点只提供 Streamable HTTP POST；不提供独立 SSE 流。' }));
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { Allow: 'POST' });
    return res.end();
  }

  const ctx = verifyAccessToken(tokenFromRequest(req));
  if (!ctx) return unauthorized(res);

  let body;
  try {
    body = JSON.parse((await readBody(req, 4 * 1024 * 1024)) || '{}');
  } catch {
    return json(res, 400, rpcError(null, -32700, 'Parse error'));
  }

  const handleOne = async (msg) => {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return rpcError(msg?.id, -32600, 'Invalid Request');
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;
    if (isNotification) return null;

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions:
              `这是「${ctx.agent.name}」接入的 Relay 个人能力库。当用户任务可能需要个人方法、模板、Skill 或外部工具时，`
              + '先调用 discover 查询，再通过 load / read_resource 加载内容，用 invoke 真实执行工具或工作流。'
              + '需要用户已登录的网站（如小红书、GitHub 私有仓库）时，用 list_sites 查看可用账号，再用 site_read 读取页面。'
              + '遇到 needs_approval 时请告诉用户去 Relay 的「待确认」批准，再用 check_approval 获取结果。'
              + '只使用被授权的能力，不要臆造 Relay 中不存在的方法。',
          },
        };
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      }
      if (method === 'tools/call') {
        const name = params?.name;
        const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) return rpcError(id, -32602, `Unknown tool: ${name}`);
        // 轻量入参校验
        for (const [k, spec] of Object.entries(tool.inputSchema.properties || {})) {
          if (spec.type === 'string' && args[k] !== undefined && typeof args[k] !== 'string') {
            return rpcError(id, -32602, `参数 ${k} 需要字符串`);
          }
        }
        for (const k of tool.inputSchema.required || []) {
          if (args[k] === undefined) return rpcError(id, -32602, `缺少必填参数 ${k}`);
        }
        const result = await callTool(ctx, name, args);
        return { jsonrpc: '2.0', id, result };
      }
      if (method === 'resources/list') {
        return {
          jsonrpc: '2.0', id,
          result: {
            resources: db.db[tables.ABILITIES]
              .filter((a) => authorized(ctx.agent, a))
              .flatMap((a) => {
                const files = a.assets.map((x) => ({
                  uri: `relay://ability/${a.id}/resource/${encodeURIComponent(x.name)}`,
                  name: `${a.name} / ${x.name}`,
                  mimeType: x.name.endsWith('.md') ? 'text/markdown' : 'text/plain',
                  description: a.desc,
                }));
                if (hasOriginal(a.document) || githubFile(a)) files.unshift({ uri: originalUri(a), name: a.document.name, mimeType: originalMime(a.document), description: a.desc });
                return files;
              }),
          },
        };
      }
      if (method === 'resources/read') {
        const u = String(params?.uri || '');
        const doc = u.match(/^relay:\/\/ability\/([^/]+)\/document$/);
        if (doc) {
          const a = getAbility(decodeURIComponent(doc[1]));
          if (!a || !authorized(ctx.agent, a) || !await ensureOriginal(a)) return rpcError(id, -32602, '资源不存在或未授权');
          return { jsonrpc: '2.0', id, result: { contents: [originalResource(a)] } };
        }
        const mm = u.match(/^relay:\/\/ability\/([^/]+)\/resource\/(.+)$/);
        if (!mm) return rpcError(id, -32602, '无效的资源 URI');
        const a = getAbility(decodeURIComponent(mm[1]));
        if (!a || !authorized(ctx.agent, a)) return rpcError(id, -32602, '资源不存在或未授权');
        const asset = a.assets.find((x) => x.name === decodeURIComponent(mm[2]));
        if (!asset) return rpcError(id, -32602, '资源不存在');
        logEvent({ agentName: ctx.agent.name, agentId: ctx.agent.id, tokenId: ctx.token.id, action: 'read_resource', name: `${a.name} / ${asset.name}`, result: `${asset.content.length} 字符` });
        return {
          jsonrpc: '2.0', id,
          result: { contents: [{ uri: u, mimeType: 'text/markdown', text: asset.content }] },
        };
      }
      if (method === 'prompts/list') {
        const prompts = db.db[tables.ABILITIES].filter((a) => a.kind === 'Prompt' && authorized(ctx.agent, a));
        return {
          jsonrpc: '2.0', id,
          result: {
            prompts: prompts.map((p) => ({
              name: p.name,
              title: p.name,
              description: p.desc,
              arguments: [...p.body.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => ({ name: m[1], required: false })),
            })),
          },
        };
      }
      if (method === 'prompts/get') {
        const name = params?.name;
        const p = db.db[tables.ABILITIES].find((a) => a.kind === 'Prompt' && a.name === name && authorized(ctx.agent, a));
        if (!p) return rpcError(id, -32602, 'Prompt 不存在或未授权');
        const argsMap = params?.arguments || {};
        const filled = p.body.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_, k) => (argsMap[k] ?? `{{${k}}}`));
        logEvent({ agentName: ctx.agent.name, agentId: ctx.agent.id, tokenId: ctx.token.id, action: 'load', name: p.name, result: 'prompts/get' });
        return {
          jsonrpc: '2.0', id,
          result: { description: p.desc, messages: [{ role: 'user', content: { type: 'text', text: filled } }] },
        };
      }
      return rpcError(id, -32601, `Method not found: ${method}`);
    } catch (e) {
      console.error('[relay:mcp]', e);
      return rpcError(id, -32603, 'Internal error');
    }
  };

  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(handleOne))).filter(Boolean);
    if (!out.length) { res.writeHead(202); return res.end(); }
    return json(res, 200, out, { 'Mcp-Session-Id': sessionId(ctx) });
  }

  const reply = await handleOne(body);
  if (!reply) {
    res.writeHead(202, { 'Mcp-Session-Id': sessionId(ctx) });
    return res.end();
  }
  return json(res, 200, reply, { 'Mcp-Session-Id': sessionId(ctx) });
}

const sessionId = (ctx) => `relay-${ctx.agent.id}-${ctx.token.id.slice(-8)}`;
