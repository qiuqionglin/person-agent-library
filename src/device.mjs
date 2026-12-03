import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { db } from './store.mjs';
import { getSite } from './library.mjs';
import { assert } from './util.mjs';

const tickets = new Map();
const attempts = new Map();
const ttl = 120_000;
const secret = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest();

function binding(site, account) {
  return { siteId: site.id, accountId: account.id, site: site.name, alias: account.alias, url: site.url,
    scope: account.scope, grants: [...(account.grants || [])], active: account.mode === 'device' && account.state === 'active' };
}

export function issueDeviceTicket(site, account) {
  assert(account.mode === 'device' && account.state === 'active', 409, '请先选择本机浏览器并启用此账号');
  const now = Date.now();
  for (const [key, entry] of tickets) if (entry.until <= now) tickets.delete(key);
  for (const [key, entry] of attempts) if (entry.until + ttl <= now) attempts.delete(key);
  const ticket = secret();
  const attemptId = randomBytes(16).toString('hex');
  const entry = { siteId: site.id, accountId: account.id, until: now + ttl };
  tickets.set(ticket, entry);
  attempts.set(attemptId, entry);
  return { openUrl: 'relay-local-browser://connect/' + ticket, expiresAt: entry.until, attemptId };
}

export function claimDeviceTicket(ticket, profile) {
  const entry = tickets.get(ticket);
  tickets.delete(ticket);
  assert(entry && entry.until > Date.now(), 403, '连接链接已失效，请重新打开本机连接');
  const site = getSite(entry.siteId);
  const account = site?.accounts.find(a => a.id === entry.accountId);
  assert(account?.mode === 'device' && account.state === 'active', 403, '本机授权已关闭');
  const token = secret();
  account.devicePolicyHash = digest(token).toString('hex');
  entry.claimHash = account.devicePolicyHash;
  entry.profile = ['daily','dedicated'].includes(profile) ? profile : null;
  // Once a Mac claims a ticket, previously displayed links for that account cannot replace its binding.
  for (const [key, other] of tickets) if (other.accountId === entry.accountId && other.siteId === entry.siteId) {
    other.replaced = true;
    tickets.delete(key);
  }
  delete account.deviceBrowser;
  db.flushSync();
  return { binding: binding(site, account), token };
}

export function deviceAttempt(site, account, attemptId) {
  const entry = attempts.get(attemptId);
  if (!entry || entry.siteId !== site.id || entry.accountId !== account.id || Date.now() >= entry.until + ttl) return { state:'expired' };
  if (entry.replaced || entry.claimHash && entry.claimHash !== account.devicePolicyHash) return { state:'replaced' };
  if (!entry.claimHash) return { state:Date.now() < entry.until ? 'waiting' : 'expired' };
  return { state:account.deviceBrowser?.state || 'connecting', profile:account.deviceBrowser?.profile || entry.profile };
}

export function devicePolicy(siteId, accountId, token, browser) {
  const site = getSite(siteId);
  const account = site?.accounts.find(a => a.id === accountId);
  assert(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) && account?.devicePolicyHash &&
    timingSafeEqual(digest(token), Buffer.from(account.devicePolicyHash, 'hex')), 403, '本机授权已关闭或已更换设备');
  if (['daily', 'dedicated'].includes(browser?.profile) && ['standby', 'connecting', 'ready', 'unchecked', 'permission', 'unavailable'].includes(browser?.state)) {
    const recent = account.deviceBrowser;
    const now = Date.now();
    if (recent?.profile !== browser.profile || recent?.state !== browser.state || now - recent.checkedAt >= 60000) {
      account.deviceBrowser = { profile: browser.profile, state: browser.state, checkedAt: now };
      db.save();
    }
  }
  return { binding: binding(site, account) };
}
