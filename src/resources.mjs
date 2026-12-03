import { listAbilities, listAgents, listSites, authorized, execAllowed } from './library.mjs';
import { projects } from './projects.mjs';
import { listWorkers, listDeviceTools, listExecutionRecords } from './worker-jobs.mjs';
import { db, tables } from './store.mjs';
import { assert } from './util.mjs';

export const RESOURCE_TYPES = ['Device','Agent','Application','Service','Project','Skill','Knowledge','Prompt','Workflow'];
const abilityTypes = { Skill:'Skill', Prompt:'Prompt', Resource:'Knowledge', MCP:'Service', Workflow:'Workflow' };
export const catalogPrefix = 'relay://catalog/';
const key = (source,...parts) => catalogPrefix + [source,...parts].map(encodeURIComponent).join('/');
const compare = (a,b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name,'zh') || a.id.localeCompare(b.id);
const statusOf = account => account.state === 'active' ? 'ready' : ['pending','revoked','expired'].includes(account.state) ? account.state : 'pending';

function page(rows,query,filters) {
  const {limit=50,offset=0} = filters;
  assert(Number.isSafeInteger(limit) && limit>=1 && limit<=200 && Number.isSafeInteger(offset) && offset>=0,400,'分页参数无效');
  const words = String(query||'').trim().slice(0,256).toLowerCase().split(/\s+/).filter(Boolean);
  const matches = rows.filter(r=>{
    if (filters.status && r.status!==filters.status) return false;
    const hay = [r.id,r.name,r.description,r.type,r.provider,r.status,r.agent_name,r.device_name,r.state].filter(Boolean).join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
  return {items:matches.slice(offset,offset+limit),total:matches.length,limit,offset};
}

async function resourceRows({agent,owner=false},types) {
  assert(owner || agent?.id,403,'资源目录需要有效身份');
  const wanted = new Set(types);
  const rows=[];
  for (const a of listAbilities()) {
    const type=abilityTypes[a.kind];
    if (!wanted.has(type) || (!owner && !authorized(agent,a))) continue;
    const provider=a.kind==='MCP' ? (a.http ? 'http':'mcp') : 'library';
    const canInvoke = owner ? !!a.enabled && (a.kind==='Prompt' || a.ready==='ready' && ['MCP','Workflow'].includes(a.kind)) : (a.kind==='Prompt' || execAllowed(agent,a));
    rows.push({id:key('ability',a.id),native_id:a.id,type,name:a.name,description:a.desc||'',provider,
      status:a.enabled ? (a.ready==='config'?'unconfigured':'ready'):'disabled',
      operations:canInvoke?['load','invoke']:['load'],
      collection_ids:(a.collectionIds||[]).filter(id=>owner||agent.allRead||agent.collections?.includes(id))});
  }
  if (wanted.has('Agent')) {
    for (const a of owner ? listAgents() : [agent]) rows.push({id:key('agent',a.id),native_id:a.id,
      type:'Agent',name:a.name,description:'Relay 调用身份',provider:'relay',status:'ready',operations:['load']});
  }
  if (wanted.has('Service')) {
    for (const site of listSites()) {
      for (const account of site.accounts||[]) {
        if (!owner && !account.grants?.includes(agent.id)) continue;
        const local=account.mode==='device';
        const ready=account.state==='active' && (!local||!!account.devicePolicyHash);
        rows.push({id:key('site-account',site.id,account.id),native_id:site.id,account_id:account.id,
          type:'Service', name:site.name+' · '+account.alias,description:local?'本机浏览器账号':'网站访问账号',
          provider:'website', status:ready?(local?'bound':'ready'):account.state==='active'?'pending':statusOf(account),
          operations:ready&&!local?['load','site_read','site_fetch']:['load']});
      }
    }
  }
  if (owner && wanted.has('Project')) {
    for (const p of await projects()) rows.push({id:key('project',p.id),native_id:p.id,
      type:'Project',name:p.name,description:p.ready?'代码工作区':'代码项目书签',provider:'git',
      status:p.ready?'ready':'bookmarked',operations:['load']});
  }
  if (['Application','Device','Agent','Service'].some(t=>wanted.has(t))) {
    let devices=[];
    try { devices=(await (owner ? listWorkers() : listDeviceTools(agent.id))).devices; }
    catch(e) { if (e.status!==503) throw e; } // Older supported Node installations lack device jobs.
    for (const d of devices) {
      if (wanted.has('Device')) rows.push({id:key('device',d.id),native_id:d.id,device_id:d.id,agent_id:d.agent_id||agent?.id,
        type:'Device',name:d.name,description:'Relay Worker',provider:'relay',status:d.revoked?'revoked':d.online?'online':'offline',
        channel:d.channel||null,operations:['load']});
      if (d.codex_text && !d.revoked && wanted.has('Agent')) rows.push({
        id:key('codex-text',d.id),native_id:'codex.text',type:'Agent',name:'Codex · '+d.name,
        description:'在设备上的 Codex 中摘要文本或提取行动项',provider:'codex',
        device_id:d.id,device_name:d.name,status:d.online?'ready':'offline',operations:d.online?['load','delegate']:['load']});
      if (!d.revoked && d.inventory) {
        const sources=[['Application','applications','installed-app','macos','本机安装的应用'],['Service','services','configured-mcp','codex-config','本机 Codex 配置的 MCP 服务']];
        for(const [type,field,source,provider,description] of sources) {
          if(!wanted.has(type)) continue;
          for(const name of d.inventory[field]||[]) rows.push({
            id:key(source,d.id,name),native_id:name,type,name,description,provider,
            device_id:d.id,device_name:d.name,status:d.online?'discovered':'offline',operations:['load']});
        }
      }
      if (d.revoked) continue;
      for (const t of d.tools||[]) {
        const localMcp=t.provider==='local-mcp';
        const type=localMcp?'Service':'Application';
        if (!wanted.has(type)) continue;
        rows.push({id:key(localMcp?'local-mcp':'application',d.id,t.id),native_id:t.id,
          device_id:d.id,device_name:d.name,type,name:t.id,description:t.description,provider:t.provider||'wasi',
          status:d.online?'ready':'offline',operations:d.online?['load','execute','invoke']:['load']});
      }
    }
  }
  return rows.sort(compare);
}

export async function catalog(principal,options={}) {
  const types=options.types??RESOURCE_TYPES;
  assert(Array.isArray(types) && types.length>0 && types.length<=RESOURCE_TYPES.length && types.every(t=>RESOURCE_TYPES.includes(t)),400,'资源类型无效');
  let rows=await resourceRows(principal,types);
  if (options.collectionId!==undefined) rows=rows.filter(r=>r.collection_ids?.includes(options.collectionId));
  if (options.abilityKind!==undefined) rows=rows.filter(r=>r.id.startsWith(catalogPrefix+'ability/') && r.type===abilityTypes[options.abilityKind]);
  const statuses=[...new Set(rows.map(r=>r.status))].sort();
  const {items,...counts}=page(rows,options.query,options);
  return {resources:items,...counts,types:RESOURCE_TYPES,statuses};
}

export async function findCatalogResource(agent,id) {
  const origin = id.slice(catalogPrefix.length).split('/')[0];
  const types={ability:Object.values(abilityTypes),agent:['Agent'],device:['Device'],application:['Application'],'installed-app':['Application'],'configured-mcp':['Service'],'local-mcp':['Service'],'codex-text':['Agent'],'site-account':['Service'],project:['Project']}[origin];
  if (!Array.isArray(types)) return null;
  const rows=await resourceRows({agent},types);
  return rows.find(row=>row.id===id)||null;
}

const actionLabels={discover:'资源搜索',read_resource:'读取文件',website:'网站访问',invoke:'调用能力',load:'读取能力',
  approval:'审批',probe:'测试连接',backup:'备份与恢复',site_read:'读取网站',site_fetch:'网站请求'};
export async function executionRecords({query='',kind,limit=50,offset=0}={}) {
  assert(!kind || ['task','activity'].includes(kind),400,'记录类型无效');
  const rows=[];
  if(kind!=='task') for(const l of db.db[tables.LOGS]||[]) {
    // A search name or an upstream error may contain user input, URLs or credentials.
    const name=actionLabels[l.action]||'Relay 操作';
    const state=/拒绝|阻止/.test(l.result)?'blocked':/失败/.test(l.result)?'failed':/等待/.test(l.result)?'pending':'recorded';
    rows.push({id:l.id,kind:'activity',name,action:l.action,state,agent_name:l.agentName||'',at:l.time});
  }
  // Only tasks newer than this window can affect the requested page after the two feeds merge.
  const activity=page(rows,query,{limit,offset:0});
  assert(Number.isSafeInteger(offset) && offset>=0,400,'分页参数无效');
  const skip=Math.max(0,offset-activity.total);
  let taskTotal=0;
  if(kind!=='activity') {
    let tasks=[];
    try {
      const result=await listExecutionRecords({offset:skip,limit:offset-skip+limit,query});
      tasks=result.tasks;
      taskTotal=result.total;
    } catch(e){if(e.status!==503) throw e;}
    const agents=new Map(listAgents().map(a=>[a.id,a.name]));
    for(const t of tasks) {
      const route='/api/workers/'+encodeURIComponent(t.device_id)+'/tasks/'+encodeURIComponent(t.task_id);
      rows.push({id:t.task_id,task_id:t.task_id,kind:'task',name:t.tool_id,state:t.state,
        agent_name:agents.get(t.agent_id)||'',device_id:t.device_id,device_name:t.device_name,at:t.updated_at,
        events_url:route+'/events',...(t.filename&&t.state==='succeeded'?{artifact_name:t.filename,download_url:route+'/output'}:{})});
    }
  }
  rows.sort((a,b)=>b.at.localeCompare(a.at)||(a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const start=offset-Math.min(skip,taskTotal);
  const {items}=page(rows,query,{limit,offset:start});
  return {records:items,total:activity.total+taskTotal,limit,offset};
}
