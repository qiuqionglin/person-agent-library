import fs from 'node:fs';
import path from 'node:path';

// 极简嵌入式存储：JSON 文档 + 原子写入 + 防抖落盘 + 串行写队列。
// 单个 Relay 实例的数据量很小（几百个能力、几千条记录），不需要外部数据库。
export class DB {
  constructor(file) {
    this.file = file;
    this.data = null;
    this.timer = null;
    this.chain = Promise.resolve();
  }

  open() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } else {
      this.data = { version: 1, settings: {} };
      this.flushSync();
    }
    if (!this.data.settings) this.data.settings = {};
    return this;
  }

  get db() {
    if (!this.data) this.open();
    return this.data;
  }

  /** 需要以「读-改-写」方式修改数据时使用，保证同一实例内串行。 */
  transact(fn) {
    const p = this.chain.then(() => {
      const result = fn(this.db);
      this.save();
      return result;
    });
    this.chain = p.catch(() => {});
    return p;
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flushSync();
    }, 40);
    this.timer.unref?.();
  }

  flushSync() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.data) return;
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 0), { mode: 0o600 }); // 含密码哈希与加密凭证，仅所有者可读
    fs.renameSync(tmp, this.file);
  }
}
