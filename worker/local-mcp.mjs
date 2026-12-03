// A local owner selects one read-only MCP tool and binds its arguments. The Relay can request that query by ID.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const slugPattern = /^[a-z][a-z0-9_-]{0,39}$/;
const toolName = /^[A-Za-z0-9_.-]{1,128}$/;
const keyName = /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/;
const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const bounded = (v,bytes) => typeof v === 'string' && !/[\x00-\x1f\x7f]/.test(v) && Buffer.byteLength(v)<=bytes;
const fixedValue = v => v===null || typeof v==='boolean' || Number.isFinite(v) || bounded(v,1024);

export async function readLocalQueries(config=[]) {
  if (!Array.isArray(config) || config.length>16) throw Error('mcp_queries 应包含最多 16 个本机查询。');
  const seen=new Set(), result=[];
  for (const q of config) {
    if (!object(q) || Object.keys(q).some(k=>!['id','description','command','args','tool','tool_args'].includes(k)) ||
        typeof q.id!=='string' || !slugPattern.test(q.id) || seen.has(q.id) || !bounded(q.description,256) || !q.description.trim() ||
        !bounded(q.command,1024) || !path.isAbsolute(q.command) || !Array.isArray(q.args) || q.args.length>24 ||
        !q.args.every(v=>bounded(v,1024)) || typeof q.tool!=='string' || !toolName.test(q.tool)) {
      throw Error('本机 MCP 查询的标识、说明、程序或固定参数无效。');
    }
    const values=q.tool_args===undefined ? {} : q.tool_args;
    if (!object(values) || Object.keys(values).length>16 || Object.entries(values).some(([k,v])=>
      !keyName.test(k) || ['__proto__','constructor','prototype'].includes(k) || !fixedValue(v))) {
      throw Error('MCP 工具的本机固定参数须为简单字段和值。');
    }
    try {
      await fs.access(q.command,constants.X_OK);
      if (!(await fs.stat(q.command)).isFile()) throw Error();
    } catch { throw Error('本机 MCP 程序不存在或不能执行。'); }
    seen.add(q.id);
    result.push({id:'mcp:'+q.id,description:q.description,provider:'local-mcp',command:q.command,args:q.args,tool:q.tool,toolArgs:values});
  }
  return result;
}

function acceptsBinding(tool,values) {
  const s=tool.inputSchema;
  if (tool.annotations?.readOnlyHint!==true || tool.annotations?.destructiveHint===true || tool.execution?.taskSupport==='required' ||
      !object(s) || s.type!=='object' || (s.required!==undefined && !Array.isArray(s.required)) ||
      (s.properties!==undefined && !object(s.properties))) return false;
  // Only simple top-level schemas can be checked locally before dispatch.
  if (['allOf','oneOf','anyOf','$ref','if','not','dependentRequired','dependentSchemas','const','enum'].some(k=>Object.hasOwn(s,k))) return false;
  if ((s.required||[]).some(k=>typeof k!=='string' || !Object.hasOwn(values,k))) return false;
  const count=Object.keys(values).length;
  if (count<(s.minProperties??0) || count>(s.maxProperties??Infinity)) return false;
  for (const [key,value] of Object.entries(values)) {
    if (!Object.hasOwn(s.properties||{},key)) return false;
    const spec=s.properties[key];
    if (!object(spec)) return false;
    const types=Array.isArray(spec.type)?spec.type:[spec.type];
    const kind=value===null?'null':typeof value;
    if (!types.includes(kind) && !(kind==='number' && Number.isInteger(value) && types.includes('integer'))) return false;
    if (spec.enum && (!Array.isArray(spec.enum) || !spec.enum.includes(value))) return false;
    if (Object.hasOwn(spec,'const') && spec.const!==value) return false;
  }
  return true;
}

async function* frames(stream) {
  let pending=Buffer.alloc(0), received=0;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  for await (const chunk of stream) {
    received+=chunk.length;
    if (received>1024*1024) throw Error('MCP 会话输出超过 1 MiB。');
    pending=Buffer.concat([pending,chunk]);
    let end;
    while ((end=pending.indexOf(10))!==-1) {
      if(end>256*1024) throw Error('MCP 消息超过 256 KiB。');
      const line=pending.subarray(0,end);pending=pending.subarray(end+1);
      let message;
      try {message=JSON.parse(decoder.decode(line));} catch {throw Error('MCP 返回了无效的 stdio 消息。');}
      if (!object(message)||message.jsonrpc!=='2.0') throw Error('MCP 返回了无效的 JSON-RPC 消息。');
      yield message;
    }
    if (pending.length>256*1024) throw Error('MCP 消息超过 256 KiB。');
  }
}

