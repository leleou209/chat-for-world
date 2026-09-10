/* G1-F08 附件 envelope/schema 负向回归：在隔离 VM 中加载桌面和移动网络层的公开校验器。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadValidator(relativePath, globalName) {
  const context = {
    console,
    Promise,
    Date,
    Math,
    Array,
    Object,
    Number,
    String,
    Set,
    Uint8Array,
    ArrayBuffer,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    window: { addEventListener() {} },
    document: { visibilityState: 'visible', addEventListener() {} }
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8'), context, { filename: relativePath });
  const net = context.window[globalName];
  assert.equal(typeof net?.validateAttachmentMeta, 'function', `${relativePath} 未暴露附件元数据校验器`);
  assert.equal(typeof net?.validateAttachmentChunk, 'function', `${relativePath} 未暴露附件分块校验器`);
  return net;
}

const validators = [
  ['client/renderer/js/net.js', 'NET'],
  ['mobile/net.js', 'MobileNet']
].map(([path, name]) => ({ path, net: loadValidator(path, name) }));

const meta = {
  t: 'attachment',
  fileId: 'f:schema-regression01',
  kind: 'img',
  name: '测试.png',
  mime: 'image/png',
  size: 3,
  totalChunks: 1,
  chunkSize: 48000,
  sha256: 'a'.repeat(64),
  thumbnail: { mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==', size: 1, sha256: 'b'.repeat(64) },
  createdAt: Date.now()
};
const chunk = { t: 'attachment-chunk', fileId: meta.fileId, seq: 0, totalChunks: 1, part: 'YWJj' };

const invalidMetaCases = [
  ['fileId', { fileId: 'bad' }],
  ['kind', { kind: 'script' }],
  ['name', { name: '' }],
  ['mime', { mime: 'not a mime' }],
  ['size', { size: -1 }],
  ['totalChunks', { totalChunks: 0 }],
  ['chunkSize', { chunkSize: 0 }],
  ['sha256', { sha256: 'deadbeef' }],
  ['createdAt', { createdAt: -1 }],
  ['thumbnail type', { thumbnail: 'data:image/jpeg;base64,AA==' }],
  ['thumbnail data', { thumbnail: { mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,not base64!' } }],
  ['thumbnail size', { thumbnail: { mime: 'image/jpeg', size: 200001 } }]
];
const invalidChunkCases = [
  ['fileId', { fileId: 'bad' }],
  ['seq', { seq: 1 }],
  ['totalChunks mismatch', { totalChunks: 2 }],
  ['base64 alphabet', { part: 'not base64!' }],
  ['base64 padding', { part: 'A===' }],
  ['declared chunk size', { part: 'A'.repeat(meta.chunkSize + 4) }]
];

for (const { path, net } of validators) {
  assert.equal(net.validateAttachmentMeta(meta), null, `${path} 拒绝合法附件元数据`);
  assert.equal(net.validateAttachmentMeta({ ...meta, mime: 'image/*' }), null, `${path} 拒绝合法图片通配 MIME`);
  assert.equal(net.validateAttachmentChunk(chunk, meta), null, `${path} 拒绝合法附件分块`);
  for (const [name, change] of invalidMetaCases) {
    assert.notEqual(net.validateAttachmentMeta({ ...meta, ...change }), null, `${path} 未拒绝元数据 ${name}`);
  }
  for (const [name, change] of invalidChunkCases) {
    assert.notEqual(net.validateAttachmentChunk({ ...chunk, ...change }, meta), null, `${path} 未拒绝分块 ${name}`);
  }
}

assert.equal(validators[0].net.validateAttachmentMeta(meta), validators[1].net.validateAttachmentMeta(meta));
assert.equal(validators[0].net.validateAttachmentChunk(chunk, meta), validators[1].net.validateAttachmentChunk(chunk, meta));
console.log(JSON.stringify({
  ok: true,
  implementations: validators.map(item => item.path),
  validCases: ['metadata', 'image/* fallback MIME', 'thumbnail metadata', 'chunk'],
  rejectedMetadata: invalidMetaCases.map(([name]) => name),
  rejectedChunks: invalidChunkCases.map(([name]) => name),
  checks: ['fileId/kind/name/MIME', 'safe size and chunk bounds', 'SHA-256/time shape', 'thumbnail MIME/data/size', 'base64 alphabet/padding', 'desktop/mobile parity']
}, null, 2));
