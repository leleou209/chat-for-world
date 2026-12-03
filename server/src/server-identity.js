// Chat for World · 服务器永久身份密钥（Ed25519）与实时防伪挑战证明（/identity/prove）
// 严守双底座零 node:* 铁律：纯 WebCrypto + 标准 Fetch，Cloudflare Workers 与 Linux Node.js 100% 同构运行。

const SERVER_IDENTITY_NS = 'server-identity';
const IDENTITY_SIGN_DOMAIN = 'cfw-server-identity-v1\n';
const PROVE_RL_WINDOW_MS = 60 * 1000;
const PROVE_RL_MAX_PER_IP = 60;
const MAX_SKEW_MS = 10 * 60 * 1000;

const isolateIdentityCache = new WeakMap();
const proveRateBuckets = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token'
    }
  });
}

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBytes(b64) {
  const norm = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

export function normalizeEndpointUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) return '';
    return u.origin;
  } catch {
    return '';
  }
}

export function isValidServerPubKey(pub) {
  const s = String(pub || '').trim();
  return /^[A-Za-z0-9_-]{42,44}={0,2}$/.test(s);
}

export function canonicalProveBytes({ serverPubKey, nonce, timestamp, host }) {
  const line = [
    IDENTITY_SIGN_DOMAIN + String(serverPubKey || '').trim(),
    String(nonce || '').trim(),
    String(Number(timestamp) || 0),
    String(host || '').trim().toLowerCase()
  ].join('\n');
  return new TextEncoder().encode(line);
}

export async function computeServerFp(serverPubKey) {
  const clean = String(serverPubKey || '').trim();
  if (!clean) return '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`cfw-srv-fp:${clean}`));
  const hex = Array.from(new Uint8Array(digest)).slice(0, 6).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  return `CFW-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

export function parseConfiguredEndpoints(env) {
  const raw = String((env && env.CFW_PUBLIC_ENDPOINTS) || '').trim();
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = normalizeEndpointUrl(part);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 8) break;
  }
  return out;
}

function getAdminStub(env) {
  if (!env || !env.ADMIN) return null;
  return env.ADMIN.get(env.ADMIN.idFromName('global'));
}

function internalHeaders(env) {
  const h = { 'content-type': 'application/json' };
  if (env && env.ADMIN_RESET_TOKEN) h['x-internal-admin'] = String(env.ADMIN_RESET_TOKEN);
  return h;
}

async function readIdentityState(env) {
  const stub = getAdminStub(env);
  if (!stub) return null;
  try {
    const res = await stub.fetch(new Request(`https://internal/admin/plugin/state?ns=${encodeURIComponent(SERVER_IDENTITY_NS)}`, {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return body && body.state && typeof body.state === 'object' ? body.state : null;
  } catch {
    return null;
  }
}

async function writeIdentityState(env, state) {
  const stub = getAdminStub(env);
  if (!stub) return false;
  try {
    const res = await stub.fetch(new Request('https://internal/admin/plugin/state', {
      method: 'POST',
      headers: internalHeaders(env),
      body: JSON.stringify({ ns: SERVER_IDENTITY_NS, state })
    }));
    return res.ok;
  } catch {
    return false;
  }
}

async function importPrivateJwk(jwk) {
  return await crypto.subtle.importKey(
    'jwk',
    { kty: 'OKP', crv: 'Ed25519', x: jwk.x, d: jwk.d, ext: true },
    { name: 'Ed25519' },
    false,
    ['sign']
  );
}

/**
 * 确保当前节点拥有持久化 Ed25519 身份密钥对（一服一码）：
 *  1) 优先读取 env.CFW_SERVER_IDENTITY_KEY（服主备份迁移用 JWK JSON）
 *  2) 否则读取 AdminDO 持久化状态
 *  3) 首次启动自动生成并持久化到 AdminDO
 */