export async function runLocalQuery(binding,args,input,signal) {
  if (!Array.isArray(args) || args.length || input!=='') throw Error('本机固定查询不接收远端输入或参数。');
  signal?.throwIfAborted();
  const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'relay-mcp-query-'));
  const env=Object.fromEntries(['HOME','PATH','LANG','LC_ALL','TMPDIR','XDG_CONFIG_HOME','XDG_DATA_HOME'].filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
  const child=spawn(binding.command,binding.args,{cwd:scratch,env,shell:false,detached:process.platform!=='win32',stdio:['pipe','pipe','ignore']});
  const ended=new Promise(resolve=>child.once('close',resolve));
  const messages=frames(child.stdout);
  let seq=0, failure;
  function stop() {
    if(child.pid) {
      try { if(process.platform==='win32') child.kill('SIGKILL'); else process.kill(-child.pid,'SIGKILL'); } catch { /* group already exited */ }
    }
    child.stdin.destroy();
    child.stdout.destroy();
  }
  function fail(reason) { failure??=Error(reason);stop(); }
  const onAbort=()=>fail('本机 MCP 查询已取消。');
  const deadline=setTimeout(()=>fail('本机 MCP 查询超时。'),20000);
  signal?.addEventListener('abort',onAbort,{once:true});
  process.once('exit',stop);
  child.once('error',()=>fail('本机 MCP 程序无法启动。'));
  child.stdin.on('error',()=>fail('本机 MCP 连接已结束。'));
  function send(message) {
    if(failure) throw failure;
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
  }
  async function request(method,params) {
    const id=++seq;
    send({id,method,params});
    for (;;) {
      const next=await messages.next();
      if (failure) throw failure;
      if (next.done) throw Error('本机 MCP 没有返回查询结果。');
      const msg=next.value;
      // This client advertises no roots, sampling or user prompt capabilities.
      if (typeof msg.method==='string') {
        if (Object.hasOwn(msg,'id')) send(msg.method==='ping'?{id:msg.id,result:{}}:{id:msg.id,error:{code:-32601,message:'Unsupported request'}});
        continue;
      }
      if (msg.id!==id || msg.error || !object(msg.result)) throw Error('本机 MCP 未完成 '+method+'。');
      return msg.result;
    }
  }
  try {
    if (signal?.aborted) onAbort();
    const init=await request('initialize',{protocolVersion:versions[0],capabilities:{},clientInfo:{name:'relay-worker-query',version:'1'}});
    if(!versions.includes(init.protocolVersion)||!object(init.capabilities?.tools)) throw Error('本机 MCP 服务不支持查询工具。');
    send({method:'notifications/initialized'});
    let cursor;
    const cursors=new Set();
    const values=binding.toolArgs||{};
    for(let page=0;;page++) {
      const list=await request('tools/list',cursor===undefined?{}:{cursor});
      if (!Array.isArray(list.tools)) throw Error('本机 MCP 工具清单无效。');
      const matches=list.tools.filter(t=>t?.name===binding.tool);
      if(matches.length) {
        if (matches.length!==1 || !acceptsBinding(matches[0],values)) throw Error('本机 MCP 工具的只读声明或固定参数未通过校验。');
        break;
      }
      cursor=list.nextCursor;
      if (typeof cursor!=='string' || !cursor || !bounded(cursor,512) || cursors.has(cursor) || page>=7) throw Error('本机 MCP 未列出已配置的工具。');
      cursors.add(cursor);
    }
    const result=await request('tools/call',{name:binding.tool,arguments:values});
    if (result.isError || !Array.isArray(result.content) || !result.content.length || !result.content.every(c=>c?.type==='text' && typeof c.text==='string')) {
      throw Error('本机 MCP 未返回成功的纯文本结果。');
    }
    const data=Buffer.from(result.content.map(c=>c.text).join('\n'));
    if (!data.length || data.length>65536) throw Error('本机 MCP 输出须为最多 64 KiB 的文本。');
    return {filename:binding.id.slice(4)+'.txt',mime_type:'text/plain',data_base64:data.toString('base64'),sha256:createHash('sha256').update(data).digest('hex')};
  } catch(e) {
    if(failure) throw failure;
    if(e.code) throw Error('本机 MCP 连接已结束。');
    throw e;
  } finally {
    clearTimeout(deadline);signal?.removeEventListener('abort',onAbort);
    stop();await ended;process.off('exit',stop);
    await fs.rm(scratch,{recursive:true,force:true});
  }
}
