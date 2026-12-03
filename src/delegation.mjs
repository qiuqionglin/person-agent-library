import { submitDeviceJob } from './worker-jobs.mjs';
import { assert } from './util.mjs';

export async function submitTextDelegation(agentId, request) {
  const {target,task,text,idempotency_key} = request || {};
  assert(target && typeof target.device_id==='string' && Object.keys(target).length===1 &&
    ['summary','action_items'].includes(task) && typeof text==='string' && text.trim() &&
    !text.includes('\0') && Buffer.byteLength(text)<=8192 && Object.keys(request).every(k=>['target','task','text','idempotency_key'].includes(k)),
    400,'请指定设备、摘要或行动项任务和最多 8 KiB 的原文');
  return submitDeviceJob(agentId,{device_id:target.device_id,tool_id:'codex.text',args:[task],input:text,request_id:idempotency_key},{codexText:true});
}
