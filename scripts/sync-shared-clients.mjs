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
  'updater.js'
];

const TARGET_DIRS = [
  path.join('client', 'renderer', 'js'),
  'mobile'
];

function readNormalized(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

const drifted = [];
const synced = [];

for (const fileName of SHARED_FILES) {
  const srcPath = path.join(rootDir, 'shared', fileName);
  if (!fs.existsSync(srcPath)) {
    console.error(`[sync-shared-clients] Missing source file: ${path.relative(rootDir, srcPath)}`);
    process.exit(1);
  }
  const srcContent = readNormalized(srcPath);

  for (const relDir of TARGET_DIRS) {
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
  console.log(`[sync-shared-clients] OK: all ${SHARED_FILES.length * TARGET_DIRS.length} synced client copies match shared/.`);
  process.exit(0);
}

for (const line of synced) {
  console.log(`[sync-shared-clients] Synced ${line}`);
}
