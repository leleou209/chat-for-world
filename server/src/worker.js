// chat for world · Worker 入口（B1 骨架：按首段路径路由到对应 DO）
import { RegistryDO, SignalDO, RelayDO, clientAddress, consumeRate, rateLimited, nickKey, ONLINE_MS, DEVICE_ID_RE, validatePushWakeEndpoint } from './dos.js';
import { AdminDO } from './admin-do.js';
import { NickIndexDO } from './nick-index-do.js';
import { AliasDO } from './alias-do.js';
import { routingInstanceFor, LEGACY_INSTANCE, nickShardOf, legacyCodeKey, aliasShardOf, parseRouteId, MAX_SERVER_NUMBER } from './shard.js';
import {
  validateCredentialCode, checkAuthCooldown, recordAuthFailure, clearAuthFailures,
  verifySessionToken, extractSessionToken
} from './auth.js';
// 公共基础工具单一实现（JSON/CORS、内部头、常量时间比较），见 server/src/runtime/base.js。
import { jsonResponse as json, internalHeaders, timingSafeEqualStr } from './runtime/base.js';
import { hasModule, nodeCapabilities, isSystemModEnabled } from './modules.js';
import {
  handleFederation,
  listFederationPeers,
  upsertFederationPeer,
  expelFederationPeer,
  getServerClusterDisableImpact,
  getHealthClusterSummary
} from './federation.js';
import { handleTrustWall, runScheduledTrustProbes } from './trust-wall.js';
import {
  isShellCore,
  shellCoreBlockedResponse,
  getPublicAccessSummary,
  handleAccessChallenge,
  verifyEncryptedRegistration,
  consumeEncryptedRegistration,
  handlePublicScoreboard,
  handleScoreboardAnnounce,
  handleAdminAccessAndScoreboard,
  probeScoreboardEndpoints
} from './access-gate.js';
import {
  getPublicServerIdentity,
  handleIdentityProve
} from './server-identity.js';
import {
  handleAdminTopology,
  handleClusterInternal,
  maybeForwardClusterDelivery,
  getHealthTopologySummary,
  getTopologyDisableImpact
} from './cluster-runtime.js';
import {
  handlePlugins,
  getEnabledPluginsState,
  getPublicPluginsManifest,
  evaluateRegistrationGates,
  finalizeRegistrationGates,
  runScheduledModJobs
} from './plugin-host.js';
import { CONSOLE_HTML } from './console-html.js';
import { renderLandingHtml } from './landing-html.js';
import { SERVER_VERSION } from './version.js';

export { RegistryDO, SignalDO, RelayDO, AdminDO, NickIndexDO, AliasDO, validatePushWakeEndpoint };

const edgeRateBuckets = new Map();
const authFailureBuckets = new Map();
const pushWakeBuckets = new Map();
const PUSH_WAKE_COOLDOWN_MS = 15 * 1000;
const PUSH_WAKE_MAX_BUCKETS = 10000;
const PUSH_WAKE_PAYLOAD = '{"t":"wake"}';
const EPHEMERAL_WAKE_TYPES = new Set(['sdp', 'sdp-a', 'ice', 'ice-batch', 'p2p-ready', 'typing']);

const DEFAULT_MAX_FANOUT_TARGETS = 100;
const HARD_MAX_FANOUT_TARGETS = 200;
const MAX_FANOUT_BODY_BYTES = 64 * 1024;
const MAX_RELEASE_MANIFEST_BYTES = 64 * 1024;
const RELEASE_MANIFEST_SCHEMA = 'cfw-release-manifest/v1';
const RELEASE_SIGN_DOMAIN = 'cfw-release-v1\n';
const RELEASE_MIRROR_NS = 'release-mirror';
const EXTERNAL_VERSION_RE = /^\d+\.\d\d$/;

const memReleaseMirror = new WeakMap(); // env -> { manifest: object|null, mirrorUpdatedAt: number|null }

function newReqId() {
  try {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return 'req-' + Date.now().toString(36);
  }
}

function maxFanoutFor(env) {
  const raw = Number(env && env.CFW_MAX_FANOUT);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_MAX_FANOUT_TARGETS;
  return Math.max(10, Math.min(HARD_MAX_FANOUT_TARGETS, Math.floor(raw)));
}

function detectServerRuntime(env) {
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

async function verifyReleaseManifest(manifest) {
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

async function loadReleaseMirrorState(env) {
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

async function saveReleaseMirrorState(env, record) {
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

function buildHealthLatestRelease(manifest) {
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

/**
 * 信令与中继按台分片（K04a）。这两个 namespace 的**每一个**对外端点都以路由号寻址
 * （`/ws?code=`、`/send {to}`、notify-add 用解析出的 toCode），所以不需要任何目录就能分片——
 * 这也是它能排在 K05（NickIndex）之前的原因：注册表那半边以昵称/fp 寻址，没目录切不动。
 *
 * 键一律由 `shard.js` 的 `routingInstanceFor` 给出（§14.10 不变量③）。它同时负责把
 * **老 6 位码导回 `global` 实例**——只按新 n+6 规则解析会把现网每个账号的连接打成 400。
 *
 * 返回 { id } 表示可以路由；返回 { error } 表示拒绝。拒绝时**绝不碰 DO**，
 * 否则无效码会变成一次无意义的冷启动 DO。
 */
async function routeForRouter(kind, request, env) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(new RegExp('^/' + kind), '') || '/';
  if (sub === '/ws') {
    const code = url.searchParams.get('code');
    // 旧号先查换号别名：连接必须落在新台上，否则 socket 的 key 还是旧码，
    // 新台按新码发来的消息永远投不进这个连接。
    const target = await aliasTarget(env, code);
    if (target.expired) return { error: 'recipient-renumbered', reason: 'recipient-renumbered', status: 410, previousCode: code };
    if (target.error) return { error: target.error, status: 503 };
    const auth = await requireSessionAuth(request, env, { expectCode: target.code });
    if (auth.error) return { response: auth.error };
    const id = routingInstanceFor(target.code);
    if (id === null) return { error: 'invalid or unroutable code' };
    if (!auth.skipped && env.REGISTRY) {
      const checkDeviceIds = [...new Set([
        String(url.searchParams.get('deviceId') || '').trim(),
        String((auth.session && auth.session.deviceId) || '').trim()
      ].filter(d => d && DEVICE_ID_RE.test(d)))];
      if (checkDeviceIds.length) {
        const qs = 'code=' + encodeURIComponent(target.code)
          + checkDeviceIds.map(d => '&deviceId=' + encodeURIComponent(d)).join('');
        const acc = await registryAsk(env, '/account?' + qs, target.code);
        if (acc && acc.body && acc.body.ok && acc.body.exists && acc.body.deviceRevoked) {
          return { response: json({ ok: false, error: 'device_revoked' }, 403) };
        }
      }
    }
    const hasForgedMux = request.headers.has('x-cfw-internal-mux');
    if (target.code === code && !hasForgedMux) return { id };
    const rewritten = new URL(url.toString());
    if (target.code !== code) rewritten.searchParams.set('code', target.code);
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('x-cfw-internal-mux');
    return { id, request: new Request(rewritten.toString(), { method: request.method, headers: cleanHeaders }) };
  }
  return { needsBody: true, sub };
}

/**
 * 读过 body 之后必须用**原文**重建 Request：转发出去的是已耗尽的流不会报错，
 * 只会表现为「DO 收到空请求」（建构 112 的 R-02 专钉这条）。全仓只留这一份重建实现。
 */
function rebuildRequest(request, raw) {
  return new Request(new URL(request.url).toString(), {
    method: request.method,
    headers: request.headers,
    body: raw
  });
}

async function routeForRouterBody(kind, request, sub, env) {
  if (kind === 'relay' && sub === '/forward') {
    const raw = await request.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { return { error: 'invalid json body' }; }
    const auth = await requireSessionAuth(request, env);
    if (auth.error) return { response: auth.error };
    const id = (parsed && parsed.to && routingInstanceFor(parsed.to)) || LEGACY_INSTANCE;
    return { id, request: rebuildRequest(request, raw) };
  }
  if (sub !== '/send') return { error: 'unknown ' + kind + ' endpoint', sub };
  const raw = await request.text();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return { error: 'invalid json body' }; }
  const auth = await requireSessionAuth(request, env, { expectSender: parsed && parsed.from });
  if (auth.error) return { response: auth.error };
  const target = await aliasTarget(env, parsed.to);
  if (target.expired) return { error: 'recipient-renumbered', reason: 'recipient-renumbered', status: 410, previousCode: parsed.to };
  if (target.error) return { error: target.error, status: 503 };
  const id = routingInstanceFor(target.code);
  if (id === null) return { error: 'invalid or unroutable to' };
  // 只改写 to，其余字段原样保留：投递信封的签名/密文不归 Worker 解读，也不能因一次重排丢字段。
  const finalPayload = target.code === parsed.to ? parsed : { ...parsed, to: target.code };
  const body = target.code === parsed.to ? raw : JSON.stringify(finalPayload);
  return { id, targetCode: target.code, payload: finalPayload, request: rebuildRequest(request, body) };
}

/**
 * 管理面清理要覆盖**全部会被写到的实例**。返回的是实例名而不是 rank，因为这里要覆盖两类：
 * `user-<台号>`（分片后的）和 `global`（分片前的老账号，见 `shard.js` 的 LEGACY_INSTANCE）。
 * 漏掉后者等于清空了旧数据却报成功；漏掉前者是建构 104 已经修过的那类「在截断结果上给结论」。
 *
 * `AdminDO` 是成员表的权威来源，但**它的写侧要到 K04b 才有人调 allocate()**，所以现网成员表
 * 现在必然为空。空表不能当成「集群只有一台」，因此这里把口径原样带出去（source），
 * 让响应自己说明它是不是权威枚举——不看这个字段就以为清干净了，是我最不该再犯的那类错。
 */
async function routerTargets(env) {
  const legacy = [LEGACY_INSTANCE];
  if (!env.ADMIN) return { names: legacy, source: 'admin-unbound' };
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const response = await admin.fetch(new Request('https://internal/admin/cluster', {
      method: 'GET',
      headers: { 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') }
    }));
    const data = await response.json();
    const ranks = (data.servers || []).map(item => String(item.rank));
    if (!ranks.length) return { names: legacy, source: 'admin-empty' };
    return { names: [...new Set([...legacy, ...ranks.map(rank => 'user-' + rank)])], source: 'admin' };
  } catch (error) {
    return { names: legacy, source: 'admin-error' };
  }
}

/* ── 昵称唯一性锁的编排（G4-K05）────────────────────────────────────
 *
 * 为什么编排在 Worker 而不是 DO 内部：Cloudflare 的 DO 在自己拿到的 env 绑定上没有可用的
 * `.fetch`（建构 23 就为这个返工过一次），所以「问锁 → 回查账号 → 抢占/迁移」这条序列只能由
 * Worker 串。这也正好符合 §14.10：锁不知道账号是否存在，账号侧不知道名字归谁，两边都不越界。
 *
 * 一条不能省的规则：**锁不可用就拒绝注册，绝不静默跳过唯一性检查**。
 * 跳过会让重名账号进得来，而 K04b 之后没有任何别的地方能发现它——那时每台 UserDO 只看得见自己。
 */
/** 注册表目前仍是单实例；K04b 分片时只改这一个函数，别处一律经它取。 */
function registryInstance(env) {
  return env.REGISTRY.get(env.REGISTRY.idFromName('global'));
}

/**
 * 内部回查一律**按路由号选台**：`/account?code=` 问的就是某个账号住在哪儿，投错台会一律答
 * `exists:false`，而那个回答在锁的抢占判定里等价于「这人已经没了」——把账号投错台的后果不是查不到，
 * 而是**误删别人的锁**。没有 code 的口（`/nick-owner`）只有旧部署需要它，走 legacy。
 */
async function registryAsk(env, pathWithQuery, codeForRouting) {
  const instance = codeForRouting ? registryInstanceForCode(env, codeForRouting) : registryInstance(env);
  if (!instance) return { status: 400, body: { ok: false, error: 'invalid or unroutable code' } };
  const response = await instance.fetch(new Request('https://internal/registry' + pathWithQuery, {
    method: 'GET', headers: internalHeaders(env)
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function nickShardCall(env, nick, sub, payload) {
  if (!env.NICKINDEX) return { status: 503, body: { ok: false, error: 'nick index is not bound' }, id: null };
  const bucket = nickShardOf(nickKey(nick));
  if (bucket === null) return { status: 400, body: { ok: false, error: 'nick has no shard' }, id: null };
  const id = 'nick-' + bucket;
  const response = await env.NICKINDEX.get(env.NICKINDEX.idFromName(id)).fetch(
    new Request('https://internal/nick' + sub, { method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {}) })
  );
  return { status: response.status, body: await response.json().catch(() => null), id };
}

/* ── 换号别名投递（G4-K04c）────────────────────────────────────────
 *
 * 旧 6 位码本身仍由 routingInstanceFor 导回 `global`，那条兜底不能拆：别名目录尚未建立
 * （或迁移没跑）时，存量账号必须还能照常登录。别名只在**确实存在**换号记录时改写目标。
 * 目录查不到 ⇒ 老路径；目录报错 ⇒ 503（不能把「不知道新号」当成「没有新号」而投给旧记录）。
 */
async function aliasCall(env, old, sub, payload) {
  if (!env.ALIAS) return { status: 503, body: { ok: false, error: 'alias directory is not bound' }, instance: null };
  const bucket = aliasShardOf(old);
  if (bucket === null) return { status: 400, body: { ok: false, error: 'not a legacy route id' }, instance: null };
  const instance = env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket));
  const response = await instance.fetch(new Request('https://internal/alias' + sub, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null), instance };
}

async function aliasResolve(env, code) {
  const old = legacyCodeKey(code);
  if (old === null) return { applicable: false };
  // 没绑别名目录时 fail-open 到旧路径：换号根本不可能发生（没有写入口），存量账号仍是原号。
  if (!env.ALIAS) return { applicable: false, unbound: true };
  try {
    const reply = await aliasCall(env, old, '/resolve', { old });
    if (!reply.body || reply.body.ok !== true) return { applicable: true, error: (reply.body && reply.body.error) || 'alias lookup failed' };
    return { applicable: true, ...reply.body };
  } catch (error) {
    return { applicable: true, error: String(error && error.message || error) };
  }
}

/**
 * 把一个可能是旧码的地址解析成当前投递地址。
 * `expired` 是**明确结论**，不是「查不到」：调用方必须回 410 并点名原因，不能静默投递或丢弃。
 */
async function aliasTarget(env, code) {
  const info = await aliasResolve(env, code);
  if (!info.applicable) return { code: String(code || '').trim() };
  if (info.error) return { error: info.error };
  if (!info.found) return { code: String(code || '').trim() };
  if (info.state === 'expired') return { expired: true, old: info.old, expiredAt: info.expiredAt || null };
  if (!info.routeId) return { error: 'alias entry has no route id' };
  if (info.state === 'leased') {
    const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
    const hint = account.body && account.body.renumberedTo;
    if (hint === info.routeId) {
      await aliasCall(env, info.old, '/commit', { old: info.old, routeId: info.routeId }).catch(() => null);
    }
  }
  // 回给客户端的 previousCode 用**它自己提交的原样**：`588 459` 与 `588459` 都是同一个旧号，
  // UI 要显示用户认得的那一串，而不是内部规范形。
  return { code: info.routeId, previousCode: String(code).trim(), renumbered: true, state: info.state };
}

/**
 * 批量解析一组可能是旧码的地址：按 aliasShardOf 分桶，每桶只发一次 /resolve-batch。
 * 返回 Map<原始 code, aliasTarget 同形结果>；非旧码原样返回且不产生任何 DO 调用。
 * leased 状态的「顺路 commit」语义与 aliasTarget 单条版一致（仅 leased 这一稀有路径会多打两次内部调用）。
 */
async function aliasTargets(env, codes) {
  const list = (Array.isArray(codes) ? codes : [])
    .map(c => String(c == null ? '' : c).trim())
    .filter(Boolean);
  const out = new Map();
  const groups = new Map(); // bucket -> [{ code, old }]
  for (const code of list) {
    const old = legacyCodeKey(code);
    if (old === null) { out.set(code, { code }); continue; }
    const bucket = aliasShardOf(old);
    if (bucket === null) { out.set(code, { code }); continue; }
    let group = groups.get(bucket);
    if (!group) { group = []; groups.set(bucket, group); }
    group.push({ code, old });
  }
  if (groups.size === 0) return out;
  if (!env.ALIAS) {
    // 目录未绑定：与 aliasResolve 的 fail-open 口径一致，旧码按原路径走 global。
    for (const group of groups.values()) {
      for (const item of group) out.set(item.code, { code: item.code, unbound: true });
    }
    return out;
  }
  const leased = [];
  await Promise.all([...groups.entries()].map(async ([bucket, group]) => {
    try {
      const instance = env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket));
      const response = await instance.fetch(new Request('https://internal/alias/resolve-batch', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ targets: group.map(item => item.old) })
      }));
      const body = await response.json().catch(() => null);
      const resolvedMap = body && body.ok === true && body.resolved && typeof body.resolved === 'object'
        ? body.resolved
        : null;
      if (!resolvedMap) throw new Error((body && body.error) || 'alias batch lookup failed');
      for (const item of group) {
        const r = resolvedMap[item.old];
        if (!r || r.ok !== true) {
          out.set(item.code, { error: (r && r.error) || 'alias batch item failed' });
          continue;
        }
        if (r.found !== true) { out.set(item.code, { code: item.code }); continue; }
        if (r.state === 'expired') {
          out.set(item.code, { expired: true, old: item.old, expiredAt: r.expiredAt || null });
          continue;
        }
        if (!r.routeId) { out.set(item.code, { error: 'alias entry has no route id' }); continue; }
        out.set(item.code, { code: r.routeId, previousCode: item.code, renumbered: true, state: r.state, _old: item.old });
        if (r.state === 'leased') leased.push({ item, routeId: r.routeId });
      }
    } catch (error) {
      const message = String(error && error.message || error);
      for (const item of group) out.set(item.code, { error: message });
    }
  }));
  // leased → commit 的单条语义保持不变：回查账号墓碑，命中才顺路提交别名。
  await Promise.all(leased.map(async ({ item, routeId }) => {
    try {
      const account = await registryAsk(env, '/account?code=' + encodeURIComponent(item.code), item.code);
      const hint = account.body && account.body.renumberedTo;
      if (hint === routeId) {
        await aliasCall(env, item.old, '/commit', { old: item.old, routeId }).catch(() => null);
      }
    } catch { /* best-effort commit */ }
  }));
  return out;
}

