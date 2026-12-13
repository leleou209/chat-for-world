#!/usr/bin/env node
// chat for world · Version Scheme (0.000), Signed Release Manifest & Remote Updater E2E Suite
// Covers:
//   1. 0.000 4-digit internal vs 3-digit external version rules & CLI bump dry-runs
//   2. 7-target single-source-of-truth version sync guard
//   3. Ed25519 manifest signing, canonical verification, tamper & 4th-digit leak rejection
//   4. Privacy-first dual-source checkForUpdates (zero-network local guard, server mirror priority, tamper fallback, advisory-only guard)
//   5. Server worker.js /health, /version, POST/DELETE /admin/release-manifest live runtime checks
//   6. Desktop Electron, Mobile Vue & Android UpdateFileProvider/MainActivity static wiring

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const CFWVersion = require(path.join(ROOT, 'shared', 'version.js'));
const CFWUpdater = require(path.join(ROOT, 'shared', 'updater.js'));

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

function runCfw(args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'cfw.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
}

function signManifestWithKey(manifest, privateKey, keyId = 'test-key-v1') {
  const copy = { ...manifest, keyId, signature: '' };
  const bytes = CFWUpdater.canonicalManifestBytes(copy);
  copy.signature = crypto.sign(null, Buffer.from(bytes), privateKey).toString('base64');
  return copy;
}

console.log('=== test-version-and-updater ===');

// ── 1. 0.000 Version Scheme & Comparisons ────────────────────────────────────
await runTest('0.000 4-digit internal -> 3-digit external parsing & comparisons', () => {
  assert.equal(CFWUpdater.formatExternalVersion({ gen: 0, feature: 2, patch: 0, internal: 5 }), '0.20');
  assert.equal(CFWUpdater.formatInternalVersion({ gen: 0, feature: 2, patch: 0, internal: 5 }), '0.205');
  assert.equal(CFWUpdater.formatSemver({ gen: 0, feature: 2, patch: 0, internal: 5 }), '0.2.0');
  assert.equal(CFWUpdater.computeVersionCode({ gen: 0, feature: 2, patch: 0, internal: 5 }), 2005);

  // External comparison ignores 4th internal digit
  assert.equal(CFWUpdater.compareExternalVersions('0.20', '0.205'), 0);
  assert.equal(CFWUpdater.compareExternalVersions('0.20', '0.21'), -1);
  assert.equal(CFWUpdater.compareExternalVersions('0.29', '0.30'), -1);
  assert.equal(CFWUpdater.compareExternalVersions('0.99', '1.00'), -1);
  // Legacy SemVer compatibility
  assert.equal(CFWUpdater.compareExternalVersions('0.1.0', '0.20'), -1);
  assert.equal(CFWUpdater.compareExternalVersions('0.1.180', '0.20'), -1);
  // Internal comparison distinguishes 4th digit (including 4-part hotfix tag like v0.3.6.1)
  assert.equal(CFWUpdater.compareInternalVersions('0.200', '0.201'), -1);
  assert.equal(CFWUpdater.compareInternalVersions('0.203', '0.203'), 0);
  assert.equal(CFWUpdater.formatExternalVersion('v0.3.6.1'), '0.36');
  assert.equal(CFWUpdater.formatInternalVersion('v0.3.6.1'), '0.361');
  assert.equal(CFWUpdater.compareExternalVersions('0.36', 'v0.3.6.1'), 0);
  assert.equal(CFWUpdater.compareInternalVersions('0.360', 'v0.3.6.1'), -1);

  // Compatibility guard
  const okCompat = CFWUpdater.checkCompatibility({ external: '0.20', protocol: 2 }, { serverVersion: '0.20', protocolVersion: 2, minClientVersion: '0.10' });
  assert.equal(okCompat.compatible, true);
  const badCompat = CFWUpdater.checkCompatibility({ external: '0.10', protocol: 1 }, { serverVersion: '0.30', protocolVersion: 2, minClientVersion: '0.20' });
  assert.equal(badCompat.compatible, false);
  assert.equal(badCompat.belowMinClient, true);
  assert.equal(badCompat.protocolMismatch, true);
});

