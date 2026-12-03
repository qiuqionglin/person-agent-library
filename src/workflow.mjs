// Workflow 执行引擎
//
// Workflow 能力的定义（ability.workflow）：
// {
//   inputs: [{ name, description, required, default }],
//   steps: [
//     { id: 'search', ability: 'mcp-arxiv', tool: 'search', args: { query: '{{inputs.topic}}' } },
//     { id: 'fetch',  type: 'fetch', url: '{{inputs.url}}' },
//     { id: 'note',   type: 'template', template: '# {{inputs.topic}}\n{{steps.search.output}}' },
//   ],
//   output: '{{steps.note.output}}',
//   schedule: { enabled: true, every: '1d' | '6h' | '30m' | 'weekly:mon@09:00' | 'daily@09:00', inputs: {...} }
// }
//
// 步骤类型：
//   ability（默认）— 调用另一个能力：MCP/HTTP 工具会真实执行；Prompt 返回填好变量的文本；Skill/资料返回正文
//   fetch          — 抓取网页正文
//   template       — 拼接文本
//
// 每次运行生成一条 run 记录（存数据库），含每步的输入、输出、耗时、错误。
import { db, tables, logEvent } from './store.mjs';
import { config } from './config.mjs';
import { uid, iso, HttpError } from './util.mjs';
import { safeFetch, htmlToText } from './net.mjs';
import { fillTemplate, resultText } from './upstream.mjs';

const RUNS = 'workflowRuns';
if (!Array.isArray(db.db[RUNS])) db.db[RUNS] = [];

let executeAbility = null; // 由 executor.mjs 注入，避免循环依赖
export function bindExecutor(fn) { executeAbility = fn; }

/* ---------------- 定义校验 ---------------- */

const STEP_ID = /^[a-zA-Z_][\w-]{0,40}$/;

export function normalizeWorkflow(def) {
  if (!def || typeof def !== 'object') return null;
  const inputs = (Array.isArray(def.inputs) ? def.inputs : [])
    .filter((x) => x && STEP_ID.test(String(x.name || '')))
    .slice(0, 20)
    .map((x) => ({
      name: String(x.name),
      description: String(x.description || '').slice(0, 200),
      required: !!x.required,
      default: x.default === undefined ? undefined : String(x.default).slice(0, 2000),
    }));
  const steps = (Array.isArray(def.steps) ? def.steps : []).slice(0, config.workflow.maxSteps).map((s, i) => {
    const type = ['ability', 'fetch', 'template'].includes(s?.type) ? s.type : 'ability';
    const id = STEP_ID.test(String(s?.id || '')) ? String(s.id) : `step${i + 1}`;
    const step = { id, type, title: String(s?.title || '').slice(0, 80) };
    if (type === 'ability') {
      step.ability = String(s?.ability || '');
      if (s?.tool) step.tool = String(s.tool).slice(0, 120);
      step.args = s?.args && typeof s.args === 'object' ? s.args : {};
    } else if (type === 'fetch') {
      step.url = String(s?.url || '');
    } else {
      step.template = String(s?.template || '').slice(0, 20000);
    }
    step.continueOnError = !!s?.continueOnError;
    return step;
  });
  const ids = new Set();
  for (const s of steps) {
    if (ids.has(s.id)) throw new HttpError(400, `步骤 id 重复：${s.id}`);
    ids.add(s.id);
  }
  let schedule = null;
  if (def.schedule && typeof def.schedule === 'object') {
    const every = String(def.schedule.every || '').trim();
    if (every && !parseSchedule(every)) throw new HttpError(400, `无法识别的定时规则：${every}（示例：30m、6h、1d、daily@09:00、weekly:mon@09:00）`);
    schedule = {
      enabled: !!def.schedule.enabled && !!every,
      every,
      inputs: def.schedule.inputs && typeof def.schedule.inputs === 'object' ? def.schedule.inputs : {},
      agentId: def.schedule.agentId ? String(def.schedule.agentId) : null,
      lastRunAt: def.schedule.lastRunAt || null,
      nextRunAt: null,
    };
    if (schedule.enabled) schedule.nextRunAt = nextRunTime(every, Date.now());
  }
  return { inputs, steps, output: String(def.output || '').slice(0, 20000), schedule };
}

/* ---------------- 定时规则 ---------------- */

const DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

export function parseSchedule(s) {
  let m = /^(\d+)\s*(m|h|d)$/i.exec(s);
  if (m) {
    const n = Number(m[1]);
    const ms = n * { m: 60e3, h: 3600e3, d: 86400e3 }[m[2].toLowerCase()];
    if (ms < 5 * 60e3) return null; // 最短 5 分钟
    return { kind: 'interval', ms };
  }
  m = /^daily@(\d{1,2}):(\d{2})$/i.exec(s);
  if (m && Number(m[1]) < 24 && Number(m[2]) < 60) return { kind: 'daily', h: Number(m[1]), min: Number(m[2]) };
  m = /^weekly:(sun|mon|tue|wed|thu|fri|sat)@(\d{1,2}):(\d{2})$/i.exec(s);
  if (m && Number(m[2]) < 24 && Number(m[3]) < 60) return { kind: 'weekly', day: DAYS[m[1].toLowerCase()], h: Number(m[2]), min: Number(m[3]) };
  return null;
}

