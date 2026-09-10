import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const checks = [
  ['client/renderer/js/app.js', ['createAttachmentThumbnail', 'attachmentThumbnailData', 'thumbnail=await createAttachmentThumbnail', 'msg-thumb']],
  ['mobile/app.js', ['createMobileAttachmentThumbnail', 'mobileAttachmentThumbnailData', 'thumbnail=isImage?await createMobileAttachmentThumbnail', 'message-thumb']],
  ['client/renderer/js/net.js', ['validateAttachmentThumbnail', 'ATTACHMENT_THUMBNAIL_RE', 'const thumbnailError']],
  ['mobile/net.js', ['validateAttachmentThumbnail', 'ATTACHMENT_THUMBNAIL_RE', 'const thumbnailError']]
];
const errors = [];
for (const [relative, markers] of checks) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const marker of markers) if (!source.includes(marker)) errors.push(`${relative}: missing ${marker}`);
}
const protocol = fs.readFileSync(path.join(root, 'docs/protocol-schema.md'), 'utf8');
for (const marker of ['thumbnail', 'dataUrl', '180000']) if (!protocol.includes(marker)) errors.push(`docs/protocol-schema.md: missing ${marker}`);
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementations: checks.map(([relative]) => relative),
  checks: ['desktop/mobile thumbnail generation markers', 'bounded preview rendering marker', 'thumbnail metadata validation parity', 'protocol documentation'],
  boundary: ['This is a source-level/UI wiring check; real cross-device thumbnail delivery and replacement by original remain in G2.']
}, null, 2));