// ── 2. CLI version bump --dry-run & 7-target sync guard ──────────────────────
await runTest('cfw version bump --dry-run obeys 0.000 gen/feature/patch/internal rules', () => {
  const syncRes = runCfw(['sync', '--check']);
  assert.equal(syncRes.status, 0, `sync --check failed: ${syncRes.stderr || syncRes.stdout}`);

  const curExt = CFWVersion.external;
  const esc = s => s.replace('.', '\\.');
  const rInternal = runCfw(['version', 'bump', 'internal', '--dry-run']);
  assert.equal(rInternal.status, 0, rInternal.stderr || rInternal.stdout);
  assert.match(rInternal.stdout, new RegExp(`v${esc(curExt)} -> v${esc(curExt)} \\(unchanged externally\\)`));
  assert.match(rInternal.stdout, /versionCode\s*:\s*\d+\s*->\s*\d+/);

  if (CFWVersion.patch < 9) {
    const expPatch = `${CFWVersion.gen}.${CFWVersion.feature}${CFWVersion.patch + 1}`;
    const rPatch = runCfw(['version', 'bump', 'patch', '--dry-run']);
    assert.equal(rPatch.status, 0, rPatch.stderr || rPatch.stdout);
    assert.match(rPatch.stdout, new RegExp(`v${esc(curExt)} -> v${esc(expPatch)}`));
  }

  if (CFWVersion.feature < 9) {
    const expFeature = `${CFWVersion.gen}.${CFWVersion.feature + 1}0`;
    const rFeature = runCfw(['version', 'bump', 'feature', '--dry-run']);
    assert.equal(rFeature.status, 0, rFeature.stderr || rFeature.stdout);
    assert.match(rFeature.stdout, new RegExp(`v${esc(curExt)} -> v${esc(expFeature)}`));
  }

  const expGen = `${CFWVersion.gen + 1}.00`;
  const rGen = runCfw(['version', 'bump', 'gen', '--dry-run']);
  assert.equal(rGen.status, 0, rGen.stderr || rGen.stdout);
  assert.match(rGen.stdout, new RegExp(`v${esc(curExt)} -> v${esc(expGen)}`));
});

// ── 3. Ed25519 Manifest Signing, Verification & Tamper Rejection ─────────────
await runTest('Ed25519 manifest verification passes valid signatures and rejects tampering/4th-digit leaks', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubX = publicKey.export({ format: 'jwk' }).x;
  const pubSpkiB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');

  const baseManifest = {
    schema: CFWUpdater.MANIFEST_SCHEMA,
    version: '0.21',
    semver: '0.2.1',
    protocol: 2,
    minClientVersion: '0.10',
    channel: 'stable',
    publishedAt: '2026-12-01T00:00:00.000Z',
    notes: { 'zh-CN': '安全更新', en: 'Security update' },
    assets: {
      'android-apk': {
        fileName: 'chat-for-world-0.21.apk',
        size: 1850000,
        sha256: 'a'.repeat(64),
        url: 'https://github.com/leleou209/chat-for-world/releases/download/v0.21/chat-for-world-0.21.apk'
      }
    }
  };

  const signed = signManifestWithKey(baseManifest, privateKey);
  const ok = await CFWUpdater.verifyManifestSignature(signed, { publicKeyX: pubX, publicKeySpkiB64: pubSpkiB64 });
  assert.equal(ok.verified, true);

  // Tamper asset SHA-256 -> MUST FAIL
  const tamperedSha = JSON.parse(JSON.stringify(signed));
  tamperedSha.assets['android-apk'].sha256 = 'b'.repeat(64);
  const badSha = await CFWUpdater.verifyManifestSignature(tamperedSha, { publicKeyX: pubX });
  assert.equal(badSha.verified, false);
  assert.equal(badSha.reason, 'signature_mismatch');

  // Tamper notes -> MUST FAIL
  const tamperedNotes = JSON.parse(JSON.stringify(signed));
  tamperedNotes.notes.en = 'Injected text';
  assert.equal((await CFWUpdater.verifyManifestSignature(tamperedNotes, { publicKeyX: pubX })).verified, false);

  // Leaked 4th internal digit in manifest.version -> MUST FAIL
  const leaked4th = signManifestWithKey({ ...baseManifest, version: '0.213' }, privateKey);
  const bad4th = await CFWUpdater.verifyManifestSignature(leaked4th, { publicKeyX: pubX });
  assert.equal(bad4th.verified, false);
  assert.equal(bad4th.reason, 'invalid_external_version');

  // Wrong public key -> MUST FAIL
  const wrongKey = crypto.generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }).x;
  assert.equal((await CFWUpdater.verifyManifestSignature(signed, { publicKeyX: wrongKey })).verified, false);
});

