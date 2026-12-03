/* 个人 Agent 能力库 — 画廊式前端 */
import { renderProjects } from './projects.js';
import { renderWorkers } from './workers.js';
import { renderCatalog, activityNavigation } from './resources.js';
import { openDocumentPreview } from './document-preview.js';

/* ============================== 基础工具 ============================== */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const E = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const esc = E;
const siteName = document.title;

const I = {
  library: '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="16" rx="1"/><path d="m17 5 3-1 4 15-3 1z" transform="translate(-1 0)"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  plug: '<path d="M12 22v-5M8 3v5m8-5v5M6 8h12v4a6 6 0 0 1-12 0z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5M12 7v5l3 2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  skill: '<path d="M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5"/>',
  prompt: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 8 3 3-3 3m6 0h4"/>',
  tool: '<path d="m10 13 4-4M8.5 16.5l-2 2a3.5 3.5 0 0 1-5-5l5-5a3.5 3.5 0 0 1 5 0M15.5 7.5l2-2a3.5 3.5 0 0 1 5 5l-5 5a3.5 3.5 0 0 1-5 0"/>',
  workflow: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M6 9v9h9M9 6h9v9"/>',
  resource: '<path d="M5 3h10l4 4v14H5zM15 3v5h4M8 12h8M8 16h6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  chev: '<path d="m9 18 6-6-6-6"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  edit: '<path d="m16 4 4 4L8 20H4v-4zM14 6l4 4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  play: '<path d="m8 4 13 8-13 8z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6m4-6v6"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  user: '<circle cx="12" cy="8" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8 3 3-2 2 2 2-2 2-2-2-2 2"/>',
  logout: '<path d="M15 3h4a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  run: '<path d="M5 4h14v16H5z" opacity=".001"/><path d="M8 5v14l11-7z"/>',
  activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 21h16"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5"/>',
  wifi: '<path d="M5 12.6a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 20h.01"/>',
  restore: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"/>',
  zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  cloud: '<path d="M7 18a5 5 0 0 1-.5-9.97A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>',
};

const ic = (name, small = false) => `<svg class="icon ${small ? 'smicon' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name] || I.resource}</svg>`;

const KIND = {
  Skill: { icon: 'skill', bg: '#efeefb', fg: '#6357a8', label: 'Skill' },
  Prompt: { icon: 'prompt', bg: '#eaf1fc', fg: '#4a6da0', label: 'Prompt' },
  MCP: { icon: 'tool', bg: '#e8f5ef', fg: '#2a8060', label: 'MCP 工具' },
  Workflow: { icon: 'workflow', bg: '#fdf2e3', fg: '#a26a28', label: 'Workflow' },
  Resource: { icon: 'resource', bg: '#eef2f4', fg: '#647a86', label: '资料' },
};
// 导入时跳过的杂项：版本库/系统文件与隐藏文件；.claude/ 这类隐藏目录照常读取（与服务端 importer.mjs 保持一致）
const JUNK_PATH = /(^|\/)(__MACOSX|\.git|\.svn|\.hg|node_modules|__pycache__|\.venv|\.idea|\.vscode)(\/|$)|(^|\/)(\.[^/]*|Thumbs\.db|desktop\.ini)$/i;
const KIND_ORDER = ['all', 'Skill', 'Prompt', 'MCP', 'Workflow', 'Resource'];
const KIND_NAV = { all: '全部', Skill: 'Skills', Prompt: 'Prompts', MCP: 'MCP', Workflow: 'Workflows', Resource: '资料' };

// 类型配色由 CSS 的 [data-k] 规则提供（含深色模式），这里只输出类型名
const kAttr = (k) => `data-k="${KIND[k] ? k : 'Resource'}"`;
const kicon = (k) => `<span class="kicon" ${kAttr(k)}>${ic(KIND[k]?.icon || 'resource')}</span>`;
const ktag = (k) => `<span class="kind-tag" ${kAttr(k)}>${E(KIND[k]?.label || k)}</span>`;

const METHODS = { device: '本机浏览器', browser: '服务器浏览器', api: 'API 凭证', public: '公开访问' };
const METHOD_HINT = {
  device: '登录和 Agent 操作都在本机 Chrome 中完成。可沿用日常 Chrome 的登录状态，也可给该账号使用独立窗口。',
  browser: '连接服务器会话后，服务器上的 Agent 可使用单独保存的加密会话。',
  api: '填写网站提供的 API Key / Token（以请求头形式保存，加密存储）。',
  public: '无需登录，只读取公开页面。',
};
const SCOPES = { read: '只读 / 检索', work: '交互与草稿', write: '可提交（每次需确认）', full: '完全访问（无需逐次确认）' };
const SCOPE_HINT = {
  read: '授权的 Agent 可以读取页面和查询数据。',
  work: '授权的 Agent 可以读取页面并处理草稿。对外提交需要更高的权限。',
  write: '发布、修改和删除操作会进入「待确认」，由你逐次批准。',
  full: '授权的 Agent 可以直接在站内读取、发布、修改和删除，使用此账号已有的权限。',
};

const stateTag = (a) => !a.enabled
  ? '<span class="state off">未启用</span>'
  : a.ready === 'config'
    ? '<span class="state warn">待配置</span>'
    : `<span class="state">${a.mode === 'mcp' || a.mode === 'http' ? '可调用' : a.mode === 'workflow' ? '可运行' : '可读取'}</span>`;

/* ============================== 网络 ============================== */

async function api(path, { method = 'GET', body } = {}) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const res = await fetch('/api' + path, opt);
  if (res.status === 401 && !path.startsWith('/auth/')) {
    S.user = null;
    renderLogin('登录状态已失效，请重新登录');
    throw new Error('需要登录');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `请求失败（${res.status}）`);
    e.status = res.status;
    throw e;
  }
  return data;
}

/* ============================== 状态 ============================== */

const S = {
  user: null,
  config: null,
  page: 'library',
  collection: 'all',
  kind: 'all',
  filter: 'all',
  query: '',
  abilities: [],
  detail: null,
  detailTab: 'overview',
  drawerId: null,
  collections: [],
  agents: [],
  sites: [],
  logs: [],
  logFilter: 'all',
  overview: null,
  installHost: 'claude',
  freshToken: null,
  trial: { task: '帮我精读并比较两篇论文，按照研究模板输出。', agentId: null, results: [], chosen: [], stage: 0, events: [] },
  siteId: null,
  accountId: null,
  siteQuery: '',
  approvals: [],
  approvalFilter: 'pending',
  runs: [],
  runFilter: '',
  account: null,
};

/* ============================== 通用 UI ============================== */

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('bad', !!bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); return; }
  } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); toast('已复制到剪贴板'); } catch { toast('复制失败，请手动选择', true); }
  ta.remove();
}

let modalCleanup;
function modal(title, sub, body, footer = '', wide = false) {
  modalCleanup?.();
  modalCleanup = null;
  $('#modalroot').innerHTML = `
  <div class="overlay" data-overlay="1">
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head">
        <div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
        <button class="btn ghost small icon-only" aria-label="关闭" data-close="1">${ic('x')}</button>
      </div>
      <div class="modal-body">${body}</div>
      ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
    </div>
  </div>`;
  const f = $('#modalroot input:not([type=checkbox]):not([type=hidden]):not([data-no-autofocus]), #modalroot textarea, #modalroot select');
  if (f) setTimeout(() => f.focus(), 50);
}
const closeModal = () => {
  modalCleanup?.();
  modalCleanup = null;
  $('#modalroot').innerHTML = '';
};

function confirmDialog(title, message, confirmLabel, onConfirm, danger = true) {
  modal(title, '', `<p style="margin:0;font-size:13px;color:#4b5a63;line-height:1.7">${esc(message)}</p>`,
    `<button class="btn" data-close="1">取消</button><button class="btn ${danger ? 'danger' : 'primary'}" id="btn-confirm">${esc(confirmLabel)}</button>`);
  $('#btn-confirm').onclick = async () => {
    closeModal();
    try { await onConfirm(); } catch (e) { toast(e.message, true); }
  };
}

/** 返回 Promise<boolean> 的确认框：点确认 true，取消 / 关闭 false */
function confirmAsk(title, message, label, danger = false) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => { if (settled) return; settled = true; closeModal(); resolve(v); };
    modal(title, '', `<p style="margin:0;font-size:13px;color:#4b5a63;line-height:1.7">${esc(message)}</p>`,
      `<button class="btn" data-close="1">取消</button><button class="btn ${danger ? 'danger' : 'primary'}" id="btn-confirm">${esc(label)}</button>`);
    $('#btn-confirm').onclick = () => finish(true);
    const root = $('#modalroot');
    const mo = new MutationObserver(() => {
      if (!root.querySelector('.modal') && !settled) { settled = true; mo.disconnect(); resolve(false); }
    });
    mo.observe(root, { childList: true, subtree: true });
  });
}

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-close]') || e.target.matches('[data-overlay]')) closeModal();
  if (!e.target.closest('#userpop') && !e.target.closest('#userchip')) {
    const pop = $('#userpop');
    if (pop) pop.hidden = true;
    $('#userchip')?.setAttribute('aria-expanded', 'false');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if ($('#modalroot .modal')) closeModal();
    else if ($('#drawerroot .drawer')) closeDrawer();
    return;
  }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if ((e.key === '/' || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) && !typing) {
    const s = $('#q');
    if (s) { e.preventDefault(); s.focus(); s.select(); }
  }
});

const checked = (name) => $$(`input[name="${name}"]:checked`).map((x) => x.value);
const checks = (items, chosen, name, labelFn) => items.map((x) =>
  `<label class="checkline"><input type="checkbox" name="${name}" value="${esc(x.id)}" ${chosen.includes(x.id) ? 'checked' : ''}><span>${labelFn(x)}</span></label>`).join('') || '<span class="hint">暂无选项</span>';

/* ============================== 侧滑详情 ============================== */

function ensureDrawer() {
  if ($('#dw')) return;
  $('#drawerroot').innerHTML = '<div class="drawer-scrim" id="dscrim"></div><aside class="drawer" id="dw" role="dialog" aria-label="能力详情"></aside>';
  requestAnimationFrame(() => {
    $('#dscrim')?.classList.add('show');
    $('#dw')?.classList.add('show');
  });
  $('#dscrim').onclick = () => closeDrawer();
}

function closeDrawer() {
  S.drawerId = null;
  S.detail = null;
  $('#dscrim')?.classList.remove('show');
  const dw = $('#dw');
  if (dw) dw.classList.remove('show');
  $$('.card.sel').forEach((c) => c.classList.remove('sel'));
  setTimeout(() => { if (!S.drawerId) $('#drawerroot').innerHTML = ''; }, 240);
}

async function openAbility(id) {
  S.drawerId = id;
  S.detailTab = 'overview';
  S.detail = null;
  $$('.card').forEach((c) => c.classList.toggle('sel', c.dataset.id === id));
  ensureDrawer();
  const dw = $('#dw');
  dw.innerHTML = `
  <div class="drawer-head">
    <div class="drawer-eyebrow"><span>能力详情</span><span><button class="btn ghost small icon-only" data-close-drawer="1" aria-label="关闭">${ic('x')}</button></span></div>
    <div class="drawer-title"><span style="width:38px;height:38px;border-radius:11px;background:#f1f4f5;flex-shrink:0"></span>
      <div style="flex:1"><div style="height:17px;width:62%;background:#f1f4f5;border-radius:5px;margin-bottom:8px"></div><div style="height:11px;width:34%;background:#f6f8f8;border-radius:4px"></div></div></div>
    <div style="height:11px;width:90%;background:#f6f8f8;border-radius:4px;margin-top:14px"></div>
  </div>`;
  dw.querySelector('[data-close-drawer]').onclick = () => closeDrawer();
  try {
    const r = await api('/abilities/' + encodeURIComponent(id));
    if (S.drawerId !== id) return;
    S.detail = r.ability;
    S.detailTab = drawerTabs(r.ability)[0][0];
    renderDrawer();
  } catch (e) { toast(e.message, true); }
}

const MODE_TEXT = {
  mcp: '交给已连接的外部工具执行',
  http: '向配置好的服务请求数据',
  workflow: '按设定好的步骤依次执行',
  content: '把内容交给 Agent，由它按说明使用',
};

function drawerTabs(d) {
  if (d.kind === 'Workflow') return [['flow', '流程', null], ['exec', '编辑步骤', null], ['run', '运行', null], ['overview', '详情', null], ['raw', '说明', null], ['assets', '资源', d.assets.length]];
  if (d.kind === 'Skill') return [['raw', '使用说明', null], ['overview', '详情', null], ['assets', '资源', d.assets.length], ['run', '试读', null]];
  if (d.kind === 'Prompt') return [['raw', '提示词正文', null], ['overview', '详情', null], ['assets', '资源', d.assets.length], ['run', '试用', null]];
  if (d.kind === 'Resource') return [['document', '资料内容', null], ['overview', '详情', null], ['assets', '附属资源', d.assets.length]];
  const tabs = [['overview', '概览', null], ['raw', '原始内容', null], ['assets', '资源', d.assets.length]];
  if (d.kind === 'MCP') tabs.splice(1, 0, ['exec', '怎么执行', null]);
  tabs.splice(tabs.length, 0, ['run', '运行', null]);
  return tabs;
}

function flowView(d) {
  const wf = d.execution?.workflow;
  if (!wf?.steps?.length) return '<div class="empty sm"><b>还没有执行步骤</b><button class="btn small" data-goto-exec>添加步骤</button></div>';
  const types = { ability: '调用能力', fetch: '抓取网页', template: '拼接文本' };
  const describe = (value) => String(value || '').replace(/\{\{\s*(inputs|steps)\.([\w-]+)(?:\.output)?\s*\}\}/g, (original, group, id) => {
    if (group === 'inputs') {
      const field = wf.inputs.find((x) => x.name === id);
      return field ? '输入「' + (field.description || field.name) + '」' : original;
    }
    const position = wf.steps.findIndex((x) => x.id === id);
    return position < 0 ? original : '第 ' + (position + 1) + ' 步「' + (wf.steps[position].title || id) + '」的结果';
  });
  const input = wf.inputs.map((v) => esc(v.description || v.name) + ' <code>' + esc(v.name) + '</code>' + (v.required ? ' · 必填' : '')).join('<br>');
  const steps = wf.steps.map((st, i) => {
    const target = (S.abilities || []).find((a) => a.id === st.ability);
    const value = st.type === 'fetch' ? st.url : st.type === 'template' ? st.template :
      [target?.name || st.ability, st.tool, Object.keys(st.args || {}).length ? JSON.stringify(st.args) : ''].filter(Boolean).join(' · ');
    return `<li><span class="wf-num">${i + 1}</span><div><strong>${esc(st.title || st.id)}</strong> <span class="wf-type">${types[st.type] || ''}</span><pre>${esc(describe(value) || '尚未配置')}</pre></div></li>`;
  }).join('');
  const last = d.lastRun;
  const lastStatus = { ok: '成功', error: '失败', partial: '部分完成', running: '进行中' };
  return `<section class="flow-read"><h3>输入</h3><div>${input || '无需输入'}</div>
    <h3>执行顺序</h3><ol>${steps}</ol><h3>输出</h3><pre>${esc(describe(wf.output) || '最后一步的结果')}</pre>
    <h3>最近运行</h3>${last ? `<button class="btn small" data-last-run="${esc(last.id)}">${esc(lastStatus[last.status] || last.status)} · ${esc(fmtTime(last.startedAt))}　查看记录</button>` : '<span class="faint">暂无运行记录</span>'}</section>`;
}

function externalLink(value) {
  try {
    const u = new URL(value);
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : '';
  } catch { return ''; }
}

function resourceView(d) {
  const doc = d.document;
  const link = externalLink(d.source);
  let attachment = '';
  if (doc) attachment = `<div class="resource-source">${ic('resource')}<div><b>${esc(doc.name)}</b><small>${esc(prettySize(doc.size))}</small></div>
    ${doc.available ? `<span class="resource-actions">${doc.preview ? '<button class="btn small primary" data-document-preview>预览原件</button>' : ''}<a class="btn small" href="/api/abilities/${encodeURIComponent(d.id)}/document" download>${ic('download', true)} 下载原件</a></span>` : '<small>原件在上传它的服务器上</small>'}</div>`;
  if (link) attachment += `<div class="resource-source">${ic('globe')}<div><b>${esc(new URL(link).host)}</b><small>${esc(link)}</small></div>
    <a class="btn small" href="${esc(link)}" target="_blank" rel="noopener noreferrer">打开原文 ↗</a></div>`;
  if (doc?.githubUrl) attachment += `<p class="hint"><a href="${esc(doc.githubUrl)}" target="_blank" rel="noopener noreferrer">在 GitHub 查看原件 ↗</a></p>`;
  const body = d.content && d.content !== d.source ? `<pre class="resource-text">${esc(d.content)}</pre>` : '';
  if (doc?.available && !doc.preview && !body) return attachment + '<p class="hint">此格式可下载原件阅读。</p>';
  return attachment + body || '<div class="empty sm">暂无资料正文</div>';
}

function prettySize(size) {
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return Math.ceil(size / 1024) + ' KiB';
  return (size / 1024 / 1024).toFixed(1) + ' MiB';
}

