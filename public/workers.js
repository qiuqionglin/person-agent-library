const taskLabels = {
  queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败',
  unconfirmed: '等待核实收件回执', cancelling: '等待设备确认停止', expired: '已过期', interrupted: '已中断', cancelled: '已取消',
};

export function renderWorkers({ api, esc, ic, modal, closeModal, toast, copyText, confirmAsk, owner }) {
  const root = document.createElement('section');
  document.querySelector('#main').replaceChildren(root);
  if (!owner) {
    root.innerHTML = '<header class="page-head"><h1>设备与工具</h1></header><div class="panel pad">请使用 Relay 所有者账号管理设备。</div>';
    return;
  }

  root.innerHTML = `<header class="page-head"><div><h1>设备与工具</h1>
    <p>查看设备提供的工具、连接状态和已交付的文件。</p></div>
    <div class="actions"><button class="btn" data-refresh>${ic('refresh')} 刷新</button>
    <button class="btn primary" data-register>${ic('plus')} 绑定设备</button></div></header>
    <p role="status" class="muted" data-feedback>正在读取设备…</p><div data-list></div>`;
  const feedback = root.querySelector('[data-feedback]');
  const list = root.querySelector('[data-list]');
  const register = root.querySelector('[data-register]');
  const refresh = root.querySelector('[data-refresh]');
  let agents = [], devices = [];
  let request = 0;
  const expanded = new Set();
  let revealId;
  try { revealId = decodeURIComponent(location.hash.split('/')[1] || ''); } catch { revealId = ''; }
  if (revealId) expanded.add(revealId);

  function taskUrl(id) { return '/workers/' + encodeURIComponent(id) + '/tasks'; }

  function taskRow(deviceId, task) {
    const endpoint = taskUrl(deviceId) + '/' + encodeURIComponent(task.task_id);
    const row = document.createElement('div');
    row.className = 'worker-task';
    row.dataset.taskId = task.task_id;
    row.innerHTML = `<div class="worker-task-head"><div><strong>${esc(task.tool_id)}</strong>
      <div class="muted"><span data-state></span> · ${esc(new Date(task.created_at).toLocaleString())}</div></div>
      <div class="actions"><button class="btn small" data-interrupt>取消任务</button>
      <a class="btn small" data-download hidden>${ic('download')} 下载</a>
      <button class="btn small" data-archive hidden>存入能力库</button></div></div>
      <div data-error></div><details data-history><summary>任务记录</summary><ol></ol><div class="muted" role="status"></div></details>`;
    const details = row.querySelector('[data-history]');
    const list = details.querySelector('ol');
    const status = details.querySelector('[role=status]');
    const cancel = row.querySelector('[data-interrupt]');
    const download = row.querySelector('[data-download]');
    const archive = row.querySelector('[data-archive]');
    let state, after = 0, serial = 0, timer;

    function update(info) {
      state = info.state;
      row.querySelector('[data-state]').textContent = taskLabels[state] || state;
      row.querySelector('[data-error]').textContent = info.error || '';
      cancel.hidden = !['queued','running'].includes(state);
      const filename = info.output?.filename || info.filename;
      const available = state === 'succeeded' && !!filename;
      archive.hidden = download.hidden = !available;
      if (available) {
        download.href = '/api' + endpoint + '/output';
        download.download = filename;
        download.textContent = filename;
      }
    }

    async function observe(generation) {
      if (!row.isConnected || !row.closest('[data-tasks]')?.open || !details.open || generation !== serial) return;
      try {
        const view = await api(endpoint + '/events?after=' + after);
        if (!row.isConnected || !details.open || generation !== serial) return;
        update(view);
        for (const event of view.events) {
          const item = document.createElement('li');
          const label = taskLabels[event.state] || event.state;
          item.textContent = new Date(event.at).toLocaleTimeString() + ' · ' + label + (event.kind === 'snapshot' ? '（历史快照）' : '');
          list.append(item);
        }
        after = view.next_cursor;
        status.textContent = view.delivery ? '设备收件箱 · '+view.delivery.inbox_path : '';
        if (['queued','running','cancelling','unconfirmed'].includes(state)) {
          timer = setTimeout(() => void observe(generation), state==='unconfirmed'?8000:2000);
        }
      } catch (error) { if (row.isConnected && generation === serial) status.textContent = error.message; }
    }

    details.ontoggle = () => {
      clearTimeout(timer);
      serial++;
      if (details.open) void observe(serial);
    };
    cancel.onclick = async () => {
      if (cancel.disabled) return;
      cancel.disabled = true;
      try {
        const view = await api(endpoint + '/interrupt', { method: 'POST', body: {} });
        if (row.isConnected) {
          update(view);
          if (!details.open) details.open = true;
          else { clearTimeout(timer); void observe(++serial); }
        }
      } catch (error) { if (row.isConnected) toast(error.message, true); }
      finally { cancel.disabled = false; }
    };
    archive.onclick = async () => {
      if (archive.disabled) return;
      archive.disabled = true;
      try {
        const result = await api(endpoint + '/archive', { method: 'POST', body: {} });
        if (row.isConnected) {
          const pending = result.storage?.state === 'pending';
          const message = pending ? '已存入能力库，等待同步到 GitHub'
            : result.storage?.state === 'saved' ? '已存入能力库并同步到 GitHub' : '已存入能力库';
          toast(message, pending);
          archive.textContent = pending ? '重试同步' : '已存入能力库';
          if (pending) archive.disabled = false;
        }
      } catch (error) { archive.disabled = false; if (row.isConnected) toast(error.message, true); }
    };
    update(task);
    return row;
  }

  async function loadTasks(deviceId, area) {
    area.textContent = '正在读取任务…';
    try {
      const { tasks } = await api(taskUrl(deviceId));
      if (!area.isConnected) return;
      if (tasks.length) area.replaceChildren(...tasks.map(task => taskRow(deviceId, task)));
      else area.textContent = '尚无任务。在已授权的 Agent 中调用 relay_execute 即可提交。';
    } catch (error) { if (area.isConnected) area.textContent = error.message; }
  }

  function paint() {
    if (!devices.length) {
      list.innerHTML = '<div class="empty"><b>尚未绑定设备</b>绑定后，在设备上启动 Worker 即可发现本机的工具。</div>';
      return;
    }
    list.innerHTML = devices.map(device => {
      const agent = agents.find(a => a.id === device.agent_id);
      const disabled = !!device.revoked;
      const status = disabled ? '已撤销' : device.online ? '在线' : '离线';
      const transport = device.online && (device.channel === 'wss' ? 'WSS 连接' : device.channel === 'https' ? 'HTTPS 轮询' : '');
      const tools = device.tools || [];
      return `<article class="panel pad worker-item" data-device="${esc(device.id)}">
        <div class="worker-line"><div><div class="worker-title"><h2>${esc(device.name)}</h2><span class="state">${status}</span></div>
        <div class="muted">授权 Agent · ${esc(agent?.name || device.agent_id)}${transport ? ' · '+esc(transport) : ''}</div></div>
        ${disabled ? '' : '<button class="btn danger small" data-revoke>撤销绑定</button>'}</div>
        ${disabled ? '' : `<div class="worker-tools"><h3>设备工具</h3>
        ${tools.length ? '<ul>' + tools.map(t => `<li><code>${esc(t.id)}</code> ${esc(t.description || '')}</li>`).join('') + '</ul>' :
          '<p class="muted">此设备尚未上报可执行的文档工具。</p>'}</div>
        <details data-tasks><summary>最近任务与文件</summary><div data-task-list></div></details>`}</article>`;
    }).join('');
    for (const card of list.querySelectorAll('[data-device]')) {
      const device = devices.find(d => d.id === card.dataset.device);
      if (device.id === revealId) {
        card.scrollIntoView({block:'nearest'});
        revealId = '';
      }
      const details = card.querySelector('[data-tasks]');
      if (details) {
        details.ontoggle = () => {
          if (details.open) {
            expanded.add(device.id);
            void loadTasks(device.id, card.querySelector('[data-task-list]'));
          } else expanded.delete(device.id);
        };
        details.open = expanded.has(device.id);
      }
      const revoke = card.querySelector('[data-revoke]');
      if (revoke) revoke.onclick = async () => {
        if (!await confirmAsk('撤销设备绑定？', '撤销后，' + device.name + ' 的设备密钥立即失效，关联的 Agent 将无法继续领取此设备的结果。', '撤销绑定', true)) return;
        revoke.disabled = true;
        try {
          await api('/workers/' + encodeURIComponent(device.id) + '/revoke', { method: 'POST', body: {} });
          expanded.delete(device.id);
          if (root.isConnected) { toast('已撤销绑定'); await reload(); }
        } catch (error) { if (root.isConnected) toast(error.message, true); }
        finally { revoke.disabled = false; }
      };
    }
  }

  async function reload() {
    const serial = ++request;
    refresh.disabled = register.disabled = true;
    try {
      const [workersPage, agentsPage] = await Promise.all([api('/workers'), api('/agents')]);
      if (!root.isConnected || serial !== request) return;
      devices = workersPage.devices;
      agents = agentsPage.agents;
      feedback.textContent = '';
      paint();
    } catch (error) {
      if (root.isConnected && serial === request) { list.replaceChildren(); feedback.textContent = error.message; }
    } finally {
      if (root.isConnected && serial === request) refresh.disabled = register.disabled = false;
    }
  }

  function showToken(device, agent) {
    modal('连接设备', '将设备密钥保存在这台设备上。关闭后只能重新绑定获取新密钥。', `
      <div class="formfield"><label for="new-worker-token">设备密钥</label>
        <input id="new-worker-token" type="password" autocomplete="off" spellcheck="false" readonly></div>
      <p>在 Mac 上复制配置模板，保存为 <code>config.json</code> 并将文件权限设为 <code>0600</code>。此配置可直接接收文件。</p>
      <p>如需启用系统属性列表转换，请添加 <code>"native_plist": true</code>。使用 WASI 工具时，再填写 <code>wasmtime</code> 与 <code>tools_dir</code> 的本机绝对路径。</p>
      <p>在项目根目录运行 <code>worker/install-macos.sh /绝对路径/config.json</code>，Worker 将随用户登录启动。</p>
      <p>设备上线后，用「${esc(agent.name)}」连接 Relay，调用 <code>device_tools</code> 即可查看工具。</p>`,
      '<button class="btn" data-close="1">完成</button><button class="btn" id="worker-copy-token">复制密钥</button><button class="btn primary" id="worker-copy-config">复制配置模板</button>');
    const input = document.querySelector('#new-worker-token');
    input.value = device.token;
    document.querySelector('#worker-copy-token').onclick = () => void copyText(input.value);
    document.querySelector('#worker-copy-config').onclick = () => void copyText(JSON.stringify({
      origin: location.origin, token: input.value,
    }, null, 2));
  }

  function showRegistration() {
    if (!agents.length) { toast('请先在「连接 Agent」中新建一个 Agent，再绑定设备。', true); return; }
    modal('绑定设备', '设备上报的工具与输出文件将提供给选定的 Agent。', `
      <form id="worker-form">
        <div class="formfield"><label for="worker-name">设备名称</label><input id="worker-name" name="name" placeholder="例如：我的 Mac" required maxlength="80"></div>
        <div class="formfield"><label for="worker-agent">授权给哪个 Agent？</label>
          <select id="worker-agent" name="agent" required>${agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></div>
        <p data-form-error role="alert"></p>
      </form>`, '<button class="btn" data-close="1">取消</button><button type="submit" class="btn primary" form="worker-form" id="worker-create">生成设备密钥</button>');
    const form = document.querySelector('#worker-form');
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = document.querySelector('#worker-create');
      if (submit.disabled) return;
      const name = form.elements.name.value.trim();
      if (!name) { form.querySelector('[data-form-error]').textContent = '请填写设备名称。'; return; }
      const agent = agents.find(a => a.id === form.elements.agent.value);
      submit.disabled = true;
      try {
        const device = await api('/workers', { method: 'POST', body: { name, agent_id: agent.id } });
        if (!root.isConnected) return;
        closeModal();
        showToken(device, agent);
        void reload();
      } catch (error) { if (form.isConnected) form.querySelector('[data-form-error]').textContent = error.message; }
      finally { submit.disabled = false; }
    };
  }
  register.onclick = showRegistration;
  refresh.onclick = reload;
  void reload();
}
