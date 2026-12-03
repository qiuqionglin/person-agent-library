import { createServer } from './src/server.mjs';
import { config } from './src/config.mjs';
import { needsSetup } from './src/store.mjs';
import { findChrome } from './src/browser.mjs';

const server = createServer();
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`端口 ${config.port} 已被占用，请用 PORT=其它端口 启动`);
  else console.error('[relay] 启动失败', e);
  process.exit(1);
});
server.listen(config.port, config.host, () => {
  const base = config.publicUrl || `http://localhost:${config.port}`;
  console.log(`Relay 已启动  →  ${base}（监听 ${config.host}:${config.port}）`);
  console.log(`MCP 端点      →  ${base}/mcp`);
  console.log(`数据目录      →  ${config.dataDir}`);
  console.log(`浏览器        →  ${findChrome() || '未找到（网站登录不可用，可设置 CHROME_PATH）'}`);
  if (needsSetup()) console.log('首次使用：打开上面的地址设置管理员账号。');
  if (config.demoMode) console.log('演示模式：已写入示例数据；默认账号 owner@relay.local / relay，登录后请修改密码。');
  if (!config.appOrigin.startsWith('https')) {
    console.log('提示：对外部署请放在 HTTPS 反向代理之后，并设置 APP_ORIGIN / PUBLIC_URL。');
  }
});