function expiredAliasResponse(old) {
  return json({
    ok: false, error: 'recipient changed route id; ask the owner for the new one',
    reason: 'recipient-renumbered', state: 'expired', previousCode: old
  }, 410);
}

/** 409 里的换号提示：别名还没提交时，旧记录上的墓碑仍能指向新台。 */
function renumberHint(parsed) {
  if (!parsed || parsed.renumbered !== true) return null;
  const code = String(parsed.code || '').trim();
  return parseRouteId(code) === null ? null : code;
}

async function annotateChanged(response, previousCode) {
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
  if (!parsed || !parsed.code || !previousCode || parsed.code === previousCode) {
    return new Response(text, { status: response.status, headers: responseHeaders(response) });
  }
  // DO 已经返回新号，但客户端需要知道「这次变了」才能更新本地存档并提示用户分享新号。
  parsed.previousCode = parsed.previousCode || previousCode;
  parsed.renumbered = true;
  return json(parsed, response.status);
}

async function registryPostTo(env, instance, path, payload) {
  const response = await instance.fetch(new Request('https://internal/registry' + path, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function registryPost(env, codeForRouting, path, payload) {
  const instance = registryInstanceForCode(env, codeForRouting);
  if (!instance) return { status: 400, body: { ok: false, error: 'invalid or unroutable code' } };
  const response = await instance.fetch(new Request('https://internal/registry' + path, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

/**
 * 登录时被动换号（G4-K04c）。顺序不是随便排的：
 * export → adopt → alias claim → nick rekey → retire → alias commit。
 * 任何一步失败都要把**已经造成的影响**撤掉（删新号、放别名、把昵称搬回旧号），
 * 否则会出现两个账号共用一个旧码，或者一个昵称同时锁在两个号上。跨 DO 无事务，所以只能补偿。
 */
async function renumberLegacyAccount(env, oldCode, fp) {
  if (!env.ALIAS) return { skipped: true, reason: 'alias directory is not bound' };
  const oldKey = legacyCodeKey(oldCode);
  if (oldKey === null) return { skipped: true, reason: 'not a legacy route id' };
  const exported = await registryAsk(env, '/export?code=' + encodeURIComponent(oldCode), oldCode);
  if (!exported.body || exported.body.ok !== true || !exported.body.user) {
    return { error: (exported.body && exported.body.error) || 'legacy account not found' };
  }
  const oldUser = exported.body.user;
  if (oldUser.renumberedTo) return { code: oldUser.renumberedTo, previousCode: oldUser.code, already: true };
  if (String(oldUser.fp || '') !== String(fp || '')) return { error: 'fp does not own this legacy account' };

  let adopted = null;
  let newCode = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const allocated = await allocateRankInstance(env);
    if (allocated.error) return { error: allocated.error, status: allocated.status };
    const reply = await registryPostTo(env, allocated.instance, '/adopt', { from: oldKey, user: oldUser });
    if (reply.body && reply.body.reason === 'server-full') {
      await env.ADMIN.get(env.ADMIN.idFromName('global')).fetch(new Request('https://internal/admin/report-full', {
        method: 'POST', headers: internalHeaders(env), body: JSON.stringify({ rank: allocated.rank })
      }));
      continue;
    }
    if (!reply.body || reply.body.ok !== true) return { error: (reply.body && reply.body.error) || 'adopt failed', status: reply.status };
    adopted = allocated;
    newCode = reply.body.code;
    break;
  }
  if (!newCode) return { error: 'no server has room for the renumbered account' };

  const rollback = async ({ rekeyNick = false } = {}) => {
    if (rekeyNick && oldUser.nick) {
      await nickShardCall(env, oldUser.nick, '/rekey', {
        nick: oldUser.nick, routeId: oldUser.code, from: newCode, fp: oldUser.fp
      }).catch(() => null);
    }
    await aliasCall(env, oldKey, '/release', { old: oldKey, routeId: newCode }).catch(() => null);
    await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
  };

  const claimed = await aliasCall(env, oldKey, '/claim', { old: oldKey, routeId: newCode });
  if (!claimed.body || claimed.body.ok !== true) {
    if (claimed.status === 409) {
      const held = await aliasCall(env, oldKey, '/resolve', { old: oldKey });
      const winner = held.body && held.body.found ? held.body.routeId : null;
      if (winner && winner !== newCode) {
        if (oldUser.renumberedTo && oldUser.renumberedTo !== winner) {
          await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
          return { error: 'alias points at a different route id than the account tombstone', status: 409 };
        }
        const finished = await finishRenumber(env, oldUser, winner);
        await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
        if (!finished.ok) return finished;
        return {
          code: winner, previousCode: oldUser.code, already: true, raced: true,
          aliasPending: finished.aliasPending
        };
      }
    }
    await rollback();
    return { error: (claimed.body && claimed.body.error) || 'alias claim failed', status: claimed.status || 503 };
  }

  const finished = await finishRenumber(env, oldUser, newCode);
  if (!finished.ok) {
    await rollback({ rekeyNick: !!oldUser.nick });
    return finished;
  }
  return {
    code: newCode, previousCode: oldUser.code, renumbered: true,
    aliasPending: finished.aliasPending
  };
}

async function finishRenumber(env, oldUser, newCode) {
  const target = await registryAsk(env, '/account?code=' + encodeURIComponent(newCode), newCode);
  if (!target.body || target.body.ok !== true || target.body.exists !== true
    || String(target.body.fp || '') !== String(oldUser.fp || '')) {
    return { error: 'renumber target is missing or owned by another account', status: 409 };
  }
  const oldKey = legacyCodeKey(oldUser.code);
  if (oldKey === null) return { error: 'not a legacy route id', status: 400 };

  const rekey = async (routeId, from) => {
    if (!oldUser.nick) return { ok: true };
    const reply = await nickShardCall(env, oldUser.nick, '/rekey', {
      nick: oldUser.nick, routeId, from, fp: oldUser.fp
    });
    if (reply.body && reply.body.ok === true) return { ok: true };
    return { error: (reply.body && reply.body.error) || 'nick rekey failed', status: reply.status || 503 };
  };

  const rekeyed = await rekey(newCode, oldUser.code);
  if (!rekeyed.ok) return rekeyed;

  const retired = await registryPost(env, oldUser.code, '/retire', { code: oldUser.code, to: newCode });
  if (!retired.body || retired.body.ok !== true) {
    await rekey(oldUser.code, newCode).catch(() => null);
    return { error: (retired.body && retired.body.error) || 'retire failed', status: retired.status || 503 };
  }

  const committed = await aliasCall(env, oldKey, '/commit', { old: oldKey, routeId: newCode });
  return { ok: true, aliasPending: !(committed.body && committed.body.ok === true) };
}

function lockUnavailable(detail) {
  return json({ ok: false, error: 'nickname lock unavailable', detail: detail || null }, 503);
}

/**
 * 锁回话不只有「服务不可用」一种：400 是请求本身不合法（昵称长度、号不可路由），
 * 409 是并发冲突。把它们一律压成 503 会让客户端以为可以重试，而实际是永远不可能成功——
 * 也让真机排查时看不出到底是哪一侧拒的。这里按锁给出的状态码原样透传客户端错误，
 * 其余（500/503/网络失败）才算作锁不可用。
 */
function lockReply(reply) {
  const body = reply && reply.body;
  if (body && (reply.status === 400 || reply.status === 409) && body.error) {
    return json({ ok: false, error: body.error, detail: body.held ? { state: body.held.state } : null }, reply.status);
  }
  return lockUnavailable(body && body.error);
}

/**
 * 锁编排会在一request里打 3–5 次内部 DO 调用，而注册表自己的限流发生在**转发之后**的 DO 内部。
 * 所以必须在编排之前先按 IP 与按昵称各设一道边缘限流，否则未登录者可以用一个请求换来
 * 数次冷启动——这正是建构 104 修的「放大面」在同一条新路径上的复发形态。
 */
function edgeGuard(request, sub, identityKeys, limit = 30) {
  const ipLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|${sub}`, limit);
  if (!ipLimit.ok) return rateLimited('/' + sub, ipLimit.retryAfter);
  for (const key of identityKeys) {
    const idLimit = consumeRate(edgeRateBuckets, key, limit);
    if (!idLimit.ok) return rateLimited('/' + sub, idLimit.retryAfter);
  }
  return null;
}

/**
 * 全集群按昵称解析目标（G4-K06 / G4-K11）：
 * 一次 `NickIndexDO /lookup` 得唯一 routeId（集群内恒为 1 路，无扇出）；
 * 仅在锁里未命中时回查一次老 `global` 索引做「首次触碰即迁」，避免 K05 之前建的老账号搜不到。
 */
async function resolveNickTarget(env, nick) {
  const lookup = await nickShardCall(env, nick, '/lookup', { nick });
  if (!lookup.body || lookup.body.ok !== true) {
    return { error: (lookup.body && lookup.body.error) || 'nick lookup failed', status: lookup.status === 400 ? 400 : 503 };
  }
  if (lookup.body.found) {
    return { found: true, routeId: lookup.body.routeId, fp: lookup.body.fp || null, source: 'nick-index' };
  }
  const legacyOwner = await registryAsk(env, '/nick-owner?nick=' + encodeURIComponent(nick));
  if (!legacyOwner.body || legacyOwner.body.ok !== true) {
    return { error: (legacyOwner.body && legacyOwner.body.error) || 'legacy nick lookup failed', status: 503 };
  }
  if (legacyOwner.body.found) {
    await nickShardCall(env, nick, '/adopt', {
      nick, routeId: legacyOwner.body.code, fp: legacyOwner.body.fp
    }).catch(() => null);
    return { found: true, routeId: legacyOwner.body.code, fp: legacyOwner.body.fp, source: 'legacy-adopted' };
  }
  return { found: false };
}

function forwardClientHeaders(request) {
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  const cfIp = request.headers.get('cf-connecting-ip');
  const xff = request.headers.get('x-forwarded-for');
  if (cfIp) headers['cf-connecting-ip'] = cfIp;
  if (xff) headers['x-forwarded-for'] = xff;
  return headers;
}

/**
 * G4-K06：搜索改为按昵称解析（集群内恒为 1 路，无扇出）。
 * NickIndex 查得唯一 routeId → 回查目标分片 `/account` 取在线态与 `lastSeen`；
 * 若目标分片已无此人或已改名（死条目），顺手 release 自愈并返回空数组。
 */
async function handleSearch(request, env) {
  const url = new URL(request.url);
  const nick = (url.searchParams.get('nick') || '').trim();
  if (!nick) return json({ ok: false, error: 'nick required' }, 400);
  const guarded = edgeGuard(request, 'search', [`nick:${nickKey(nick)}|search`], 60);
  if (guarded) return guarded;
  if (!env.NICKINDEX) return registryInstance(env).fetch(request);
  if (nick.length < 2 || nick.length > 16) return json({ ok: true, nick, matches: [] });

  const resolved = await resolveNickTarget(env, nick);
  if (resolved.error) return json({ ok: false, error: resolved.error }, resolved.status || 503);
  if (!resolved.found) return json({ ok: true, nick, matches: [] });

  const target = await aliasTarget(env, resolved.routeId);
  if (target.expired) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return json({ ok: true, nick, matches: [] });
  }
  if (target.error) return json({ ok: false, error: target.error }, 503);

  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(target.code), target.code);
  if (!account.body || account.body.ok !== true) {
    return json({ ok: false, error: (account.body && account.body.error) || 'account lookup failed' }, 503);
  }
  if (!account.body.exists || nickKey(account.body.nick) !== nickKey(nick)) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return json({ ok: true, nick, matches: [] });
  }
  if (!account.body.listed) return json({ ok: true, nick, matches: [] });
  const lastSeen = Number(account.body.lastSeen) || 0;
  const online = Date.now() - lastSeen < ONLINE_MS;
  return json({ ok: true, nick, matches: [{ fp: account.body.fp, online, lastSeen }] });
}

/**
 * G4-K11：加好友验证码校验（以昵称为唯一入口，拒绝裸 fp / 裸 routeId 试码）。
 * Worker 经 NickIndexDO 解析出唯一目标台后，将请求转到目标那一台执行校验与 30 次/分限流。
 */
async function verifyByNick(request, env, nickInput, vc) {
  const nick = String(nickInput || '').trim();
  if (!nick) return { status: 400, body: { ok: false, error: 'nick required; bare fp or route id is not accepted' } };
  if (nick.length < 2 || nick.length > 16) return { status: 400, body: { ok: false, error: 'nick length 2-16' } };

  const headers = forwardClientHeaders(request);
  if (!env.NICKINDEX) {
    const upstream = await registryInstance(env).fetch(new Request('https://internal/registry/verify', {
      method: 'POST', headers, body: JSON.stringify({ nick, vc })
    }));
    const body = await upstream.json().catch(() => ({ ok: false, error: 'verify failed' }));
    return { status: upstream.status, body, retryAfter: upstream.headers.get('retry-after') };
  }

  const resolved = await resolveNickTarget(env, nick);
  if (resolved.error) return { status: resolved.status || 503, body: { ok: false, error: resolved.error } };
  if (!resolved.found) return { status: 404, body: { ok: false, error: 'not found' } };

  const target = await aliasTarget(env, resolved.routeId);
  if (target.expired) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return { status: 410, expired: true, previousCode: resolved.routeId };
  }
  if (target.error) return { status: 503, body: { ok: false, error: target.error } };

  const instance = registryInstanceForCode(env, target.code);
  if (!instance) return { status: 502, body: { ok: false, error: 'resolved route id is not routable' } };

  const upstream = await instance.fetch(new Request('https://internal/registry/verify', {
    method: 'POST', headers, body: JSON.stringify({ nick, vc, code: target.code })
  }));
  const body = await upstream.json().catch(() => ({ ok: false, error: 'verify failed' }));
  if (upstream.status === 404) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
  }
  return { status: upstream.status, body, retryAfter: upstream.headers.get('retry-after') };
}

async function handleVerify(request, env) {
  let body = null;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const result = await verifyByNick(request, env, body && body.nick, body && body.vc);
  if (result.expired) return expiredAliasResponse(result.previousCode);
  const response = json(result.body, result.status);
  if (result.retryAfter) response.headers.set('retry-after', result.retryAfter);
  return response;
}

async function releaseNickLock(env, nick, code) {
  return nickShardCall(env, nick, '/release', { nick, routeId: code });
}

/**
 * `POST /registry/bootstrap` 的三步协议（plan.md §14.4）：
 * claim → 交给注册表写账号 → commit，失败则 release。
 * 已有的名字被抢占有两种合法情形，都必须**先回查持有者是否真的存在**：
 * ①条目是僵尸（账号已被清退）→ 带观察值走 /preempt 的 CAS；
 * ②锁里没这个名字，但建构 104 那份老索引里有 → 首次触碰即迁移成 bound，从此老名字也受这把锁管。
 */
async function bootstrapWithLock(request, env) {
  let raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const nick = String(body && body.nick || '').trim();
  let code = String(body && body.code || '').trim();
  if (!nick || !code) return json({ ok: false, error: 'nick/code required' }, 400);
  if (!env.NICKINDEX) return json({ ok: false, error: 'nickname lock is not bound' }, 503);
  const guarded = edgeGuard(request, 'bootstrap', [`nick:${nickKey(nick)}|bootstrap`, `id:${code}|bootstrap`]);
  if (guarded) return guarded;

  // 自举发生在换号之后的旧设备上：先把旧码改写成新码，昵称锁和账号查询都必须看新台。
  const target = await aliasTarget(env, code);
  if (target.expired) return expiredAliasResponse(code);
  if (target.error) return json({ ok: false, error: target.error }, 503);
  if (target.code !== code) {
    code = target.code;
    body.code = code;
    raw = JSON.stringify(body);
  }
  const auth = await requireSessionAuth(request, env, { expectCode: code });
  if (auth.error) return auth.error;

  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
  if (!account.body || account.body.ok !== true) return lockUnavailable(account.body && account.body.error);
  if (!account.body.exists) return json({ ok: false, error: 'unknown code' }, 404);

  const peek = await nickShardCall(env, nick, '/peek', { nick });
  if (!peek.body || peek.body.ok !== true) return lockReply(peek);

  if (peek.body.found && peek.body.routeId !== code) {
    const holder = await registryAsk(env, '/account?code=' + encodeURIComponent(peek.body.routeId), peek.body.routeId);
    if (!holder.body || holder.body.ok !== true) return lockUnavailable(holder.body && holder.body.error);
    if (holder.body.exists) {
      // 名字确实有主。但条目可能只是「commit 丢过一次」的过期租约——账号活着而状态停在 leased，
      // 这时顺手把它修成 bound，否则这个账号以后每次注册都会被自己那条僵尸租约绊住。
      if (peek.body.state === 'leased' && peek.body.live === false) {
        await nickShardCall(env, nick, '/adopt', { nick, routeId: peek.body.routeId, fp: holder.body.fp });
      }
      return json({ ok: false, error: 'nick already in use' }, 409);
    }
    const taken = await nickShardCall(env, nick, '/preempt', {
      nick, routeId: code, observedRouteId: peek.body.routeId, observedState: peek.body.state
    });
    if (!taken.body || taken.body.ok !== true) return lockReply(taken);
  } else if (!peek.body.found) {
    const owner = await registryAsk(env, '/nick-owner?nick=' + encodeURIComponent(nick));
    if (!owner.body || owner.body.ok !== true) return lockUnavailable(owner.body && owner.body.error);
    if (owner.body.found) {
      const adopted = await nickShardCall(env, nick, '/adopt', { nick, routeId: owner.body.code, fp: owner.body.fp });
      if (!adopted.body || adopted.body.ok !== true) return lockReply(adopted);
      // 老索引（建构 104 那份）说这名字有主。主人若是**本人**，这不是冲突：给自己已经持有的
      // 显示名再自举一次是正常路径（换设备重做验证码），拒掉会把存量账号的常规操作全部打死。
      if (owner.body.code !== code) return json({ ok: false, error: 'nick already in use' }, 409);
    }
  }

  const claimed = await nickShardCall(env, nick, '/claim', { nick, routeId: code });
  if (!claimed.body || claimed.body.ok !== true) {
    if (claimed.status === 409) return json({ ok: false, error: 'nick already in use' }, 409);
    return lockReply(claimed);
  }

  // 账号记录住在哪一台就投哪一台（旧 6 位码经 routingInstanceFor 自动落回 global）。
  const instance = registryInstanceForCode(env, code);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  let text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 注册表回了非 JSON：按状态码判定即可 */ }
  const succeeded = upstream.status === 200 && !!parsed && parsed.ok === true;
  if (succeeded) {
    await nickShardCall(env, nick, '/commit', { nick, routeId: code, fp: account.body.fp });
    const priorNick = account.body.nick;
    // 改名要放掉旧名字，否则它会一直被同一个人占着、谁也注册不了。
    // 旧名字此刻可能已被别人合法占住（释放会 409）——那不是错误，跳过即可。
    if (priorNick && nickKey(priorNick) !== nickKey(nick)) await releaseNickLock(env, priorNick, code);
  } else {
    await nickShardCall(env, nick, '/release', { nick, routeId: code });
  }
  if (target.renumbered && parsed && succeeded) {
    parsed.code = code;
    parsed.previousCode = target.previousCode;
    parsed.renumbered = true;
    text = JSON.stringify(parsed);
  }
  return new Response(text, {
    status: upstream.status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization',
      'access-control-expose-headers': 'retry-after'
    }
  });
}

/**
 * `POST /registry/unbootstrap`：取消自举在老口径下等于「名字让出来，但账号还能用昵称+密码找回」。
 * 锁必须跟同一个语义，否则会出现「账号侧名字已释放、锁侧还占着」的死名——
 * 名字被别人注册不进去，而原主也找不回自己的显示名。
 */
async function unbootstrapAndRelease(request, env) {
  let raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  let code = String(body && body.code || '').trim();
  if (!code) return json({ ok: false, error: 'code required' }, 400);
  const guarded = edgeGuard(request, 'unbootstrap', [`id:${code}|unbootstrap`]);
  if (guarded) return guarded;
  const route = await aliasTarget(env, code);
  if (route.expired) return expiredAliasResponse(code);
  if (route.error) return json({ ok: false, error: route.error }, 503);
  if (route.code !== code) {
    code = route.code;
    body.code = code;
    raw = JSON.stringify(body);
  }
  const auth = await requireSessionAuth(request, env, { expectCode: code });
  if (auth.error) return auth.error;
  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
  const instance = registryInstanceForCode(env, code);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  let text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* ignore */ }
  if (upstream.status === 200 && parsed && parsed.ok === true && account.body && account.body.exists && account.body.nick) {
    await releaseNickLock(env, account.body.nick, code);
  }
  if (route.renumbered && parsed && parsed.ok === true) {
    parsed.code = code;
    parsed.previousCode = route.previousCode;
    parsed.renumbered = true;
    text = JSON.stringify(parsed);
  }
  return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
}

/** 注册表按台分片后，实例名一律由路由号解释而来（旧 6 位码自动回到分片前的 global）。 */
function registryInstanceForCode(env, code) {
  const name = routingInstanceFor(code);
  if (name === null) return null;
  return env.REGISTRY.get(env.REGISTRY.idFromName(name));
}

/** 新注册要落在哪一台：向 AdminDO 取候选台号（支持按区域 region 就近落位）。它给的是建议，容量由该台自己判。 */
async function allocateRankInstance(env, region = '') {
  if (!env.ADMIN) return { error: 'cluster admin is not bound', status: 503 };
  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  const response = await admin.fetch(new Request('https://internal/admin/allocate', {
    method: 'POST',
    headers: internalHeaders(env),
    body: JSON.stringify(region ? { region } : {})
  }));
  const data = await response.json().catch(() => null);
  if (!data || data.ok !== true) {
    return { error: (data && data.error) || 'allocate failed', status: response.status === 200 ? 502 : response.status };
  }
  return { instance: env.REGISTRY.get(env.REGISTRY.idFromName('user-' + data.rank)), rank: data.rank, regionMatched: !!data.regionMatched };
}

/**
 * 注册表请求的分片路由（G4-K04b）。三种情形：
 * ① 请求自带路由号（bootstrap/heartbeat/devices/unbootstrap，以及 identity 复用已有身份）
 *    → 按 `routingInstanceFor(code)` 走；旧 6 位码自动落回分片前的 `global`，K04a 的导流在这里同样生效。
 * ② `identity` **不带** code = 首次铸造 → 向 AdminDO 取候选台号，落到 `user-<rank>`；
 *    该台自己判容量（§14.3），满了就把这个候选当证据换下一台再试。
 * ③ `login`/`search`/`verify` 按昵称或 fp 寻址，昵称目录要 K06 才接上（fp 根本没有目录，
 *    §14.6 已裁决不建）→ 本块仍交给 `global`，并在下面如实登记为未闭合。
 *
 * 没有 code 的 code-寻址请求也走 ③ 那条兜底支路，为的是让 DO 报出它一贯的「unknown code」，
 * 而不是我在这儿另造一套错误文本——同一个错误有两个出处就是第二处接缝。
 */
async function routeRegistryRequest(request, env) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/registry/, '') || '/';
  const legacy = () => registryInstance(env).fetch(request);
  if (sub === '/login' && request.method === 'POST') return await handleLogin(request, env);
  if (sub === '/search' && request.method === 'GET') return await handleSearch(request, env);
  if (sub === '/verify' && request.method === 'POST') return await handleVerify(request, env);
  if (sub === '/resolve-peers' && request.method === 'POST') return await handleResolvePeers(request, env);

  let code = null;
  let raw = null;
  if (request.method === 'GET') {
    code = url.searchParams.get('code');
  } else {
    raw = await request.text();
    try { code = JSON.parse(raw).code; } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  }
  code = String(code || '').trim();
  if (!code) {
    // 没有键可路由。identity 是唯一「本来就没有 code」的合法请求：那就是首次铸造。
    if (sub === '/identity') {
      if (!env.ADMIN) return json({ ok: false, error: 'cluster admin is not bound' }, 503);
      return identityNewAccount(request, env, raw);
    }
    return legacy();
  }

  // 旧码的 identity 有额外语义：它既要能跟随别名，也要在**第一次**旧码登录时完成被动换号。
  if (sub === '/identity' && request.method === 'POST' && legacyCodeKey(code) !== null) {
    const legacyAuth = await requireSessionAuth(request, env, { expectCode: code });
    if (legacyAuth.error) return legacyAuth.error;
    return await identityLegacy(request, env, raw, code);
  }

  const target = await aliasTarget(env, code);
  if (target.expired) return expiredAliasResponse(code);
  if (target.error) return json({ ok: false, error: target.error }, 503);
  const isAuthHandshake = sub === '/auth/challenge' || sub === '/auth/verify';
  let auth = null;
  if (!isAuthHandshake) {
    auth = await requireSessionAuth(request, env, { expectCode: target.code });
    if (auth.error) return auth.error;
  }
  let outgoing = request;
  let parsedBody = null;
  if (request.method === 'GET') {
    if (target.code !== code) {
      code = target.code;
      const rewritten = new URL(url.toString());
      rewritten.searchParams.set('code', code);
      outgoing = new Request(rewritten.toString(), request);
    }
  } else {
    // raw 已经被读走，即使不需要改写 code 也必须用原文重建，否则 DO 收到的是空请求。
    parsedBody = JSON.parse(raw);
    if (target.code !== code) {
      code = target.code;
      parsedBody.code = code;
      raw = JSON.stringify(parsedBody);
    }
    if ((sub === '/heartbeat' || sub === '/push-wake') && auth && !auth.skipped && auth.session && auth.session.deviceId && !parsedBody._sessionDeviceId) {
      parsedBody._sessionDeviceId = auth.session.deviceId;
      raw = JSON.stringify(parsedBody);
    }
    outgoing = rebuildRequest(request, raw);
  }
  const upstream = await forwardRegistry(env, code, outgoing, raw, request.method);
  if (sub === '/devices/revoke' && request.method === 'POST' && upstream.status === 200) {
    const text = await upstream.text();
    let revokeData = null;
    try { revokeData = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
    if (revokeData && revokeData.ok === true) {
      const kickCode = String(revokeData.code || code || '').trim();
      const kickDeviceId = String(revokeData.revoked || (parsedBody && parsedBody.deviceId) || '').trim();
      if (kickCode && kickDeviceId) {
        await kickDeviceOnRouters(env, kickCode, kickDeviceId, 'device-revoked');
      }
    }
    const rebuilt = new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
    if (target.renumbered) return annotateChanged(rebuilt, target.previousCode);
    return rebuilt;
  }
  if (target.renumbered) return annotateChanged(upstream, target.previousCode);
  return upstream;
}

async function kickDeviceOnRouters(env, code, deviceId, reason = 'device-revoked') {
  const shardId = routingInstanceFor(code);
  if (!shardId) return;
  const payload = { code, deviceId, reason };
  const kickOne = async (kind, ns) => {
    if (!ns) return;
    try {
      const forwarded = await maybeForwardClusterDelivery(env, {
        kind,
        subPath: '/kick',
        targetCode: code,
        payload
      });
      if (forwarded) return;
      await ns.get(ns.idFromName(shardId)).fetch(new Request(`https://internal/${kind}/kick`, {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(payload)
      }));
    } catch { /* best-effort kick */ }
  };
  await Promise.all([kickOne('signal', env.SIGNAL), kickOne('relay', env.RELAY)]);
}

