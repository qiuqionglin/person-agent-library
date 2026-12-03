// 迁移专项测试：
//   1. 实例 A 存一批 Skill / Prompt / HTTP 工具（带密钥）/ Workflow，批量导出
//   2. 实例 B（全新）导入导出包：内容、附属文件、集合、关键词、版本历史、执行配置全部还原；密钥不外泄
//   3. 导出包里的 skills/ 是标准 SKILL.md 目录，可直接给 Claude Code 使用
//   4. 从普通 Skill 文件夹（类似 ~/.claude/skills/）批量导入
//   5. 同名策略：跳过 / 两个都保留 / 覆盖（旧内容进历史版本）
//   6. 导入后 Agent 能通过 MCP 发现和使用
//
// 需要两个实例：RELAY_A（默认 :7098）与 RELAY_B（默认 :7097），均为 DEMO=1 全新数据目录。
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const A = process.env.RELAY_A || 'http://localhost:7098';
const B = process.env.RELAY_B || 'http://localhost:7097';
const results = [];
let failed = 0;
const check = (name, ok, extra = '') => { results.push(`${ok ? '✓' : '✗'} ${name}${extra !== '' ? ' — ' + extra : ''}`); if (!ok) failed++; };

async function session(base) {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'owner@relay.local', password: 'relay' }) });
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return async (p, method = 'GET', body) => {
    const res = await fetch(base + '/api' + p, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
}

const a = await session(A);
const b = await session(B);

// ---------- 实例 A：从空库开始，存一批内容 ----------
await a('/demo', 'DELETE');
const col = (await a('/collections', 'POST', { name: '写作', desc: '写作相关' })).collection;
const SECRET = 'sk-migrate-' + Math.random().toString(36).slice(2);
const created = [];
const mk = async (body) => { const r = await a('/abilities', 'POST', body); created.push(r.ability); return r.ability; };

const skill = await mk({
  name: '论文审阅', kind: 'Skill', desc: '审阅论文并给出结构化意见', enabled: true, collectionIds: [col.id],
  keywords: '论文 审阅 review',
  body: '---\nname: paper-review\ndescription: 审阅论文并给出结构化意见\n---\n# 论文审阅\n1. 读摘要\n2. 查实验',
  assets: [{ name: 'templates/review.md', content: '# 审稿意见\n## 优点\n## 问题' }, { name: 'checklist.md', content: '- 基线是否充分' }],
});
await a(`/abilities/${skill.id}`, 'PUT', { body: '---\nname: paper-review\ndescription: 审阅论文并给出结构化意见\n---\n# 论文审阅\n1. 读摘要\n2. 查实验\n3. 写结论' });
await mk({ name: '周报', kind: 'Prompt', desc: '写周报', body: '根据 {{items}} 写周报', enabled: true, collectionIds: [col.id], keywords: '周报 weekly' });
await mk({
  name: '天气查询', kind: 'MCP', desc: '查天气', enabled: true, body: '查天气',
  http: { method: 'GET', url: 'https://api.example.com/weather?city={{city}}', params: [{ name: 'city', required: true, type: 'string' }], headers: { 'X-API-Key': SECRET } },
});
await mk({
  name: '每日摘要', kind: 'Workflow', desc: '拼一份摘要', enabled: false, body: '摘要流程',
  workflow: { inputs: [{ name: 'topic', required: true }], steps: [{ id: 'out', type: 'template', template: '# {{inputs.topic}} 摘要' }], schedule: { enabled: true, every: 'daily@08:30', inputs: { topic: 'AI' } } },
});
check('实例 A 准备了 4 项能力', created.length === 4 && created.every(Boolean));

// ---------- 导出 ----------
const bundle = await a('/bundle');
const names = bundle.files.map((f) => f.name);
check('导出包含清单与说明', names.includes('manifest.json') && names.includes('README.md'));
check('Skill 导出为标准目录', names.includes('skills/论文审阅/SKILL.md') && names.includes('skills/论文审阅/templates/review.md') && names.includes('skills/论文审阅/checklist.md'), names.filter((n) => n.startsWith('skills/')).join(' '));
check('Prompt / 工具 / 流程各在自己的目录', names.includes('prompts/周报/prompt.md') && names.includes('tools/天气查询/mcp.json') && names.includes('workflows/每日摘要/README.md'));
const skillMd = bundle.files.find((f) => f.name === 'skills/论文审阅/SKILL.md').content;
check('SKILL.md 带标准 frontmatter', /^---\nname: paper-review\ndescription: /.test(skillMd));
check('导出不含密钥', !JSON.stringify(bundle).includes(SECRET));
const meta = JSON.parse(bundle.files.find((f) => f.name === 'tools/天气查询/relay.json').content);
check('导出标记了需要重新填写密钥', meta.http?.needsSecrets === true && !meta.http.headersSealed);

// ---------- 实例 B：全新导入 ----------
await b('/demo', 'DELETE');
const imp = await b('/bundle', 'POST', { files: bundle.files.map((f) => ({ name: `relay-export/${f.name}`, content: f.content })), mode: 'skip' });
check('实例 B 导入 4 项', imp.stat?.created === 4, JSON.stringify(imp.stat || imp.error).slice(0, 120));
const listB = (await b('/abilities')).abilities;
const skillB = listB.find((x) => x.name === '论文审阅');
const detailB = (await b(`/abilities/${skillB.id}`)).ability;
check('Skill 正文完整', detailB.content.includes('3. 写结论'));
check('附属文件完整', detailB.assets.length === 2 && detailB.assets.includes('templates/review.md'));
check('集合按名称还原', detailB.collections.includes('写作'));
check('关键词还原', (detailB.keywords || '').includes('review'));
check('版本历史还原', detailB.version === 2 && detailB.versions.length >= 1, `v${detailB.version} · ${detailB.versions.length} 条历史`);
const weatherB = (await b(`/abilities/${listB.find((x) => x.name === '天气查询').id}`)).ability;
check('HTTP 工具配置还原', weatherB.execution?.http?.url === 'https://api.example.com/weather?city={{city}}' && weatherB.execution.http.params[0].name === 'city');
check('密钥没有跟过去（需重新填写）', Object.keys(weatherB.execution.http.headers || {}).length === 0);
check('明细提示需要重填密钥', imp.stat.items.some((x) => x.name === '天气查询' && x.needsSecrets));
const flowB = (await b(`/abilities/${listB.find((x) => x.name === '每日摘要').id}`)).ability;
check('Workflow 步骤与定时还原', flowB.execution?.workflow?.steps?.length === 1 && flowB.execution.workflow.schedule?.every === 'daily@08:30');
check('启用状态还原', listB.find((x) => x.name === '周报').enabled === true && listB.find((x) => x.name === '每日摘要').enabled === false);

// ---------- 同名策略 ----------
const again = await b('/bundle', 'POST', { files: bundle.files, mode: 'skip' });
check('再次导入：同名跳过', again.stat.created === 0 && again.stat.skipped === 4);
const copy = await b('/bundle', 'POST', { files: bundle.files.filter((f) => f.name.startsWith('prompts/') || f.name === 'manifest.json'), mode: 'copy' });
check('两个都保留', copy.stat.created === 1 && (await b('/abilities')).abilities.some((x) => x.name === '周报（导入）'));
const edited = bundle.files.map((f) => f.name === 'skills/论文审阅/SKILL.md' ? { ...f, content: f.content + '\n4. 新增一步' } : f);
const over = await b('/bundle', 'POST', { files: edited.filter((f) => f.name.startsWith('skills/')), mode: 'overwrite' });
const afterOver = (await b(`/abilities/${skillB.id}`)).ability;
check('覆盖：内容更新、旧内容进历史', over.stat.updated === 1 && afterOver.content.includes('4. 新增一步') && afterOver.versions.some((v) => v.reason === 'import'));

// ---------- 从普通 Skill 文件夹导入（类似 ~/.claude/skills/） ----------
const claudeSkills = [
  { name: 'skills/git-helper/SKILL.md', content: '---\nname: git-helper\ndescription: 帮你整理 git 提交\n---\n# Git 助手' },
  { name: 'skills/git-helper/scripts/log.sh', content: 'git log --oneline' },
  { name: 'skills/translate/SKILL.md', content: '---\nname: translate\ndescription: 中英互译\n---\n# 翻译' },
  { name: 'notes/随手记.md', content: '# 随手记\n一些想法' },
];
const plain = await b('/bundle', 'POST', { files: claudeSkills.map((f) => ({ ...f, name: `.claude/${f.name}` })), mode: 'skip' });
const listB2 = (await b('/abilities')).abilities;
const git = listB2.find((x) => x.name === 'git-helper');
check('普通 Skill 文件夹：识别为 Skill', !!git && git.kind === 'Skill' && listB2.some((x) => x.name === 'translate' && x.kind === 'Skill'), JSON.stringify(plain.stat).slice(0, 100));
check('普通 Skill 文件夹：附属脚本跟随', git && (await b(`/abilities/${git.id}`)).ability.assets.includes('scripts/log.sh'));
check('零散 .md 也能导入', listB2.some((x) => x.name === '随手记'));

// ---------- 导入后 Agent 可用 ----------
await b(`/abilities/${skillB.id}/enabled`, 'PUT', { enabled: true });
const tok = await b('/agents', 'GET');
const agentId = tok.agents[0]?.id || (await b('/agents', 'POST', { name: '测试助手' })).agent.id;
await b(`/agents/${agentId}`, 'PUT', { allRead: true });
const t = await b(`/agents/${agentId}/tokens`, 'POST', {});
const client = new Client({ name: 'migrate-check', version: '1.0.0' }, { capabilities: {} });
await client.connect(new StreamableHTTPClientTransport(new URL(B + '/mcp'), { requestInit: { headers: { Authorization: 'Bearer ' + t.token } } }));
const disc = JSON.parse((await client.callTool({ name: 'discover', arguments: { query: '论文审阅' } })).content[0].text);
check('导入后 Agent 能发现', disc.results.some((x) => x.name === '论文审阅'));
const res = JSON.parse((await client.callTool({ name: 'read_resource', arguments: { id: skillB.id, path: 'templates/review.md' } })).content[0].text);
check('导入后 Agent 能读附属文件', (res.content || '').includes('审稿意见'));
const originalBytes = Buffer.from([0, 255, 1, 128, 65, 0]).toString('base64');
const uploaded = (await a('/documents', 'POST', { type: 'file', fileName: '原始文档.bin', data: originalBytes })).ability;
const bookmark = 'https://private.example.invalid/doc?' + 'q'.repeat(320) + '#page=2';
const linked = (await a('/documents', 'POST', { type: 'link', url: bookmark })).ability;
const docs = await a('/bundle?ids=' + [uploaded.id, linked.id].join(','));
const migrated = await b('/bundle', 'POST', { files: docs.files, mode: 'copy' });
const restored = migrated.stat.items.find((x) => x.name === uploaded.name);
const restoredLink = migrated.stat.items.find((x) => x.name === linked.name);
const info = (await b('/abilities/' + restored.id)).ability;
check('文档迁移保留原件与默认授权', info.document?.available && !info.enabled);
check('文档链接保留完整地址', (await b('/abilities/' + restoredLink.id)).ability.source === bookmark);
const beforeGrant = await client.listResources();
check('未启用的原件不向 Agent 展示', !beforeGrant.resources.some((x) => x.uri === info.document.uri));
await b('/abilities/' + restored.id + '/enabled', 'PUT', { enabled: true });
const original = await client.readResource({ uri: info.document.uri });
check('授权后读取的原件逐字节一致', original.contents[0].blob === originalBytes);
const backup = await a('/backup');
check('完整备份包含文档原件', Object.values(backup.originals).includes(originalBytes));
await client.close();

console.log(results.join('\n'));
console.log(`\n通过 ${results.length - failed} · 失败 ${failed}`);
process.exit(failed ? 1 : 0);
