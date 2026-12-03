// Archive an immutable document result through the same library/originals path as an upload.
import { createAbility, getAbility } from './library.mjs';
import { saveOriginal } from './documents.mjs';
import { workerTaskOutput } from './worker-jobs.mjs';
import { db } from './store.mjs';
import { sha256, assert } from './util.mjs';

export async function archiveWorkerOutput(deviceId, taskId) {
  // Verify the live device binding and the successful task before touching any asset.
  const output = await workerTaskOutput(deviceId, taskId);
  const id = 'artifact_' + sha256(JSON.stringify([deviceId, taskId])).slice(0, 32);
  const existing = getAbility(id, { includeDeleted: true });
  if (existing) {
    assert(!existing.deletedAt, 409, '已归档资料在回收站，请在能力库恢复。');
    assert(existing.kind === 'Resource' && existing.document?.sha256 === output.sha256,
      409, '已归档资料的原件发生变化，请检查现有资料。');
  }

  // No awaits between checking the stable ID and saving it. Concurrent requests converge.
  const bytes = Buffer.from(output.data_base64, 'base64');
  const document = saveOriginal(output.filename, output.data_base64, { sha256: output.sha256, size: bytes.length });
  if (existing) return { ability: existing, created: false };
  const isText = ['text/plain', 'text/csv', 'application/json'].includes(output.mime_type);
  const ability = createAbility({
    name: document.name, kind: 'Resource', document, enabled: false,
    desc: '从设备任务归档的原始文件。',
    source: 'relay://device-jobs/' + taskId + '/output',
    body: isText ? bytes.toString('utf8').slice(0, 400000) : '',
  }, id);
  db.flushSync();
  return { ability, created: true };
}
