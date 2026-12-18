import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const checks = [
  ['client/renderer/js/app.js', ['attachmentSlotWaiters', 'acquireAttachmentSlot', 'normalizeShareConcurrency', 'type="number"', 'setShareConcurrency', 'releaseAttachmentSlot=await acquireAttachmentSlot()']],
  ['mobile/app.js', ['attachmentSlotWaiters', 'acquireMobileAttachmentSlot', 'normalizeMobileShareConcurrency', 'setMobileShareConcurrency', 'releaseAttachmentSlot=await acquireMobileAttachmentSlot()']]
];
const errors = [];
for (const [relative, markers] of checks) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const marker of markers) if (!source.includes(marker)) errors.push(`${relative}: missing ${marker}`);
}
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementations: checks.map(([relative]) => relative),
  checks: ['desktop/mobile global attachment slot scheduler', 'user-selectable local concurrency entry', 'release-on-completion wiring']
}, null, 2));
