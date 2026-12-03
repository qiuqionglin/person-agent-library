// The system utility receives canonical JSON on stdin and emits a single plist on stdout.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';

const executable = '/usr/bin/plutil';
export const nativePlist = {
  id:'macos:plutil', provider:'macos-plutil',
  description:'macOS plutil：将 JSON 字典或数组转换成属性列表。参数为 xml1（默认）或 binary1。',
};

export async function plistAvailable() {
  if (process.platform !== 'darwin') return false;
  try { await fs.access(executable, constants.X_OK); return true; }
  catch { return false; }
}

function normalize(input, format) {
  if (typeof input !== 'string' || !input.length || Buffer.byteLength(input)>32768) throw Error('请输入最多 32 KiB 的 JSON 字典或数组。');
  let root;
  try { root=JSON.parse(input); }
  catch { throw Error('输入的 JSON 语法无效。'); }
  if (root === null || typeof root !== 'object') throw Error('属性列表的根节点须为字典或数组。');
  function inspect(value, depth) {
    if (depth>48) throw Error('属性列表最多允许嵌套 48 层。');
    if (value===null) throw Error('属性列表不支持 null。');
    if (typeof value==='number' && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw Error('数字超出可精确转换的范围。');
    }
    if (typeof value==='string' && format==='xml1' && /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value)) {
      throw Error('字符串含有 XML 1.0 不支持的字符。');
    }
    if (typeof value==='object') for (const [key,child] of Object.entries(value)) {
      inspect(key,depth+1);
      inspect(child,depth+1);
    }
  }
  inspect(root,0);
  return JSON.stringify(root);
}

export async function runNativePlist(args, input, signal) {
  if (!Array.isArray(args) || args.length>1 || (args.length && !['xml1','binary1'].includes(args[0]))) {
    throw Error('属性列表格式须为 xml1 或 binary1。');
  }
  const format=args[0] || 'xml1', body=normalize(input,format);
  if (!await plistAvailable()) throw Error('此设备的 macOS plutil 不可用。');
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(executable,['-convert',format,'-o','-','--','-'],{
      cwd:'/',env:{},shell:false,stdio:['pipe','pipe','ignore'],
    });
    let count=0, failure;
    const chunks=[];
    function stop(reason) {
      failure ??= reason;
      child.kill('SIGKILL');
    }
    const abort=()=>stop('转换已取消。');
    signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(()=>stop('转换超时。'),6000);
    child.stdin.on('error',()=>{});
    child.stdout.on('data',chunk=>{
      count+=chunk.length;
      if (count>1024*1024) stop('产物超过 1 MiB。');
      else if (!failure) chunks.push(chunk);
    });
    child.once('error',()=>{failure='未能启动 macOS plutil。';});
    child.once('close',code=>{
      clearTimeout(timer);signal?.removeEventListener('abort',abort);
      if (failure || code!==0 || !count) {reject(Error(failure || '该 JSON 无法转换为属性列表。'));return;}
      const data=Buffer.concat(chunks);
      resolve({filename:'document.plist',mime_type:format==='xml1'?'text/plain':'application/octet-stream',
        data_base64:data.toString('base64'),sha256:createHash('sha256').update(data).digest('hex')});
    });
    child.stdin.end(body,'utf8');
  });
}