function renderDrawer() {
  const d = S.detail;
  const dw = $('#dw');
  if (!d || !dw) return;
  const ex = d.execution || {};
  const colColor = (name) => S.collections.find((c) => c.name === name)?.color || '#8b9fa5';
  let body = '';
  if (S.detailTab === 'overview') {
    const needsConfig = (d.kind === 'MCP' || d.kind === 'Workflow') && !ex.mode;
    body = `
      ${needsConfig ? `<div class="callout warn" style="margin-bottom:14px">${ic('info', true)}<span>${d.kind === 'Workflow' ? '还没有设置执行步骤，Agent 暂时无法运行它。' : '还没有连接外部服务，Agent 暂时无法调用它。'}<br><button class="btn tiny" data-goto-exec="1" style="margin-top:6px">${ic('zap', true)} 去设置</button></span></div>` : ''}
      <div class="field"><span class="label">所属集合</span><div class="chips">${d.collections.length
        ? d.collections.map((n) => `<span class="chip"><span class="coll-dot" style="--c:${esc(colColor(n))}"></span>${esc(n)}</span>`).join('')
        : '<span class="faint">未分组</span>'}</div></div>
      <div class="field"><span class="label">执行方式</span><div class="val">${esc(MODE_TEXT[ex.mode] || '还不能执行，需要在「执行配置」里设置')}${ex.requireApproval ? ' · <b>每次使用前会先问你</b>' : ''}</div></div>
      ${ex.mode === 'mcp' ? `<div class="field"><span class="label">连接的服务</span><div class="val mono-s">${esc(ex.upstream.transport === 'stdio' ? `${ex.upstream.command} ${(ex.upstream.args || []).join(' ')}` : ex.upstream.url)}</div>
        <div class="hint" style="margin-top:4px">${ex.upstream.lastCheckedAt ? (ex.upstream.lastError ? `<span style="color:var(--bad)">上次连接失败：${esc(ex.upstream.lastError.slice(0, 160))}</span>` : `上次连接成功 · ${ex.upstream.lastTools.length} 个工具 · ${esc(fmtTime(ex.upstream.lastCheckedAt))}`) : '尚未测试连接'}</div></div>` : ''}
      ${ex.mode === 'http' ? `<div class="field"><span class="label">请求地址</span><div class="val mono-s">${esc(ex.http.method)} ${esc(ex.http.url)}</div></div>` : ''}
      ${ex.mode === 'workflow' ? `<div class="field"><span class="label">步骤</span><div class="val">${ex.workflow.steps.map((st, i) => `${i + 1}. ${esc(st.title || st.id)}`).join('<br>')}</div>
        ${ex.workflow.scheduleText ? `<div class="hint" style="margin-top:4px">${ic('history', true)} 定时：${esc(ex.workflow.scheduleText)}${ex.workflow.schedule?.nextRunAt ? ` · 下次 ${esc(new Date(ex.workflow.schedule.nextRunAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}` : ''}</div>` : ''}</div>` : ''}
      <div class="field"><span class="label">来源</span><div class="val">${esc(d.source || '—')}</div></div>
      <div class="field"><span class="label">运行要求</span><div class="val">${esc(d.requirements || '无额外依赖')}</div></div>
      ${d.sites?.length ? `<div class="field"><span class="label">关联网站</span><div class="chips">${d.sites.map((x) => `<span class="chip">${ic('globe', true)}${esc(x.name)}</span>`).join('')}</div></div>` : ''}
      ${d.versions?.length ? `<div class="field" style="margin-top:22px"><span class="label">历史版本</span>${d.versions.slice(0, 6).map((v) => `<div class="ver-row"><span class="faint">v${v.version} · ${esc(v.reason || '编辑')} · ${esc(fmtTime(v.savedAt))}</span><button class="btn tiny ghost" data-restore="${v.version}">回滚</button></div>`).join('')}</div>` : ''}`;
  } else if (S.detailTab === 'flow') {
    body = flowView(d);
  } else if (S.detailTab === 'document') {
    body = resourceView(d);
  } else if (S.detailTab === 'exec') {
    body = d.kind === 'Workflow' ? workflowEditor(d) : execEditor(d);
  } else if (S.detailTab === 'run') {
    body = runPanel(d);
  } else if (S.detailTab === 'raw') {
    const contentType = { Skill: '使用说明', Prompt: '提示词正文' }[d.kind];
    body = `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:9px"><span class="faint" style="font-size:11.5px">v${d.version} · ${contentType || '原始内容'}</span><button class="btn tiny" data-copybody="1">${ic('copy', true)} 复制正文</button></div><pre class="code${contentType ? ' reading-body' : ''}">${esc(d.content || '暂无内容')}</pre>`;
  } else {
    body = (d.assets.length
      ? d.assets.map((x, i) => `<button class="asset-row" data-asset="${i}">${ic('resource', true)}<span>${esc(x)}</span><span class="arr">${ic('chev', true)}</span></button>`).join('')
      : `<div class="empty sm">${ic('resource')}<b>暂无附属文件</b></div>`)
      + `<div style="margin-top:14px"><button class="btn small" data-export="1">${ic('download', true)} 导出为文件夹（.zip）</button></div>`;
  }

  dw.innerHTML = `
  <div class="drawer-head">
    <div class="drawer-eyebrow"><span>${esc(KIND[d.kind]?.label || d.kind)} 能力</span>
      <span style="display:flex;gap:8px;align-items:center">${stateTag({ ...d, mode: ex.mode })}<button class="btn ghost small icon-only" data-close-drawer="1" aria-label="关闭">${ic('x')}</button></span></div>
    <div class="drawer-title">${kicon(d.kind)}<div style="flex:1"><h2>${esc(d.name)}</h2>
      <div class="drawer-sub"><span>v${d.version}</span><span>·</span><span>${esc(fmtTime(d.updatedAt))}</span></div></div></div>
    <p class="drawer-desc">${esc(d.description)}</p>
    <div class="drawer-enable"><div><strong>${d.enabled ? '已启用' : '未启用'}</strong><small>${d.enabled ? '授权 Agent 可以发现和使用' : '仅保留在能力库中'}</small></div>
      <button class="switch ${d.enabled ? 'on' : ''}" role="switch" aria-checked="${d.enabled}" aria-label="启用能力" data-toggle-enable="1"></button></div>
  </div>
  <div class="drawer-tabs">${drawerTabs(d)
    .map(([t, n, c]) => `<button data-dtab="${t}" class="${S.detailTab === t ? 'on' : ''}">${n}${c !== null ? `<span>${c}</span>` : ''}</button>`).join('')}</div>
  <div class="drawer-body" id="dw-body">${body}</div>
  <div class="drawer-foot">
    <button class="btn" data-edit="1">${ic('edit', true)} 编辑</button>
    <button class="btn" data-simulate="1">${ic('activity', true)} 试试 Agent 怎么用</button>
    ${d.kind === 'Resource' ? '' : `<button class="btn primary" data-runtab="1">${ic('play', true)} ${d.kind === 'Skill' ? '试读' : '运行'}</button>`}
  </div>`;

  dw.querySelector('[data-close-drawer]').onclick = () => closeDrawer();
  dw.querySelector('[data-toggle-enable]').onclick = toggleEnable;
  $$('[data-dtab]', dw).forEach((b) => { b.onclick = () => { S.detailTab = b.dataset.dtab; renderDrawer(); }; });
  dw.querySelector('[data-goto-exec]')?.addEventListener('click', () => { S.detailTab = 'exec'; renderDrawer(); });
  dw.querySelector('[data-last-run]')?.addEventListener('click', (e) => runDetailModal(e.currentTarget.dataset.lastRun));
  dw.querySelector('[data-document-preview]')?.addEventListener('click', (e) => {
    modalCleanup = openDocumentPreview(d, modal, e.currentTarget);
  });
  dw.querySelector('[data-copybody]')?.addEventListener('click', () => copyText(d.content));
  dw.querySelector('[data-export]')?.addEventListener('click', () => exportAbility(d));
  $$('[data-asset]', dw).forEach((b) => { b.onclick = () => assetModal(d.id, Number(b.dataset.asset)); });
  $$('[data-restore]', dw).forEach((b) => { b.onclick = () => restoreVersion(Number(b.dataset.restore)); });
  dw.querySelector('[data-edit]').onclick = () => abilityForm({ ...d, desc: d.description, deps: d.requirements }, true);
  dw.querySelector('[data-runtab]')?.addEventListener('click', () => { S.detailTab = 'run'; renderDrawer(); });
  dw.querySelector('[data-simulate]').onclick = () => {
    S.trial.task = d.name;
    S.trial.stage = 0; S.trial.results = []; S.trial.chosen = []; S.trial.events = [];
    S.trial.agentId = S.trial.agentId || S.agents[0]?.id;
    go('trial');
  };
  if (S.detailTab === 'exec') (d.kind === 'Workflow' ? bindWorkflowEditor : bindExecEditor)(d);
  if (S.detailTab === 'run') bindRunPanel(d);
}

/* ---------------- 执行配置（MCP / HTTP 工具） ---------------- */

function kvRows(obj, name, placeholderKey, placeholderVal) {
  const rows = Object.entries(obj || {});
  if (!rows.length) rows.push(['', '']);
  return `<div class="kv-list" data-kv="${name}">${rows.map(([k, v]) => kvRow(k, v, placeholderKey, placeholderVal)).join('')}</div>
    <button class="btn tiny ghost" data-kv-add="${name}" data-pk="${esc(placeholderKey)}" data-pv="${esc(placeholderVal)}">${ic('plus', true)} 添加一项</button>`;
}
function kvRow(k = '', v = '', pk = '名称', pv = '值') {
  return `<div class="kv-row"><input class="kv-k" value="${esc(k)}" placeholder="${esc(pk)}" spellcheck="false"><input class="kv-v" type="password" value="${esc(v)}" placeholder="${esc(pv)}" autocomplete="off" spellcheck="false"><button class="btn tiny ghost icon-only" data-kv-del="1" aria-label="删除">${ic('x', true)}</button></div>`;
}
function readKv(root, name) {
  const out = {};
  $$(`[data-kv="${name}"] .kv-row`, root).forEach((r) => {
    const k = $('.kv-k', r).value.trim();
    if (k) out[k] = $('.kv-v', r).value;
  });
  return out;
}
function bindKv(root) {
  $$('[data-kv-add]', root).forEach((b) => {
    b.onclick = () => $(`[data-kv="${b.dataset.kvAdd}"]`, root).insertAdjacentHTML('beforeend', kvRow('', '', b.dataset.pk, b.dataset.pv));
  });
  root.addEventListener('click', (e) => {
    const del = e.target.closest('[data-kv-del]');
    if (del) del.closest('.kv-row').remove();
  });
}

function execEditor(d) {
  const ex = d.execution || {};
  const type = ex.http ? 'http' : 'mcp';
  const up = ex.upstream || { transport: 'http', url: '', args: [], headers: {}, env: {}, lastTools: [] };
  const h = ex.http || { method: 'GET', url: '', params: [], headers: {}, bodyTemplate: '' };
  return `
  <div class="seg-pick" id="ex-type">
    <button data-t="mcp" class="${type === 'mcp' ? 'on' : ''}"><b>连接现成的工具服务</b><small>用别人做好的工具（MCP 服务），Agent 可以直接调用</small></button>
    <button data-t="http" class="${type === 'http' ? 'on' : ''}"><b>调用一个网络服务</b><small>把某个网站或服务的接口包成可用的工具</small></button>
  </div>

  <div id="ex-mcp" ${type === 'mcp' ? '' : 'hidden'}>
    <div class="formfield"><label>连接方式</label>
      <select id="up-transport">
        <option value="http" ${up.transport === 'http' ? 'selected' : ''}>网络地址（推荐）</option>
        <option value="sse" ${up.transport === 'sse' ? 'selected' : ''}>旧式网络地址</option>
        <option value="stdio" ${up.transport === 'stdio' ? 'selected' : ''} ${S.config?.features?.stdioMcp ? '' : 'disabled'}>在服务器上运行命令（面向技术人员）</option>
      </select></div>
    <div id="up-remote" ${up.transport === 'stdio' ? 'hidden' : ''}>
      <div class="formfield"><label for="up-url">服务地址</label><input id="up-url" value="${esc(up.url || '')}" placeholder="https://example.com/mcp" spellcheck="false"></div>
      <div class="formfield"><label>需要的密钥或身份信息（加密保存）</label>${kvRows(up.headers, 'up-headers', 'Authorization', 'Bearer …')}</div>
    </div>
    <div id="up-local" ${up.transport === 'stdio' ? '' : 'hidden'}>
      <div class="formfield"><label for="up-cmd">命令</label><input id="up-cmd" value="${esc(up.command || '')}" placeholder="npx" spellcheck="false"></div>
      <div class="formfield"><label for="up-args">参数</label><input id="up-args" value="${esc((up.args || []).map((a) => /\s/.test(a) ? `"${a}"` : a).join(' '))}" placeholder="-y @modelcontextprotocol/server-filesystem /data" spellcheck="false">
        <p class="hint">命令会在能力库所在的服务器上执行。</p></div>
      <div class="formfield"><label>环境变量（加密保存）</label>${kvRows(up.env, 'up-env', 'API_KEY', '值')}</div>
    </div>
    <div class="formfield"><label for="up-tool">只开放其中一个功能（可选）</label>
      <select id="up-tool"><option value="">全部开放</option>
        ${(up.lastTools || []).map((t) => `<option value="${esc(t.name)}" ${up.tool === t.name ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        ${up.tool && !(up.lastTools || []).some((t) => t.name === up.tool) ? `<option value="${esc(up.tool)}" selected>${esc(up.tool)}</option>` : ''}
      </select></div>
    ${(up.lastTools || []).length ? `<div class="field"><span class="label">这个服务提供的功能（${up.lastTools.length}）</span>
      <div class="toollist">${up.lastTools.map((t) => `<div class="toolrow"><code>${esc(t.name)}</code><span>${esc((t.description || '').slice(0, 120))}</span></div>`).join('')}</div></div>` : ''}
  </div>

  <div id="ex-http" ${type === 'http' ? '' : 'hidden'}>
    <div class="row2" style="grid-template-columns:110px 1fr">
      <div class="formfield"><label for="h-method">请求方式</label><select id="h-method">${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((x) => `<option ${h.method === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="formfield"><label for="h-url">地址</label><input id="h-url" value="${esc(h.url || '')}" placeholder="https://api.example.com/search?q={{query}}" spellcheck="false"></div>
    </div>
    <p class="hint" style="margin:-8px 0 12px">在地址里用 <code>{{参数名}}</code> 的位置，Agent 调用时会填入你下面列出的参数。</p>
    <div class="formfield"><label>参数</label>
      <div id="h-params">${(h.params?.length ? h.params : [{ name: '', description: '', required: false, type: 'string' }]).map(paramRow).join('')}</div>
      <button class="btn tiny ghost" id="h-param-add">${ic('plus', true)} 添加参数</button></div>
    <div class="formfield" id="h-body-wrap" ${['GET', 'DELETE'].includes(h.method) ? 'hidden' : ''}><label for="h-body">发送的内容（留空则自动按参数生成）</label>
      <textarea id="h-body" rows="4" spellcheck="false" placeholder='{"query": "{{query}}"}'>${esc(h.bodyTemplate || '')}</textarea></div>
    <div class="formfield"><label>需要的密钥或身份信息（加密保存）</label>${kvRows(h.headers, 'h-headers', 'Authorization', 'Bearer …')}</div>
  </div>

  <label class="checkline" style="margin:4px 0 14px"><input type="checkbox" id="ex-approval" ${ex.requireApproval ? 'checked' : ''}><span><b>Agent 每次使用前都要先问我</b><br><small class="faint">适合会产生费用、发送消息、修改数据的工具。你自己在网页上运行时不需要确认。</small></span></label>

  <div class="formerr" id="ex-err"></div>
  <div class="ex-actions">
    <button class="btn" id="ex-test" ${type === 'mcp' ? '' : 'hidden'}>${ic('wifi', true)} 保存并检查是否连通</button>
    <button class="btn primary" id="ex-save">${ic('check', true)} 保存</button>
  </div>
  <div id="ex-result"></div>`;
}

function paramRow(p) {
  return `<div class="param-row">
    <input class="p-name" value="${esc(p.name || '')}" placeholder="参数名" spellcheck="false">
    <input class="p-desc" value="${esc(p.description || '')}" placeholder="说明">
    <select class="p-type">${['string', 'number', 'boolean'].map((t) => `<option ${p.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <label class="p-req" title="必填"><input type="checkbox" class="p-required" ${p.required ? 'checked' : ''}>必填</label>
    <button class="btn tiny ghost icon-only" data-param-del="1" aria-label="删除">${ic('x', true)}</button>
  </div>`;
}

function bindExecEditor(d) {
  const root = $('#dw-body');
  bindKv(root);
  let type = d.execution?.http ? 'http' : 'mcp';
  $$('#ex-type button', root).forEach((b) => {
    b.onclick = () => {
      type = b.dataset.t;
      $$('#ex-type button', root).forEach((x) => x.classList.toggle('on', x === b));
      $('#ex-mcp', root).hidden = type !== 'mcp';
      $('#ex-http', root).hidden = type !== 'http';
      $('#ex-test', root).hidden = type !== 'mcp';
    };
  });
  $('#up-transport', root).onchange = (e) => {
    const local = e.target.value === 'stdio';
    $('#up-remote', root).hidden = local;
    $('#up-local', root).hidden = !local;
  };
  $('#h-method', root).onchange = (e) => { $('#h-body-wrap', root).hidden = ['GET', 'DELETE'].includes(e.target.value); };
  $('#h-param-add', root).onclick = () => $('#h-params', root).insertAdjacentHTML('beforeend', paramRow({}));
  root.addEventListener('click', (e) => {
    const del = e.target.closest('[data-param-del]');
    if (del) del.closest('.param-row').remove();
  });

  const collect = () => {
    const body = { requireApproval: $('#ex-approval', root).checked };
    if (type === 'mcp') {
      const transport = $('#up-transport', root).value;
      body.upstream = {
        transport,
        url: $('#up-url', root).value.trim(),
        command: $('#up-cmd', root).value.trim(),
        args: $('#up-args', root).value,
        tool: $('#up-tool', root).value,
        headers: readKv(root, 'up-headers'),
        env: readKv(root, 'up-env'),
      };
      body.http = null;
    } else {
      body.http = {
        method: $('#h-method', root).value,
        url: $('#h-url', root).value.trim(),
        bodyTemplate: $('#h-body', root).value,
        headers: readKv(root, 'h-headers'),
        params: $$('.param-row', root).map((r) => ({
          name: $('.p-name', r).value.trim(), description: $('.p-desc', r).value.trim(),
          type: $('.p-type', r).value, required: $('.p-required', r).checked,
        })).filter((p) => p.name),
      };
      body.upstream = null;
    }
    return body;
  };

  const save = async () => {
    $('#ex-err', root).textContent = '';
    await api('/abilities/' + encodeURIComponent(d.id), { method: 'PUT', body: collect() });
    await refreshDetail(d.id);
  };

  $('#ex-save', root).onclick = async () => {
    try { await save(); toast('执行配置已保存'); } catch (e) { $('#ex-err', root).textContent = e.message; }
  };
  $('#ex-test', root).onclick = async () => {
    const btn = $('#ex-test', root);
    btn.disabled = true;
    btn.innerHTML = `${ic('refresh', true)} 正在连接…`;
    try {
      await save();
      const r = await api(`/abilities/${encodeURIComponent(d.id)}/probe`, { method: 'POST', body: {} });
      await refreshDetail(d.id);
      S.detailTab = 'exec';
      renderDrawer();
      $('#ex-result').innerHTML = `<div class="callout" style="margin-top:12px">${ic('check', true)}<span>连接成功（${r.ms}ms），上游${r.server?.name ? `「${esc(r.server.name)}」` : ''}提供 ${r.tools.length} 个工具。</span></div>`;
    } catch (e) {
      await refreshDetail(d.id).catch(() => {});
      S.detailTab = 'exec';
      renderDrawer();
      $('#ex-result').innerHTML = `<div class="callout bad" style="margin-top:12px">${ic('info', true)}<span>${esc(e.message)}</span></div>`;
    }
  };
}

async function refreshDetail(id) {
  const r = await api('/abilities/' + encodeURIComponent(id));
  if (S.drawerId === id) S.detail = r.ability;
  await reloadAbilities().catch(() => {});
  paintGallery();
  reloadOverview().catch(() => {});
}

/* ---------------- Workflow 编辑器 ---------------- */

function workflowEditor(d) {
  const wf = d.execution?.workflow || { inputs: [], steps: [], output: '', schedule: null };
  const sc = wf.schedule || { enabled: false, every: 'daily@09:00', inputs: {} };
  const others = S.abilities.filter((a) => a.id !== d.id);
  return `
  <p class="hint" style="margin:0 0 14px">按顺序执行每一步。需要用到上面「输入」时写 <code>{{inputs.名称}}</code>；需要用到前面某一步的结果时写 <code>{{steps.步骤ID.output}}</code>。</p>
  <div class="formfield"><label>输入参数</label>
    <div id="wf-inputs">${(wf.inputs.length ? wf.inputs : [{ name: '', description: '', required: false }]).map(wfInputRow).join('')}</div>
    <button class="btn tiny ghost" id="wf-input-add">${ic('plus', true)} 添加输入</button></div>

  <div class="formfield"><label>步骤</label>
    <div id="wf-steps">${wf.steps.map((st, i) => wfStepCard(st, i, others)).join('')}</div>
    <div class="wf-add">
      <button class="btn tiny" data-add-step="ability">${ic('plus', true)} 调用能力</button>
      <button class="btn tiny" data-add-step="fetch">${ic('globe', true)} 抓取网页</button>
      <button class="btn tiny" data-add-step="template">${ic('prompt', true)} 拼接文本</button>
    </div></div>

  <div class="formfield"><label for="wf-output">最后输出的内容（留空就用最后一步的结果）</label>
    <textarea id="wf-output" rows="2" spellcheck="false" placeholder="{{steps.最后一步.output}}">${esc(wf.output || '')}</textarea></div>

  <div class="formfield sched">
    <label class="checkline"><input type="checkbox" id="wf-sched-on" ${sc.enabled ? 'checked' : ''}><span><b>定时自动运行</b> <small class="faint">（需要先启用这个流程）</small></span></label>
    <div id="wf-sched-body" ${sc.enabled ? '' : 'hidden'}>
      <div class="row2">
        <div class="formfield"><label for="wf-every">多久运行一次</label><input id="wf-every" value="${esc(sc.every || 'daily@09:00')}" spellcheck="false">
          <p class="hint">30m · 6h · 1d · daily@09:00 · weekly:mon@09:00</p></div>
        <div class="formfield"><label for="wf-sched-inputs">定时运行使用的输入（JSON）</label><input id="wf-sched-inputs" value="${esc(JSON.stringify(sc.inputs || {}))}" spellcheck="false"></div>
      </div>
    </div>
  </div>

  <label class="checkline" style="margin:4px 0 14px"><input type="checkbox" id="ex-approval" ${d.execution?.requireApproval ? 'checked' : ''}><span><b>Agent 每次运行前都要先问我</b></span></label>
  <div class="formerr" id="ex-err"></div>
  <div class="ex-actions"><button class="btn primary" id="wf-save">${ic('check', true)} 保存步骤</button></div>`;
}

function wfInputRow(x) {
  return `<div class="param-row wf-in">
    <input class="p-name" value="${esc(x.name || '')}" placeholder="名称（如 topic）" spellcheck="false">
    <input class="p-desc" value="${esc(x.description || '')}" placeholder="说明">
    <input class="p-default" value="${esc(x.default ?? '')}" placeholder="默认值">
    <label class="p-req"><input type="checkbox" class="p-required" ${x.required ? 'checked' : ''}>必填</label>
    <button class="btn tiny ghost icon-only" data-param-del="1" aria-label="删除">${ic('x', true)}</button>
  </div>`;
}

function wfStepCard(st, i, others) {
  const type = st.type || 'ability';
  const label = { ability: '调用能力', fetch: '抓取网页', template: '拼接文本' }[type];
  let body = '';
  if (type === 'ability') {
    const target = others.find((a) => a.id === st.ability);
    body = `
      <div class="row2">
        <div class="formfield"><label>能力</label><select class="st-ability">
          <option value="">选择能力…</option>
          ${others.map((a) => `<option value="${esc(a.id)}" ${a.id === st.ability ? 'selected' : ''}>${esc(a.name)}（${esc(KIND[a.kind]?.label || a.kind)}）</option>`).join('')}
        </select></div>
        <div class="formfield"><label>上游工具名（MCP 能力需要时填）</label><input class="st-tool" value="${esc(st.tool || '')}" spellcheck="false"></div>
      </div>
      <div class="formfield"><label>参数（JSON）</label><textarea class="st-args" rows="2" spellcheck="false">${esc(JSON.stringify(st.args || {}, null, 0))}</textarea></div>
      ${target && !target.mode ? '<p class="hint" style="color:var(--warn)">这个能力还不能执行（未配置），运行时会失败。</p>' : ''}`;
  } else if (type === 'fetch') {
    body = `<div class="formfield"><label>网址</label><input class="st-url" value="${esc(st.url || '')}" placeholder="https://…{{inputs.topic}}" spellcheck="false"></div>`;
  } else {
    body = `<div class="formfield"><label>文本模板</label><textarea class="st-template" rows="4" spellcheck="false">${esc(st.template || '')}</textarea></div>`;
  }
  return `<div class="wf-step" data-type="${type}">
    <div class="wf-step-head">
      <span class="wf-num">${i + 1}</span><span class="wf-type">${label}</span>
      <input class="st-id" value="${esc(st.id || `step${i + 1}`)}" title="步骤 ID（用于引用结果）" spellcheck="false">
      <input class="st-title" value="${esc(st.title || '')}" placeholder="步骤名称">
      <span class="spacer"></span>
      <button class="btn tiny ghost icon-only" data-step-up="1" aria-label="上移" title="上移">↑</button>
      <button class="btn tiny ghost icon-only" data-step-del="1" aria-label="删除步骤">${ic('trash', true)}</button>
    </div>
    ${body}
    <label class="checkline" style="margin:0"><input type="checkbox" class="st-continue" ${st.continueOnError ? 'checked' : ''}><span><small>此步失败时继续执行后面的步骤</small></span></label>
  </div>`;
}

function readWorkflow(root) {
  const inputs = $$('#wf-inputs .wf-in', root).map((r) => ({
    name: $('.p-name', r).value.trim(), description: $('.p-desc', r).value.trim(),
    default: $('.p-default', r).value === '' ? undefined : $('.p-default', r).value, required: $('.p-required', r).checked,
  })).filter((x) => x.name);
  const steps = $$('#wf-steps .wf-step', root).map((el) => {
    const type = el.dataset.type;
    const st = { type, id: $('.st-id', el).value.trim(), title: $('.st-title', el).value.trim(), continueOnError: $('.st-continue', el).checked };
    if (type === 'ability') {
      st.ability = $('.st-ability', el).value;
      st.tool = $('.st-tool', el).value.trim() || undefined;
      const raw = $('.st-args', el).value.trim() || '{}';
      try { st.args = JSON.parse(raw); } catch { throw new Error(`步骤「${st.title || st.id}」的参数不是合法的 JSON`); }
      if (!st.ability) throw new Error(`步骤「${st.title || st.id}」还没有选择能力`);
    } else if (type === 'fetch') st.url = $('.st-url', el).value.trim();
    else st.template = $('.st-template', el).value;
    return st;
  });
  const on = $('#wf-sched-on', root).checked;
  let schedInputs = {};
  const raw = $('#wf-sched-inputs', root).value.trim();
  if (raw) { try { schedInputs = JSON.parse(raw); } catch { throw new Error('定时运行的输入不是合法的 JSON'); } }
  return {
    inputs, steps, output: $('#wf-output', root).value,
    schedule: { enabled: on, every: $('#wf-every', root).value.trim(), inputs: schedInputs },
  };
}

function bindWorkflowEditor(d) {
  const root = $('#dw-body');
  const others = S.abilities.filter((a) => a.id !== d.id);
  const renumber = () => $$('#wf-steps .wf-num', root).forEach((n, i) => { n.textContent = i + 1; });
  $('#wf-input-add', root).onclick = () => $('#wf-inputs', root).insertAdjacentHTML('beforeend', wfInputRow({}));
  $$('[data-add-step]', root).forEach((b) => {
    b.onclick = () => {
      const n = $$('#wf-steps .wf-step', root).length;
      $('#wf-steps', root).insertAdjacentHTML('beforeend', wfStepCard({ type: b.dataset.addStep, id: `step${n + 1}` }, n, others));
      renumber();
    };
  });
  $('#wf-sched-on', root).onchange = (e) => { $('#wf-sched-body', root).hidden = !e.target.checked; };
  root.addEventListener('click', (e) => {
    const del = e.target.closest('[data-param-del]');
    if (del) del.closest('.param-row').remove();
    const sdel = e.target.closest('[data-step-del]');
    if (sdel) { sdel.closest('.wf-step').remove(); renumber(); }
    const up = e.target.closest('[data-step-up]');
    if (up) {
      const card = up.closest('.wf-step');
      if (card.previousElementSibling) card.parentNode.insertBefore(card, card.previousElementSibling);
      renumber();
    }
  });
  $('#wf-save', root).onclick = async () => {
    $('#ex-err', root).textContent = '';
    try {
      const workflow = readWorkflow(root);
      await api('/abilities/' + encodeURIComponent(d.id), { method: 'PUT', body: { workflow, requireApproval: $('#ex-approval', root).checked } });
      await refreshDetail(d.id);
      renderDrawer();
      toast('步骤已保存');
    } catch (e) { $('#ex-err', root).textContent = e.message; }
  };
}

/* ---------------- 运行面板 ---------------- */

function runInputs(d) {
  const ex = d.execution || {};
  if (ex.mode === 'workflow') return (ex.workflow.inputs || []).map((x) => ({ name: x.name, description: x.description, required: x.required, value: x.default ?? '' }));
  if (ex.mode === 'http') return (ex.http.params || []).map((p) => ({ name: p.name, description: p.description, required: p.required, type: p.type, value: '' }));
  if (d.kind === 'Prompt') return [...new Set([...(d.content || '').matchAll(/\{\{\s*([\w-]+)\s*\}\}/g)].map((m) => m[1]))].map((n) => ({ name: n, value: '' }));
  return [];
}

function runPanel(d) {
  const ex = d.execution || {};
  if ((d.kind === 'MCP' || d.kind === 'Workflow') && !ex.mode) {
    return `<div class="empty sm">${ic('zap')}<b>还不能运行</b>${d.kind === 'Workflow' ? '先在「执行步骤」里添加步骤。' : '先在「执行配置」里绑定上游服务或 HTTP 接口。'}</div>`;
  }
  const fields = runInputs(d);
  const tools = ex.mode === 'mcp' ? (ex.upstream.lastTools || []).filter((t) => !ex.upstream.tool || t.name === ex.upstream.tool) : [];
  return `
  <p class="hint" style="margin:0 0 12px">以你本人的身份运行一次，结果是真实的${ex.mode === 'mcp' ? '（会调用上游服务）' : ex.mode === 'http' ? '（会请求接口）' : ex.mode === 'workflow' ? '（会依次执行所有步骤）' : ''}。<b data-run-inactive style="color:var(--warn)" ${d.enabled ? 'hidden' : ''}>此能力未启用，需先启用。</b></p>
  ${ex.mode === 'mcp' ? `<div class="formfield"><label for="run-tool">上游工具</label>
    ${ex.upstream.tool ? `<input id="run-tool" value="${esc(ex.upstream.tool)}" disabled>` : tools.length
      ? `<select id="run-tool">${tools.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('')}</select>`
      : '<input id="run-tool" placeholder="工具名（先「测试连接」可获得列表）" spellcheck="false">'}</div>
    <div class="formfield"><label for="run-args">参数（JSON）</label><textarea id="run-args" rows="4" spellcheck="false">${esc(exampleArgs(tools[0] || (ex.upstream.lastTools || []).find((t) => t.name === ex.upstream.tool)))}</textarea>
      <p class="hint" id="run-schema"></p></div>`
    : fields.map((f) => `<div class="formfield"><label for="ri-${esc(f.name)}">${esc(f.name)}${f.required ? ' <span style="color:var(--bad)">*</span>' : ''}</label>
        <input id="ri-${esc(f.name)}" data-run-input="${esc(f.name)}" data-type="${esc(f.type || 'string')}" value="${esc(f.value)}" placeholder="${esc(f.description || '')}"></div>`).join('')}
  <button class="btn primary" id="run-go" ${d.enabled ? '' : 'disabled'}>${ic('play', true)} 运行</button>
  <div id="run-out"></div>`;
}

function exampleArgs(tool) {
  if (!tool?.inputSchema?.properties) return '{}';
  const ex = {};
  for (const [k, v] of Object.entries(tool.inputSchema.properties)) ex[k] = v.type === 'number' || v.type === 'integer' ? 0 : v.type === 'boolean' ? false : '';
  return JSON.stringify(ex, null, 2);
}

function bindRunPanel(d) {
  const root = $('#dw-body');
  const ex = d.execution || {};
  const toolSel = $('#run-tool', root);
  const showSchema = () => {
    const t = (ex.upstream?.lastTools || []).find((x) => x.name === toolSel?.value);
    const h = $('#run-schema', root);
    if (h) h.textContent = t?.description ? t.description.slice(0, 300) : '';
  };
  if (toolSel && toolSel.tagName === 'SELECT') {
    toolSel.onchange = () => {
      const t = (ex.upstream?.lastTools || []).find((x) => x.name === toolSel.value);
      $('#run-args', root).value = exampleArgs(t);
      showSchema();
    };
  }
  showSchema();
  $('#run-go', root)?.addEventListener('click', async () => {
    const out = $('#run-out', root);
    let body;
    try {
      if (ex.mode === 'mcp') {
        const raw = $('#run-args', root).value.trim() || '{}';
        body = { tool: toolSel?.value || undefined, arguments: JSON.parse(raw) };
      } else {
        const args = {};
        $$('[data-run-input]', root).forEach((i) => {
          if (i.value === '') return;
          args[i.dataset.runInput] = i.dataset.type === 'number' ? Number(i.value) : i.dataset.type === 'boolean' ? i.value === 'true' : i.value;
        });
        body = { arguments: args };
      }
    } catch { out.innerHTML = `<div class="callout bad" style="margin-top:12px">${ic('info', true)}<span>参数不是合法的 JSON</span></div>`; return; }
    const btn = $('#run-go', root);
    btn.disabled = true;
    btn.innerHTML = `${ic('refresh', true)} 运行中…`;
    out.innerHTML = '<div class="running">正在执行，请稍候…</div>';
    const t0 = Date.now();
    try {
      const r = await api(`/abilities/${encodeURIComponent(d.id)}/run`, { method: 'POST', body });
      if (r.runId) d.lastRun = { id: r.runId, status: r.status, startedAt: new Date(t0).toISOString() };
      const ok = r.status === 'ok';
      out.innerHTML = `
        <div class="run-head ${ok ? 'ok' : 'bad'}">${ic(ok ? 'check' : 'info', true)} ${ok ? '成功' : r.status === 'blocked' ? '未执行' : '失败'} · ${((r.ms ?? (Date.now() - t0)) / 1000).toFixed(1)} 秒
          ${r.runId ? `<a href="#runs/${esc(d.id)}" class="run-link">查看每一步 ${ic('chev', true)}</a>` : ''}
          <span class="spacer"></span><button class="btn tiny" id="run-copy">${ic('copy', true)} 复制</button></div>
        <pre class="code run-result">${esc(r.reason && !r.text ? r.reason : prettyMaybe(r.text))}</pre>`;
      $('#run-copy', root).onclick = () => copyText(r.text || r.reason || '');
      refreshDetail(d.id).catch(() => {});
    } catch (e) {
      out.innerHTML = `<div class="callout bad" style="margin-top:12px">${ic('info', true)}<span>${esc(e.message)}</span></div>`;
    } finally {
      btn.disabled = false;
      btn.innerHTML = `${ic('play', true)} 运行`;
    }
  });
}

function prettyMaybe(t) {
  const s = String(t ?? '');
  if (/^\s*[{[]/.test(s)) { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { /* 原样 */ } }
  return s;
}

async function exportAbility(d) {
  try {
    const r = await api(`/abilities/${encodeURIComponent(d.id)}/export`);
    const blob = makeZip(r.files.map((f) => ({ ...f, name: `${r.folder}/${f.name}` })));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${r.folder}.zip`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast(`已导出 ${r.files.length} 个文件`);
  } catch (e) { toast(e.message, true); }
}

/* ---------------- 最小 ZIP 打包（无压缩，store 模式） ---------------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    let data;
    if (f.encoding === 'base64') {
      const raw = atob(f.content);
      data = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    } else data = enc.encode(f.content);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true); local.setUint32(14, crc, true); local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true); local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

async function toggleEnable() {
  const d = S.detail;
  if (!d) return;
  const button = $('#dw [data-toggle-enable]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const r = await api(`/abilities/${encodeURIComponent(d.id)}/enabled`, { method: 'PUT', body: { enabled: !d.enabled } });
    d.enabled = !!r.ability.enabled;
    const local = S.abilities.find((x) => x.id === d.id);
    if (local) local.enabled = d.enabled;
    if (S.detail?.id === d.id) {
      S.detail.enabled = d.enabled;
      const switchEl = $('#dw [data-toggle-enable]');
      switchEl?.classList.toggle('on', d.enabled);
      switchEl?.setAttribute('aria-checked', String(d.enabled));
      $('#dw .drawer-enable strong').textContent = d.enabled ? '已启用' : '未启用';
      $('#dw .drawer-enable small').textContent = d.enabled ? '授权 Agent 可以发现和使用' : '仅保留在能力库中';
      const tag = $('#dw .drawer-eyebrow .state');
      if (tag) tag.outerHTML = stateTag({ ...d, mode: d.execution?.mode });
      const go = $('#run-go');
      if (go) go.disabled = !d.enabled;
      const hint = $('#dw [data-run-inactive]');
      if (hint) hint.hidden = d.enabled;
    }
    paintGallery();
    await reloadOverview();
    toast(d.enabled ? '已启用，Agent 可以发现此能力' : '已停用，Agent 将不再发现它');
  } catch (e) { toast(e.message, true); }
  finally { button.disabled = false; }
}

async function restoreVersion(v) {
  const d = S.detail;
  try {
    await api(`/abilities/${encodeURIComponent(d.id)}/versions/${v}/restore`, { method: 'POST' });
    await reloadAbilities();
    await openAbility(d.id);
    paintGallery();
    toast('已回滚到历史版本（作为新版本保存）');
  } catch (e) { toast(e.message, true); }
}

async function assetModal(id, i) {
  try {
    const r = await api(`/abilities/${encodeURIComponent(id)}/assets/${i}`);
    modal(r.name, '附属资源 · 只读预览',
      `<pre class="code" style="max-height:60vh">${esc(r.content)}</pre>`,
      `<button class="btn" id="btn-copy-asset">${ic('copy', true)} 复制</button><button class="btn primary" data-close="1">完成</button>`);
    $('#btn-copy-asset').onclick = () => copyText(r.content);
  } catch (e) { toast(e.message, true); }
}

/* ============================== 登录 ============================== */

function renderLogin(msg = '') {
  $('#app').hidden = true;
  $('#drawerroot').innerHTML = '';
  const setup = !!S.config?.needsSetup;
  $('#modalroot').innerHTML = `
  <div class="login-shell">
    <form class="login-card" id="loginform">
      <span class="brand">${$('[data-brand]').innerHTML}</span>
      <h1>${setup ? '欢迎使用 ' + esc(siteName) : '登录'}</h1>
      <p>${setup ? '首次使用，请设置管理员账号。之后用它登录、管理能力库与 Agent 授权。' : '管理你的能力库、Agent 授权与网站连接。'}</p>
      ${setup ? '<div class="formfield"><label for="l-name">称呼</label><input id="l-name" autocomplete="nickname" placeholder="我" maxlength="40"></div>' : ''}
      <div class="formfield"><label for="l-email">邮箱</label><input id="l-email" type="email" autocomplete="username" required value="${esc(setup ? '' : (S.config?.defaultEmail || ''))}"></div>
      <div class="formfield"><label for="l-pass">密码</label><input id="l-pass" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required ${setup ? 'minlength="8"' : ''}>
        ${setup ? '<p class="hint">至少 8 位。</p>' : ''}</div>
      ${setup ? '<div class="formfield"><label for="l-pass2">确认密码</label><input id="l-pass2" type="password" autocomplete="new-password" required></div>' : ''}
      <button class="btn primary" type="submit">${ic('arrow', true)} ${setup ? '创建账号并进入' : '登录'}</button>
      <div class="login-err" id="lerr">${esc(msg)}</div>
      ${!setup && S.config?.demo ? '<p class="hint" style="margin-top:16px">这是一份演示环境，初始账号是 owner@relay.local，密码 relay。登录后请到「设置」里修改密码。</p>' : ''}
    </form>
  </div>`;
  $('#loginform').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      if (setup) {
        if ($('#l-pass').value !== $('#l-pass2').value) { $('#lerr').textContent = '两次输入的密码不一致'; return; }
        await api('/auth/setup', { method: 'POST', body: { name: $('#l-name').value, email: $('#l-email').value, password: $('#l-pass').value } });
      } else {
        await api('/auth/login', { method: 'POST', body: { email: $('#l-email').value, password: $('#l-pass').value } });
      }
      location.reload();
    } catch (err) { $('#lerr').textContent = err.message; }
  });
}

/* ============================== 启动与路由 ============================== */

/** 启动成功后移除 index.html 中的加载提示层 */
function bootDone() {
  const b = document.getElementById('boot');
  if (!b) return;
  b.dataset.done = '1';
  b.remove();
}
/** 启动失败：在加载提示层显示原因（提示层由 index.html 内联提供，不依赖本文件） */
function bootFail(msg) {
  if (typeof window.__bootFail === 'function') window.__bootFail(msg);
  else document.body.textContent = msg;
}

/** 带超时与可读错误的 JSON 请求（仅用于启动阶段） */
async function fetchJson(url, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  let res;
  try {
    res = await fetch(url, { credentials: 'same-origin', signal: ctrl.signal });
  } catch (e) {
    throw new Error(`无法连接 ${url}：${e.name === 'AbortError' ? `${ms / 1000} 秒内无响应` : e.message}`);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(`${url} 返回的不是 JSON（HTTP ${res.status}）。可能被代理或登录网关拦截：\n${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`${url} 返回 HTTP ${res.status}：${data.error || text.slice(0, 200)}`);
  return data;
}

async function boot() {
  try {
    S.config = await fetchJson('/api/config');
  } catch (e) {
    bootFail(e.message);
    return;
  }
  $('#mode-tag').textContent = S.config.demo ? '演示模式' : '';
  $('#btn-trial').innerHTML = ic('activity', true) + ' 试用';
  $('#btn-logout').innerHTML = ic('logout', true) + ' 退出登录';
  $('#btn-settings').innerHTML = ic('gear', true) + ' 设置与备份';
  $('#btn-settings').onclick = () => { $('#userpop').hidden = true; go('settings'); };
  $('#btn-trash').innerHTML = ic('trash', true) + ' 回收站';
  $('#btn-trash').onclick = () => { $('#userpop').hidden = true; trashModal(); };
  $('#btn-logout').onclick = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    location.reload();
  };
  $('#userchip').onclick = () => {
    const pop = $('#userpop');
    pop.hidden = !pop.hidden;
    $('#userchip').setAttribute('aria-expanded', String(!pop.hidden));
  };
  $('[data-brand]').onclick = (e) => { e.preventDefault(); closeDrawer(); go('library'); };

  let sess;
  try {
    sess = await fetchJson('/api/auth/session');
  } catch (e) {
    bootFail(e.message);
    return;
  }
  if (!sess.user) { bootDone(); renderLogin(); return; }
  S.user = sess.user;
  S.config.defaultEmail = sess.user.email;
  $('#app').hidden = false;
  $('#work-avatar').textContent = (sess.user.name || '我').slice(0, 1);
  $('#work-name').textContent = sess.user.name || '我的工作空间';
  $('#work-sub').textContent = sess.user.email;

  window.addEventListener('hashchange', () => route());
  await route();
  bootDone();
  if (sess.user.defaultPassword) {
    showBanner(`你还在使用初始密码，请尽快修改。<button class="btn tiny" id="banner-go">去修改</button>`, 'warn');
    $('#banner-go').onclick = () => go('settings');
  }
  if (S.config.demo) {
    api('/demo').then((d) => {
      if (d.hasDemoData && !sess.user.defaultPassword) {
        showBanner(`当前是演示数据。开始正式使用前，可以在「设置」里一键清空。<button class="btn tiny" id="banner-demo">去清空</button>`, '');
        $('#banner-demo').onclick = () => go('settings');
      }
    }).catch(() => {});
  }
  // 每 20 秒刷新一次待确认数量（Agent 发起的审批请求需要及时看到）
  setInterval(async () => {
    if (!S.user || document.hidden) return;
    try {
      const ov = await api('/overview');
      const changed = ov.approvals !== S.overview?.approvals;
      S.overview = ov;
      if (changed) {
        paintNav();
        if (ov.approvals > 0) toast(`有 ${ov.approvals} 个 Agent 请求等待你确认`);
        if (S.page === 'approvals') { await reloadApprovals(); renderApprovals(); }
      }
    } catch { /* 忽略 */ }
  }, 20000);
}

function showBanner(html, kind = '') {
  let b = $('#banner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'banner';
    $('.topbar').insertAdjacentElement('afterend', b);
  }
  b.className = 'banner ' + kind;
  b.innerHTML = `<span>${html}</span><button class="btn ghost tiny icon-only" aria-label="关闭" id="banner-x">${ic('x', true)}</button>`;
  $('#banner-x').onclick = () => b.remove();
}

const PAGES = [
  ['library', 'library', '能力库', 'abilities'],
  ['projects', 'folder', '代码项目', null],
  ['collections', 'folder', '集合', 'collections'],
  ['sites', 'globe', '网站', 'sites'],
  ['resources', 'resource', '统一资源', null],
  ['workers', 'wifi', '设备与工具', null],
  ['agents', 'plug', '连接 Agent', 'agents'],
  ['approvals', 'bell', '待确认', 'approvals'],
  ['logs', 'history', '记录', null],
];
const ALL_PAGES = ['library', 'projects', 'collections', 'sites', 'resources', 'workers', 'agents', 'approvals', 'logs', 'trial', 'runs', 'settings'];

function go(page, collection = 'all') {
  const hash = page === 'library' && collection !== 'all' ? `#library/${collection}` : `#${page}`;
  if (location.hash === hash) {
    if (page === 'library') { paintAll(); return; }
    route();
    return;
  }
  history.pushState(null, '', hash);
  route();
}

async function route() {
  if (!S.user) return;
  const [p, arg] = (location.hash.replace(/^#/, '') || 'library').split('/');
  S.page = ALL_PAGES.includes(p) ? p : 'library';
  if (S.page === 'runs') S.runFilter = arg || '';
  const colBefore = S.collection;
  if (S.page === 'library') S.collection = arg || 'all';
  if (S.page !== 'library' || S.collection !== colBefore) closeDrawer();
  try {
    await reloadOverview();
    if (S.page === 'library' || S.page === 'collections') await reloadAbilities();
    if (S.page === 'agents' || S.page === 'sites' || S.page === 'trial') await reloadAgentsAndSites();
    if (S.page === 'trial') await reloadAbilities();
    if (S.page === 'logs' && (S.user?.role !== 'owner' || arg === 'activity')) await reloadLogs();
    if (S.page === 'approvals') await reloadApprovals();
    if (S.page === 'runs') await reloadRuns();
    if (S.page === 'settings') {
      S.account = await api('/account');
      S.demoInfo = await api('/demo').catch(() => null);
      S.github = (await api('/github').catch(() => null))?.github || null;
    }
  } catch (e) { toast(e.message, true); }
  render();
  window.scrollTo({ top: 0 });
}

async function reloadOverview() {
  const [cols, ov] = await Promise.all([api('/collections'), api('/overview')]);
  S.collections = cols.collections;
  S.overview = ov;
  paintNav();
}
async function reloadAbilities() {
  const q = S.query, collection = S.collection;
  const params = new URLSearchParams({ q, kind: 'all', filter: 'all', collection });
  const { abilities } = await api('/abilities?' + params);
  if (S.query === q && S.collection === collection) S.abilities = abilities;
}
async function reloadAgentsAndSites() {
  const [a, s] = await Promise.all([api('/agents'), api('/sites')]);
  S.agents = a.agents;
  S.sites = s.sites;
  if (!S.trial.agentId && S.agents[0]) S.trial.agentId = S.agents[0].id;
}
async function reloadLogs() {
  S.logs = (await api('/logs?action=' + encodeURIComponent(S.logFilter))).logs;
}
async function reloadApprovals() {
  S.approvals = (await api('/approvals' + (S.approvalFilter ? '?status=' + S.approvalFilter : ''))).approvals;
}
async function reloadRuns() {
  S.runs = (await api('/runs' + (S.runFilter ? '?ability=' + encodeURIComponent(S.runFilter) : ''))).runs;
}

function render() {
  if ($('#modalroot .modal')) closeModal();
  paintNav();
  ({
    projects: () => renderProjects({api, esc, modal, closeModal, toast, confirmAsk}),
    resources: () => renderCatalog({ api, esc, ic, copyText, openAbility, owner: S.user?.role === 'owner' }),
    workers: () => renderWorkers({ api, esc, ic, modal, closeModal, toast, copyText, confirmAsk, owner: S.user?.role === 'owner' }),
    library: renderLibrary, collections: renderCollections, sites: renderSites, agents: renderAgents,
    logs: renderLogs, trial: renderTrial, approvals: renderApprovals, runs: renderRuns, settings: renderSettings,
  }[S.page] || renderLibrary)();
}
function paintAll() {
  paintNav();
  if (S.page === 'library') paintGallery();
}

function paintNav() {
  const ov = S.overview || {};
  $('#nav').innerHTML = PAGES.filter(([page]) => !['resources', 'workers'].includes(page) || S.user?.role === 'owner').map(([p, i, n, key]) => {
    const c = key ? ov[key] : null;
    const hot = key === 'approvals' && c > 0;
    return `<button data-nav="${p}" class="${S.page === p ? 'active' : ''} ${hot ? 'hot' : ''}">${ic(i)}${n}${c != null && (key !== 'approvals' || c > 0) ? `<span class="navcount">${c}</span>` : ''}</button>`;
  }).join('');
  $$('#nav button').forEach((b) => { b.onclick = () => go(b.dataset.nav); });
  $('#btn-trial').onclick = () => go('trial');
}

const colById = (id) => S.collections.find((c) => c.id === id);

/* ============================== 入门向导 ============================== */

function onboardingSteps() {
  const ov = S.overview || {};
  const userAbilities = S.abilities.filter((a) => !['starter-guide', 'starter-flow'].includes(a.id)).length;
  return [
    {
      key: 'ability', done: userAbilities > 0,
      title: '收藏第一项能力',
      desc: '把常用的提示词、方法、工具或流程放进来。可以粘贴文字、贴一个网页链接，或上传 Skill 文件夹。',
      action: '添加能力', run: () => importModal(),
    },
    {
      key: 'agent', done: (ov.tokens || 0) > 0,
      title: '连接你的 AI 助手',
      desc: '在 Claude Code、Codex 或 Cursor 里配置一次，它就能使用你的能力库。',
      action: '去连接', run: () => go('agents'),
    },
    {
      key: 'site', done: (ov.accountsActive || 0) > 0,
      title: '连接一个常用网站（可选）',
      desc: '登录一次，助手就能以你的身份读取页面，比如收藏夹、笔记、私有仓库。',
      action: '去连接网站', run: () => go('sites'),
    },
  ];
}

function onboardingCard() {
  const steps = onboardingSteps();
  const done = steps.filter((x) => x.done).length;
  return `<section class="panel onboarding" id="onboarding">
    <div class="ob-head">
      <div><h2>欢迎使用 ${esc(siteName)}</h2><p>完成下面几步，你的 AI 助手就能用上你积累的方法和工具。</p></div>
      <div class="ob-progress"><span>${done}/${steps.length}</span><button class="btn ghost tiny" id="ob-dismiss">${done === steps.length ? '完成' : '不再显示'}</button></div>
    </div>
    <div class="ob-steps">${steps.map((x, i) => `
      <div class="ob-step ${x.done ? 'done' : ''}">
        <span class="ob-num">${x.done ? ic('check', true) : i + 1}</span>
        <div class="ob-text"><b>${esc(x.title)}</b><p>${esc(x.desc)}</p></div>
        ${x.done ? '<span class="state">已完成</span>' : `<button class="btn small ${i === steps.findIndex((y) => !y.done) ? 'primary' : ''}" data-ob="${x.key}">${esc(x.action)}</button>`}
      </div>`).join('')}
    </div>
  </section>`;
}

function bindOnboarding() {
  const card = $('#onboarding');
  if (!card) return;
  const steps = onboardingSteps();
  $$('[data-ob]', card).forEach((b) => { b.onclick = () => steps.find((x) => x.key === b.dataset.ob)?.run(); });
  $('#ob-dismiss', card).onclick = async () => {
    try {
      await api('/onboarding', { method: 'POST' });
      S.user.onboarded = true;
      card.remove();
      toast('入门引导已隐藏，随时可以在「设置」里重新查看使用说明');
    } catch (e) { toast(e.message, true); }
  };
}

/* ============================== 能力库（画廊） ============================== */

function renderLibrary() {
  const ov = S.overview || {};
  const cur = S.collection === 'all' ? null : colById(S.collection);
  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>${cur ? esc(cur.name) : '我的能力'}</h1><p>${cur ? esc(cur.desc || '这个集合中的能力。') : '收藏方法、提示词、工具与流程，让 Agent 按需取用。'}</p></div>
    <div class="actions"><button class="btn" id="btn-projects">代码项目</button><button class="btn" id="btn-document">${ic('resource')} 存资料</button><button class="btn primary" id="btn-add">${ic('plus')} 添加能力</button></div>
  </div>

  ${S.collection === 'all' && !S.user.onboarded ? onboardingCard() : ''}
  ${ov.storageError ? '<div class="callout warn">资料仓库暂未同步完成，服务器已保留改动。可在「设置与备份」查看原因或立即重试。</div>' : ''}

  <div class="colstrip" id="colstrip">${S.collections.map((c) => `
    <button class="colcard-mini ${S.collection === c.id ? 'on' : ''}" style="--cc:${esc(c.color)}" data-col="${esc(c.id)}">
      <span class="bar"></span>
      <span><b>${esc(c.name)}</b><small>${c.agentCount ?? 0} 个 Agent</small></span>
      <span class="n">${c.abilityCount ?? 0}</span>
    </button>`).join('')}
    <button class="colcard-mini" data-newcol="1" style="--cc:#b9c5ca"><span class="bar"></span><span><b>新建集合</b><small>按场景组合</small></span><span class="n" style="font-size:15px;display:flex">${ic('plus', true)}</span></button>
  </div>

  <div class="stats">
    <div class="stat"><span class="n">${ov.abilities ?? 0}</span><span class="l">收藏的能力</span></div>
    <div class="stat"><span class="n">${ov.enabled ?? 0}</span><span class="l">已启用</span></div>
    <div class="stat"><span class="n">${ov.agents ?? 0}</span><span class="l">连接的助手</span></div>
    <div class="stat"><span class="n">${ov.tokens ?? 0}</span><span class="l">已连接的口令</span></div>
    <div class="stat"><span class="n">${ov.sites ?? 0}</span><span class="l">网站账号</span></div>
  </div>

  <div class="searchrow">
    <label class="searchbox">${ic('search')}<input id="q" placeholder="搜索能力、用途或关键词…" value="${esc(S.query)}" aria-label="搜索能力"><kbd>/</kbd></label>
    <select class="chipselect" id="fstatus" aria-label="按状态筛选">
      <option value="all">全部状态</option><option value="enabled">已启用</option><option value="config">待配置</option><option value="off">未启用</option>
    </select>
    <div class="segmentation" id="kinds" role="tablist">${KIND_ORDER.map((k) => `<button data-kind="${k}" class="${S.kind === k ? 'on' : ''}" role="tab">${KIND_NAV[k]}<span>${k === 'all' ? ov.abilities ?? 0 : ov.byKind?.[k] ?? 0}</span></button>`).join('')}</div>
  </div>

  <div id="gallery" class="gallery"></div>`;

  $('#btn-add').onclick = () => importModal();
  $('#btn-projects').onclick = () => go('projects');
  $('#btn-document').onclick = () => documentModal();
  bindOnboarding();
  $('#fstatus').value = S.filter;
  $('#q').addEventListener('input', debounce((e) => { S.query = e.target.value; reloadAbilities().then(paintGallery).catch((x) => toast(x.message, true)); }, 200));
  $('#fstatus').addEventListener('change', (e) => { S.filter = e.target.value; paintGallery(); });
  $$('#kinds button').forEach((b) => { b.onclick = () => { S.kind = b.dataset.kind; $$('#kinds button').forEach((x) => x.classList.toggle('on', x === b)); paintGallery(); }; });
  $$('#colstrip [data-col]').forEach((b) => { b.onclick = () => go('library', b.dataset.col); });
  $('#colstrip [data-newcol]').onclick = () => collectionModal();
  paintGallery();
}

function visible() {
  return S.abilities.filter((a) =>
    (S.kind === 'all' || a.kind === S.kind)
    && (S.filter === 'all' || (S.filter === 'enabled' && a.enabled) || (S.filter === 'config' && a.ready === 'config') || (S.filter === 'off' && !a.enabled)));
}

function paintGallery() {
  const el = $('#gallery');
  if (!el) return;
  const arr = visible();
  if (!arr.length) {
    el.innerHTML = `<div class="empty" style="grid-column:1/-1">${ic('search')}<b>没有匹配的能力</b>换个关键词或筛选条件，或者添加一项新能力。<br><button class="btn primary" id="empty-add">${ic('plus')} 添加能力</button></div>`;
    $('#empty-add').onclick = () => importModal();
    return;
  }
  el.innerHTML = arr.map((a) => {
    const first = a.collections?.[0] || null;
    const color = first ? (S.collections.find((c) => c.name === first)?.color || '#8b9fa5') : '#8b9fa5';
    return `<button class="card ${a.enabled ? '' : 'off'} ${S.drawerId === a.id ? 'sel' : ''}" data-id="${esc(a.id)}" ${kAttr(a.kind)}>
      <div class="card-top">${kicon(a.kind)}
        <div class="card-headings"><div class="card-title">${esc(a.name)}</div>
          <div class="card-meta">${ktag(a.kind)}<span>v${a.version}</span></div></div></div>
      <p class="card-desc">${esc(a.description || a.fileName || a.source || '—')}</p>
      <div class="card-foot">
        ${first ? `<span class="coll-dot" style="--c:${esc(color)}"></span><span class="coll-name">${esc(first)}${a.collections.length > 1 ? ` +${a.collections.length - 1}` : ''}</span>` : '<span class="faint" style="font-size:11px">未分组</span>'}
        <span class="right">${stateTag(a)}<span class="switch ${a.enabled ? 'on' : ''}" aria-hidden="true"></span></span>
      </div>
    </button>`;
  }).join('');
  $$('#gallery .card').forEach((c) => { c.onclick = () => openAbility(c.dataset.id); });
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ============================== 添加 / 编辑能力 ============================== */

let draft = null;

function base64Of(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(blob);
  });
}

function documentModal() {
  modal('存资料', '', `<form id="document-form">
    <div class="doc-modes"><label><input type="radio" name="doc-mode" value="file" checked> 上传文档</label>
    <label><input type="radio" name="doc-mode" value="link"> 收藏链接</label></div>
    <div class="formfield" id="doc-filebox"><label for="doc-file">文档原件</label><input id="doc-file" type="file">
      <p class="hint">${S.overview?.storageRepo ? `原件保存到 GitHub 仓库 <b>${esc(S.overview.storageRepo)}</b>，服务器会缓存一份用于预览。` : '原件保存在服务器的数据目录中。'} 单个文件最多 20 MiB，可预览 PDF、常见 Office 文档、图片和文本。</p></div>
    <div class="formfield" id="doc-linkbox" hidden><label for="doc-url">文档链接</label><input type="url" id="doc-url" placeholder="https://">
      <p class="hint">打开在线文档时使用原网站的访问权限。</p></div>
    <div class="formfield"><label for="doc-title">标题（可选）</label><input id="doc-title" maxlength="120" placeholder="默认使用文件名或网站域名"></div>
    <div class="formfield"><label for="doc-note">备注（可选）</label><textarea id="doc-note" maxlength="400" rows="2" placeholder="记下收藏原因或检索关键词"></textarea></div>
    ${S.collections.length ? `<div class="formfield"><label>所属集合</label><div class="checkwrap">${checks(S.collections, S.collection === 'all' ? [] : [S.collection], 'doc-cols', (c) => esc(c.name))}</div></div>` : ''}
    <label class="checkline"><input type="checkbox" id="doc-enable"> 允许已获授权的 Agent 读取这份资料</label>
    <div class="formerr" role="alert" id="doc-error"></div></form>`,
    '<button class="btn" data-close="1">取消</button><button class="btn primary" id="doc-save" type="submit" form="document-form">保存资料</button>');
  const form = $('#document-form');
  for (const mode of $$('[name="doc-mode"]', form)) mode.onchange = () => {
    $('#doc-filebox').hidden = mode.value !== 'file';
    $('#doc-linkbox').hidden = mode.value !== 'link';
    $('#doc-url').disabled = mode.value !== 'link';
    $('#doc-error').textContent = '';
  };
  $('#doc-url').disabled = true;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const button = $('#doc-save');
    if (button.disabled) return;
    const error = $('#doc-error');
    const type = $('[name="doc-mode"]:checked', form).value;
    const common = { type, title: $('#doc-title').value.trim(), note: $('#doc-note').value.trim(),
      collectionIds: checked('doc-cols'), enabled: $('#doc-enable').checked };
    const file = $('#doc-file').files[0];
    const url = $('#doc-url').value.trim();
    if (type === 'file' && (!file || file.size > 20 * 1024 * 1024)) { error.textContent = file ? '单个文件上限为 20 MiB。' : '请选择一个文件。'; return; }
    if (type === 'link' && !externalLink(url)) { error.textContent = '请输入完整的 HTTP 或 HTTPS 链接。'; return; }
    button.disabled = true;
    button.textContent = '正在保存…';
    try {
      const body = type === 'file' ? { ...common, fileName: file.name, data: await base64Of(file) } : { ...common, url };
      const { ability, storage } = await api('/documents', { method: 'POST', body });
      if (!form.isConnected) return;
      closeModal();
      S.kind = 'Resource'; S.query = ''; S.filter = 'all';
      if (S.collection !== 'all' && !common.collectionIds.includes(S.collection)) S.collection = 'all';
      await Promise.all([reloadOverview(), reloadAbilities()]);
      render();
      await openAbility(ability.id);
      toast(storage?.state === 'saved' ? '已保存到 GitHub' : storage?.state === 'pending' ? '资料已暂存，等待同步到 GitHub' : '资料已保存', storage?.state === 'pending');
    } catch (e) { error.textContent = e.message; }
    finally { button.disabled = false; button.textContent = '保存资料'; }
  };
}

function importModal(restore = null) {
  draft = restore || null;
  modal('添加能力', '粘贴内容、链接，或上传 Skill 文件夹 / zip。类型会自动识别，可以再改。', `
    <div class="formfield">
      <label for="rawinput">你想收藏什么？</label>
      <textarea id="rawinput" rows="7" placeholder="粘贴 Prompt、SKILL.md、MCP 配置（mcpServers JSON）、流程说明，或一个网页链接…"></textarea>
      <div class="upload-row">
        <label class="upload">${ic('upload', true)} 上传文件<input type="file" id="fileinput" accept=".md,.txt,.json,.yaml,.yml,.zip" multiple></label>
        <label class="upload">${ic('folder', true)} 上传 Skill 文件夹<input type="file" id="dirinput" webkitdirectory multiple></label>
      </div>
      <p class="hint" id="filename">链接会抓取网页正文保存；MCP 配置里的密钥会加密保存；粘贴的代码仅作为内容保存。</p>
    </div>
    <div class="faint" style="font-size:11.5px;margin-bottom:4px">试试示例</div>
    <div class="pills">
      <button data-ex="Prompt">一段 Prompt</button><button data-ex="Skill">SKILL.md</button><button data-ex="MCP">MCP 配置</button><button data-ex="Workflow">Workflow</button><button data-ex="Link">网页链接</button>
    </div>
    <div class="formerr" id="importerr"></div>`,
  `<button class="btn" data-close="1">取消</button><button class="btn primary" id="btn-parse">解析并预览 ${ic('arrow', true)}</button>`, true);

  const takeFiles = async (list) => {
    if (!list.length) return;
    let files = [];
    for (const f of list) {
      if (/\.zip$/i.test(f.name)) {
        try { files.push(...await unzip(await f.arrayBuffer())); } catch (e) { $('#importerr').textContent = `无法解压 ${f.name}：${e.message}`; return; }
      } else if (f.size <= 4 * 1024 * 1024) {
        files.push({ name: f.webkitRelativePath || f.name, content: await f.text() });
      }
    }
    files = files.filter((f) => !JUNK_PATH.test(f.name));
    if (!files.length) { $('#importerr').textContent = '没有可读取的文本文件'; return; }
    const primary = files.find((f) => /(^|\/)skill\.md$/i.test(f.name)) || files[0];
    const prefix = primary.name.includes('/') ? primary.name.slice(0, primary.name.lastIndexOf('/') + 1) : '';
    draft = {
      raw: primary.content,
      fileName: primary.name.split('/').pop(),
      files: files.filter((f) => f !== primary).map((f) => ({ name: prefix && f.name.startsWith(prefix) ? f.name.slice(prefix.length) : f.name, content: f.content })),
    };
    $('#rawinput').value = draft.raw;
    $('#filename').textContent = `已读取 ${files.length} 个文件：主文件 ${draft.fileName}${draft.files.length ? `，另有 ${draft.files.length} 个作为附属资源` : ''}。`;
  };
  $('#fileinput').addEventListener('change', (e) => takeFiles([...e.target.files]));
  $('#dirinput').addEventListener('change', (e) => takeFiles([...e.target.files]));
  $$('[data-ex]').forEach((b) => {
    b.onclick = () => {
      $('#rawinput').value = {
        Prompt: '# 周报撰写\n根据 {{work_items}} 写一份周报：本周完成、问题与风险、下周计划。语气简洁，每条不超过两行。',
        Skill: '---\nname: paper-review\ndescription: 审阅论文并生成结构化反馈\n---\n# 论文审阅\n1. 阅读摘要与方法\n2. 核查实验设置与基线\n3. 列出主要问题与修改建议',
        MCP: '{\n  "mcpServers": {\n    "filesystem": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]\n    }\n  }\n}',
        Workflow: '# 竞品分析流程\n输入：产品名称\n步骤：检索产品 → 对比功能 → 总结差异 → 生成报告\n输出：竞品对比表',
        Link: 'https://modelcontextprotocol.io/introduction',
      }[b.dataset.ex];
      draft = null;
      $('#filename').textContent = '示例内容已填入，可自行修改。';
    };
  });
  if (restore?.raw) {
    $('#rawinput').value = restore.raw;
    $('#filename').textContent = restore.files?.length ? `已保留 ${restore.files.length} 个附属文件。` : '内容已保留，可继续修改。';
  }
  $('#btn-parse').onclick = async () => {
    const raw = $('#rawinput').value.trim();
    if (!raw) { $('#importerr').textContent = '请先输入内容或上传文件。'; return; }
    const btn = $('#btn-parse');
    btn.disabled = true;
    btn.innerHTML = /^https?:\/\/\S+$/.test(raw) ? '正在抓取网页…' : '正在解析…';
    try {
      const r = await api('/abilities/import', { method: 'POST', body: { raw, fileName: draft?.fileName || '', files: draft?.files || [] } });
      const d = r.draft;
      d.collectionIds = S.collection !== 'all' ? [S.collection] : [];
      d.notes = r.notes || [];
      abilityForm(d, false);
    } catch (e) {
      $('#importerr').textContent = e.message;
      btn.disabled = false;
      btn.innerHTML = `解析并预览 ${ic('arrow', true)}`;
    }
  };
}

/** 读取 zip（支持 store 与 deflate），返回 [{ name, content }] */
async function unzip(buf) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip 文件');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = [];
  const originals = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const method = view.getUint16(p + 10, true);
    const csize = view.getUint32(p + 20, true);
    const usize = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOff = view.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const candidate = /(?:^|\/)original\/[^/]+$/.test(name);
    if (usize > (candidate ? 20 : 4) * 1024 * 1024) continue;
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const data = bytes.subarray(start, start + csize);
    let raw;
    if (method === 0) raw = data;
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      raw = new Uint8Array(usize);
      let written = 0;
      while (true) {
        const { value, done } = await stream.read();
        if (done) break;
        if (written + value.length > usize) { await stream.cancel(); throw new Error('zip 文件长度校验失败'); }
        raw.set(value, written);
        written += value.length;
      }
      if (written !== usize) throw new Error('zip 文件长度校验失败');
    }
    else continue;
    if (raw.length !== usize) throw new Error('zip 文件长度校验失败');
    if (candidate) originals.push({ name, blob: new Blob([raw]) });
    else out.push({ name, content: dec.decode(raw) });
  }
  await appendOriginalFiles(out, originals);
  return out;
}

function documentPaths(files) {
  const paths = new Map();
  for (const file of files.filter((f) => /(?:^|\/)relay\.json$/.test(f.name))) {
    let meta;
    try { meta = JSON.parse(file.content); } catch { continue; }
    const ref = meta?.document;
    if (ref?.name && !/[\\/]/.test(ref.name)) paths.set(file.name.slice(0, -10) + 'original/' + ref.name, ref);
  }
  return paths;
}

async function appendOriginalFiles(files, candidates) {
  const refs = documentPaths(files);
  for (const { name, blob } of candidates) {
    if (refs.has(name)) files.push({ name, content: await base64Of(blob), encoding: 'base64' });
    else if (blob.size <= 4 * 1024 * 1024) files.push({ name, content: await blob.text() });
  }
}

async function restoreOriginal(document, data) {
  await api('/documents/restore-original', { method: 'POST', body: { document, data } });
}

function abilityForm(a, editing) {
  draft = structuredClone(a);
  modal(editing ? '编辑能力' : '确认收藏', editing ? '保存后生成新版本，旧版本可在详情中回滚。' : '类型为自动建议，可直接修改。', `
    <div class="row2">
      <div class="formfield"><label for="aname">能力名称</label><input id="aname" value="${esc(a.name)}"></div>
      <div class="formfield"><label for="akind">类型</label><select id="akind">${Object.keys(KIND).map((k) => `<option value="${k}" ${k === a.kind ? 'selected' : ''}>${esc(KIND[k].label)}</option>`).join('')}</select></div>
    </div>
    <div class="formfield"><label for="adesc">用途描述</label><input id="adesc" value="${esc(a.desc || a.description || '')}" placeholder="什么任务需要它？"></div>
    <div class="formfield"><label>所属集合（可选）</label><div class="checkwrap">${checks(S.collections, a.collectionIds || [], 'acols', (c) => esc(c.name))}</div></div>
    <div class="formfield"><label for="abody">原始内容</label><textarea id="abody" rows="6">${esc(a.body || a.content || '')}</textarea>
      <p class="hint">${(a.assets || []).length ? `已关联 ${a.assets.length} 个附属文件。` : '未关联附属文件。'}</p></div>
    <div class="row2">
      <div class="formfield"><label for="asource">来源</label><input id="asource" value="${esc(a.source || '')}"></div>
      <div class="formfield"><label for="adeps">运行要求</label><input id="adeps" value="${esc(a.deps || a.requirements || '')}"></div>
    </div>
    <div class="formfield"><label for="akeywords">检索关键词</label><input id="akeywords" value="${esc(a.keywords || '')}" placeholder="空格分隔，例如：论文 精读 paper">
      <p class="hint">用于 Agent 的 discover 检索，中英文都可以。</p></div>
    ${(a.notes || []).length ? `<div class="callout" style="margin-bottom:10px">${ic('check', true)}<span>${a.notes.map(esc).join('<br>')}</span></div>` : ''}
    <div class="callout">${ic('info', true)}<span>启用后，只有被授权集合的 Agent 才能发现此能力。MCP 与 Workflow 保存后可在详情里配置执行方式、测试运行，并在「接入」页给 Agent 开放调用权限。</span></div>
    <div class="formerr" id="formerr"></div>`,
  `<button class="btn ${editing ? 'danger' : ''}" id="btn-formleft">${editing ? '删除' : '返回'}</button><span class="spacer"></span>
   <button class="btn" id="btn-save-off">${editing ? '保存并停用' : '仅收藏'}</button>
   <button class="btn primary" id="btn-save-on">保存并启用</button>`, true);

  $('#btn-formleft').onclick = () => {
    if (editing) {
      confirmDialog('删除能力', `删除「${a.name}」会同时移出所有集合与 Agent 调用列表，且无法通过界面恢复。`, '确认删除',
        async () => {
          await api('/abilities/' + encodeURIComponent(a.id), { method: 'DELETE' });
          if (S.drawerId === a.id) closeDrawer();
          await Promise.all([reloadOverview(), reloadAbilities()]);
          render();
          toast('已删除能力');
        });
    } else {
      importModal({ raw: a.body || a.content || '', files: a.assets || [] });
    }
  };
  $('#btn-save-off').onclick = () => saveAbility(editing, false);
  $('#btn-save-on').onclick = () => saveAbility(editing, true);
}

async function saveAbility(editing, enabled) {
  const name = $('#aname').value.trim();
  if (!name) { $('#formerr').textContent = '请输入名称。'; return; }
  const payload = {
    name, kind: $('#akind').value, desc: $('#adesc').value.trim(), collectionIds: checked('acols'),
    body: $('#abody').value, source: $('#asource').value.trim(), deps: $('#adeps').value.trim(),
    keywords: $('#akeywords').value.trim(), enabled,
  };
  if (!editing) {
    payload.assets = draft.assets || [];
    if (draft.upstream) payload.upstream = draft.upstream;
    if (draft.http) payload.http = draft.http;
    if (draft.workflow) payload.workflow = draft.workflow;
  }
  if (editing && payload.kind === 'Resource' && externalLink(draft.source) && payload.body === draft.source) payload.body = payload.source;
  try {
    let id;
    if (editing) { await api('/abilities/' + encodeURIComponent(draft.id), { method: 'PUT', body: payload }); id = draft.id; }
    else { const r = await api('/abilities', { method: 'POST', body: payload }); id = r.ability.id; }
    closeModal();
    S.query = ''; S.kind = 'all'; S.filter = 'all';
    await Promise.all([reloadOverview(), reloadAbilities()]);
    render();
    if (editing) openAbility(id); else openAbility(id);
    toast(enabled ? '已保存并启用' : '已收藏，尚未对 Agent 启用');
  } catch (e) { $('#formerr').textContent = e.message; }
}

/* ============================== 集合 ============================== */

function renderCollections() {
  const cards = S.collections.map((c) => {
    const items = S.abilities.filter((a) => (a.collections || []).includes(c.name));
    return `<section class="colpanel" style="--cc:${esc(c.color)}">
      <div><h3><span class="dot"></span>${esc(c.name)}</h3><p style="margin-top:5px">${esc(c.desc || '暂无描述')}</p></div>
      <div class="items">${items.slice(0, 4).map((a) => `<div class="row">${ktag(a.kind)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name)}</span></div>`).join('') || '<span class="faint" style="font-size:12px">集合为空</span>'}
        ${items.length > 4 ? `<span class="faint" style="font-size:11.5px">还有 ${items.length - 4} 项</span>` : ''}</div>
      <div class="foot">
        <button class="btn small" data-view="${esc(c.id)}">查看能力 ${ic('chev', true)}</button>
        <button class="btn small ghost" data-editcol="${esc(c.id)}">${ic('edit', true)} 编辑</button>
      </div>
    </section>`;
  }).join('');

  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>能力集合</h1><p>按任务场景组合能力，统一提供给一个或多个 Agent。</p></div>
    <div class="actions"><button class="btn primary" id="btn-newcol">${ic('plus')} 新建集合</button></div>
  </div>
  <div class="colgrid">${cards}
    ${S.collections.length ? `<button class="colpanel colpanel-new" id="newcol-card">
      <span class="addico">${ic('plus')}</span>
      <h3>新建集合</h3>
      <p>把相关能力归到一起，再授权给 Agent。</p>
    </button>` : `<div class="empty" style="grid-column:1/-1">${ic('folder')}<b>还没有集合</b>把相关能力归到一个集合，再授权给 Agent。<br><button class="btn primary" id="newcol-empty">${ic('plus')} 新建集合</button></div>`}
  </div>`;

  $('#btn-newcol').onclick = () => collectionModal();
  $('#newcol-card')?.addEventListener('click', () => collectionModal());
  $('#newcol-empty')?.addEventListener('click', () => collectionModal());
  $$('[data-view]').forEach((b) => { b.onclick = () => go('library', b.dataset.view); });
  $$('[data-editcol]').forEach((b) => { b.onclick = () => collectionModal(b.dataset.editcol); });
}

function collectionModal(id) {
  const c = id ? S.collections.find((x) => x.id === id) : { name: '', desc: '' };
  const members = id ? S.abilities.filter((a) => a.collections.includes(c.name)).map((a) => a.id) : [];
  modal(id ? '编辑集合' : '新建集合', '一个集合可以包含不同类型的能力。', `
    <div class="formfield"><label for="cname">集合名称</label><input id="cname" value="${esc(c.name)}" placeholder="例如：市场调研"></div>
    <div class="formfield"><label for="cdesc">用途描述</label><input id="cdesc" value="${esc(c.desc || '')}"></div>
    <div class="formfield"><label>包含的能力</label><div class="checkwrap">${checks(S.abilities, members, 'members', (a) => esc(a.name) + ' ' + ktag(a.kind))}</div></div>
    <div class="formerr" id="cerr"></div>`,
  `<button class="btn" data-close="1">取消</button>${id ? '<button class="btn danger ghost" id="btn-delcol">删除集合</button>' : ''}<button class="btn primary" id="btn-savecol">保存集合</button>`, true);

  $('#btn-savecol').onclick = async () => {
    const name = $('#cname').value.trim();
    if (!name) { $('#cerr').textContent = '请输入集合名称。'; return; }
    try {
      const body = { name, desc: $('#cdesc').value.trim(), abilityIds: checked('members') };
      if (id) await api('/collections/' + encodeURIComponent(id), { method: 'PUT', body });
      else await api('/collections', { method: 'POST', body });
      closeModal();
      await Promise.all([reloadOverview(), reloadAbilities()]);
      render();
      toast('集合已保存');
    } catch (e) { $('#cerr').textContent = e.message; }
  };
  $('#btn-delcol')?.addEventListener('click', () => {
    confirmDialog('删除集合', `删除「${c.name}」不会删除其中的能力，它们会保留在能力库中。`, '确认删除', async () => {
      await api('/collections/' + encodeURIComponent(id), { method: 'DELETE' });
      await Promise.all([reloadOverview(), reloadAbilities()]);
      render();
      toast('集合已删除');
    });
  });
}

/* ============================== 安装扩展 ============================== */

const HOSTS = [
  { key: 'claude', name: 'Claude Code', mark: 'CC', label: '命令行助手' },
  { key: 'codex', name: 'Codex', mark: '>_', label: '命令行助手' },
  { key: 'cursor', name: 'Cursor', mark: 'Cu', label: '编辑器' },
  { key: 'other', name: '其他助手', mark: '···', label: '支持远程连接' },
];
const mcpEndpoint = () => `${S.config?.publicUrl || location.origin}/mcp`;
const BOOTSTRAP = '当用户的任务可能需要我的个人方法、模板、技能或外部工具时，先通过 relay 连接查询我的个人能力库有哪些适用的内容，按它给的说明使用，不要凭空编造。';

function installSpec(key) {
  const url = mcpEndpoint();
  if (key === 'claude') return {
    command: `claude mcp add --transport http --scope user relay ${url}`,
    verify: 'claude mcp list',
    auth: '在 Claude Code 里打开 /mcp，选中 relay，浏览器会打开能力库的授权页面，登录并点「允许」即可。',
    file: 'CLAUDE.md',
  };
  if (key === 'codex') return {
    command: `codex mcp add relay --url ${url}`,
    verify: 'codex mcp list',
    auth: 'Codex 会提示你登录这个服务，在浏览器里登录能力库并授权。如果它要求填口令，用页面下方「你的连接」里生成的那一串。',
    file: 'AGENTS.md',
  };
  if (key === 'cursor') return {
    command: JSON.stringify({ mcpServers: { relay: { url, headers: { Authorization: 'Bearer <令牌>' } } } }, null, 2),
    verify: '在 Cursor 的设置 → MCP 里能看到 relay 并显示已连接',
    auth: '把上面的内容加到 Cursor 的 MCP 设置里，并把口令换成页面下方生成的那一串。',
    file: '项目规则',
  };
  return {
    command: url,
    verify: '刷新后应能看到能力库提供的一组工具',
    auth: '选择「远程连接」，填入上面的地址；需要口令时用页面下方「你的连接」里生成的那一串。',
    file: 'Agent 指令',
  };
}

function renderAgents() {
  const host = HOSTS.find((h) => h.key === S.installHost) || HOSTS[0];
  const spec = installSpec(host.key);
  const ov = S.overview || {};
  const byKind = ov.byKind || {};

  $('#main').innerHTML = `
  <div class="page-head"><div><h1>连接 Agent</h1><p>把你常用的 AI 助手连到你的个人能力库，它就能用你收藏的方法、提示词和工具，也能读你已登录的网站。不连接的话，也可以直接在网页里使用。</p></div></div>

  <div class="hero">
    <div>
      <h2>连一次，在哪都能用</h2>
      <p>在 Claude Code、Codex、Cursor 里配置一次，你的能力库就一直可用。你在网页里新增或修改的内容，助手下次就能看到。</p>
    </div>
    <div class="flow">
      <div class="node"><b>你的 AI 助手</b>Claude Code / Codex</div>
      <span class="arrow">${ic('arrow', true)}</span>
      <div class="node hub"><b>${esc(siteName)}</b>${esc(new URL(mcpEndpoint()).host)}</div>
      <span class="arrow">${ic('arrow', true)}</span>
      <div class="node"><b>${ov.enabled ?? 0} 项能力</b>已启用</div>
    </div>
  </div>

  <div class="callout" style="margin-bottom:16px">${ic('info', true)}<span>下面每一条命令复制后在你的电脑上运行即可。第一次连接时会打开浏览器，让你登录能力库并授权。${S.config?.demo ? '演示环境的地址是本机地址，只在演示机器上可用。' : ''}</span></div>

  <div class="install-grid">
    <section class="panel pad">
      <h2 class="panel-h">你用的是哪一个？</h2>
      <p class="sub">选好后照着做，三步完成。</p>
      <div class="hosts">${HOSTS.map((h) => `<button class="host ${h.key === host.key ? 'active' : ''}" data-host="${h.key}"><span class="mark">${esc(h.mark)}</span><span><b>${esc(h.name)}</b><small>${esc(h.label)}</small></span></button>`).join('')}</div>
      <div class="step"><span class="num">1</span><div>
        <h3>${['claude', 'codex'].includes(host.key) ? '复制这行命令，在终端里运行' : '填入连接信息'}</h3>
        <p>${host.key === 'cursor' ? '把下面的内容加到 Cursor 的设置里；连接口令在页面下方「你的连接」中生成。' : host.key === 'other' ? '在客户端里选择「远程连接」，填入下面的地址。' : '只需要运行一次，以后都不用再配置。'}</p>
        <div class="codewrap"><pre class="code" id="cmd">${esc(spec.command)}</pre><button class="btn small copybtn" data-copy="cmd">${ic('copy', true)} 复制</button></div>
      </div></div>
      <div class="step"><span class="num">2</span><div>
        <h3>登录能力库并允许访问</h3><p>${esc(spec.auth)}</p>
        <div class="codewrap"><pre class="code" id="verify">${esc(spec.verify)}</pre><button class="btn small copybtn" data-copy="verify">${ic('copy', true)} 复制</button></div>
      </div></div>
      <div class="step"><span class="num">3</span><div>
        <h3>在 ${esc(host.name)} 里直接开口</h3>
        <div class="example">用我收藏的论文精读方法，帮我分析这两篇论文。</div>
        <p>助手会自己找到合适的方法和工具。你在这里更新内容后，它下次就会用新的。</p>
        <button class="btn primary small" id="btn-sim">${ic('activity', true)} 先在网页里试一次</button>
      </div></div>
      <details style="margin-top:18px"><summary style="cursor:pointer;font-weight:600;font-size:12px">助手不会主动查询能力库时（可选）</summary>
        <p class="hint" style="margin-top:9px">偶尔有些助手需要你告诉它「先查我的个人能力库」。把下面这句话加到你项目的说明文件（${esc(spec.file)}）里即可。</p>
        <div class="codewrap" style="margin-top:8px"><pre class="code" id="boot">${esc(BOOTSTRAP)}</pre><button class="btn small copybtn" data-copy="boot">${ic('copy', true)} 复制</button></div>
      </details>
    </section>

    <aside class="panel pad">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px"><h2 class="panel-h">你的能力库地址</h2><span class="state">${S.config?.demo ? '演示模式' : '可用'}</span></div>
      <p class="sub">所有助手都用同一个地址</p>
      <div class="endpoint">${esc(mcpEndpoint())}</div>
      <button class="btn small" data-copy-endpoint="1">${ic('copy', true)} 复制地址</button>
      <div style="height:1px;background:var(--line);margin:18px 0"></div>
      <h2 class="panel-h" style="font-size:13px">助手能用到的内容</h2>
      <div class="scope-row"><span>已启用的能力</span><b>${ov.enabled ?? 0} 项</b></div>
      ${Object.keys(KIND).map((k) => `<div class="scope-row"><span>${ktag(k)}</span><b>${byKind[k] ?? 0}</b></div>`).join('')}
      <p class="hint" style="margin-top:10px">只有你启用的能力才会被看到；能实际执行哪些，由你在页面下方「你的连接」里决定。</p>
    </aside>
  </div>

  <details class="advanced" id="adv">
    <summary>你的连接：权限与连接口令</summary>
    <p class="hint" style="margin:-6px 0 14px">每个助手一条记录。可以限制它只能看到哪些集合、允许它实际执行哪些工具；连接口令相当于给这个助手的钥匙。</p>
    <div class="section-head" style="margin-bottom:14px"><h3 style="margin:0">已连接的助手</h3><button class="btn small" id="btn-newagent">${ic('plus', true)} 添加一个助手</button></div>
    <div class="agentgrid">${S.agents.map((g) => `
      <div class="agent-panel">
        <div class="hd"><span class="agent-sym">${esc(g.name.slice(0, 1))}</span>
          <div style="flex:1;min-width:0"><h3>${esc(g.name)}</h3><div class="meta">${g.allRead ? '可以使用全部已启用能力' : `只看得到 ${g.collections.length} 个集合`}</div></div>
          <span class="state ${g.tokenCount ? '' : 'off'}">${g.tokenCount ? '已连接' : '未连接'}</span></div>
        <div class="kv"><span>可见 <b>${g.access.discoverable}</b> 项 · 可执行 <b>${g.access.executable}</b> 项</span>
          <span class="faint" style="font-size:11.5px">${g.lastUsedAt ? `最近使用 ${esc(fmtTime(g.lastUsedAt))}` : '还没有用过'}</span></div>
        <div class="acts">
          <button class="btn small" data-edit-agent="${esc(g.id)}">${ic('edit', true)} 权限</button>
          <button class="btn small" data-token-agent="${esc(g.id)}">${ic('key', true)} 连接口令</button>
          <button class="btn small ghost" data-trial-agent="${esc(g.id)}">${ic('play', true)} 试用</button>
        </div>
      </div>`).join('')}</div>
    <div id="tokenpanel"></div>
    <div style="height:22px"></div>
  </details>`;

  $('#btn-sim').onclick = () => {
    S.trial.agentId = S.trial.agentId || S.agents[0]?.id;
    S.trial.stage = 0; S.trial.results = []; S.trial.chosen = []; S.trial.events = [];
    go('trial');
  };
  $$('[data-copy]').forEach((b) => { b.onclick = () => copyText($('#' + b.dataset.copy).textContent); });
  $('[data-copy-endpoint]').onclick = () => copyText(mcpEndpoint());
  $$('[data-host]').forEach((b) => { b.onclick = () => { S.installHost = b.dataset.host; renderAgents(); }; });
  $('#btn-newagent').onclick = () => agentModal();
  $$('[data-edit-agent]').forEach((b) => { b.onclick = () => agentModal(b.dataset.editAgent); });
  $$('[data-token-agent]').forEach((b) => { b.onclick = () => tokenPanel(b.dataset.tokenAgent); });
  $$('[data-trial-agent]').forEach((b) => {
    b.onclick = () => { S.trial.agentId = b.dataset.trialAgent; S.trial.stage = 0; S.trial.results = []; S.trial.chosen = []; S.trial.events = []; go('trial'); };
  });

  if (S.freshToken) {
    $('#adv').open = true;
    tokenPanel(S.freshToken.agentId);
  } else {
    $('#adv').addEventListener('toggle', () => {
      if ($('#adv').open && S.agents[0] && !$('#tokenpanel').innerHTML) tokenPanel(S.agents[0].id).catch(() => {});
    });
  }
}

async function agentModal(id) {
  const g = id ? S.agents.find((x) => x.id === id) : { name: '', allRead: true, collections: S.collections.map((c) => c.id), exec: [] };
  const all = await api('/abilities?kind=all&filter=all');
  const executables = all.abilities.filter((a) => a.kind === 'MCP' || a.kind === 'Workflow');
  modal(id ? '编辑这个助手的权限' : '添加一个助手', '决定它能看到哪些能力、能实际执行哪些工具。', `
    <div class="formfield"><label for="gname">给它起个名字</label><input id="gname" value="${esc(g.name)}" placeholder="例如：我的 Claude Code"></div>
    <div class="formfield"><label class="checkline"><input id="gallread" type="checkbox" ${g.allRead ? 'checked' : ''}> 可以使用全部已启用能力（包括以后新增的）</label></div>
    <div class="formfield"><label>只看得到这些集合</label><div class="checkwrap">${checks(S.collections, g.collections || [], 'gcols', (c) => esc(c.name))}</div><p class="hint">取消上面的勾选后，只能看到这里选中的集合。</p></div>
    <div class="formfield"><label>允许它实际执行的能力</label><div class="checkwrap">${checks(executables, g.exec || [], 'gexec', (a) => esc(a.name) + ' ' + ktag(a.kind))}</div>
      <p class="hint">只有同时属于上面允许的集合、处于启用状态、并且已经设置好执行方式的能力才会真正执行。</p></div>
    <div class="formerr" id="gerr"></div>`,
  `<button class="btn" data-close="1">取消</button>${id ? '<button class="btn danger ghost" id="btn-delagent">删除</button>' : ''}<button class="btn primary" id="btn-saveagent">保存</button>`, true);

  $('#btn-saveagent').onclick = async () => {
    const name = $('#gname').value.trim();
    if (!name) { $('#gerr').textContent = '请输入名称。'; return; }
    const body = { name, allRead: $('#gallread').checked, collections: checked('gcols'), exec: checked('gexec') };
    try {
      if (id) await api('/agents/' + encodeURIComponent(id), { method: 'PUT', body });
      else await api('/agents', { method: 'POST', body });
      closeModal();
      await reloadAgentsAndSites();
      renderAgents();
      toast('已保存');
    } catch (e) { $('#gerr').textContent = e.message; }
  };
  $('#btn-delagent')?.addEventListener('click', () => {
    confirmDialog('删除这个助手', `删除「${g.name}」后，它的连接口令会立即失效。`, '确认删除', async () => {
      await api('/agents/' + encodeURIComponent(id), { method: 'DELETE' });
      await reloadAgentsAndSites();
      renderAgents();
      toast('已删除');
    });
  });
}

async function tokenPanel(agentId) {
  const g = S.agents.find((x) => x.id === agentId);
  if (!g) return;
  const r = await api(`/agents/${encodeURIComponent(agentId)}/tokens`);
  const box = $('#tokenpanel');
  if (!box) return;
  const fresh = S.freshToken && S.freshToken.agentId === agentId ? S.freshToken.token : null;
  box.innerHTML = `
  <div style="height:1px;background:var(--line);margin:14px 0 18px"></div>
  <div class="section-head"><h3>${esc(g.name)} 的连接口令</h3>
    <button class="btn small primary" data-newtoken="1">${ic('plus', true)} 生成口令</button></div>
  <p class="hint" style="margin:-6px 0 12px">生成后复制到助手的配置里。口令只显示一次；如果泄露，回来吊销即可。</p>
  ${fresh ? `<div class="tokenbox"><b style="font-size:12px">新的连接口令（只显示这一次）</b>
      <div class="tcode" data-freshtoken="1" style="margin:8px 0">${esc(fresh)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small primary" data-copytoken="1">${ic('copy', true)} 复制口令</button>
      <button class="btn small ghost" data-dismisstoken="1">我已保存</button></div></div>` : ''}
  <div>${r.tokens.length ? r.tokens.map((t) => `<div class="tokenrow">
      <div style="min-width:0"><b style="font-family:var(--mono);font-size:11.5px">${esc(t.prefix)}…</b>
        <span class="faint" style="font-size:11px"> · 最近使用 ${t.lastUsedAt ? esc(fmtTime(t.lastUsedAt)) : '从未'} · 调用 ${t.callCount} 次</span></div>
      <div>${t.revokedAt ? '<span class="state off">已失效</span>' : `<button class="btn tiny danger ghost" data-revoke="${esc(t.id)}">停用</button>`}</div>
    </div>`).join('') : '<p class="hint">还没有连接口令。生成一个并填到助手的配置里，它就能连上能力库了。</p>'}</div>`;

  box.onclick = async (e) => {
    const nt = e.target.closest('[data-newtoken]');
    const cp = e.target.closest('[data-copytoken]');
    const ds = e.target.closest('[data-dismisstoken]');
    const rv = e.target.closest('[data-revoke]');
    try {
      if (nt) {
        const res = await api(`/agents/${encodeURIComponent(agentId)}/tokens`, { method: 'POST', body: { name: `${g.name} 令牌` } });
        S.freshToken = { agentId, token: res.token };
        await reloadAgentsAndSites();
        await tokenPanel(agentId);
        toast('连接口令已生成，请立即复制');
      } else if (cp) {
        copyText(S.freshToken?.token || '');
      } else if (ds) {
        S.freshToken = null;
        await tokenPanel(agentId);
      } else if (rv) {
        await api('/tokens/' + encodeURIComponent(rv.dataset.revoke), { method: 'DELETE' });
        if (S.freshToken?.agentId === agentId) S.freshToken = null;
        await reloadAgentsAndSites();
        await tokenPanel(agentId);
        toast('连接口令已停用');
      }
    } catch (err) { toast(err.message, true); }
  };
}

/* ============================== 网站与账号 ============================== */

const siteColor = (s) => (/^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '#526d65');
function browserConnection(a) {
  const report = a.deviceBrowser;
  if (!report) return 'unchecked';
  return Date.now() - report.checkedAt < 180000 ? report.state : 'offline';
}
const agentConnected = (a) => a.state === 'active' && (a.mode !== 'device' || a.devicePaired && browserConnection(a) === 'ready');

window.addEventListener('focus', async () => {
  if (S.page !== 'sites' || !$('#sitecenter') || $('#modalroot .modal')) return;
  try {
    await reloadAgentsAndSites();
    if (S.page === 'sites' && !$('#modalroot .modal')) renderSites();
  } catch { /* The last reported status stays visible while Relay is unreachable. */ }
});

function renderSites() {
  const sites = S.sites;
  if (!sites.find((x) => x.id === S.siteId)) S.siteId = sites[0]?.id || null;
  const s = sites.find((x) => x.id === S.siteId);
  if (s && !s.accounts.some((a) => a.id === S.accountId)) S.accountId = s.accounts[0]?.id || null;
  const a = s?.accounts.find((x) => x.id === S.accountId);
  const all = sites.flatMap((x) => x.accounts);

  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>网站与账号</h1><p>在本机浏览器登录网站，再为需要使用账号的 Agent 授权。</p></div>
    <div class="actions"><button class="btn primary" id="btn-addsite">${ic('plus')} 添加网站</button></div>
  </div>
  <div class="stats">
    <div class="stat"><span class="n">${sites.length}</span><span class="l">网站</span></div>
    <div class="stat"><span class="n">${all.length}</span><span class="l">账号 / 访问方式</span></div>
    <div class="stat"><span class="n">${all.filter(a => a.state === 'active' && (a.mode !== 'device' || a.devicePaired)).length}</span><span class="l">已配置的访问方式</span></div>
    <div class="stat"><span class="n">${all.filter((x) => x.state === 'expired').length}</span><span class="l">需要重新登录</span></div>
  </div>
  <div class="site-layout">
    <section>
      <label class="searchbox" style="margin-bottom:12px">${ic('search')}<input id="siteq" placeholder="搜索网站…" value="${esc(S.siteQuery)}"></label>
      <div class="sitelist" id="sitelist"></div>
    </section>
    <section class="panel sitecenter" id="sitecenter">${s ? siteDetail(s, a) : `<div class="empty">${ic('globe')}<b>还没有网站</b>添加一个开始使用。</div>`}</section>
  </div>`;

  $('#btn-addsite').onclick = () => siteModal();
  $('#siteq').addEventListener('input', (e) => { S.siteQuery = e.target.value; paintSiteList(); });
  paintSiteList();
  bindSite(s, a);
}

function paintSiteList() {
  const q = S.siteQuery.toLowerCase();
  const sites = S.sites.filter((x) => [x.name, x.url, x.desc].join(' ').toLowerCase().includes(q));
  $('#sitelist').innerHTML = sites.map((x) => {
    let host = x.url;
    try { host = new URL(x.url).hostname; } catch { /* ignore */ }
    const active = x.accounts.filter(agentConnected).length;
    const expired = x.accounts.some((a) => a.state === 'expired');
    const pending = x.accounts.find(a => a.mode === 'device' && a.state === 'active' && a.devicePaired);
    const st = expired ? '<span class="state warn">需重新登录</span>' : active ? `<span class="state">已连接${x.accounts.length > 1 ? ` ${active}/${x.accounts.length}` : ''}</span>` : pending ? accStatus(pending) : '<span class="state off">Agent 未连接</span>';
    return `<button class="sitecard ${x.id === S.siteId ? 'on' : ''}" style="--sc:${esc(siteColor(x))}" data-site="${esc(x.id)}">
      <span class="sitemark">${esc(x.mark || x.name.slice(0, 1))}</span>
      <span class="info"><b>${esc(x.name)}</b><small>${esc(host)} · ${x.accounts.length} 个账号</small></span>
      ${st}
    </button>`;
  }).join('') || `<div class="empty sm">${ic('search')}<b>没有匹配的网站</b></div>`;
  $$('[data-site]').forEach((b) => { b.onclick = () => { S.siteId = b.dataset.site; S.accountId = null; renderSites(); }; });
}

function accStatus(a) {
  if (a.mode === 'device' && a.state === 'active') {
    if (!a.devicePaired) return '<span class="state off">待绑定 Mac</span>';
    const state = browserConnection(a);
    if (state === 'ready') return '<span class="state">Agent 已连上浏览器</span>';
    if (state === 'standby') return '<span class="state">已绑定 · Mac 待命</span>';
    if (state === 'offline') return '<span class="state off">已绑定 · 等待 Mac 上线</span>';
    if (state === 'connecting') return '<span class="state off">正在连接 Chrome</span>';
    if (state === 'permission') return '<span class="state warn">待 Chrome 授权</span>';
    if (state === 'unavailable') return '<span class="state warn">浏览器连接未完成</span>';
    return '<span class="state off">已绑定 Mac · 连接待检测</span>';
  }
  return a.state === 'active' ? '<span class="state">已连接</span>'
    : a.state === 'expired' ? '<span class="state warn">需要重新登录</span>'
      : a.state === 'revoked' ? '<span class="state off">已断开</span>'
        : '<span class="state off">未连接</span>';
}

function humanLoginLink(site, account) {
  const login = account?.login || site.login;
  const url = externalLink(login?.url || site.url);
  if (!url) return '';
  const mac = /Mac/i.test(navigator.platform) && !(navigator.maxTouchPoints > 1);
  const native = mac && login?.mac?.startsWith('relay-local-browser://login?');
  const label = native && account?.deviceBrowser?.profile === 'dedicated' ? '在账号专用 Chrome 打开官网' : native ? '在本机 Chrome 打开官网' : '打开官网';
  return `<a class="btn small primary" data-human-login href="${esc(native ? login.mac : url)}" ${native ? '' : 'target="_blank"'} rel="noopener noreferrer">${label} ↗</a>`;
}

function accountConnectButtons(a) {
  if (a.mode === 'device') return a.state === 'active' ? `<button class="btn small" data-device>${a.devicePaired ? '管理本机连接' : '连接本机 Agent'}</button>` : '<button class="btn small" data-activate>启用本机访问</button>';
  if (a.mode === 'browser') {
    return `<button class="btn small" data-server-login ${S.config?.features?.browser ? '' : 'disabled title="服务器未安装浏览器"'}>连接服务器会话</button>`;
  }
  if (a.mode === 'api') return `<button class="btn primary small" data-cred="1">${ic('key', true)} ${a.state === 'active' ? '更换凭证' : '填写凭证'}</button>`;
  return a.state === 'active' ? '' : `<button class="btn primary small" data-activate="1">${ic('check', true)} 启用公开访问</button>`;
}

function siteDetail(s, a) {
  const scope = a?.mode === 'public' ? 'read' : a?.scope;
  const domain = scope === 'full' ? new URL(s.url).hostname : s.domain;
  return `
  <div class="site-head">
    <span class="sitemark" style="--sc:${esc(siteColor(s))}">${esc(s.mark || s.name.slice(0, 1))}</span>
    <div class="info"><h2>${esc(s.name)}</h2><div class="url"><a href="${esc(externalLink(s.login?.url || s.url))}" target="_blank" rel="noopener noreferrer" data-login-site title="直接打开官网">${esc(s.login?.url || s.url)}</a> · 可访问 ${esc(domain || '')} 及子域名</div><p class="desc">${esc(s.desc || '')}</p>${humanLoginLink(s, a)}</div>
    <button class="btn small ghost" data-editsite="1">${ic('edit', true)} 编辑</button>
  </div>
  <div class="section">
    <div class="section-head"><h3>账号与访问方式</h3><button class="btn small" data-newacc="1">${ic('plus', true)} 添加账号</button></div>
    <div class="acc-tabs">${s.accounts.map((x) => `<button class="acc-tab ${a?.id === x.id ? 'on' : ''}" data-acc="${esc(x.id)}">${ic(x.mode === 'public' ? 'globe' : x.mode === 'api' ? 'key' : 'user', true)}${esc(x.alias)}</button>`).join('') || '<span class="hint">还没有账号</span>'}</div>
    ${a ? `<div class="accbox">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><b style="font-size:13px">${esc(a.alias)}</b>${accStatus(a)}</div>
      <div class="kv">
        <div><small>连接方式</small><b>${esc(METHODS[a.mode] || a.mode)}</b></div>
        <div><small>Agent 权限</small><b>${esc(SCOPES[scope] || scope)}</b></div>
        <div><small>${a.mode === 'device' ? 'Agent 使用的浏览器' : '登录信息'}</small><b>${a.mode === 'device' ? ({daily:'日常 Chrome', dedicated:'账号专用 Chrome'}[a.deviceBrowser?.profile] || (a.devicePaired ? '等待 Mac 报告' : '尚未绑定')) : a.mode === 'public' ? '无需登录' : a.mode === 'api' ? (a.credentialKeys.length ? `已保存：${esc(a.credentialKeys.join('、'))}` : '未填写') : (a.hasSession ? `已保存 ${a.cookieCount || 0} 项会话（加密）` : '未登录')}</b></div>
        <div><small>允许的 Agent</small><b>${esc(a.grantNames.join('、') || '无（Agent 不能使用）')}</b></div>
        ${a.connectedAt ? `<div><small>连接时间</small><b>${esc(fmtTime(a.connectedAt))}</b></div>` : ''}
        ${a.lastCheckedAt ? `<div><small>最近检查</small><b>${esc(fmtTime(a.lastCheckedAt))}${a.lastError ? ` · <span style="color:var(--warn)">${esc(a.lastError)}</span>` : ''}</b></div>` : ''}
      </div>
      <p class="hint" style="margin-bottom:12px">${a.mode === 'device' && a.devicePaired && browserConnection(a) === 'permission' ? '要让 Agent 读取已登录的网页，请在日常 Chrome 打开 <code>chrome://inspect/#remote-debugging</code>，启用远程调试，并在连接提示中点「允许」。' : a.mode === 'device' && a.devicePaired ? '本机绑定会保留。关闭 Chrome 后，下次使用这个账号时，Mac 会重新打开所选浏览器。' : esc(METHOD_HINT[a.mode] || '')}</p>
      <div style="display:flex;gap:7px;flex-wrap:wrap">
        ${accountConnectButtons(a)}
        ${a.mode === 'device' && a.devicePaired ? '<button class="btn small" data-refresh-device>刷新连接状态</button>' : ''}
        ${a.mode !== 'device' && (a.state === 'active' || a.state === 'expired') ? '<button class="btn small" data-verify="1">' + ic('refresh', true) + ' 检查是否有效</button>' : ''}
        ${a.mode !== 'device' && a.state === 'active' ? '<button class="btn small" data-tryread="1">' + ic('resource', true) + ' 试读页面</button>' : ''}
        <button class="btn small" data-editacc="1">${ic('edit', true)} 权限</button>
        ${a.state === 'active' || a.state === 'expired' ? '<button class="btn small danger ghost" data-revokeacc="1">断开</button>' : ''}
        <button class="btn small ghost danger" data-delacc="1" title="删除账号">${ic('trash', true)}</button>
      </div>
      <div id="acc-out"></div>
    </div>` : '<div class="empty sm">尚未添加账号或公开访问方式</div>'}
  </div>
  <div class="section">
    <div class="section-head"><h3>Agent 怎么用</h3></div>
    <p class="hint">${esc(a?.mode === 'device' && scope === 'write' ? 'Agent 在本机点击或填写前，Mac 会请你批准本次操作。' : SCOPE_HINT[scope] || '添加账号时可以选择允许使用它的 Agent，以及读取或提交操作的权限。')}</p>
  </div>
  <div class="section">
    <div class="section-head"><h3>关联能力</h3><button class="btn small" data-linksite="1">关联 Skill / Workflow</button></div>
    <p class="hint" style="margin:-6px 0 10px">Agent 加载这些能力时，会同时看到此网站可用。</p>
    ${s.links.length ? s.links.map((x) => `<div class="linked">${kicon(x.kind)}<div><b>${esc(x.name)}</b><p>${esc(KIND[x.kind]?.label || x.kind)}</p></div></div>`).join('') : '<p class="faint" style="font-size:12px">暂无关联能力</p>'}
  </div>
  <div class="section">
    <div class="section-head"><h3>移除</h3><button class="btn small danger ghost" data-delsite="1">移除网站</button></div>
    <p class="hint">移除网站会同时删除它的所有账号与已保存的登录信息。</p>
  </div>`;
}

function bindSite(s, a) {
  if (!s) return;
  const root = $('#sitecenter');
  const out = (html) => { const o = $('#acc-out', root); if (o) o.innerHTML = html; };
  $$('[data-acc]', root).forEach((b) => { b.onclick = () => { S.accountId = b.dataset.acc; renderSites(); }; });
  $('[data-editsite]', root)?.addEventListener('click', () => siteModal(s.id));
  $('[data-newacc]', root)?.addEventListener('click', () => accountModal(s.id));
  $('[data-editacc]', root)?.addEventListener('click', () => accountModal(s.id, a.id));
  $('[data-server-login]', root)?.addEventListener('click', () => connectServerSession(s, a));
  $('[data-device]', root)?.addEventListener('click', () => connectDeviceAgent(s, a));
  $('[data-refresh-device]', root)?.addEventListener('click', async e => {
    e.currentTarget.disabled = true;
    try { await reloadAgentsAndSites(); if (S.page === 'sites') renderSites(); }
    catch (err) { toast(err.message, true); if (S.page === 'sites') renderSites(); }
  });
  $('[data-cred]', root)?.addEventListener('click', () => credentialModal(s, a));
  $('[data-activate]', root)?.addEventListener('click', async () => {
    try {
      await api(`/sites/${encodeURIComponent(s.id)}/accounts/${encodeURIComponent(a.id)}/activate`, { method: 'POST' });
      await reloadAgentsAndSites(); renderSites(); toast(a.mode === 'device' ? '已启用本机访问' : '已启用公开访问');
    } catch (e) { toast(e.message, true); }
  });
  $('[data-verify]', root)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.innerHTML = `${ic('refresh', true)} 检查中…`;
    try {
      const r = await api(`/sites/${encodeURIComponent(s.id)}/accounts/${encodeURIComponent(a.id)}/verify`, { method: 'POST' });
      await reloadAgentsAndSites(); renderSites();
      toast(r.valid ? `登录有效${r.detail ? '：' + r.detail : ''}` : '登录已失效，请重新登录', !r.valid);
    } catch (err) { btn.disabled = false; btn.innerHTML = `${ic('refresh', true)} 检查是否有效`; out(`<div class="callout bad" style="margin-top:12px">${ic('info', true)}<span>${esc(err.message)}</span></div>`); }
  });
  $('[data-tryread]', root)?.addEventListener('click', () => tryReadModal(s, a));
  $('[data-revokeacc]', root)?.addEventListener('click', () => {
    confirmDialog('断开账号', `断开「${a.alias}」会删除已保存的登录信息，Agent 将无法再使用它。`, '确认断开', async () => {
      await api(`/sites/${encodeURIComponent(s.id)}/accounts/${encodeURIComponent(a.id)}/disconnect`, { method: 'POST' });
      await reloadAgentsAndSites(); renderSites(); toast('已断开并清除登录信息');
    });
  });
  $('[data-delacc]', root)?.addEventListener('click', () => {
    confirmDialog('删除账号', `删除「${a.alias}」及其登录信息？`, '确认删除', async () => {
      await api(`/sites/${encodeURIComponent(s.id)}/accounts/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
      S.accountId = null;
      await reloadAgentsAndSites(); renderSites(); toast('账号已删除');
    });
  });
  $('[data-linksite]', root)?.addEventListener('click', () => siteLinksModal(s.id));
  $('[data-delsite]', root)?.addEventListener('click', () => {
    confirmDialog('移除网站', `移除「${s.name}」及其全部账号和登录信息，不影响已有 Skill 或 Prompt。`, '确认移除', async () => {
      await api('/sites/' + encodeURIComponent(s.id), { method: 'DELETE' });
      S.siteId = null; S.accountId = null;
      await reloadAgentsAndSites(); renderSites(); toast('网站已移除');
    });
  });
}

/* ---------------- 浏览器登录（远程画面） ---------------- */

async function connectDeviceAgent(site, acc) {
  modal('连接本机 Agent', site.name + ' · ' + acc.alias,
    '<p>选择你登录该网站时使用的 Chrome。首次连接日常 Chrome 时，请在 <code>chrome://inspect/#remote-debugging</code> 启用远程调试，并在 Chrome 的连接提示中点「允许」。</p><div id="device-choices"></div><p class="hint" id="device-link" role="status" aria-live="polite">正在准备本机连接…</p>',
    '<button class="btn" data-close>关闭</button>');
  const status = $('#device-link');
  const choices = $('#device-choices');
  const route = `/sites/${encodeURIComponent(site.id)}/accounts/${encodeURIComponent(acc.id)}/device-link`;
  let timer;
  let sent = false;
  modalCleanup = () => clearTimeout(timer);
  function retry(message) {
    status.textContent = message;
    choices.innerHTML = '<button class="btn" type="button">重新准备连接</button>';
    choices.firstElementChild.onclick = () => connectDeviceAgent(site, acc);
  }
  async function watch(attempt, profile, deadline) {
    if (!status.isConnected) return;
    try {
      const result = await api(route + '/' + attempt);
      if (!status.isConnected) return;
      const name = (result.profile || profile) === 'daily' ? '日常 Chrome' : '账号专用 Chrome';
      if (result.state === 'ready' || result.state === 'standby') {
        choices.replaceChildren();
        status.textContent = result.state === 'ready' ? 'Agent 已连上' + name + '。你可以在「' + site.name + '」的官网查看当前登录账号。' : 'Mac 已绑定，当前待命。下次使用时会重新连接' + name + '。';
        await reloadAgentsAndSites();
        if (S.page === 'sites') renderSites();
        return;
      }
      if (result.state === 'permission') return retry('Mac 已收到请求。请在日常 Chrome 启用远程调试，并允许连接后重试。');
      if (result.state === 'unavailable') return retry('Mac 已收到请求，但浏览器连接未完成。查看 Chrome 的连接提示后可以重试。');
      if (result.state === 'expired' || result.state === 'replaced') return retry('此连接链接已失效，请重新准备连接。');
      if (Date.now() >= deadline) return retry('本次连接等待超时，请重新准备连接。');
      status.textContent = result.state === 'waiting' ? '正在等待 Mac 打开 Relay 本机浏览器。若出现打开应用的提示，请点「打开」。' :
        'Mac 已收到请求，正在连接' + name + '。' + (name === '日常 Chrome' ? '请留意 Chrome 的连接提示。' : '');
    } catch {
      if (!status.isConnected) return;
      if (Date.now() >= deadline) return retry('暂时无法从 Relay 取得连接结果，请重试。');
      status.textContent = '正在重新获取 Mac 的连接结果…';
    }
    if (status.isConnected) timer = setTimeout(() => watch(attempt, profile, deadline), 1500);
  }
  try {
    const r = await api(route, { method: 'POST' });
    if (!status.isConnected) return;
    if (!/^relay-local-browser:\/\/connect\/[a-f0-9]{64}$/.test(r.openUrl) || !/^[a-f0-9]{32}$/.test(r.attemptId)) throw Error('本机连接链接无效');
    status.textContent = '';
    choices.innerHTML = `<a class="btn primary" data-profile="daily" href="${esc(r.openUrl)}?profile=daily">沿用日常 Chrome ↗</a> <a class="btn" data-profile="dedicated" href="${esc(r.openUrl)}">打开账号专用窗口 ↗</a>`;
    timer = setTimeout(() => retry('连接链接已到期，请重新准备连接。'), Math.max(0, r.expiresAt - Date.now()));
    choices.onclick = e => {
      const link = e.target.closest('a[data-profile]');
      if (!link) return;
      if (sent) { e.preventDefault(); return; }
      if (Date.now() >= r.expiresAt) { e.preventDefault(); retry('连接链接已到期，请重新准备连接。'); return; }
      sent = true;
      clearTimeout(timer);
      for (const a of choices.querySelectorAll('a')) a.setAttribute('aria-disabled', 'true');
      status.textContent = '已请求打开 Mac 本机应用…';
      timer = setTimeout(() => watch(r.attemptId, link.dataset.profile, Date.now() + 180000), 450);
    };
  } catch (e) { if (status.isConnected) retry(e.message); }
}

async function connectServerSession(site, acc) {
  const vw = Math.min(innerWidth - 80, 1200);
  const width = Math.max(360, Math.round(vw));
  const height = Math.max(420, Math.min(Math.round(innerHeight - 260), 800));
  let sess;
  modal(`服务器会话 · ${site.name}`, `${acc.alias} · 在下方登录可为服务器上的 Agent 保存会话。`, `
    <div class="remote-bar">
      <button class="btn tiny ghost" data-rb="back" title="后退">←</button>
      <button class="btn tiny ghost" data-rb="reload" title="刷新">${ic('refresh', true)}</button>
      <input id="rb-url" spellcheck="false" placeholder="${esc(site.url)}">
      <span class="faint" id="rb-status">正在启动浏览器…</span>
    </div>
    <div class="remote-wrap"><img id="rb-screen" alt="远程浏览器画面" draggable="false" tabindex="0"><div class="remote-loading" id="rb-loading">正在打开 ${esc(site.url)}…</div></div>
    <div class="remote-type">
      <input id="rb-text" placeholder="点击网页里的输入框后，在这里输入文字再按发送（也可以直接在画面上打字）" autocomplete="off" spellcheck="false">
      <button class="btn small" id="rb-send">发送</button>
      <button class="btn small ghost" data-key="Enter">回车</button>
      <button class="btn small ghost" data-key="Backspace">退格</button>
      <button class="btn small ghost" data-key="Tab">Tab</button>
    </div>
    <p class="hint" style="margin-top:8px">${ic('lock', true)} 浏览器运行在能力库服务器上。你输入的密码只发送给浏览器，能力库不记录；登录完成后只保存 ${esc(site.domain || '')} 的会话信息（加密）。</p>
    <div class="formerr" id="rb-err"></div>`,
  `<button class="btn" id="rb-cancel">取消</button><button class="btn primary" id="rb-finish" disabled>${ic('check', true)} 保存服务器会话</button>`, true);
  $('#modalroot .modal').classList.add('xwide');

  let alive = true;
  let seq = 0;
  const img = $('#rb-screen');
  const stop = async (cancel) => {
    alive = false;
    if (cancel && sess) api(`/browser/${sess.id}`, { method: 'DELETE' }).catch(() => {});
  };
  $('#rb-cancel').onclick = () => { stop(true); closeModal(); };
  $$('#modalroot [data-close]').forEach((b) => b.addEventListener('click', () => stop(true)));
  $('#modalroot [data-overlay]').addEventListener('click', (e) => { if (e.target.matches('[data-overlay]')) stop(true); });

  try {
    const r = await api(`/sites/${encodeURIComponent(site.id)}/accounts/${encodeURIComponent(acc.id)}/server-login`, { method: 'POST', body: { width, height } });
    sess = r.session;
    if (!alive) { await stop(true); return; }
  } catch (e) {
    if (!alive) return;
    $('#rb-loading').textContent = '';
    $('#rb-err').textContent = e.message;
    $('#rb-status').textContent = '启动失败';
    return;
  }
  $('#rb-finish').disabled = false;
  const send = (ev) => api(`/browser/${sess.id}/input`, { method: 'POST', body: ev }).catch((e) => { $('#rb-err').textContent = e.message; });
  const toRemote = (e) => {
    const rect = img.getBoundingClientRect();
    return { x: Math.round((e.clientX - rect.left) * (sess.width / rect.width)), y: Math.round((e.clientY - rect.top) * (sess.height / rect.height)) };
  };
  img.addEventListener('click', (e) => { img.focus(); send({ type: 'click', ...toRemote(e) }); });
  img.addEventListener('wheel', (e) => { e.preventDefault(); send({ type: 'wheel', ...toRemote(e), dx: e.deltaX, dy: e.deltaY }); }, { passive: false });
  img.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return;
    const special = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete'];
    if (special.includes(e.key)) { e.preventDefault(); send({ type: 'key', key: e.key }); }
    else if (e.key.length === 1) { e.preventDefault(); send({ type: 'text', text: e.key }); }
  });
  img.addEventListener('paste', (e) => { const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); send({ type: 'text', text: t }); } });
  const sendText = () => { const v = $('#rb-text').value; if (v) { send({ type: 'text', text: v }); $('#rb-text').value = ''; } };
  $('#rb-send').onclick = sendText;
  $('#rb-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); sendText(); } });
  $$('#modalroot [data-key]').forEach((b) => { b.onclick = () => send({ type: 'key', key: b.dataset.key }); });
  $$('#modalroot [data-rb]').forEach((b) => { b.onclick = () => send({ type: b.dataset.rb }); });
  $('#rb-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      let u = $('#rb-url').value.trim();
      if (u && !/^https?:\/\//i.test(u)) u = 'https://' + u;
      if (u) send({ type: 'navigate', url: u });
    }
  });
  $('#rb-finish').onclick = async () => {
    const btn = $('#rb-finish');
    btn.disabled = true; btn.textContent = '正在保存…';
    try {
      const r = await api(`/browser/${sess.id}/finish`, { method: 'POST' });
      alive = false;
      closeModal();
      await reloadAgentsAndSites(); renderSites();
      toast(`登录信息已保存（${r.cookies} 项），Agent 现在可以以此账号读取页面`);
    } catch (e) {
      btn.disabled = false; btn.innerHTML = `${ic('check', true)} 保存服务器会话`;
      $('#rb-err').textContent = e.message;
    }
  };

  // 长轮询拉取画面
  (async function loop() {
    let urlFocused = false;
    $('#rb-url').addEventListener('focus', () => { urlFocused = true; });
    $('#rb-url').addEventListener('blur', () => { urlFocused = false; });
    while (alive && $('#rb-screen')) {
      try {
        const f = await api(`/browser/${sess.id}/frame?after=${seq}`);
        if (!alive || !$('#rb-screen')) break;
        if (f.frame && f.seq !== seq) {
          seq = f.seq;
          img.src = 'data:image/jpeg;base64,' + f.frame;
          $('#rb-loading')?.remove();
        }
        if (!urlFocused) $('#rb-url').value = f.url || '';
        $('#rb-status').textContent = f.title ? f.title.slice(0, 40) : '';
      } catch (e) {
        if (!alive) break;
        $('#rb-status').textContent = '连接中断';
        $('#rb-err').textContent = e.message + '（可以关闭后重新打开）';
        break;
      }
    }
  })();
}

