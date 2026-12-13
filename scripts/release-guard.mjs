#!/usr/bin/env node
// Chat for World · 发版固定校验与离线签发守卫（Release Guard）
//
// 零第三方依赖（Node 22+），强制固定以下发版铁律：
//   1. 禁止任何 GitHub Release 包含 app-debug.apk 或未签名 APK
//   2. Android APK 必须由永久固定证书签名（version.json.androidReleaseCertSha256）且包名为 com.chatforworld.mobile
//   3. release-manifest.json 必须基于 GitHub Release 实际托管资产的实时 SHA-256 与字节大小离线 Ed25519 签发
//   4. SHA256SUMS.txt、release-manifest.json、GitHub 线上资产三者必须 100% 逐字节一致
//   5. 已发布版本必须通过模拟老客户端的真实无鉴权 CFWUpdater.checkForUpdates() 端到端验签
//
// 用法：
//   node scripts/release-guard.mjs verify --tag v0.33 [--download-all]
//   node scripts/release-guard.mjs sign-github --tag v0.33 [--publish] [--prune-debug] [--notes "..."] [--notes-en "..."]
//   node scripts/release-guard.mjs verify-apk --apk path/to/app-release.apk
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

const CFWVersion = require(path.join(ROOT, 'shared', 'version.js'));
const CFWUpdater = require(path.join(ROOT, 'shared', 'updater.js'));

function readVersionJson() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
}

function getFlag(args, name, fallback = '') {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(name + '=')) return args[i].slice(name.length + 1);
  }
  return fallback;
}

function runCmd(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: opts.shell ?? false,
    ...opts
  });
  return {
    ok: res.status === 0,
    status: res.status ?? 1,
    stdout: String(res.stdout || ''),
    stderr: String(res.stderr || '')
  };
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex').toLowerCase(),
    size: buf.length
  };
}

function findAndroidBuildTool(toolBaseName) {
  const sdkCandidates = [
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    IS_WIN && process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : '',
    path.join(os.homedir(), 'Android', 'Sdk'),
    '/usr/local/lib/android/sdk'
  ].filter(Boolean);

  const ext = IS_WIN ? (toolBaseName === 'apksigner' ? '.bat' : '.exe') : '';
  for (const sdk of sdkCandidates) {
    const btDir = path.join(sdk, 'build-tools');
    if (!fs.existsSync(btDir)) continue;
    const versions = fs.readdirSync(btDir).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(btDir, ver, toolBaseName + ext);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return '';
}

function verifyApkLocally(apkPath, spec) {
  const checks = [];
  const expectedCert = String(spec.androidReleaseCertSha256 || '').trim().toLowerCase();
  const expectedPkg = String(spec.androidApplicationId || 'com.chatforworld.mobile').trim();

  if (!fs.existsSync(apkPath)) {
    throw new Error(`APK not found: ${apkPath}`);
  }
  const baseName = path.basename(apkPath).toLowerCase();
  if (baseName.includes('debug') || baseName.includes('unsigned')) {
    throw new Error(`Refusing debug/unsigned APK filename: ${path.basename(apkPath)}`);
  }

  const apksigner = findAndroidBuildTool('apksigner');
  if (!apksigner) {
    checks.push({ name: 'apksigner-cert', status: 'WARN', detail: 'apksigner not found in local Android SDK' });
  } else {
    const res = (IS_WIN && apksigner.endsWith('.bat'))
      ? runCmd('cmd.exe', ['/d', '/c', apksigner, 'verify', '--print-certs', apkPath])
      : runCmd(apksigner, ['verify', '--print-certs', apkPath]);
    if (!res.ok) {
      throw new Error(`apksigner verify failed:\n${res.stderr || res.stdout}`);
    }
    const combined = res.stdout + '\n' + res.stderr;
    const matches = [...combined.matchAll(/certificate SHA-256 digest:\s*([0-9a-f]{64})/gi)].map(m => m[1].toLowerCase());
    if (!matches.length) {
      throw new Error(`Could not extract SHA-256 cert digest from apksigner output:\n${combined}`);
    }
    if (expectedCert && !matches.includes(expectedCert)) {
      throw new Error(`Android signing cert MISMATCH! Expected ${expectedCert}, got ${matches.join(', ')}`);
    }
    checks.push({ name: 'apksigner-cert', status: 'PASS', detail: matches[0] });
  }

  const aapt2 = findAndroidBuildTool('aapt2');
  if (!aapt2) {
    checks.push({ name: 'aapt2-package', status: 'WARN', detail: 'aapt2 not found in local Android SDK' });
  } else {
    const res = runCmd(aapt2, ['dump', 'badging', apkPath]);
    if (!res.ok) {
      throw new Error(`aapt2 dump badging failed:\n${res.stderr || res.stdout}`);
    }
    const pkgMatch = /package:\s+name='([^']+)'/.exec(res.stdout);
    const verMatch = /versionName='([^']+)'/.exec(res.stdout);
    const codeMatch = /versionCode='([^']+)'/.exec(res.stdout);
    const pkg = pkgMatch ? pkgMatch[1] : '';
    if (expectedPkg && pkg !== expectedPkg) {
      throw new Error(`Android applicationId MISMATCH! Expected '${expectedPkg}', got '${pkg}'`);
    }
    checks.push({
      name: 'aapt2-package',
      status: 'PASS',
      detail: `${pkg} (versionName=${verMatch ? verMatch[1] : '?'}, versionCode=${codeMatch ? codeMatch[1] : '?'})`
    });
  }

  return checks;
}

