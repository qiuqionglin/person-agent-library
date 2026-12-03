const typeLabels = {
  Device: '设备', Agent: 'Agent', Application: '应用', Service: '服务', Project: '代码项目',
  Skill: 'Skill', Knowledge: '知识与资料', Prompt: 'Prompt', Workflow: 'Workflow',
};
const states = {
  bound: '已绑定', discovered: '仅发现', ready: '可用', online: '在线', offline: '离线', disabled: '已停用', unconfigured: '待配置',
  pending: '待连接', expired: '已过期', revoked: '已撤销', bookmarked: '已收藏',
  recorded: '已记录', blocked: '已阻止', queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败', cancelling: '等待停止', unconfirmed: '等待核实收件回执', interrupted: '已中断', cancelled: '已取消',
};
const providers = { library:'能力库', http:'HTTP', mcp:'MCP', 'local-mcp':'本机 MCP', website:'网站', wasi:'WASI', codex:'Codex', macos:'本机应用', 'codex-config':'Codex MCP 配置', 'macos-plutil':'macOS plutil', relay:'Relay', git:'Git' };
const operations = {
  load:'加载', invoke:'调用', execute:'执行', site_read:'读取网页', site_fetch:'站内请求', observe:'查看记录',
  transfer:'传输产物', delegate:'委派', read_resource:'读取资源',
};
const timeText = value => {
  const t = new Date(value);
  return value && !Number.isNaN(t.getTime()) ? t.toLocaleString('zh-CN', {hour12:false}) : '—';
};
export const activityNavigation = '<a class="btn small" href="#logs">执行与调用</a>';

