#!/usr/bin/env node
// Sync shared client modules -> client/renderer/js/ & mobile/
// Usage:
//   node scripts/sync-shared-clients.mjs          # copy shared modules to Desktop & Mobile
//   node scripts/sync-shared-clients.mjs --check  # exit non-zero if any synced copy drifts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');

const SHARED_FILES = [
  'group-protocol.js',
  'mod-client.js',
  'invite-link.js',
  'qr-svg.js',
  'i18n.js',
  'markdown-lite.js',
  'version.js',
  'updater.js',
  'server-identity.js',
  'ml-kem-768.js',
  'double-ratchet.js',
  'e2ee-envelope.js',
  'outbox-queue.js',
  'multi-sync.js',
  'chat-media-perf.js',
  'chat-interactions.js',
  'voice-message.js',
  'chat-search-forward.js',
  'stickers.js'
];

// 仅桌面端使用的共享模块：mobile/ 不引用它们（mobile-ui 的 Vue 源直接 import shared/），
// 因此只校验 desktop 目标，不强行拷贝进 mobile/。
const DESKTOP_ONLY_FILES = ['ui-schema.js'];

const ALL_FILES = [...SHARED_FILES, ...DESKTOP_ONLY_FILES];
const MOBILE_SKIPPED = new Set(DESKTOP_ONLY_FILES);

const TARGET_DIRS = [
  path.join('client', 'renderer', 'js'),
  'mobile'
];

function readNormalized(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

const drifted = [];
const synced = [];

for (const fileName of ALL_FILES) {
  const srcPath = path.join(rootDir, 'shared', fileName);
  if (!fs.existsSync(srcPath)) {
    console.error(`[sync-shared-clients] Missing source file: ${path.relative(rootDir, srcPath)}`);
    process.exit(1);
  }
  const srcContent = readNormalized(srcPath);

  for (const relDir of TARGET_DIRS) {
    if (relDir === 'mobile' && MOBILE_SKIPPED.has(fileName)) continue;
    const destPath = path.join(rootDir, relDir, fileName);
    const relDest = path.relative(rootDir, destPath);
    const exists = fs.existsSync(destPath);
    const destContent = exists ? readNormalized(destPath) : null;

    if (checkOnly) {
      if (!exists || destContent !== srcContent) {
        drifted.push(relDest);
      }
    } else {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, srcContent, 'utf8');
      synced.push(`${path.relative(rootDir, srcPath)} -> ${relDest} (${Buffer.byteLength(srcContent, 'utf8')} bytes)`);
    }
  }
}

if (checkOnly) {
  if (drifted.length > 0) {
    console.error('[sync-shared-clients] Out of sync files detected:');
    for (const f of drifted) console.error(`  - ${f}`);
    console.error('Run `node scripts/sync-shared-clients.mjs` to update.');
    process.exit(1);
  }
  const expectedPairs = ALL_FILES.length * TARGET_DIRS.length - DESKTOP_ONLY_FILES.length;
  console.log(`[sync-shared-clients] OK: all ${expectedPairs} synced client copies match shared/.`);
  process.exit(0);
}

for (const line of synced) {
  console.log(`[sync-shared-clients] Synced ${line}`);
}
