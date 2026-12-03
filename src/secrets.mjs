// 机密信息加密存储：上游服务的 API Key / 请求头 / 网站会话 Cookie 等。
// 主密钥优先取环境变量 RELAY_SECRET_KEY（64 位十六进制），否则在数据目录生成 secret.key（权限 600）。
// 加密算法 AES-256-GCM，每条记录随机 IV，带认证标签，篡改即解密失败。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';

let KEY = null;

function loadKey() {
  if (KEY) return KEY;
  const fromEnv = process.env.RELAY_SECRET_KEY;
  if (fromEnv) {
    if (!/^[0-9a-f]{64}$/i.test(fromEnv)) throw new Error('RELAY_SECRET_KEY 必须是 64 位十六进制（32 字节）');
    KEY = Buffer.from(fromEnv, 'hex');
    return KEY;
  }
  const file = path.join(config.dataDir, 'secret.key');
  fs.mkdirSync(config.dataDir, { recursive: true });
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8').trim();
    KEY = Buffer.from(raw, 'hex');
    if (KEY.length !== 32) throw new Error(`${file} 内容无效`);
  } else {
    KEY = crypto.randomBytes(32);
    fs.writeFileSync(file, KEY.toString('hex') + '\n', { mode: 0o600 });
  }
  return KEY;
}

/** 加密任意 JSON 值，返回 "v1:<iv>:<tag>:<密文>"（base64url） */
export function seal(value) {
  if (value === undefined || value === null) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join(':');
}

/** 解密 seal() 的结果；失败返回 null（不抛出，避免把密文细节暴露到错误信息里） */
export function unseal(sealed) {
  if (!sealed || typeof sealed !== 'string') return null;
  const [v, iv, tag, enc] = sealed.split(':');
  if (v !== 'v1' || !iv || !tag || !enc) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const dec = Buffer.concat([decipher.update(Buffer.from(enc, 'base64url')), decipher.final()]);
    return JSON.parse(dec.toString('utf8'));
  } catch {
    return null;
  }
}

/** 给前端展示用：只说明有没有、有几项，不回传任何明文 */
export function describeSecret(sealed) {
  const v = unseal(sealed);
  if (!v) return { set: false };
  if (typeof v === 'string') return { set: true, preview: v.length > 8 ? `${v.slice(0, 3)}…${v.slice(-2)}` : '已设置' };
  if (typeof v === 'object') return { set: true, keys: Object.keys(v) };
  return { set: true };
}

/** 把任意文本中的机密值替换为 [已隐藏]，用于日志和错误信息 */
export function redact(text, secrets = []) {
  let out = String(text ?? '');
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[已隐藏]');
  }
  return out;
}

/** 从一个机密对象（请求头 / 环境变量表）里取出所有值，便于 redact */
export function secretValues(obj) {
  if (!obj) return [];
  if (typeof obj === 'string') return [obj];
  if (typeof obj === 'object') return Object.values(obj).flatMap((v) => secretValues(v));
  return [];
}
