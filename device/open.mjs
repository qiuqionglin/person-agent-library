import { execFileSync } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readLoginKey, verifiedLoginTarget, usesDedicatedProfile } from './manual-login.mjs';

const home = process.env.RELAY_DEVICE_HOME || path.join(os.homedir(), 'Library/Application Support/Relay Local Browser');

function callLocal(name, uri) {
  return new Promise((resolve, reject) => {
    const req = http.request({ socketPath: path.join(home, 'browser.sock'), path: '/local', method: 'POST' }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', value => { body += value; });
      res.on('end', () => {
        try {
          const result = JSON.parse(body);
          if (result.error) reject(Error(result.error));
          else resolve();
        } catch (error) { reject(error); }
      });
    });
    req.on('error', () => reject(Error('请先启动 Relay 本机浏览器服务')));
    req.setTimeout(120000, () => req.destroy());
    req.end(JSON.stringify({ name, args: { uri } }));
  });
}

try {
  const uri = process.argv[2] || '';
  if (uri.startsWith('relay-local-browser://login?')) {
    const target = verifiedLoginTarget(uri, readLoginKey(home));
    if (usesDedicatedProfile(home, target)) await callLocal('manual_login', uri);
    else execFileSync('/usr/bin/open', ['-b', 'com.google.Chrome', target.url], { stdio: 'ignore' });
  } else if (/^relay-local-browser:\/\/connect\/[a-f0-9]{64}(?:\?profile=(?:daily|dedicated))?$/.test(uri)) {
    await callLocal('pair', uri);
  } else throw Error('无效的 Relay 本机地址');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