function credentialModal(site, acc) {
  modal(`填写 ${site.name} 的 API 凭证`, `${acc.alias} · 以请求头形式加密保存，Agent 调用时由服务器代为附加。`, `
    <div class="formfield"><label>请求头</label>${kvRows(Object.fromEntries((acc.credentialKeys || []).map((k) => [k, '••••'])), 'cred', 'Authorization', 'Bearer …')}
      <p class="hint">常见写法：<code>Authorization: Bearer xxx</code>、<code>X-API-Key: xxx</code>。Notion 需另加 <code>Notion-Version: 2022-06-28</code>。保持 •••• 表示沿用原值。</p></div>
    <div class="formerr" id="cred-err"></div>`,
  `<button class="btn" data-close="1">取消</button><button class="btn primary" id="cred-save">保存并连接</button>`);
  bindKv($('#modalroot'));
  $('#cred-save').onclick = async () => {
    try {
      await api(`/sites/${encodeURIComponent(site.id)}/accounts/${encodeURIComponent(acc.id)}/credentials`, { method: 'PUT', body: { headers: readKv($('#modalroot'), 'cred') } });
      closeModal();
      await reloadAgentsAndSites(); renderSites(); toast('凭证已加密保存');
    } catch (e) { $('#cred-err').textContent = e.message; }
  };
}