export function renderCatalog({api, esc, ic, copyText, openAbility, owner, records = false}) {
  const root = document.createElement('section');
  root.className = 'resource-catalog';
  document.querySelector('#main').replaceChildren(root);
  const title = records ? '执行与调用记录' : '统一资源';
  if (!owner) {
    root.innerHTML = `<header class="page-head"><h1>${title}</h1></header><div class="panel pad">此页面仅向所有者开放。</div>`;
    return;
  }
  const options = (list, names) => list.map(value => `<option value="${esc(value)}">${esc(names[value] || value)}</option>`).join('');
  root.innerHTML = `<header class="page-head"><div><h1>${title}</h1><p>${records ?
    '按时间查看 Agent 活动、设备任务和文件交付。' : '查找资料、设备和服务，查看它们的来源和支持的操作。'}</p></div>
    <div class="actions">${records ? '<a href="#logs/activity" class="btn small">使用记录</a>' : ''}
    <button class="btn" data-refresh>${ic('refresh')} 刷新</button></div></header>
    <form class="catalog-filter" role="search">
    <label class="catalog-search"><input aria-label="搜索${title}" type="search" name="q" placeholder="${records ? '搜索任务、Agent 或设备…' : '搜索名称、说明或资源 ID…'}" maxlength="160" autocomplete="off"></label>
    <select class="chipselect" name="kind" aria-label="${records ? '记录类别' : '资源类型'}"><option value="">${records ? '全部记录' : '全部类型'}</option>${records ?
      '<option value="task">设备任务</option><option value="activity">Agent 活动</option>' : options(Object.keys(typeLabels),typeLabels)}</select>
    ${records ? '' : '<select class="chipselect" name="state" aria-label="资源状态"><option value="">全部状态</option></select>'}
    </form><p class="hint" role="status" data-note></p><div data-results></div>
    <nav class="catalog-pager" aria-label="分页"><button class="btn small" data-prev>上一页</button><span data-page></span>
    <button class="btn small" data-next>下一页</button></nav>`;
  const form = root.querySelector('form');
  const query = form.elements.q, kind = form.elements.kind, state = form.elements.state;
  const note = root.querySelector('[data-note]'), results = root.querySelector('[data-results]');
  const pager = root.querySelector('nav'), prev = pager.querySelector('[data-prev]'), next = pager.querySelector('[data-next]');
  let offset = 0, serial = 0, debounce;
  const limit = 30;

  function resourceTarget(item) {
    if (item.type === 'Device' || item.device_id) return ['设备详情', '#workers/'+encodeURIComponent(item.device_id || item.native_id)];
    if (item.type === 'Project') return ['打开项目','#projects/'+encodeURIComponent(item.native_id)];
    if (item.type === 'Agent') return ['管理 Agent','#agents'];
    if (item.provider === 'website') return ['网站与账号','#sites'];
    return null;
  }

  function drawResources(items) {
    results.innerHTML = '<ul class="catalog-list">' + items.map((item, index) => {
      const target = resourceTarget(item), labels = (item.operations || []).map(op => operations[op] || op);
      return `<li class="catalog-item"><div class="catalog-entry">
        <div class="catalog-heading"><span class="catalog-type">${esc(typeLabels[item.type] || item.type)}</span>
        <strong>${esc(item.name)}</strong><span class="state">${esc(states[item.status] || item.status)}</span></div>
        ${item.description ? '<p>'+esc(item.description)+'</p>' : ''}
        <small>${esc([providers[item.provider] || item.provider,item.device_name, ...labels].filter(Boolean).join(' · '))}</small></div>
        <div class="actions">${target ? '<a class="btn small" href="'+esc(target[1])+'">'+esc(target[0])+'</a>' :
          item.native_id && ['library','http','mcp'].includes(item.provider) ? '<button class="btn small" data-open="'+index+'">查看能力</button>' : ''}
        <button class="btn small ghost" data-copy="${index}" title="${esc(item.id)}">复制 ID</button></div></li>`;
    }).join('') + '</ul>';
    for (const btn of results.querySelectorAll('[data-open]')) btn.onclick = () => openAbility(items[Number(btn.dataset.open)].native_id);
    for (const btn of results.querySelectorAll('[data-copy]')) btn.onclick = () => copyText(items[Number(btn.dataset.copy)].id);
  }

  function drawRecords(items) {
    results.innerHTML = `<div class="tablewrap"><table class="log"><thead><tr><th>时间</th><th>执行项</th><th>Agent / 设备</th><th>结果</th></tr></thead>
      <tbody>${items.map((r, index) => {
        const task = r.kind === 'task';
        const route = task && r.task_id && r.device_id ? '/workers/'+encodeURIComponent(r.device_id)+'/tasks/'+encodeURIComponent(r.task_id) : '';
        return `<tr><td class="mono">${esc(timeText(r.at))}</td><td><strong>${esc(r.name)}</strong>
          <div class="hint">${task ? '设备任务' : esc(r.action || 'Agent 活动')}</div></td>
          <td>${esc([r.agent_name,r.device_name].filter(Boolean).join(' · ') || '—')}</td>
          <td><span data-state>${esc(states[r.state] || r.state || '—')}</span>
          ${route && r.events_url ? '<details data-events="'+index+'"><summary>任务记录</summary><div role="status"></div></details>' : ''}
          ${route && r.download_url ? '<a class="btn small" download href="/api'+esc(route)+'/output">'+ic('download')+' '+esc(r.artifact_name || '下载文件')+'</a>' : ''}
          ${route && r.events_url ? '<a class="catalog-device-link" href="#workers/'+esc(encodeURIComponent(r.device_id))+'">查看设备</a>' : ''}</td></tr>`;
      }).join('')}</tbody></table></div>`;
    for (const details of results.querySelectorAll('[data-events]')) {
      const r = items[Number(details.dataset.events)];
      const cell=details.parentElement, box=details.querySelector('[role=status]');
      const route='/workers/'+encodeURIComponent(r.device_id)+'/tasks/'+encodeURIComponent(r.task_id);
      let load=0, timer;
      async function read(current, after) {
        if (!details.isConnected || !details.open || current!==load) return;
        try {
          const data=await api(route+'/events?after='+after);
          if (!details.isConnected || !details.open || current!==load) return;
          const timeline=box.querySelector('ol');
          for (const event of data.events) {
            const li=document.createElement('li');
            li.textContent=timeText(event.at)+' · '+(states[event.state] || event.state)+(event.kind==='snapshot'?'（历史快照）':'');
            timeline.append(li);
          }
          cell.querySelector('[data-state]').textContent=states[data.state] || data.state;
          const progress=box.querySelector('p');
          progress.textContent=data.error || (data.delivery ? '设备收件箱 · '+data.delivery.inbox_path : timeline.children.length ? '' : '暂无事件。');
          if(data.state==='succeeded' && data.output && !cell.querySelector('a[download]')) {
            const a=document.createElement('a');a.className='btn small';a.download='';
            a.href='/api'+route+'/output';a.textContent=data.output.filename || '下载文件';details.after(a);
          }
          if(['queued','running','cancelling','unconfirmed'].includes(data.state)) timer=setTimeout(()=>read(current,data.next_cursor),data.state==='unconfirmed'?8000:1700);
        } catch(e) {
          if (details.isConnected && current===load) box.querySelector('p').textContent=e.message;
        }
      }
      details.ontoggle=()=>{
        clearTimeout(timer);
        const current=++load;
        if (!details.open) return;
        box.innerHTML='<ol class="catalog-events"></ol><p class="hint">正在读取…</p>';
        void read(current,0);
      };
    }
  }

  async function refresh() {
    clearTimeout(debounce);
    const current = ++serial;
    const params = new URLSearchParams({query:query.value.trim(),limit:String(limit),offset:String(offset)});
    if (kind.value) params.set(records ? 'kind' : 'type', kind.value);
    if (state?.value) params.set('status',state.value);
    note.textContent='正在读取…'; pager.hidden=true;
    try {
      const data=await api((records ? '/execution-records?' : '/resources?')+params);
      if (!root.isConnected || current!==serial) return;
      if (state) {
        const selected=state.value;
        const choices=[...new Set([...(data.statuses || []),selected].filter(Boolean))];
        state.innerHTML='<option value="">全部状态</option>'+options(choices,states);
        state.value=selected;
      }
      if (data.total && offset>=data.total) { offset=Math.floor((data.total-1)/limit)*limit;return refresh(); }
      const items=records ? data.records : data.resources;
      note.textContent='共 '+data.total+(records?' 条记录':' 项资源');
      if (items.length) { if (records) drawRecords(items); else drawResources(items); }
      else results.innerHTML='<div class="panel pad">没有匹配的'+(records?'记录':'资源')+'。</div>';
      pager.hidden=data.total<=limit;prev.disabled=offset===0;next.disabled=offset+limit>=data.total;
      pager.querySelector('[data-page]').textContent='第 '+(Math.floor(offset/limit)+1)+' / '+Math.max(1,Math.ceil(data.total/limit))+' 页';
    } catch(e) { if (root.isConnected && current===serial) {results.replaceChildren();note.textContent=e.message;} }
  }
  function filtersChanged() { offset=0;void refresh(); }
  form.onsubmit=e=>{e.preventDefault();filtersChanged();};
  kind.onchange=filtersChanged;if(state)state.onchange=filtersChanged;
  query.oninput=()=>{++serial;clearTimeout(debounce);debounce=setTimeout(filtersChanged,180);};
  root.querySelector('[data-refresh]').onclick=refresh;
  prev.onclick=()=>{offset=Math.max(0,offset-limit);void refresh();};
  next.onclick=()=>{offset+=limit;void refresh();};
  void refresh();
}