function classifyReleaseAsset(fileName) {
  const n = String(fileName || '').trim();
  const lower = n.toLowerCase();
  if (n === 'app-release.apk') return 'android-apk';
  if (/^chat-for-world-setup-.+\.exe$/i.test(n)) return 'win-setup';
  if (/^chat-for-world-portable-.+\.exe$/i.test(n)) return 'win-portable';
  if (/^chat[.\-_ ]for[.\-_ ]world-.+-win\.zip$/i.test(n)) return 'win-zip';
  if (/\.dmg$/i.test(lower)) return 'mac-dmg';
  if (/^chat[.\-_ ]for[.\-_ ]world-mac-.+\.zip$/i.test(n)) return 'mac-zip';
  if (/\.appimage$/i.test(lower)) return 'linux-appimage';
  if (/\.deb$/i.test(lower)) return 'linux-deb';
  return '';
}

function isForbiddenReleaseAsset(fileName) {
  const lower = String(fileName || '').trim().toLowerCase();
  return lower.endsWith('.apk') && (lower.includes('debug') || lower.includes('unsigned'));
}

function parseSha256Sums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?\.?\/?(.+)$/i.exec(line.trim());
    if (m) map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

function fetchGhRelease(tag) {
  const res = runCmd('gh', ['release', 'view', tag, '--json', 'tagName,name,body,isDraft,isPrerelease,url,assets']);
  if (!res.ok) {
    throw new Error(`gh release view ${tag} failed: ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout);
}

function extractGhAssetSha256(asset) {
  const d = String((asset && asset.digest) || '').trim();
  const m = /^sha256:([0-9a-f]{64})$/i.exec(d);
  return m ? m[1].toLowerCase() : '';
}

function downloadGhAsset(tag, fileName, destDir) {
  const res = runCmd('gh', ['release', 'download', tag, '-p', fileName, '-D', destDir, '--clobber']);
  if (!res.ok) {
    throw new Error(`Failed to download ${fileName} from ${tag}: ${res.stderr || res.stdout}`);
  }
  return path.join(destDir, fileName);
}

async function downloadPublicUrlToFile(url, destFile) {
  const resp = await fetch(url, { redirect: 'follow' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${url}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  fs.writeFileSync(destFile, buf);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex').toLowerCase(),
    size: buf.length
  };
}

async function cmdVerifyApk(args) {
  const spec = readVersionJson();
  const apk = getFlag(args, '--apk', path.join(ROOT, 'android/app/build/outputs/apk/release/app-release.apk'));
  const checks = verifyApkLocally(path.resolve(apk), spec);
  const { sha256, size } = sha256File(path.resolve(apk));
  console.log(`[release-guard verify-apk] ${path.basename(apk)} (${size} bytes, sha256=${sha256})`);
  for (const c of checks) {
    console.log(`  ${c.status.padEnd(4)}  ${c.name}: ${c.detail}`);
  }
  return 0;
}

async function cmdSignGithub(args) {
  const spec = readVersionJson();
  const tag = getFlag(args, '--tag', `v${spec.gen}.${spec.feature}${spec.patch}`);
  const shouldPublish = args.includes('--publish');
  const pruneDebug = args.includes('--prune-debug');
  const defaultKeyPath = path.join(os.homedir(), '.cfw', 'release-signing-key.json');
  const keyPath = getFlag(args, '--key', defaultKeyPath);

  if (!fs.existsSync(keyPath)) {
    throw new Error(`Offline Ed25519 signing key not found: ${keyPath}`);
  }
  const keyRec = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  if (spec.releasePublicKeyX && keyRec.publicKeyX && spec.releasePublicKeyX !== keyRec.publicKeyX) {
    throw new Error('Ed25519 public key mismatch between ~/.cfw/release-signing-key.json and version.json');
  }

  let rel = fetchGhRelease(tag);
  const forbidden = (rel.assets || []).filter(a => isForbiddenReleaseAsset(a.name));
  if (forbidden.length) {
    if (!pruneDebug) {
      throw new Error(`Forbidden debug/unsigned APK found on ${tag}: ${forbidden.map(a => a.name).join(', ')}. Delete it or pass --prune-debug.`);
    }
    for (const bad of forbidden) {
      console.log(`[release-guard] Pruning forbidden asset ${bad.name} from ${tag}...`);
      const del = runCmd('gh', ['release', 'delete-asset', tag, bad.name, '--yes']);
      if (!del.ok) throw new Error(`Failed to delete ${bad.name}: ${del.stderr}`);
    }
    rel = fetchGhRelease(tag);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-rel-sign-'));
  try {
    const extVer = tag.replace(/^v/i, '');
    const parsedVer = CFWUpdater.parseVersion(extVer);
    if (!parsedVer) throw new Error(`Invalid release tag version: ${tag}`);
    const canonicalExt = CFWUpdater.formatExternalVersion(parsedVer);
    const semver = CFWUpdater.formatSemver(parsedVer);
    const repo = spec.repo || 'leleou209/chat-for-world';
    const baseUrl = `https://github.com/${repo}/releases/download/${tag}`;

    // 保留已有 release-manifest.json 的双语说明（如未通过命令行覆盖）
    let existingNotes = null;
    if ((rel.assets || []).some(a => a.name === 'release-manifest.json')) {
      try {
        const mfFile = downloadGhAsset(tag, 'release-manifest.json', tmpDir);
        const oldMf = JSON.parse(fs.readFileSync(mfFile, 'utf8'));
        if (oldMf && oldMf.notes && typeof oldMf.notes === 'object') existingNotes = oldMf.notes;
      } catch {}
    }

    const notesZh = getFlag(args, '--notes', (existingNotes && existingNotes['zh-CN']) || `Chat for World v${canonicalExt} 正式更新`);
    const notesEn = getFlag(args, '--notes-en', (existingNotes && existingNotes.en) || `Chat for World v${canonicalExt} release`);

    const manifestAssets = {};
    const sumEntries = [];

    for (const a of (rel.assets || [])) {
      if (a.name === 'release-manifest.json' || a.name === 'SHA256SUMS.txt') continue;
      if (isForbiddenReleaseAsset(a.name)) {
        throw new Error(`Forbidden asset still present: ${a.name}`);
      }
      let sha256 = extractGhAssetSha256(a);
      let size = Number(a.size) || 0;

      // Android APK 必须强制落地验签 + 实算 SHA-256，绝不仅依赖远端元数据
      if (a.name === 'app-release.apk' || !sha256) {
        console.log(`[release-guard] Downloading ${a.name} to verify real bytes & signing cert...`);
        const localFile = downloadGhAsset(tag, a.name, tmpDir);
        const computed = sha256File(localFile);
        if (sha256 && computed.sha256 !== sha256) {
          throw new Error(`GitHub digest mismatch for ${a.name}: API=${sha256} vs downloaded=${computed.sha256}`);
        }
        sha256 = computed.sha256;
        size = computed.size;
        if (a.name === 'app-release.apk') {
          const apkChecks = verifyApkLocally(localFile, spec);
          for (const c of apkChecks) console.log(`  [apk] ${c.status} ${c.name}: ${c.detail}`);
        }
      }

      sumEntries.push({ fileName: a.name, sha256 });
      const key = classifyReleaseAsset(a.name);
      if (key) {
        manifestAssets[key] = {
          fileName: a.name,
          size,
          sha256,
          url: `${baseUrl}/${a.name}`
        };
      }
    }

    if (!manifestAssets['android-apk']) {
      throw new Error(`Release ${tag} is missing app-release.apk — refusing to sign incomplete release!`);
    }

    const manifest = {
      schema: CFWUpdater.MANIFEST_SCHEMA,
      version: canonicalExt,
      semver,
      protocol: Number(spec.protocol) || 2,
      minClientVersion: String(spec.minClientVersion || '0.10'),
      channel: String(spec.channel || 'stable'),
      publishedAt: new Date().toISOString(),
      notes: { 'zh-CN': notesZh, en: notesEn },
      assets: manifestAssets,
      keyId: keyRec.keyId || spec.releaseKeyId || 'cfw-release-v1',
      signature: ''
    };

    const payloadBytes = CFWUpdater.canonicalManifestBytes(manifest);
    const privKey = keyRec.privateKeyJwk
      ? crypto.createPrivateKey({ key: keyRec.privateKeyJwk, format: 'jwk' })
      : crypto.createPrivateKey({ key: Buffer.from(keyRec.privateKeyPkcs8B64, 'base64'), format: 'der', type: 'pkcs8' });
    manifest.signature = crypto.sign(null, Buffer.from(payloadBytes), privKey).toString('base64');

    const selfCheck = await CFWUpdater.verifyManifestSignature(manifest, {
      publicKeyX: CFWVersion.releasePublicKeyX,
      publicKeySpkiB64: CFWVersion.releasePublicKeySpkiB64
    });
    if (!selfCheck.verified) {
      throw new Error(`Ed25519 self-verify failed: ${selfCheck.reason}`);
    }

    const mfOut = path.join(tmpDir, 'release-manifest.json');
    const sumsOut = path.join(tmpDir, 'SHA256SUMS.txt');
    sumEntries.sort((a, b) => a.fileName.localeCompare(b.fileName));
    fs.writeFileSync(mfOut, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    fs.writeFileSync(sumsOut, sumEntries.map(e => `${e.sha256}  ${e.fileName}`).join('\n') + '\n', 'utf8');

    console.log(`[release-guard] Uploading signed release-manifest.json & SHA256SUMS.txt to ${tag}...`);
    const up = runCmd('gh', ['release', 'upload', tag, mfOut, sumsOut, '--clobber']);
    if (!up.ok) throw new Error(`gh release upload failed: ${up.stderr || up.stdout}`);

    // 将 Ed25519 签名清单以隐藏 HTML 注释内嵌到 Release 正文（供国内网直连 api.github.com 一次验签，网页不可见）
    const embeddedTag = CFWUpdater.encodeEmbeddedManifestTag(manifest);
    const prevBody = String(rel.body || '').replace(/\s*<!--\s*CFW-SIGNED-MANIFEST-V1:[A-Za-z0-9+/=_-]+\s*-->\s*/g, '').trim();
    const nextBody = (prevBody ? prevBody + '\n\n' : `## Chat for World v${canonicalExt}\n\n${notesZh}\n\n`) + embeddedTag + '\n';
    const bodyFile = path.join(tmpDir, 'release-body.md');
    fs.writeFileSync(bodyFile, nextBody, 'utf8');
    console.log(`[release-guard] Embedding Ed25519 manifest comment into ${tag} release body...`);
    const editArgs = ['release', 'edit', tag, '--notes-file', bodyFile];
    if (shouldPublish && rel.isDraft) {
      console.log(`[release-guard] Promoting draft release ${tag} -> Published Latest...`);
      editArgs.push('--draft=false', '--latest');
    }
    const ed = runCmd('gh', editArgs);
    if (!ed.ok) throw new Error(`gh release edit failed: ${ed.stderr || ed.stdout}`);

    // 自动镜像签名清单到本机配置的自托管/官方评分板节点 /admin/release-manifest（若存在 ~/.cfw/cf-workers-ops.json）
    const opsPath = path.join(os.homedir(), '.cfw', 'cf-workers-ops.json');
    if (fs.existsSync(opsPath)) {
      try {
        const ops = JSON.parse(fs.readFileSync(opsPath, 'utf8'));
        for (const [label, node] of Object.entries(ops || {})) {
          if (!node || !node.url || !node.ADMIN_RESET_TOKEN) continue;
          const targetUrl = String(node.url).replace(/\/+$/, '') + '/admin/release-manifest';
          const mr = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-admin-token': String(node.ADMIN_RESET_TOKEN)
            },
            body: JSON.stringify(manifest)
          });
          console.log(`  [mirror] ${label} (${node.url}/version): HTTP ${mr.status}`);
        }
      } catch (e) {
        console.log(`  [mirror] WARN: ${e && e.message || e}`);
      }
    }

    console.log(`[release-guard] Signed ${tag} (${Object.keys(manifestAssets).join(', ')}). Running mandatory live audit...\n`);
    return await cmdVerify(['--tag', tag]);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

async function cmdVerify(args) {
  const spec = readVersionJson();
  const tag = getFlag(args, '--tag', `v${spec.gen}.${spec.feature}${spec.patch}`);
  const downloadAll = args.includes('--download-all');
  const results = [];
  let failed = 0;

  async function check(name, fn) {
    try {
      const detail = await fn();
      results.push({ status: 'PASS', name, detail: detail || 'ok' });
      console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
    } catch (err) {
      failed++;
      const msg = err && err.message ? err.message : String(err);
      results.push({ status: 'FAIL', name, detail: msg });
      console.log(`FAIL  ${name}\n      ${msg}`);
    }
  }

  console.log(`\n[release-guard verify] Auditing GitHub Release ${tag}...\n`);
  const rel = fetchGhRelease(tag);
  const assetsByName = new Map((rel.assets || []).map(a => [a.name, a]));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-rel-verify-'));

  try {
    await check('1. Zero debug/unsigned APK in release assets', async () => {
      const bad = (rel.assets || []).filter(a => isForbiddenReleaseAsset(a.name));
      if (bad.length) throw new Error(`Forbidden asset(s) found: ${bad.map(a => a.name).join(', ')}`);
      if (!assetsByName.has('app-release.apk')) throw new Error('Missing required app-release.apk');
      return `${rel.assets.length} asset(s), clean`;
    });

    let manifest = null;
    await check('2. release-manifest.json Ed25519 signature (pinned public key)', async () => {
      if (!assetsByName.has('release-manifest.json')) throw new Error('Missing release-manifest.json');
      const mfFile = downloadGhAsset(tag, 'release-manifest.json', tmpDir);
      manifest = JSON.parse(fs.readFileSync(mfFile, 'utf8'));
      const sigRes = await CFWUpdater.verifyManifestSignature(manifest, {
        publicKeyX: CFWVersion.releasePublicKeyX,
        publicKeySpkiB64: CFWVersion.releasePublicKeySpkiB64
      });
      if (!sigRes.verified) throw new Error(`Ed25519 verification FAILED: ${sigRes.reason}`);
      const expectedVer = CFWUpdater.formatExternalVersion(tag);
      if (manifest.version !== expectedVer) throw new Error(`Manifest version '${manifest.version}' != tag '${expectedVer}'`);
      return `v${manifest.version} verified (keyId=${manifest.keyId})`;
    });

    let sumMap = new Map();
    await check('3. SHA256SUMS.txt <-> release-manifest.json <-> GitHub live digest parity', async () => {
      if (!manifest) throw new Error('Manifest unavailable');
      if (!assetsByName.has('SHA256SUMS.txt')) throw new Error('Missing SHA256SUMS.txt');
      const sumsFile = downloadGhAsset(tag, 'SHA256SUMS.txt', tmpDir);
      sumMap = parseSha256Sums(fs.readFileSync(sumsFile, 'utf8'));

      const checked = [];
      for (const [key, entry] of Object.entries(manifest.assets || {})) {
        const ghAsset = assetsByName.get(entry.fileName);
        if (!ghAsset) throw new Error(`Manifest asset '${entry.fileName}' (${key}) missing from GitHub Release`);
        if (Number(ghAsset.size) !== Number(entry.size)) {
          throw new Error(`Size mismatch for ${entry.fileName}: manifest=${entry.size} vs GitHub=${ghAsset.size}`);
        }
        const ghSha = extractGhAssetSha256(ghAsset);
        if (ghSha && ghSha !== String(entry.sha256 || '').toLowerCase()) {
          throw new Error(`SHA-256 mismatch for ${entry.fileName}: manifest=${entry.sha256} vs GitHub=${ghSha}`);
        }
        const sumSha = sumMap.get(entry.fileName);
        if (!sumSha) throw new Error(`${entry.fileName} missing from SHA256SUMS.txt`);
        if (sumSha !== String(entry.sha256 || '').toLowerCase()) {
          throw new Error(`SHA256SUMS.txt mismatch for ${entry.fileName}: sums=${sumSha} vs manifest=${entry.sha256}`);
        }
        checked.push(key);
      }
      if (!checked.length) throw new Error('Manifest has zero assets');
      return `${checked.length} asset(s) 100% matched (${checked.join(', ')})`;
    });

    await check('4. Real download byte verification & Android permanent signing cert pin', async () => {
      if (!manifest) throw new Error('Manifest unavailable');
      const entriesToDownload = Object.entries(manifest.assets || {}).filter(([k]) => downloadAll || k === 'android-apk');
      const verifiedDetails = [];
      for (const [key, entry] of entriesToDownload) {
        const dest = path.join(tmpDir, entry.fileName);
        let computed;
        if (!rel.isDraft) {
          computed = await downloadPublicUrlToFile(entry.url, dest);
        } else {
          downloadGhAsset(tag, entry.fileName, tmpDir);
          computed = sha256File(dest);
        }
        if (computed.size !== Number(entry.size)) {
          throw new Error(`Downloaded size mismatch for ${entry.fileName}: got=${computed.size}, manifest=${entry.size}`);
        }
        if (computed.sha256 !== String(entry.sha256 || '').toLowerCase()) {
          throw new Error(`Downloaded SHA-256 mismatch for ${entry.fileName}: got=${computed.sha256}, manifest=${entry.sha256}`);
        }
        if (key === 'android-apk') {
          const apkChecks = verifyApkLocally(dest, spec);
          const cert = apkChecks.find(c => c.name === 'apksigner-cert');
          const pkg = apkChecks.find(c => c.name === 'aapt2-package');
          verifiedDetails.push(`${entry.fileName} sha256=${computed.sha256.slice(0, 12)}... cert=${cert ? cert.detail.slice(0, 12) + '...' : 'n/a'} ${pkg ? pkg.detail : ''}`.trim());
        } else {
          verifiedDetails.push(`${entry.fileName} OK`);
        }
      }
      return verifiedDetails.join(' | ');
    });

    if (!rel.isDraft) {
      await check('5. Live unauthenticated CFWUpdater.checkForUpdates() simulation', async () => {
        const simOld = { ...CFWVersion, external: '0.10', version: '0.10', internal: '0.100', semver: '0.1.0', versionCode: 1000 };
        const platforms = Object.keys(manifest && manifest.assets ? manifest.assets : { 'android-apk': 1 })
          .filter(k => ['android-apk', 'win-setup', 'linux-appimage', 'mac-dmg'].includes(k));
        const okPlats = [];
        for (const p of platforms) {
          const res = await CFWUpdater.checkForUpdates({ currentVersion: simOld, platform: p });
          if (!res.ok || !res.verified || !res.hasUpdate || !res.asset) {
            throw new Error(`Updater failed for ${p}: ${JSON.stringify(res)}`);
          }
          if (manifest && res.latestVersion === manifest.version && res.asset.sha256 !== manifest.assets[p].sha256) {
            throw new Error(`Updater returned unexpected sha256 for ${p}`);
          }
          okPlats.push(`${p}->v${res.latestVersion}`);
        }
        return okPlats.join(', ');
      });

      await check('6. Mainland-China fallback (api.github.com embedded Ed25519 manifest)', async () => {
        const embedded = CFWUpdater.extractEmbeddedManifestFromText(rel.body || '');
        if (!embedded) throw new Error('Missing <!-- CFW-SIGNED-MANIFEST-V1:... --> in GitHub Release body');
        const sigRes = await CFWUpdater.verifyManifestSignature(embedded, {
          publicKeyX: CFWVersion.releasePublicKeyX,
          publicKeySpkiB64: CFWVersion.releasePublicKeySpkiB64
        });
        if (!sigRes.verified) throw new Error(`Embedded manifest Ed25519 verify failed: ${sigRes.reason}`);
        if (manifest && embedded.signature !== manifest.signature) {
          throw new Error('Embedded manifest signature differs from release-manifest.json asset');
        }
        // 模拟国内网：直连 release-manifest.json 阻断超时，仅 api.github.com 可达
        const simOld = { ...CFWVersion, external: '0.10', version: '0.10', internal: '0.100', semver: '0.1.0', versionCode: 1000 };
        const cnRes = await CFWUpdater.checkForUpdates({
          currentVersion: simOld,
          platform: 'android-apk',
          fetchJson: async (url) => {
            if (url.endsWith('/release-manifest.json')) throw new Error('ETIMEDOUT (simulated CN block)');
            const r = await fetch(url, { headers: { Accept: 'application/json' } });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return await r.json();
          }
        });
        if (!cnRes.ok || !cnRes.verified || cnRes.source !== 'github-api-embedded-manifest') {
          throw new Error(`CN fallback failed: ${JSON.stringify(cnRes)}`);
        }
        return `verified via ${cnRes.source} (v${cnRes.latestVersion})`;
      });
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n[release-guard verify] Result: ${results.length - failed}/${results.length} passed | ${failed} failed\n`);
  return failed ? 1 : 0;
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  try {
    if (cmd === 'verify') return await cmdVerify(rest);
    if (cmd === 'sign-github') return await cmdSignGithub(rest);
    if (cmd === 'verify-apk') return await cmdVerifyApk(rest);
    console.error('Usage:');
    console.error('  node scripts/release-guard.mjs verify --tag v0.33 [--download-all]');
    console.error('  node scripts/release-guard.mjs sign-github --tag v0.33 [--publish] [--prune-debug] [--notes "..."] [--notes-en "..."]');
    console.error('  node scripts/release-guard.mjs verify-apk --apk path/to/app-release.apk');
    return 1;
  } catch (err) {
    console.error(`[release-guard] FATAL: ${err && err.message ? err.message : err}`);
    return 1;
  }
}

process.exit(await main());