async function pubMatchesFingerprint(pub, expectedFp) {
  const x = typeof (pub && pub.x25519) === 'string' ? pub.x25519.trim() : '';
  const target = String(expectedFp || '').trim().toUpperCase();
  if (!x || !target) return false;
  const formatFp = buf => [...new Uint8Array(buf)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  try {
    const norm = x.replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(padded);
    const rawBytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) rawBytes[i] = bin.charCodeAt(i);
    if (formatFp(await crypto.subtle.digest('SHA-256', rawBytes)) === target) return true;
  } catch { /* ignore non-base64url */ }
  if (formatFp(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x))) === target) return true;
  return false;
}

async function forwardRegistry(env, code, request, raw, method) {
  const instance = registryInstanceForCode(env, code);
  if (instance === null) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(request);
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
  const hint = renumberHint(parsed);
  if (!hint) return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  // 别名还没提交，但旧记录上的墓碑已经指向新台。跟随一次；这不是第二条换号路径，
  // 只是把同一次换号的后半段补完。
  const next = registryInstanceForCode(env, hint);
  if (!next) return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  let nextRequest;
  if (method === 'GET') {
    const rewritten = new URL(request.url);
    rewritten.searchParams.set('code', hint);
    nextRequest = new Request(rewritten.toString(), request);
  } else {
    const body = JSON.parse(raw);
    body.code = hint;
    nextRequest = rebuildRequest(request, JSON.stringify(body));
  }
  return annotateChanged(await next.fetch(nextRequest), code);
}

