// 出站网络请求的统一出口：上游 HTTP 工具、链接抓取、网站浏览都走这里。
// 规则：
//   1. 只允许 http / https
//   2. 默认禁止访问内网与本机地址（防止被 Agent 用来探测内网，SSRF）；ALLOW_PRIVATE_NETWORK=1 可放开（自建内网服务时）
//   3. 每次请求有超时与响应体大小上限
//   4. 重定向手动跟随，每一跳都重新做地址检查
import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from './config.mjs';
import { HttpError } from './util.mjs';

const MAX_REDIRECTS = 5;

function isPrivateIPv4(ip) {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127) // CGNAT
    || (a === 169 && b === 254) // 链路本地 / 云厂商元数据
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0)
    || (a === 198 && (b === 18 || b === 19)) // 基准测试网段
    || a >= 224; // 组播与保留
}

function isPrivateIPv6(ip) {
  const s = ip.toLowerCase();
  if (s === '::' || s === '::1') return true;
  if (s.startsWith('::ffff:')) return isPrivateIPv4(s.slice(7));
  return s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80') || s.startsWith('ff');
}

export function isPrivateAddress(ip) {
  const v = net.isIP(ip);
  if (v === 4) return isPrivateIPv4(ip);
  if (v === 6) return isPrivateIPv6(ip);
  return true;
}

/** 校验目标地址；返回 URL 对象。违规时抛出 400 */
export async function checkTarget(raw, { allowPrivate = config.allowPrivateNetwork } = {}) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new HttpError(400, `无效的地址：${String(raw).slice(0, 120)}`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, `只允许 http/https 地址：${u.protocol}`);
  if (u.username || u.password) throw new HttpError(400, '地址中不能包含用户名或密码，请改用请求头配置凭证');
  if (allowPrivate) return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new HttpError(400, `禁止访问本机或内网地址：${host}（如确需访问，请设置 ALLOW_PRIVATE_NETWORK=1）`);
  }
  let addrs;
  if (net.isIP(host)) addrs = [host];
  else {
    try { addrs = (await dns.lookup(host, { all: true })).map((x) => x.address); } catch {
      throw new HttpError(400, `域名无法解析：${host}`);
    }
  }
  if (!addrs.length || addrs.some(isPrivateAddress)) {
    throw new HttpError(400, `禁止访问本机或内网地址：${host}（如确需访问，请设置 ALLOW_PRIVATE_NETWORK=1）`);
  }
  return u;
}

/**
 * 安全的出站 fetch。
 * 返回 { status, headers, url, contentType, text, truncated, bytes }
 */
export async function safeFetch(raw, {
  method = 'GET', headers = {}, body, timeoutMs = config.outbound.timeoutMs,
  maxBytes = config.outbound.maxBytes, allowPrivate, redirect = true, checkRedirect,
} = {}) {
  let target = await checkTarget(raw, { allowPrivate });
  let curMethod = method;
  let curBody = body;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let res;
      // 连接重置时，写请求可能已由对端处理。
      for (let attempt = 0; ; attempt++) {
        try {
          res = await fetch(target, {
            method: curMethod,
            headers: { 'user-agent': config.outbound.userAgent, ...headers },
            body: curBody,
            redirect: 'manual',
            signal: ctrl.signal,
          });
          break;
        } catch (e) {
          const code = e.cause?.code || '';
          const connectFailure = /UND_ERR_CONNECT_TIMEOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENOTFOUND/.test(code) && !/ENOTFOUND/.test(code);
          const ambiguousWrite = code === 'ECONNRESET' && !['GET', 'HEAD'].includes(curMethod);
          if (e.name !== 'AbortError' && connectFailure && attempt < 1 && !ambiguousWrite) continue;
          if (e.name === 'AbortError') throw new HttpError(504, `请求超时（${Math.round(timeoutMs / 1000)} 秒）：${target.host}`);
          throw new HttpError(502, `无法连接 ${target.host}：${code || e.message}`);
        }
      }
      if (redirect && [301, 302, 303, 307, 308].includes(res.status) && res.headers.get('location')) {
        const next = new URL(res.headers.get('location'), target);
        await res.body?.cancel();
        checkRedirect?.(next);
        target = await checkTarget(next.toString(), { allowPrivate });
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod === 'POST')) {
          curMethod = 'GET';
          curBody = undefined;
        }
        continue;
      }
      // 读取响应体（限制大小）
      const reader = res.body?.getReader();
      const chunks = [];
      let bytes = 0;
      let truncated = false;
      if (reader) {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > maxBytes) {
            chunks.push(value.subarray(0, Math.max(0, value.length - (bytes - maxBytes))));
            truncated = true;
            await reader.cancel().catch(() => {});
            break;
          }
          chunks.push(value);
        }
      }
      const buf = Buffer.concat(chunks.map((c) => Buffer.from(c)));
      const contentType = res.headers.get('content-type') || '';
      return {
        status: res.status,
        ok: res.ok,
        headers: Object.fromEntries(res.headers.entries()),
        url: target.toString(),
        contentType,
        text: decodeBody(buf, contentType),
        truncated,
        bytes: Math.min(bytes, maxBytes),
      };
    }
    throw new HttpError(508, `重定向次数过多（超过 ${MAX_REDIRECTS} 次）`);
  } finally {
    clearTimeout(timer);
  }
}

function decodeBody(buf, contentType) {
  const m = /charset=([\w-]+)/i.exec(contentType);
  const charset = (m?.[1] || 'utf-8').toLowerCase();
  try {
    return new TextDecoder(charset === 'gb2312' ? 'gbk' : charset, { fatal: false }).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

/* ---------------- HTML → 正文 ---------------- */

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', laquo: '«', raquo: '»', copy: '©' };
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });
}

/** 把 HTML 粗略转成可读的 Markdown 式正文；返回 { title, description, text, links } */
export function htmlToText(html, baseUrl) {
  const src = String(html || '');
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(src)?.[1] || '').replace(/\s+/g, ' ').trim());
  const description = decodeEntities(
    (/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i.exec(src)?.[1]
      || /<meta[^>]+property=["']og:description["'][^>]*content=["']([^"']*)["']/i.exec(src)?.[1] || '').trim(),
  );
  // 优先正文区域
  let body = /<article[\s\S]*?<\/article>/i.exec(src)?.[0]
    || /<main[\s\S]*?<\/main>/i.exec(src)?.[0]
    || /<body[\s\S]*?<\/body>/i.exec(src)?.[0]
    || src;
  body = body
    .replace(/<(script|style|noscript|svg|iframe|template|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|footer|aside|form)[\s\S]*?<\/\1>/gi, ' ');
  const links = [];
  body = body.replace(/<a\b[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, inner) => {
    const label = decodeEntities(inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    try {
      const abs = new URL(href, baseUrl).toString();
      if (label && links.length < 80 && /^https?:/.test(abs)) links.push({ text: label.slice(0, 120), url: abs });
    } catch { /* ignore */ }
    return label ? ` ${label} ` : ' ';
  });
  body = body
    .replace(/<h([1-6])[^>]*>/gi, (m, n) => `\n\n${'#'.repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|tr|ul|ol|table|blockquote|pre)>/gi, '\n')
    .replace(/<t[dh][^>]*>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeEntities(body)
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter((l, i, arr) => l || (arr[i - 1] && arr[i - 1].trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, description, text, links };
}