// ── 4. Privacy-First Dual-Source checkForUpdates ─────────────────────────────
await runTest('checkForUpdates enforces local privacy guard, GitHub-first priority, stale-mirror guard & server fallback', async () => {
  // Pure local mode (allowNetwork: false) -> ZERO network calls
  let calls = 0;
  const skipped = await CFWUpdater.checkForUpdates({
    currentVersion: '0.20',
    allowNetwork: false,
    fetchJson: async () => { calls++; return {}; }
  });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, 'local_privacy_guard');
  assert.equal(calls, 0);

  // Default GitHub-first: signed GitHub release-manifest.json succeeds BEFORE server mirror is ever called
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubX = publicKey.export({ format: 'jwk' }).x;
  const goodManifest = signManifestWithKey({
    schema: CFWUpdater.MANIFEST_SCHEMA,
    version: '0.31',
    semver: '0.3.1',
    protocol: 2,
    minClientVersion: '0.10',
    channel: 'stable',
    publishedAt: '2026-12-01T00:00:00.000Z',
    notes: { 'zh-CN': '官方更新', en: 'Official update' },
    assets: {
      'win-setup': {
        fileName: 'chat-for-world-setup-0.3.1.exe',
        size: 50000000,
        sha256: 'c'.repeat(64),
        url: 'https://example.com/chat-for-world-setup-0.3.1.exe'
      }
    }
  }, privateKey);

  const visitedGh = [];
  const resGhFirst = await CFWUpdater.checkForUpdates({
    currentVersion: '0.30',
    platform: 'win-setup',
    serverUrls: ['https://cfw-sg.example.com'],
    publicKeyX: pubX,
    fetchJson: async (url) => {
      visitedGh.push(url);
      if (url.endsWith('/release-manifest.json')) {
        return goodManifest;
      }
      throw new Error('should_not_hit_server_when_github_verified');
    }
  });
  assert.equal(resGhFirst.ok, true);
  assert.equal(resGhFirst.verified, true);
  assert.equal(resGhFirst.source, 'github-release-manifest');
  assert.equal(resGhFirst.hasUpdate, true);
  assert.equal(resGhFirst.latestVersion, '0.31');
  assert.equal(resGhFirst.asset.sha256, 'c'.repeat(64));
  assert.equal(visitedGh.length, 1);
  assert.ok(visitedGh[0].includes('github.com/'));

  // When GitHub is unreachable, automatically falls back to verified server mirror!
  const visitedFallback = [];
  const resServerFallback = await CFWUpdater.checkForUpdates({
    currentVersion: '0.30',
    platform: 'win-setup',
    serverUrls: ['https://cfw-sg.example.com'],
    publicKeyX: pubX,
    fetchJson: async (url) => {
      visitedFallback.push(url);
      if (url.includes('github.com')) throw new Error('network_timeout');
      if (url === 'https://cfw-sg.example.com/version') {
        return { ok: true, version: '0.31', protocol: 2, minClientVersion: '0.10', releaseManifest: goodManifest };
      }
      throw new Error('unexpected');
    }
  });
  assert.equal(resServerFallback.ok, true);
  assert.equal(resServerFallback.verified, true);
  assert.equal(resServerFallback.source, 'server-0');
  assert.equal(resServerFallback.latestVersion, '0.31');
  assert.ok(visitedFallback[0].includes('github.com/'));
  assert.equal(visitedFallback[visitedFallback.length - 1], 'https://cfw-sg.example.com/version');

  // Stale server mirror (v0.20) MUST NOT shadow newer GitHub API release (v0.30)
  const staleServerManifest = signManifestWithKey({ ...goodManifest, version: '0.20', semver: '0.2.0' }, privateKey);
  const resNoShadow = await CFWUpdater.checkForUpdates({
    currentVersion: '0.20',
    platform: 'android-apk',
    serverUrls: ['https://stale-mirror.example.com'],
    publicKeyX: pubX,
    fetchJson: async (url) => {
      if (url.endsWith('/release-manifest.json')) throw new Error('HTTP 404');
      if (url.includes('api.github.com')) {
        return { tag_name: 'v0.30', html_url: 'https://github.com/leleou209/chat-for-world/releases/tag/v0.30', body: 'v0.30 notes' };
      }
      if (url === 'https://stale-mirror.example.com/version') {
        return { ok: true, version: '0.20', releaseManifest: staleServerManifest };
      }
      throw new Error('unexpected');
    }
  });
  assert.equal(resNoShadow.ok, true);
  assert.equal(resNoShadow.source, 'github-api');
  assert.equal(resNoShadow.advisoryOnly, true);
  assert.equal(resNoShadow.hasUpdate, true);
  assert.equal(resNoShadow.latestVersion, '0.30');

  // Explicit server-first mode: tampered server mirror is rejected and falls back to verified GitHub manifest!
  const tampered = JSON.parse(JSON.stringify(goodManifest));
  tampered.assets['win-setup'].url = 'https://evil.example.com/trojan.exe';
  const resFallback = await CFWUpdater.checkForUpdates({
    currentVersion: '0.30',
    platform: 'win-setup',
    sourcePreference: 'server-first',
    serverUrls: ['https://compromised.example.com'],
    publicKeyX: pubX,
    fetchJson: async (url) => {
      if (url.includes('compromised.example.com')) {
        return { ok: true, version: '0.31', releaseManifest: tampered };
      }
      if (url.endsWith('/release-manifest.json')) {
        return goodManifest;
      }
      throw new Error('unexpected');
    }
  });
  assert.equal(resFallback.ok, true);
  assert.equal(resFallback.verified, true);
  assert.equal(resFallback.source, 'github-release-manifest');
  assert.equal(resFallback.asset.url, 'https://example.com/chat-for-world-setup-0.3.1.exe');

  // Mainland-China fallback: when release-manifest.json asset redirect is blocked/timed out,
  // api.github.com release body with valid embedded Ed25519 manifest MUST verify cleanly!
  const embeddedTag = CFWUpdater.encodeEmbeddedManifestTag(goodManifest);
  const resCnEmbedded = await CFWUpdater.checkForUpdates({
    currentVersion: '0.30',
    platform: 'win-setup',
    publicKeyX: pubX,
    fetchJson: async (url) => {
      if (url.endsWith('/release-manifest.json')) throw new Error('ETIMEDOUT');
      if (url.includes('api.github.com')) {
        return {
          tag_name: 'v0.31',
          html_url: 'https://github.com/leleou209/chat-for-world/releases/tag/v0.31',
          body: 'Release v0.31 notes\n\n' + embeddedTag
        };
      }
      throw new Error('unexpected');
    }
  });
  assert.equal(resCnEmbedded.ok, true);
  assert.equal(resCnEmbedded.verified, true);
  assert.equal(resCnEmbedded.advisoryOnly, false);
  assert.equal(resCnEmbedded.source, 'github-api-embedded-manifest');
  assert.equal(resCnEmbedded.latestVersion, '0.31');
  assert.equal(resCnEmbedded.asset.sha256, 'c'.repeat(64));

  // Tampered embedded manifest in GitHub API body MUST be rejected and fall back to advisoryOnly!
  const tamperedTag = CFWUpdater.encodeEmbeddedManifestTag(tampered);
  const resCnTampered = await CFWUpdater.checkForUpdates({
    currentVersion: '0.30',
    platform: 'win-setup',
    publicKeyX: pubX,
    fetchJson: async (url) => {
      if (url.endsWith('/release-manifest.json')) throw new Error('ETIMEDOUT');
      if (url.includes('api.github.com')) {
        return {
          tag_name: 'v0.31',
          html_url: 'https://github.com/leleou209/chat-for-world/releases/tag/v0.31',
          body: 'Tampered release\n\n' + tamperedTag
        };
      }
      throw new Error('unexpected');
    }
  });
  assert.equal(resCnTampered.ok, true);
  assert.equal(resCnTampered.verified, false);
  assert.equal(resCnTampered.advisoryOnly, true);
});