/** 下一次运行时间（毫秒时间戳，服务器本地时区） */
export function nextRunTime(every, from) {
  const r = parseSchedule(every);
  if (!r) return null;
  if (r.kind === 'interval') return from + r.ms;
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setHours(r.h, r.min);
  if (r.kind === 'daily') {
    if (d.getTime() <= from) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  let add = (r.day - d.getDay() + 7) % 7;
  if (add === 0 && d.getTime() <= from) add = 7;
  d.setDate(d.getDate() + add);
  return d.getTime();
}

export function describeSchedule(every) {
  const r = parseSchedule(every || '');
  if (!r) return '';
  const pad = (n) => String(n).padStart(2, '0');
  if (r.kind === 'interval') {
    const { ms } = r;
    if (ms % 86400e3 === 0) return `每 ${ms / 86400e3} 天`;
    if (ms % 3600e3 === 0) return `每 ${ms / 3600e3} 小时`;
    return `每 ${ms / 60e3} 分钟`;
  }
  if (r.kind === 'daily') return `每天 ${pad(r.h)}:${pad(r.min)}`;
  return `每周${'日一二三四五六'[r.day]} ${pad(r.h)}:${pad(r.min)}`;
}

/* ---------------- 运行 ---------------- */

function getPath(obj, p) {
  return p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** 递归地把 args 里的字符串模板展开；整个值恰好是一个 {{x}} 时保留原始类型 */
function expand(value, ctx) {
  if (typeof value === 'string') {
    const whole = /^\{\{\s*([\w.-]+)\s*\}\}$/.exec(value);
    if (whole) {
      const v = getPath(ctx, whole[1]);
      return v === undefined ? '' : v;
    }
    return fillTemplate(value, ctx);
  }
  if (Array.isArray(value)) return value.map((v) => expand(v, ctx));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expand(v, ctx)]));
  }
  return value;
}

function clip(s, n = 20000) {
  const t = typeof s === 'string' ? s : JSON.stringify(s);
  return t.length > n ? t.slice(0, n) + `\n…（已截断，共 ${t.length} 字符）` : t;
}

/**
 * 运行一个 Workflow。
 * ctx: { agent, trigger: 'manual' | 'agent' | 'schedule', approved: bool }
 * 返回 run 记录。
 */
