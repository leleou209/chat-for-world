// chat for world · 中继在线态、ICE/TURN、盲扇出、UnifiedPush 唤醒、/mux/ws 与 /metrics 模块（零 node:* 依赖）
import { clientAddress, consumeRate, rateLimited, ONLINE_MS, DEVICE_ID_RE, validatePushWakeEndpoint } from './dos.js';
import { routingInstanceFor, aliasShardOf } from './shard.js';
import { jsonResponse as json, internalHeaders, timingSafeEqualStr } from './runtime/base.js';
import { hasModule, nodeCapabilities } from './modules.js';
import { maybeForwardClusterDelivery } from './cluster-runtime.js';
import { getEnabledPluginsState } from './plugin-host.js';
import { SERVER_VERSION } from './version.js';
import { detectServerRuntime } from './routes-release-mirror.js';
import { requireSessionAuth } from './routes-admin.js';
import { routeForRouter, aliasTarget, aliasTargets, expiredAliasResponse, registryAsk, edgeGuard, forwardClientHeaders } from './routes-registry.js';

const pushWakeBuckets = new Map();
const PUSH_WAKE_COOLDOWN_MS = 15 * 1000;
const PUSH_WAKE_MAX_BUCKETS = 10000;
const PUSH_WAKE_PAYLOAD = '{"t":"wake"}';
const EPHEMERAL_WAKE_TYPES = new Set(['sdp', 'sdp-a', 'ice', 'ice-batch', 'p2p-ready', 'typing']);
const DEFAULT_MAX_FANOUT_TARGETS = 100;
const HARD_MAX_FANOUT_TARGETS = 200;
const MAX_FANOUT_BODY_BYTES = 64 * 1024;

export function maxFanoutFor(env) {
  const n = Number(env && env.MAX_FANOUT_TARGETS);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_MAX_FANOUT_TARGETS;
  return Math.min(HARD_MAX_FANOUT_TARGETS, Math.floor(n));
}

export async function handleRelayPresence(request, env) {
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

export const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.chat.bilibili.com:3478' },
  { urls: 'stun:stun.hitv.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' }
];

export async function buildEphemeralTurnEntry(turnUrlsRaw, turnSecret, subjectTag, ttlSec = 3600) {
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

export async function fetchCloudflareCallsTurn(tokenId, apiToken, ttlSec = 3600, fetchImpl = null) {
  const id = String(tokenId || '').trim();
  const tok = String(apiToken || '').trim();
  if (!id || !tok) return [];
  const fn = typeof fetchImpl === 'function' ? fetchImpl : fetch;
  const clampedTtl = Math.max(300, Math.min(86400, Number(ttlSec) || 3600));
  const res = await fn(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(id)}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: {
      'authorization': `Bearer ${tok}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify({ ttl: clampedTtl })
  });
  if (!res || !res.ok) return [];
  const data = await res.json().catch(() => null);
  const raw = data && data.iceServers;
  const list = Array.isArray(raw) ? raw : (raw && raw.urls ? [raw] : []);
  return list.filter(item => item && item.urls);
}

export async function handleRelayIce(request, env) {
  const auth = await requireSessionAuth(request, env);
  if (auth.error) return auth.error;
  const iceServers = DEFAULT_ICE_SERVERS.map(item => ({ ...item }));
  let hasTurn = false;
  const sources = ['stun'];
  const ttlSec = Math.max(300, Math.min(7200, Number(env && env.TURN_TTL_SEC) || 3600));
  const expiresAt = Date.now() + ttlSec * 1000;
  try {
    if (env && env.CF_CALLS_TURN_TOKEN_ID && env.CF_CALLS_TURN_API_TOKEN) {
      const cfEntries = await fetchCloudflareCallsTurn(
        env.CF_CALLS_TURN_TOKEN_ID,
        env.CF_CALLS_TURN_API_TOKEN,
        ttlSec,
        env.__turnFetch || null
      ).catch(() => []);
      if (cfEntries.length) {
        for (const entry of cfEntries) iceServers.push(entry);
        hasTurn = true;
        sources.push('cloudflare-calls');
      }
    }
    if (env && env.TURN_URLS && env.TURN_SECRET) {
      const turnEntry = await buildEphemeralTurnEntry(env.TURN_URLS, env.TURN_SECRET, auth.session && auth.session.code, ttlSec);
      if (turnEntry) {
        iceServers.push(turnEntry);
        hasTurn = true;
        sources.push('coturn');
      }
    }
    if (env && env.TURN_ICE_JSON) {
      const extra = JSON.parse(String(env.TURN_ICE_JSON));
      if (Array.isArray(extra)) {
        let addedStatic = false;
        for (const item of extra) {
          if (item && item.urls) {
            iceServers.push(item);
            addedStatic = true;
            const u = Array.isArray(item.urls) ? item.urls.join(',') : String(item.urls);
            if (/^turns?:/i.test(u) || /turns?:/i.test(u)) hasTurn = true;
          }
        }
        if (addedStatic) sources.push('static-json');
      }
    }
  } catch { /* ignore malformed optional TURN env */ }
  return json({ ok: true, ttlSec, expiresAt, hasTurn, sources, iceServers }, 200);
}

export function isEphemeralWakeData(data) {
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

export function schedulePushWake(ctx, env, opts) {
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
export async function handleFanout(kind, request, env, ctx = null) {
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

export async function handleResolvePeers(request, env) {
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

export function createMuxVirtualSockets(physicalWs) {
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

export async function handleMuxWs(request, env) {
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

export async function handleMetrics(request, env) {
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