function tryReadModal(site, acc) {
  modal(`试读 ${site.name}`, `用「${acc.alias}」打开页面，确认 Agent 能读到你登录后的内容。`, `
    <div class="formfield"><label for="tr-path">路径或地址</label><input id="tr-path" value="/" spellcheck="false"></div>
    <div id="tr-out"></div>`,
  `<button class="btn" data-close="1">关闭</button><button class="btn primary" id="tr-go">${ic('play', true)} 读取</button>`, true);
  $('#tr-go').onclick = async () => {
    const btn = $('#tr-go');
    btn.disabled = true; btn.textContent = '读取中…';
    try {
      const r = await api(`/sites/${encodeURIComponent(site.id)}/accounts/${encodeURIComponent(acc.id)}/read`, { method: 'POST', body: { path: $('#tr-path').value.trim() } });
      $('#tr-out').innerHTML = `${r.note ? `<div class="callout warn" style="margin-bottom:10px">${ic('info', true)}<span>${esc(r.note)}</span></div>` : ''}
        <div class="run-head ok">${ic('check', true)} ${esc(r.title || r.url)}<span class="spacer"></span><span class="faint" style="font-size:11px">${esc(r.url)}</span></div>
        <pre class="code run-result">${esc(r.text)}</pre>`;
    } catch (e) {
      $('#tr-out').innerHTML = `<div class="callout bad">${ic('info', true)}<span>${esc(e.message)}</span></div>`;
    } finally {
      btn.disabled = false; btn.innerHTML = `${ic('play', true)} 读取`;
    }
  };
}