async function identityLegacy(request, env, raw, oldCode) {
  const body = JSON.parse(raw);
  const info = await aliasResolve(env, oldCode);
  if (info.error) return json({ ok: false, error: info.error }, 503);
  if (info.found && info.state === 'expired') {
    // 投递地址过期了，但本人仍可能拿着旧设备来报到。只有旧记录墓碑明确指向新台时才放行，
    // 且不恢复别名——旧号对外仍然按「已换号 180 天」处理。
    const account = await registryAsk(env, '/account?code=' + encodeURIComponent(oldCode), oldCode);
    const hint = account.body && account.body.renumberedTo;
    if (!hint) return expiredAliasResponse(oldCode);
    return await forwardToNewCode(request, env, raw, oldCode, hint);
  }
  if (info.found) {
    if (info.state === 'leased') {
      const account = await registryAsk(env, '/account?code=' + encodeURIComponent(oldCode), oldCode);
      if (!account.body || account.body.ok !== true) {
        return json({ ok: false, error: 'legacy account lookup failed', renumberPending: true }, 503);
      }
      const hint = account.body.renumberedTo;
      if (hint && hint !== info.routeId) {
        return json({ ok: false, error: 'route id changed', code: hint, previousCode: oldCode, renumbered: true }, 409);
      }
      if (!hint) {
        if (account.body.exists !== true || String(account.body.fp || '') !== String(body.fp || '')) {
          return json({ ok: false, error: 'fp does not own this legacy account' }, 403);
        }
        const exported = await registryAsk(env, '/export?code=' + encodeURIComponent(oldCode), oldCode);
        if (!exported.body || exported.body.ok !== true || !exported.body.user) {
          return json({ ok: false, error: 'legacy account export failed', renumberPending: true }, 503);
        }
        const finished = await finishRenumber(env, exported.body.user, info.routeId);
        if (!finished.ok) return json({ ok: false, error: finished.error, renumberPending: true }, finished.status || 503);
      }
    }
    const target = await aliasTarget(env, oldCode);
    if (target.expired) return expiredAliasResponse(oldCode);
    if (target.error) return json({ ok: false, error: target.error }, 503);
    return annotateChanged(await forwardToNewCode(request, env, raw, oldCode, target.code), oldCode);
  }

  // 没有别名：这是第一次用旧码登录。先让旧台按原逻辑登记设备，成功后再搬去新台。
  const instance = registryInstanceForCode(env, oldCode);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
  const hint = renumberHint(parsed);
  if (hint) return annotateChanged(await forwardToNewCode(request, env, raw, oldCode, hint), oldCode);
  if (!(upstream.status === 200 && parsed && parsed.ok === true && parsed.existed === true)) {
    return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  }
  const result = await renumberLegacyAccount(env, oldCode, body.fp);
  if (result.code && result.code !== oldCode) {
    parsed.code = result.code;
    parsed.previousCode = oldCode;
    parsed.renumbered = true;
    if (result.aliasPending) parsed.aliasPending = true;
    return json(parsed, 200);
  }
  // 换号失败不能反过来把登录打死：旧账号仍在，照常返回原响应，但如实标记本次未完成。
  if (result.error && !result.skipped) parsed.renumberPending = true;
  return json(parsed, upstream.status);
}

async function forwardToNewCode(request, env, raw, previousCode, newCode) {
  const body = JSON.parse(raw);
  body.code = newCode;
  const next = rebuildRequest(request, JSON.stringify(body));
  const instance = registryInstanceForCode(env, newCode);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(next);
  return annotateChanged(upstream, previousCode);
}

/**
 * 登录是唯一「输入里没有 code」却可能命中旧账号的入口。三步：
 * ① 旧台按昵称+密码登录；若已换号，旧记录会交出 new code（但不会在老记录上登记设备）；
 * ② 若旧台密码已过期（换号后在新台改过密码），昵称锁已 rekey 到新号，按 code+fp 重新认证；
 * ③ 若这是第一次登录旧号，登录成功后立刻换号，并把设备随导出记录一起搬走。
 */
async function handleLogin(request, env) {
  const raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const nick = String(body && body.nick || '').trim();
  const hasCred = typeof (body && body.credentialCode) === 'string' && body.credentialCode.trim().length > 0;
  const hasPassword = typeof (body && body.password) === 'string';
  if (!nick || (!hasCred && !hasPassword)) {
    return json({ ok: false, error: 'nick and credentialCode (or legacy password) required' }, 400);
  }
  // G4-K08：12 位身份码凭证（credentialCode）先在边缘过校验位，错字当场拦下、一次 DO 都不碰。
  if (hasCred) {
    const checked = validateCredentialCode(body.credentialCode);
    if (!checked.ok) return json({ ok: false, error: 'invalid credential code', reason: checked.reason }, 400);
  }
  // G4-K08：40 bit 熵不靠熵抗猜测，必须按 IP + 按昵称双维度设连续失败冷却锁定。
  const failIpKey = `ip:${clientAddress(request)}|login-fail`;
  const failNickKey = `nick:${nickKey(nick)}|login-fail`;
  const cooldown = checkAuthCooldown(authFailureBuckets, [failIpKey, failNickKey]);
  if (cooldown.blocked) return rateLimited('/login', cooldown.retryAfter);

  const guarded = edgeGuard(request, 'login', [`nick:${nickKey(nick)}|login`], 12);
  if (guarded) return guarded;

  const finalize = response => {
    if (response.status === 403) {
      const outcome = recordAuthFailure(authFailureBuckets, [failIpKey, failNickKey]);
      if (outcome.locked) response.headers.set('retry-after', String(outcome.retryAfter));
    } else if (response.status === 200) {
      // 登录成功只清昵称失败计数，不清 IP 计数（防攻击者用自己小号反复清零 IP 锁定）。
      clearAuthFailures(authFailureBuckets, [failNickKey]);
    }
    return response;
  };

  // G4-K06：优先查 NickIndexDO，集群分片上的新账号/已换号账号直达目标台，不必先打 global。
  if (env.NICKINDEX) {
    const lookup = await nickShardCall(env, nick, '/lookup', { nick });
    const routeId = lookup.body && lookup.body.found ? lookup.body.routeId : null;
    if (routeId && parseRouteId(routeId) !== null) {
      const direct = await registryPost(env, routeId, '/login-by-code', {
        ...body, code: routeId, fp: lookup.body.fp
      });
      if (direct.status === 404) {
        await releaseNickLock(env, nick, routeId).catch(() => null);
      } else if (direct.body) {
        return finalize(json(direct.body, direct.status));
      }
    }
  }

  const upstream = await registryInstance(env).fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
  if (upstream.status === 200 && parsed && parsed.ok === true) {
    if (parseRouteId(parsed.code) !== null && parsed.previousCode) {
      return finalize(await syncLoginToNewCode(env, parsed, body));
    }
    if (legacyCodeKey(parsed.code) !== null) {
      const result = await renumberLegacyAccount(env, parsed.code, parsed.fp);
      if (result.code && result.code !== parsed.code) {
        parsed.code = result.code;
        parsed.previousCode = result.previousCode || parsed.code;
        parsed.renumbered = true;
        if (result.aliasPending) parsed.aliasPending = true;
        return finalize(json(parsed, 200));
      }
      if (result.error && !result.skipped) parsed.renumberPending = true;
    }
    return finalize(json(parsed, upstream.status));
  }

  if ((upstream.status === 403 || upstream.status === 404) && env.NICKINDEX) {
    const lookup = await nickShardCall(env, nick, '/lookup', { nick });
    const routeId = lookup.body && lookup.body.found ? lookup.body.routeId : null;
    if (routeId && parseRouteId(routeId) !== null) {
      const retry = await registryPost(env, routeId, '/login-by-code', {
        ...body, code: routeId, fp: lookup.body.fp
      });
      if (retry.body && (retry.body.ok === true || retry.status === 409)) {
        // 409 是设备槽满这类**凭证已经正确**之后的拒绝，必须原样回给用户；
        // 继续回旧台的 403 会把「设备太多」伪装成「凭证错误」。
        if (retry.body.ok === true) retry.body.renumbered = true;
        return finalize(json(retry.body, retry.status));
      }
    }
  }
  return finalize(new Response(text, { status: upstream.status, headers: responseHeaders(upstream) }));
}

async function syncLoginToNewCode(env, parsed, loginBody) {
  const identity = await registryPost(env, parsed.code, '/identity', {
    code: parsed.code, fp: parsed.fp, pub: parsed.pub,
    deviceId: loginBody.deviceId, platform: loginBody.platform, deviceLabel: loginBody.deviceLabel
  });
  if (!identity.body || identity.body.ok !== true) {
    return json({ ...parsed, needsIdentitySync: true }, 200);
  }
  return json({
    ...parsed, ...identity.body,
    code: parsed.code, previousCode: parsed.previousCode || null, renumbered: true,
    recovery: parsed.recovery, nick: parsed.nick, listed: parsed.listed
  }, 200);
}

/**
 * `identity` 的铸造路径。候选台号只是 AdminDO 的**建议**，容量真值在该台自己那里（§14.3），
 * 所以这里必须把「该台已满」当成一次正常的换台信号：转达给成员表（下一次候选自然跳过它），
 * 然后重新取候选。上限取「在册台数 + 2」而不是拍一个常数——全部住满时最后一定会追加一台新服务器
 * （§14.7 的正常路径），多给的两次就是留给那一次追加的。
 */
async function identityNewAccount(request, env, raw) {
  let parsedBody = {};
  if (raw) {
    try {
      const b = JSON.parse(raw);
      if (b && typeof b === 'object') parsedBody = b;
    } catch { /* ignore */ }
  }
  const accessGate = await verifyEncryptedRegistration(env, request, parsedBody);
  if (!accessGate.ok) return json(accessGate.body || { ok: false, error: 'encrypted_access_required' }, accessGate.status || 403);

  const gate = await evaluateRegistrationGates(env, request, parsedBody);
  if (!gate.ok) return json(gate.body || { ok: false, error: 'registration gate rejected' }, gate.status || 403);

  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  let preferredRegion = String(request.headers.get('x-cfw-region') || '').trim().toLowerCase();
  if (!preferredRegion && parsedBody && parsedBody.region) {
    preferredRegion = String(parsedBody.region).trim().toLowerCase();
  }
  let lastStatus = 503;
  let lastError = 'no server has room for a new registration';
  for (let attempt = 0; attempt < 40; attempt++) {
    const allocated = await allocateRankInstance(env, preferredRegion);
    if (allocated.error) return json({ ok: false, error: allocated.error }, allocated.status);
    const regReq = rebuildRequest(request, raw);
    const regHeaders = new Headers(regReq.headers);
    regHeaders.set('x-cfw-new-registration', '1');
    const upstream = await allocated.instance.fetch(new Request(regReq.url, { method: regReq.method, headers: regHeaders, body: raw }));
    const text = await upstream.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
    if (!(parsed && parsed.reason === 'server-full')) {
      if (upstream.status === 200 && parsed && parsed.ok && !parsed.existed) {
        await admin.fetch(new Request('https://internal/admin/consume', {
          method: 'POST',
          headers: internalHeaders(env),
          body: JSON.stringify({ rank: allocated.rank })
        }));
        await finalizeRegistrationGates(env, gate, parsed.code);
        await consumeEncryptedRegistration(env, accessGate);
      }
      return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
    }
    lastStatus = upstream.status;
    lastError = parsed.error || 'server at capacity';
    await admin.fetch(new Request('https://internal/admin/report-full', {
      method: 'POST', headers: internalHeaders(env), body: JSON.stringify({ rank: allocated.rank })
    }));
  }
  return json({ ok: false, error: lastError, detail: 'candidate rotation exhausted' }, lastStatus === 507 ? 507 : 503);
}

/**
 * 面向内置治理模块（auto-scaler / account-reaper）的受控运维原语，
 * 仅在 Center 内部通过 /admin/mods/action 或 scheduled() 注入，绝不暴露给外部模块。
 */
function createAdminOps(env) {
  return {
    async getClusterSummary() {
      if (!env || !env.ADMIN) {
        return { ok: false, servers: [], counts: { total: 0, active: 0, sealed: 0, full: 0 }, totalUsers: 0 };
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/cluster', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        return { ok: false, servers: [], counts: { total: 0, active: 0, sealed: 0, full: 0 }, totalUsers: 0 };
      }
      let totalUsers = 0;
      const enriched = await Promise.all((data.servers || []).map(async server => {
        try {
          if (env.REGISTRY) {
            const reg = env.REGISTRY.get(env.REGISTRY.idFromName('user-' + server.rank));
            const reply = await reg.fetch(new Request('https://internal/registry/admin-accounts?summary=1', {
              method: 'GET',
              headers: internalHeaders(env)
            }));
            const summary = await reply.json().catch(() => null);
            if (reply.status === 200 && summary && summary.ok === true && Number.isInteger(summary.used)) {
              totalUsers += summary.used;
              return { ...server, used: summary.used, remaining: summary.remaining, limit: summary.limit };
            }
          }
        } catch { /* single shard unavailable */ }
        const fallbackUsed = Number.isInteger(server.approxUsed) ? server.approxUsed : 0;
        totalUsers += fallbackUsed;
        return { ...server, used: fallbackUsed, remaining: Math.max(0, 100 - fallbackUsed) };
      }));
      return {
        ok: true,
        servers: enriched,
        counts: data.counts || { total: enriched.length, active: 0, sealed: 0, full: 0 },
        totalUsers
      };
    },

    async joinShard(rank) {
      if (!env || !env.ADMIN) return { ok: false, error: 'AdminDO is not bound' };
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/cluster/join', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(rank === undefined ? {} : { rank })
      }));
      return await res.json().catch(() => ({ ok: false, error: 'join failed' }));
    },

    async syncShardLoad(updates) {
      if (!env || !env.ADMIN || !Array.isArray(updates) || !updates.length) {
        return { ok: true, synced: 0, reopened: [] };
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/sync-load', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ updates })
      }));
      return await res.json().catch(() => ({ ok: false, synced: 0, reopened: [] }));
    },

    async pruneAllShards({ before, unbootstrappedBefore = null, dryRun = true, namespace = '', protectedCodes = [], protectedFps = [] } = {}) {
      const router = await routerTargets(env);
      const headers = internalHeaders(env);
      const regBody = JSON.stringify({
        before,
        unbootstrappedBefore,
        dryRun: dryRun !== false,
        namespace,
        protectedCodes,
        protectedFps
      });
      const routerBody = JSON.stringify({ before, dryRun: dryRun !== false });

      const perShard = await Promise.all(router.names.map(async name => {
        const rankMatch = /^user-(\d+)$/.exec(name);
        const rank = rankMatch ? Number(rankMatch[1]) : null;
        let regData = null;
        let sigData = null;
        let relData = null;
        try {
          if (env.REGISTRY) {
            const r = await env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(
              new Request('https://internal/registry/prune', { method: 'POST', headers, body: regBody })
            );
            regData = await r.json().catch(() => null);
          }
        } catch { /* isolated */ }
        try {
          if (env.SIGNAL) {
            const s = await env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(
              new Request('https://internal/signal/prune', { method: 'POST', headers, body: routerBody })
            );
            sigData = await s.json().catch(() => null);
          }
        } catch { /* isolated */ }
        try {
          if (env.RELAY) {
            const rl = await env.RELAY.get(env.RELAY.idFromName(name)).fetch(
              new Request('https://internal/relay/prune', { method: 'POST', headers, body: routerBody })
            );
            relData = await rl.json().catch(() => null);
          }
        } catch { /* isolated */ }
        return {
          instance: name,
          rank,
          ok: Boolean(regData && regData.ok),
          matched: Number((regData && regData.matched) || 0),
          ghostMatched: Number((regData && regData.ghostMatched) || 0),
          dormantMatched: Number((regData && regData.dormantMatched) || 0),
          skippedProtected: Number((regData && regData.skippedProtected) || 0),
          deleted: Number((regData && regData.deleted) || 0),
          ghostDeleted: Number((regData && regData.ghostDeleted) || 0),
          dormantDeleted: Number((regData && regData.dormantDeleted) || 0),
          accounts: regData && Number.isInteger(regData.accounts) ? regData.accounts : null,
          deletedAccounts: Array.isArray(regData && regData.deletedAccounts) ? regData.deletedAccounts : [],
          signalDeleted: Number((sigData && sigData.deleted) || 0),
          relayDeleted: Number((relData && relData.deleted) || 0)
        };
      }));

      return {
        ok: perShard.every(item => item.ok),
        instances: router.names,
        ranksSource: router.source,
        perShard
      };
    },

    async releaseNickLock(nick, code) {
      if (!env || !env.NICKINDEX || !nick || !code) return { ok: true, skipped: true };
      return await releaseNickLock(env, nick, code);
    }
  };
}

