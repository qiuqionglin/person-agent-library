const taskLabels = {
  queued: '排队中', running: '运行中', succeeded: '已完成', failed: '失败',
  expired: '已过期', interrupted: '已中断', cancelled: '已取消',
};

export function renderWorkers({ api, esc, ic, modal, closeModal, toast, copyText, confirmAsk, owner }) {
  const root = document.createElement('section');
  document.querySelector('#main').replaceChildren(root);
  if (!owner) {
    root.innerHTML = '<header class="page-head"><h1>设备与工具</h1></header><div class="panel pad">请使用 Relay 所有者账号管理设备。</div>';
    return;
  }

  root.innerHTML = `<header class="page-head"><div><h1>设备与工具</h1>
    <p>让指定 Agent 使用设备上安装的 WASI 工具处理文档，每个任务可输入 32 KiB 文本，取回最多 1 MiB 的文件。</p></div>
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

  function taskUrl(id) { return '/workers/' + encodeURIComponent(id) + '/tasks'; }

  async function loadTasks(deviceId, area) {
    area.textContent = '正在读取任务…';
    try {
      const { tasks } = await api(taskUrl(deviceId));
      if (!area.isConnected) return;
      area.innerHTML = tasks.length ? tasks.map(task => {
        const ready = task.state === 'succeeded' && task.filename;
        const link = ready ? '/api' + taskUrl(deviceId) + '/' + encodeURIComponent(task.task_id) + '/output' : '';
        return `<div class="worker-task"><div><strong>${esc(task.tool_id)}</strong>
          <div class="muted">${esc(taskLabels[task.state] || task.state)} · ${esc(new Date(task.created_at).toLocaleString())}</div>
          ${task.error ? '<div>' + esc(task.error) + '</div>' : ''}</div>
          ${ready ? `<a class="btn small" href="${esc(link)}" download="${esc(task.filename)}">${ic('download')} ${esc(task.filename)}</a>` : ''}</div>`;
      }).join('') : '<p class="muted">尚无任务。在已授权的 Agent 中调用 device_run 即可提交。</p>';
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
      const tools = device.tools || [];
      return `<article class="panel pad worker-item" data-device="${esc(device.id)}">
        <div class="worker-line"><div><div class="worker-title"><h2>${esc(device.name)}</h2><span class="state">${status}</span></div>
        <div class="muted">授权 Agent · ${esc(agent?.name || device.agent_id)}</div></div>
        ${disabled ? '' : '<button class="btn danger small" data-revoke>撤销绑定</button>'}</div>
        ${disabled ? '' : `<div class="worker-tools"><h3>设备工具</h3>
        ${tools.length ? '<ul>' + tools.map(t => `<li><code>${esc(t.id)}</code> ${esc(t.description || '')}</li>`).join('') + '</ul>' :
          '<p class="muted">等待 Worker 上报工具。请在设备工具目录中放入 WASI 模块并启动 Worker。</p>'}</div>
        <details data-tasks><summary>最近任务与文件</summary><div data-task-list></div></details>`}</article>`;
    }).join('');
    for (const card of list.querySelectorAll('[data-device]')) {
      const device = devices.find(d => d.id === card.dataset.device);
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
      <p>在 Mac 上复制配置模板并保存为 <code>config.json</code>，将其中的两个路径换成本机 Wasmtime 程序和工具目录的绝对路径，设置文件权限为 <code>0600</code>。</p>
      <p>在项目根目录运行 <code>worker/install-macos.sh /绝对路径/config.json</code>，Worker 将随用户登录启动。</p>
      <p>设备上线后，用「${esc(agent.name)}」连接 Relay，调用 <code>device_tools</code> 即可查看工具。</p>`,
      '<button class="btn" data-close="1">完成</button><button class="btn" id="worker-copy-token">复制密钥</button><button class="btn primary" id="worker-copy-config">复制配置模板</button>');
    const input = document.querySelector('#new-worker-token');
    input.value = device.token;
    document.querySelector('#worker-copy-token').onclick = () => void copyText(input.value);
    document.querySelector('#worker-copy-config').onclick = () => void copyText(JSON.stringify({
      origin: location.origin, token: input.value, wasmtime: '/绝对路径/wasmtime', tools_dir: '/绝对路径/tools',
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