function bindSiteForm(form, save) {
  const button = form.closest('.modal').querySelector('button[type="submit"]');
  const error = form.querySelector('.formerr');
  const label = button.textContent;
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = '正在保存…';
    form.setAttribute('aria-busy', 'true');
    error.textContent = '';
    try { await save(); }
    catch (e) { if (form.isConnected) error.textContent = e.message; }
    finally {
      button.disabled = false;
      button.textContent = label;
      form.removeAttribute('aria-busy');
    }
  };
}

async function refreshSiteForm(form) {
  await reloadAgentsAndSites();
  if (S.page !== 'sites') return false;
  if (form.isConnected) return true;
  renderSites();
  return false;
}

function siteModal(id) {
  const s = id ? S.sites.find((x) => x.id === id) : { name: '', url: '', desc: '' };
  modal(id ? '编辑网站' : '添加网站', '填写网站地址和用途。', `<form id="site-form">
    <div class="formfield"><label for="sname">网站名称</label><input id="sname" value="${esc(s.name)}" placeholder="例如：小红书"></div>
    <div class="formfield"><label for="surl">网站地址</label><input id="surl" value="${esc(s.url)}" placeholder="https://www.example.com" spellcheck="false">
      <p class="hint">Agent 只能访问这个网站的域名及其子域名。</p></div>
    <div class="formfield"><label for="slogin">登录路径（可选）</label><input id="slogin" value="${esc(s.loginPath || '')}" placeholder="例如 /login，留空打开网站首页" spellcheck="false"></div>
    <div class="formfield"><label for="sdesc">希望 Agent 用它做什么？</label><textarea id="sdesc" rows="3" placeholder="例如：读取收藏夹、查找参考笔记">${esc(s.desc || '')}</textarea></div>
    ${id ? '<div class="callout warn">' + ic('info', true) + '<span>修改网站地址会清除所有账号已保存的登录信息。</span></div>' : ''}
    <div class="formerr" id="serr" role="alert"></div></form>`,
  `<button class="btn" data-close="1">取消</button><button class="btn primary" id="btn-savesite" type="submit" form="site-form">保存网站</button>`);
  const form = $('#site-form');
  bindSiteForm(form, async () => {
    let url = $('#surl', form).value.trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    const body = { name: $('#sname', form).value.trim(), url, loginPath: $('#slogin', form).value.trim(), desc: $('#sdesc', form).value.trim() };
    const r = id ? await api('/sites/' + encodeURIComponent(id), { method: 'PUT', body }) : await api('/sites', { method: 'POST', body });
    if (!await refreshSiteForm(form)) return;
    S.siteId = r.site.id; S.accountId = null;
    closeModal(); renderSites();
    if (r.created === false) { toast('这个网站已添加，已打开已有记录'); return; }
    toast(r.storage?.state === 'pending' ? '网站已暂存，等待同步到 GitHub' : '网站已保存');
    if (!id) accountModal(r.site.id);
  });
}

