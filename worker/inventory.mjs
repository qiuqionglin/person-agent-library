// Read only opt-in installation metadata. A discovered name never grants invocation rights.
import { constants, promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const MAX_APPS = 128;
const MAX_SERVICES = 64;
const nameOK = name => typeof name==='string' && name.trim()===name && name.length>0 &&
  Buffer.byteLength(name)<=96 && /^[\p{L}\p{M}\p{N} _().+&'-]+$/u.test(name);

async function readSmallFile(file,limit) {
  // Also reject symlinked parent directories; never follow aliases into a different tree.
  if (await fs.realpath(file)!==file) return null;
  const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const st=await handle.stat();
    if(!st.isFile() || st.size>limit) return null;
    const data=Buffer.alloc(st.size+1);
    const {bytesRead}=await handle.read(data,0,data.length,0);
    return bytesRead===st.size ? data.subarray(0,bytesRead) : null;
  } finally { await handle.close(); }
}

// A line that looks like a section inside a TOML multiline string is content, not a server name.
function stringState(line, multi) {
  let single='';
  for(let i=0;i<line.length;i++) {
    const c=line[i];
    if(multi) {
      if(multi==='"' && c==='\\') {i++;continue;}
      if(line.startsWith(multi.repeat(3),i)) {
        const quote=multi;
        multi=''; i+=2;
        while(line[i+1]===quote) i++;
      }
      continue;
    }
    if(single) {
      if(single==='"' && c==='\\') {i++;continue;}
      if(c===single) single='';
      continue;
    }
    if(c==='#') break;
    if(c!=='"' && c!=="'") continue;
    if(line.startsWith(c.repeat(3),i)) {multi=c;i+=2;} else single=c;
  }
  return multi;
}

export function configuredMcpNames(text) {
  const names=new Set();
  let multiline='';
  const header=/^\s*\[\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\.\s*(?:([a-zA-Z0-9_-]+)|"([^"\\]+)"|'([^']+)')\s*\]\s*(?:#.*)?$/;
  for(const line of text.split(/\r?\n/)) {
    if(!multiline) {
      const match=header.exec(line);
      const name=match && (match[1]||match[2]||match[3]);
      if(nameOK(name)) names.add(name);
      if(names.size>=MAX_SERVICES) break;
    }
    multiline=stringState(line,multiline);
  }
  return [...names].sort();
}

async function displayName(bundle) {
  const fallback=path.basename(bundle,'.app');
  if(process.platform!=='darwin') return fallback;
  const info=await readSmallFile(path.join(bundle,'Contents','Info.plist'),256*1024).catch(()=>null);
  if(!info) return fallback;
  const name=await new Promise(resolve=>{
    const child=execFile('/usr/bin/plutil',['-extract','CFBundleDisplayName','raw','-o','-','-'],
      {timeout:1000,maxBuffer:1024,env:{},encoding:'utf8'},(err,out)=>resolve(err?'':out.trim()));
    child.stdin.on('error',()=>{});
    child.stdin.end(info);
  });
  return nameOK(name)?name:fallback;
}

export async function collectInventory({applicationRoots,configFile}) {
  const apps=new Set();
  for(const root of applicationRoots) {
    if((await fs.realpath(root).catch(()=>null))!==root) continue;
    const dir=await fs.opendir(root).catch(()=>null);
    if(!dir) continue;
    const bundles=[];
    let scanned=0;
    for await(const entry of dir) {
      if(++scanned>768 || bundles.length>=MAX_APPS) break;
      if(entry.isDirectory()&&entry.name.endsWith('.app')) bundles.push(path.join(root,entry.name));
    }
    for(let i=0;i<bundles.length&&apps.size<MAX_APPS;i+=8) {
      const names=await Promise.all(bundles.slice(i,i+8).map(displayName));
      for(const name of names) if(apps.size<MAX_APPS && nameOK(name)) apps.add(name);
    }
    if(apps.size>=MAX_APPS) break;
  }
  const config=await readSmallFile(configFile,512*1024).catch(()=>null);
  return {applications:[...apps].sort(),services:config?configuredMcpNames(config.toString('utf8')):[]};
}

const cache=new WeakMap();
export async function workerInventory(conf) {
  if(!conf.shareInventory) return undefined;
  const hit=cache.get(conf);
  if(hit && Date.now()-hit.at<60000) return hit.value;
  const home=await fs.realpath(os.homedir());
  const codexHome=process.env.CODEX_HOME || path.join(home,'.codex');
  const roots=process.platform==='darwin'
    ? ['/Applications','/Applications/Utilities','/System/Applications','/System/Applications/Utilities',path.join(home,'Applications')]
    : [];
  const value=await collectInventory({applicationRoots:roots,configFile:path.join(path.resolve(codexHome),'config.toml')});
  cache.set(conf,{at:Date.now(),value});
  return value;
}
