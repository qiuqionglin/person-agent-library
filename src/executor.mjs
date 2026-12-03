// 统一执行入口：MCP 端点的 invoke、网页「试用」、Workflow 的步骤都走这里。
// 顺序：存在性 → 启用 → 授权集合 → 调用白名单 → 运行条件 → 审批 → 真实执行 → 记录
import { db, tables, logEvent } from './store.mjs';
import { config } from './config.mjs';
import { uid, iso, HttpError } from './util.mjs';
import { authorized } from './library.mjs';
import { callUpstreamTool, callHttpTool, toToolResult, resultText, fillTemplate } from './upstream.mjs';
import { runWorkflow, bindExecutor } from './workflow.mjs';

const APPROVALS = 'approvals';
if (!Array.isArray(db.db[APPROVALS])) db.db[APPROVALS] = [];

/** 能力是否「可执行」（有真实执行目标） */
export function executionMode(a) {
  if (a.kind === 'MCP') {
    if (a.http?.url) return 'http';
    if (a.upstream && (a.upstream.url || a.upstream.command)) return 'mcp';
    return null;
  }
  if (a.kind === 'Workflow') return a.workflow?.steps?.length ? 'workflow' : null;
  return 'content'; // Skill / Prompt / 资料：返回内容本身
}

/** 根据配置自动推导 ready 状态 */
export function computeReady(a) {
  if (a.kind === 'MCP' || a.kind === 'Workflow') return executionMode(a) ? 'ready' : 'config';
  return 'ready';
}

/** 调用前的权限判定；返回 { ok, reason } */
export function checkInvoke(agent, a, { owner = false } = {}) {
  if (!a) return { ok: false, reason: '能力不存在' };
  if (!a.enabled) return { ok: false, reason: `「${a.name}」已停用` };
  if (owner) return { ok: true };
  if (!agent) return { ok: false, reason: '缺少调用方身份' };
  if (!authorized(agent, a)) return { ok: false, reason: `「${a.name}」不在此 Agent 的授权集合内` };
  if (['MCP', 'Workflow'].includes(a.kind) && !(agent.exec || []).includes(a.id)) {
    return { ok: false, reason: `此 Agent 未被允许调用「${a.name}」，请在 Relay 的 Agent 设置中勾选` };
  }
  return { ok: true };
}

/* ---------------- 审批 ---------------- */

function approvalKey(abilityId, agentId, args, tool) {
  return JSON.stringify([abilityId, agentId || null, tool || null, args || {}]);
}

export function listApprovals({ status } = {}) {
  expireApprovals();
  return db.db[APPROVALS].filter((x) => !status || x.status === status);
}

export function getApproval(id) {
  return db.db[APPROVALS].find((x) => x.id === id);
}

function expireApprovals() {
  const now = Date.now();
  let changed = false;
  for (const ap of db.db[APPROVALS]) {
    if (ap.status === 'pending' && ap.expiresAt < now) { ap.status = 'expired'; changed = true; }
  }
  if (db.db[APPROVALS].length > 500) { db.db[APPROVALS].length = 500; changed = true; }
  if (changed) db.save();
}

function createApproval(a, agent, req, reason) {
  expireApprovals();
  const key = approvalKey(a.id, agent?.id, req.arguments, req.tool);
  const existing = db.db[APPROVALS].find((x) => x.key === key && x.status === 'pending');
  if (existing) return existing;
  const ap = {
    id: uid('apv'),
    key,
    abilityId: a.id,
    abilityName: a.name,
    agentId: agent?.id || null,
    agentName: agent?.name || '未知 Agent',
    tool: req.tool || null,
    arguments: req.arguments || {},
    reason,
    status: 'pending',
    createdAt: iso(),
    expiresAt: Date.now() + config.approvalTtlMs,
    decidedAt: null,
    result: null,
  };
  db.db[APPROVALS].unshift(ap);
  db.save();
  logEvent({ agentName: ap.agentName, agentId: ap.agentId, action: 'approval', name: a.name, result: `等待用户审批：${reason}` });
  return ap;
}

/** 用户批准后执行；返回执行结果 */
export async function approveAndRun(id) {
  const ap = getApproval(id);
  if (!ap) throw new HttpError(404, '审批请求不存在');
  expireApprovals();
  if (ap.status !== 'pending') throw new HttpError(409, `该请求已${{ approved: '批准', rejected: '拒绝', expired: '过期' }[ap.status] || ap.status}`);
  const a = db.db[tables.ABILITIES].find((x) => x.id === ap.abilityId);
  const agent = db.db[tables.AGENTS].find((g) => g.id === ap.agentId) || null;
  ap.status = 'approved';
  ap.decidedAt = iso();
  db.save();
  const r = await executeAbility(a, { tool: ap.tool, arguments: ap.arguments }, { agent, approved: true, via: 'approval' });
  ap.result = { status: r.status, text: resultText(r.result ?? r).slice(0, 20000) };
  db.save();
  return { approval: ap, execution: r };
}