function accountModal(sid, aid) {
  const s = S.sites.find((x) => x.id === sid);
  const a = aid ? s.accounts.find((x) => x.id === aid) : { alias: '', mode: 'device', scope: 'read', grants: S.agents.map((g) => g.id) };
  modal(aid ? '账号权限' : '添加账号', s.name, `<form id="site-account-form">
    <div class="formfield"><label for="aalias">账号名称</label><input id="aalias" value="${esc(a.alias)}" placeholder="例如：个人账号、工作号"></div>
    <div class="formfield"><label>连接方式</label>
      <div class="seg-pick" id="amode">${Object.entries(METHODS).map(([k, v]) => `<button type="button" data-m="${k}" class="${a.mode === k ? 'on' : ''}" ${k === 'browser' && !S.config?.features?.browser ? 'disabled' : ''}><b>${esc(v)}</b><small>${esc({ device: 'Mac 上登录和操作', browser: '在服务器上登录', api: 'API Key / Token', public: '无需登录' }[k])}</small></button>`).join('')}</div>
      ${aid ? '<p class="hint">更换连接方式会清除已保存的登录信息。</p>' : ''}</div>
    <div class="formfield"><label>允许哪些 Agent 使用此账号？</label><div class="checkwrap">${checks(S.agents, a.grants || [], 'agrants', (g) => esc(g.name))}</div></div>
    <div class="formfield"><label for="ascope">操作权限</label><select id="ascope" aria-describedby="scope-hint">${Object.entries(SCOPES).map(([k, v]) => `<option value="${k}" ${a.scope === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select>
      <p class="hint" id="scope-hint"></p></div>
    <div class="formerr" id="aerr" role="alert"></div></form>`,
  `<button class="btn" data-close="1">取消</button><button class="btn primary" id="btn-saveacc" type="submit" form="site-account-form">保存账号</button>`);
  const form = $('#site-account-form');
  const requestId = aid ? undefined : Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  let mode = a.mode;
  const scope = $('#ascope', form);
  const updateScope = () => {
    scope.disabled = mode === 'public';
    if (scope.disabled) scope.value = 'read';
    $('#scope-hint', form).textContent = scope.disabled ? METHOD_HINT.public : mode === 'device' && scope.value === 'write' ? '点击或填写前，Mac 会请你批准本次操作。' : SCOPE_HINT[scope.value];
  };
  scope.onchange = updateScope;
  updateScope();
  $$('#amode button').forEach((b) => { b.onclick = () => {
    mode = b.dataset.m;
    $$('#amode button').forEach((x) => x.classList.toggle('on', x === b));
    updateScope();
  }; });
  bindSiteForm(form, async () => {
    const alias = $('#aalias', form).value.trim();
    if (!alias) throw new Error('请输入账号名称。');
    const body = { alias, mode, scope: scope.value, grants: checked('agrants'), requestId };
    const r = aid
      ? await api(`/sites/${encodeURIComponent(sid)}/accounts/${encodeURIComponent(aid)}`, { method: 'PUT', body })
      : await api(`/sites/${encodeURIComponent(sid)}/accounts`, { method: 'POST', body });
    if (!await refreshSiteForm(form)) return;
    S.siteId = sid; S.accountId = r.account.id;
    closeModal(); renderSites();
    if (!aid && mode === 'api') {
      const site = S.sites.find((x) => x.id === sid);
      const acc = site.accounts.find((x) => x.id === r.account.id);
      credentialModal(site, acc);
    } else toast('账号已保存');
  });
}

async function siteLinksModal(sid) {
  const s = S.sites.find((x) => x.id === sid);
  const linked = new Set(s.links.map((x) => x.id));
  const list = (await api('/abilities?kind=all&filter=all')).abilities;
  modal('关联能力', `${s.name} · 关联后，Agent 加载这些能力时会看到此网站可用。`, `
    <div class="checkwrap" style="max-height:44vh">${checks(list, [...linked], 'slinks', (a) => esc(a.name) + ' ' + ktag(a.kind))}</div>`,
  `<button class="btn" data-close="1">取消</button><button class="btn primary" id="btn-savelinks">保存关联</button>`);
  $('#btn-savelinks').onclick = async () => {
    try {
      await api('/sites/' + encodeURIComponent(sid), { method: 'PUT', body: { name: s.name, url: s.url, desc: s.desc, links: checked('slinks') } });
      closeModal();
      await reloadAgentsAndSites(); renderSites(); toast('关联能力已更新');
    } catch (e) { toast(e.message, true); }
  };
}

/* ============================== 待确认 ============================== */

const APPROVAL_LABEL = { pending: ['待确认', 'warn'], approved: ['已批准', ''], rejected: ['已拒绝', 'off'], expired: ['已过期', 'off'] };

function renderApprovals() {
  const arr = S.approvals;
  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>待确认</h1><p>Agent 在使用需要你确认的能力或网站操作时会停在这里，等你批准后才真正执行。</p></div>
    <div class="actions">
      <select class="chipselect" id="ap-filter">${[['pending', '待确认'], ['approved', '已批准'], ['rejected', '已拒绝'], ['', '全部']].map(([k, n]) => `<option value="${k}" ${S.approvalFilter === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      <button class="btn" id="ap-refresh">${ic('refresh', true)} 刷新</button>
    </div>
  </div>
  ${arr.length ? `<div class="aplist">${arr.map(approvalCard).join('')}</div>` : `<div class="empty">${ic('bell')}<b>${S.approvalFilter === 'pending' ? '没有等待确认的请求' : '暂无记录'}</b>${S.approvalFilter === 'pending' ? 'Agent 需要你批准时，会带着请求出现在这里，同时顶部导航会显示数量。' : ''}</div>`}`;
  $('#ap-filter').onchange = async (e) => { S.approvalFilter = e.target.value; await reloadApprovals(); renderApprovals(); };
  $('#ap-refresh').onclick = async () => { await reloadApprovals(); renderApprovals(); };
  $$('[data-ap]').forEach((b) => {
    b.onclick = async () => {
      const [id, action] = [b.dataset.ap, b.dataset.act];
      b.disabled = true;
      try {
        const r = await api(`/approvals/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
        await Promise.all([reloadOverview(), reloadApprovals()]);
        renderApprovals();
        if (action === 'approve') toast(r.status === 'ok' ? '已批准并执行成功' : r.status === 'error' ? '已批准，但执行失败，见结果' : '已批准', r.status === 'error');
        else toast('已拒绝');
      } catch (e) { b.disabled = false; toast(e.message, true); }
    };
  });
}

