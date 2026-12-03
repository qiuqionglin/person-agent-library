import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const keyName = 'login-public-key.pem';

export function verifiedLoginTarget(uri, publicKey) {
  const link = new URL(uri);
  const raw = link.searchParams.get('url');
  const signature = link.searchParams.get('signature') || '';
  const account = link.searchParams.get('account');
  if (link.protocol !== 'relay-local-browser:' || link.host !== 'login' || link.pathname ||
      link.username || link.password || link.hash || link.searchParams.size !== (account === null ? 2 : 3) ||
      (account !== null && !/^[A-Za-z0-9_-]{1,100}$/.test(account)) ||
      !raw || raw.length > 2048 || !/^[A-Za-z0-9_-]{86}$/.test(signature)) {
    throw Error('无效的本机登录链接');
  }
  const site = new URL(raw);
  if (!['https:', 'http:'].includes(site.protocol) || site.href !== raw ||
      site.username || site.password || site.search || site.hash ||
      !verify(null, Buffer.from(account ? account + '\n' + raw : raw), publicKey, Buffer.from(signature, 'base64url'))) {
    throw Error('登录链接验证失败，请从能力库重新打开该网站');
  }
  return { url: site.href, account };
}

export function verifiedLoginUrl(uri, publicKey) {
  return verifiedLoginTarget(uri, publicKey).url;
}

export function usesDedicatedProfile(dir, target) {
  if (!target.account) return false;
  let records;
  try { records = JSON.parse(readFileSync(path.join(dir, 'accounts.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; records = []; }
  const record = records.find(r => r.accountId === target.account && r.active);
  if (!record) throw Error('这台 Mac 尚未绑定所选账号。请在「连接本机 Agent」中绑定，或点网站详情中的官网网址。');
  if (new URL(record.url).origin !== new URL(target.url).origin) throw Error('网站地址已更改，请重新绑定本机账号');
  return record.profile === 'dedicated';
}

export function readLoginKey(dir) {
  return createPublicKey(readFileSync(path.join(dir, keyName)));
}

// Pin the key at installation, using the owner's configured Relay HTTPS origin.
async function pinLoginKey(origin, dir) {
  const trusted = new URL(origin);
  if (trusted.protocol !== 'https:' || trusted.username || trusted.password ||
      trusted.pathname !== '/' || trusted.search || trusted.hash) throw Error('请输入能力库的 HTTPS 地址');
  const response = await fetch(new URL('/api/device/login-key', trusted), { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw Error('读取能力库登录验证公钥失败（' + response.status + '）');
  const key = createPublicKey((await response.json()).publicKey);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('能力库登录验证公钥格式错误');
  const file = path.join(dir, keyName);
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, key.export({ type: 'spki', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await pinLoginKey(process.argv[2], process.argv[3]);
}
