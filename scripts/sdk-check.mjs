// 用官方 MCP SDK 作为真实客户端连接 Relay 的 /mcp（Streamable HTTP），验证协议互通
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE = process.env.RELAY_URL || 'http://localhost:7077';

const login = await fetch(BASE + '/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'owner@relay.local', password: 'relay' }),
});
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const tokRes = await fetch(BASE + '/api/agents/agent-claude/tokens', {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie },
  body: '{}',
});
const { token } = await tokRes.json();

const transport = new StreamableHTTPClientTransport(new URL(BASE + '/mcp'), {
  requestInit: { headers: { Authorization: 'Bearer ' + token } },
});
const client = new Client({ name: 'relay-sdk-check', version: '1.0.0' }, { capabilities: {} });
await client.connect(transport);
console.log('✓ 握手成功：', client.getServerVersion());

const tools = await client.listTools();
console.log('✓ tools/list：', tools.tools.map((t) => t.name).join(', '));

const disc = await client.callTool({ name: 'discover', arguments: { query: '论文精读' } });
const parsed = JSON.parse(disc.content[0].text);
console.log('✓ discover：', parsed.results.map((r) => `${r.name}(${r.kind})`).join(' | '));

const loaded = await client.callTool({ name: 'load', arguments: { ids: [parsed.results[0].id] } });
const body = JSON.parse(loaded.content[0].text).loaded[0];
console.log('✓ load：', body.name, `v${body.version}`, `正文 ${body.content.length} 字`, `网站依赖 ${(body.sites || []).length}`);

const res = await client.callTool({ name: 'read_resource', arguments: { id: 'skill-paper', path: 'references/reading-checklist.md' } });
console.log('✓ read_resource：', JSON.parse(res.content[0].text).content.split('\n')[0]);

const inv = await client.callTool({ name: 'invoke', arguments: { id: 'mcp-arxiv', arguments: { query: 'diffusion', max: 1 } } });
const invText = inv.content.map((c) => c.text).join('\n');
if (inv.isError || !/<entry>/.test(invText)) throw new Error('invoke 未返回 arXiv 数据：' + invText.slice(0, 200));
console.log('✓ invoke：真实返回', (invText.match(/<title>([^<]+)<\/title>/g) || [])[1]?.replace(/<\/?title>/g, ''));

const prompts = await client.listPrompts();
console.log('✓ prompts/list：', prompts.prompts.map((p) => p.name).join(', '));

const prompt = await client.getPrompt({ name: '研究 Proposal 模板', arguments: { idea: '低资源语音识别' } });
console.log('✓ prompts/get：', prompt.messages[0].content.text.slice(0, 40).replace(/\n/g, ' '), '…');

const resources = await client.listResources();
console.log('✓ resources/list：', resources.resources.length, '个资源');

const r0 = await client.readResource({ uri: resources.resources[0].uri });
console.log('✓ resources/read：', r0.contents[0].name || resources.resources[0].name, r0.contents[0].text.length, '字');

await client.close();
console.log('\nSDK 客户端联调全部通过');