export async function ensureServerIdentity(env) {
  const cacheKeyObj = (env && env.ADMIN) ? env.ADMIN : null;
  const envKeyRaw = String((env && env.CFW_SERVER_IDENTITY_KEY) || '').trim();
  if (cacheKeyObj) {
    const cached = isolateIdentityCache.get(cacheKeyObj);
    if (cached && cached.envKeyRaw === envKeyRaw) return cached.record;
  }

  let jwk = null;
  let createdAt = Date.now();

  if (envKeyRaw) {
    try {
      const parsed = JSON.parse(envKeyRaw);
      if (parsed && parsed.kty === 'OKP' && parsed.crv === 'Ed25519' && parsed.x && parsed.d) {
        jwk = parsed;
      }
    } catch { /* ignore invalid env key */ }
  }

  if (!jwk) {
    const stored = await readIdentityState(env);
    if (stored && stored.jwk && stored.jwk.x && stored.jwk.d) {
      jwk = stored.jwk;
      createdAt = Number(stored.createdAt) || createdAt;
    }
  }

  let privateKey = null;
  if (jwk) {
    try {
      privateKey = await importPrivateJwk(jwk);
    } catch {
      jwk = null;
    }
  }

  if (!jwk || !privateKey) {
    const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const exported = await crypto.subtle.exportKey('jwk', kp.privateKey);
    jwk = { kty: 'OKP', crv: 'Ed25519', x: exported.x, d: exported.d };
    privateKey = await importPrivateJwk(jwk);
    createdAt = Date.now();
    const fp = await computeServerFp(jwk.x);
    await writeIdentityState(env, { jwk, serverPubKey: jwk.x, serverFp: fp, createdAt });
  }

  const serverPubKey = String(jwk.x);
  const serverFp = await computeServerFp(serverPubKey);
  const record = { serverPubKey, serverFp, createdAt, privateKey };
  if (cacheKeyObj) {
    isolateIdentityCache.set(cacheKeyObj, { envKeyRaw, record });
  }
  return record;
}

export async function getPublicServerIdentity(env) {
  const id = await ensureServerIdentity(env);
  return {
    serverPubKey: id.serverPubKey,
    serverFp: id.serverFp,
    endpoints: parseConfiguredEndpoints(env)
  };
}

function checkProveRateLimit(request) {
  const now = Date.now();
  const ip = String(
    request.headers.get('cf-connecting-ip')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0]
    || 'unknown'
  ).trim() || 'unknown';
  let rec = proveRateBuckets.get(ip);
  if (!rec || now >= rec.resetAt) {
    rec = { count: 0, resetAt: now + PROVE_RL_WINDOW_MS };
    proveRateBuckets.set(ip, rec);
  }
  rec.count += 1;
  if (proveRateBuckets.size > 512) {
    for (const [k, v] of proveRateBuckets.entries()) {
      if (now >= v.resetAt) proveRateBuckets.delete(k);
    }
  }
  return rec.count <= PROVE_RL_MAX_PER_IP;
}

/**
 * GET /identity/prove?nonce=... | POST /identity/prove { nonce }
 * 用本服永久 Ed25519 私钥实时签发防伪证明。
 */
export async function handleIdentityProve(request, env, summary = {}) {
  if (!checkProveRateLimit(request)) {
    return json({ ok: false, error: 'rate_limited' }, 429);
  }
  const u = new URL(request.url);
  let nonce = String(u.searchParams.get('nonce') || '').trim();
  if (!nonce && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    if (body && typeof body.nonce === 'string') nonce = body.nonce.trim();
  }
  if (!nonce) nonce = randomHex(16);
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(nonce)) {
    return json({ ok: false, error: 'invalid_nonce' }, 400);
  }

  const id = await ensureServerIdentity(env);
  const host = u.host.toLowerCase();
  const timestamp = Date.now();
  const payload = canonicalProveBytes({ serverPubKey: id.serverPubKey, nonce, timestamp, host });
  const sigBuf = await crypto.subtle.sign('Ed25519', id.privateKey, payload);
  const signature = bytesToB64(new Uint8Array(sigBuf));

  const nodeId = String((env && (env.NODE_ID || env.CFW_NODE_ID)) || 'cfw-node');
  const endpoints = parseConfiguredEndpoints(env);
  const currentOrigin = normalizeEndpointUrl(u.origin);
  if (currentOrigin && !endpoints.some(e => e.toLowerCase() === currentOrigin.toLowerCase())) {
    endpoints.unshift(currentOrigin);
  }

  return json({
    ok: true,
    serverPubKey: id.serverPubKey,
    serverFp: id.serverFp,
    nonce,
    timestamp,
    host,
    nodeId,
    coreMode: summary.coreMode === 'shell' ? 'shell' : 'full',
    accessMode: summary.accessMode === 'encrypted' ? 'encrypted' : 'open',
    encryptedGate: Boolean(summary.encryptedGate || summary.accessMode === 'encrypted'),
    endpoints,
    signature
  }, 200);
}

/**
 * 服务端到服务端探活并做 Ed25519 身份验签（供评分板防伪登记与死入口巡检使用）。
 */
