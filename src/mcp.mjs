import { config } from './config.mjs';
import { catalog, catalogPrefix, findCatalogResource, RESOURCE_TYPES } from './resources.mjs';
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
import {
  listDeviceTools, submitDeviceJob, getDeviceJob, observeDeviceJob, interruptDeviceJob, submitArtifactTransfer,
} from './worker-jobs.mjs';
import { HttpError, tokenize } from './util.mjs';

const PROTOCOL_VERSION = '2025-06-18';
const SERVER_INFO = { name: 'relay', version: config.release };

function originalResource(a) {
  return { uri: originalUri(a), mimeType: originalMime(a.document), blob: originalBase64(a.document) };
}

const TOOLS = [
  {
    name: 'discover',
    title: '发现能力',
    description:
      '搜索当前 Agent 被授权访问的个人能力（Skill / Prompt / MCP 工具 / Workflow / 资料）。已启用能力的 id 可传给 load、read_resource 或 invoke。查询已绑定设备的文档工具可以使用 include_device_tools 或 device_tools。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '任务或关键词，中英文均可；留空则列出全部可发现能力' },
        collection: { type: 'string', description: '可选：限定集合 id 或集合名称' },
        kind: { type: 'string', enum: KINDS, description: '可选：限定能力类型' },
        limit: { type: 'integer', minimum: 1, maximum: 50, description: '返回条数，默认 8' },
        unified: { type:'boolean', description:'同时返回当前身份获准发现的统一资源' },
        resource_types: { type:'array', minItems:1, maxItems:RESOURCE_TYPES.length, items:{type:'string',enum:RESOURCE_TYPES} },
        offset: { type:'integer', minimum:0, description:'统一资源分页偏移' },
        include_device_tools: { type: 'boolean', description: '可选：提供关键词且未限定集合或类型时，同时返回当前 Agent 的匹配设备工具（device_matches）。' },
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
  {
    name: 'device_tools',
    title: '发现设备工具',
    description: '列出所有者绑定给当前 Agent 的设备、在线状态和设备已登记的 WASI 工具、原生文档工具或固定只读 MCP 查询。按 id 选择设备和工具。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'device_run',
    title: '在设备上处理文档',
    description: '在所选设备运行 device_tools 列出的工具。input 为 UTF-8 文本，也可使用 input_task_id 引用当前 Agent 已获授权的文本产物。两种输入择一。可用 --help 查看用法。重试沿用 request_id 和原参数。用 device_result 查看进度及领取文件。',
    inputSchema: {
      type: 'object',
      properties: {
        device_id: { type: 'string' }, tool_id: { type: 'string' },
        args: { type: 'array', items: { type: 'string' }, description: '传给工具的参数列表，无参数传空数组' },
        input: { type: 'string', description: 'UTF-8 文本，最大 32 KiB；查看帮助时可传空字符串' },
        input_task_id: { type: 'string', description: '作为输入的已成功设备任务，产物须为最多 32 KiB 的 UTF-8 文本、CSV 或 JSON' },
        request_id: { type: 'string', description: '本次任务的唯一标识，同一次重试使用相同值' },
      },
      required: ['device_id', 'tool_id', 'args', 'request_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'device_result',
    title: '读取设备任务结果',
    description: '按 task_id 查看任务状态。完成后返回文件名、摘要和可由 resources/read 读取的 URI；仅支持工具调用的客户端可传 include_data=true 获取 Base64 文件。',
    inputSchema: {
      type: 'object',
      properties: { task_id: { type: 'string' }, include_data: { type: 'boolean' } },
      required: ['task_id'], additionalProperties: false,
    },
  },
  {
    name: 'relay_execute',
    title: '提交设备任务',
    description: '在已绑定设备上异步运行已登记的文档工具。WASI 工具使用 wasi.run，macOS 属性列表转换使用 native.plist，本机固定只读 MCP 查询使用 mcp.query。device_tools 返回可用动作 ID。输入为 UTF-8 文本，同一请求重试沿用幂等键和原参数。返回 task_id 和 state。',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'object', properties: { device_id: { type: 'string' } },
          required: ['device_id'], additionalProperties: false,
        },
        action: {
          type: 'object',
          properties: {
            type: { type: 'string', enum: ['wasi.run','native.plist','mcp.query'] },
            id: { type: 'string', description: '设备上登记的工具 ID' },
            args: { type: 'array', maxItems: 16, items: { type: 'string' } },
            input: { type: 'string', description: '最多 32 KiB UTF-8 文本，默认空文本' },
            input_task_id: { type: 'string', description: '引用同一 Agent 已获授权的文本产物作为输入，可来自另一台设备。与 input 互斥。' },
          },
          required: ['type', 'id'], not: {required:['input','input_task_id']}, additionalProperties: false,
        },
        idempotency_key: { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,128}$' },
      },
      required: ['target', 'action', 'idempotency_key'], additionalProperties: false,
    },
  },
  {
    name: 'relay_observe',
    title: '查看任务事件',
    description: '查看当前状态、文件引用和 after 游标之后的有序事件。首次使用 after=0，后续使用上次返回的 next_cursor。终态与文件引用可以重复读取。',
    inputSchema: {
      type: 'object',
      properties: { task_id: { type: 'string' }, after: { type: 'integer', minimum: 0 } },
      required: ['task_id'], additionalProperties: false,
    },
  },
  {
    name: 'relay_interrupt',
    title: '取消设备任务',
    description: '请求取消当前 Agent 的任务。已派发的任务可能先返回 cancelling，使用 relay_observe 等待设备报告终态。',
    inputSchema: {
      type: 'object', properties: { task_id: { type: 'string' } },
      required: ['task_id'], additionalProperties: false,
    },
  },
];

