function decodeText(bytes) {
  const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 2));
  if (header[0] === 0xff && header[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (header[0] === 0xfe && header[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

// Keep the text in reading order while limiting the amount attached to the DOM.
function textSections(text) {
  const sections = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 16000, text.length);
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end - 1);
      if (newline >= start + 8000) end = newline + 1;
      const last = text.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
    }
    sections.push(text.slice(start, end));
    start = end;
  }
  return sections.length ? sections : [''];
}

export function openDocumentPreview(ability, modal, opener) {
  const { name, preview: kind } = ability.document;
  const url = '/api/abilities/' + encodeURIComponent(ability.id) + '/document';
  const unit = kind === 'text' ? '段' : '页';
  modal(name, '原件预览', `
    <div class="preview-tools">
      <div class="preview-pages" hidden>
        <button type="button" class="btn small" data-prev>上一${unit}</button>
        <label><span class="sr">跳到第几${unit}</span><input data-page data-no-autofocus type="number" inputmode="numeric" min="1" value="1"></label>
        <span data-total></span>
        <button type="button" class="btn small" data-next>下一${unit}</button>
      </div>
      <div class="preview-zoom" ${kind === 'text' ? 'hidden' : ''}>
        <button class="btn small" data-out aria-label="缩小">−</button>
        <button class="btn small" data-fit title="恢复适应宽度" aria-label="适应宽度">适宽</button>
        <button class="btn small" data-in aria-label="放大">＋</button>
      </div>
    </div>
    <div class="preview-stage" tabindex="0" aria-label="预览内容">
      <div class="preview-status" role="status"><span></span> <button class="btn small" data-retry hidden>重试</button></div>
      <img class="preview-image" hidden alt="">
      <pre class="preview-text" hidden></pre>
    </div>`, `<a class="btn" href="${url}" download>下载原件</a><button class="btn" data-close>关闭</button>`, true);
  const root = document.querySelector('#modalroot .modal');
  root.classList.add('document-viewer');
  const $ = (selector) => root.querySelector(selector);
  const stage = $('.preview-stage'), image = $('.preview-image'), content = $('.preview-text');
  const status = $('.preview-status'), field = $('[data-page]');
  const controller = new AbortController();
  let page = 1, total = 0, zoom = 1, busy = false, parts, objectUrl;

  function controls() {
    $('.preview-pages').hidden = total <= 1;
    $('.preview-tools').hidden = total <= 1 && kind === 'text';
    field.value = String(page);
    field.max = String(total || 1);
    field.disabled = busy;
    $('[data-total]').textContent = '/ ' + total + ' ' + unit;
    $('[data-prev]').disabled = busy || page <= 1;
    $('[data-next]').disabled = busy || page >= total;
    $('[data-in]').disabled = zoom >= 2 || busy;
    $('[data-out]').disabled = zoom <= 0.5 || busy;
    $('[data-fit]').textContent = zoom === 1 ? '适宽' : Math.round(zoom * 100) + '%';
    image.style.width = (zoom * 100) + '%';
  }

  async function show(number) {
    if (busy || number < 1 || (total && number > total)) return;
    page = number;
    busy = true;
    controls();
    stage.scrollTo(0, 0);
    stage.setAttribute('aria-busy', 'true');
    status.hidden = false;
    status.querySelector('span').textContent = kind === 'pages' ? '正在生成第 ' + page + ' 页…' : '正在读取原件…';
    $('[data-retry]').hidden = true;
    image.hidden = content.hidden = true;
    try {
      if (!parts) {
        const response = await fetch(url + '/preview?page=' + page, { signal: controller.signal, credentials: 'same-origin' });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          throw new Error(response.status === 401 ? '登录已过期，请重新登录后预览。' : error.error || '暂时无法打开预览，可以重试或下载原件。');
        }
        if (kind === 'text') {
          parts = textSections(decodeText(await response.arrayBuffer()));
          total = parts.length;
        } else {
          total = Number(response.headers.get('X-Preview-Pages')) || 1;
          const blob = await response.blob();
          if (controller.signal.aborted) return;
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = URL.createObjectURL(blob);
          image.src = objectUrl;
          await image.decode().catch(() => { throw new Error('这张图片无法显示，可以下载原件查看。'); });
          image.alt = kind === 'pages' ? name + '，第 ' + page + ' 页' : name;
          image.hidden = false;
        }
      }
      if (parts) {
        content.textContent = parts[page - 1] || '（空文件）';
        content.hidden = false;
      }
      status.hidden = true;
    } catch (error) {
      if (controller.signal.aborted) return;
      status.querySelector('span').textContent = error.message;
      $('[data-retry]').hidden = false;
    } finally {
      busy = false;
      stage.setAttribute('aria-busy', 'false');
      controls();
    }
  }

  $('[data-prev]').onclick = () => show(page - 1);
  $('[data-next]').onclick = () => show(page + 1);
  $('[data-retry]').onclick = () => show(page);
  function jump() {
    const value = field.valueAsNumber;
    const target = Number.isInteger(value) ? Math.min(total || 1, Math.max(1, value)) : page;
    if (target !== page) show(target);
    else field.value = String(page);
  }
  field.onchange = jump;
  field.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); jump(); } };
  for (const [button, step] of [['[data-out]', -0.25], ['[data-in]', 0.25]]) {
    $(button).onclick = () => { zoom += step; controls(); };
  }
  $('[data-fit]').onclick = () => { zoom = 1; controls(); };
  root.onkeydown = (event) => {
    if (event.target === field || event.altKey || event.ctrlKey || event.metaKey || total <= 1) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      show(page + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  };
  root.querySelector('[data-close]').focus();
  show(1);
  return () => {
    controller.abort();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (opener.isConnected) opener.focus({ preventScroll: true });
  };
}