export async function probeRemoteServerIdentity(rawUrl, opts = {}) {
  const origin = normalizeEndpointUrl(rawUrl);
  if (!origin) return { ok: false, alive: false, reason: 'invalid_url' };
  const nonce = randomHex(16);
  const timeoutMs = Math.max(1500, Math.min(15000, Number(opts.timeoutMs || 6500)));
  const fetchFn = typeof opts.fetchFn === 'function' ? opts.fetchFn : fetch;
  const target = `${origin}/identity/prove?nonce=${encodeURIComponent(nonce)}`;

  let res;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => { try { controller.abort(); } catch {} }, timeoutMs) : null;
    try {
      res = await fetchFn(target, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller ? controller.signal : undefined
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch (e) {
    return { ok: false, alive: false, reason: 'network_error', error: String(e && e.message || e) };
  }

  if (res.status === 404) {
    // 兼容尚未升级 /identity/prove 的老节点：降级检查 /health
    try {
      const hr = await fetchFn(`${origin}/health`, { method: 'GET', headers: { accept: 'application/json' } });
      if (hr.ok) {
        const hd = await hr.json().catch(() => null);
        return {
          ok: true,
          alive: true,
          legacyNoIdentity: true,
          serverPubKey: '',
          serverFp: '',
          coreMode: hd && hd.coreMode === 'shell' ? 'shell' : 'full',
          accessMode: hd && (hd.encryptedGate || hd.accessMode === 'encrypted') ? 'encrypted' : 'open',
          encryptedGate: Boolean(hd && (hd.encryptedGate || hd.accessMode === 'encrypted')),
          cores: Number(hd && (hd.effectiveCores || hd.cores)) || 1,
          plugins: Array.isArray(hd && hd.plugins) ? hd.plugins : []
        };
      }
    } catch { /* ignore */ }
    return { ok: false, alive: false, reason: 'http_404' };
  }

  if (!res.ok) {
    return { ok: false, alive: false, reason: `http_${res.status}` };
  }

  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object') {
    return { ok: false, alive: false, reason: 'invalid_json' };
  }

  const serverPubKey = String(data.serverPubKey || '').trim();
  const signature = String(data.signature || '').trim();
  const resNonce = String(data.nonce || '').trim();
  const timestamp = Number(data.timestamp || 0);
  const host = String(data.host || '').trim().toLowerCase();
  const expectedHost = new URL(origin).host.toLowerCase();

  if (!isValidServerPubKey(serverPubKey) || !signature) {
    return { ok: false, alive: false, reason: 'missing_identity_signature' };
  }
  if (resNonce !== nonce) {
    return { ok: false, alive: false, compromised: true, reason: 'nonce_mismatch' };
  }
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() - timestamp) > MAX_SKEW_MS) {
    return { ok: false, alive: false, reason: 'timestamp_out_of_range' };
  }
  if (host && host !== expectedHost) {
    return { ok: false, alive: false, compromised: true, reason: 'host_mismatch' };
  }

  let verified = false;
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'OKP', crv: 'Ed25519', x: serverPubKey, ext: true },
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    const payload = canonicalProveBytes({ serverPubKey, nonce: resNonce, timestamp, host });
    const sigBytes = b64ToBytes(signature);
    verified = sigBytes.length === 64 && await crypto.subtle.verify('Ed25519', key, sigBytes, payload);
  } catch {
    verified = false;
  }

  if (!verified) {
    return { ok: false, alive: false, compromised: true, reason: 'signature_mismatch' };
  }

  const expectedPub = String(opts.expectedPubKey || '').trim();
  if (expectedPub && expectedPub !== serverPubKey) {
    return {
      ok: false,
      alive: false,
      compromised: true,
      reason: 'server_identity_mismatch',
      serverPubKey,
      expectedPubKey: expectedPub
    };
  }

  const serverFp = String(data.serverFp || '').trim() || await computeServerFp(serverPubKey);
  return {
    ok: true,
    alive: true,
    verified: true,
    serverPubKey,
    serverFp,
    nodeId: String(data.nodeId || '').trim(),
    coreMode: data.coreMode === 'shell' ? 'shell' : 'full',
    accessMode: data.accessMode === 'encrypted' ? 'encrypted' : 'open',
    encryptedGate: Boolean(data.encryptedGate || data.accessMode === 'encrypted'),
    endpoints: Array.isArray(data.endpoints) ? data.endpoints.map(normalizeEndpointUrl).filter(Boolean) : [origin]
  };
}