const aliases={execute:'relay_execute',observe:'relay_observe',interrupt:'relay_interrupt'};
for(const [alias,original] of Object.entries(aliases)) {
  const definition=TOOLS.find(t=>t.name===original);
  TOOLS.push({...definition,name:alias});
}
TOOLS.push({
  name:'delegate',title:'委派文本任务',
  description:'将给定文本交给目标设备已启用的 Codex 分析，返回可由 observe 查看或 interrupt 中止的任务 ID。可在统一资源中查找支持 delegate 的 Agent。',
  inputSchema:{type:'object',properties:{
    target:{type:'object',properties:{device_id:{type:'string'}},required:['device_id'],additionalProperties:false},
    task:{type:'string',enum:['summary','action_items']},text:{type:'string',maxLength:8192,description:'最多 8192 字节的 UTF-8 文本'},
    idempotency_key:{type:'string',pattern:'^[a-zA-Z0-9_.:-]{1,128}$'}
  },required:['target','task','text','idempotency_key'],additionalProperties:false},
});
TOOLS.push({
  name:'transfer', title:'传递任务文件',
  description:'将已授权成功任务的文件交付到同一 Agent 的目标设备收件夹。以 task_id 查询交付回执；重试请使用相同幂等键。',
  inputSchema:{type:'object',properties:{
    source_task_id:{type:'string'},target:{type:'object',properties:{device_id:{type:'string'}},required:['device_id'],additionalProperties:false},
    idempotency_key:{type:'string',pattern:'^[A-Za-z0-9_.:-]{1,128}$'}
  },required:['source_task_id','target','idempotency_key'],additionalProperties:false},
});

function deviceOutputUri(id) {
  return 'relay://device-jobs/' + encodeURIComponent(id) + '/output';
}

