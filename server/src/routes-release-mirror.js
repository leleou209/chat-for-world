// chat for world · 服务端发布镜像与 Ed25519 Release Manifest 验签模块（零 node:* 依赖）
import { jsonResponse as json, internalHeaders } from './runtime/base.js';
import { SERVER_VERSION } from './version.js';

export const MAX_RELEASE_MANIFEST_BYTES = 64 * 1024;
export const RELEASE_MANIFEST_SCHEMA = 'cfw-release-manifest/v1';
const RELEASE_SIGN_DOMAIN = 'cfw-release-v1\n';
const RELEASE_MIRROR_NS = 'release-mirror';
const EXTERNAL_VERSION_RE = /^\d+\.\d\d$/;

const memReleaseMirror = new WeakMap();

export function detectServerRuntime(env) {
  if (env && (env.NODE_PLATFORM === 'linux-node' || env.__LINUX_BLOB_STORE || env.NODE_MUX_SUPPORTED === '1')) {
    return 'linux-node';
  }
  return 'cloudflare-workers';
}

function canonicalizeManifestValue(val) {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(canonicalizeManifestValue);
  const out = {};
  const keys = Object.keys(val).sort();
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (val[k] !== undefined) out[k] = canonicalizeManifestValue(val[k]);
  }
  return out;
}

function parseVersionPartsForManifest(input) {
  const raw = String(input == null ? '' : input).trim().replace(/^v/i, '').replace(/-(?:debug|beta|rc\d*).*$/i, '');
  if (!raw) return null;
  let m = /^(\d+)\.(\d)(\d)$/.exec(raw);
  if (m) return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]) };
  m = /^(\d+)\.(\d)(\d)(\d+)$/.exec(raw);
  if (m) return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]) };
  m = /^(\d+)\.(\d)(\d)\.(\d+)$/.exec(raw);
  if (m) return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]) };
  m = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw);
  if (m) {
    const gen = Number(m[1]);
    const feature = Math.min(9, Number(m[2]));
    const rawP = Number(m[3]);
    const patch = rawP >= 100 ? Math.min(9, Math.floor((rawP % 100) / 10)) : Math.min(9, rawP);
    return { gen, feature, patch };
  }
  return null;
}

function formatExternalVersionForManifest(v) {
  const p = parseVersionPartsForManifest(v);
  if (!p) return '0.00';
  return `${p.gen}.${p.feature}${p.patch}`;
}

function formatSemverForManifest(v) {
  const p = parseVersionPartsForManifest(v);
  if (!p) return '0.0.0';
  return `${p.gen}.${p.feature}.${p.patch}`;
}

function canonicalReleaseManifestBytes(manifest) {
  const body = {
    schema: manifest.schema || RELEASE_MANIFEST_SCHEMA,
    version: formatExternalVersionForManifest(manifest.version),
    semver: manifest.semver || formatSemverForManifest(manifest.version),
    protocol: Number(manifest.protocol) || 1,
    minClientVersion: manifest.minClientVersion ? formatExternalVersionForManifest(manifest.minClientVersion) : '0.10',
    channel: String(manifest.channel || 'stable'),
    publishedAt: String(manifest.publishedAt || ''),
    notes: manifest.notes || { 'zh-CN': '', en: '' },
    assets: manifest.assets || {}
  };
  return new TextEncoder().encode(RELEASE_SIGN_DOMAIN + JSON.stringify(canonicalizeManifestValue(body)));
}

