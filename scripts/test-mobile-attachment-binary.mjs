/* G1-F02/F03 移动附件二进制缓存 wiring 检查；不把源码检查当作真机或双设备通过。 */
import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const source = fs.readFileSync(path.join(root, 'mobile/app.js'), 'utf8');
const network = fs.readFileSync(path.join(root, 'mobile/net.js'), 'utf8');
const errors = [];
for (const marker of [
  "storage:'binary-v1'",
  'mobileDataUrlToBlob',
  'mobileBlobToDataUrl',
  'bytes:bytes.buffer',
  'byteLength:bytes.byteLength',
  "typeof item.bytes.byteLength==='number'",
  'preferBlob',
  "storage:'data-url-fallback'",
  'record.blob)record.dataUrl'
]) if (!source.includes(marker)) errors.push(`mobile/app.js: missing ${marker}`);
for (const marker of ['byteChunkSize', 'dataSource.slice', 'arrayBuffer()', 'bufToB64(new Uint8Array(buffer))']) if (!network.includes(marker)) errors.push(`mobile/net.js: missing ${marker}`);
if (/chunks\.put\(\{[^}]*\bpart\s*\}/s.test(source)) errors.push('mobile/app.js: new chunk records still persist the full Base64 part');
if (/objectStore\(['"]attachments['"]\).*put\(\{[^}]*\bdataUrl\s*[,}]/s.test(source)) errors.push('mobile/app.js: new attachment records still persist Data URL as primary value');
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementation: 'mobile/app.js',
  checks: ['IndexedDB chunks use ArrayBuffer', 'completed attachment uses Blob before UI Data URL conversion', 'legacy part/dataUrl records remain readable', 'explicit Data URL fallback when Blob is unavailable'],
  boundary: ['This is source wiring only; Android WebView storage quota, encryption at rest and large-file memory curves still require device evidence.', 'The network protocol remains Base64 at the envelope boundary until a streaming binary transport is introduced.']
}, null, 2));
