// Chat for World · 空核挂件模式（CFW_CORE_MODE=shell）、加密核准入（accessMode=encrypted）与官方评分板（/scoreboard）
// 严守双底座零 node:* 铁律：纯 WebCrypto + 标准 Fetch，Cloudflare Workers 与 Linux Node.js 100% 同构运行。

import { timingSafeEqualStr } from './auth.js';
// 复用 dos.js 的限流桶与真实来源 IP 口径（零 node:*，双底座同构）
import { consumeRate, rateLimited, clientAddress } from './dos.js';

const ACCESS_STATE_NS = 'access-gate';
const ACCESS_CHALLENGE_NS = 'access-challenges';
const SCOREBOARD_STATE_NS = 'scoreboard';
const CHALLENGE_TTL_MS = 60 * 1000;
const MAX_ACTIVE_CHALLENGES = 512;
const MAX_TICKETS = 200;
const MAX_SCOREBOARD_SERVERS = 200;
const ACCESS_SIGN_DOMAIN = 'cfw-access-v1\n';
const TICKET_PREFIX = 'cfwt1.';

// 挑战 nonce 持久化到 AdminDO（跨 isolate / 多实例共享），下列限流桶仅用于边缘 IP 滑动窗口。
const challengeRateBuckets = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-scoreboard-token,x-cfw-access-nonce,x-cfw-access-proof,x-cfw-access-ticket'
    }
  });
}

function randomHex(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const clean = String(str || '').trim();
  if (!clean || !/^[A-Za-z0-9_-]+$/.test(clean)) return null;
  const norm = clean.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
  try {
    const bin = atob(pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function normalizeAccessPub(pub) {
  if (!pub) return '';
  if (typeof pub === 'string') return pub.trim();
  if (typeof pub === 'object') {
    const x = String(pub.x25519 || pub.pub || '').trim();
    const e = String(pub.ed25519 || '').trim();
    return x && e ? `${x}:${e}` : (x || e || '');
  }
  return String(pub).trim();
}

export async function computeAccessChallengeProof(accessKey, nonce, pub = '') {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(accessKey || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payload = `${ACCESS_SIGN_DOMAIN}${String(nonce || '')}\n${normalizeAccessPub(pub)}`;
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('');
}

async function hmacBase64Url(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret || '')),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message || '')));
  return toBase64Url(new Uint8Array(sig));
}

export function resolveCoreMode(env) {
  const raw = String((env && env.CFW_CORE_MODE) || 'full').trim().toLowerCase();
  return raw === 'shell' ? 'shell' : 'full';
}

export function isShellCore(env) {
  return resolveCoreMode(env) === 'shell';
}

export function shellCoreBlockedResponse() {
  return json({
    ok: false,
    error: 'shell_core_no_im',
    coreMode: 'shell',
    hint: 'This node runs as a shell/widget core (no IM sessions, registration, or relay). Use /scoreboard, /trust-wall, or /plugins.'
  }, 403);
}

function internalHeaders(env) {
  const h = { 'content-type': 'application/json' };
  if (env && env.ADMIN_RESET_TOKEN) h['x-internal-admin'] = String(env.ADMIN_RESET_TOKEN);
  return h;
}