function requireExternalAdmin(request, env) {
  const expected = String(env.ADMIN_RESET_TOKEN || '');
  const provided = String(request.headers.get('x-admin-token') || '');
  if (!expected || !provided || !timingSafeEqualStr(provided, expected)) return json({ ok: false, error: 'unauthorized' }, 401);
  return null;
}

async function hashAuditIp(request) {
  const raw = clientAddress(request);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cfw-audit:' + raw));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

async function recordAdminAudit(env, request, { action, targetRank = null, status = 200, ok = true }) {
  if (!env.ADMIN) return;
  try {
    const ipHash = await hashAuditIp(request);
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    await admin.fetch(new Request('https://internal/admin/audit/record', {
      method: 'POST',
      headers: internalHeaders(env),
      body: JSON.stringify({ action, targetRank, status, ok, ipHash })
    }));
  } catch { /* 审计落库失败不掩盖主响应 */ }
}

/**
 * G4-K09：无状态 Session Token 守卫（封堵 A-009 P0）。
 * - 配置了 `SESSION_SECRET` 时严格验签、验过期，并校验令牌归属（路由号或发送方 fp）；
 * - 生产环境（`CFW_ENV === 'production'`）未配密钥时 fail-closed 返回 503，绝不静默降级；
 * - 非生产单测未配密钥时显式跳过，避免破坏不测试认证的正交单测夹具。
 */
async function requireSessionAuth(request, env, { expectCode = null, expectSender = null } = {}) {
  const secret = String(env && env.SESSION_SECRET || '');
  if (!secret) {
    if (String(env && env.CFW_ENV || 'dev') === 'production') {
      return { error: json({ ok: false, error: 'session auth secret is not configured' }, 503) };
    }
    return { ok: true, skipped: true, session: null };
  }
  const token = extractSessionToken(request);
  const verified = await verifySessionToken(token, secret);
  if (!verified.ok) {
    return { error: json({ ok: false, error: 'session authentication required', reason: verified.reason }, 401) };
  }
  const session = verified.session;
  if (expectCode !== null && session.code !== String(expectCode)) {
    return { error: json({ ok: false, error: 'session does not own this route id' }, 403) };
  }
  if (expectSender !== null && session.fp !== String(expectSender) && session.code !== String(expectSender)) {
    return { error: json({ ok: false, error: 'session cannot spoof another sender' }, 403) };
  }
  return { ok: true, skipped: false, session };
}

function responseHeaders(upstream) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-expose-headers': 'retry-after'
  };
}

async function handleRelayPresence(request, env) {
  const auth = await requireSessionAuth(request, env);
  if (auth.error) return auth.error;
  let body = null;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const rawCodes = Array.isArray(body && body.codes) ? body.codes : [];
  const byShard = new Map();
  const online = {};
  let count = 0;
  for (const item of rawCodes) {
    if (typeof item !== 'string') continue;
    const c = item.trim();
    if (!c || Object.prototype.hasOwnProperty.call(online, c)) continue;
    online[c] = false;
    count++;
    const shardId = routingInstanceFor(c);
    if (shardId) {
      let list = byShard.get(shardId);
      if (!list) {
        list = [];
        byShard.set(shardId, list);
      }
      list.push(c);
    }
    if (count >= 200) break;
  }
  const entries = [...byShard.entries()];
  if (entries.length) {
    const results = await Promise.all(entries.map(async ([shardId, shardCodes]) => {
      try {
        const stub = env.RELAY.get(env.RELAY.idFromName(shardId));
        const resp = await stub.fetch(new Request('https://internal/relay/presence', {
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ codes: shardCodes })
        }));
        const data = await resp.json().catch(() => null);
        return (data && data.ok && data.online && typeof data.online === 'object') ? data.online : {};
      } catch {
        return {};
      }
    }));
    for (const shardOnline of results) {
      for (const [k, v] of Object.entries(shardOnline)) {
        online[k] = !!v;
      }
    }
  }
  return json({ ok: true, online }, 200);
}

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.hitv.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' }
];

async function buildEphemeralTurnEntry(turnUrlsRaw, turnSecret, subjectTag, ttlSec = 3600) {
  const urls = String(turnUrlsRaw || '').split(',').map(s => s.trim()).filter(Boolean);
  const secret = String(turnSecret || '').trim();
  if (!urls.length || !secret) return null;
  const expiry = Math.floor(Date.now() / 1000) + Math.max(300, Math.min(7200, Number(ttlSec) || 3600));
  // 使用单向哈希脱敏标签而非明文路由号，避免 TURN 侧日志关联真实账号
  const tagDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cfw-turn:${secret}:${String(subjectTag || 'cfw')}`));
  const opaqueTag = [...new Uint8Array(tagDigest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
  const username = `${expiry}:${opaqueTag}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(username));
  const bytes = new Uint8Array(sig);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const credential = btoa(bin);
  return { urls: urls.length === 1 ? urls[0] : urls, username, credential };
}

async function handleRelayIce(request, env) {
  const auth = await requireSessionAuth(request, env);
  if (auth.error) return auth.error;
  const iceServers = DEFAULT_ICE_SERVERS.map(item => ({ ...item }));
  let hasTurn = false;
  const ttlSec = 3600;
  try {
    if (env.TURN_URLS && env.TURN_SECRET) {
      const turnEntry = await buildEphemeralTurnEntry(env.TURN_URLS, env.TURN_SECRET, auth.session && auth.session.code, ttlSec);
      if (turnEntry) {
        iceServers.push(turnEntry);
        hasTurn = true;
      }
    }
    if (env.TURN_ICE_JSON) {
      const extra = JSON.parse(String(env.TURN_ICE_JSON));
      if (Array.isArray(extra)) {
        for (const item of extra) {
          if (item && item.urls) {
            iceServers.push(item);
            const u = Array.isArray(item.urls) ? item.urls.join(',') : String(item.urls);
            if (/^turns?:/i.test(u) || /turns?:/i.test(u)) hasTurn = true;
          }
        }
      }
    }
  } catch { /* ignore malformed optional TURN env */ }
  return json({ ok: true, ttlSec, hasTurn, iceServers }, 200);
}

function isEphemeralWakeData(data) {
  const t = typeof (data && data.t) === 'string' ? data.t : '';
  return t.startsWith('call-') || EPHEMERAL_WAKE_TYPES.has(t);
}

export async function dispatchUnifiedPushWake(env, {
  targetCode,
  targetDeviceId = null,
  sourceDeviceId = null,
  fetchImpl = null,
  rateMap = pushWakeBuckets,
  now = Date.now(),
  timeoutMs = 3000
} = {}) {
  const rawCode = String(targetCode || '').trim();
  if (!env || !env.REGISTRY || !rawCode) {
    return { ok: false, sent: 0, skipped: 'missing_env_or_code' };
  }
  let resolvedCode = rawCode;
  try {
    const resolved = await aliasTarget(env, rawCode);
    if (resolved && resolved.expired) return { ok: false, sent: 0, skipped: 'expired_alias' };
    if (resolved && resolved.code) resolvedCode = resolved.code;
  } catch { /* fallback to rawCode */ }

  const ask = await registryAsk(env, '/push-wake-targets?code=' + encodeURIComponent(resolvedCode), resolvedCode).catch(() => null);
  const targets = (ask && ask.body && ask.body.ok && Array.isArray(ask.body.targets)) ? ask.body.targets : [];
  if (!targets.length) return { ok: true, sent: 0, targets: 0 };

  const wantedDevice = targetDeviceId ? String(targetDeviceId).trim() : '';
  const senderDevice = sourceDeviceId ? String(sourceDeviceId).trim() : '';
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') return { ok: false, sent: 0, skipped: 'fetch_unavailable' };

  let sent = 0;
  let rateLimitedCount = 0;
  let blockedCount = 0;
  const results = [];

  for (const item of targets) {
    if (!item || !item.deviceId || !item.endpoint) continue;
    if (wantedDevice && item.deviceId !== wantedDevice) continue;
    if (senderDevice && item.deviceId === senderDevice) continue;

    const check = validatePushWakeEndpoint(item.endpoint);
    if (!check.ok) {
      blockedCount++;
      results.push({ deviceId: item.deviceId, ok: false, blocked: true, error: check.error });
      continue;
    }

    const rateKey = `wake:${resolvedCode}|${item.deviceId}`;
    const lastSent = Number(rateMap.get(rateKey) || 0);
    if (lastSent > 0 && now - lastSent < PUSH_WAKE_COOLDOWN_MS) {
      rateLimitedCount++;
      results.push({ deviceId: item.deviceId, ok: false, rateLimited: true });
      continue;
    }

    if (rateMap.size >= PUSH_WAKE_MAX_BUCKETS) {
      for (const [k, ts] of rateMap) {
        if (now - ts >= PUSH_WAKE_COOLDOWN_MS) rateMap.delete(k);
      }
      while (rateMap.size >= PUSH_WAKE_MAX_BUCKETS) {
        const oldest = rateMap.keys().next().value;
        if (oldest === undefined) break;
        rateMap.delete(oldest);
      }
    }
    rateMap.set(rateKey, now);

    try {
      const fetchOpts = {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: PUSH_WAKE_PAYLOAD,
        redirect: 'manual'
      };
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && timeoutMs > 0) {
        fetchOpts.signal = AbortSignal.timeout(timeoutMs);
      }
      const resp = await doFetch(check.endpoint, fetchOpts);
      sent++;
      results.push({ deviceId: item.deviceId, ok: resp ? resp.ok !== false : true, status: resp ? resp.status : 0 });
    } catch (err) {
      results.push({ deviceId: item.deviceId, ok: false, error: String((err && err.message) || err) });
    }
  }
  return { ok: true, sent, rateLimited: rateLimitedCount, blocked: blockedCount, results };
}

function schedulePushWake(ctx, env, opts) {
  const p = dispatchUnifiedPushWake(env, opts).catch(() => null);
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(p);
  }
  return p;
}

/**
 * 核心无状态盲扇出（POST /relay/fanout & POST /signal/fanout）：
 * - 零落盘、不解析密文内容、严格 Session 鉴权与防放大限流；
 * - 并行按目标路由号解析换号别名、跨核高速路转发或投递到对应分片 DO。
 */
async function handleFanout(kind, request, env, ctx = null) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_FANOUT_BODY_BYTES) {
    return json({ ok: false, error: 'fanout payload exceeds 64KB limit' }, 413);
  }
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return json({ ok: false, error: 'invalid json body' }, 400);
  }

  const hasExplicitFrom = typeof parsed.from === 'string' && parsed.from.trim().length > 0;
  const auth = await requireSessionAuth(request, env, {
    expectSender: hasExplicitFrom ? parsed.from : null
  });
  if (auth.error) return auth.error;
  const senderFrom = hasExplicitFrom
    ? parsed.from
    : String((auth.session && (auth.session.code || auth.session.fp)) || '');

  if (!Array.isArray(parsed.targets)) {
    return json({ ok: false, error: 'targets array required' }, 400);
  }
  const seen = new Set();
  const uniqueTargets = [];
  for (const item of parsed.targets) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    uniqueTargets.push(trimmed);
  }
  if (!uniqueTargets.length) {
    return json({ ok: false, error: 'targets must contain at least one route code' }, 400);
  }
  const maxTargets = maxFanoutFor(env);
  if (uniqueTargets.length > maxTargets) {
    return json({ ok: false, error: 'too many fanout targets', maxTargets }, 400);
  }

  const perTargetData = (parsed.perTargetData && typeof parsed.perTargetData === 'object' && !Array.isArray(parsed.perTargetData))
    ? parsed.perTargetData
    : null;
  if (parsed.data === undefined && !perTargetData) {
    return json({ ok: false, error: 'data or perTargetData required' }, 400);
  }

  const guarded = edgeGuard(
    request,
    `${kind}-fanout`,
    [`id:${(auth.session && auth.session.code) || senderFrom || 'anon'}|${kind}-fanout`],
    30
  );
  if (guarded) return guarded;

  const ns = kind === 'signal' ? env.SIGNAL : env.RELAY;
  const fwdHeaders = forwardClientHeaders(request);
  // 按 aliasShardOf 分桶批量解析别名：每桶 1 次 /resolve-batch，替代逐目标 /resolve。
  const aliasMap = await aliasTargets(env, uniqueTargets);

  const results = await Promise.all(uniqueTargets.map(async rawTarget => {
    try {
      const target = aliasMap.get(rawTarget) || { code: rawTarget };
      if (target.expired) {
        return { to: rawTarget, resolvedTo: rawTarget, ok: false, status: 410, delivered: false, queued: false, error: 'recipient-renumbered' };
      }
      if (target.error) {
        return { to: rawTarget, resolvedTo: rawTarget, ok: false, status: 503, delivered: false, queued: false, error: target.error };
      }
      const shardId = routingInstanceFor(target.code);
      if (shardId === null) {
        return { to: rawTarget, resolvedTo: target.code, ok: false, status: 400, delivered: false, queued: false, error: 'unroutable target' };
      }

      let targetData;
      if (perTargetData && Object.prototype.hasOwnProperty.call(perTargetData, rawTarget) && perTargetData[rawTarget] !== undefined) {
        targetData = perTargetData[rawTarget];
      } else if (perTargetData && Object.prototype.hasOwnProperty.call(perTargetData, target.code) && perTargetData[target.code] !== undefined) {
        targetData = perTargetData[target.code];
      } else {
        targetData = parsed.data;
      }
      if (targetData === undefined || targetData === null || typeof targetData !== 'object') {
        return { to: rawTarget, resolvedTo: target.code, ok: false, status: 400, delivered: false, queued: false, error: 'missing target data' };
      }

      const itemPayload = {
        to: target.code,
        from: senderFrom,
        ...(parsed.fromDeviceId !== undefined ? { fromDeviceId: parsed.fromDeviceId } : {}),
        data: targetData
      };

      let res = await maybeForwardClusterDelivery(env, {
        kind,
        subPath: '/send',
        targetCode: target.code,
        payload: itemPayload
      });
      if (!res) {
        if (!ns) {
          return { to: rawTarget, resolvedTo: target.code, ok: false, status: 503, delivered: false, queued: false, error: `${kind} namespace unavailable` };
        }
        res = await ns.get(ns.idFromName(shardId)).fetch(new Request(`https://internal/${kind}/send`, {
          method: 'POST',
          headers: fwdHeaders,
          body: JSON.stringify(itemPayload)
        }));
      }

      const body = await res.json().catch(() => null);
      const ok = res.ok && (!body || body.ok !== false);
      const delivered = Boolean(body && body.delivered);
      const queued = Boolean(body && (body.queued || body.pendingCount > 0 || (body.stashed && !delivered)));
      return {
        to: rawTarget,
        resolvedTo: target.code,
        ok,
        status: res.status,
        delivered,
        queued,
        ephemeral: isEphemeralWakeData(targetData),
        ...(ok ? {} : { error: (body && body.error) || `HTTP ${res.status}` })
      };
    } catch (err) {
      return {
        to: rawTarget,
        resolvedTo: rawTarget,
        ok: false,
        status: 500,
        delivered: false,
        queued: false,
        error: String((err && err.message) || err)
      };
    }
  }));

  let delivered = 0;
  let queued = 0;
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed++;
    else if (r.delivered) delivered++;
    else if (r.queued) queued++;
    if (r.ok && !r.delivered && !r.ephemeral && r.resolvedTo) {
      schedulePushWake(ctx, env, {
        targetCode: r.resolvedTo,
        sourceDeviceId: parsed.fromDeviceId || null
      });
    }
  }

  return json({
    ok: true,
    kind,
    totalTargets: uniqueTargets.length,
    delivered,
    queued,
    failed,
    results
  }, 200);
}

