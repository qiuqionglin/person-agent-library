import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.mjs';
import { assert } from './util.mjs';

const run = promisify(execFile);
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const textLimit = 400_000;
const directory = path.join(config.dataDir, 'documents');

export function documentName(value) {
  return path.posix.basename(String(value || '').replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 240);
}

export function documentRef(value) {
  if (!value) return undefined;
  const name = documentName(value.name);
  assert(name && name !== '.' && name !== '..' && /^[a-f0-9]{64}$/.test(value.sha256)
    && Number.isSafeInteger(value.size) && value.size >= 0 && value.size <= MAX_DOCUMENT_BYTES, 400, '文档原件信息无效');
  return { name, sha256: value.sha256, size: value.size };
}

export function documentPath(ref) {
  return path.join(directory, documentRef(ref).sha256);
}

export function hasOriginal(ref) {
  return !!ref && fs.existsSync(documentPath(ref));
}

export function saveOriginal(name, encoded, expected) {
  assert(typeof encoded === 'string' && encoded.length <= 4 * Math.ceil(MAX_DOCUMENT_BYTES / 3), 413, '单个文档上限为 20 MiB');
  const bytes = Buffer.from(encoded, 'base64');
  assert(bytes.length <= MAX_DOCUMENT_BYTES, 413, '单个文档上限为 20 MiB');
  assert(bytes.toString('base64') === encoded, 400, '文件数据不完整');
  const ref = documentRef({ name, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  if (expected) assert(ref.sha256 === expected.sha256 && ref.size === expected.size, 400, '文档原件校验失败');
  if (!hasOriginal(ref)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const tmp = path.join(directory, '.upload-' + crypto.randomUUID());
    try {
      fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
      fs.renameSync(tmp, documentPath(ref));
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  return ref;
}

export function originalBase64(ref) {
  return fs.readFileSync(documentPath(ref)).toString('base64');
}

export function originalUri(ability) {
  return 'relay://ability/' + encodeURIComponent(ability.id) + '/document';
}

export function originalMime(ref) {
  const types = { '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.md': 'text/markdown', '.markdown': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values' };
  return types[path.extname(ref.name).toLowerCase()] || 'application/octet-stream';
}

export function documentLink(value) {
  const input = String(value || '').trim();
  if (!input || input.length > 8192 || /[\u0000-\u001f\u007f]/.test(input)) return '';
  try {
    const url = new URL(input);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? input : '';
  } catch { return ''; }
}

export async function documentText(ref) {
  const file = documentPath(ref);
  const ext = path.extname(ref.name).toLowerCase();
  const options = { timeout: 10000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf8' };
  let text = '';
  try {
    if (['.md', '.markdown', '.txt', '.csv', '.tsv'].includes(ext)) {
      text = fs.readFileSync(file, 'utf8');
    } else if (ext === '.pdf') {
      text = (await run('pdftotext', ['-enc', 'UTF-8', file, '-'], options)).stdout;
    } else if (ext === '.docx') {
      const { stdout } = await run('unzip', ['-p', file, 'word/document.xml'], options);
      for (const m of stdout.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<\/w:p>|<w:(?:br|cr|tab)\b[^>]*\/>/g)) {
        if (m[1] === undefined) { text += m[0].startsWith('<w:tab') ? '\t' : '\n'; continue; }
        text += m[1].replace(/&(lt|gt|quot|apos|amp|#x[\da-f]+|#\d+);/gi, (entity, key) => {
          if (key[0] !== '#') return { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[key] ?? entity;
          const hex = key[1].toLowerCase() === 'x';
          const n = parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
          return n <= 0x10ffff ? String.fromCodePoint(n) : entity;
        });
        if (text.length >= textLimit) break;
      }
    }
  } catch { /* 原件始终保留，可从详情下载。 */ }
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n').trim().slice(0, textLimit);
}
