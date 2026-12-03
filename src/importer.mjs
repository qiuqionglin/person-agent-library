// 导入与导出
//   parseImport    — 识别粘贴/上传内容的类型，生成草稿（链接会真实抓取网页正文）
//   exportSkill    — 把 Skill 导出为标准目录结构（SKILL.md + 附属文件），JSON 形式给前端打包下载
//   exportLibrary / importLibrary — 全库备份与恢复（不包含任何凭证明文）
//   exportBundle / importBundle  — 全部能力导出成文件夹（标准 SKILL.md）/ 从文件夹或 zip 批量导入
import { safeFetch, htmlToText } from './net.mjs';
import { HttpError, iso, uid } from './util.mjs';
import { db, tables } from './store.mjs';
import { applyExecution, normalizeAbility, normalizeSiteUrl, getCollection, bumpVersion } from './library.mjs';
import { documentRef, hasOriginal, originalBase64, saveOriginal } from './documents.mjs';
import { normalizeLoginPath } from './site-login.mjs';

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return {};
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+)\s*:\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

/** 从 mcpServers 配置里取第一个服务，转成上游配置 */
function upstreamFromConfig(json) {
  const servers = json.mcpServers || json.servers || (json.command || json.url ? { server: json } : null);
  if (!servers) return null;
  const [name, cfg] = Object.entries(servers)[0] || [];
  if (!cfg) return null;
  if (cfg.command) {
    return {
      name,
      upstream: {
        transport: 'stdio',
        command: String(cfg.command),
        args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
        cwd: cfg.cwd ? String(cfg.cwd) : '',
        env: cfg.env && typeof cfg.env === 'object' ? cfg.env : undefined,
      },
    };
  }
  const url = cfg.url || cfg.serverUrl || cfg.endpoint;
  if (url) {
    const transport = cfg.type === 'sse' || cfg.transport === 'sse' || /\/sse\/?$/.test(url) ? 'sse' : 'http';
    return { name, upstream: { transport, url: String(url), headers: cfg.headers && typeof cfg.headers === 'object' ? cfg.headers : undefined } };
  }
  return null;
}

/**
 * 识别导入内容。
 * input: { raw, fileName, files: [{ name, content }] }
 * 返回 { draft, notes: [] }
 */
