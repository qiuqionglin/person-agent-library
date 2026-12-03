// Git project pages are mounted inside the authenticated Relay workspace.
export async function renderProjects({api, esc, modal, closeModal, toast, confirmAsk}) {
  const root=document.createElement('section');
  root.className='git-workspace';
  document.querySelector('#main').replaceChildren(root);
  const id=location.hash.split('/')[1] || '';
  const url='/projects/'+id+'/';
  const el=(q)=>root.querySelector(q);
  const showError=e=>toast(e.message || String(e),true);
  const run=fn=>(...args)=>Promise.resolve().then(()=>fn(...args)).catch(showError);
  const link=(p)=>'#projects/'+p.id;
  const post=(endpoint,body)=>api(endpoint,{method:'POST',body});
  const btn=(action,title,primary=false)=>'<button type="button" class="btn '+(primary?'primary':'small')+'" data-git="'+action+'">'+esc(title)+'</button>';
  const options=refs=>refs.map(r=>'<option value="'+esc(r)+'">'+esc(r.replace(/^refs\/(heads|remotes)\//,''))+'</option>').join('');
  let state, directory='', selected='', page=0, pending=false;
  function dialog(title,subtitle,fields,label,submit) {
    modal(title,subtitle,'<form id="git-form">'+fields+'<div role="alert" class="formerr" id="git-form-error"></div></form>',
      '<button class="btn" data-close="1">取消</button><button class="btn primary" form="git-form">'+esc(label)+'</button>',true);
    const form=document.querySelector('#git-form');
    form.onsubmit=async event=>{
      event.preventDefault();
      const button=document.querySelector('[form=git-form]');
      if(button.disabled) return;
      button.disabled=true;
      try { await submit(new FormData(form)); if(form.isConnected) closeModal(); }
      catch(e) {form.querySelector('[role=alert]').textContent=e.message; button.disabled=false;}
    };
  }
  async function index() {
    const {projects}=await api('/projects');
    if(!root.isConnected) return;
    root.innerHTML='<div class="page-head"><div><h1>代码项目</h1><p>收藏 GitHub 仓库，在自己的工作区维护分支和提交。</p></div>'+btn('bookmark','收藏项目',true)+'</div>'+
      '<div class="panel git-list">'+(projects.map(p=>'<a href="'+link(p)+'"><strong>'+esc(p.name)+'</strong><span>'+esc(p.ready?'打开工作区':p.job?.active?'正在导入':'已收藏')+' ›</span></a>').join('')||'<p>收藏一个 GitHub 仓库，即可在这里找到它。</p>')+'</div>';
  }
  async function refresh() {
    if(!root.isConnected) return;
    const snapshot=await api(url+'state');
    if(!root.isConnected) return;
    state=snapshot;
    const head='<div class="page-head"><div><a href="#projects">全部项目</a><h1>'+esc(state.name)+'</h1><a href="'+esc(state.url)+'" target="_blank" rel="noreferrer">GitHub 上游 ↗</a></div>';
    if(!state.ready || state.busy) {
      const waiting=state.job?.active || state.busy;
      root.innerHTML=head+'</div><div class="panel pad">'+(waiting?'正在处理 Git 仓库…':(state.job?.error?'<p role="alert">'+esc(state.job.error)+'</p>':'')+'<p>导入完整提交历史后，可以浏览代码、创建分支和合并更新。</p>'+btn('import','导入代码',true))+'</div>';
      if(waiting) setTimeout(run(refresh),1800);
      return;
    }
    if(!state.refs.includes(selected)) selected=state.refs.find(r=>r==='refs/remotes/upstream/'+state.branch)||state.refs.find(r=>r.startsWith('refs/remotes/'))||state.refs[0]||'';
    const local=state.refs.filter(r=>r.startsWith('refs/heads/'));
    const changes=state.changes.map(c=>'<div class="git-row"><button class="git-name" data-file="'+esc(c.path)+'"><code>'+esc(c.status)+'</code> '+esc(c.path)+'</button>'+
      (state.conflicts.includes(c.path)?'<span><button class="btn tiny" data-ours="'+esc(c.path)+'">用当前版本</button> <button class="btn tiny" data-theirs="'+esc(c.path)+'">用传入版本</button></span>':'')+'</div>').join('');
    root.innerHTML=head+'<div class="actions">'+btn('refresh','刷新')+btn('fetch','获取上游更新')+'</div></div>'+
      '<div class="panel pad git-toolbar"><label>当前分支 <select id="git-local" class="chipselect">'+options(local)+'</select></label>'+btn('branch','新建分支')+btn('manage','管理分支')+'</div>'+
      '<div class="git-columns"><div class="panel pad"><div class="git-row"><h2>文件</h2>'+btn('new','新建文件')+'</div><div id="git-tree"></div></div>'+
      '<div class="panel pad"><h2>待提交修改</h2>'+(state.operation?'<p>正在'+(state.operation==='merge'?'合并分支':'拣选提交')+'。处理冲突后提交即可完成。</p>':'')+
      (changes||'<p class="hint">工作区干净</p>')+'<div class="actions">'+(state.changes.length?btn('staged','审阅修改'):'')+(state.changes.length||state.operation?btn('commit','提交修改',true):'')+(state.operation?btn('abort','取消合并'):'')+'</div></div></div>'+
      '<div class="panel pad"><div class="git-row"><h2>比较与合并</h2></div><div class="git-toolbar"><label>来源分支 <select class="chipselect" id="git-source">'+options(state.refs)+'</select></label>'+btn('compare','查看差异')+btn('merge','合并到当前分支')+'</div><div id="git-history"></div></div>';
    el('#git-local').value='refs/heads/'+state.branch;
    el('#git-local').onchange=run(async e=>{const ref=e.target.value; e.target.value='refs/heads/'+state.branch; await mutate({action:'switch',ref}); directory='';});
    el('#git-source').value=selected;
    el('#git-source').onchange=run(async e=>{selected=e.target.value;page=0;await drawHistory();});
    await drawTree();
    if(root.isConnected) await drawHistory();
  }
  async function drawTree() {
    const target=el('#git-tree');
    if(!target) return;
    let data;
    try {data=await api(url+'tree?path='+encodeURIComponent(directory));}
    catch(e){if(!directory)throw e;directory='';data=await api(url+'tree');}
    target.innerHTML='<div class="git-path">'+(directory?btn('parent','上一级'):'')+' <code>/'+esc(data.path)+'</code></div>'+
      data.entries.map(it=>{const path=[data.path,it.name].filter(Boolean).join('/');
        return '<div class="git-row"><button class="git-name" data-'+(it.type==='dir'?'dir':'file')+'="'+esc(path)+'" '+(it.type==='link'?'disabled':'')+'>'+esc(it.name)+(it.type==='dir'?'/':'')+'</button></div>';}).join('');
  }
  async function drawHistory() {
    const target=el('#git-history');
    if(!target)return;
    const ref=selected;
    const {commits}=await api(url+'history?'+new URLSearchParams({ref,skip:String(page*40)}));
    if(selected!==ref)return;
    target.innerHTML='<h3>提交历史</h3>'+commits.map(c=>'<div class="git-row"><div><strong>'+esc(c.subject)+'</strong><small>'+esc(c.sha.slice(0,9)+' · '+c.author+' · '+c.date)+'</small></div><button class="btn tiny" data-pick="'+esc(c.sha)+'">拣选</button></div>').join('')+
      (page?btn('prev','上一页'):'')+(commits.length===40?btn('next','下一页'):'');
  }
  async function mutate(payload,revision=state.revision) {
    if(pending)throw new Error('请等待当前操作完成');
    pending=true;root.setAttribute('aria-busy','true');
    try { await post(url+'change',{...payload,revision}); await refresh(); }
    finally {pending=false;root.removeAttribute('aria-busy');}
  }
  async function editor(path,create=false) {
    const revision=state.revision;
    const f=create?{content:''}:await api(url+'file?path='+encodeURIComponent(path));
    const defaultPath=create?(directory?directory+'/':''):path;
    dialog(create?'新建文件':path,'保存会将文件加入待提交修改。','<div class="formfield">'+
      (create?'<label>文件路径<input name="path" required value="'+esc(defaultPath)+'"></label>':'')+
      '<label>文件内容<textarea class="git-editor" name="content" spellcheck="false"></textarea></label></div>'+
      (!create&&!f.missing?'<button type="button" id="git-remove" class="btn small danger">删除此文件</button>':''),'保存修改',async form=>{
        const name=create?String(form.get('path')):path;
        await mutate({action:'save',path:name,content:String(form.get('content')),create},revision);
      });
    document.querySelector('.git-editor').value=f.content;
    const remove=document.querySelector('#git-remove');
    if(remove)remove.onclick=run(async()=>{if(window.confirm('将 '+path+' 标记为删除？提交后生效。')){await mutate({action:'remove',path},revision);closeModal();}});
  }
  root.onclick=run(async e=>{
    const b=e.target.closest('button'); if(!b||pending)return;
    const d=b.dataset;
    if(d.dir!==undefined){directory=d.dir;return drawTree();}
    if(d.file!==undefined)return editor(d.file);
    if(d.ours!==undefined || d.theirs!==undefined)return mutate({action:'resolve',path:d.ours??d.theirs,side:d.ours!==undefined?'ours':'theirs'});
    if(d.pick){if(await confirmAsk('拣选提交','把 '+d.pick.slice(0,9)+' 的变更应用到 '+state.branch+'？','拣选'))await mutate({action:'pick',sha:d.pick});return;}
    switch(d.git){
      case 'bookmark': return dialog('收藏 GitHub 项目','','<div class="formfield"><label>GitHub 仓库地址<input type="url" name="url" placeholder="https://github.com/owner/repo" required></label></div>','收藏',async f=>{
        const p=await post('/projects',{url:f.get('url')});location.hash=link(p);
      });
      case 'import': await post(url+'import',{revision:state.revision});return refresh();
      case 'refresh': return refresh();
      case 'fetch': await mutate({action:'fetch'});return toast('上游分支已更新');
      case 'new': return editor('',true);
      case 'parent': directory=directory.split('/').slice(0,-1).join('/');return drawTree();
      case 'prev': page--;return drawHistory();
      case 'next': page++;return drawHistory();
      case 'manage': {
        const others=state.refs.filter(r=>r.startsWith('refs/heads/')&&r!=='refs/heads/'+state.branch);
        dialog('管理本地分支',state.branch,'<div class="formfield"><label>当前分支的新名称<input name="name" required></label></div>'+
          (others.length?'<div class="formfield"><label>已合并的分支<select id="git-delete-ref">'+options(others)+'</select></label><button type="button" class="btn small danger" id="git-delete-branch">删除选中分支</button></div>':''),'重命名',f=>mutate({action:'rename',name:f.get('name')}));
        const remove=document.querySelector('#git-delete-branch');
        if(remove)remove.onclick=run(async()=>{const ref=document.querySelector('#git-delete-ref').value;
          if(window.confirm('删除本地分支 '+ref.slice(11)+'？')){await mutate({action:'deleteBranch',ref});closeModal();}
        });
        return;
      }
      case 'branch': {
        dialog('新建分支','','<div class="formfield"><label>分支名称<input name="name" required></label><label>起点<select name="ref">'+options(state.refs)+'</select></label></div>','创建并切换',f=>mutate({action:'branch',name:f.get('name'),ref:f.get('ref')||undefined}));
        document.querySelector('[name=ref]').value='refs/heads/'+state.branch;
        return;
      }
      case 'commit': return dialog('提交到 '+state.branch,'','<div class="formfield"><label>提交说明<input name="message" required></label></div>','提交',f=>mutate({action:'commit',message:f.get('message')}));
      case 'staged':
      case 'compare': {
        const ref=d.git==='compare'?selected:'';
        const query=new URLSearchParams({ref});
        const res=await api(url+'diff?'+query);
        const title=ref?'分支差异':'待提交差异';
        const subtitle=ref?ref.replace(/^refs\/(heads|remotes)\//,'')+' → '+state.branch:state.branch;
        const choices=res.files.map(path=>'<option value="'+esc(path)+'">'+esc(path)+'</option>').join('');
        modal(title,subtitle,(choices?'<div class="formfield"><label>文件<select id="git-diff-path">'+choices+'</select></label></div>':'')+
          '<pre class="git-diff" id="git-patch"></pre>','',true);
        const select=document.querySelector('#git-diff-path'), patch=document.querySelector('#git-patch');
        if(!select){patch.textContent='没有差异';return;}
        const load=async()=>{
          const file=select.value;
          const result=await api(url+'diff?'+new URLSearchParams({ref,path:file}));
          if(select.value===file)patch.textContent=result.text||'没有文本差异';
        };
        select.onchange=run(load);await load();return;
      }
      case 'merge': if(await confirmAsk('合并分支','将 '+selected.replace(/^refs\/(heads|remotes)\//,'')+' 合并到 '+state.branch+'，可以在提交前检查结果。','开始合并'))await mutate({action:'merge',ref:selected});return;
      case 'abort': if(await confirmAsk('取消本次合并','放弃本次合并时所做的冲突处理，返回合并前的状态。','取消合并',true))await mutate({action:'abort'});return;
    }
  });
  try { if(id) await refresh(); else await index(); }
  catch(e){if(root.isConnected)root.innerHTML='<div class="panel pad"><a href="#projects">全部项目</a><p role="alert">'+esc(e.message)+'</p><button class="btn" id="git-retry">重试</button></div>';
    if(el('#git-retry'))el('#git-retry').onclick=run(()=>id?refresh():index());}
}