export async function runWorkflow(ability, inputs = {}, ctx = {}) {
  if (!executeAbility) throw new Error('执行器未初始化');
  const wf = ability.workflow;
  if (!wf || !Array.isArray(wf.steps) || !wf.steps.length) throw new HttpError(400, `「${ability.name}」还没有配置步骤`);

  // 校验与补全输入
  const resolvedInputs = {};
  for (const def of wf.inputs || []) {
    let v = inputs?.[def.name];
    if ((v === undefined || v === '') && def.default !== undefined) v = def.default;
    if ((v === undefined || v === '') && def.required) throw new HttpError(400, `缺少必填输入：${def.name}`);
    if (v !== undefined) resolvedInputs[def.name] = v;
  }
  for (const [k, v] of Object.entries(inputs || {})) if (!(k in resolvedInputs)) resolvedInputs[k] = v;

  const run = {
    id: uid('run'),
    abilityId: ability.id,
    abilityName: ability.name,
    trigger: ctx.trigger || 'manual',
    agentId: ctx.agent?.id || null,
    agentName: ctx.agent?.name || (ctx.trigger === 'schedule' ? '定时任务' : '网页'),
    inputs: resolvedInputs,
    status: 'running',
    steps: [],
    output: null,
    error: null,
    startedAt: iso(),
    finishedAt: null,
  };
  db.db[RUNS].unshift(run);
  if (db.db[RUNS].length > 500) db.db[RUNS].length = 500;
  db.save();

  const scope = { inputs: resolvedInputs, steps: {} };
  const t0 = Date.now();
  try {
    for (const step of wf.steps) {
      const rec = { id: step.id, type: step.type, title: step.title, status: 'running', startedAt: iso(), ms: 0, input: null, output: null, error: null };
      run.steps.push(rec);
      const s0 = Date.now();
      try {
        let outputText;
        let raw;
        if (step.type === 'template') {
          outputText = fillTemplate(step.template, scope);
          rec.input = { template: clip(step.template, 2000) };
        } else if (step.type === 'fetch') {
          const url = fillTemplate(step.url, scope).trim();
          rec.input = { url };
          const r = await safeFetch(url, { timeoutMs: Math.min(config.workflow.stepTimeoutMs, 30000) });
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          if (/^(application\/pdf|image\/|audio\/|video\/|application\/vnd\.openxmlformats)/i.test(r.contentType)) {
            throw new Error('这个地址返回的是文件。请选择有正文的网页，或在能力库中上传文档。');
          }
          if (/html/i.test(r.contentType)) {
            const page = htmlToText(r.text, r.url);
            outputText = `# ${page.title || url}\n\n${page.text}`;
            raw = { title: page.title, url: r.url };
          } else {
            outputText = r.text;
          }
        } else {
          const target = db.db[tables.ABILITIES].find((a) => a.id === step.ability);
          if (!target) throw new Error(`引用的能力不存在：${step.ability}`);
          if (target.id === ability.id) throw new Error('Workflow 不能调用自身');
          const args = expand(step.args || {}, scope);
          rec.input = { ability: target.name, tool: step.tool || undefined, args };
          const result = await Promise.race([
            executeAbility(target, { tool: step.tool, arguments: args }, { ...ctx, via: 'workflow', depth: (ctx.depth || 0) + 1 }),
            new Promise((_, rej) => setTimeout(() => rej(new Error(`步骤超时（${Math.round(config.workflow.stepTimeoutMs / 1000)} 秒）`)), config.workflow.stepTimeoutMs)),
          ]);
          if (result?.status === 'needs_approval') {
            throw new Error(`需要审批：${result.reason}（审批编号 ${result.approvalId}）`);
          }
          if (result?.status === 'blocked') throw new Error(result.reason);
          raw = result?.result;
          outputText = resultText(result?.result ?? result);
          if (result?.result?.isError) throw new Error(`工具返回错误：${clip(outputText, 500)}`);
        }
        scope.steps[step.id] = { output: outputText, raw };
        rec.output = clip(outputText);
        rec.status = 'ok';
      } catch (e) {
        rec.status = 'error';
        rec.error = String(e.message || e).slice(0, 1000);
        scope.steps[step.id] = { output: '', error: rec.error };
        if (!step.continueOnError) throw new Error(`步骤「${step.title || step.id}」失败：${rec.error}`);
      } finally {
        rec.ms = Date.now() - s0;
        db.save();
      }
    }
    const last = wf.steps[wf.steps.length - 1];
    run.output = clip(wf.output ? fillTemplate(wf.output, scope) : (scope.steps[last.id]?.output || ''), 60000);
    run.status = run.steps.some((s) => s.status === 'error') ? 'partial' : 'ok';
  } catch (e) {
    run.status = 'error';
    run.error = String(e.message || e).slice(0, 1500);
  } finally {
    run.finishedAt = iso();
    run.ms = Date.now() - t0;
    db.save();
    logEvent({
      agentName: run.agentName,
      agentId: run.agentId,
      action: 'workflow',
      name: ability.name,
      result: run.status === 'error' ? `失败：${run.error}` : `完成 ${run.steps.length} 步，用时 ${(run.ms / 1000).toFixed(1)} 秒`,
    });
  }
  return run;
}

export function listRuns({ abilityId, limit = 50 } = {}) {
  return db.db[RUNS].filter((r) => !abilityId || r.abilityId === abilityId).slice(0, limit);
}
export function getRun(id) {
  return db.db[RUNS].find((r) => r.id === id);
}

/* ---------------- 定时调度 ---------------- */

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    for (const a of db.db[tables.ABILITIES]) {
      const sc = a.workflow?.schedule;
      if (a.kind !== 'Workflow' || !a.enabled || !sc?.enabled || !sc.nextRunAt) continue;
      if (sc.nextRunAt > now) continue;
      sc.lastRunAt = iso();
      sc.nextRunAt = nextRunTime(sc.every, now);
      db.save();
      const agent = sc.agentId ? db.db[tables.AGENTS].find((g) => g.id === sc.agentId) : null;
      // 定时运行以「所有者」身份执行（相当于用户自己点运行），但仍遵守能力的启用与运行条件
      runWorkflow(a, sc.inputs || {}, { trigger: 'schedule', agent, owner: true }).catch((e) => {
        console.error('[relay:workflow] 定时运行失败', a.name, e.message);
      });
    }
  } finally {
    ticking = false;
  }
}

let timer = null;
export function startScheduler() {
  if (!config.workflow.schedulerEnabled || timer) return;
  // 重启后补齐 nextRunAt
  for (const a of db.db[tables.ABILITIES]) {
    const sc = a.workflow?.schedule;
    if (sc?.enabled && !sc.nextRunAt) sc.nextRunAt = nextRunTime(sc.every, Date.now());
  }
  timer = setInterval(tick, config.workflow.schedulerTickMs);
  timer.unref?.();
  setTimeout(tick, 2000).unref?.();
}
export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