function decodeBase64Bytes(b64) {
  const clean = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return null;
  const pad = clean.length % 4 === 0 ? clean : clean + '='.repeat(4 - (clean.length % 4));
  try {
    const bin = atob(pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function verifyReleaseManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { verified: false, reason: 'invalid_manifest' };
  }
  if (manifest.schema !== RELEASE_MANIFEST_SCHEMA) {
    return { verified: false, reason: 'invalid_schema' };
  }
  if (typeof manifest.version !== 'string' || !EXTERNAL_VERSION_RE.test(manifest.version)) {
    return { verified: false, reason: 'invalid_external_version' };
  }
  if (typeof manifest.signature !== 'string' || !manifest.signature.trim()) {
    return { verified: false, reason: 'missing_signature' };
  }
  const sigBytes = decodeBase64Bytes(manifest.signature);
  if (!sigBytes || sigBytes.length !== 64) {
    return { verified: false, reason: 'invalid_signature_length' };
  }
  const pubX = String(SERVER_VERSION.releasePublicKeyX || '').trim();
  const pubSpkiB64 = String(SERVER_VERSION.releasePublicKeySpkiB64 || '').trim();
  if (!pubX && !pubSpkiB64) {
    return { verified: false, reason: 'missing_public_key' };
  }
  let cryptoKey = null;
  if (pubX) {
    try {
      cryptoKey = await crypto.subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'Ed25519', x: pubX, ext: true },
        { name: 'Ed25519' },
        false,
        ['verify']
      );
    } catch {
      cryptoKey = null;
    }
  }
  if (!cryptoKey && pubSpkiB64) {
    const spkiBytes = decodeBase64Bytes(pubSpkiB64);
    if (spkiBytes) {
      try {
        cryptoKey = await crypto.subtle.importKey(
          'spki',
          spkiBytes,
          { name: 'Ed25519' },
          false,
          ['verify']
        );
      } catch {
        cryptoKey = null;
      }
    }
  }
  if (!cryptoKey) {
    return { verified: false, reason: 'ed25519_unsupported' };
  }
  try {
    const payloadBytes = canonicalReleaseManifestBytes(manifest);
    const ok = await crypto.subtle.verify('Ed25519', cryptoKey, sigBytes, payloadBytes);
    return ok
      ? { verified: true, reason: 'ok', keyId: String(manifest.keyId || SERVER_VERSION.releaseKeyId || '') }
      : { verified: false, reason: 'signature_mismatch' };
  } catch {
    return { verified: false, reason: 'verify_failed' };
  }
}

function normalizeReleaseMirrorRecord(raw) {
  if (!raw || typeof raw !== 'object') return { manifest: null, mirrorUpdatedAt: null };
  const m = raw.manifest && typeof raw.manifest === 'object' && !Array.isArray(raw.manifest)
    && raw.manifest.schema === RELEASE_MANIFEST_SCHEMA
    && typeof raw.manifest.version === 'string'
    && EXTERNAL_VERSION_RE.test(raw.manifest.version)
    ? raw.manifest
    : null;
  const updatedAt = m && Number.isFinite(Number(raw.mirrorUpdatedAt)) ? Number(raw.mirrorUpdatedAt) : null;
  return { manifest: m, mirrorUpdatedAt: updatedAt };
}

export async function loadReleaseMirrorState(env) {
  const hasEnvObj = !!(env && typeof env === 'object');
  if (hasEnvObj && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request(`https://internal/admin/plugin/state?ns=${RELEASE_MIRROR_NS}`, {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok) {
        const normalized = normalizeReleaseMirrorRecord(data.state);
        memReleaseMirror.set(env, normalized);
        return normalized;
      }
    } catch { /* fallback to memReleaseMirror */ }
  }
  const cached = hasEnvObj ? memReleaseMirror.get(env) : null;
  return normalizeReleaseMirrorRecord(cached);
}

export async function saveReleaseMirrorState(env, record) {
  const normalized = normalizeReleaseMirrorRecord(record);
  const hasEnvObj = !!(env && typeof env === 'object');
  if (hasEnvObj) {
    memReleaseMirror.set(env, normalized);
    if (env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/plugin/state', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ ns: RELEASE_MIRROR_NS, state: normalized })
      }));
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error((errData && errData.error) || `admin storage HTTP ${res.status}`);
      }
    }
  }
  return normalized;
}

export function buildHealthLatestRelease(manifest) {
  if (!manifest || typeof manifest !== 'object') return null;
  return {
    version: manifest.version,
    protocol: Number(manifest.protocol) || SERVER_VERSION.protocol,
    minClientVersion: manifest.minClientVersion || SERVER_VERSION.minClientVersion,
    publishedAt: manifest.publishedAt || null,
    keyId: manifest.keyId || SERVER_VERSION.releaseKeyId,
    verified: true
  };
}

