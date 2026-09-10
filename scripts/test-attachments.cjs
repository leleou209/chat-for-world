/* G1 附件缓存可重复回归：不触碰真实 Electron userData 或生产数据。 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-attachments-'));
const electronMock = {
  app: { getPath: () => tempRoot },
  safeStorage: { isEncryptionAvailable: () => false }
};
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return electronMock;
  return originalLoad.call(this, request, parent, isMain);
};

function loadAttachments() {
  const modulePath = require.resolve('../client/attachments.js');
  delete require.cache[modulePath];
  return require(modulePath);
}
function expectThrows(fn, pattern) {
  assert.throws(fn, error => pattern.test(String(error && error.message)));
}

try {
  let attachments = loadAttachments();
  const source = Buffer.from('chat for world · attachment regression · 中文换行', 'utf8');
  const sourceUrl = 'data:text/plain;base64,' + source.toString('base64');
  const fileId = 'f:testattach01';
  const saved = attachments.saveDataUrl({ fileId, name: '回归.txt', mime: 'text/plain', dataUrl: sourceUrl });
  assert.equal(saved.ok, true);
  assert.equal(saved.size, source.length);
  assert.equal(saved.encrypted, false);
  const read = attachments.readDataUrl(fileId);
  assert.equal(read.ok, true);
  assert.equal(Buffer.from(read.dataUrl.split(',')[1], 'base64').toString('utf8'), source.toString('utf8'));

  const parts = [source.subarray(0, 11), source.subarray(11, 23), source.subarray(23)];
  const sha256 = crypto.createHash('sha256').update(source).digest('hex');
  const meta = { fileId: 'f:receive01', name: '接收回归.txt', mime: 'text/plain', size: source.length, sha256, totalChunks: parts.length, chunkSize: 12 };
  assert.equal(attachments.receiveBegin(meta).resumed, false);
  const encoded = parts.map(part => part.toString('base64'));
  assert.equal(attachments.receiveChunk({ ...meta, seq: 1, part: encoded[1] }).duplicate, false);

  // 重新加载模块，确认 incoming index 可以恢复，并且乱序/重复块保持幂等。
  attachments = loadAttachments();
  assert.deepEqual(attachments.receiveBegin(meta).received, [1]);
  assert.equal(attachments.receiveChunk({ ...meta, seq: 1, part: encoded[1] }).duplicate, true);
  assert.equal(attachments.receiveChunk({ ...meta, seq: 2, part: encoded[2] }).duplicate, false);
  assert.equal(attachments.receiveChunk({ ...meta, seq: 0, part: encoded[0] }).duplicate, false);
  assert.deepEqual(attachments.receiveProgress(meta.fileId).received, [0, 1, 2]);
  const finished = attachments.receiveFinish(meta.fileId);
  assert.equal(finished.ok, true);
  assert.equal(finished.sha256, sha256);
  assert.equal(attachments.readDataUrl(meta.fileId).ok, true);

  const missingMeta = { ...meta, fileId: 'f:missing01', totalChunks: 2, size: 2, sha256: crypto.createHash('sha256').update('ok').digest('hex') };
  attachments.receiveBegin(missingMeta);
  attachments.receiveChunk({ ...missingMeta, seq: 0, part: Buffer.from('o').toString('base64') });
  const missing = attachments.receiveFinish(missingMeta.fileId);
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.missing, [1]);
  assert.equal(attachments.receiveAbort(missingMeta.fileId).existed, true);
  assert.equal(attachments.receiveProgress(missingMeta.fileId).ok, false);

  expectThrows(() => attachments.receiveChunk({ ...meta, seq: 9, part: encoded[0] }), /task not found|invalid/);
  expectThrows(() => attachments.receiveBegin({ ...meta, fileId: 'bad' }), /invalid fileId/);
  assert.equal(attachments.remove(fileId).existed, true);
  assert.equal(attachments.readDataUrl(fileId).ok, false);
  console.log(JSON.stringify({
    ok: true,
    sourceBytes: source.length,
    chunks: parts.length,
    checks: ['save/read encrypted cache', 'restart resume', 'out-of-order chunks', 'duplicate chunk idempotency', 'SHA-256 finish', 'missing/abort path', 'input validation']
  }, null, 2));
} finally {
  Module._load = originalLoad;
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