async function readAdminNs(env, ns) {
  if (!env || !env.ADMIN) return null;
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const res = await admin.fetch(new Request(`https://internal/admin/plugin/state?ns=${encodeURIComponent(ns)}`, {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.state && typeof data.state === 'object' ? data.state : null;
  } catch {
    return null;
  }
}

async function writeAdminNs(env, ns, state) {
  if (!env || !env.ADMIN) return false;
  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  const res = await admin.fetch(new Request('https://internal/admin/plugin/state', {
    method: 'POST',
    headers: internalHeaders(env),
    body: JSON.stringify({ ns, state })
  }));
  return res.ok;
}

async function readTrustState(env) {
  if (!env || !env.ADMIN) return null;
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const res = await admin.fetch(new Request('https://internal/admin/trust/state', {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    if (!res.ok) return null;
    const data = await res.json();
    return data && data.state && typeof data.state === 'object' ? data.state : null;
  } catch {
    return null;
  }
}

/** 票据签名密钥：SESSION_SECRET 优先；缺失时用 ADMIN_RESET_TOKEN 确定性派生，保证多 isolate 一致。 */
async function deriveTicketSecret(env) {
  const session = String((env && env.SESSION_SECRET) || '').trim();
  if (session) return session;
  const admin = String((env && env.ADMIN_RESET_TOKEN) || '').trim();
  if (admin) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cfw-access-ticket-secret-v1\n' + admin));
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  return randomHex(24);
}

async function defaultAccessState(env) {
  const envMode = String((env && env.CFW_ACCESS_MODE) || '').trim().toLowerCase();
  const envKey = String((env && env.CFW_ACCESS_KEY) || '').trim();
  const accessMode = (envMode === 'encrypted' || (envMode === '' && envKey.length > 0)) ? 'encrypted' : 'open';
  return {
    accessMode,
    accessKey: envKey,
    ticketSecret: await deriveTicketSecret(env),
    tickets: {},
    updatedAt: null
  };
}

export async function loadAccessGateState(env) {
  const base = await defaultAccessState(env);
  const stored = await readAdminNs(env, ACCESS_STATE_NS);
  if (!stored) return base;
  const accessMode = stored.accessMode === 'encrypted' ? 'encrypted' : (stored.accessMode === 'open' ? 'open' : base.accessMode);
  const accessKey = typeof stored.accessKey === 'string' && stored.accessKey.trim()
    ? stored.accessKey.trim()
    : base.accessKey;
  const ticketSecret = typeof stored.ticketSecret === 'string' && stored.ticketSecret.trim()
    ? stored.ticketSecret.trim()
    : base.ticketSecret;
  const tickets = stored.tickets && typeof stored.tickets === 'object' ? stored.tickets : {};
  return {
    accessMode,
    accessKey,
    ticketSecret,
    tickets,
    updatedAt: stored.updatedAt || null
  };
}

export async function getPublicAccessSummary(env) {
  const coreMode = resolveCoreMode(env);
  const st = await loadAccessGateState(env).catch(() => defaultAccessState(env)); // catch 返回 Promise 由 await 解包
  // 空核不提供聊天注册：无论存储状态如何，公开面一律声明开放（无 IM 可被加密门保护）。
  const encryptedGate = !isShellCore(env) && st.accessMode === 'encrypted';
  return {
    coreMode,
    accessMode: encryptedGate ? 'encrypted' : 'open',
    encryptedGate,
    scoreboardEnabled: true
  };
}

async function loadChallenges(env, now = Date.now()) {
  const map = new Map();
  const stored = await readAdminNs(env, ACCESS_CHALLENGE_NS);
  if (stored && stored.challenges && typeof stored.challenges === 'object') {
    for (const [nonce, exp] of Object.entries(stored.challenges)) {
      const t = Number(exp);
      if (Number.isFinite(t) && t > now) map.set(String(nonce), t);
    }
  }
  return map;
}

async function saveChallenges(env, map) {
  const challenges = {};
  for (const [nonce, exp] of map.entries()) challenges[nonce] = exp;
  await writeAdminNs(env, ACCESS_CHALLENGE_NS, { v: 1, challenges, updatedAt: Date.now() });
}

function pruneChallengeMap(map, now = Date.now()) {
  for (const [k, exp] of map.entries()) {
    if (exp <= now) map.delete(k);
  }
  while (map.size > MAX_ACTIVE_CHALLENGES) {
    const first = map.keys().next().value;
    if (!first) break;
    map.delete(first);
  }
}

/** 边缘限流：匿名挑战 20 次/分钟/IP，防止刷接口挤掉他人挑战槽位。 */
function accessChallengeRateLimit(request) {
  if (!request) return null;
  const limited = consumeRate(challengeRateBuckets, `ip:${clientAddress(request)}|access-challenge`, 20);
  if (!limited.ok) return rateLimited('/access/challenge', limited.retryAfter);
  return null;
}

export async function handleAccessChallenge(env, request = null) {
  const coreMode = resolveCoreMode(env);
  const st = await loadAccessGateState(env);
  // 空核无注册入口：不发 nonce，避免无意义消耗与误导。
  if (isShellCore(env)) {
    return json({
      ok: true,
      coreMode,
      accessMode: 'open',
      encryptedGate: false,
      nonce: null
    }, 200);
  }
  const limited = accessChallengeRateLimit(request);
  if (limited) return limited;
  const now = Date.now();
  const map = await loadChallenges(env, now);
  pruneChallengeMap(map, now);
  const nonce = randomHex(16);
  const expiresAt = now + CHALLENGE_TTL_MS;
  map.set(nonce, expiresAt);
  await saveChallenges(env, map);
  return json({
    ok: true,
    coreMode,
    accessMode: st.accessMode,
    encryptedGate: st.accessMode === 'encrypted',
    nonce,
    expiresAt
  }, 200);
}

export async function verifyEncryptedRegistration(env, request, body = {}) {
  const st = await loadAccessGateState(env);
  if (st.accessMode !== 'encrypted') {
    return { ok: true, accessMode: 'open', method: 'open' };
  }

  const rawTicket = String(
    (body && body.accessTicket)
    || request.headers.get('x-cfw-access-ticket')
    || ''
  ).trim();

  // 路径 1：签名入服票据（支持限时、限次、可吊销）
  if (rawTicket) {
    if (!rawTicket.startsWith(TICKET_PREFIX)) {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    const rest = rawTicket.slice(TICKET_PREFIX.length);
    const dot = rest.indexOf('.');
    if (dot <= 0) {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    const payloadB64u = rest.slice(0, dot);
    const sigB64u = rest.slice(dot + 1);
    const expectedSig = await hmacBase64Url(st.ticketSecret, `${TICKET_PREFIX}${payloadB64u}`);
    if (!timingSafeEqualStr(sigB64u, expectedSig)) {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    const rawBytes = fromBase64Url(payloadB64u);
    if (!rawBytes) {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    let payload = null;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBytes));
    } catch {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    const tid = String((payload && payload.id) || '').trim();
    const rec = tid && st.tickets && st.tickets[tid] ? st.tickets[tid] : null;
    if (!rec) {
      return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_ticket', accessMode: 'encrypted' } };
    }
    if (rec.revoked) {
      return { ok: false, status: 403, body: { ok: false, error: 'access_ticket_revoked', accessMode: 'encrypted' } };
    }
    const now = Date.now();
    if (Number(rec.expiresAt) > 0 && now > Number(rec.expiresAt)) {
      return { ok: false, status: 403, body: { ok: false, error: 'access_ticket_expired', accessMode: 'encrypted' } };
    }
    const maxUses = Math.max(1, Number(rec.maxUses) || 1);
    const usedCount = Math.max(0, Number(rec.usedCount) || 0);
    if (usedCount >= maxUses) {
      return { ok: false, status: 403, body: { ok: false, error: 'access_ticket_exhausted', accessMode: 'encrypted' } };
    }
    return { ok: true, accessMode: 'encrypted', method: 'ticket', ticketId: tid };
  }

  // 路径 2：零明文 HMAC-SHA256 挑战-响应（不传明文 accessKey）
  const challengeObj = body && body.accessChallenge && typeof body.accessChallenge === 'object'
    ? body.accessChallenge
    : {};
  const nonce = String(challengeObj.nonce || request.headers.get('x-cfw-access-nonce') || '').trim();
  const proof = String(challengeObj.proof || request.headers.get('x-cfw-access-proof') || '').trim().toLowerCase();
  const pub = normalizeAccessPub(body && body.pub);

  if (!nonce || !proof) {
    return {
      ok: false,
      status: 403,
      body: {
        ok: false,
        error: 'encrypted_access_required',
        accessMode: 'encrypted',
        hint: 'This server requires an encrypted access key challenge (/access/challenge) or signed join ticket.'
      }
    };
  }
  if (!st.accessKey) {
    return {
      ok: false,
      status: 403,
      body: { ok: false, error: 'encrypted_access_ticket_only', accessMode: 'encrypted' }
    };
  }

  const now = Date.now();
  const map = await loadChallenges(env, now);
  const exp = map.get(nonce);
  if (!exp || exp <= now) {
    return { ok: false, status: 403, body: { ok: false, error: 'access_challenge_expired', accessMode: 'encrypted' } };
  }
  const expectedProof = await computeAccessChallengeProof(st.accessKey, nonce, pub);
  if (!timingSafeEqualStr(proof, expectedProof)) {
    return { ok: false, status: 403, body: { ok: false, error: 'invalid_access_proof', accessMode: 'encrypted' } };
  }
  // 严格单次消费，防重放（持久化删除，跨 isolate 生效）
  map.delete(nonce);
  await saveChallenges(env, map);
  return { ok: true, accessMode: 'encrypted', method: 'challenge' };
}

export async function consumeEncryptedRegistration(env, gateResult) {
  if (!gateResult || gateResult.method !== 'ticket' || !gateResult.ticketId) return;
  const st = await loadAccessGateState(env);
  const rec = st.tickets && st.tickets[gateResult.ticketId];
  if (!rec) return;
  rec.usedCount = Math.max(0, Number(rec.usedCount) || 0) + 1;
  rec.lastUsedAt = Date.now();
  st.updatedAt = Date.now();
  await writeAdminNs(env, ACCESS_STATE_NS, st);
}

function sanitizeServerUrl(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s || s.length > 320) return '';
  try {
    const u = new URL(s);
    const proto = u.protocol.toLowerCase();
    const host = u.hostname.toLowerCase();
    if (proto === 'https:') return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
    if (proto === 'http:' && (host === '127.0.0.1' || host === 'localhost')) {
      return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
    }
  } catch { /* ignore */ }
  return '';
}

function sanitizeScoreboardEntry(input, now = Date.now()) {
  const url = sanitizeServerUrl(input && (input.url || input.endpoint));
  if (!url) return null;
  const id = String((input && (input.id || input.nodeId || input.peerId)) || url)
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '-')
    .slice(0, 64);
  const name = String((input && input.name) || id).trim().slice(0, 48) || id;
  const cores = Math.max(1, Math.min(4096, Math.floor(Number(input && input.cores) || 1)));
  const coreMode = String((input && input.coreMode) || 'full').trim().toLowerCase() === 'shell' ? 'shell' : 'full';
  const accessMode = String((input && input.accessMode) || '').trim().toLowerCase() === 'encrypted' || Boolean(input && input.encryptedGate)
    ? 'encrypted'
    : 'open';
  const scoreRaw = Number(input && input.score);
  const score = Number.isFinite(scoreRaw) ? Math.max(0, Math.min(100, Math.round(scoreRaw))) : 80;
  const status = String((input && input.status) || 'verified').trim().slice(0, 24) || 'verified';
  const region = String((input && input.region) || '').trim().slice(0, 32);
  const plugins = Array.isArray(input && input.plugins)
    ? input.plugins.map(x => String(x || '').trim().slice(0, 40)).filter(Boolean).slice(0, 16)
    : [];
  const halfTierNotice = String((input && input.halfTierNotice) || '').trim().slice(0, 140);
  return {
    id,
    name,
    url,
    cores,
    coreMode,
    accessMode,
    encryptedGate: accessMode === 'encrypted',
    score,
    status,
    region,
    plugins,
    halfTierNotice,
    lastSeenAt: Number(input && input.lastSeenAt) || now
  };
}

export async function handlePublicScoreboard(env) {
  const coreMode = resolveCoreMode(env);
  const nodeId = String((env && (env.NODE_ID || env.CFW_NODE_ID)) || 'cfw-node');
  const sbState = await readAdminNs(env, SCOREBOARD_STATE_NS);
  const trustState = await readTrustState(env);

  const byUrl = new Map();
  const storedList = sbState && Array.isArray(sbState.servers) ? sbState.servers : [];
  for (const item of storedList) {
    const clean = sanitizeScoreboardEntry(item, item && item.lastSeenAt);
    if (clean) byUrl.set(clean.url.toLowerCase(), clean);
  }

  // 自动汇聚已通过官方信任评分墙审计的节点，形成统一公开评分板
  const trustPeers = trustState && trustState.peers && typeof trustState.peers === 'object'
    ? Object.values(trustState.peers)
    : [];
  for (const p of trustPeers) {
    if (!p || typeof p !== 'object') continue;
    const clean = sanitizeScoreboardEntry({
      id: p.peerId || p.nodeId || p.id,
      name: p.name || p.peerId || p.nodeId,
      url: p.endpoint || p.url,
      cores: p.effectiveCores || p.cores || 1,
      coreMode: p.coreMode || 'full',
      accessMode: p.accessMode || (p.encryptedGate ? 'encrypted' : 'open'),
      score: typeof p.score === 'number' ? p.score : (p.tier === 'green' ? 95 : 80),
      status: p.status || p.tier || 'verified',
      region: p.region || '',
      plugins: Array.isArray(p.plugins) ? p.plugins : [],
      halfTierNotice: p.halfTierNotice || '',
      lastSeenAt: p.lastProbeAt || p.updatedAt || Date.now()
    });
    if (clean && !byUrl.has(clean.url.toLowerCase())) {
      byUrl.set(clean.url.toLowerCase(), clean);
    }
  }

  const servers = Array.from(byUrl.values()).sort((a, b) =>
    (b.score - a.score) || (b.cores - a.cores) || (b.lastSeenAt - a.lastSeenAt)
  );

  return json({
    ok: true,
    coreMode,
    scoreboardHost: nodeId,
    updatedAt: (sbState && sbState.updatedAt) || Date.now(),
    count: servers.length,
    servers
  }, 200);
}

async function upsertScoreboardEntry(env, rawEntry) {
  const clean = sanitizeScoreboardEntry(rawEntry, Date.now());
  if (!clean) return { ok: false, error: 'valid https:// server url required' };
  const cur = (await readAdminNs(env, SCOREBOARD_STATE_NS)) || { servers: [], updatedAt: null };
  const list = Array.isArray(cur.servers) ? cur.servers.slice() : [];
  const idx = list.findIndex(x => x && String(x.url || '').toLowerCase() === clean.url.toLowerCase());
  if (idx >= 0) list[idx] = { ...list[idx], ...clean, lastSeenAt: Date.now() };
  else list.unshift(clean);
  const trimmed = list.slice(0, MAX_SCOREBOARD_SERVERS);
  const next = { servers: trimmed, updatedAt: Date.now() };
  await writeAdminNs(env, SCOREBOARD_STATE_NS, next);
  return { ok: true, entry: clean, count: trimmed.length };
}

export async function handleScoreboardAnnounce(request, env, { requireExternalAdmin } = {}) {
  const token = String(request.headers.get('x-scoreboard-token') || '').trim();
  const allowedTokens = [
    env && env.SCOREBOARD_ANNOUNCE_TOKEN,
    env && env.FEDERATION_SECRET,
    env && env.ADMIN_RESET_TOKEN
  ].map(v => String(v || '').trim()).filter(Boolean);

  const tokenOk = token && allowedTokens.some(expected => timingSafeEqualStr(token, expected));
  if (!tokenOk) {
    const adminDenied = typeof requireExternalAdmin === 'function' ? requireExternalAdmin(request, env) : json({ ok: false, error: 'unauthorized' }, 401);
    if (adminDenied) return json({ ok: false, error: 'scoreboard_announce_unauthorized' }, 401);
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid json body' }, 400);
  const res = await upsertScoreboardEntry(env, body);
  if (!res.ok) return json(res, 400);
  return json(res, 200);
}

function maskKeyHint(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '***';
  return `${s.slice(0, 3)}***${s.slice(-3)} (${s.length} chars)`;
}

export async function handleAdminAccessAndScoreboard(request, env, path, { requireExternalAdmin, recordAdminAudit } = {}) {
  const denied = requireExternalAdmin(request, env);
  if (denied) return denied;

  // GET /admin/access
  if (path === '/admin/access' && request.method === 'GET') {
    const st = await loadAccessGateState(env);
    const tickets = Object.values(st.tickets || {})
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
      .map(t => ({
        id: t.id,
        label: t.label || '',
        maxUses: t.maxUses,
        usedCount: t.usedCount || 0,
        expiresAt: t.expiresAt,
        createdAt: t.createdAt,
        revoked: !!t.revoked
      }));
    return json({
      ok: true,
      coreMode: resolveCoreMode(env),
      accessMode: st.accessMode,
      encryptedGate: st.accessMode === 'encrypted',
      hasAccessKey: Boolean(st.accessKey),
      keyHint: maskKeyHint(st.accessKey),
      tickets,
      updatedAt: st.updatedAt
    }, 200);
  }

  // POST /admin/access — 切换开放/加密核模式 & 设置/生成入服密钥
  if (path === '/admin/access' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid json body' }, 400);
    // 空核没有 IM/注册入口，绝不提供“加密核”误导客户端索取入服密钥。
    if (isShellCore(env) && body.accessMode === 'encrypted') {
      return json({ ok: false, error: 'shell_core_no_im_access_gate' }, 400);
    }
    const st = await loadAccessGateState(env);
    if (body.accessMode === 'open' || body.accessMode === 'encrypted') {
      st.accessMode = body.accessMode;
    }
    let generatedKey = null;
    if (body.generateKey === true) {
      generatedKey = 'cfwk-' + randomHex(12);
      st.accessKey = generatedKey;
    } else if (typeof body.accessKey === 'string') {
      const nextKey = body.accessKey.trim();
      if (nextKey.length > 0 && nextKey.length < 4) {
        return json({ ok: false, error: 'accessKey must be at least 4 characters' }, 400);
      }
      st.accessKey = nextKey;
    }
    if (st.accessMode === 'encrypted' && !st.accessKey) {
      generatedKey = 'cfwk-' + randomHex(12);
      st.accessKey = generatedKey;
    }
    st.updatedAt = Date.now();
    await writeAdminNs(env, ACCESS_STATE_NS, st);
    if (typeof recordAdminAudit === 'function') {
      await recordAdminAudit(env, request, 'access.update', { accessMode: st.accessMode, rotatedKey: Boolean(generatedKey || body.accessKey) }).catch(() => {});
    }
    return json({
      ok: true,
      coreMode: resolveCoreMode(env),
      accessMode: st.accessMode,
      encryptedGate: st.accessMode === 'encrypted',
      hasAccessKey: Boolean(st.accessKey),
      keyHint: maskKeyHint(st.accessKey),
      generatedKey
    }, 200);
  }

  // POST /admin/access/tickets — 签发限时/限次签名入服票据
  if (path === '/admin/access/tickets' && request.method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const st = await loadAccessGateState(env);
    const ticketId = 'tkt_' + randomHex(6);
    const label = String((body && body.label) || '').trim().slice(0, 48);
    const maxUses = Math.max(1, Math.min(1000, Math.floor(Number(body && body.maxUses) || 1)));
    const ttlHours = Math.max(1, Math.min(8760, Number(body && body.ttlHours) || 24));
    const now = Date.now();
    const expiresAt = now + Math.round(ttlHours * 3600 * 1000);
    const payload = { id: ticketId, maxUses, exp: expiresAt };
    const payloadB64u = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
    const sigB64u = await hmacBase64Url(st.ticketSecret, `${TICKET_PREFIX}${payloadB64u}`);
    const ticket = `${TICKET_PREFIX}${payloadB64u}.${sigB64u}`;

    const tickets = st.tickets && typeof st.tickets === 'object' ? { ...st.tickets } : {};
    // 清理超量最老票据
    const existingIds = Object.keys(tickets);
    if (existingIds.length >= MAX_TICKETS) {
      existingIds
        .sort((a, b) => (Number(tickets[a].createdAt) || 0) - (Number(tickets[b].createdAt) || 0))
        .slice(0, existingIds.length - MAX_TICKETS + 1)
        .forEach(k => { delete tickets[k]; });
    }
    tickets[ticketId] = { id: ticketId, label, maxUses, usedCount: 0, expiresAt, createdAt: now, revoked: false };
    st.tickets = tickets;
    st.updatedAt = now;
    await writeAdminNs(env, ACCESS_STATE_NS, st);
    if (typeof recordAdminAudit === 'function') {
      await recordAdminAudit(env, request, 'access.ticket.issue', { ticketId, maxUses, ttlHours }).catch(() => {});
    }
    const publicBase = sanitizeServerUrl((env && env.CFW_PUBLIC_URL) || new URL(request.url).origin);
    const joinUrl = publicBase
      ? `cfw://join?server=${encodeURIComponent(publicBase)}&ticket=${encodeURIComponent(ticket)}`
      : '';
    return json({
      ok: true,
      ticketId,
      label,
      maxUses,
      expiresAt,
      ticket,
      joinUrl
    }, 200);
  }

  // POST /admin/access/tickets/revoke — 立即吊销某张入服票据
  if (path === '/admin/access/tickets/revoke' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const ticketId = String((body && body.ticketId) || '').trim();
    if (!ticketId) return json({ ok: false, error: 'ticketId required' }, 400);
    const st = await loadAccessGateState(env);
    if (!st.tickets || !st.tickets[ticketId]) {
      return json({ ok: false, error: 'ticket_not_found' }, 404);
    }
    st.tickets[ticketId].revoked = true;
    st.tickets[ticketId].revokedAt = Date.now();
    st.updatedAt = Date.now();
    await writeAdminNs(env, ACCESS_STATE_NS, st);
    if (typeof recordAdminAudit === 'function') {
      await recordAdminAudit(env, request, 'access.ticket.revoke', { ticketId }).catch(() => {});
    }
    return json({ ok: true, ticketId, revoked: true }, 200);
  }

  // POST /admin/scoreboard/upsert — 管理台手动登记/更新评分板服务器
  if (path === '/admin/scoreboard/upsert' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid json body' }, 400);
    const res = await upsertScoreboardEntry(env, body);
    if (!res.ok) return json(res, 400);
    if (typeof recordAdminAudit === 'function') {
      await recordAdminAudit(env, request, 'scoreboard.upsert', { url: res.entry.url, accessMode: res.entry.accessMode }).catch(() => {});
    }
    return json(res, 200);
  }

  // POST /admin/scoreboard/remove — 管理台移除评分板服务器
  if (path === '/admin/scoreboard/remove' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    const targetUrl = sanitizeServerUrl(body && body.url);
    const targetId = String((body && body.id) || '').trim();
    if (!targetUrl && !targetId) return json({ ok: false, error: 'url or id required' }, 400);
    const cur = (await readAdminNs(env, SCOREBOARD_STATE_NS)) || { servers: [], updatedAt: null };
    const before = Array.isArray(cur.servers) ? cur.servers : [];
    const after = before.filter(x => {
      if (!x) return false;
      if (targetUrl && String(x.url || '').toLowerCase() === targetUrl.toLowerCase()) return false;
      if (targetId && String(x.id || '') === targetId) return false;
      return true;
    });
    await writeAdminNs(env, SCOREBOARD_STATE_NS, { servers: after, updatedAt: Date.now() });
    return json({ ok: true, removed: before.length - after.length, count: after.length }, 200);
  }

  return json({ ok: false, error: 'unknown access/scoreboard admin endpoint', path }, 404);
}
