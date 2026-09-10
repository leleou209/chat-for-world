/* G1-F04 附件断点续传 wiring 检查；只验证协议接线，不把源码检查当作双设备通过。 */
import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const errors = [];
for (const file of ['client/renderer/js/net.js', 'mobile/net.js']) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  for (const marker of [
    'attachmentResumeWaiters',
    'attachmentResumeCache',
    'normalizeAttachmentResume',
    'announceAttachmentResume',
    'attachment-resume',
    'waitForAttachmentResume',
    'remoteResume',
    'received.has(seq)'
  ]) if (!source.includes(marker)) errors.push(`${file}: missing ${marker}`);
}
for (const [file, duplicateMarker, metaMarker] of [
  ['client/renderer/js/app.js', 'const existing=sessionFor', 'NET.noteAttachmentMeta'],
  ['mobile/app.js', 'const duplicate=', 'MobileNet.noteAttachmentMeta']
]) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const duplicateAt = source.indexOf(duplicateMarker), metaAt = source.indexOf(metaMarker, Math.max(0, source.indexOf("if(obj.t==='msg')") || source.indexOf("if(object.t==='msg')")));
  if (duplicateAt < 0 || metaAt < 0 || metaAt > duplicateAt) errors.push(`${file}: attachment metadata is not noted before duplicate message short-circuit`);
}
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementations: ['client/renderer/js/net.js', 'mobile/net.js'],
  checks: ['接收端回报已落盘分块', '发送端按序跳过已收分块', '未收到协商时超时回退全量发送', '旧客户端兼容'],
  boundary: ['This is source wiring only; disconnect/restart and dual-device throughput require real device evidence.', 'The server still relays ciphertext and does not store attachment chunks.']
}, null, 2));