function hasOnlyFields(value, fields) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => fields.includes(key));
}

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
  if (Object.hasOwn(aliases,name)) name=aliases[name];
  if (name==='delegate') {
    if (!hasOnlyFields(args,['target','task','text','idempotency_key']) || !hasOnlyFields(args.target,['device_id'])) {
      return textResult('委派参数无效',true);
    }
    try {
      const { submitTextDelegation }=await import('./delegation.mjs');
      return textResult(await submitTextDelegation(agent.id,args));
    } catch(e) { if(e instanceof HttpError && e.status<500) return textResult(e.message,true); throw e; }
  }
  if (name==='transfer') {
    if (!hasOnlyFields(args,['source_task_id','target','idempotency_key']) || !hasOnlyFields(args.target,['device_id'])) {
      return textResult('文件交付参数无效',true);
    }
    try { return textResult(await submitArtifactTransfer(agent.id,args)); }
    catch(e) { if(e instanceof HttpError && e.status<500) return textResult(e.message,true); throw e; }
  }


  if (['device_tools','device_run','device_result','relay_execute','relay_observe','relay_interrupt'].includes(name)) {
    try {
      if (name === 'device_tools') return textResult(await listDeviceTools(agent.id));
      if (name === 'device_run') {
        if (Object.hasOwn(args, 'input') === Object.hasOwn(args, 'input_task_id')) return textResult('请选择 input 或 input_task_id 其中一种输入。', true);
        return textResult(await submitDeviceJob(agent.id, args));
      }
      if (name === 'relay_execute') {
        const { target, action, idempotency_key } = args;
        if (!hasOnlyFields(args, ['target','action','idempotency_key']) || !hasOnlyFields(target, ['device_id']) ||
            !hasOnlyFields(action, ['type','id','args','input','input_task_id']) || !['wasi.run','native.plist','mcp.query'].includes(action.type)) {
          return textResult('请选择目标设备并提交支持的文档动作。', true);
        }
        if ((action.type==='mcp.query') !== (typeof action.id==='string' && action.id.startsWith('mcp:'))) return textResult('设备动作与工具类型不匹配',true);
        if ((action.type==='native.plist') !== (action.id==='macos:plutil')) return textResult('设备动作与工具类型不匹配',true);
        if (action.type === 'native.plist' && action.args !== undefined &&
            (!Array.isArray(action.args) || action.args.length > 1 || action.args.some(format => !['xml1','binary1'].includes(format)))) {
          return textResult('属性列表格式仅支持 xml1 或 binary1。', true);
        }
        const request = { device_id: target.device_id, tool_id: action.id, args: action.args, request_id: idempotency_key };
        if (Object.hasOwn(action, 'input')) request.input = action.input;
        if (Object.hasOwn(action, 'input_task_id')) request.input_task_id = action.input_task_id;
        return textResult(await submitDeviceJob(agent.id, request));
      }
      if (name === 'relay_observe') {
        if (!hasOnlyFields(args, ['task_id','after'])) return textResult('任务事件查询参数无效', true);
        const observation = await observeDeviceJob(agent.id, args.task_id, args.after);
        if (!observation.output) return textResult(observation);
        return textResult({ ...observation, output: { ...observation.output, resource_uri: deviceOutputUri(args.task_id) } });
      }
      if (name === 'relay_interrupt') {
        if (!hasOnlyFields(args, ['task_id'])) return textResult('任务取消参数无效', true);
        return textResult(await interruptDeviceJob(agent.id,args.task_id));
      }
      if (args.include_data !== undefined && typeof args.include_data !== 'boolean') {
        return textResult('include_data 必须是布尔值', true);
      }
      const job = await getDeviceJob(agent.id, args.task_id);
      if (!job.output) return textResult(job);
      const { data_base64, ...file } = job.output;
      const resource_uri = deviceOutputUri(job.task_id);
      const output = { ...file, size_bytes: Buffer.byteLength(data_base64, 'base64'), resource_uri };
      if (args.include_data === true) output.data_base64 = data_base64;
      return textResult({ ...job, output });
    } catch (error) {
      if (error instanceof HttpError && error.status < 500) return textResult(error.message, true);
      throw error;
    }
  }

  if (name === 'discover') {
    const q = String(args.query || '');
    if (args.include_device_tools !== undefined && typeof args.include_device_tools !== 'boolean') {
      return textResult('include_device_tools 必须是布尔值', true);
    }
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
    const found = {
      query: q,
      total: results.length,
      results: results.map((r) => ({ ...summary(r.ability, agent), score: r.score })),
      hint: (results.length ? '用 load 读取能力说明，read_resource 读取附属文件，invoke 执行能力。需要登录网站时用 list_sites / site_read。' : '能力库未命中，可换关键词。')
        + '设备上的文档工具用 device_tools 列出，device_run 提交，device_result 查看进度和取回文件。',
    };
    if (args.unified !== undefined && typeof args.unified !== 'boolean') return textResult('unified 必须是布尔值',true);
    if (args.unified || args.resource_types !== undefined) {
      try {
        const result=await catalog({agent},{query:q,types:args.resource_types,limit,offset:args.offset,
          ...(args.collection ? {collectionId:collectionId??''} : {}),...(args.kind ? {abilityKind:args.kind} : {})});
        found.resources=result.resources;
        found.resource_total=result.total;
        found.resource_offset=result.offset;
        found.resource_limit=result.limit;
      } catch(e) { if(e instanceof HttpError && e.status<500) return textResult(e.message,true); throw e; }
    }
    if (args.include_device_tools) {
      found.device_matches = [];
      const query = q.trim().toLowerCase().slice(0, 256);
      if (query && !args.kind && !args.collection) {
        const words = new Set(tokenize(query));
        const { devices } = await listDeviceTools(agent.id);
        for (const device of devices) {
          for (const tool of device.tools) {
            const text = (device.name + ' ' + tool.id + ' ' + tool.description).toLowerCase();
            if (text.includes(query) || tokenize(text).some(word => words.has(word))) {
              found.device_matches.push({ device_id: device.id, device_name: device.name, online: device.online, tool_id: tool.id, description: tool.description });
              if (found.device_matches.length >= limit) return textResult(found);
            }
          }
        }
      }
    }
    return textResult(found);
  }

  if (name === 'load') {
    const loaded = [];
    if (!Array.isArray(args.ids)||args.ids.length>20) return textResult('ids 应为最多 20 个资源标识的数组',true);
    for (const id of args.ids) {
      if(typeof id==='string' && id.startsWith(catalogPrefix)) {
        const resource=await findCatalogResource(agent,id);
        if(!resource) { loaded.push({id,error:'not_found_or_unauthorized'}); continue; }
        const a=id.startsWith(catalogPrefix+'ability/')?getAbility(resource.native_id):null;
        if (a && !authorized(agent,a)) {
          loaded.push({id,error:'not_found_or_unauthorized'});
          continue;
        }
        const item={...resource};
        if (resource.type==='Application' && resource.operations.includes('invoke')) item.invocation={tool:'invoke',id:resource.id,
          arguments:{request_id:'<unique-id>',args:[],input:'<text>'}};
        if (resource.provider==='local-mcp' && resource.operations.includes('invoke')) item.invocation={tool:'invoke',id:resource.id,arguments:{request_id:'<unique-id>'}};
        if (resource.operations.includes('delegate')) item.invocation={tool:'delegate',target:{device_id:resource.device_id},
          task:'summary',text:'<text>',idempotency_key:'<unique-id>'};
        if (a && ['Skill','Knowledge','Prompt'].includes(resource.type)) {
          item.content=a.body; item.assets=(a.assets||[]).map(f=>({path:f.name,size:f.content.length}));
        }
        if (a && resource.type==='Service' && resource.operations.includes('invoke')) {
          item.tools=(a.upstream?.lastTools||[]).filter(t=>!a.upstream.tool||t.name===a.upstream.tool).map(t=>t.name);
          item.invocation={tool:'invoke',id:resource.id,...(a.upstream&&!a.upstream.tool?{upstream_tool:'<tool-name>'}:{}),
            arguments:'上游工具的业务参数。使用原有能力 ID 加载完整参数定义。'};
        }
        loaded.push(item);
        continue;
      }
      const a = getAbility(id);
      if (!a || !authorized(agent, a)) {
        loaded.push({ id, error: config.mcpHideUnauthorized ? 'not_found_or_unauthorized' : (a ? 'forbidden' : 'not_found') });
        continue;
      }
      const d = detail(a, agent);
      loaded.push({ ...d, sites: siteSummariesFor(a.id, agent) });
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
    if (typeof args.id==='string' && args.id.startsWith(catalogPrefix)) {
      const resource=await findCatalogResource(agent,args.id);
      if(!resource || !resource.operations.includes('invoke')) return textResult({status:'blocked',reason:'资源不存在或不可调用'},true);
      if(resource.type==='Application' || resource.provider==='local-mcp') {
        if(resource.provider==='local-mcp' && args.tool!==undefined) return textResult('本机固定查询不支持指定上游工具',true);
        const input=args.arguments||{};
        if(!hasOnlyFields(input,['args','input','input_task_id','request_id'])) return textResult('设备操作参数无效',true);
        try { return textResult(await submitDeviceJob(agent.id,{...input,device_id:resource.device_id,tool_id:resource.native_id})); }
        catch(e) { if(e instanceof HttpError && e.status<500) return textResult(e.message,true); throw e; }
      }
      args={...args,id:resource.native_id};
    }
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
    if (!ap || ap.agentId !== agent.id) return textResult({ error: '审批请求不存在' }, true);
    if (ap.status === 'pending' && ap.expiresAt < Date.now()) ap.status = 'expired';
    const label = { pending: '等待用户确认', approved: '已批准并执行', rejected: '用户已拒绝', expired: '已过期' }[ap.status] || ap.status;
    return textResult({ approval_id: ap.id, status: ap.status, label, result: ap.result || undefined });
  }

  if (name === 'run_status') {
    const r = getRun(String(args.run_id || ''));
    if (!r || r.agentId !== agent.id) return textResult({ error: '运行记录不存在' }, true);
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
      collections: listCollections().filter(c=>agent.allRead || agent.collections?.includes(c.id)).map((c) => ({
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
            capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions:
              `这是「${ctx.agent.name}」接入的 Relay 个人能力库。当用户任务可能需要个人方法、模板、Skill 或外部工具时，`
              + '先调用 discover 查询，再通过 load / read_resource 加载内容，用 invoke 真实执行工具或工作流。'
              + '统一资源可通过 discover({unified:true}) 查找。设备任务由 execute 提交、observe 查看、interrupt 取消；transfer 跨设备交付文件，delegate 把给定文本交给已绑定的本机 Codex。现有 device_run 与 device_result 仍可使用。'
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
        const deviceOutput = /^relay:\/\/device-jobs\/([A-Za-z0-9_-]{1,160})\/output$/.exec(u);
        if (deviceOutput) {
          try {
            const job = await getDeviceJob(ctx.agent.id, deviceOutput[1]);
            if (job.output) return {
              jsonrpc: '2.0', id, result: {
                contents: [{ uri: u, mimeType: job.output.mime_type, blob: job.output.data_base64 }],
              },
            };
          } catch (error) {
            if (!(error instanceof HttpError) || error.status >= 500) throw error;
          }
          return rpcError(id, -32602, '文件尚不可用或无权读取');
        }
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
