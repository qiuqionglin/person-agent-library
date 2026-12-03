// Use the installed Codex app-server's text sampling primitive. Only a fixed,
// local initialization message can enter an executable turn.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const prompts = new Map([
  ['summary', '用原文的语言概括以下材料，保留关键事实。只写摘要。'],
  ['action_items', '用原文的语言从以下材料提取行动项、责任人和日期。只使用有依据的信息。'],
]);
const bootstrap = 'Reply with exactly READY. Do not call any tool.';
const deniedItems = new Set(['commandExecution','mcpToolCall','dynamicToolCall','fileChange','webSearch','collabAgentToolCall','imageGeneration']);

export async function runCodexText(executable, task, input, signal) {
  if (!path.isAbsolute(executable) || !prompts.has(task) || typeof input !== 'string' ||
      !input.trim() || Buffer.byteLength(input)>8192 || input.includes('\0')) throw Error('Codex 文本任务或输入无效');
  signal?.throwIfAborted();
  const cwd=await fs.mkdtemp(path.join(os.tmpdir(),'relay-codex-text-'));
  const args=['-c','web_search="disabled"','--disable','apps','--disable','plugins','--disable','shell_tool','--disable','unified_exec','app-server','--listen','stdio://'];
  const env=Object.fromEntries(['HOME','USER','LOGNAME','PATH','LANG','LC_ALL','TMPDIR','HTTP_PROXY','HTTPS_PROXY','NO_PROXY','http_proxy','https_proxy','no_proxy','CODEX_HOME','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
  const child=spawn(executable,args,{cwd,env,stdio:['pipe','pipe','ignore'],shell:false,detached:process.platform!=='win32'});
  const ended=new Promise(resolve=>child.once('close',resolve));
  let counter=0, failure, closed=false, threadId;
  const replies=new Map(), turns=new Map();
  function stop() {
    if (!child.pid || closed) return;
    try {
      if (process.platform==='win32') child.kill('SIGKILL');
      else process.kill(-child.pid,'SIGKILL');
    } catch { /* The process already exited. */ }
  }
  function fail(message) {
    failure ??= Error(message);
    for (const requests of [replies,turns]) {
      for (const item of requests.values()) item.reject?.(failure);
      requests.clear();
    }
  }
  function abort() { fail('文本委派已取消'); stop(); }
  function send(msg) { child.stdin.write(JSON.stringify(msg)+'\n'); }
  function call(method,params) {
    if (failure) return Promise.reject(failure);
    const id=++counter;
    return new Promise((resolve,reject)=>{
      replies.set(id,{resolve,reject,method});
      send({id,method,params});
    });
  }
  child.stdin.on('error',()=>fail('本机 Codex 连接已结束'));
  child.once('error',()=>fail('无法启动已配置的 Codex'));
  child.once('close',()=>{closed=true;fail('本机 Codex 已结束连接');});
  const lines=createInterface({input:child.stdout});
  lines.on('line',line=>{
    if (line.length>4*1024*1024) { fail('Codex 响应超出上限');stop();return; }
    let msg;try{msg=JSON.parse(line);}catch{return;}
    if ('id' in msg && 'method' in msg) {
      send({id:msg.id,error:{code:-32601,message:'This text-only client does not serve tools or approvals.'}});
      return;
    }
    if ('id' in msg) {
      const pending=replies.get(msg.id);if(!pending)return;
      replies.delete(msg.id);
      if (msg.error) pending.reject(Error('本机 Codex 未完成 '+pending.method+'，请检查登录状态和 app-server 版本'));
      else pending.resolve(msg.result);
    } else if (msg.method==='turn/completed') {
      const turn=msg.params?.turn;
      const current=turns.get(turn?.id);
      if(current?.resolve){turns.delete(turn.id);current.resolve(turn.status);}
      else if(turn?.id)turns.set(turn.id,{status:turn.status});
    } else if (msg.method==='item/started' && deniedItems.has(msg.params?.item?.type)) {
      fail('Codex 初始化出现工具调用，委派已中止');stop();
    }
  });
  const timeout=setTimeout(()=>{fail('本机 Codex 文本委派超时');stop();},90000);
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted)abort();
  try {
    await call('initialize',{clientInfo:{name:'relay-document-delegation',version:'1'},capabilities:{experimentalApi:true}});
    send({method:'initialized',params:{}});
    const created=await call('thread/start',{cwd,ephemeral:false,sandbox:'read-only',approvalPolicy:'never',
      selectedCapabilityRoots:[],dynamicTools:[],environments:[],
      baseInstructions:'Handle text-only sampling. For initialization reply READY with no tools. Use only provided material.'});
    threadId=created?.thread?.id;
    if (typeof threadId!=='string' || !threadId) throw Error('Codex 没有返回任务标识');
    const started=await call('turn/start',{threadId,environments:[],effort:'low',input:[{type:'text',text:bootstrap,text_elements:[]}]});
    const id=started?.turn?.id;
    if(typeof id!=='string' || !id)throw Error('Codex 初始化失败');
    if (failure) throw failure;
    const state=turns.get(id)?.status ?? await new Promise((resolve,reject)=>turns.set(id,{resolve,reject}));
    if(state!=='completed')throw Error('Codex 初始化未完成');
    // thread/sample returns text or null for tool calls; never replay a sample as a turn.
    const sample=await call('thread/sample',{threadId,expectedTurnId:id,disableMcp:true,effort:'low',
      prompt:prompts.get(task)+'\n\n'+input});
    if(typeof sample?.text!=='string' || !sample.text.trim() || Buffer.byteLength(sample.text)>65536)
      throw Error('Codex 没有返回可交付的文本');
    const data=Buffer.from(sample.text);
    return {filename:task+'.txt',mime_type:'text/plain',data_base64:data.toString('base64'),sha256:createHash('sha256').update(data).digest('hex')};
  } finally {
    clearTimeout(timeout);
    const cleanup=setTimeout(stop,1800);cleanup.unref();
    // Only archive the seed thread created by this process, never an existing user session.
    if (threadId && !failure) await call('thread/archive',{threadId}).catch(()=>{});
    child.stdin.end();
    await ended;
    clearTimeout(cleanup);
    signal?.removeEventListener('abort',abort);
    lines.close();
    await fs.rm(cwd,{recursive:true,force:true});
  }
}
