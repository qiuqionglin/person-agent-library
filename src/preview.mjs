import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { documentPath } from './documents.mjs';
import { HttpError } from './util.mjs';

const pages = new Set(['pdf', 'docx', 'pptx', 'xlsx']);
const text = new Set(['txt', 'md', 'markdown', 'csv', 'tsv']);
const images = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const extension = (doc) => path.extname(doc.name).slice(1).toLowerCase();

export function previewKind(doc) {
  const ext = extension(doc);
  if (pages.has(ext)) return 'pages';
  if (Object.hasOwn(images, ext)) return 'image';
  return text.has(ext) ? 'text' : null;
}

function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function previewPage(doc, page) {
  const kind = previewKind(doc);
  if (!kind) throw new HttpError(415, '此格式可下载原件阅读');
  if (!Number.isInteger(page) || page < 1 || page > 999999) throw new HttpError(400, '页码无效');
  if (kind !== 'pages' && page !== 1) throw new HttpError(404, '超出文档页数');
  const file = documentPath(doc);
  if (kind === 'image') {
    const data = await fs.promises.readFile(file);
    const mime = imageFormat(data);
    if (!mime || mime !== images[extension(doc)]) throw new HttpError(422, '图片内容与文件格式不匹配');
    return { data, pages: 1, mime };
  }
  if (kind === 'text') {
    return { data: await fs.promises.readFile(file), pages: 1, mime: 'text/plain; charset=utf-8' };
  }
  const unavailable = () => new HttpError(503, '页面预览服务暂时不可用，请稍后重试或下载原件');
  return new Promise((resolve, reject) => {
    const request = http.request({
      socketPath: process.env.RELAY_PREVIEW_SOCKET || '/run/relay-preview/worker.sock',
      method: 'POST', path: '/page/' + extension(doc) + '/' + page,
      headers: { 'Content-Length': doc.size, 'Content-Type': 'application/octet-stream' },
      agent: false,
    }, async (response) => {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          size += chunk.length;
          if (size > 15 * 1024 * 1024) throw unavailable();
          chunks.push(chunk);
        }
        const data = Buffer.concat(chunks);
        if (response.statusCode !== 200) {
          const status = [400, 404, 422, 503, 504].includes(response.statusCode) ? response.statusCode : 503;
          throw new HttpError(status, data.toString('utf8', 0, 300));
        }
        const count = Number(response.headers['x-preview-pages']);
        if (!Number.isSafeInteger(count) || count < page || imageFormat(data) !== 'image/png') throw unavailable();
        resolve({ data, pages: count, mime: 'image/png' });
      } catch (err) { reject(err instanceof HttpError ? err : unavailable()); }
    });
    request.on('error', () => reject(unavailable()));
    request.setTimeout(65000, () => request.destroy());
    const stream = fs.createReadStream(file);
    stream.on('error', () => request.destroy());
    request.once('close', () => stream.destroy());
    stream.pipe(request);
  });
}
