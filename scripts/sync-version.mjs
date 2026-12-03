#!/usr/bin/env node
// Single Source of Truth Version Propagator & Guard
// Reads root `version.json` (0.000 4-digit internal scheme -> 0.00 3-digit external scheme)
// and syncs / verifies:
//   - package.json, client/package.json, server/package.json, mobile-ui/package.json (semver)
//   - android/app/build.gradle (versionCode + external versionName)
//   - shared/version.js (UMD client/node module)
//   - server/src/version.js (Cloudflare-safe zero-node:* ESM module)
//
// Usage:
//   node scripts/sync-version.mjs          # propagate version.json to all 7 targets
//   node scripts/sync-version.mjs --check  # exit non-zero if any target drifts

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const checkOnly = process.argv.includes('--check');

export function loadVersionSpec(rootDir = ROOT) {
  const filePath = path.join(rootDir, 'version.json');
  if (!fs.existsSync(filePath)) {
    throw new Error('Missing root version.json');
  }
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const gen = Number(raw.gen);
  const feature = Number(raw.feature);
  const patch = Number(raw.patch);
  const internal = Number(raw.internal);
  if (![gen, feature, patch, internal].every(n => Number.isInteger(n) && n >= 0)) {
    throw new Error('version.json gen/feature/patch/internal must be non-negative integers');
  }
  if (feature > 9 || patch > 9) {
    throw new Error('version.json feature and patch must be 0..9 in 0.000 scheme');
  }
  if (internal > 99) {
    throw new Error('version.json internal must be 0..99');
  }

  const external = `${gen}.${feature}${patch}`;
  const internalVersion = internal <= 9 ? `${gen}.${feature}${patch}${internal}` : `${gen}.${feature}${patch}.${internal}`;
  const semver = `${gen}.${feature}.${patch}`;
  const versionCode = gen * 10000 + feature * 1000 + patch * 100 + internal;

  return {
    gen,
    feature,
    patch,
    internal,
    version: external,
    external,
    internalVersion,
    semver,
    versionCode,
    protocol: Number(raw.protocol) || 2,
    minClientVersion: String(raw.minClientVersion || '0.10'),
    channel: String(raw.channel || 'stable'),
    repo: String(raw.repo || 'leleou209/chat-for-world'),
    releaseKeyId: String(raw.releaseKeyId || 'cfw-release-v1'),
    releasePublicKeyX: String(raw.releasePublicKeyX || ''),
    releasePublicKeySpkiB64: String(raw.releasePublicKeySpkiB64 || ''),
    androidApplicationId: String(raw.androidApplicationId || 'com.chatforworld.mobile'),
    androidReleaseCertSha256: String(raw.androidReleaseCertSha256 || '').toLowerCase(),
    officialScoreboardUrl: String(raw.officialScoreboardUrl || '').trim().replace(/\/+$/, '')
  };
}

function renderSharedVersionJs(v) {
  return `// AUTO-GENERATED from root version.json by \`node scripts/sync-version.mjs\` — DO NOT EDIT BY HAND.
// Version scheme \`0.000\`:
//   - Digit 1 (gen)      : full generational overhaul
//   - Digit 2 (feature)  : version-level milestone improvement
//   - Digit 3 (patch)    : released minor update
//   - Digit 4 (internal) : internal issue-fix iteration (NEVER shown in external version)
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWVersion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  return Object.freeze({
    gen: ${v.gen},
    feature: ${v.feature},
    patch: ${v.patch},
    internal: ${v.internal},
    // External public version (3 digits: G.FP, omits internal 4th digit)
    version: ${JSON.stringify(v.external)},
    external: ${JSON.stringify(v.external)},
    // Internal diagnostic version (4 digits: G.FPI, internal use only)
    internalVersion: ${JSON.stringify(v.internalVersion)},
    // Strict SemVer mapping for npm / electron-builder
    semver: ${JSON.stringify(v.semver)},
    // Monotonic Android versionCode (gen*10000 + feature*1000 + patch*100 + internal)
    versionCode: ${v.versionCode},
    protocol: ${v.protocol},
    minClientVersion: ${JSON.stringify(v.minClientVersion)},
    channel: ${JSON.stringify(v.channel)},
    repo: ${JSON.stringify(v.repo)},
    releaseKeyId: ${JSON.stringify(v.releaseKeyId)},
    releasePublicKeyX: ${JSON.stringify(v.releasePublicKeyX)},
    releasePublicKeySpkiB64: ${JSON.stringify(v.releasePublicKeySpkiB64)},
    androidApplicationId: ${JSON.stringify(v.androidApplicationId)},
    androidReleaseCertSha256: ${JSON.stringify(v.androidReleaseCertSha256)},
    officialScoreboardUrl: ${JSON.stringify(v.officialScoreboardUrl)}
  });
});
`;
}

