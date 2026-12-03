// 初始演示数据（与交互原型一致，不包含任何真实凭证）
export const KINDS = {
  Skill: { label: 'Skill', icon: 'skill', bg: '#eeeefa', fg: '#625ba6' },
  Prompt: { label: 'Prompt', icon: 'prompt', bg: '#e9f0fb', fg: '#4c6d9d' },
  MCP: { label: 'MCP 工具', icon: 'tool', bg: '#e7f4ee', fg: '#2b805d' },
  Workflow: { label: 'Workflow', icon: 'workflow', bg: '#fbf0e1', fg: '#a56b2a' },
  Resource: { label: '资料', icon: 'resource', bg: '#edf1f3', fg: '#677b87' },
};

export const seedCollections = [
  { id: 'research', name: '科研与论文', desc: '论文阅读、调研和研究写作', color: '#6e79bd' },
  { id: 'dev', name: '开发与原型', desc: '代码工具、界面设计和原型验证', color: '#4c9c87' },
  { id: 'writing', name: '内容与写作', desc: '写作规范、素材和审核方法', color: '#c39859' },
];

export const seedAbilities = [
  {
    id: 'skill-paper', name: '论文精读与方法拆解', kind: 'Skill',
    desc: '结构化阅读论文，提取动机、方法、实验和局限，形成可复用的研究笔记。',
    collections: ['research'], enabled: true, ready: 'ready', version: 1,
    source: '本地 Skill 目录 / paper-reading',
    body: '---\nname: paper-reading\ndescription: 结构化阅读论文并拆解研究方法\n---\n# 论文精读\n1. 获取论文全文及补充资料。\n2. 读取 references/reading-checklist.md。\n3. 提取动机、方法、实验和局限，区分原文与推断。\n4. 按 templates/research-note.md 输出。\n5. 对事实和引用进行核对。',
    assets: [
      { name: 'references/reading-checklist.md', content: '# 精读检查清单\n- 研究问题是否明确？\n- 方法的核心组件是什么？\n- 基线与消融是否充分？\n- 结论有哪些适用条件？' },
      { name: 'templates/research-note.md', content: '# 研究笔记\n## 动机\n## 方法\n## 实验\n## 局限\n## 我的思考' },
    ],
    deps: '论文全文读取工具；需要宿主具备文件读取能力',
    keywords: '论文 paper research 分析 比较 精读 学术 文献 阅读',
  },
  {
    id: 'prompt-proposal', name: '研究 Proposal 模板', kind: 'Prompt',
    desc: '根据研究想法输出 Motivation、研究问题、方法与预期贡献。',
    collections: ['research'], enabled: true, ready: 'ready', version: 2,
    source: '手动收藏',
    body: '你是一名研究助手。根据 {{idea}}，按以下结构输出：\n1. Motivation\n2. Research Questions\n3. Method\n4. Expected Contributions\n5. Related Work\n避免虚构研究结果。',
    assets: [], deps: '变量：idea',
    keywords: '论文 研究 proposal research 比较 方法 动机',
  },
  {
    id: 'mcp-arxiv', name: 'arXiv 论文检索', kind: 'MCP',
    desc: '按关键词查询 arXiv 论文，返回标题、作者、摘要与链接（真实调用 arXiv 公开接口）。',
    collections: ['research'], enabled: true, version: 1,
    source: 'arXiv 公开 API · export.arxiv.org',
    body: '调用 arXiv 公开检索接口。\n\n参数：\n- query：检索词，例如 "mixture of experts"\n- max：返回条数，默认 5\n\n返回 Atom XML，每个 <entry> 是一篇论文。',
    assets: [], deps: '服务器能访问 export.arxiv.org',
    keywords: '论文 学术 检索 arxiv paper search 文献 研究',
    http: {
      method: 'GET',
      url: 'https://export.arxiv.org/api/query?search_query=all:{{query}}&start=0&max_results={{max}}&sortBy=relevance',
      params: [
        { name: 'query', description: '检索词', required: true, type: 'string' },
        { name: 'max', description: '返回条数（1-20）', required: false, type: 'number' },
      ],
    },
  },
  {
    id: 'wf-review', name: '相关工作调研流程', kind: 'Workflow',
    desc: '输入研究主题：检索 arXiv 论文，附上精读方法与笔记模板，生成调研材料包交给 Agent 撰写综述。',
    collections: ['research'], enabled: true, version: 1,
    source: 'Relay 内置流程',
    body: '输入：研究主题\n步骤：检索论文 → 加载精读方法 → 套用笔记模板 → 汇总成调研材料包\n输出：调研材料包（Agent 据此撰写相关工作）',
    assets: [], deps: '服务器能访问 export.arxiv.org',
    keywords: '论文 文献 比较 调研 综述 workflow research',
    workflow: {
      inputs: [
        { name: 'topic', description: '研究主题（英文检索效果更好）', required: true },
        { name: 'max', description: '检索论文数', required: false, default: '5' },
      ],
      steps: [
        { id: 'search', title: '检索 arXiv', ability: 'mcp-arxiv', args: { query: '{{inputs.topic}}', max: '{{inputs.max}}' } },
        { id: 'method', title: '加载精读方法', ability: 'skill-paper', args: {} },
        { id: 'template', title: '加载笔记模板', ability: 'res-notes', args: {} },
        {
          id: 'pack', title: '汇总材料包', type: 'template',
          template: '# 相关工作调研：{{inputs.topic}}\n\n## 一、检索结果（arXiv）\n{{steps.search.output}}\n\n## 二、精读方法\n{{steps.method.output}}\n\n## 三、输出模板\n{{steps.template.output}}\n\n请按「精读方法」逐篇阅读上面的论文，按「输出模板」生成研究笔记，并在最后给出对比矩阵与研究空白。',
        },
      ],
      output: '{{steps.pack.output}}',
    },
  },
  {
    id: 'skill-web', name: '网页交互原型设计', kind: 'Skill',
    desc: '将产品需求转成可点击的界面原型，支持关键流程验证。',
    collections: ['dev'], enabled: true, ready: 'ready', version: 1,
    source: '本地 Skill 目录 / web-prototype',
    body: '# 网页原型\n1. 明确核心用户流程。\n2. 设计页面信息架构。\n3. 实现可交互的 HTML 原型。\n4. 使用示例数据测试主要操作。',
    assets: [{ name: 'references/ui-checklist.md', content: '# UI 检查\n可发现性、空状态、操作反馈、错误提示、移动端布局。' }],
    deps: '宿主具备文件写入与浏览器预览能力',
    keywords: '产品 原型 界面 网页 UI HTML 设计 prototype',
  },
  {
    id: 'prompt-review', name: '内容审核与修改规则', kind: 'Prompt',
    desc: '检查必带信息、重复表达、语气和结构，输出逐项修改意见。',
    collections: ['writing'], enabled: true, ready: 'ready', version: 3,
    source: '手动收藏',
    body: '对 {{draft}} 进行审核：\n- 必要信息是否覆盖\n- 是否存在重复或不自然的表达\n- 是否符合目标风格\n- 给出可核查的修改意见',
    assets: [], deps: '变量：draft、审核规则',
    keywords: '文案 写作 审核 修改 内容 review',
  },
  {
    id: 'mcp-github', name: 'GitHub 仓库检索', kind: 'MCP',
    desc: '按关键词搜索 GitHub 公开仓库，返回名称、简介、星标数与地址（真实调用 GitHub API）。',
    collections: ['dev'], enabled: true, version: 1,
    source: 'GitHub REST API · api.github.com',
    body: '调用 GitHub 仓库搜索接口。\n\n参数：\n- q：检索词，支持 GitHub 搜索语法，例如 "mcp server language:typescript"\n- per_page：返回条数，默认 5\n\n未配置令牌时每小时最多 10 次；在「执行配置」里添加请求头 Authorization: Bearer <你的 GitHub Token> 可提高额度。',
    assets: [], deps: '服务器能访问 api.github.com；可选 GitHub Token',
    keywords: '代码 GitHub 仓库 搜索 开发 repository code',
    http: {
      method: 'GET',
      url: 'https://api.github.com/search/repositories?q={{q}}&per_page={{per_page}}&sort=stars',
      params: [
        { name: 'q', description: '检索词（GitHub 搜索语法）', required: true, type: 'string' },
        { name: 'per_page', description: '返回条数（1-20）', required: false, type: 'number' },
      ],
    },
  },
  {
    id: 'res-notes', name: '研究笔记输出格式', kind: 'Resource',
    desc: '统一研究笔记的章节结构和引用样式。',
    collections: ['research'], enabled: true, ready: 'ready', version: 1,
    source: 'Markdown 文件',
    body: '# 研究笔记\n## 研究背景\n## 方法与实验\n## 发现与限制\n## 参考来源',
    assets: [], deps: '无额外依赖',
    keywords: '论文 研究 笔记 模板 paper note',
  },
  {
    id: 'wf-weekly', name: '每周论文追踪', kind: 'Workflow',
    desc: '每周一早上自动检索指定方向的新论文，生成阅读清单（在「运行记录」中查看）。',
    collections: ['research'], enabled: false, version: 1,
    source: 'Relay 内置流程',
    body: '输入：关键词\n步骤：检索最新论文 → 生成周报\n定时：每周一 09:00（启用能力并打开定时后生效）',
    assets: [], deps: '服务器能访问 export.arxiv.org',
    keywords: '论文 追踪 每周 文献 workflow',
    workflow: {
      inputs: [{ name: 'keywords', description: '关注方向', required: true, default: 'large language model agents' }],
      steps: [
        { id: 'latest', title: '检索最新论文', type: 'fetch', url: 'https://export.arxiv.org/api/query?search_query=all:{{inputs.keywords}}&sortBy=submittedDate&sortOrder=descending&max_results=10' },
        { id: 'report', title: '生成周报', type: 'template', template: '# 每周论文追踪：{{inputs.keywords}}\n\n{{steps.latest.output}}' },
      ],
      output: '{{steps.report.output}}',
      schedule: { enabled: true, every: 'weekly:mon@09:00', inputs: { keywords: 'large language model agents' } },
    },
  },
  {
    id: 'skill-chart', name: '数据分析与图表', kind: 'Skill',
    desc: '清洗表格、探索数据、生成可读图表与结论。',
    collections: ['dev', 'research'], enabled: false, ready: 'ready', version: 1,
    source: '本地 Skill 目录 / data-analysis',
    body: '# 数据分析\n检查数据质量，明确指标，进行探索性分析，生成带标注的图表。',
    assets: [], deps: 'Python 或其他数据分析环境',
    keywords: '数据 表格 图表 分析 data chart',
  },
];

