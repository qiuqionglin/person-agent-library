// 新用户入门内容（正式版使用，不含演示数据）：
//   1. 一篇「开始使用」资料，Agent 接入后用它了解 Relay 的用法
//   2. 一个将公开网页整理为写作素材的流程，默认未启用
// 这些是空库时写入的真实起点，用户可以直接删除。
export const starterCollections = [
  { id: 'starter', name: '开始使用', desc: 'Relay 的使用说明与入门材料', color: '#6e79bd' },
];

export const siteAccessGuide = '授权的 Agent 可以用网站账号读取页面。「可提交」会逐次确认，选用「完全访问」后可以直接在站内提交。';

export const starterAbilities = [
  {
    id: 'starter-guide', name: 'Relay 使用说明', kind: 'Resource',
    desc: 'Agent 接入后，用这份说明了解如何发现、加载和调用你收藏的能力。',
    collections: ['starter'], enabled: true, version: 2,
    source: 'Relay 内置',
    keywords: 'Relay 使用 说明 guide 开始',
    deps: '无额外依赖',
    body: `# Relay 使用说明

Relay 是你的个人能力库。你在网页里收藏方法、提示词、工具和流程，Agent 通过一个统一的地址使用它们。

## 接入 Agent 之后

- **查**：Agent 会按你的任务描述检索你启用的能力（discover）。
- **读**：找到后读取完整说明、模板和附属文件（load / read_resource），以及这项能力需要哪些参数。
- **用**：能执行的能力会真正运行 —— 调用接口、转发到上游服务、按步骤跑流程（invoke）。
- **网站**：${siteAccessGuide}

## 你在网页里要做的事

1. 在「能力库」里添加或导入能力，把它归到合适的集合。
2. 在上方「接入」里把 Agent 连上 Relay，并选择允许它使用哪些集合、可以调用哪些工具。
3. 需要已登录网站时，到「网站」里连接账号。
4. 需要你确认的调用会出现在「待确认」，批准后才执行。

## 建议

- 集合按使用场景划分，例如「写作」「调研」「日常事务」，接入 Agent 时按集合授权更清晰。
- 会产生费用或对外发送内容的工具，建议在「执行配置」里勾选「每次调用需我确认」。
`,
  },
  {
    id: 'starter-flow', name: '从网页整理写作素材', kind: 'Workflow',
    desc: '给出主题和一个公开网页，提取网页正文并附上来源链接，供写作时引用。',
    collections: ['starter'], enabled: false, version: 2,
    source: 'Relay 内置模板',
    keywords: '调研 写作 模板 research writing',
    deps: '服务器可以访问该公开网页',
    body: '填入写作主题与公开网页地址。Relay 读取页面正文，返回附有来源的素材，可交给 Agent 写成初稿。',
    workflow: {
      inputs: [
        { name: 'topic', description: '要调研的主题', required: true },
        { name: 'url', description: '公开网页链接（HTML 或文本）', required: true },
      ],
      steps: [
        { id: 'source', title: '读取来源正文', type: 'fetch', url: '{{inputs.url}}' },
        { id: 'material', title: '整理带出处的素材', type: 'template',
          template: '# {{inputs.topic}}\n\n来源：{{inputs.url}}\n\n{{steps.source.output}}' },
      ],
      output: '{{steps.material.output}}',
    },
  },
];

export const starterAgents = [
  { id: 'agent-assistant', name: '我的 Agent', allRead: true, collections: ['starter'], exec: [] },
];