async function handleResolvePeers(request, env) {
  const auth = await requireSessionAuth(request, env);
  if (auth.error) return auth.error;
  let body = null;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const rawPeers = Array.isArray(body && body.peers) ? body.peers : [];
  const peers = [];
  const seen = new Set();
  for (const item of rawPeers) {
    const fp = String(item && item.fp || '').trim();
    const pubX25519 = String(item && item.pubX25519 || '').trim();
    if (!fp || !pubX25519 || seen.has(fp)) continue;
    seen.add(fp);
    peers.push({ fp, pubX25519 });
    if (peers.length >= 50) break;
  }
  if (!peers.length) return json({ ok: true, peers: [] }, 200);
  const shardNames = new Set(['global']);
  if (env.ADMIN) {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const stRes = await admin.fetch(new Request('https://internal/admin/cluster', { method: 'GET', headers: internalHeaders(env) }));
      const stData = await stRes.json().catch(() => null);
      if (stData && Array.isArray(stData.servers)) {
        for (const s of stData.servers) {
          if (Number.isInteger(s && s.rank) && s.rank >= 1) shardNames.add('user-' + s.rank);
        }
      }
    } catch {}
  }
  if (shardNames.size === 1) {
    for (let r = 1; r <= 3; r++) shardNames.add('user-' + r);
  }
  const byFp = new Map();
  await Promise.all([...shardNames].map(async name => {
    try {
      const stub = env.REGISTRY.get(env.REGISTRY.idFromName(name));
      const resp = await stub.fetch(new Request('https://internal/registry/resolve-peers', {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ peers })
      }));
      const data = await resp.json().catch(() => null);
      if (data && data.ok && Array.isArray(data.peers)) {
        for (const p of data.peers) {
          const prev = byFp.get(p.fp);
          if (!prev || Number(p.lastSeen || 0) >= Number(prev.lastSeen || 0)) byFp.set(p.fp, p);
        }
      }
    } catch {}
  }));
  const resolved = [...byFp.values()];
  const byRelayShard = new Map();
  for (const p of resolved) {
    const sid = routingInstanceFor(p.code);
    if (!sid) continue;
    let arr = byRelayShard.get(sid);
    if (!arr) { arr = []; byRelayShard.set(sid, arr); }
    arr.push(p.code);
  }
  const onlineMap = {};
  await Promise.all([...byRelayShard.entries()].map(async ([sid, codes]) => {
    try {
      const stub = env.RELAY.get(env.RELAY.idFromName(sid));
      const resp = await stub.fetch(new Request('https://internal/relay/presence', {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ codes })
      }));
      const data = await resp.json().catch(() => null);
      if (data && data.ok && data.online) Object.assign(onlineMap, data.online);
    } catch {}
  }));
  const out = resolved.map(p => ({ ...p, online: !!onlineMap[p.code] }));
  return json({ ok: true, peers: out }, 200);
}

/* ── 单连接双通道复用 WebSocket 桥接（/mux/ws，Linux Node 专属；CF Workers 自动回退 501） ── */
class VirtualMuxWebSocket {
  constructor(bridge, channel) {
    this._bridge = bridge;
    this.channel = channel;
    this.readyState = bridge.physicalReadyState();
    this._listeners = new Map();
  }
  accept() { /* 底层物理套接字已在升级时 accept */ }
  addEventListener(type, fn) {
    if (typeof fn !== 'function') return;
    let set = this._listeners.get(type);
    if (!set) {
      set = new Set();
      this._listeners.set(type, set);
    }
    set.add(fn);
  }
  removeEventListener(type, fn) {
    const set = this._listeners.get(type);
    if (set) set.delete(fn);
  }
  _emit(type, ev) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(ev); } catch { /* 隔离单监听器异常 */ }
    }
  }
  send(data) {
    if (this.readyState !== 1) return;
    this._bridge.sendFrom(this.channel, data);
  }
  ping(data) {
    if (this.readyState !== 1) return;
    this._bridge.pingFrom(this.channel, data);
  }
  close(code = 1000, reason = '') {
    this._bridge.closeFrom(this.channel, code, reason);
  }
}

function createMuxVirtualSockets(physicalWs) {
  let closed = !physicalWs || physicalWs.readyState !== 1;
  let ready = false;
  const earlyMessages = [];

  const bridge = {
    physicalReadyState() {
      return closed ? 3 : 1;
    },
    sendFrom(channel, data) {
      if (closed || !physicalWs || physicalWs.readyState !== 1) return;
      if (typeof data === 'string') {
        try {
          const parsed = JSON.parse(data);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            physicalWs.send(JSON.stringify({ _ch: channel, ...parsed }));
            return;
          }
        } catch { /* 非 JSON 文本原样透传 */ }
      }
      physicalWs.send(data);
    },
    pingFrom(channel, data) {
      // 仅 signal 虚拟通道转发 RFC 6455 Ping，避免双 DO 每 20s 产生重复 Ping；
      // 收到物理 Pong 后同步广播给双通道以同时刷新 lastSeen。
      if (channel !== 'signal') return;
      if (closed || !physicalWs || physicalWs.readyState !== 1) return;
      if (typeof physicalWs.ping === 'function') physicalWs.ping(data);
    },
    closeFrom(_channel, code = 1000, reason = '') {
      if (closed) return;
      closed = true;
      detachPhysicalListeners();
      signalWs.readyState = 3;
      relayWs.readyState = 3;
      try {
        if (physicalWs && physicalWs.readyState < 2) physicalWs.close(code, reason);
      } catch { /* 已断开 */ }
      const ev = { code, reason };
      signalWs._emit('close', ev);
      relayWs._emit('close', ev);
    }
  };

  const signalWs = new VirtualMuxWebSocket(bridge, 'signal');
  const relayWs = new VirtualMuxWebSocket(bridge, 'relay');

  function dispatchMessage(ev) {
    if (closed) return;
    const raw = ev && typeof ev.data === 'string' ? ev.data : '';
    let msg = null;
    if (raw) {
      try { msg = JSON.parse(raw); } catch { /* non-JSON */ }
    }
    const isPing = (msg && typeof msg === 'object' && (msg.t === 'ping' || (msg.data && msg.data.t === 'ping')))
      || (!msg && (raw.includes('"ping"') || raw.trim() === 'ping'));
    if (isPing) {
      // 刷新 SignalDO 活性但不产生重复 pong；由 RelayDO 回复唯一一条 mux pong。
      signalWs._emit('pong', { data: '' });
      relayWs._emit('message', ev);
      return;
    }
    if (msg && typeof msg === 'object') {
      if (msg.t === 'signal-ack' || (msg.data && msg.data.t === 'signal-ack') || msg._ch === 'signal') {
        relayWs._emit('pong', { data: '' });
        signalWs._emit('message', ev);
        return;
      }
      if (msg.t === 'watch' || msg._ch === 'relay') {
        signalWs._emit('pong', { data: '' });
        relayWs._emit('message', ev);
        return;
      }
    }
    signalWs._emit('pong', { data: '' });
    relayWs._emit('message', ev);
  }

  const onPhysicalMessage = ev => {
    if (closed) return;
    if (!ready) {
      // 握手窗口内的早期帧缓冲有上限：超限显式拒收，不再静默丢帧。
      if (earlyMessages.length >= 64) {
        bridge.closeFrom('mux', 1009, 'early_buffer_overflow');
        return;
      }
      earlyMessages.push(ev);
      return;
    }
    dispatchMessage(ev);
  };

  const onPhysicalPong = ev => {
    if (closed) return;
    signalWs._emit('pong', ev);
    relayWs._emit('pong', ev);
  };

  const onPhysicalClose = ev => {
    if (closed) return;
    closed = true;
    detachPhysicalListeners();
    signalWs.readyState = 3;
    relayWs.readyState = 3;
    const closeEv = ev || { code: 1000, reason: '' };
    signalWs._emit('close', closeEv);
    relayWs._emit('close', closeEv);
  };

  function detachPhysicalListeners() {
    if (!physicalWs || typeof physicalWs.removeEventListener !== 'function') return;
    try {
      physicalWs.removeEventListener('message', onPhysicalMessage);
      physicalWs.removeEventListener('pong', onPhysicalPong);
      physicalWs.removeEventListener('close', onPhysicalClose);
    } catch { /* ignore */ }
  }

  if (!closed && physicalWs && typeof physicalWs.addEventListener === 'function') {
    physicalWs.addEventListener('message', onPhysicalMessage);
    physicalWs.addEventListener('pong', onPhysicalPong);
    physicalWs.addEventListener('close', onPhysicalClose);
  }

  return {
    signalWs,
    relayWs,
    markReady() {
      ready = true;
      while (earlyMessages.length && !closed) {
        dispatchMessage(earlyMessages.shift());
      }
    },
    abort() {
      if (closed) return;
      closed = true;
      detachPhysicalListeners();
      signalWs.readyState = 3;
      relayWs.readyState = 3;
      const ev = { code: 1000, reason: 'mux attach aborted' };
      signalWs._emit('close', ev);
      relayWs._emit('close', ev);
    }
  };
}

async function handleMuxWs(request, env) {
  if (!env || env.NODE_MUX_SUPPORTED !== '1') {
    return json({ ok: false, error: 'mux_ws_unsupported', fallback: ['/signal/ws', '/relay/ws'] }, 501);
  }
  // 严格复用 routeForRouter('mux', ...) 的换号别名解析、requireSessionAuth 鉴权与分片寻址（零第二认证接缝）
  const route = await routeForRouter('mux', request, env);
  if (route.response) return route.response;
  if (route.error) {
    if (route.reason === 'recipient-renumbered') return expiredAliasResponse(route.previousCode);
    return json({ ok: false, error: route.error, kind: 'mux' }, route.status || 400);
  }
  const routedReq = route.request || request;
  const routedUrl = new URL(routedReq.url);
  const code = String(routedUrl.searchParams.get('code') || '').trim();
  const deviceId = String(routedUrl.searchParams.get('deviceId') || '').trim();
  if (!code) return json({ ok: false, error: 'code required' }, 400);
  if (deviceId && !DEVICE_ID_RE.test(deviceId)) return json({ ok: false, error: 'invalid device identity' }, 400);

  if (typeof env.__runWithWebSocket !== 'function') {
    return json({ ok: false, error: 'mux_ws_unsupported', fallback: ['/signal/ws', '/relay/ws'] }, 501);
  }

  let physicalPair;
  try {
    physicalPair = new WebSocketPair();
  } catch {
    return json({ ok: false, error: 'websocket upgrade required' }, 426);
  }
  const physicalWs = physicalPair[1];
  const mux = createMuxVirtualSockets(physicalWs);

  const buildSubReq = kind => {
    const subUrl = new URL(routedUrl.toString());
    subUrl.pathname = `/${kind}/ws`;
    const subHeaders = new Headers(routedReq.headers);
    subHeaders.set('x-cfw-internal-mux', '1');
    return new Request(subUrl.toString(), { method: 'GET', headers: subHeaders });
  };

  const relayStub = env.RELAY.get(env.RELAY.idFromName(route.id));
  const signalStub = env.SIGNAL.get(env.SIGNAL.idFromName(route.id));

  // 先挂 RelayDO 再挂 SignalDO：同 code|deviceId 顶替旧 mux 连接时，RelayDO 已先切至新 entry，
  // 防止旧连接级联清理在 RelayDO 上触发瞬时 offline->online 抖动。
  const relResp = await env.__runWithWebSocket(mux.relayWs, () => relayStub.fetch(buildSubReq('relay')));
  if (relResp.status !== 101) {
    mux.abort();
    return relResp;
  }
  const sigResp = await env.__runWithWebSocket(mux.signalWs, () => signalStub.fetch(buildSubReq('signal')));
  if (sigResp.status !== 101) {
    mux.abort();
    return sigResp;
  }

  try {
    if (physicalWs.readyState === 1) {
      physicalWs.send(JSON.stringify({
        from: '__server__',
        data: { t: 'hello', router: 'mux', channels: ['signal', 'relay'] }
      }));
    }
  } catch { /* ignore */ }
  mux.markReady();
  return new Response(null, { status: 101, webSocket: physicalPair[0] });
}

/* ── Prometheus /metrics（仅管理员令牌可访问，绝不暴露用户隐私字段） ── */
function escapeMetricLabel(value) {
  return String(value == null ? '' : value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, ' ');
}

function metricsTokenOk(request, env) {
  const expected = String((env && (env.METRICS_TOKEN || env.ADMIN_RESET_TOKEN)) || '');
  if (!expected) return { ok: false };
  const auth = String(request.headers.get('authorization') || '').trim();
  const bearer = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, '').trim() : '';
  const provided = bearer || String(request.headers.get('x-admin-token') || '').trim();
  if (!provided || !timingSafeEqualStr(provided, expected)) return { ok: false };
  return { ok: true };
}