export async function parseImport({ raw = '', fileName = '', files = [] } = {}) {
  const text = String(raw || '').trim();
  const notes = [];
  if (!text && !files.length) throw new HttpError(400, '内容为空');

  // 1. 链接：真实抓取网页正文
  if (/^https?:\/\/\S+$/.test(text)) {
    let r;
    try {
      r = await safeFetch(text, { timeoutMs: 20000, maxBytes: 3 * 1024 * 1024 });
    } catch (e) {
      throw new HttpError(e.status || 502, `抓取失败：${e.message}`);
    }
    if (!r.ok) throw new HttpError(502, `抓取失败：对方返回 HTTP ${r.status}`);
    const host = new URL(r.url).hostname.replace(/^www\./, '');
    // GitHub 上的 SKILL.md / raw 文件：直接按文本处理
    const isText = /text\/(plain|markdown)|application\/(json|x-yaml)/i.test(r.contentType) || /\.(md|txt|json|ya?ml)(\?|$)/i.test(r.url);
    if (isText && !/html/i.test(r.contentType)) {
      notes.push(`已从 ${host} 下载文本（${r.bytes} 字节）`);
      const sub = await parseImport({ raw: r.text, fileName: decodeURIComponent(new URL(r.url).pathname.split('/').pop() || '') });
      sub.draft.source = r.url;
      return { draft: sub.draft, notes: [...notes, ...sub.notes] };
    }
    const page = htmlToText(r.text, r.url);
    const body = [`# ${page.title || host}`, '', `来源：${r.url}`, '', page.description ? `> ${page.description}\n` : '', page.text]
      .filter((x) => x !== '').join('\n').slice(0, 300000);
    notes.push(`已抓取网页正文 ${page.text.length} 字${r.truncated ? '（页面过大，已截断）' : ''}`);
    return {
      draft: {
        name: (page.title || host).slice(0, 80),
        kind: 'Resource',
        desc: (page.description || page.text.slice(0, 120)).replace(/\s+/g, ' ').slice(0, 200),
        body,
        source: r.url,
        deps: '无额外依赖',
        keywords: host,
        enabled: false,
        assets: [],
        collectionIds: [],
      },
      notes,
    };
  }

  // 2. MCP 配置：解析出上游连接
  if (/^\s*[{[]/.test(text) && /mcpServers|"command"\s*:|"url"\s*:|inputSchema/.test(text)) {
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非严格 JSON，按文本收藏 */ }
    const up = json ? upstreamFromConfig(json) : null;
    if (up) {
      const hasSecret = up.upstream.env || up.upstream.headers;
      notes.push(`识别到上游 MCP 服务「${up.name}」（${up.upstream.transport === 'stdio' ? '本地命令' : up.upstream.transport.toUpperCase()}）`);
      if (hasSecret) notes.push('配置里的密钥 / 请求头会加密保存，不会出现在能力正文中');
      // 正文里去掉机密值
      const safe = JSON.parse(JSON.stringify(json));
      for (const cfg of Object.values(safe.mcpServers || safe.servers || {})) {
        if (cfg?.env) for (const k of Object.keys(cfg.env)) cfg.env[k] = '••••';
        if (cfg?.headers) for (const k of Object.keys(cfg.headers)) cfg.headers[k] = '••••';
      }
      return {
        draft: {
          name: up.name, kind: 'MCP', desc: `上游 MCP 服务 ${up.name}`,
          body: JSON.stringify(safe, null, 2), source: fileName ? `上传文件 / ${fileName}` : '手动收藏',
          deps: up.upstream.transport === 'stdio' ? `需要服务器能运行：${up.upstream.command}` : '需要上游服务可访问',
          keywords: up.name, enabled: false, assets: [], collectionIds: [],
          upstream: up.upstream,
        },
        notes,
      };
    }
    if (json?.name && json?.inputSchema) {
      notes.push('这是单个工具的定义，需要再填写上游服务地址才能调用');
      return {
        draft: {
          name: String(json.name), kind: 'MCP', desc: String(json.description || '待配置上游的 MCP 工具'),
          body: JSON.stringify(json, null, 2), source: '手动收藏', deps: '需要配置上游 MCP 服务',
          keywords: String(json.name), enabled: false, assets: [], collectionIds: [],
          upstream: { transport: 'http', url: '', tool: String(json.name) },
        },
        notes,
      };
    }
  }

  // 3. Skill（SKILL.md 或带 frontmatter 的 Markdown；可附带多个资源文件）
  const fm = frontmatter(text);
  if (fm.name || /^skill\.md$/i.test(fileName)) {
    const assets = files.filter((f) => f && f.name && !/(^|\/)skill\.md$/i.test(f.name)).map((f) => ({ name: String(f.name).replace(/^[^/]+\/(?=.+\/)/, ''), content: String(f.content ?? '') }));
    if (assets.length) notes.push(`附带 ${assets.length} 个资源文件`);
    return {
      draft: {
        name: fm.name || fileName.replace(/\.md$/i, '') || '新 Skill',
        kind: 'Skill',
        desc: fm.description || '导入的技能说明',
        body: text,
        source: fileName ? `上传文件 / ${fileName}` : '手动收藏',
        deps: fm['allowed-tools'] ? `需要宿主工具：${fm['allowed-tools']}` : '需要宿主具备说明中描述的能力',
        keywords: [fm.name, fm.description].filter(Boolean).join(' '),
        enabled: false, assets, collectionIds: [],
      },
      notes,
    };
  }

  // 4. Workflow：「步骤：A → B → C」式的说明，生成可编辑的模板步骤
  if (/流程|步骤[：:]|workflow|→/i.test(text)) {
    const title = /^#\s*(.+)$/m.exec(text)?.[1]?.trim() || '新工作流';
    notes.push('已收藏流程说明；在「执行步骤」中把每一步绑定到具体能力后即可运行');
    return {
      draft: {
        name: title, kind: 'Workflow', desc: '收藏的工作流说明', body: text,
        source: fileName ? `上传文件 / ${fileName}` : '手动收藏', deps: '需要配置执行步骤',
        keywords: title, enabled: false, assets: [], collectionIds: [],
      },
      notes,
    };
  }

  // 5. 其它：当作 Prompt；识别 {{变量}}
  const vars = [...new Set([...text.matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => m[1]))];
  if (vars.length) notes.push(`识别到变量：${vars.join('、')}`);
  const title = /^#\s*(.+)$/m.exec(text)?.[1]?.trim() || text.slice(0, 24).replace(/\s+/g, ' ').trim();
  return {
    draft: {
      name: title || '新 Prompt', kind: 'Prompt', desc: text.slice(0, 90).replace(/\s+/g, ' '),
      body: text, source: fileName ? `上传文件 / ${fileName}` : '手动收藏',
      deps: vars.length ? `变量：${vars.join('、')}` : '无额外依赖', keywords: '', enabled: false, assets: [], collectionIds: [],
    },
    notes,
  };
}

/** Skill → 文件列表（SKILL.md 在根目录） */
export function exportSkill(a) {
  const slug = slugOf(a.name);
  let body = a.body || '';
  if (a.kind === 'Skill' && !/^---\r?\n/.test(body)) {
    body = `---\nname: ${slug}\ndescription: ${(a.desc || '').replace(/\n/g, ' ')}\n---\n\n${body}`;
  }
  const main = a.kind === 'Skill' ? 'SKILL.md' : a.kind === 'Prompt' ? 'prompt.md' : a.kind === 'MCP' ? 'mcp.json' : 'README.md';
  return {
    folder: slug,
    files: [{ name: main, content: body }, ...a.assets.map((x) => ({ name: x.name, content: x.content }))],
  };
}

function slugOf(name) {
  return String(name || 'item').trim().replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}

/* ---------------- 全部能力导出为文件夹（可直接给其它工具使用，也能被 Relay 完整还原） ---------------- */

// 只跳过版本库/系统杂项和隐藏文件（.DS_Store、.env 等）；.claude/ 这类隐藏目录照常读取
export const JUNK_PATH = /(^|\/)(__MACOSX|\.git|\.svn|\.hg|node_modules|__pycache__|\.venv|\.idea|\.vscode)(\/|$)|(^|\/)(\.[^/]*|Thumbs\.db|desktop\.ini)$/i;
const BUNDLE_FORMAT = 'relay-bundle@1';
const KIND_DIR = { Skill: 'skills', Prompt: 'prompts', MCP: 'tools', Workflow: 'workflows', Resource: 'resources' };

/**
 * 导出为文件列表：
 *   manifest.json                     — 格式标记、导出时间、集合列表
 *   skills/<名称>/SKILL.md            — 标准 Skill 目录（附属文件按原路径放在同级）
 *   skills/<名称>/relay.json          — Relay 元数据（集合、关键词、版本、执行配置；不含凭证）
 *   prompts/<名称>/prompt.md …        — 其它类型同理
 * 不包含任何密码、令牌、Cookie、API Key。
 */
export function exportBundle({ ids, sync = false, dirHints = null } = {}) {
  const list = db.db[tables.ABILITIES].filter((a) => !a.deletedAt && (!ids || ids.includes(a.id)));
  const files = [];
  const used = new Set();
  const dirs = {};
  // 同步时沿用仓库里已有的文件夹名（改名不搬家）；先占用提示里的目录，再给其余能力分配
  if (dirHints) {
    for (const a of list) {
      const h = dirHints[a.id];
      if (h && h.split('/').length === 2 && h.startsWith(`${KIND_DIR[a.kind]}/`) && !used.has(h)) { dirs[a.id] = h; used.add(h); }
    }
  }
  for (const a of list) {
    if (!dirs[a.id]) {
      const base = `${KIND_DIR[a.kind] || 'other'}/${slugOf(a.name)}`;
      let dir = base;
      for (let n = 2; used.has(dir); n++) dir = `${base}-${n}`;
      used.add(dir);
      dirs[a.id] = dir;
    }
    const dir = dirs[a.id];
    const one = exportSkill(a);
    for (const f of one.files) files.push({ name: `${dir}/${f.name}`, content: f.content });
    if (!sync && hasOriginal(a.document)) {
      files.push({ name: dir + '/original/' + a.document.name, encoding: 'base64', content: originalBase64(a.document) });
    }
    const { upstream, http, workflow } = a;
    const meta = {
      id: a.id, name: a.name, kind: a.kind, desc: a.desc,
      collections: a.collectionIds.map((id) => getCollection(id)?.name).filter(Boolean),
      keywords: a.keywords, source: a.source, deps: a.deps,
      enabled: a.enabled, requireApproval: !!a.requireApproval,
      version: a.version, versions: (a.versions || []).slice(0, 20),
      main: one.files[0].name,
      document: a.document,
      upstream: upstream ? (({ headersSealed, envSealed, lastTools, lastCheckedAt, lastError, ...u }) => ({ ...u, needsSecrets: !!(headersSealed || envSealed || a.syncNeedsSecrets) }))(upstream) : undefined,
      http: http ? (({ headersSealed, ...h }) => ({ ...h, needsSecrets: !!(headersSealed || a.syncNeedsSecrets) }))(http) : undefined,
      workflow: workflow ? { ...workflow, schedule: workflow.schedule ? { ...workflow.schedule, nextRunAt: null, lastRunAt: null } : null } : undefined,
      createdAt: a.createdAt, updatedAt: a.updatedAt,
    };
    if (sync) {
      // 同步用的内容必须只随内容变化：去掉时间戳和版本计数（历史由 Git 提交记录承担）
      delete meta.version; delete meta.versions; delete meta.createdAt; delete meta.updatedAt;
    }
    files.push({ name: `${dir}/relay.json`, content: JSON.stringify(meta, null, 2) });
  }
  if (sync) {
    const collections = db.db[tables.COLLECTIONS]
      .map(({ name, desc, color }) => ({ name, desc: desc || '', color: color || '' }))
      .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    files.unshift({ name: 'manifest.json', content: JSON.stringify({ format: BUNDLE_FORMAT, collections }, null, 2) });
    return { files, count: list.length, dirs };
  }
  files.unshift({
    name: 'manifest.json',
    content: JSON.stringify({
      format: BUNDLE_FORMAT,
      exportedAt: iso(),
      count: list.length,
      collections: db.db[tables.COLLECTIONS].map(({ id, name, desc, color }) => ({ id, name, desc, color })),
      note: '每个能力一个文件夹。skills/ 下的文件夹是标准 SKILL.md 格式，可以直接放进 ~/.claude/skills/ 使用。不包含任何密码、令牌、Cookie 或 API Key。',
    }, null, 2),
  });
  files.push({ name: 'README.md', content: bundleReadme(list.length) });
  return { files, count: list.length, dirs };
}

function bundleReadme(n) {
  return `# Relay 导出（${n} 项能力）

- \`skills/\`：Skill，每个文件夹一个，主文件是 \`SKILL.md\`。可以直接复制到 \`~/.claude/skills/\` 给 Claude Code 使用。
- \`prompts/\`：提示词，主文件 \`prompt.md\`，\`{{变量}}\` 处需要替换。
- \`tools/\`、\`workflows/\`、\`resources/\`：工具定义、流程说明和资料。
- 每个文件夹里的 \`relay.json\` 记录了集合、关键词、版本历史和执行配置，用于导回 Relay 时完整还原。

导回 Relay：网页「设置 → 导入」，选择这个 zip 即可。API Key、请求头、网站登录不会被导出，导入后需要重新填写。
`;
}

/**
 * 导入文件列表（zip 解开后的内容，或直接选择的文件夹）。
 * 识别规则：
 *   - 含 relay.json 的文件夹：按 Relay 元数据完整还原
 *   - 含 SKILL.md 的文件夹：作为 Skill 导入，同目录其它文件作为附属资源
 *   - 其它单个 .md / .txt：作为 Prompt 导入（prompts/ 目录下）或资料
 * mode: 'skip'（同名跳过，默认）| 'copy'（同名另存一份）| 'overwrite'（覆盖同名）
 */
export function importBundle(files, { mode = 'skip', matchById = false, reason = 'import' } = {}) {
  const clean = (files || [])
    .filter((f) => f && typeof f.name === 'string' && typeof f.content === 'string')
    .map((f) => ({ name: f.name.replace(/\\/g, '/').replace(/^\.?\//, ''), content: f.content, encoding: f.encoding }))
    .filter((f) => !JUNK_PATH.test(f.name) || (f.encoding === 'base64' && /(?:^|\/)original\/[^/]+$/.test(f.name) && !JUNK_PATH.test(f.name.slice(0, f.name.lastIndexOf('/')))));
  if (!clean.length) throw new HttpError(400, '没有可导入的文件');

  // 去掉公共根目录（例如 zip 里多包了一层 relay-export/）
  const firstSeg = (n) => n.split('/')[0];
  const roots = new Set(clean.map((f) => firstSeg(f.name)));
  let files2 = clean;
  if (roots.size === 1 && clean.every((f) => f.name.includes('/'))) {
    const r = [...roots][0];
    const hasRootItem = clean.some((f) => f.name === r + '/SKILL.md' || f.name === r + '/relay.json');
    if (!['skills', 'prompts', 'tools', 'workflows', 'resources'].includes(r) && !hasRootItem) {
      files2 = clean.map((f) => ({ ...f, name: f.name.slice(r.length + 1) }));
    }
  }
  if (files2.some((f) => f.name === 'relay.json')) files2 = files2.map((f) => ({ ...f, name: 'item/' + f.name }));

  const manifest = files2.find((f) => f.name === 'manifest.json');
  let collectionsByName = new Map(db.db[tables.COLLECTIONS].map((c) => [c.name, c]));
  const stat = { created: 0, updated: 0, skipped: 0, collections: 0, items: [] };

  // 先建集合
  if (manifest) {
    try {
      const m = JSON.parse(manifest.content);
      for (const c of m.collections || []) {
        if (!c?.name || collectionsByName.has(c.name)) continue;
        const rec = { id: uid('col'), name: String(c.name).slice(0, 80), desc: String(c.desc || '').slice(0, 300), color: c.color || '#6e79bd', createdAt: iso() };
        db.db[tables.COLLECTIONS].push(rec);
        collectionsByName.set(rec.name, rec);
        stat.collections++;
      }
    } catch { /* manifest 损坏不影响导入能力本身 */ }
  }
  const ensureCollection = (name) => {
    if (!name) return null;
    if (!collectionsByName.has(name)) {
      const rec = { id: uid('col'), name: String(name).slice(0, 80), desc: '', color: '#6e79bd', createdAt: iso() };
      db.db[tables.COLLECTIONS].push(rec);
      collectionsByName.set(name, rec);
      stat.collections++;
    }
    return collectionsByName.get(name).id;
  };

  // 按文件夹分组
  const groups = new Map();
  for (const f of files2) {
    if (['manifest.json', 'README.md'].includes(f.name)) continue;
    const parts = f.name.split('/');
    let dir;
    if (parts.length >= 3 && Object.values(KIND_DIR).includes(parts[0])) dir = parts.slice(0, 2).join('/');
    else {
      // 普通 Skill 目录：找最近的含 SKILL.md / relay.json 的祖先目录；
      // 没有这样的目录时每个文件各算一项（零散的 .md 不会被同一个文件夹合并成一项）
      let found = null;
      for (let i = parts.length - 1; i >= 1; i--) {
        const d = parts.slice(0, i).join('/');
        if (files2.some((x) => x.name === `${d}/SKILL.md` || x.name === `${d}/skill.md` || x.name === `${d}/relay.json`)) { found = d; break; }
      }
      dir = found || `__single__/${parts[parts.length - 1]}`;
    }
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push({ ...f, rel: dir.startsWith('__single__/') ? f.name : f.name.slice(dir.length + 1) });
  }

  for (const [dir, list] of groups) {
    const metaFile = list.find((f) => f.rel === 'relay.json');
    let meta = null;
    if (metaFile) { try { meta = JSON.parse(metaFile.content); } catch { meta = null; } }
    const skillMd = list.find((f) => /^skill\.md$/i.test(f.rel));
    const mainName = meta?.main || (skillMd ? skillMd.rel : null);
    let main = mainName ? list.find((f) => f.rel === mainName) : null;
    if (!main) main = list.find((f) => /\.(md|txt)$/i.test(f.rel)) || list.find((f) => f.rel !== 'relay.json');
    if (!main) continue;

    // 路径里出现的已知目录名（skills/prompts/tools/...）决定类型；零散文件再按内容判断
    const knownKind = dir.split('/').map((seg) => Object.entries(KIND_DIR).find(([, v]) => v === seg)?.[0]).find(Boolean);
    let kind = meta?.kind;
    if (!kind) {
      if (skillMd) kind = 'Skill';
      else if (knownKind) kind = knownKind;
      else if (/\{\{\s*[\w-]+\s*\}\}/.test(main.content)) kind = 'Prompt';
      else kind = 'Resource';
    }
    if (dir.startsWith('__single__/') && !/\.(md|txt)$/i.test(main.rel)) continue;
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(main.content)?.[1] || '';
    const fmName = /^name:\s*(.+)$/m.exec(fm)?.[1]?.trim().replace(/^["']|["']$/g, '');
    const fmDesc = /^description:\s*(.+)$/m.exec(fm)?.[1]?.trim().replace(/^["']|["']$/g, '');
    const folderName = dir.startsWith('__single__/') ? main.rel.split('/').pop().replace(/\.(md|txt)$/i, '') : dir.split('/').pop();
    const name = (meta?.name || fmName || folderName || '导入的能力').slice(0, 120);
    const document = kind === 'Resource' ? documentRef(meta?.document) : undefined;
    const original = document && list.find((f) => f.rel === 'original/' + document.name);
    if (original) {
      if (original.encoding !== 'base64') throw new HttpError(400, '文档原件缺少二进制编码');
      saveOriginal(document.name, original.content, document);
    }
    const assets = list
      .filter((f) => f !== main && f !== original && f.rel !== 'relay.json')
      .slice(0, 100)
      .map((f) => ({ name: f.rel.slice(0, 300), content: f.content.slice(0, 400000) }));

    const input = {
      name,
      kind,
      desc: meta?.desc ?? fmDesc ?? main.content.replace(/^---[\s\S]*?---/, '').trim().slice(0, 120).replace(/\s+/g, ' '),
      body: main.content,
      document,
      assets,
      keywords: meta ? String(meta.keywords || '') : [fmName, fmDesc].filter(Boolean).join(' '),
      source: meta ? String(meta.source || '') : `导入 / ${dir.startsWith('__single__/') ? main.rel : dir}`,
      deps: meta?.deps || '',
      enabled: meta ? !!meta.enabled : false,
      requireApproval: !!meta?.requireApproval,
      collectionIds: (meta?.collections || []).map(ensureCollection).filter(Boolean),
    };

    // 同步：按 relay.json 里的 id 对应（改名也能对上；回收站里的会被恢复）。普通导入：按名称 + 类型对应
    let existing;
    if (matchById && meta?.id) {
      existing = db.db[tables.ABILITIES].find((a) => a.id === meta.id) || null;
      if (existing?.deletedAt) delete existing.deletedAt;
    } else {
      existing = db.db[tables.ABILITIES].find((a) => !a.deletedAt && a.name === name && a.kind === kind) || null;
    }
    const needsSecrets = !!(meta?.upstream?.needsSecrets || meta?.http?.needsSecrets);
    if (existing && mode === 'skip') { stat.skipped++; stat.items.push({ name, kind, action: 'skipped', id: existing.id, dir }); continue; }
    if (existing && mode === 'overwrite') {
      const prev = { ...existing };
      const next = normalizeAbility(input, existing);
      bumpVersion(existing, reason, prev);
      Object.assign(existing, next, { version: existing.version + 1, updatedAt: iso() });
      applyExecution(existing, {
        upstream: meta?.upstream ? { ...meta.upstream, headers: undefined, env: undefined } : undefined,
        http: meta?.http ? { ...meta.http, headers: undefined } : undefined,
        workflow: meta?.workflow,
      });
      if (meta) existing.syncNeedsSecrets = needsSecrets;
      stat.updated++;
      stat.items.push({ name, kind, action: 'updated', id: existing.id, dir });
      continue;
    }
    const finalName = existing && mode === 'copy' ? `${name}（导入）` : name;
    const rec = normalizeAbility({ ...input, name: finalName }, null);
    const ability = {
      ...rec,
      id: matchById && meta?.id && /^[\w-]{1,80}$/.test(meta.id) && !db.db[tables.ABILITIES].some((a) => a.id === meta.id) ? meta.id : uid('ability'),
      version: Number(meta?.version) || 1,
      versions: Array.isArray(meta?.versions) ? meta.versions.slice(0, 50) : [],
      createdAt: meta?.createdAt || iso(),
      updatedAt: iso(),
    };
    applyExecution(ability, {
      upstream: meta?.upstream ? { ...meta.upstream, headers: undefined, env: undefined } : undefined,
      http: meta?.http ? { ...meta.http, headers: undefined } : undefined,
      workflow: meta?.workflow,
    });
    if (meta) ability.syncNeedsSecrets = needsSecrets;
    db.db[tables.ABILITIES].unshift(ability);
    stat.created++;
    stat.items.push({ name: finalName, kind, action: 'created', id: ability.id, dir, needsSecrets });
  }
  db.save();
  return stat;
}

/* ---------------- 全库备份 / 恢复 ---------------- */

const BACKUP_FORMAT = 'relay-backup@1';

export function exportLibrary() {
  const originals = {};
  const strip = (a) => {
    const { upstream, http, ...rest } = a;
    const out = { ...rest };
    if (a.document && !(a.document.sha256 in originals) && hasOriginal(a.document)) {
      originals[a.document.sha256] = originalBase64(a.document);
    }
    // 执行配置保留结构，凭证一律不导出（导入后需重新填写）
    if (upstream) { const { headersSealed, envSealed, ...u } = upstream; out.upstream = { ...u, secretsOmitted: !!(headersSealed || envSealed) }; }
    if (http) { const { headersSealed, ...h } = http; out.http = { ...h, secretsOmitted: !!headersSealed }; }
    return out;
  };
  return {
    format: BACKUP_FORMAT,
    exportedAt: iso(),
    collections: db.db[tables.COLLECTIONS],
    abilities: db.db[tables.ABILITIES].filter((a) => !a.deletedAt).map(strip),
    originals,
    agents: db.db[tables.AGENTS].map(({ id, name, allRead, collections, exec }) => ({ id, name, allRead, collections, exec })),
    sites: db.db[tables.SITES].map((s) => ({
      ...s,
      accounts: s.accounts.map(({ sessionSealed, credentialsSealed, devicePolicyHash, deviceBrowser, ...acc }) => ({ ...acc, state: acc.mode === 'public' ? 'active' : 'pending' })),
    })),
    note: '本备份不包含任何密码、令牌、Cookie 或上游凭证；恢复后需要重新连接账号、填写凭证、生成访问令牌。',
  };
}

/** 合并导入：已存在的同 id 记录跳过（或在 overwrite 时覆盖），返回统计 */
export function importLibrary(data, { overwrite = false } = {}) {
  if (!data || data.format !== BACKUP_FORMAT) throw new HttpError(400, '不是 Relay 的备份文件');
  for (const a of data.abilities || []) {
    const ref = documentRef(a?.document);
    if (ref && Object.hasOwn(data.originals || {}, ref.sha256)) saveOriginal(ref.name, data.originals[ref.sha256], ref);
  }
  const stat = { collections: 0, abilities: 0, agents: 0, sites: 0, skipped: 0 };
  const upsert = (table, rec, key) => {
    const list = db.db[table];
    const i = list.findIndex((x) => x.id === rec.id);
    if (i >= 0 && !overwrite) { stat.skipped++; return false; }
    if (i >= 0) list[i] = rec; else list.push(rec);
    stat[key]++;
    return true;
  };
  for (const c of data.collections || []) if (c?.id && c?.name) upsert(tables.COLLECTIONS, { id: c.id, name: c.name, desc: c.desc || '', color: c.color || '#6e79bd', createdAt: c.createdAt || iso() }, 'collections');
  for (const a of data.abilities || []) {
    if (!a?.id || !a?.name) continue;
    const base = normalizeAbility(a, null);
    const rec = { ...base, id: a.id, version: Number(a.version) || 1, versions: Array.isArray(a.versions) ? a.versions.slice(0, 50) : [], createdAt: a.createdAt || iso(), updatedAt: iso() };
    rec.collectionIds = (a.collectionIds || []).filter((id) => getCollection(id));
    applyExecution(rec, {
      upstream: a.upstream ? { ...a.upstream, headers: undefined, env: undefined } : undefined,
      http: a.http ? { ...a.http, headers: undefined } : undefined,
      workflow: a.workflow,
    });
    upsert(tables.ABILITIES, rec, 'abilities');
  }
  for (const g of data.agents || []) if (g?.id && g?.name) upsert(tables.AGENTS, { id: g.id, name: g.name, allRead: !!g.allRead, collections: g.collections || [], exec: g.exec || [], createdAt: iso() }, 'agents');
  for (const s of data.sites || []) {
    if (!s?.id || !s?.url) continue;
    try { normalizeSiteUrl(s.url); } catch { stat.skipped++; continue; }
    let loginPath;
    try { loginPath = normalizeLoginPath(s.loginPath, s.url); } catch { loginPath = ''; }
    upsert(tables.SITES, {
      ...s, loginPath,
      accounts: (s.accounts || []).map(({ devicePolicyHash, deviceBrowser, ...acc }) => ({ ...acc, id: acc.id || uid('acc'), sessionSealed: null, credentialsSealed: null, state: acc.mode === 'public' ? 'active' : 'pending' })),
    }, 'sites');
  }
  db.save();
  return stat;
}