export const seedAgents = [
  { id: 'agent-claude', name: 'Claude Code', allRead: true, collections: ['research', 'dev', 'writing'], exec: ['mcp-arxiv', 'mcp-github', 'wf-review'] },
  { id: 'agent-codex', name: 'Codex', allRead: true, collections: ['research', 'dev', 'writing'], exec: ['mcp-github'] },
];

export const seedSites = [
  {
    id: 'site-arxiv', name: 'arXiv', url: 'https://arxiv.org/',
    desc: '检索论文和访问公开资料。', mark: 'a', color: '#a64548',
    accounts: [{ alias: '公开访问', mode: 'public', state: 'active', grants: ['agent-claude', 'agent-codex'], scope: 'read' }],
    links: ['skill-paper', 'mcp-arxiv'],
  },
  {
    id: 'site-github', name: 'GitHub', url: 'https://github.com/',
    desc: '浏览仓库、README 与 Issue。登录后可读取私有仓库。', mark: 'G', color: '#24292f',
    accounts: [
      { alias: '公开访问', mode: 'public', state: 'active', grants: ['agent-claude', 'agent-codex'], scope: 'read' },
      { alias: '我的账号', mode: 'browser', state: 'pending', grants: ['agent-claude'], scope: 'read' },
    ],
    links: ['mcp-github', 'skill-web'],
  },
  {
    id: 'site-xhs', name: '小红书', url: 'https://www.xiaohongshu.com/',
    desc: '查找收藏、阅读笔记和参考素材。需要在 Relay 的浏览器窗口里登录一次。', mark: '小', color: '#da5561',
    accounts: [{ alias: '个人账号', mode: 'browser', state: 'pending', grants: ['agent-claude'], scope: 'read' }],
    links: [],
  },
  {
    id: 'site-notion', name: 'Notion', url: 'https://api.notion.com/',
    desc: '通过 Notion 集成令牌读取个人资料库与项目文档。', mark: 'N', color: '#313c43',
    accounts: [{ alias: '个人工作区', mode: 'api', state: 'pending', grants: ['agent-claude'], scope: 'read' }],
    links: [],
  },
];