// ── 5. Live Server Worker /health, /version & /admin/release-manifest ────────
await runTest('server worker.js /health, /version & Ed25519-gated /admin/release-manifest work E2E', async () => {
  const { default: worker, AdminDO } = await import('../server/src/worker.js');
  const { SERVER_VERSION } = await import('../server/src/version.js');

  const store = new Map();
  const state = {
    storage: {
      get: async (k) => store.get(k),
      put: async (k, v) => { store.set(k, v); },
      delete: async (k) => store.delete(k),
      list: async () => new Map(store)
    }
  };
  const env = {
    NODE_ID: 'test-center',
    NODE_MODULES: 'center,federation',
    ADMIN_RESET_TOKEN: 'secret-admin-tok',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    ADMIN: {
      idFromName: (name) => name,
      get: () => ({ fetch: (req) => adminDo.fetch(req) })
    }
  };
  const adminDo = new AdminDO(state, env);

  // GET /health
  const hResp = await worker.fetch(new Request('http://local/health'), env);
  assert.equal(hResp.status, 200);
  const hJson = await hResp.json();
  assert.equal(hJson.serverVersion, SERVER_VERSION.external);
  assert.equal(hJson.protocolVersion, SERVER_VERSION.protocol);
  assert.equal(hJson.minClientVersion, SERVER_VERSION.minClientVersion);
  assert.equal(hJson.latestRelease, null);
  assert.equal(JSON.stringify(hJson).includes(CFWVersion.internalVersion), false, 'internal 4th digit must not leak in /health');

  // GET /version
  const vResp = await worker.fetch(new Request('http://local/version'), env);
  assert.equal(vResp.status, 200);
  const vJson = await vResp.json();
  assert.equal(vJson.ok, true);
  assert.equal(vJson.version, SERVER_VERSION.external);
  assert.equal(vJson.protocol, SERVER_VERSION.protocol);
  assert.equal(vJson.releaseManifest, null);

  // POST /admin/release-manifest without auth -> 401
  const unauthResp = await worker.fetch(new Request('http://local/admin/release-manifest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ schema: CFWUpdater.MANIFEST_SCHEMA })
  }), env);
  assert.equal(unauthResp.status, 401);

  // POST /admin/release-manifest with bogus signature -> 400 invalid_manifest_signature
  const badResp = await worker.fetch(new Request('http://local/admin/release-manifest', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'secret-admin-tok' },
    body: JSON.stringify({
      schema: CFWUpdater.MANIFEST_SCHEMA,
      version: '0.21',
      semver: '0.2.1',
      protocol: 2,
      minClientVersion: '0.10',
      channel: 'stable',
      publishedAt: '2026-12-01T00:00:00.000Z',
      notes: { 'zh-CN': 'bad', en: 'bad' },
      assets: {},
      signature: Buffer.alloc(64, 7).toString('base64')
    })
  }), env);
  assert.equal(badResp.status, 400);
  const badBody = await badResp.json();
  assert.equal(badBody.error, 'invalid_manifest_signature');

  // If offline release signing key exists on this developer machine, test full real-key upload & persistence!
  const keyFile = path.join(os.homedir(), '.cfw', 'release-signing-key.json');
  if (fs.existsSync(keyFile)) {
    const keyRec = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
    if (keyRec.publicKeyX === SERVER_VERSION.releasePublicKeyX && keyRec.privateKeyJwk) {
      const privKey = crypto.createPrivateKey({ key: keyRec.privateKeyJwk, format: 'jwk' });
      const realSigned = signManifestWithKey({
        schema: CFWUpdater.MANIFEST_SCHEMA,
        version: '0.21',
        semver: '0.2.1',
        protocol: 2,
        minClientVersion: '0.10',
        channel: 'stable',
        publishedAt: '2026-12-01T00:00:00.000Z',
        notes: { 'zh-CN': '真实签名测试', en: 'Real signed test' },
        assets: {}
      }, privKey, keyRec.keyId);

      const okPost = await worker.fetch(new Request('http://local/admin/release-manifest', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-token': 'secret-admin-tok' },
        body: JSON.stringify(realSigned)
      }), env);
      assert.equal(okPost.status, 200);
      const okPostJson = await okPost.json();
      assert.equal(okPostJson.ok, true);
      assert.equal(okPostJson.version, '0.21');

      const v2 = await (await worker.fetch(new Request('http://local/version'), env)).json();
      assert.equal(v2.releaseManifest.version, '0.21');
      const h2 = await (await worker.fetch(new Request('http://local/health'), env)).json();
      assert.equal(h2.latestRelease.version, '0.21');
      assert.equal(h2.latestRelease.verified, true);

      const delResp = await worker.fetch(new Request('http://local/admin/release-manifest', {
        method: 'DELETE',
        headers: { 'x-admin-token': 'secret-admin-tok' }
      }), env);
      assert.equal(delResp.status, 200);
      const v3 = await (await worker.fetch(new Request('http://local/version'), env)).json();
      assert.equal(v3.releaseManifest, null);
    }
  }
});

