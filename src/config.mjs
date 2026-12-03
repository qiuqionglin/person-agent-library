import path from 'node:path';
import fs from 'node:fs';

const bool = (v, d = false) => {
  if (v == null || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
};

const loadEnvFiles = () => {
  // 只读取项目根目录的 .env（不覆盖已有的环境变量）
  const file = path.join(process.cwd(), '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    let v = m[2];
    if (/^".*"$/.test(v) || /^'.*'$/.test(v)) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
};
loadEnvFiles();

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
const port = Number(process.env.PORT || 7077);

export const config = {
  release: JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  demoMode: bool(process.env.DEMO, false),
  port,
  host: process.env.HOST || '0.0.0.0',
  dataDir,
  dbFile: path.join(dataDir, 'relay.db'),
  appOrigin: (process.env.APP_ORIGIN || `http://localhost:${port}`).replace(/\/$/, ''),
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''), // 对外展示与生成安装命令用的地址
  allowInsecure: bool(process.env.ALLOW_INSECURE, false) || bool(process.env.DEMO, false),
  mcpHideUnauthorized: bool(process.env.MCP_HIDE_UNAUTHORIZED, true),
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS || 30),
  accessTokenTtlDays: Number(process.env.ACCESS_TOKEN_TTL_DAYS || 90),
  authorizeTtlSeconds: Number(process.env.AUTHORIZE_TTL_SECONDS || 600),
  oauth: {
    issuer: (process.env.OAUTH_ISSUER || process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    allowDynamicClientRegistration: bool(process.env.OAUTH_ALLOW_DCR, true),
  },
  seed: bool(process.env.SEED, !process.env.RELAY_GIT_REPO),
  accessLog: bool(process.env.ACCESS_LOG, true),
  // 部署在反向代理（Nginx 等）后面时设为 1，才会从 X-Forwarded-For 读取用户真实 IP（用于登录限速、设备列表）
  trustProxy: bool(process.env.TRUST_PROXY, false),

  /* ---------- 执行层 ---------- */
  // 出站请求（HTTP 工具、链接抓取、网站读取）
  allowPrivateNetwork: bool(process.env.ALLOW_PRIVATE_NETWORK, false),
  outbound: {
    timeoutMs: Number(process.env.OUTBOUND_TIMEOUT_MS || 20000),
    maxBytes: Number(process.env.OUTBOUND_MAX_BYTES || 2 * 1024 * 1024),
    userAgent: process.env.OUTBOUND_USER_AGENT || 'Relay/1.0 (+personal-agent-library)',
  },
  // 上游 MCP
  upstream: {
    timeoutMs: Number(process.env.UPSTREAM_TIMEOUT_MS || 60000),
    // 允许以本地命令（stdio）方式启动上游 MCP 服务。会在本机执行命令，默认开启，只有登录用户能配置。
    allowStdio: bool(process.env.ALLOW_STDIO_MCP, true),
    idleCloseMs: Number(process.env.UPSTREAM_IDLE_MS || 5 * 60 * 1000),
  },
  // 浏览器（网站账号登录与读取）
  browser: {
    executable: process.env.CHROME_PATH || '',
    headless: bool(process.env.BROWSER_HEADLESS, true),
    navTimeoutMs: Number(process.env.BROWSER_NAV_TIMEOUT_MS || 30000),
    loginTimeoutMs: Number(process.env.BROWSER_LOGIN_TIMEOUT_MS || 10 * 60 * 1000),
  },
  // Workflow
  workflow: {
    maxSteps: Number(process.env.WORKFLOW_MAX_STEPS || 30),
    stepTimeoutMs: Number(process.env.WORKFLOW_STEP_TIMEOUT_MS || 120000),
    schedulerTickMs: Number(process.env.WORKFLOW_TICK_MS || 30000),
    schedulerEnabled: bool(process.env.WORKFLOW_SCHEDULER, true),
  },
  // 待审批请求的有效期
  approvalTtlMs: Number(process.env.APPROVAL_TTL_MS || 24 * 3600 * 1000),
  // GitHub 同步（把能力库存到私有仓库）
  github: {
    managedRepo: process.env.RELAY_GIT_REPO || '',
    managedBranch: process.env.RELAY_GIT_BRANCH || 'main',
    apiBase: process.env.GITHUB_API_BASE || 'https://api.github.com',
    timeoutMs: Number(process.env.GITHUB_TIMEOUT_MS || 30000),
    tickMs: Number(process.env.GITHUB_SYNC_TICK_MS || 30000),
    // 本地没有改动时，隔多久去仓库取一次别处的改动
    pollMs: Number(process.env.GITHUB_SYNC_POLL_MS || 5 * 60 * 1000),
  },
};