function approvalCard(ap) {
  const [label, cls] = APPROVAL_LABEL[ap.status] || [ap.status, 'off'];
  const isSite = ap.kind === 'site';
  const ago = fmtTime(ap.createdAt);
  const detail = isSite
    ? `<div class="ap-req"><code>${esc(ap.request.method)}</code> ${esc(ap.request.path || '/')}<br><span class="faint">网站：${esc(ap.siteName)} · 账号：${esc(ap.accountAlias)}</span></div>
       ${ap.request.body ? `<pre class="code ap-body">${esc(typeof ap.request.body === 'string' ? ap.request.body : JSON.stringify(ap.request.body, null, 2))}</pre>` : ''}`
    : `<div class="ap-req">${ap.tool ? `<code>${esc(ap.tool)}</code> · ` : ''}${esc(ap.reason || '')}</div>
       ${Object.keys(ap.arguments || {}).length ? `<pre class="code ap-body">${esc(JSON.stringify(ap.arguments, null, 2))}</pre>` : ''}`;
  return `<section class="panel apcard">
    <div class="ap-head">
      <span class="state ${cls}">${label}</span>
      <b>${esc(isSite ? ap.siteName : ap.abilityName)}</b>
      <span class="faint">· ${esc(ap.agentName)} 请求 · ${esc(ago)}</span>
      <span class="spacer"></span>
      ${ap.status === 'pending' ? `<button class="btn small primary" data-ap="${esc(ap.id)}" data-act="approve">${ic('check', true)} 批准并执行</button>
        <button class="btn small ghost" data-ap="${esc(ap.id)}" data-act="reject">拒绝</button>` : ''}
    </div>
    ${detail}
    ${ap.result ? `<div class="ap-result"><span class="label">执行结果</span><pre class="code ap-body">${esc(String(ap.result.text ?? ap.result.error ?? '').slice(0, 4000))}</pre></div>` : ''}
  </section>`;
}

/* ============================== 运行记录 ============================== */

const TRIGGER = { manual: '手动', agent: 'Agent', schedule: '定时', web: '网页', approval: '批准后' };