// ── 6. Desktop, Mobile & Android Static Wiring ───────────────────────────────
await runTest('Desktop, Mobile & Android wire version, updater & native install verification', () => {
  const mainJs = fs.readFileSync(path.join(ROOT, 'client', 'main.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(ROOT, 'client', 'preload.js'), 'utf8');
  const deskHtml = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'index.html'), 'utf8');
  const deskApp = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  assert.match(mainJs, /updater:download-and-verify/);
  assert.match(mainJs, /sha256_mismatch/);
  assert.match(preloadJs, /updater:\s*\{/);
  assert.match(deskHtml, /js\/version\.js/);
  assert.match(deskHtml, /js\/updater\.js/);
  assert.match(deskHtml, /id="btnCheckUpdates"/);
  assert.match(deskApp, /checkDesktopUpdates/);
  assert.match(deskApp, /checkServerVersionCompat/);

  const mobHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'index.html'), 'utf8');
  const mobApp = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const mobBundle = fs.readFileSync(path.join(ROOT, 'mobile', 'ui', 'f7-ui.js'), 'utf8');
  assert.match(mobHtml, /version\.js/);
  assert.match(mobHtml, /updater\.js/);
  assert.match(mobApp, /checkMobileUpdates/);
  assert.match(mobApp, /startMobileUpdateInstall/);
  assert.match(mobBundle, /about-updates/);

  const manifestXml = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const providerJava = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'chatforworld', 'mobile', 'UpdateFileProvider.java'), 'utf8');
  const activityJava = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'java', 'com', 'chatforworld', 'mobile', 'MainActivity.java'), 'utf8');
  assert.match(manifestXml, /REQUEST_INSTALL_PACKAGES/);
  assert.match(manifestXml, /\.UpdateFileProvider/);
  assert.match(providerJava, /application\/vnd\.android\.package-archive/);
  assert.match(activityJava, /downloadAndInstallApk/);
  assert.match(activityJava, /sha256_mismatch/);

  // macOS packaging, updater mac-dmg -> mac-zip fallback & non-blocking CI matrix (T5-07)
  const clientPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'client', 'package.json'), 'utf8'));
  assert.ok(clientPkg.scripts && clientPkg.scripts['dist:mac'], 'client/package.json must define dist:mac script');
  assert.ok(clientPkg.build && clientPkg.build.mac, 'client/package.json must define build.mac');
  const macTargets = (clientPkg.build.mac.target || []).map(t => (typeof t === 'string' ? t : t.target));
  assert.ok(macTargets.includes('dmg') && macTargets.includes('zip'), 'build.mac must target dmg and zip');
  assert.match(deskApp, /meta\.platform==='darwin'\?'mac-dmg'/);

  const macManifest = {
    version: '0.43',
    assets: {
      'mac-zip': {
        fileName: 'chat-for-world-mac-0.4.3-universal.zip',
        size: 80000000,
        sha256: 'd'.repeat(64),
        url: 'https://example.com/chat-for-world-mac-0.4.3-universal.zip'
      }
    }
  };
  const macPicked = CFWUpdater.selectPlatformAsset(macManifest, 'mac-dmg');
  assert.equal(macPicked && macPicked.key, 'mac-zip', 'mac-dmg must fall back to mac-zip when only zip exists');

  const rgSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'release-guard.mjs'), 'utf8');
  assert.match(rgSrc, /'mac-dmg'/);
  assert.match(rgSrc, /'mac-zip'/);

  const relYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(relYml, /build-desktop-macos:/);
  assert.match(relYml, /continue-on-error:\s*true/);
  assert.match(relYml, /needs\.build-desktop\.result == 'success'/);
});

