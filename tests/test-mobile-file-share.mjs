/* G3-A07 系统文件分享入口的 wiring 检查；不把浏览器 API 存在误报为真机通过。 */
import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const source = fs.readFileSync(path.join(root, 'mobile/app.js'), 'utf8');
const errors = [];
for (const marker of [
  'async function shareMobileAttachment',
  'navigator.share',
  'navigator.canShare',
  'new File([blob]',
  "data-action=\"share-file\"",
  "action==='share-file'",
  '文件尚未完整落盘'
]) if (!source.includes(marker)) errors.push(`mobile/app.js: missing ${marker}`);
if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  implementation: 'mobile/app.js',
  checks: ['local completed attachment exposes share action', 'Web Share API file payload', 'canShare capability check', 'cancel/error fallback message'],
  boundary: ['This is source wiring only; actual Android share sheet behavior and large-file memory use require a real device.', 'DownloadManager, runtime media permission and app-private file directory remain separate G3-A07 work.']
}, null, 2));
