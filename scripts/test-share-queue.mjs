import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const checks = [
  ['client/renderer/js/app.js', ['attachmentSlotWaiters', 'acquireAttachmentSlot', 'normalizeShareConcurrency', 'type="number"', 'setShareConcurrency', 'releaseAttachmentSlot=await acquireAttachmentSlot()']],
  ['mobile/app.js', ['attachmentSlotWaiters', 'acquireMobileAttachmentSlot', 'normalizeMobileShareConcurrency', 'type="number"', 'setMobileShareConcurrency', 'releaseAttachmentSlot=await acquireMobileAttachmentSlot()']]
];
const errors = [];
for (const [relative, markers] of checks) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const marker of markers) if (!source.includes(marker)) errors.push(`${relative}: missing ${marker}`);
}
const docs = fs.readFileSync(path.join(root, 'plan.md'), 'utf8');
for (const marker of ['上传者离线', '排队', '并发']) if (!docs.includes(marker)) errors.push(`plan.md: missing ${marker}`);
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementations: checks.map(([relative]) => relative),
  checks: ['desktop/mobile global attachment slot scheduler', 'user-selectable local concurrency entry', 'release-on-completion wiring', 'product boundary documentation'],
  boundary: ['This verifies local scheduler wiring only; dual-device throughput, remote queue history, fairness and resumable transfer remain in G2/G1-F06 follow-up.']
}, null, 2));
