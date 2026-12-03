import { config } from './config.mjs';
import crypto from 'node:crypto';

export const now = () => Date.now();
export const iso = (t = Date.now()) => new Date(t).toISOString();

export const uid = (prefix) =>
  `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;

export const randToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** scrypt 密码哈希（Node 内置，无需第三方依赖） */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${hash}`;
}
export function verifyPassword(password, stored) {
  if (!stored) return false;
  const [scheme, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const calc = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  const a = Buffer.from(calc, 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 常量时间比较（用于 token / code 校验） */
export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function setCookie(res, name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.maxAge != null) parts.push(`Max-Age=${Math.floor(opts.maxAge)}`);
  if (opts.secure) parts.push('Secure');
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), parts.join('; ')]);
}

export function clearCookie(res, name) {
  res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`]);
}

export function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/** 输入规范化：CLI 可以把 X_OK 权限位设在 +x 上 */
export function sanitizePath(p) {
  if (typeof p !== 'string') return '';
  return p.length > 512 ? '' : p;
}

const SLUG_RE = /[^a-z0-9]+/g;
export function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

export function clampStr(v, max = 2000) {
  if (v == null) return '';
  return String(v).slice(0, max);
}

/** 中英文混排分词：英文数字词 + 中文二元组 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  for (const m of s.match(/[a-z0-9][a-z0-9_.\-+/]*/g) || []) out.add(m);
  const han = s.match(/[一-鿿]+/g) || [];
  for (const run of han) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i < run.length - 1; i++) out.add(run.slice(i, i + 2));
    out.add(run);
  }
  return [...out];
}

export function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  return out;
}

export class HttpError extends Error {
  constructor(status, message, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export const err = (status, message, detail) => new HttpError(status, message, detail);
/** 立即失败（err 只构造，assert 才检查） */
export const fail = (status, message, detail) => { throw new HttpError(status, message, detail); };

export function assert(cond, status, message) {
  if (!cond) throw new HttpError(status, message);
}

/** 请求来源 IP；只有在 TRUST_PROXY=1 时才相信 X-Forwarded-For（否则任何人都能伪造） */
export function clientIp(req) {
  if (config.trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return req.socket?.remoteAddress || '';
}