// ── 7. 纯 JS Ed25519 验签兜底（老 Android WebView）──────────────────────
await runTest('Pure-JS Ed25519 verify accepts real signatures and rejects tampering', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubJwk = publicKey.export({ format: 'jwk' });
  const pub = new Uint8Array(Buffer.from(pubJwk.x, 'base64url'));
  const msg = new TextEncoder().encode('cfw-manifest-message-001');
  const sig = new Uint8Array(crypto.sign(null, msg, privateKey));
  assert.equal(sig.length, 64);

  assert.equal(await CFWUpdater.verifyEd25519PureJs(pub, msg, sig), true, '真实签名应通过');

  const badMsg = new Uint8Array(msg);
  badMsg[0] ^= 0x01;
  assert.equal(await CFWUpdater.verifyEd25519PureJs(pub, badMsg, sig), false, '篡改消息 1 bit 应拒绝');

  const badSig = new Uint8Array(sig);
  badSig[10] ^= 0x01;
  assert.equal(await CFWUpdater.verifyEd25519PureJs(pub, msg, badSig), false, '篡改签名 1 bit 应拒绝');

  const other = crypto.generateKeyPairSync('ed25519');
  const otherPub = new Uint8Array(Buffer.from(other.publicKey.export({ format: 'jwk' }).x, 'base64url'));
  assert.equal(await CFWUpdater.verifyEd25519PureJs(otherPub, msg, sig), false, '错误公钥应拒绝');

  // S >= L：构造 S = L（小端）应被拒
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  const sBytes = new Uint8Array(32);
  let tmp = L;
  for (let i = 0; i < 32; i++) { sBytes[i] = Number(tmp & 0xffn); tmp >>= 8n; }
  const malleable = new Uint8Array(sig);
  malleable.set(sBytes, 32);
  assert.equal(await CFWUpdater.verifyEd25519PureJs(pub, msg, malleable), false, 'S >= L 应拒绝（防延展性）');
});