async function handleMetrics(request, env) {
  if (!metricsTokenOk(request, env).ok) {
    return new Response('unauthorized\n', {
      status: 401,
      headers: { 'content-type': 'text/plain; charset=utf-8' }
    });
  }
  const lines = [];
  const nodeId = String((env && env.CFW_NODE_ID) || 'unknown');
  lines.push('# HELP cfw_info Node information');
  lines.push('# TYPE cfw_info gauge');
  lines.push('cfw_info{node_id="' + escapeMetricLabel(nodeId) + '",runtime="' + escapeMetricLabel(detectServerRuntime(env)) + '",version="' + escapeMetricLabel(SERVER_VERSION.external) + '"} 1');

  let modsEnabled = 0;
  try {
    const st = await getEnabledPluginsState(env);
    modsEnabled = Array.isArray(st.enabled) ? st.enabled.length : 0;
  } catch { modsEnabled = 0; }
  lines.push('cfw_mods_enabled_total ' + modsEnabled);

  let shards = 0;
  let users = 0;
  try {
    const admin = env.ADMIN && env.ADMIN.get(env.ADMIN.idFromName('global'));
    const res = await admin.fetch(new Request('https://internal/admin/cluster', {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok === true) {
      shards = Number((data.counts && data.counts.total) || (Array.isArray(data.servers) ? data.servers.length : 0)) || 0;
      if (Array.isArray(data.servers)) {
        users = data.servers.reduce((sum, s) => sum + (Number.isInteger(s && s.approxUsed) ? s.approxUsed : 0), 0);
      }
    }
  } catch { shards = 0; users = 0; }
  lines.push('cfw_shards_total ' + shards);
  lines.push('cfw_users_total ' + users);

  const host = env && (env.__CFW_HOST_HEALTH || env.__LINUX_HOST_METRICS);
  if (host && typeof host.sample === 'function') {
    try {
      const sample = host.sample() || {};
      const memRatio = sample.memory && Number(sample.memory.ratio);
      const load1m = sample.load && Number(sample.load.load1m);
      const p95 = sample.load && Number(sample.load.eventLoopLagMs);
      if (Number.isFinite(memRatio)) lines.push('cfw_host_memory_ratio ' + memRatio);
      if (Number.isFinite(load1m)) lines.push('cfw_host_load1m ' + load1m);
      if (Number.isFinite(p95)) lines.push('cfw_host_event_loop_p95_ms ' + p95);
    } catch { /* 宿主指标不可用时静默跳过 */ }
  }

  return new Response(lines.join('\n') + '\n', {
    status: 200,
    headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' }
  });
}

export default {
  async fetch(request, env, ctx) {
    const reqId = newReqId();
    try {
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
        'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-admin-confirm,x-peer-from,x-cluster-token,x-federation-token,x-cfw-region,x-cfw-invite-code,x-cfw-email-ticket,x-group-token',
        'access-control-expose-headers': 'retry-after,x-cfw-cluster-path'
      }
    });

    // 标准 Prometheus 指标端点（强制管理员/METRICS_TOKEN 鉴权，绝不外泄用户标识）
    if (path === '/metrics' && request.method === 'GET') {
      return await handleMetrics(request, env);
    }

    // 中心服务器内置产品介绍官网与节点名片（仅 center 节点开放；CFW_ROLE=worker 纯运作器严格返回 404）
    if (path === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      const caps = nodeCapabilities(env);
      const accessSummary = await getPublicAccessSummary(env).catch(() => ({
        coreMode: isShellCore(env) ? 'shell' : 'full',
        accessMode: 'open',
        encryptedGate: false
      }));
      const html = renderLandingHtml({
        nodeId: caps.nodeId,
        nodeName: (env && env.CFW_NODE_NAME) || caps.nodeId || 'Chat for World',
        serverVersion: SERVER_VERSION.external,
        protocolVersion: SERVER_VERSION.protocol,
        repo: SERVER_VERSION.repo,
        coreMode: accessSummary.coreMode,
        encryptedGate: Boolean(accessSummary.encryptedGate)
      });
      return new Response(request.method === 'HEAD' ? null : html, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
        }
      });
    }

    // 中心服务器内置 Web 控制台（仅 center 节点开放；CFW_ROLE=worker 纯运作器严格返回 404）
    if ((path === '/console' || path === '/console/') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return new Response(CONSOLE_HTML, {
        status: 200,
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src *"
        }
      });
    }

    // 无痕临时云 App 快捷入口别名（仅 center 节点、非空核且 web-app Mod 启用时开放；worker 或未启用严格返 404）
    if ((path === '/app' || path === '/app/') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      if (isShellCore(env)) {
        return shellCoreBlockedResponse();
      }
      const pluginState = await getEnabledPluginsState(env);
      if (!pluginState.enabled.includes('web-app')) {
        return json({ ok: false, error: 'web-app mod is not enabled on this server' }, 404);
      }
      const appUrl = new URL(request.url);
      appUrl.pathname = '/plugins/web-app/';
      const delegated = new Request(appUrl.toString(), { method: 'GET', headers: request.headers });
      return await handlePlugins(delegated, env, {
        requireSessionAuth,
        requireExternalAdmin,
        recordAdminAudit,
        handleRelayIce,
        adminOps: createAdminOps(env),
        computeSystemModImpact: async (modId, envRef) => {
          if (modId === 'cluster-topology') return await getTopologyDisableImpact(envRef);
          if (modId === 'server-cluster') return await getServerClusterDisableImpact(envRef);
          return null;
        }
      });
    }

    // 节点能力自报：声明角色（center/worker）、外挂块、三级 Mod 清单、多核拓扑与服务器集群摘要（向后兼容老客户端）。
    if (path === '/health' && request.method === 'GET') {
      const caps = nodeCapabilities(env);
      caps.serverVersion = SERVER_VERSION.external;
      caps.protocolVersion = SERVER_VERSION.protocol;
      caps.minClientVersion = SERVER_VERSION.minClientVersion;
      caps.releaseChannel = SERVER_VERSION.channel;
      caps.capabilities = {
        ...(caps.capabilities && typeof caps.capabilities === 'object' ? caps.capabilities : {}),
        muxWs: Boolean(env && env.NODE_MUX_SUPPORTED === '1'),
        console: hasModule(env, 'center'),
        fanout: true,
        maxFanoutTargets: maxFanoutFor(env)
      };
      const [topoSummary, pluginManifest, clusterSummary, releaseMirror, accessSummary, serverIdentity] = await Promise.all([
        getHealthTopologySummary(env).catch(() => null),
        getPublicPluginsManifest(env).catch(() => null),
        hasModule(env, 'federation') ? getHealthClusterSummary(env).catch(() => null) : Promise.resolve(null),
        loadReleaseMirrorState(env).catch(() => ({ manifest: null, mirrorUpdatedAt: null })),
        getPublicAccessSummary(env).catch(() => ({ coreMode: 'full', accessMode: 'open', encryptedGate: false, scoreboardEnabled: true })),
        hasModule(env, 'center') ? getPublicServerIdentity(env).catch(() => null) : Promise.resolve(null)
      ]);
      caps.coreMode = accessSummary.coreMode;
      caps.accessMode = accessSummary.accessMode;
      caps.encryptedGate = Boolean(accessSummary.encryptedGate);
      caps.scoreboardEnabled = Boolean(accessSummary.scoreboardEnabled);
      if (serverIdentity && serverIdentity.serverPubKey) {
        caps.serverPubKey = serverIdentity.serverPubKey;
        caps.serverFp = serverIdentity.serverFp;
        if (Array.isArray(serverIdentity.endpoints) && serverIdentity.endpoints.length) {
          caps.endpoints = serverIdentity.endpoints;
        }
      }
      caps.capabilities.im = accessSummary.coreMode !== 'shell';
      caps.capabilities.scoreboard = true;
      caps.capabilities.encryptedAccess = Boolean(accessSummary.encryptedGate);
      caps.capabilities.serverIdentity = Boolean(serverIdentity && serverIdentity.serverPubKey);
      caps.capabilities.hybridPqc = 'X25519+ML-KEM-768';
      caps.capabilities.unifiedPushWake = true;
      caps.latestRelease = buildHealthLatestRelease(releaseMirror && releaseMirror.manifest);
      if (topoSummary) {
        caps.topology = topoSummary;
        if (Number(topoSummary.effectiveCores) > Number(caps.cores || 1)) {
          caps.effectiveCores = topoSummary.effectiveCores;
        }
      }
      if (clusterSummary) {
        caps.cluster = clusterSummary;
      }
      if (pluginManifest && pluginManifest.ok) {
        caps.platform = pluginManifest.platform;
        caps.plugins = pluginManifest.enabledIds;
        caps.yellowPlugins = pluginManifest.yellowPlugins;
        if (pluginManifest.halfTierNotice) caps.halfTierNotice = pluginManifest.halfTierNotice;
        caps.adapters = pluginManifest.adapters;
        caps.activeCustomMods = pluginManifest.activeCustomMods || [];
        caps.disabledSystemMods = pluginManifest.disabledSystemMods || [];
        caps.modules = [...new Set([...(caps.modules || []), ...(pluginManifest.enabledIds || [])])];
      }
      return json(caps, 200);
    }

    // 公开版本与签名发布清单镜像端点（仅暴露 3 位外部版本号，供客户端双源更新检查使用）。
    if (path === '/version' && request.method === 'GET') {
      const caps = nodeCapabilities(env);
      const releaseMirror = await loadReleaseMirrorState(env).catch(() => ({ manifest: null, mirrorUpdatedAt: null }));
      return json({
        ok: true,
        version: SERVER_VERSION.external,
        semver: SERVER_VERSION.semver,
        protocol: SERVER_VERSION.protocol,
        minClientVersion: SERVER_VERSION.minClientVersion,
        channel: SERVER_VERSION.channel,
        repo: SERVER_VERSION.repo,
        nodeId: caps.nodeId,
        runtime: detectServerRuntime(env),
        releaseManifest: releaseMirror && releaseMirror.manifest ? releaseMirror.manifest : null,
        mirrorUpdatedAt: releaseMirror && releaseMirror.mirrorUpdatedAt ? releaseMirror.mirrorUpdatedAt : null
      }, 200);
    }

    // 服务器永久身份 Ed25519 实时防伪挑战证明（一服一码，防止假服抄码；纯 worker 节点严格返回 404）
    if (path === '/identity/prove' && (request.method === 'GET' || request.method === 'POST')) {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      const accessSummary = await getPublicAccessSummary(env).catch(() => ({
        coreMode: isShellCore(env) ? 'shell' : 'full',
        accessMode: 'open',
        encryptedGate: false
      }));
      return await handleIdentityProve(request, env, accessSummary);
    }

    // 加密核入服挑战端点（零明文 HMAC-SHA256 挑战；纯 worker 节点也允许客户端查询状态）
    if (path === '/access/challenge' && request.method === 'GET') {
      return await handleAccessChallenge(env, request);
    }

    // 官方公共评分板（空核挂件/中心节点公开展示已接入官方评分的服务器列表及是否加密核）
    if ((path === '/scoreboard' || path === '/trust-wall/scoreboard') && request.method === 'GET') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handlePublicScoreboard(env);
    }
    if (path === '/scoreboard/announce' && request.method === 'POST') {
      if (!hasModule(env, 'center')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handleScoreboardAnnounce(request, env, { requireExternalAdmin });
    }

    // 统一双底座三级 Mod 与功能插件入口（/plugins/* 业务件 + /admin/plugins* + /admin/mods* 中心热装卸台）
    if (
      path.startsWith('/plugins/')
      || path === '/admin/plugins'
      || path.startsWith('/admin/plugins/')
      || path === '/admin/mods'
      || path.startsWith('/admin/mods/')
    ) {
      return await handlePlugins(request, env, {
        requireSessionAuth,
        requireExternalAdmin,
        recordAdminAudit,
        handleRelayIce,
        adminOps: createAdminOps(env),
        onOfflineDeposit: (toCode, fromDeviceId) => schedulePushWake(ctx, env, {
          targetCode: toCode,
          sourceDeviceId: fromDeviceId || null
        }),
        computeSystemModImpact: async (modId, envRef) => {
          if (modId === 'cluster-topology') return await getTopologyDisableImpact(envRef);
          if (modId === 'server-cluster') return await getServerClusterDisableImpact(envRef);
          return null;
        }
      });
    }

    // 多核服务器内部控制与跨核骨干共用高速路入口（Center 与纯 Worker 运作器均支持，严格 x-cluster-token 鉴权）
    if (path.startsWith('/cluster/')) {
      return await handleClusterInternal(request, env);
    }

    // 外挂块隔离守卫：纯运作器（CFW_ROLE=worker，未挂 center 块）彻底关闭 /admin/*，返回 404。
    if (path.startsWith('/admin/') && !hasModule(env, 'center')) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }

    // 加密核准入配置、入服票据签发/吊销与官方评分板管理面（仅 center 节点）
    if (
      path === '/admin/access'
      || path.startsWith('/admin/access/')
      || path === '/admin/scoreboard'
      || path.startsWith('/admin/scoreboard/')
    ) {
      return await handleAdminAccessAndScoreboard(request, env, path, { requireExternalAdmin, recordAdminAudit });
    }

    // 签名发布清单镜像管理面（仅 center 节点开放；强制 Ed25519 验签，拒绝篡改/未签名清单）
    if (path === '/admin/release-manifest' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const raw = await request.text();
      if (new TextEncoder().encode(raw).byteLength > MAX_RELEASE_MANIFEST_BYTES) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 413, ok: false });
        return json({ ok: false, error: 'manifest_too_large', maxBytes: MAX_RELEASE_MANIFEST_BYTES }, 413);
      }
      let manifest = null;
      try { manifest = JSON.parse(raw); } catch {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 400, ok: false });
        return json({ ok: false, error: 'invalid_json' }, 400);
      }
      const verification = await verifyReleaseManifest(manifest);
      if (!verification.verified) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 400, ok: false });
        return json({ ok: false, error: 'invalid_manifest_signature', reason: verification.reason }, 400);
      }
      const mirrorUpdatedAt = Date.now();
      try {
        await saveReleaseMirrorState(env, { manifest, mirrorUpdatedAt });
      } catch (err) {
        await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 500, ok: false });
        return json({ ok: false, error: 'manifest_persist_failed', detail: String((err && err.message) || err) }, 500);
      }
      await recordAdminAudit(env, request, { action: 'release_manifest.write', status: 200, ok: true });
      return json({
        ok: true,
        version: manifest.version,
        keyId: verification.keyId || manifest.keyId || SERVER_VERSION.releaseKeyId,
        mirrorUpdatedAt
      }, 200);
    }

    if (path === '/admin/release-manifest' && request.method === 'DELETE') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      try {
        await saveReleaseMirrorState(env, { manifest: null, mirrorUpdatedAt: null });
      } catch (err) {
        await recordAdminAudit(env, request, { action: 'release_manifest.clear', status: 500, ok: false });
        return json({ ok: false, error: 'manifest_clear_failed', detail: String((err && err.message) || err) }, 500);
      }
      await recordAdminAudit(env, request, { action: 'release_manifest.clear', status: 200, ok: true });
      return json({ ok: true, cleared: true }, 200);
    }

    // 多核服务器可调图拓扑管理面（仅 center 节点开放）
    if (path === '/admin/topology' || path.startsWith('/admin/topology/')) {
      return await handleAdminTopology(request, env, { requireExternalAdmin, recordAdminAudit });
    }

    // Level 1 系统件：trust-wall（>=10核大服联合制评分墙、普通用户预警降档、高危全网广播与30天黑名单、逐服复核转绿）
    if (path.startsWith('/trust/') || path.startsWith('/admin/trust/') || path === '/federation/trust-sync') {
      if (hasModule(env, 'trust-wall') && !(await isSystemModEnabled(env, 'trust-wall'))) {
        return json({ ok: false, error: 'trust-wall-mod-disabled', snapshotPreserved: true }, 503);
      }
      return await handleTrustWall(request, env, {
        requireExternalAdmin,
        requireSessionAuth,
        listFederationPeers,
        upsertFederationPeer,
        expelFederationPeer
      });
    }

    // 底层核心能力 / Level 1 系统件：服务器集群（1v1 友邻直连、灰色地带距离矢量、多大核上联与 Valley-Free 转发）
    // 严格隔离：多核服务器内部子核（CFW_ROLE=worker）彻底关闭 /federation/*（返回 404），友邻仅存在于服务器集群！
    if (path.startsWith('/federation/')) {
      if (!hasModule(env, 'federation')) {
        return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
      }
      return await handleFederation(request, env, { requireExternalAdmin, requireSessionAuth });
    }

    // B7 / G4-K11：加好友通知——以昵称+验证码为入口，经 NickIndexDO 解析到目标那一台校验验证码，再转发目标 SignalDO
    if (path === '/signal/notify-add' && request.method === 'POST') {
      const edgeLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|notify-add`, 30);
      if (!edgeLimit.ok) return rateLimited('/notify-add', edgeLimit.retryAfter);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const toNick = String(body && body.toNick || '').trim();
      if (!body || !body.fromFp || !toNick) return json({ ok: false, error: 'fromFp/toNick required; bare toFp is not accepted' }, 400);
      const notifyAuth = await requireSessionAuth(request, env, { expectSender: body.fromFp });
      if (notifyAuth.error) return notifyAuth.error;
      for (const key of [`from:${body.fromFp}|notify-add`, `toNick:${nickKey(toNick)}|notify-add`]) {
        const identityLimit = consumeRate(edgeRateBuckets, key, 30);
        if (!identityLimit.ok) return rateLimited('/notify-add', identityLimit.retryAfter);
      }
      const verified = await verifyByNick(request, env, toNick, body.vc);
      if (verified.expired) return expiredAliasResponse(verified.previousCode);
      const vj = verified.body || {};
      if (!vj.ok) {
        const errStatus = verified.status === 429 || verified.status === 404 || verified.status === 400 || verified.status === 503 || verified.status === 502
          ? verified.status : 403;
        const resp = json({ ok: false, error: vj.error || 'verify failed' }, errStatus);
        if (verified.retryAfter) resp.headers.set('retry-after', verified.retryAfter);
        return resp;
      }
      if (vj.fp && vj.fp === body.fromFp) return json({ ok: false, error: 'cannot add self' }, 400);
      // 加好友通知要投到**目标所在那台**：路由键是 verify 解析出的对方路由号，不是发起方。
      // 好友的验证码可能在换号前缓存在客户端，所以这里同样要过一遍别名。
      const target = await aliasTarget(env, vj.code);
      if (target.expired) return expiredAliasResponse(vj.code);
      if (target.error) return json({ ok: false, error: target.error }, 503);
      const targetShard = routingInstanceFor(target.code);
      if (targetShard === null) return json({ ok: false, error: 'verified code is not routable' }, 502);
      let fromFp = body.fromFp;
      let fromCode = body.fromCode;
      let fromNick = body.fromNick;
      let fromPub = body.fromPub;
      if (notifyAuth.session && notifyAuth.session.code) {
        fromCode = notifyAuth.session.code;
        fromFp = notifyAuth.session.fp || body.fromFp;
        if (vj.fp && vj.fp === fromFp) return json({ ok: false, error: 'cannot add self' }, 400);
        const caller = await registryAsk(env, '/account?code=' + encodeURIComponent(fromCode), fromCode);
        const callerRecord = caller && caller.body && caller.body.ok && caller.body.exists ? caller.body : null;
        if (callerRecord && callerRecord.pub && callerRecord.pub.x25519) {
          fromPub = callerRecord.pub;
        } else if (body.fromPub && await pubMatchesFingerprint(body.fromPub, fromFp)) {
          fromPub = body.fromPub;
        } else {
          fromPub = null;
        }
        if (!fromNick && callerRecord && callerRecord.nick) {
          fromNick = callerRecord.nick;
        }
      }
      const notifyPayload = { fromFp, fromCode, fromNick, fromPub, toCode: target.code };
      const forwardedNotify = await maybeForwardClusterDelivery(env, {
        kind: 'signal',
        subPath: '/notify-add',
        targetCode: target.code,
        payload: notifyPayload
      });
      if (forwardedNotify) return forwardedNotify;
      const sig = env.SIGNAL.get(env.SIGNAL.idFromName(targetShard));
      const notifyRes = await sig.fetch(new Request('https://internal/signal/notify-add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(notifyPayload)
      }));
      if (notifyRes.status === 200) {
        const notifyText = await notifyRes.text();
        let notifyJson = null;
        try { notifyJson = JSON.parse(notifyText); } catch { /* ignore */ }
        if (notifyJson && notifyJson.ok !== false && notifyJson.delivered === false && notifyJson.stashed === true) {
          schedulePushWake(ctx, env, { targetCode: target.code });
        }
        return new Response(notifyText, { status: notifyRes.status, headers: notifyRes.headers });
      }
      return notifyRes;
    }

    // 管理面只接受 Cloudflare Secret 里的令牌，绝不把令牌写进客户端或仓库。
    if (path === '/admin/reset' && request.method === 'POST') {
      // 与全文件其余管理面同一条常量时间校验（requireExternalAdmin），不再本地写第二份比较。
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      if (String(env.CFW_ENV || 'dev') === 'production' && String(request.headers.get('x-admin-confirm') || '') !== 'reset-production') {
        return json({ ok: false, error: 'production reset requires x-admin-confirm: reset-production' }, 403);
      }
      const internal = { 'x-internal-admin': expected };
      // 清理/重置必须覆盖**全部会被写到的实例**（分片台 + 分片前的 global），
      // 否则数据原地留着而响应照样报成功。
      const router = await routerTargets(env);
      // K04b 之后注册表也是多实例的，所以三个 namespace 一律按同一份实例清单扇出。
      // 只清 global 会留下每台分片上的账号原地不动，而回执照样报成功。
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/reset', { method: 'POST', headers: internal })) });
      }
      // 别名目录按 256 个哈希桶分片，实例名不由成员表枚举；重置必须显式扇出全部桶，
      // 否则换号记录原地留着，而回执照样报「已清空」。
      if (env.ALIAS) {
        for (let bucket = 0; bucket < 256; bucket++) {
          targets.push({ kind: 'alias', promise: env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket)).fetch(new Request('https://internal/alias/reset', { method: 'POST', headers: internal })) });
        }
      }
      const payload = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const deleted = { registry: 0, signal: 0, relay: 0, alias: 0 };
      for (const item of payload) deleted[item.kind] += Number(item.data.deleted || 0);
      const outcome = payload.map(item => ({ kind: item.kind, ok: !!item.data.ok, deleted: Number(item.data.deleted || 0), error: item.data.error || null }));
      return json({
        ok: outcome.every(item => item.ok),
        deleted,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length, alias: env.ALIAS ? 256 : 0 },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: outcome
      });
    }

    // 仅清理服务端登记、排队信令和临时路由元数据；默认 dry-run，且至少要求六个月以前。
    if (path === '/admin/prune' && request.method === 'POST') {
      // 同上：常量时间校验只保留 requireExternalAdmin 一份实现。
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      let body;
      try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'invalid json' }, 400); }
      const cutoff = Number(body && body.before);
      const minimumAge = 180 * 24 * 60 * 60 * 1000;
      if (!Number.isFinite(cutoff) || cutoff > Date.now() - minimumAge) {
        return json({ ok: false, error: 'before must be at least 180 days ago' }, 400);
      }
      const environment = String(env.CFW_ENV || 'dev');
      const namespace = String(body && body.namespace || '').trim();
      const applyAll = String(request.headers.get('x-admin-confirm') || '') === 'prune-all';
      if (environment !== 'production' && !namespace && body && body.dryRun === false && !applyAll) {
        return json({ ok: false, error: 'namespace required for non-production apply; use x-admin-confirm: prune-all to override' }, 400);
      }
      const payload = JSON.stringify({ before: cutoff, dryRun: body && body.dryRun !== false, namespace });
      const headers = { 'content-type': 'application/json', 'x-internal-admin': expected };
      // 同 /admin/reset：三个 namespace 都按实例清单扇出，否则分片上的暂存永远留着而响应报成功。
      const router = await routerTargets(env);
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/prune', { method: 'POST', headers, body: payload })) });
      }
      const detail = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const totals = { registry: 0, signal: 0, relay: 0 };
      for (const item of detail) totals[item.kind] += Number(item.data.deleted || 0);
      return json({
        ok: detail.every(item => item.data && item.data.ok),
        environment, cutoff, namespace: namespace || null,
        dryRun: body && body.dryRun !== false,
        deleted: totals,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: detail.map(item => ({ kind: item.kind, ...item.data }))
      });
    }

    // 只读与受控管理面（G4-K03 / G4-K07，plan.md §14.9）。
    // 全部 /admin/* 端点一律过 x-admin-token + 内部令牌，不挂在 /registry/* 公共分发支路上，
    // 且每次管理调用落一条不含令牌明文与完整 IP 的审计事件。
    if (path === '/admin/cluster' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/cluster', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => null);
      if (upstream.status !== 200 || !data || data.ok !== true) {
        await recordAdminAudit(env, request, { action: 'cluster.read', status: upstream.status, ok: false });
        return json(data || { ok: false, error: 'cluster status unavailable' }, upstream.status);
      }
      // 补齐每台实际占用与余量（从各台 RegistryDO 取摘要，容错降级为 null）
      let totalUsers = 0;
      let countsAvailable = true;
      const enriched = await Promise.all((data.servers || []).map(async server => {
        try {
          const reg = env.REGISTRY.get(env.REGISTRY.idFromName('user-' + server.rank));
          const reply = await reg.fetch(new Request('https://internal/registry/admin-accounts?summary=1', {
            method: 'GET',
            headers: internalHeaders(env)
          }));
          const summary = await reply.json().catch(() => null);
          if (reply.status === 200 && summary && summary.ok === true && Number.isInteger(summary.used)) {
            totalUsers += summary.used;
            return { ...server, used: summary.used, remaining: summary.remaining, limit: summary.limit };
          }
        } catch { /* 单台不可达不拖垮整个集群视图 */ }
        countsAvailable = false;
        return { ...server, used: null, remaining: null };
      }));
      data.servers = enriched;
      data.totalUsers = countsAvailable ? totalUsers : null;
      // 顺路把各分片真实人数同步回中心池化器，并触发低水位 full 分片自动回池。
      const loadUpdates = enriched
        .filter(s => Number.isInteger(s.used))
        .map(s => ({ rank: s.rank, used: s.used }));
      if (loadUpdates.length) {
        const syncRes = await admin.fetch(new Request('https://internal/admin/sync-load', {
          method: 'POST',
          headers: internalHeaders(env),
          body: JSON.stringify({ updates: loadUpdates })
        }));
        const syncData = await syncRes.json().catch(() => null);
        if (syncData && Array.isArray(syncData.reopened) && syncData.reopened.length) {
          for (const s of data.servers) {
            if (syncData.reopened.includes(s.rank)) {
              s.status = 'active';
              s.fullAt = null;
            }
          }
          data.reopenedRanks = syncData.reopened;
        }
      }
      await recordAdminAudit(env, request, { action: 'cluster.read', status: 200, ok: true });
      return json(data, 200);
    }

    if (path === '/admin/cluster' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const action = String(body && body.action || '').trim();
      if (action !== 'join' && action !== 'seal') {
        await recordAdminAudit(env, request, { action: 'cluster.write', status: 400, ok: false });
        return json({ ok: false, error: 'action must be join or seal' }, 400);
      }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request(`https://internal/admin/cluster/${action}`, {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body.rank === undefined ? {} : { rank: body.rank })
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'cluster update failed' }));
      await recordAdminAudit(env, request, {
        action: `cluster.${action}`,
        targetRank: (data && data.rank) || body.rank || null,
        status: upstream.status,
        ok: upstream.status === 200 && !!data.ok
      });
      return json(data, upstream.status);
    }

    if (path.startsWith('/admin/server/') && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      const rawRank = path.slice('/admin/server/'.length);
      if (!/^[1-9]\d*$/.test(rawRank)) return json({ ok: false, error: 'rank must be a positive integer' }, 400);
      const rank = Number(rawRank);
      if (!Number.isInteger(rank) || rank > MAX_SERVER_NUMBER) {
        return json({ ok: false, error: 'rank exceeds the current route-id width', rank, max: MAX_SERVER_NUMBER }, 400);
      }
      const reg = env.REGISTRY.get(env.REGISTRY.idFromName('user-' + rank));
      const upstream = await reg.fetch(new Request('https://internal/registry/admin-accounts', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'server accounts unavailable' }));
      await recordAdminAudit(env, request, {
        action: 'server.accounts',
        targetRank: rank,
        status: upstream.status,
        ok: upstream.status === 200 && !!data.ok
      });
      return json(data, upstream.status);
    }

    if (path === '/admin/quota' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/quota', {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'quota unavailable' }));
      await recordAdminAudit(env, request, { action: 'quota.read', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/quota' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/quota', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body || {})
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'quota update failed' }));
      await recordAdminAudit(env, request, { action: 'quota.write', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/lock' && request.method === 'POST') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/lock', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(body || {})
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'lock update failed' }));
      await recordAdminAudit(env, request, { action: 'lock.write', status: upstream.status, ok: upstream.status === 200 && !!data.ok });
      return json(data, upstream.status);
    }

    if (path === '/admin/audit' && request.method === 'GET') {
      const denied = requireExternalAdmin(request, env);
      if (denied) return denied;
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const url = new URL(request.url);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const upstream = await admin.fetch(new Request('https://internal/admin/audit' + url.search, {
        method: 'GET',
        headers: internalHeaders(env)
      }));
      const data = await upstream.json().catch(() => ({ ok: false, error: 'audit unavailable' }));
      return json(data, upstream.status);
    }

    // 破坏性管理子路由不走公共分发。此前 /registry、/signal、/relay 的首段分发会把任意子路径
    // 原样转给 DO，于是 POST /registry/reset 无需令牌就能清空整个注册表（/admin/* 的校验被完全绕过）。
    // 用 404 而不是 401，避免把管理面的存在性告诉外部探测者。
    if (/\/(reset|prune)$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    if (/\/(admin-accounts|push-wake-targets)$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    if (/\/kick$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }

    // 空核挂件模式守卫（CFW_CORE_MODE=shell）：不提供会话/聊天/注册/信令/中继，仅维持框架、评分板与挂件运行。
    if (
      isShellCore(env)
      && (path.startsWith('/registry/') || path.startsWith('/signal/') || path.startsWith('/relay/') || path === '/mux/ws')
    ) {
      return shellCoreBlockedResponse();
    }

    // 真实套接字在线态批量查询（跨分片按 routingInstanceFor 扇出至对应 RelayDO）
    if (path === '/relay/presence' && request.method === 'POST') {
      return await handleRelayPresence(request, env);
    }

    // 鉴权后的动态 ICE / TURN 凭证下发（支持 4G/5G 对称 NAT 穿透）
    if (path === '/relay/ice' && request.method === 'GET') {
      return await handleRelayIce(request, env);
    }

    // 核心无状态盲扇出（POST /relay/fanout & POST /signal/fanout，在通用路由器前精确拦截）
    if ((path === '/relay/fanout' || path === '/signal/fanout') && request.method === 'POST') {
      const kind = path.startsWith('/signal/') ? 'signal' : 'relay';
      return await handleFanout(kind, request, env, ctx);
    }

    // 单连接双通道复用 WebSocket（Linux Node 专属，Cloudflare Workers 自动返回 501 触发客户端回退）
    if (path === '/mux/ws') {
      return await handleMuxWs(request, env);
    }

    // 信令与中继按台分片（K04a）。注册表仍以昵称/fp 寻址的入口尚未切换，见 plan.md §14.10。
    if (path.startsWith('/signal/') || path.startsWith('/relay/')) {
      const kind = path.split('/')[1];
      const ns = kind === 'signal' ? env.SIGNAL : env.RELAY;
      const route = await routeForRouter(kind, request, env);
      if (route.response) return route.response;
      if (route.error) {
        if (route.reason === 'recipient-renumbered') return expiredAliasResponse(route.previousCode);
        return json({ ok: false, error: route.error, kind }, route.status || 400);
      }
      if (route.needsBody) {
        const withBody = await routeForRouterBody(kind, request, route.sub, env);
        if (withBody.response) return withBody.response;
        if (withBody.error) {
          if (withBody.reason === 'recipient-renumbered') return expiredAliasResponse(withBody.previousCode);
          return json({ ok: false, error: withBody.error, kind }, withBody.status || 400);
        }
        if (route.sub === '/send' && withBody.targetCode && withBody.payload) {
          const forwarded = await maybeForwardClusterDelivery(env, {
            kind,
            subPath: route.sub,
            targetCode: withBody.targetCode,
            payload: withBody.payload
          });
          const upstream = forwarded || await ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);
          if (upstream.status === 200 && !isEphemeralWakeData(withBody.payload.data)) {
            const text = await upstream.text();
            let resJson = null;
            try { resJson = JSON.parse(text); } catch { /* ignore */ }
            if (resJson && resJson.ok !== false && resJson.delivered === false && (kind === 'relay' || resJson.stashed === true)) {
              schedulePushWake(ctx, env, {
                targetCode: withBody.targetCode,
                targetDeviceId: withBody.payload.toDeviceId || null,
                sourceDeviceId: withBody.payload.fromDeviceId || null
              });
            }
            return new Response(text, { status: upstream.status, headers: upstream.headers });
          }
          return upstream;
        }
        return ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);
      }
      return ns.get(ns.idFromName(route.id)).fetch(route.request || request);
    }

    if (path.split('/')[1] !== 'registry') {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    // 取云端昵称与取消自举必须过昵称锁（G4-K05）。这两条是集群里唯一能回答
    // 「这个名字有没有主」的地方，所以不走下面的公共转发——绕过锁就等于没有锁。
    if (path === '/registry/bootstrap' && request.method === 'POST') return await bootstrapWithLock(request, env);
    if (path === '/registry/unbootstrap' && request.method === 'POST') return await unbootstrapAndRelease(request, env);

    // 注册表按台分片（G4-K04b）：按 code 的路由在上面两条编排里已经做过，这里覆盖其余路径。
    // login/search/verify 仍按昵称或 fp 寻址，只能先留给旧实例——它们是 K06 的内容，
    // 现在改会把「查不到新账号」伪装成「账号不存在」。
    return await routeRegistryRequest(request, env);
    } catch (err) {
      // 顶层兜底：未预期异常统一成 JSON 500 + 短 reqId，不泄露堆栈/敏感信息给客户端。
      try { console.error('[cfw] unhandled request error', reqId, err && err.message); } catch { /* ignore */ }
      return json({ ok: false, error: 'internal_error', reqId }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const task = (async () => {
      const out = { trustProbes: null, scoreboardProbes: null, modJobs: null };
      try {
        if (!(hasModule(env, 'trust-wall') && !(await isSystemModEnabled(env, 'trust-wall')))) {
          out.trustProbes = await runScheduledTrustProbes(env);
        }
      } catch { /* isolated */ }
      try {
        if (hasModule(env, 'center')) {
          out.scoreboardProbes = await probeScoreboardEndpoints(env);
        }
      } catch { /* isolated */ }
      try {
        out.modJobs = await runScheduledModJobs(env, { adminOps: createAdminOps(env) });
      } catch { /* isolated */ }
      return out;
    })().catch(() => null);
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
    else await task;
  }
};
