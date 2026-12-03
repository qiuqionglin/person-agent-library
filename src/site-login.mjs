// The signature authorizes one visible URL to open. It carries no account or Agent access.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';
import { HttpError } from './util.mjs';

let signingKey;
function getKey() {
  if (signingKey) return signingKey;
  const file = path.join(config.dataDir, 'browser-login-key.pem');
  try { signingKey = createPrivateKey(fs.readFileSync(file)); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const { privateKey } = generateKeyPairSync('ed25519');
    try {
      fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
      signingKey = privateKey;
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      signingKey = createPrivateKey(fs.readFileSync(file));
    }
  }
  return signingKey;
}

export function loginVerificationKey() {
  return createPublicKey(getKey()).export({ type: 'spki', format: 'pem' });
}

export function normalizeLoginPath(value, siteUrl) {
  if (!value) return '';
  const raw = String(value).trim();
  let url;
  try { url = new URL(raw, siteUrl); } catch { throw new HttpError(400, '请输入有效的站内登录路径'); }
  if (url.origin !== new URL(siteUrl).origin || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.search || url.hash || url.pathname.startsWith('//') || url.href.length > 2048) {
    throw new HttpError(400, '登录入口须为同一网站内的路径，例如 /login');
  }
  return url.pathname === '/' ? '' : url.pathname;
}

export function siteLoginUrl(site, loginPath = site.loginPath) {
  const base = new URL(site.url);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw new HttpError(400, '请输入有效的网站地址');
  return base.origin + (normalizeLoginPath(loginPath ?? base.pathname, base.origin) || '/');
}

export function siteLoginLinks(site, accountId) {
  const url = siteLoginUrl(site);
  const params = new URLSearchParams({ url });
  const account = /^[A-Za-z0-9_-]{1,100}$/.test(accountId || '') ? accountId : '';
  if (account) params.set('account', account);
  params.set('signature', sign(null, Buffer.from(account ? account + '\n' + url : url), getKey()).toString('base64url'));
  return { url, mac: 'relay-local-browser://login?' + params };
}