function renderServerVersionJs(v) {
  return `// AUTO-GENERATED from root version.json by \`node scripts/sync-version.mjs\` — DO NOT EDIT BY HAND.
// Cloudflare Workers & Linux Node dual-base safe (zero node:* imports).
// External API responses MUST expose \`version\` (${v.external}) only — NEVER leak the 4th internal digit publicly.

export const SERVER_VERSION = Object.freeze({
  version: ${JSON.stringify(v.external)},
  external: ${JSON.stringify(v.external)},
  semver: ${JSON.stringify(v.semver)},
  protocol: ${v.protocol},
  minClientVersion: ${JSON.stringify(v.minClientVersion)},
  channel: ${JSON.stringify(v.channel)},
  repo: ${JSON.stringify(v.repo)},
  releaseKeyId: ${JSON.stringify(v.releaseKeyId)},
  releasePublicKeyX: ${JSON.stringify(v.releasePublicKeyX)},
  releasePublicKeySpkiB64: ${JSON.stringify(v.releasePublicKeySpkiB64)}
});
`;
}

function normalizeEol(s) {
  return String(s).replace(/\r\n/g, '\n');
}

function updateJsonVersion(absPath, expectedSemver, check, drifted, synced) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
  const raw = fs.readFileSync(absPath, 'utf8');
  const obj = JSON.parse(raw);
  if (obj.version === expectedSemver) return;
  if (check) {
    drifted.push(`${rel} (expected "${expectedSemver}", got "${obj.version ?? '<missing>'}")`);
    return;
  }
  const hasVersion = Object.prototype.hasOwnProperty.call(obj, 'version');
  let nextRaw;
  if (hasVersion) {
    nextRaw = raw.replace(/"version"\s*:\s*"[^"]*"/, `"version": "${expectedSemver}"`);
  } else {
    nextRaw = raw.replace(/("name"\s*:\s*"[^"]*",?\r?\n)/, `$1  "version": "${expectedSemver}",\n`);
  }
  fs.writeFileSync(absPath, nextRaw, 'utf8');
  synced.push(`${rel} -> ${expectedSemver}`);
}

function updateAndroidGradle(absPath, v, check, drifted, synced) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
  const raw = fs.readFileSync(absPath, 'utf8');
  const codeMatch = raw.match(/versionCode\s+(\d+)/);
  const nameMatch = raw.match(/versionName\s+['"]([^'"]+)['"]/);
  const curCode = codeMatch ? Number(codeMatch[1]) : -1;
  const curName = nameMatch ? nameMatch[1] : '';
  if (curCode === v.versionCode && curName === v.external) return;
  if (check) {
    drifted.push(`${rel} (expected versionCode=${v.versionCode} versionName='${v.external}', got versionCode=${curCode} versionName='${curName}')`);
    return;
  }
  let next = raw
    .replace(/versionCode\s+\d+/, `versionCode ${v.versionCode}`)
    .replace(/versionName\s+['"][^'"]+['"]/, `versionName '${v.external}'`);
  fs.writeFileSync(absPath, next, 'utf8');
  synced.push(`${rel} -> versionName='${v.external}', versionCode=${v.versionCode}`);
}

function updateGeneratedFile(absPath, expectedContent, check, drifted, synced) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
  const normExpected = normalizeEol(expectedContent);
  const exists = fs.existsSync(absPath);
  const cur = exists ? normalizeEol(fs.readFileSync(absPath, 'utf8')) : null;
  if (cur === normExpected) return;
  if (check) {
    drifted.push(`${rel} (out of sync with version.json)`);
    return;
  }
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, normExpected, 'utf8');
  synced.push(`${rel} -> v${loadVersionSpec().external} (internal ${loadVersionSpec().internalVersion})`);
}

export function syncVersionAll({ check = false } = {}) {
  const v = loadVersionSpec(ROOT);
  const drifted = [];
  const synced = [];

  for (const relPkg of ['package.json', 'client/package.json', 'server/package.json', 'mobile-ui/package.json']) {
    const abs = path.join(ROOT, relPkg);
    if (fs.existsSync(abs)) {
      updateJsonVersion(abs, v.semver, check, drifted, synced);
    }
  }

  const gradlePath = path.join(ROOT, 'android/app/build.gradle');
  if (fs.existsSync(gradlePath)) {
    updateAndroidGradle(gradlePath, v, check, drifted, synced);
  }

  updateGeneratedFile(path.join(ROOT, 'shared/version.js'), renderSharedVersionJs(v), check, drifted, synced);
  updateGeneratedFile(path.join(ROOT, 'server/src/version.js'), renderServerVersionJs(v), check, drifted, synced);

  return { v, drifted, synced };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { v, drifted, synced } = syncVersionAll({ check: checkOnly });
  if (checkOnly) {
    if (drifted.length > 0) {
      console.error('[sync-version] Version drift detected against version.json:');
      for (const d of drifted) console.error(`  - ${d}`);
      console.error('Run `npm run sync` (or `node scripts/sync-version.mjs`) to align all targets.');
      process.exit(1);
    }
    console.log(`[sync-version] OK: all 7 targets match v${v.external} (internal ${v.internalVersion}, semver ${v.semver}, versionCode ${v.versionCode}).`);
    process.exit(0);
  }
  if (synced.length === 0) {
    console.log(`[sync-version] Already aligned at v${v.external} (internal ${v.internalVersion}, versionCode ${v.versionCode}).`);
  } else {
    for (const line of synced) console.log(`[sync-version] Synced ${line}`);
  }
}
