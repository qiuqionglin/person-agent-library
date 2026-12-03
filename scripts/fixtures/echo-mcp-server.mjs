// 测试用上游 MCP 服务（stdio）：提供 echo / add / env_check 三个工具
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'relay-test-upstream', version: '1.0.0' });
server.tool('echo', '原样返回输入文本', { text: z.string() }, async ({ text }) => ({ content: [{ type: 'text', text: `echo: ${text}` }] }));
server.tool('add', '两数相加', { a: z.number(), b: z.number() }, async ({ a, b }) => ({ content: [{ type: 'text', text: String(a + b) }] }));
server.tool('env_check', '检查注入的环境变量是否存在（不回显值）', {}, async () => ({
  content: [{ type: 'text', text: process.env.TEST_API_KEY ? `key-present:${process.env.TEST_API_KEY.length}` : 'key-missing' }],
}));
await server.connect(new StdioServerTransport());