function renderRuns() {
  const arr = S.runs;
  const ability = S.runFilter ? S.abilities.find((a) => a.id === S.runFilter) : null;
  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>运行记录${ability ? ` · ${esc(ability.name)}` : ''}</h1><p>Workflow 与定时任务的每次运行都会记录每一步的输入、输出和错误。</p></div>
    <div class="actions">
      ${ability ? '<button class="btn" id="run-all">查看全部</button>' : ''}
      <button class="btn" id="run-refresh">${ic('refresh', true)} 刷新</button>
    </div>
  </div>
  ${arr.length ? `<div class="tablewrap"><table class="log">
    <thead><tr><th>开始时间</th><th>流程</th><th>触发</th><th>状态</th><th>耗时</th><th>输出</th></tr></thead>
    <tbody>${arr.map((r) => `<tr class="runrow" data-run="${esc(r.id)}">
      <td class="mono">${esc(fmtTime(r.startedAt))}</td>
      <td><b style="font-weight:600">${esc(r.abilityName)}</b></td>
      <td><span class="badge">${esc(TRIGGER[r.trigger] || r.trigger)}</span> <span class="faint" style="font-size:11px">${esc(r.agentName)}</span></td>
      <td>${r.status === 'ok' ? '<span class="state">成功</span>' : r.status === 'partial' ? '<span class="state warn">部分失败</span>' : r.status === 'running' ? '<span class="state warn">运行中</span>' : `<span class="state off">失败</span>`}${r.failed ? `<span class="faint" style="font-size:11px"> · ${r.failed} 步出错</span>` : ''}</td>
      <td class="mono">${r.ms ? (r.ms / 1000).toFixed(1) + 's' : '—'}</td>
      <td class="res">${esc((r.error || r.output || '').replace(/\s+/g, ' ').slice(0, 90))}</td>
    </tr>`).join('')}</tbody>
  </table></div>` : `<div class="empty">${ic('activity')}<b>还没有运行记录</b>在能力的「运行」中执行一次，或给 Workflow 打开定时运行。</div>`}`;
  $('#run-refresh').onclick = async () => { await reloadRuns(); renderRuns(); };
  $('#run-all')?.addEventListener('click', () => { S.runFilter = ''; go('runs'); });
  $$('.runrow').forEach((tr) => { tr.onclick = () => runDetailModal(tr.dataset.run); });
}

async function runDetailModal(id) {
  const r = (await api('/runs/' + encodeURIComponent(id))).run;
  modal(r.abilityName, `${TRIGGER[r.trigger] || r.trigger} · ${fmtTime(r.startedAt)} · ${r.ms ? (r.ms / 1000).toFixed(1) + ' 秒' : ''}`, `
    <div class="field"><span class="label">输入</span><pre class="code">${esc(JSON.stringify(r.inputs || {}, null, 2))}</pre></div>
    <div class="field"><span class="label">步骤（${r.steps.length}）</span>
      ${r.steps.map((st, i) => `<details class="runstep" ${st.status === 'error' ? 'open' : ''}>
        <summary><span class="wf-num">${i + 1}</span> <b>${esc(st.title || st.id)}</b>
          <span class="badge">${esc(st.type)}</span>
          ${st.status === 'ok' ? `<span class="state">成功 · ${st.ms}ms</span>` : st.status === 'error' ? '<span class="state off">失败</span>' : '<span class="state warn">运行中</span>'}
        </summary>
        ${st.error ? `<div class="callout bad" style="margin:8px 0">${ic('info', true)}<span>${esc(st.error)}</span></div>` : ''}
        ${st.input ? `<div class="field"><span class="label">输入</span><pre class="code">${esc(JSON.stringify(st.input, null, 2).slice(0, 3000))}</pre></div>` : ''}
        ${st.output ? `<div class="field"><span class="label">输出</span><pre class="code">${esc(st.output.slice(0, 5000))}</pre></div>` : ''}
      </details>`).join('')}</div>
    ${r.error ? `<div class="callout bad">${ic('info', true)}<span>${esc(r.error)}</span></div>` : `<div class="field"><span class="label">输出</span><pre class="code">${esc((r.output || '').slice(0, 20000))}</pre></div>`}`,
  `<button class="btn" id="run-copyout">${ic('copy', true)} 复制输出</button><button class="btn primary" data-close="1">完成</button>`, true);
  $('#run-copyout').onclick = () => copyText(r.output || r.error || '');
}

/* ============================== 设置 ============================== */

const GH_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

function githubCard() {
  const g = S.github || {};
  if (!g.connected) {
    return `<div class="mig-card">
      <div class="mig-head">${ic('cloud', true)} <b>连接一个私有仓库</b></div>
      <ol class="gh-steps">
        <li>在 GitHub 新建一个<b>私有</b>仓库（可以是空仓库），例如 <code>my-skills</code>。</li>
        <li>创建一个<a href="${GH_TOKEN_URL}" target="_blank" rel="noopener">细粒度访问令牌</a>：只选这个仓库，权限给 <b>Contents：Read and write</b>。</li>
        <li>把仓库和令牌填在下面。</li>
      </ol>
      <div class="row2">
        <div class="formfield"><label for="gh-repo">仓库</label><input id="gh-repo" placeholder="用户名/仓库名" value="${esc(g.repo || '')}" autocomplete="off" spellcheck="false"></div>
        <div class="formfield"><label for="gh-branch">分支</label><input id="gh-branch" placeholder="留空用默认分支" value="${esc(g.branch || '')}" autocomplete="off" spellcheck="false"></div>
      </div>
      <div class="formfield"><label for="gh-token">访问令牌</label><input id="gh-token" type="password" placeholder="${g.hasToken ? '已保存（留空则沿用）' : 'github_pat_…'}" autocomplete="off" spellcheck="false"></div>
      <label class="gh-check"><input type="checkbox" id="gh-auto" checked> 内容有改动时自动推送到仓库</label>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn primary small" id="gh-connect">${ic('check', true)} 连接并检查</button>
      </div>
      <div id="gh-out"></div>
      <p class="hint" style="margin-top:10px">仓库保存能力、文档原件、链接、集合和网站收藏。账号凭证和登录状态保存在能力库服务器上。</p>
    </div>`;
  }
  const when = (t) => (t ? fmtTime(t) : '还没有');
  return `<div class="mig-card">
    <div class="mig-head">${ic('cloud', true)} <b>${esc(g.repo)}</b><span class="faint" style="font-size:11.5px">分支 ${esc(g.branch || '默认')}</span></div>
    <div class="gh-meta">
      <span>上次推送：${esc(when(g.lastPushAt))}</span>
      <span>上次拉取：${esc(when(g.lastPullAt))}</span>
      ${g.lastCommit ? `<span>提交 <a href="https://github.com/${esc(g.repo)}/commit/${esc(g.lastCommit)}" target="_blank" rel="noopener"><code>${esc(g.lastCommit)}</code></a></span>` : ''}
    </div>
    ${g.lastError ? `<div class="callout bad" style="margin:8px 0">${ic('info', true)}<span>上次同步失败：${esc(g.lastError)}</span></div>` : ''}
    ${g.managed ? '<p class="hint">保存资料时自动提交到仓库。网络中断期间的改动会在恢复连接后重试。</p>' : `<label class="gh-check"><input type="checkbox" id="gh-auto" ${g.auto ? 'checked' : ''}> 内容有改动时自动推送（约 30 秒内）</label>`}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="btn primary small" id="gh-sync">${ic('refresh', true)} 立即同步</button>
      <a class="btn small" href="https://github.com/${esc(g.repo)}" target="_blank" rel="noopener">${ic('globe', true)} 在 GitHub 查看</a>
      ${g.managed ? '' : '<button class="btn small ghost danger" id="gh-disconnect">断开</button>'}
    </div>
    <div id="gh-out"></div>
    <p class="hint" style="margin-top:10px">双向同步：本机改了推上去，GitHub 网页上改了拉下来；两边都改过的能力以仓库为准，本机版本另存为「本机冲突副本」。一边删除、另一边没改的，两边一起删（本机进回收站，仓库可在提交历史里找回）。同一个能力的文件夹不会因为改名而搬家。</p>
  </div>`;
}

function bindGithubCard() {
  const out = (html) => { const o = $('#gh-out'); if (o) o.innerHTML = html; };
  const busy = (btn, on) => { if (btn) btn.disabled = on; };
  const refresh = () => { const c = $('#gh-card'); if (c) { c.innerHTML = githubCard(); bindGithubCard(); } };
  const fail = (e) => out(`<div class="callout bad" style="margin-top:10px">${ic('info', true)}<span>${esc(e.message)}</span></div>`);

  $('#gh-connect')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    busy(btn, true);
    out('<div class="running">正在连接 GitHub…</div>');
    try {
      const body = { repo: $('#gh-repo').value, branch: $('#gh-branch').value, auto: $('#gh-auto').checked };
      const tok = $('#gh-token').value.trim();
      if (tok) body.token = tok;
      S.github = (await api('/github', { method: 'PUT', body })).github;
      const t = await api('/github/test', { method: 'POST' });
      S.github = (await api('/github')).github;
      if (!t.private) toast('注意：这个仓库是公开的，任何人都能看到你的能力内容', true);
      else toast(`已连接 ${t.repo}`);
      refresh();
      out(`<div class="callout" style="margin-top:10px">${ic('check', true)}<span>已连接 <b>${esc(t.repo)}</b>（${t.private ? '私有' : '公开'}，分支 ${esc(t.branch)}）。点「立即同步」即可：本机与仓库哪边有改动，都会同步到另一边。</span></div>`);
    } catch (e) {
      // 连接失败时清掉刚保存的半成品配置，界面回到填写状态
      S.github = (await api('/github').catch(() => null))?.github || S.github;
      fail(e);
    } finally { busy(btn, false); }
  });

  $('#gh-auto')?.addEventListener('change', async (ev) => {
    if (!S.github?.connected) return;
    try {
      S.github = (await api('/github', { method: 'PUT', body: { auto: ev.target.checked } })).github;
      toast(ev.target.checked ? '已开启自动推送' : '已关闭自动推送');
    } catch (e) { toast(e.message, true); }
  });

  $('#gh-sync')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    busy(btn, true);
    out('<div class="running">正在与 GitHub 同步…</div>');
    try {
      const r = await api('/github/sync', { method: 'POST' });
      S.github = r.github;
      if (r.pulled || r.conflicts) await Promise.all([reloadOverview(), reloadAbilities()]);
      refresh();
      const bits = [`推送 ${r.pushed} 项`, `拉取 ${r.pulled} 项`];
      if (r.conflicts) bits.push(`冲突 ${r.conflicts} 项（本机版本已另存为「本机冲突副本」）`);
      if (r.deletes) bits.push(`删除 ${r.deletes} 项（本机删除的进了回收站）`);
      if (r.sitesCreated || r.sitesUpdated || r.sitesDeleted) bits.push(`网站 +${r.sitesCreated} / 更新 ${r.sitesUpdated} / 删除 ${r.sitesDeleted}`);
      out(`<div class="callout" style="margin-top:10px">${ic('check', true)}<span>${bits.join(' · ')}。${r.commit ? `提交 <code>${esc(r.commit)}</code>。` : '两边已经一致，没有产生新提交。'}</span></div>`);
    } catch (e) { fail(e); } finally { busy(btn, false); }
  });

  $('#gh-disconnect')?.addEventListener('click', async () => {
    const ok = await confirmAsk('断开 GitHub', '断开后不再同步，本机保存的访问令牌会删除。仓库里的内容不受影响。', '断开');
    if (!ok) return;
    try {
      S.github = (await api('/github', { method: 'DELETE' })).github;
      refresh();
      toast('已断开 GitHub');
    } catch (e) { toast(e.message, true); }
  });
}

function renderSettings() {
  const u = S.account?.user || S.user;
  const sessions = S.account?.sessions || [];
  $('#main').innerHTML = `
  <div class="page-head"><div><h1>设置与备份</h1><p>账号、登录设备与数据备份。</p></div></div>
  <div class="settings-grid">
    <section class="panel pad">
      <h2 class="panel-h">账号</h2>
      <p class="sub">登录能力库时使用的邮箱与称呼。</p>
      ${u.defaultPassword ? `<div class="callout warn" style="margin-bottom:14px">${ic('info', true)}<span>当前仍是初始默认密码，请立即修改。</span></div>` : ''}
      <div class="formfield"><label for="set-name">称呼</label><input id="set-name" value="${esc(u.name || '')}" maxlength="40"></div>
      <div class="formfield"><label for="set-email">邮箱</label><input id="set-email" type="email" value="${esc(u.email || '')}"></div>
      <button class="btn" id="set-save">保存资料</button>
      <div style="height:1px;background:var(--line);margin:20px 0"></div>
      <h2 class="panel-h">修改密码</h2>
      <p class="sub">修改后其它设备上的登录会失效。</p>
      <div class="formfield"><label for="pw-old">当前密码</label><input id="pw-old" type="password" autocomplete="current-password"></div>
      <div class="row2">
        <div class="formfield"><label for="pw-new">新密码</label><input id="pw-new" type="password" autocomplete="new-password"><p class="hint">至少 8 位。</p></div>
        <div class="formfield"><label for="pw-new2">确认新密码</label><input id="pw-new2" type="password" autocomplete="new-password"></div>
      </div>
      <button class="btn primary" id="pw-save">修改密码</button>
      <div class="formerr" id="set-err"></div>
    </section>

    <section class="panel pad">
      <h2 class="panel-h">登录设备</h2>
      <p class="sub">最近的浏览器登录。发现不认识的设备可以直接退出它。</p>
      ${sessions.length ? sessions.map((x) => `<div class="tokenrow">
        <div style="min-width:0"><b>${x.current ? '当前设备' : esc((x.userAgent || '未知设备').slice(0, 60))}</b>
          <div class="faint" style="font-size:11px">${esc(x.ip || '')} · 登录于 ${esc(fmtTime(x.createdAt))}</div></div>
        ${x.current ? '<span class="state">使用中</span>' : `<button class="btn tiny danger ghost" data-sess="${esc(x.id)}">退出</button>`}
      </div>`).join('') : '<p class="hint">暂无记录</p>'}
      <div style="height:1px;background:var(--line);margin:20px 0"></div>
      <h2 class="panel-h">GitHub 同步</h2>
      <p class="sub">把能力库存进你自己的私有 GitHub 仓库：换机器、重装、多台服务器之间都从仓库取数据，每次改动都有提交记录可查可回滚。</p>
      <div id="gh-card">${githubCard()}</div>
      <p class="hint">文档原件、链接、备注和能力内容随仓库同步。新服务器连接同一仓库后可恢复资料并继续预览。</p>
      <div style="height:1px;background:var(--line);margin:20px 0"></div>
      <h2 class="panel-h">迁移与备份</h2>
      <p class="sub">你的 Skill、提示词等内容随时可以整体带走，也可以从别处一次性搬进来。</p>

      <div class="mig-card">
        <div class="mig-head">${ic('folder', true)} <b>导出全部能力（推荐）</b></div>
        <p class="hint">打包成一个 zip：每项能力一个文件夹，Skill 是标准 <code>SKILL.md</code> 格式，可以直接放进 <code>~/.claude/skills/</code> 给 Claude Code 用。导回能力库时集合、关键词、版本历史都会还原。</p>
        <button class="btn primary small" id="mig-export">${ic('download', true)} 导出全部能力（.zip）</button>
      </div>

      <div class="mig-card">
        <div class="mig-head">${ic('upload', true)} <b>批量导入</b></div>
        <p class="hint">支持：上面导出的 zip、任意 Skill 文件夹（比如整个 <code>~/.claude/skills/</code>，每个含 SKILL.md 的子文件夹算一项），或一批 .md 文件。</p>
        <div class="formfield" style="margin:8px 0">
          <label for="mig-mode" style="font-size:11.5px">遇到同名能力时</label>
          <select id="mig-mode" class="chipselect" style="height:34px">
            <option value="skip">跳过，保留现有的</option>
            <option value="copy">两个都保留（新的加「导入」后缀）</option>
            <option value="overwrite">用导入的覆盖（旧内容进历史版本）</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <label class="btn small" style="cursor:pointer">${ic('upload', true)} 选择 zip 或文件<input type="file" id="mig-files" accept=".zip,.md,.txt,.json" multiple hidden></label>
          <label class="btn small" style="cursor:pointer">${ic('folder', true)} 选择文件夹<input type="file" id="mig-dir" webkitdirectory multiple hidden></label>
        </div>
        <div id="mig-out"></div>
      </div>

      <div class="mig-card">
        <div class="mig-head">${ic('restore', true)} <b>完整备份</b></div>
        <p class="hint">除能力外，还包含集合、助手权限、网站列表，适合整体迁移到另一台服务器。<b>不含</b>密码、口令、Cookie 和 API Key，恢复后需要重新连接网站、填写凭证、生成连接口令。</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn small" id="bk-export">${ic('download', true)} 导出完整备份</button>
          <label class="btn small" style="cursor:pointer">${ic('upload', true)} 恢复完整备份<input type="file" id="bk-file" accept=".json,application/json" hidden></label>
        </div>
      </div>
      <div style="height:1px;background:var(--line);margin:20px 0"></div>
      <h2 class="panel-h">回收站</h2>
      <p class="sub">删除的能力会在这里保留 30 天，可随时恢复。</p>
      <button class="btn" id="bk-trash">${ic('trash', true)} 打开回收站</button>
      ${S.demoInfo?.hasDemoData ? `<div style="height:1px;background:var(--line);margin:20px 0"></div>
      <h2 class="panel-h">演示数据</h2>
      <p class="sub">现在库里有一批示例能力、集合和网站。清空后只保留你自己添加的内容，使用记录也会一并清空。</p>
      <button class="btn danger" id="demo-clear">${ic('trash', true)} 清空演示数据</button>` : ''}
    </section>
  </div>`;

  $('#set-save').onclick = async () => {
    try {
      const r = await api('/account', { method: 'PUT', body: { name: $('#set-name').value, email: $('#set-email').value } });
      S.user = { ...S.user, ...r.user };
      S.account = await api('/account');
      $('#work-name').textContent = S.user.name;
      $('#work-sub').textContent = S.user.email;
      toast('资料已保存');
    } catch (e) { $('#set-err').textContent = e.message; }
  };
  $('#pw-save').onclick = async () => {
    $('#set-err').textContent = '';
    if ($('#pw-new').value !== $('#pw-new2').value) { $('#set-err').textContent = '两次输入的新密码不一致'; return; }
    try {
      await api('/account/password', { method: 'POST', body: { oldPassword: $('#pw-old').value, newPassword: $('#pw-new').value } });
      toast('密码已修改，其它设备已退出');
      $('#banner')?.remove();
      S.user.defaultPassword = false;
      S.account = await api('/account');
      renderSettings();
    } catch (e) { $('#set-err').textContent = e.message; }
  };
  $$('[data-sess]').forEach((b) => {
    b.onclick = async () => {
      try {
        await api('/account/sessions/' + encodeURIComponent(b.dataset.sess), { method: 'DELETE' });
        S.account = await api('/account');
        renderSettings();
        toast('该设备已退出');
      } catch (e) { toast(e.message, true); }
    };
  });
  $('#bk-export').onclick = async () => {
    try {
      const data = await api('/backup');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `relay-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast(`已导出：${data.abilities.length} 项能力`);
    } catch (e) { toast(e.message, true); }
  };
  $('#bk-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.format === 'relay-backup@1' && data.originals) {
        for (const a of data.abilities || []) {
          const ref = a.document;
          if (ref && Object.hasOwn(data.originals, ref.sha256)) {
            await restoreOriginal(ref, data.originals[ref.sha256]);
            delete data.originals[ref.sha256];
          }
        }
      }
      const stat = (await api('/backup', { method: 'POST', body: { data, overwrite: false } })).stat;
      await Promise.all([reloadOverview(), reloadAbilities()]);
      render();
      toast(`已导入：能力 ${stat.abilities} · 集合 ${stat.collections} · 网站 ${stat.sites}（跳过重复 ${stat.skipped}）`);
    } catch (err) { toast('导入失败：' + err.message, true); }
  };
  $('#bk-trash').onclick = () => trashModal();
  bindGithubCard();
  $('#mig-export').onclick = async () => {
    const btn = $('#mig-export');
    btn.disabled = true;
    try {
      const r = await api('/bundle');
      const blob = makeZip(r.files.map((f) => ({ ...f, name: `relay-export/${f.name}` })));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `relay-export-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      toast(`已导出 ${r.count} 项能力（${r.files.length} 个文件）`);
    } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  };
  const migImport = async (list) => {
    const out = $('#mig-out');
    if (!list.length) return;
    out.innerHTML = '<div class="running">正在读取文件…</div>';
    try {
      let files = [];
      const originals = [];
      for (const f of list) {
        if (/(?:^|\/)original\/[^/]+$/.test(f.webkitRelativePath || '') && f.size <= 20 * 1024 * 1024) originals.push({ name: f.webkitRelativePath, blob: f });
        else if (/\.zip$/i.test(f.name)) files.push(...await unzip(await f.arrayBuffer()));
        else if (f.size <= 4 * 1024 * 1024 && /\.(md|txt|json|ya?ml|py|js|ts|sh|csv)$/i.test(f.name)) files.push({ name: f.webkitRelativePath || f.name, content: await f.text() });
      }
      await appendOriginalFiles(files, originals);
      const refs = documentPaths(files);
      for (const f of files.filter((item) => item.encoding === 'base64' && refs.has(item.name))) await restoreOriginal(refs.get(f.name), f.content);
      files = files.filter((f) => f.encoding !== 'base64' || !refs.has(f.name));
      if (!files.length) { out.innerHTML = `<div class="callout warn" style="margin-top:10px">${ic('info', true)}<span>没有找到可导入的文本文件。</span></div>`; return; }
      out.innerHTML = `<div class="running">正在导入 ${files.length} 个文件…</div>`;
      const r = await api('/bundle', { method: 'POST', body: { files, mode: $('#mig-mode').value } });
      const st = r.stat;
      const secrets = st.items.filter((x) => x.needsSecrets);
      out.innerHTML = `<div class="callout" style="margin-top:10px">${ic('check', true)}<span>新增 <b>${st.created}</b> 项 · 更新 <b>${st.updated}</b> 项 · 跳过 <b>${st.skipped}</b> 项${st.collections ? ` · 新建 ${st.collections} 个集合` : ''}。导入的能力默认未启用，检查后再启用即可。
        ${secrets.length ? `<br>${secrets.length} 项需要重新填写密钥：${secrets.map((x) => esc(x.name)).join('、')}` : ''}</span></div>
        ${st.items.length ? `<details style="margin-top:8px"><summary class="hint" style="cursor:pointer">查看明细（${st.items.length}）</summary>
          <div class="toollist" style="margin-top:6px">${st.items.map((x) => `<div class="toolrow"><code>${esc({ created: '新增', updated: '更新', skipped: '跳过' }[x.action])}</code><span>${esc(x.name)} · ${esc(KIND[x.kind]?.label || x.kind)}</span></div>`).join('')}</div></details>` : ''}`;
      await Promise.all([reloadOverview(), reloadAbilities()]);
    } catch (e) {
      out.innerHTML = `<div class="callout bad" style="margin-top:10px">${ic('info', true)}<span>导入失败：${esc(e.message)}</span></div>`;
    }
  };
  $('#mig-files').onchange = (e) => migImport([...e.target.files]);
  $('#mig-dir').onchange = (e) => migImport([...e.target.files]);
  $('#demo-clear')?.addEventListener('click', () => {
    confirmDialog('清空演示数据', '会删除所有示例能力、示例集合、示例网站与示例助手，以及全部使用记录。你自己添加的内容不受影响。', '确认清空', async () => {
      const r = await api('/demo', { method: 'DELETE' });
      S.demoInfo = { hasDemoData: false };
      $('#banner')?.remove();
      await Promise.all([reloadOverview(), reloadAbilities()]);
      renderSettings();
      toast(`已清空：${r.stat.abilities} 项能力、${r.stat.collections} 个集合、${r.stat.sites} 个网站`);
    });
  });
}

async function trashModal() {
  try {
    const r = await api('/trash');
    modal('回收站', '删除的能力保留 30 天，可恢复到原来的集合与权限。', `
      ${r.abilities.length ? r.abilities.map((a) => `<div class="tokenrow">
        <div style="min-width:0"><b>${esc(a.name)}</b> ${ktag(a.kind)}<div class="faint" style="font-size:11px">删除于 ${esc(fmtTime(a.deletedAt))}</div></div>
        <div style="display:flex;gap:6px"><button class="btn tiny" data-restore-abil="${esc(a.id)}">${ic('restore', true)} 恢复</button>
        <button class="btn tiny danger ghost" data-purge="${esc(a.id)}">彻底删除</button></div>
      </div>`).join('') : '<div class="empty sm">回收站是空的</div>'}`,
    `<button class="btn primary" data-close="1">关闭</button>`, true);
    $$('[data-restore-abil]').forEach((b) => {
      b.onclick = async () => {
        try {
          await api(`/abilities/${encodeURIComponent(b.dataset.restoreAbil)}/restore`, { method: 'POST' });
          await Promise.all([reloadOverview(), reloadAbilities()]);
          render();
          trashModal();
          toast('已恢复');
        } catch (e) { toast(e.message, true); }
      };
    });
    $$('[data-purge]').forEach((b) => {
      b.onclick = () => confirmDialog('彻底删除', '这一步不能撤销，能力将连同历史版本一起删除。', '确认删除', async () => {
        await api(`/abilities/${encodeURIComponent(b.dataset.purge)}/purge`, { method: 'DELETE' });
        await Promise.all([reloadOverview(), reloadAbilities()]);
        render();
        trashModal();
        toast('已彻底删除');
      });
    });
  } catch (e) { toast(e.message, true); }
}

/* ============================== 记录 ============================== */

function renderLogs() {
  if (S.user?.role === 'owner' && location.hash !== '#logs/activity') {
    renderCatalog({ api, esc, ic, copyText, openAbility, owner: true, records: true });
    return;
  }
  const arr = S.logs;
  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>使用记录</h1><p>Agent 发现、读取与调用了哪些能力。记录不代表整个任务已经完成。</p></div>
    <div class="actions">
      <select class="chipselect" id="logfilter">${[['all', '全部事件'], ['discover', 'discover'], ['load', 'load'], ['read_resource', 'read_resource'], ['invoke', 'invoke'], ['website', 'website'], ['authorize', 'authorize']]
        .map(([k, n]) => `<option value="${k}" ${S.logFilter === k ? 'selected' : ''}>${n}</option>`).join('')}</select>
      ${S.user?.role === 'owner' ? activityNavigation : ''}
      <button class="btn" id="btn-gotrial">${ic('activity', true)} 试用</button>
      <button class="btn danger ghost icon-only" id="btn-clearlogs" aria-label="清空记录" title="清空记录">${ic('trash', true)}</button>
    </div>
  </div>
  <div class="tablewrap"><table class="log">
    <thead><tr><th>时间</th><th>Agent</th><th>操作</th><th>能力 / 集合</th><th>结果</th></tr></thead>
    <tbody>${arr.map((x) => `<tr>
      <td class="mono">${esc(fmtTime(x.time))}</td>
      <td>${esc(x.agentName)}</td>
      <td><span class="badge ${esc(x.action)}">${esc(x.action)}</span></td>
      <td><b style="font-weight:600">${esc(x.name)}</b></td>
      <td class="res">${esc(x.result)}</td></tr>`).join('')}</tbody>
  </table>${arr.length ? '' : `<div class="empty sm" style="border:0">${ic('history')}<b>暂无记录</b>Agent 使用能力后会出现在这里。</div>`}</div>`;
  $('#logfilter').onchange = (e) => { S.logFilter = e.target.value; reloadLogs().then(renderLogs); };
  $('#btn-gotrial').onclick = () => go('trial');
  $('#btn-clearlogs').onclick = () => confirmDialog('清空记录', '将删除全部使用记录，此操作不可撤销。', '确认清空', async () => {
    await api('/logs', { method: 'DELETE' });
    await reloadLogs();
    renderLogs();
    toast('记录已清空');
  });
}

/* ============================== 试用 ============================== */

function askArgs(d) {
  const ex = d.execution || {};
  const fields = ex.mode === 'workflow' ? (ex.workflow.inputs || []) : ex.mode === 'http' ? (ex.http.params || []) : [];
  if (!fields.length) return Promise.resolve({});
  return new Promise((resolve) => {
    modal(`运行「${d.name}」`, '填写参数后运行。参数会交给 Agent 侧真实执行。', `
      ${fields.map((f) => `<div class="formfield"><label>${esc(f.name)}${f.required ? ' <span style="color:var(--bad)">*</span>' : ''}</label>
        <input data-arg="${esc(f.name)}" data-type="${esc(f.type || 'string')}" value="${esc(f.default ?? '')}" placeholder="${esc(f.description || '')}"></div>`).join('')}
      <div class="formerr" id="arg-err"></div>`,
    `<button class="btn" id="arg-skip">跳过</button><button class="btn primary" id="arg-go">${ic('play', true)} 运行</button>`);
    $('#arg-skip').onclick = () => { closeModal(); resolve(null); };
    $('#arg-go').onclick = () => {
      const out = {};
      for (const el of $$('[data-arg]')) {
        const f = fields.find((x) => x.name === el.dataset.arg);
        if (f?.required && !el.value.trim()) { $('#arg-err').textContent = `请填写 ${f.name}`; return; }
        if (el.value !== '') out[el.dataset.arg] = el.dataset.type === 'number' ? Number(el.value) : el.dataset.type === 'boolean' ? el.value === 'true' : el.value;
      }
      closeModal();
      resolve(out);
    };
  });
}

function renderTrial() {
  const g = S.agents.find((x) => x.id === S.trial.agentId) || S.agents[0];
  if (g) S.trial.agentId = g.id;
  const results = S.trial.results;
  const colName = (id) => S.collections.find((c) => c.id === id)?.name;

  $('#main').innerHTML = `
  <div class="page-head">
    <div><h1>试用</h1><p>用一个助手的视角走一遍：它会找到哪些能力、读到什么、调用时是什么结果。这里看到的就是助手真实会得到的。</p></div>
    <div class="actions"><button class="btn" id="btn-backlib">返回能力库</button></div>
  </div>
  <div class="callout" style="margin-bottom:16px">${ic('info', true)}<span>「调用」会真的执行：向服务请求数据、运行流程，和助手连接后做的完全一样。需要你确认的能力会提示你到「待确认」里批准。</span></div>

  <div class="trial">
    <div class="panel pad">
      <div class="formfield"><label for="trialagent">用哪个助手的视角</label>
        <select id="trialagent">${S.agents.map((x) => `<option value="${esc(x.id)}" ${g?.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('') || '<option value="">先创建 Agent 配置</option>'}</select></div>
      <div class="formfield"><label for="trialtask">任务描述</label><textarea id="trialtask" rows="3" style="min-height:82px">${esc(S.trial.task)}</textarea></div>
      <div class="pills">
        <button data-task="帮我精读并比较两篇论文，按照研究模板输出。">论文比较</button>
        <button data-task="给我做一个可交互的网页产品原型。">网页原型</button>
        <button data-task="审核这篇文案的重复表达。">文案审核</button>
        <button data-task="查一下最近的检索增强生成论文">检索论文</button>
      </div>
      <button class="btn primary" id="btn-discover" style="margin-top:16px" ${!g ? 'disabled' : ''}>${ic('search', true)} 让它去找能力</button>

      ${S.trial.stage ? `<div style="height:1px;background:var(--line);margin:20px 0 16px"></div>
      <h3 style="margin:0 0 8px;font-size:13.5px;font-weight:650">候选能力</h3>
      ${results.length ? results.map((a) => `<div class="cand">
        <input type="checkbox" data-choose="${esc(a.id)}" ${S.trial.chosen.includes(a.id) ? 'checked' : ''} aria-label="选择 ${esc(a.name)}">
        ${kicon(a.kind)}<div class="nm"><b>${esc(a.name)}</b><p>${esc(a.description)}${a.score ? ` · 相关度 ${a.score}` : ''}</p></div>${stateTag(a)}
      </div>`).join('') : `<div class="empty sm">${ic('search')}<b>没有命中的已授权能力</b>换个任务，或编辑此 Agent 的集合权限。</div>`}
      <div style="display:flex;gap:9px;margin-top:14px;flex-wrap:wrap">
        <button class="btn" id="btn-load" ${!S.trial.chosen.length ? 'disabled' : ''}>${ic('library', true)} 读取这些能力</button>
        ${S.trial.stage >= 2 ? `<button class="btn primary" id="btn-invoke" ${!S.trial.chosen.length ? 'disabled' : ''}>${ic('play', true)} 调用选中的能力</button>` : ''}
      </div>` : ''}

      ${S.trial.events.length ? `<div style="height:1px;background:var(--line);margin:20px 0 16px"></div>
        <h3 style="margin:0 0 10px;font-size:13.5px;font-weight:650">结果</h3>
        ${S.trial.events.map((x) => x.kind === 'invoke'
          ? `<div class="run-head ${x.warn ? 'bad' : 'ok'}" style="margin-bottom:8px">${ic(x.warn ? 'info' : 'check', true)} ${esc(x.title)}${x.ms ? ` · ${(x.ms / 1000).toFixed(1)} 秒` : ''}${x.runId ? ` <a href="#runs/${esc(x.abilityId)}" class="run-link">查看步骤 ${ic('chev', true)}</a>` : ''}</div>${x.text ? `<pre class="code run-result" style="margin-bottom:10px">${esc(x.text)}</pre>` : ''}`
          : `<div class="callout ${x.warn ? 'warn' : ''}" style="margin-bottom:8px">${ic(x.warn ? 'info' : 'check', true)}<span>${esc(x.text)}</span></div>`).join('')}` : ''}
    </div>

    <aside class="panel pad">
      <h3 style="margin:0 0 14px;font-size:13.5px;font-weight:650">Agent 视角</h3>
      <div class="field"><span class="label">Agent</span><div class="val">${esc(g?.name || '—')}</div></div>
      <div class="field"><span class="label">授权集合</span><div class="chips">${g ? (g.allRead ? '<span class="chip">全部已启用能力</span>' : g.collections.map((id) => `<span class="chip"><span class="coll-dot" style="--c:${esc(S.collections.find((c) => c.id === id)?.color || '#8b9fa5')}"></span>${esc(colName(id) || '')}</span>`).join('') || '<span class="faint">未授权任何集合</span>') : '—'}</div></div>
      <div class="field"><span class="label">可发现 / 可调用</span><div class="val">${g ? `${g.access.discoverable} 项 / ${g.access.executable} 项` : '—'}</div></div>
      <div style="height:1px;background:var(--line);margin:6px 0 4px"></div>
      ${[['discover', '发现候选', '按任务与访问范围返回能力摘要'], ['load', '加载内容', '读取 Prompt、Skill、资源与调用参数'], ['invoke', '真实调用', '执行工具 / 工作流，遵守权限与确认']]
        .map(([i, t, d], n) => `<div class="stepcard"><span class="num">${n + 1}</span><div><strong>${i} · ${t}</strong><p>${d}</p></div></div>`).join('')}
      <button class="btn" style="margin-top:14px;width:100%" id="btn-gologs">${ic('history', true)} 查看使用记录</button>
    </aside>
  </div>`;

  $('#btn-backlib').onclick = () => go('library');
  $('#btn-gologs').onclick = () => go('logs');
  $('#trialagent').onchange = (e) => {
    S.trial.agentId = e.target.value;
    S.trial.stage = 0; S.trial.results = []; S.trial.chosen = []; S.trial.events = [];
    renderTrial();
  };
  $('#trialtask').oninput = (e) => { S.trial.task = e.target.value; };
  $$('[data-task]').forEach((b) => {
    b.onclick = () => { S.trial.task = b.dataset.task; S.trial.stage = 0; S.trial.results = []; S.trial.chosen = []; S.trial.events = []; renderTrial(); };
  });
  $('#btn-discover').onclick = async () => {
    S.trial.task = $('#trialtask').value.trim();
    if (!S.trial.task) { toast('请输入任务描述', true); return; }
    try {
      const r = await api('/trial/discover', { method: 'POST', body: { agentId: S.trial.agentId, task: S.trial.task } });
      S.trial.results = r.results;
      S.trial.chosen = r.results.map((a) => a.id);
      S.trial.stage = 1; S.trial.events = [];
      renderTrial();
      toast(`已发现 ${r.results.length} 项候选能力`);
    } catch (e) { toast(e.message, true); }
  };
  $$('[data-choose]').forEach((c) => {
    c.onchange = () => {
      const id = c.dataset.choose;
      if (c.checked) { if (!S.trial.chosen.includes(id)) S.trial.chosen.push(id); } else S.trial.chosen = S.trial.chosen.filter((x) => x !== id);
      renderTrial();
    };
  });
  $('#btn-load')?.addEventListener('click', async () => {
    try {
      const r = await api('/trial/load', { method: 'POST', body: { agentId: S.trial.agentId, ids: S.trial.chosen } });
      S.trial.events = r.loaded.map((a) => ({ text: `已加载 ${a.name} · v${a.version}${a.assets.length ? `（含 ${a.assets.length} 个资源）` : ''}${a.invocation ? ` · 调用方式：${a.invocation.how}` : ''}` }));
      S.trial.stage = 2;
      renderTrial();
      toast('加载完成');
    } catch (e) { toast(e.message, true); }
  });
  $('#btn-invoke')?.addEventListener('click', async () => {
    const btn = $('#btn-invoke');
    btn.disabled = true; btn.innerHTML = `${ic('refresh', true)} 正在执行…`;
    const events = [];
    for (const id of S.trial.chosen) {
      const a = S.trial.results.find((x) => x.id === id);
      if (!a) continue;
      if (!['mcp', 'http', 'workflow'].includes(a.mode)) {
        events.push({ text: `${a.name}：内容由 Agent 读取后使用，无需调用`, warn: false });
        continue;
      }
      let args = {};
      if (a.mode === 'workflow' || a.mode === 'http') {
        const need = await askArgs(S.detail?.id === id ? S.detail : (await api('/abilities/' + encodeURIComponent(id))).ability);
        if (need === null) { events.push({ text: `${a.name}：已跳过（未填写参数）`, warn: true }); continue; }
        args = need;
      }
      try {
        const r = await api('/trial/invoke', { method: 'POST', body: { agentId: S.trial.agentId, id, arguments: args } });
        if (r.status === 'needs_approval') {
          events.push({ text: `${a.name}：需要你在「待确认」中批准（编号 ${r.approvalId}）`, warn: true });
        } else if (r.status === 'blocked') {
          events.push({ text: `${a.name}：${r.reason}`, warn: true });
        } else {
          events.push({ kind: 'invoke', title: `${a.name} · ${r.status === 'ok' ? '成功' : '失败'}`, text: prettyMaybe(r.text).slice(0, 4000), warn: r.status !== 'ok', ms: r.ms, runId: r.runId, abilityId: id });
        }
      } catch (e) {
        events.push({ text: `${a.name}：${e.message}`, warn: true });
      }
    }
    S.trial.events = [...S.trial.events.filter((x) => !x.kind), ...events];
    S.trial.stage = 3;
    await reloadOverview().catch(() => {});
    renderTrial();
  });
}

/* ============================== 时间 ============================== */

function fmtTime(t) {
  if (!t) return '';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return String(t);
  const diff = Date.now() - d.getTime();
  if (diff < 0) return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return `${Math.floor(diff / 60e3)} 分钟前`;
  if (diff < 86400e3) return `${Math.floor(diff / 3600e3)} 小时前`;
  if (diff < 7 * 86400e3) return `${Math.floor(diff / 86400e3)} 天前`;
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

boot().catch((e) => bootFail('启动异常：' + (e?.stack || e?.message || e)));