await runTest('verifyManifestSignature falls back to pure-JS Ed25519 when WebCrypto Ed25519 unsupported', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubJwk = publicKey.export({ format: 'jwk' });
  const manifest = {
    schema: 'cfw-release-manifest/v1',
    version: '0.36',
    semver: '0.3.6',
    protocol: 2,
    minClientVersion: '0.10',
    channel: 'stable',
    publishedAt: '2026-12-02T00:00:00.000Z',
    notes: { 'zh-CN': '', en: '' },
    assets: { 'win-setup': { fileName: 'w.exe', size: 1, sha256: 'a'.repeat(64), url: 'https://example.com/w.exe' } }
  };
  const msg = CFWUpdater.canonicalManifestBytes(manifest);
  const sig = crypto.sign(null, msg, privateKey);
  manifest.signature = Buffer.from(sig).toString('base64');
  manifest.keyId = 'test-key';

  // 原生路径仍可用
  const nativeRes = await CFWUpdater.verifyManifestSignature(manifest, { publicKeyX: pubJwk.x });
  assert.equal(nativeRes.verified, true);

  // 模拟老 WebView：WebCrypto Ed25519 importKey 抛 NotSupportedError → 纯 JS 兜底
  const subtle = globalThis.crypto.subtle;
  const originalImportKey = subtle.importKey;
  subtle.importKey = async () => { throw new Error('NotSupportedError'); };
  try {
    const fallback = await CFWUpdater.verifyManifestSignature(manifest, { publicKeyX: pubJwk.x });
    assert.equal(fallback.verified, true, 'WebCrypto 不支持时应自动纯 JS 兜底');
    assert.equal(fallback.reason, 'ok_pure_js');

    const badManifest = { ...manifest, version: '0.37' };
    const bad = await CFWUpdater.verifyManifestSignature(badManifest, { publicKeyX: pubJwk.x });
    assert.equal(bad.verified, false, '篡改版本后纯 JS 兜底也必须拒绝');
  } finally {
    subtle.importKey = originalImportKey;
  }
});

console.log(`=== Result: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
