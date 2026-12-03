// 端到端验证「真实执行」：用官方 MCP SDK 作为 Agent，走完整链路
//   discover → load → invoke（HTTP 工具 / 上游 MCP / Workflow）→ 审批 → 网站读取
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.RELAY_URL || 'http://localhost:7077';
const here = path.dirname(fileURLToPath(import.meta.url));
const results = [];
let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`); if (!ok) failed++; };

// 网页端会话
const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: process.env.RELAY_EMAIL || 'owner@relay.local', password: process.env.RELAY_PASSWORD || 'relay' }) });
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const web = async (p, method = 'GET', body) => {
  const r = await fetch(BASE + '/api' + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
};

// 1. 新建一个绑定本地 stdio 上游的 MCP 能力，并授权给 Claude Code
const created = await web('/abilities', 'POST', {
  name: '执行验证-上游MCP', kind: 'MCP', desc: '测试上游', body: 'test', enabled: true, collectionIds: ['dev'],
  upstream: { transport: 'stdio', command: process.execPath, args: [path.join(here, 'fixtures/echo-mcp-server.mjs')], env: { TEST_API_KEY: 'sk-very-secret-value' } },
});
const upId = created.ability?.id;
check('新建上游 MCP 能力', !!upId && created.ability.ready === 'ready', created.error || created.ability?.ready);
const probe = await web(`/abilities/${upId}/probe`, 'POST', {});
check('测试连接读取上游工具', probe.ok && probe.tools?.length === 3, probe.error || probe.tools?.map((t) => t.name).join(','));
const detailRes = await web(`/abilities/${upId}`);
check('凭证不回传明文', JSON.stringify(detailRes).indexOf('sk-very-secret-value') === -1 && detailRes.ability.execution.upstream.env.TEST_API_KEY === '••••');
const agents = await web('/agents');
const claude = agents.agents.find((g) => g.id === 'agent-claude');
await web('/agents/agent-claude', 'PUT', { exec: [...claude.exec, upId] });

// 2. Agent 侧：令牌 + MCP 客户端
const tok = await web('/agents/agent-claude/tokens', 'POST', {});
const client = new Client({ name: 'exec-check', version: '1.0.0' }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + tok.token } } }));
const tools = (await client.listTools()).tools.map((t) => t.name);
check('MCP 工具列表包含执行与网站工具', ['invoke', 'check_approval', 'run_status', 'list_sites', 'site_read', 'site_fetch'].every((n) => tools.includes(n)), tools.join(','));
const call = async (name, args) => client.callTool({ name, arguments: args });
const text = (r) => r.content.map((c) => c.text || '').join('\n');

// 3. HTTP 工具：真实请求 arXiv
const loadArxiv = JSON.parse(text(await call('load', { ids: ['mcp-arxiv'] }))).loaded[0];
check('load 返回调用参数说明', loadArxiv.invocation?.inputSchema?.required?.includes('query'));
const arxiv = await call('invoke', { id: 'mcp-arxiv', arguments: { query: 'retrieval augmented generation', max: 2 } });
const arxivText = text(arxiv);
check('HTTP 工具真实返回 arXiv 数据', !arxiv.isError && /<entry>/.test(arxivText) && /arxiv\.org\/abs\//.test(arxivText), arxiv.isError ? arxivText.slice(0, 120) : `${(arxivText.match(/<entry>/g) || []).length} 篇`);

// 4. 上游 MCP：真实转发
const add = await call('invoke', { id: upId, tool: 'add', arguments: { a: 19, b: 23 } });
check('上游 MCP 工具真实执行', !add.isError && text(add).trim() === '42', text(add).slice(0, 80));
const envr = await call('invoke', { id: upId, tool: 'env_check', arguments: {} });
check('上游拿到加密保存的密钥', text(envr).includes('key-present:20'), text(envr));
const badTool = await call('invoke', { id: upId, tool: 'nope', arguments: {} });
check('上游不存在的工具返回错误', badTool.isError === true);

// 5. Workflow：真实多步运行
const wf = await call('invoke', { id: 'wf-review', arguments: { topic: 'speculative decoding', max: 2 } });
const wfText = text(wf);
const runId = /运行编号：(run_[\w]+)/.exec(wfText)?.[1];
check('Workflow 多步真实运行', !wf.isError && wfText.includes('# 相关工作调研：speculative decoding') && /<entry>/.test(wfText) && wfText.includes('精读检查清单') === false && wfText.includes('论文精读'), wf.isError ? wfText.slice(0, 200) : `运行 ${runId}`);
if (runId) {
  const rs = JSON.parse(text(await call('run_status', { run_id: runId })));
  check('run_status 返回每一步', rs.status === 'ok' && rs.steps.length === 4 && rs.steps.every((s) => s.status === 'ok'), rs.steps?.map((s) => `${s.id}:${s.status}`).join(' '));
}

// 6. 未授权调用被阻止
const codexTok = await web('/agents/agent-codex/tokens', 'POST', {});
const codex = new Client({ name: 'exec-check-codex', version: '1.0.0' }, { capabilities: {} });
await codex.connect(new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + codexTok.token } } }));
const denied = await codex.callTool({ name: 'invoke', arguments: { id: 'mcp-arxiv', arguments: { query: 'x' } } });
check('未在调用白名单的 Agent 被阻止', denied.isError && /blocked/.test(text(denied)), text(denied).slice(0, 80));

// 7. 审批：标记需确认 → Agent 调用得到 needs_approval → 网页批准 → check_approval 拿到结果
await web(`/abilities/${upId}`, 'PUT', { requireApproval: true });
const pend = JSON.parse(text(await call('invoke', { id: upId, tool: 'echo', arguments: { text: 'hello approval' } })));
check('需确认的工具返回 needs_approval', pend.status === 'needs_approval' && !!pend.approval_id, JSON.stringify(pend).slice(0, 100));
const before = JSON.parse(text(await call('check_approval', { approval_id: pend.approval_id })));
check('审批前状态为等待', before.status === 'pending');
const approved = await web(`/approvals/${pend.approval_id}/approve`, 'POST', {});
check('网页批准后真实执行', approved.status === 'ok' && approved.text?.includes('echo: hello approval'), approved.error || approved.text);
const after = JSON.parse(text(await call('check_approval', { approval_id: pend.approval_id })));
check('Agent 用 check_approval 拿到结果', after.status === 'approved' && after.result?.text?.includes('hello approval'));
const pend2 = JSON.parse(text(await call('invoke', { id: upId, tool: 'echo', arguments: { text: 'rejected one' } })));
await web(`/approvals/${pend2.approval_id}/reject`, 'POST', {});
const rej = JSON.parse(text(await call('check_approval', { approval_id: pend2.approval_id })));
check('拒绝后状态为 rejected', rej.status === 'rejected');

// 8. 网站：公开访问的真实读取 + 未连接账号被阻止
const sites = JSON.parse(text(await call('list_sites', {}))).sites;
check('list_sites 返回授权账号', sites.some((s) => s.site === 'arXiv' && s.status === '可用'), sites.map((s) => `${s.site}/${s.account}:${s.status}`).join(' '));
const read = await call('site_read', { site_id: 'site-arxiv', path: '/list/cs.CL/recent', max_chars: 3000 });
const readJ = JSON.parse(text(read));
check('site_read 真实读取网页', !read.isError && /Computation and Language/i.test(readJ.title + readJ.text), read.isError ? readJ.error : readJ.title);
const xhs = await call('site_read', { site_id: 'site-xhs' });
check('未登录的网站账号被阻止', xhs.isError && /尚未连接|已断开/.test(text(xhs)), text(xhs).slice(0, 80));
const offsite = await call('site_read', { site_id: 'site-arxiv', path: 'https://example.com/' });
check('不能借账号访问其它域名', offsite.isError && /只能访问/.test(text(offsite)), text(offsite).slice(0, 80));
const writeTry = await call('site_fetch', { site_id: 'site-arxiv', path: '/', method: 'POST', body: { a: 1 } });
check('只读账号不能提交', writeTry.isError && /超出|只允许读取/.test(text(writeTry)), text(writeTry).slice(0, 80));

// 9. 链接导入：真实抓取
const imp = await web('/abilities/import', 'POST', { raw: 'https://arxiv.org/abs/1706.03762' });
check('链接导入抓取网页正文', imp.draft?.kind === 'Resource' && /Attention Is All You Need/i.test(imp.draft.name + imp.draft.body), imp.error || imp.draft?.name);

// 10. 回收站
await web(`/abilities/${upId}`, 'DELETE');
const gone = await call('invoke', { id: upId, tool: 'add', arguments: { a: 1, b: 1 } });
check('删除后 Agent 不可调用', gone.isError);
const trash = await web('/trash');
check('回收站可见', trash.abilities.some((a) => a.id === upId));
await web(`/abilities/${upId}/restore`, 'POST', {});
check('从回收站恢复', !!(await web(`/abilities/${upId}`)).ability);
await web(`/abilities/${upId}`, 'DELETE');
await web(`/abilities/${upId}/purge`, 'DELETE');
check('彻底删除', (await web(`/abilities/${upId}`)).status === 404);
await web('/agents/agent-claude', 'PUT', { exec: claude.exec });

await client.close();
await codex.close();
console.log(results.join('\n'));
console.log(`\n通过 ${results.length - failed} · 失败 ${failed}`);
process.exit(failed ? 1 : 0);