export function rejectApproval(id) {
  const ap = getApproval(id);
  if (!ap) throw new HttpError(404, '审批请求不存在');
  if (ap.status !== 'pending') throw new HttpError(409, '该请求已处理');
  ap.status = 'rejected';
  ap.decidedAt = iso();
  db.save();
  logEvent({ agentName: ap.agentName, agentId: ap.agentId, action: 'approval', name: ap.abilityName, result: '用户已拒绝' });
  return ap;
}

/* ---------------- 执行 ---------------- */

/**
 * 执行一个能力。
 * req: { tool?, arguments? }
 * ctx: { agent, owner?, approved?, via: 'mcp' | 'trial' | 'workflow' | 'approval' | 'web', depth? }
 * 返回 { status: 'ok' | 'error' | 'blocked' | 'needs_approval', result?, reason?, approvalId?, run? }
 */
export async function executeAbility(a, req = {}, ctx = {}) {
  const agent = ctx.agent || null;
  const who = agent?.name || (ctx.owner ? '我（网页）' : '未知');
  if ((ctx.depth || 0) > 5) return { status: 'blocked', reason: 'Workflow 嵌套层数过深' };

  const perm = checkInvoke(agent, a, { owner: ctx.owner });
  if (!perm.ok) {
    logEvent({ agentName: who, agentId: agent?.id, action: 'invoke', name: a?.name || '?', result: `已阻止：${perm.reason}` });
    return { status: 'blocked', reason: perm.reason };
  }

  const mode = executionMode(a);
  if (!mode) {
    const reason = a.kind === 'Workflow' ? `「${a.name}」还没有配置执行步骤` : `「${a.name}」还没有绑定上游服务或 HTTP 接口`;
    logEvent({ agentName: who, agentId: agent?.id, action: 'invoke', name: a.name, result: `已阻止：${reason}` });
    return { status: 'blocked', reason };
  }

  // 需要审批：Agent 调用标记为「需确认」的能力时（用户本人在网页上操作不需要）
  if (a.requireApproval && !ctx.approved && !ctx.owner) {
    const ap = createApproval(a, agent, req, '此能力设置为「每次调用需用户确认」');
    return {
      status: 'needs_approval',
      approvalId: ap.id,
      reason: `「${a.name}」需要用户在 Relay 中确认后才会执行。请提醒用户打开 Relay →「待确认」批准，然后用 check_approval 查看结果。`,
    };
  }

  const args = req.arguments && typeof req.arguments === 'object' ? req.arguments : {};
  const t0 = Date.now();
  try {
    let result;
    let run;
    if (mode === 'http') {
      const r = await callHttpTool(a.http, args);
      // JSON 返回结构化数据；其它（XML / HTML / 文本）直接返回正文，不再包一层
      const body = r.data !== null && r.data !== undefined ? r.data : (r.text || '');
      result = toToolResult(body, !r.ok);
      if (r.data !== null && r.data !== undefined && typeof r.data === 'object') result.structuredContent = Array.isArray(r.data) ? { items: r.data } : r.data;
      if (!r.ok) result.content.unshift({ type: 'text', text: `上游返回 HTTP ${r.status}` });
      if (r.truncated) result.content.push({ type: 'text', text: '（响应过大，已截断）' });
    } else if (mode === 'mcp') {
      result = await callUpstreamTool(a.id, a.upstream, req.tool, args);
    } else if (mode === 'workflow') {
      run = await runWorkflow(a, args, { ...ctx, trigger: ctx.via === 'mcp' ? 'agent' : (ctx.trigger || 'manual') });
      result = toToolResult(
        run.status === 'error'
          ? `运行失败：${run.error}\n\n运行编号：${run.id}`
          : `${run.output || '（无输出）'}\n\n运行编号：${run.id}`,
        run.status === 'error',
      );
    } else {
      // Skill / Prompt / 资料：返回内容（Prompt 填入变量）
      const text = a.kind === 'Prompt' ? fillTemplate(a.body, args) : a.body;
      result = toToolResult(text);
    }
    const ms = Date.now() - t0;
    const preview = resultText(result).replace(/\s+/g, ' ').slice(0, 120);
    logEvent({
      agentName: who,
      agentId: agent?.id,
      action: 'invoke',
      name: a.name + (req.tool && !a.upstream?.tool ? ` / ${req.tool}` : ''),
      result: `${result.isError ? '返回错误' : '成功'} · ${ms}ms · ${preview}`,
    });
    return { status: result.isError ? 'error' : 'ok', result, ms, run };
  } catch (e) {
    const reason = e.message || String(e);
    logEvent({ agentName: who, agentId: agent?.id, action: 'invoke', name: a.name, result: `失败：${reason.slice(0, 200)}` });
    return { status: 'error', reason, result: toToolResult(reason, true) };
  }
}

bindExecutor(executeAbility);
