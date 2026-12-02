/* G1-F07 资源保护回归：确认产品不限制文件声明大小，但拒绝危险分块并保留接收内存保护。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load(relativePath, globalName) {
  const source = fs.readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');
  const context = {
    console, Promise, Date, Math, Array, Object, Number, String, Set,
    Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    crypto: globalThis.crypto,
    window: { addEventListener() {} },
    document: { visibilityState: 'visible', addEventListener() {} }
  };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: relativePath });
  return { source, net: context.window[globalName] };
}

const implementations = [
  load('client/renderer/js/net.js', 'NET'),
  load('mobile/net.js', 'MobileNet')
];
const meta = {
  t: 'attachment', fileId: 'f:resource-guard01', kind: 'file', name: 'large.bin', mime: 'application/octet-stream',
  size: Number.MAX_SAFE_INTEGER, totalChunks: 100000, chunkSize: 65536, sha256: 'a'.repeat(64), createdAt: Date.now()
};
const validChunk = { t: 'attachment-chunk', fileId: meta.fileId, seq: 0, totalChunks: meta.totalChunks, part: 'YWJj' };
for (const { source, net } of implementations) {
  assert.equal(typeof net?.validateAttachmentMeta, 'function', '附件元数据校验器缺失');
  assert.equal(typeof net?.validateAttachmentChunk, 'function', '附件分块校验器缺失');
  assert.equal(net.validateAttachmentMeta(meta), null, '不应把产品文件大小上限写入元数据校验');
  assert.equal(net.validateAttachmentChunk(validChunk, meta), null, '合法边界分块被拒绝');
  assert.notEqual(net.validateAttachmentChunk({ ...validChunk, part: 'A'.repeat(65537) }, meta), null, '未拒绝超出分块资源边界的输入');
  assert.match(source, /ATTACHMENT_MAX_BUFFER_CHARS\s*=\s*\d+\s*\*\s*1024\s*\*\s*1024/, '缺少接收内存保护阈值');
  assert.match(source, /bufferedChars\s*>\s*ATTACHMENT_MAX_BUFFER_CHARS/, '未执行接收内存保护');
  assert.match(source, /不是产品层文件大小上限|无持久化回退路径的接收端内存保护/, '资源保护边界未在源码说明');
}
console.log(JSON.stringify({
  ok: true,
  implementations: implementations.map(item => item.net === undefined ? 'missing' : 'loaded'),
  checks: ['Number.MAX_SAFE_INTEGER metadata is accepted', 'maximum protocol chunk count/size is accepted', 'oversized chunk is rejected', 'desktop/mobile receive memory guard present'],
  boundary: ['No product-level file size cap is introduced.', 'The memory threshold protects only non-persistent receive fallback; streaming/disk pressure and large-file performance remain device-level work.']
}, null, 2));
