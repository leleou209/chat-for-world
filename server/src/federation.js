// chat for world · 外挂块：federation（去中心化服务器集群 · 距离矢量路由表 + 跨服密文转发）
//
// 严格遵循去中心化体积云边界（appeal.md 2026-11-27）：
// - 本模块**没有全网拓扑地图**，只与直连邻居交换「可达目标 + 最小跳数开销（Distance-Vector）」；
// - 每个加入者（不论 6 核、3 核还是单核）在集群中都是平等个体，可查「能否到达某服、下一跳是谁、跳数开销多少」；
// - 跨服消息全程保持端到端密文（E2E ciphertext），沿途节点与目标服绝不解密。
import { parseNodeConfig } from './modules.js';
import { routingInstanceFor } from './shard.js';
import { isTargetBlacklisted } from './trust-wall.js';

const MAX_SEEN_IDS = 1000;
const MAX_INBOX = 100;
const MAX_HOPS = 8;
const DEFAULT_TTL = 6;

const unitStates = new WeakMap();

function emptyState() {
  return {
    peers: new Map(),       // peerId -> { peerId, endpoint, label, enabled, tx, rx, errors, addedAt }
    peerVectors: new Map(), // peerId -> Map<targetNode, hops>（仅保存直连邻居宣告的距离矢量）
    routes: new Map(),      // targetNode -> { targetNode, nextHop, hops, cost, updatedAt }
    seen: new Map(),        // msgId -> ts (防环去重)
    inbox: [],              // 管理面只读摘要（仅元数据与密文长度/前缀）
    userInbox: new Map(),   // targetCode -> Array<opaque E2E envelope>（供本服用户拉取跨服密文）
    removedSeedPeers: new Set(),
    stats: { received: 0, forwarded: 0, delivered: 0, droppedLoop: 0, droppedTtl: 0, droppedUnreachable: 0, gossipRx: 0, gossipTx: 0 }
  };
}

function applySeedPeers(st, env, myNodeId) {
  const raw = String((env && env.CFW_PEERS) || '').trim();
  if (!raw) return false;
  let changed = false;
  for (const item of raw.split(',')) {
    const idx = item.indexOf('=');
    if (idx <= 0) continue;
    const peerId = item.slice(0, idx).trim();
    const endpoint = item.slice(idx + 1).trim().replace(/\/+$/, '');
    if (!peerId || peerId === myNodeId || !endpoint || !/^https?:\/\//i.test(endpoint)) continue;
    if (st.removedSeedPeers && st.removedSeedPeers.has(peerId)) continue;
    if (!st.peers.has(peerId)) {
      st.peers.set(peerId, {
        peerId,
        endpoint,
        label: peerId,
        enabled: true,
        tx: 0,
        rx: 0,
        errors: 0,
        addedAt: Date.now()
      });
      changed = true;
    }
  }
  return changed;
}

function serializeState(st) {
  return {
    peers: [...st.peers.values()],
    peerVectors: Object.fromEntries(
      [...st.peerVectors.entries()].map(([k, v]) => [k, [...v.entries()]])
    ),
    seen: [...st.seen.entries()].slice(-MAX_SEEN_IDS),
    inbox: st.inbox.slice(-MAX_INBOX),
    userInbox: Object.fromEntries(
      [...st.userInbox.entries()].map(([k, list]) => [k, Array.isArray(list) ? list.slice(-200) : []])
    ),
    removedSeedPeers: [...(st.removedSeedPeers || [])],
    stats: { ...st.stats }
  };
}

function hydrateState(raw) {
  const st = emptyState();
  if (!raw || typeof raw !== 'object') return st;
  if (Array.isArray(raw.peers)) {
    for (const p of raw.peers) {
      if (p && p.peerId && p.endpoint) st.peers.set(String(p.peerId), { ...p });
    }
  }
  if (raw.peerVectors && typeof raw.peerVectors === 'object') {
    for (const [k, entries] of Object.entries(raw.peerVectors)) {
      if (Array.isArray(entries)) {
        st.peerVectors.set(k, new Map(entries.map(([t, h]) => [String(t), Number(h)])));
      }
    }
  }
  if (Array.isArray(raw.seen)) {
    for (const [id, ts] of raw.seen.slice(-MAX_SEEN_IDS)) {
      if (id) st.seen.set(String(id), Number(ts) || Date.now());
    }
  }
  if (Array.isArray(raw.inbox)) st.inbox = raw.inbox.slice(-MAX_INBOX);
  if (raw.userInbox && typeof raw.userInbox === 'object') {
    for (const [code, list] of Object.entries(raw.userInbox)) {
      if (Array.isArray(list) && list.length) st.userInbox.set(String(code), list.slice(-200));
    }
  }
  if (Array.isArray(raw.removedSeedPeers)) {
    for (const id of raw.removedSeedPeers) st.removedSeedPeers.add(String(id));
  }
  if (raw.stats && typeof raw.stats === 'object') {
    st.stats = { ...st.stats, ...raw.stats };
  }
  return st;
}

function getState(env) {
  let st = unitStates.get(env);
  if (!st) {
    st = emptyState();
    unitStates.set(env, st);
  }
  return st;
}

async function loadState(env, cfg) {
  if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/federation/state', {
        method: 'GET',
        headers: { 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') }
      }));
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok) {
        const st = hydrateState(data.state);
        const seeded = applySeedPeers(st, env, cfg.nodeId);
        unitStates.set(env, st);
        if (seeded) await saveState(env, st);
        return st;
      }
    } catch { /* fallback to in-memory unitStates */ }
  }
  const st = getState(env);
  applySeedPeers(st, env, cfg.nodeId);
  return st;
}

async function saveState(env, st) {
  unitStates.set(env, st);
  if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      await admin.fetch(new Request('https://internal/admin/federation/state', {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '')
        },
        body: JSON.stringify({ state: serializeState(st) })
      }));
    } catch { /* non-fatal in ephemeral tests */ }
  }
}

function recomputeRoutes(st, myNodeId) {
  const next = new Map();
  const now = Date.now();
  // 1) 所有已启用的直连邻居默认 1 跳可达
  for (const peer of st.peers.values()) {
    if (!peer.enabled) continue;
    next.set(peer.peerId, {
      targetNode: peer.peerId,
      nextHop: peer.peerId,
      hops: 1,
      cost: 1,
      direct: true,
      updatedAt: now
    });
  }
  // 2) 合并直连邻居宣告的距离矢量（Bellman-Ford，取最小跳数开销）
  for (const [peerId, vec] of st.peerVectors.entries()) {
    const peer = st.peers.get(peerId);
    if (!peer || !peer.enabled) continue;
    for (const [targetNode, peerHops] of vec.entries()) {
      if (!targetNode || targetNode === myNodeId) continue;
      const candidateHops = Number(peerHops) + 1;
      if (!Number.isInteger(candidateHops) || candidateHops < 1 || candidateHops > MAX_HOPS) continue;
      const existing = next.get(targetNode);
      if (!existing || candidateHops < existing.hops || (candidateHops === existing.hops && peerId < existing.nextHop)) {
        next.set(targetNode, {
          targetNode,
          nextHop: peerId,
          hops: candidateHops,
          cost: candidateHops,
          direct: candidateHops === 1,
          updatedAt: now
        });
      }
    }
  }
  st.routes = next;
  return next;
}

function recordSeen(st, msgId) {
  if (st.seen.has(msgId)) return false;
  st.seen.set(msgId, Date.now());
  if (st.seen.size > MAX_SEEN_IDS) {
    const oldest = st.seen.keys().next().value;
    st.seen.delete(oldest);
  }
  return true;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-peer-from'
    }
  });
}

function federationToken(env) {
  return String((env && (env.FEDERATION_SECRET || env.ADMIN_RESET_TOKEN)) || '').trim();
}

function constantTimeEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function requireFederationPeerAuth(request, env) {
  const expected = federationToken(env);
  if (!expected) {
    if (String(env && env.CFW_ENV || 'dev') === 'production') {
      return json({ ok: false, error: 'federation peer auth secret is not configured' }, 503);
    }
    return null;
  }
  const provided = String(request.headers.get('x-federation-token') || '').trim();
  if (!provided || !constantTimeEq(provided, expected)) {
    return json({ ok: false, error: 'unauthorized federation peer' }, 401);
  }
  return null;
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = 5000) {
  if (typeof AbortController !== 'function') return fetch(url, opts);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...opts, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function broadcastGossip(st, env, myNodeId) {
  recomputeRoutes(st, myNodeId);
  let sent = 0;
  const results = [];
  const fedToken = federationToken(env);
  for (const peer of st.peers.values()) {
    if (!peer.enabled) continue;
    // 水平分割（Split Horizon）：不把「下一跳就是该邻居」的路由回灌给它，防止路由环路
    const vector = [{ targetNode: myNodeId, hops: 0 }];
    for (const r of st.routes.values()) {
      if (r.nextHop !== peer.peerId && r.hops < MAX_HOPS) {
        vector.push({ targetNode: r.targetNode, hops: r.hops });
      }
    }
    const t0 = Date.now();
    try {
      st.stats.gossipTx++;
      sent++;
      const headers = { 'content-type': 'application/json', 'x-peer-from': myNodeId };
      if (fedToken) headers['x-federation-token'] = fedToken;
      const resp = await fetchWithTimeout(`${peer.endpoint}/federation/gossip`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ fromPeer: myNodeId, vector })
      }, 5000);
      const rttMs = Date.now() - t0;
      const body = await resp.json().catch(() => null);
      if (!resp.ok || !body || body.ok !== true) {
        peer.errors++;
        results.push({ peerId: peer.peerId, endpoint: peer.endpoint, ok: false, status: resp.status, rttMs, error: (body && body.error) || `HTTP ${resp.status}` });
      } else {
        results.push({ peerId: peer.peerId, endpoint: peer.endpoint, ok: true, status: resp.status, rttMs, remoteNodeId: body.nodeId || peer.peerId });
      }
    } catch (err) {
      peer.errors++;
      results.push({ peerId: peer.peerId, endpoint: peer.endpoint, ok: false, status: 0, rttMs: Date.now() - t0, error: String(err && err.message || err) });
    }
  }
  return { sent, results };
}

async function forwardEnvelope(st, env, cfg, envelope, fromPeer) {
  const {
    msgId, originNode, targetNode, fromCode = null, fromNick = null, fromFp = null,
    targetCode = null, ttl = DEFAULT_TTL, path: pathTrace = [], ciphertext, iv = null
  } = envelope;

  st.stats.received++;
  if (fromPeer && st.peers.has(fromPeer)) {
    st.peers.get(fromPeer).rx++;
  }

  // ① 防环去重
  if (!recordSeen(st, msgId)) {
    st.stats.droppedLoop++;
    return { status: 200, body: { ok: true, action: 'dropped', reason: 'loop-detected', nodeId: cfg.nodeId, msgId } };
  }

  const nextPath = [...pathTrace, cfg.nodeId];

  // ② 目标就是本单元 → 签收并投递给本服目标用户的真实 RelayDO + 密文收件箱
  if (targetNode === cfg.nodeId) {
    st.stats.delivered++;
    const hops = Math.max(0, nextPath.length - 1);
    const receivedAt = Date.now();
    const summary = {
      msgId,
      originNode,
      fromCode,
      fromNick,
      targetNode,
      targetCode,
      hops,
      path: nextPath,
      ciphertextPreview: String(ciphertext).slice(0, 32),
      ciphertextBytes: String(ciphertext).length,
      receivedAt
    };
    st.inbox.push(summary);
    if (st.inbox.length > MAX_INBOX) st.inbox.shift();

    let relayDelivered = false;
    if (targetCode) {
      const userEnvelope = {
        msgId,
        originNode,
        fromCode,
        fromNick,
        fromFp,
        targetNode,
        targetCode,
        hops,
        path: nextPath,
        ciphertext,
        iv,
        receivedAt
      };
      const list = st.userInbox.get(String(targetCode)) || [];
      list.push(userEnvelope);
      if (list.length > 200) list.shift();
      st.userInbox.set(String(targetCode), list);

      // 同时尝试实时投递到该用户所在分片的真实 RelayDO（若在线则 WS 即时推达）
      if (env.RELAY) {
        const shardName = routingInstanceFor(String(targetCode));
        if (shardName) {
          try {
            const relay = env.RELAY.get(env.RELAY.idFromName(shardName));
            const rRes = await relay.fetch(new Request('https://internal/relay/send', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                to: String(targetCode),
                from: `${fromCode || fromFp || 'remote'}@${originNode}`,
                data: { t: 'fed-cipher', msgId, originNode, fromCode, fromNick, fromFp, hops, path: nextPath, ciphertext, iv }
              })
            }));
            const rData = await rRes.json().catch(() => null);
            relayDelivered = !!(rData && rData.delivered);
          } catch { /* 离线或不在线时由 userInbox 承接 */ }
        }
      }
    }

    return {
      status: 200,
      body: { ok: true, action: 'delivered', nodeId: cfg.nodeId, msgId, hops, path: nextPath, relayDelivered }
    };
  }

  // ③ TTL 耗尽 → 丢弃
  if (ttl <= 0) {
    st.stats.droppedTtl++;
    return { status: 200, body: { ok: true, action: 'dropped', reason: 'ttl-expired', nodeId: cfg.nodeId, msgId } };
  }

  // ④ 查本地距离矢量路由表：优先走最小开销 nextHop，失败时才退化到其他直连邻居
  recomputeRoutes(st, cfg.nodeId);
  const enabledPeers = [...st.peers.values()].filter(p => p.enabled && p.peerId !== fromPeer && !nextPath.includes(p.peerId));
  const route = st.routes.get(targetNode);
  const candidates = [];
  if (route) {
    const preferred = enabledPeers.find(p => p.peerId === route.nextHop);
    if (preferred) candidates.push(preferred);
  }
  for (const p of enabledPeers) {
    if (!candidates.includes(p)) candidates.push(p);
  }

  if (!candidates.length) {
    st.stats.droppedUnreachable++;
    return { status: 502, body: { ok: false, action: 'dropped', reason: 'no-available-neighbor', nodeId: cfg.nodeId, msgId } };
  }

  const payload = JSON.stringify({
    msgId,
    originNode,
    fromCode,
    fromNick,
    fromFp,
    targetNode,
    targetCode,
    ttl: ttl - 1,
    prevHop: cfg.nodeId,
    path: nextPath,
    ciphertext,
    iv
  });

  const fedToken = federationToken(env);
  for (const peer of candidates) {
    try {
      peer.tx++;
      st.stats.forwarded++;
      const headers = { 'content-type': 'application/json', 'x-peer-from': cfg.nodeId };
      if (fedToken) headers['x-federation-token'] = fedToken;
      const resp = await fetchWithTimeout(`${peer.endpoint}/federation/forward`, {
        method: 'POST',
        headers,
        body: payload
      }, 5000);
      const data = await resp.json().catch(() => null);
      if (resp.ok && data && data.action === 'delivered') {
        return {
          status: 200,
          body: {
            ok: true,
            action: 'delivered',
            via: peer.peerId,
            plannedNextHop: route ? route.nextHop : null,
            plannedHops: route ? route.hops : null,
            nodeId: cfg.nodeId,
            msgId,
            hops: data.hops,
            path: data.path
          }
        };
      }
    } catch {
      peer.errors++;
    }
  }

  st.stats.droppedUnreachable++;
  return { status: 502, body: { ok: false, action: 'dropped', reason: 'unreachable-via-neighbors', nodeId: cfg.nodeId, msgId } };
}

export async function handleFederation(request, env, { requireExternalAdmin, requireSessionAuth } = {}) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/federation/, '') || '/';
  const cfg = parseNodeConfig(env);
  const st = await loadState(env, cfg);

  // GET /federation/routes — 查本单元的距离矢量路由表（可达性、下一跳、跳数开销）
  if (sub === '/routes' && request.method === 'GET') {
    const denied = requireExternalAdmin ? requireExternalAdmin(request, env) : null;
    if (denied) return denied;
    recomputeRoutes(st, cfg.nodeId);
    const target = String(url.searchParams.get('target') || '').trim();
    const list = [...st.routes.values()].sort((a, b) => a.hops - b.hops || a.targetNode.localeCompare(b.targetNode));
    if (target) {
      if (target === cfg.nodeId) {
        return json({ ok: true, nodeId: cfg.nodeId, targetNode: target, reachable: true, hops: 0, cost: 0, nextHop: 'self' });
      }
      const hit = st.routes.get(target);
      return json({
        ok: true,
        nodeId: cfg.nodeId,
        targetNode: target,
        reachable: !!hit,
        hops: hit ? hit.hops : null,
        cost: hit ? hit.cost : null,
        nextHop: hit ? hit.nextHop : null
      });
    }
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      unitType: cfg.unitType,
      reachableCount: list.length,
      routes: list
    });
  }

  // POST /federation/gossip — 接收直连邻居宣告的距离矢量并更新本地路由表（必须校验节点间令牌）
  if (sub === '/gossip' && request.method === 'POST') {
    const peerDenied = requireFederationPeerAuth(request, env);
    if (peerDenied) return peerDenied;
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const fromPeer = String(request.headers.get('x-peer-from') || (body && body.fromPeer) || '').trim();
    const peer = st.peers.get(fromPeer);
    if (!peer || !peer.enabled) {
      return json({ ok: false, error: 'gossip accepted only from enabled direct neighbor' }, 403);
    }
    const vector = Array.isArray(body && body.vector) ? body.vector : [];
    const vecMap = new Map();
    for (const item of vector) {
      const t = String(item && item.targetNode || '').trim();
      const h = Number(item && item.hops);
      if (t && t !== cfg.nodeId && Number.isInteger(h) && h >= 0 && h < MAX_HOPS) {
        vecMap.set(t, h);
      }
    }
    st.peerVectors.set(fromPeer, vecMap);
    st.stats.gossipRx++;
    recomputeRoutes(st, cfg.nodeId);
    await saveState(env, st);
    return json({ ok: true, nodeId: cfg.nodeId, reachableCount: st.routes.size });
  }

  // POST /federation/sync-routes — 主动向所有直连邻居广播本单元的距离矢量
  if (sub === '/sync-routes' && request.method === 'POST') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    const { sent, results } = await broadcastGossip(st, env, cfg.nodeId);
    await saveState(env, st);
    return json({ ok: true, nodeId: cfg.nodeId, notifiedPeers: sent, reachableCount: st.routes.size, results });
  }

  // GET /federation/peers — 只读本单元的直连邻居与本地转发计数
  if (sub === '/peers' && request.method === 'GET') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    recomputeRoutes(st, cfg.nodeId);
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      unitType: cfg.unitType,
      peers: [...st.peers.values()],
      reachableCount: st.routes.size,
      stats: { ...st.stats },
      inboxCount: st.inbox.length
    });
  }

  // POST /federation/peers — 增删/启停与本单元直连的邻居交接关系（自动重算本地路由表）
  if (sub === '/peers' && request.method === 'POST') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const action = String(body && body.action || 'upsert').trim();
    const peerId = String(body && body.peerId || '').trim();
    if (!peerId || peerId === cfg.nodeId) return json({ ok: false, error: 'valid peerId required' }, 400);

    if (action === 'remove') {
      const existed = st.peers.delete(peerId);
      st.peerVectors.delete(peerId);
      if (st.removedSeedPeers) st.removedSeedPeers.add(peerId);
      recomputeRoutes(st, cfg.nodeId);
      await saveState(env, st);
      return json({ ok: true, action: 'remove', peerId, existed, reachableCount: st.routes.size });
    }
    if (action === 'toggle') {
      const existing = st.peers.get(peerId);
      if (!existing) return json({ ok: false, error: 'unknown peerId' }, 404);
      existing.enabled = typeof body.enabled === 'boolean' ? body.enabled : !existing.enabled;
      if (!existing.enabled) st.peerVectors.delete(peerId);
      recomputeRoutes(st, cfg.nodeId);
      await saveState(env, st);
      return json({ ok: true, action: 'toggle', peer: existing, reachableCount: st.routes.size });
    }
    const endpoint = String(body && body.endpoint || '').trim().replace(/\/+$/, '');
    if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
      return json({ ok: false, error: 'valid http(s) endpoint required' }, 400);
    }
    const prev = st.peers.get(peerId);
    const record = prev ? {
      ...prev,
      endpoint,
      label: String(body.label || prev.label || peerId),
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled
    } : {
      peerId,
      endpoint,
      label: String(body.label || peerId),
      enabled: body.enabled !== false,
      tx: 0,
      rx: 0,
      errors: 0,
      addedAt: Date.now()
    };
    st.peers.set(peerId, record);
    if (st.removedSeedPeers) st.removedSeedPeers.delete(peerId);
    recomputeRoutes(st, cfg.nodeId);
    await saveState(env, st);
    return json({ ok: true, action: 'upsert', peer: record, reachableCount: st.routes.size });
  }

  // GET /federation/inbox — 管理面查看签收摘要（仅元数据，无明文）
  if (sub === '/inbox' && request.method === 'GET') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    return json({ ok: true, nodeId: cfg.nodeId, items: st.inbox.slice().reverse() });
  }

  // POST /federation/send — 用户视角跨服发送端到端加密消息（强制 Session 鉴权防伪造发送方）
  if (sub === '/send' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    if (requireSessionAuth) {
      const auth = await requireSessionAuth(request, env, {
        expectCode: body && body.fromCode ? String(body.fromCode) : null,
        expectSender: body && body.fromFp ? String(body.fromFp) : null
      });
      if (auth.error) return auth.error;
    }
    const targetNode = String(body && body.targetNode || '').trim();
    const targetCode = String(body && body.targetCode || '').trim();
    const ciphertext = String(body && body.ciphertext || '');
    if (!targetNode || !targetCode || !ciphertext) {
      return json({ ok: false, error: 'targetNode, targetCode and ciphertext required' }, 400);
    }
    const blTarget = await isTargetBlacklisted(env, { nodeId: targetNode });
    if (blTarget) {
      return json({ ok: false, error: 'target server expelled: 30-day high-risk blacklist', blacklist: blTarget }, 403);
    }
    recomputeRoutes(st, cfg.nodeId);
    if (targetNode !== cfg.nodeId && !st.routes.has(targetNode)) {
      return json({ ok: false, error: 'target server unreachable from this node', nodeId: cfg.nodeId, targetNode }, 404);
    }
    const msgId = String(body.msgId || ('u-' + Math.random().toString(36).slice(2, 10)));
    const result = await forwardEnvelope(st, env, cfg, {
      msgId,
      originNode: cfg.nodeId,
      fromCode: body.fromCode ? String(body.fromCode) : null,
      fromNick: body.fromNick ? String(body.fromNick) : null,
      fromFp: body.fromFp ? String(body.fromFp) : null,
      targetNode,
      targetCode,
      ttl: Number.isInteger(Number(body.ttl)) ? Number(body.ttl) : DEFAULT_TTL,
      path: [],
      ciphertext,
      iv: body.iv || null
    }, '');
    await saveState(env, st);
    return json(result.body, result.status);
  }

  // GET /federation/user-inbox?code=<routeId> — 本服用户拉取收到的跨服端到端密文信封（强制归属鉴权）
  if (sub === '/user-inbox' && request.method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim();
    if (!code) return json({ ok: false, error: 'code required' }, 400);
    if (requireSessionAuth) {
      const auth = await requireSessionAuth(request, env, { expectCode: code });
      if (auth.error) return auth.error;
    }
    const drain = url.searchParams.get('drain') === '1';
    const items = st.userInbox.get(code) || [];
    if (drain && items.length) {
      st.userInbox.set(code, []);
      await saveState(env, st);
    }
    return json({ ok: true, nodeId: cfg.nodeId, code, items });
  }

  // POST /federation/forward — 节点间多跳转发入口（必须校验节点间令牌）
  if (sub === '/forward' && request.method === 'POST') {
    const peerDenied = requireFederationPeerAuth(request, env);
    if (peerDenied) return peerDenied;
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const msgId = String(body && body.msgId || '').trim();
    const targetNode = String(body && body.targetNode || '').trim();
    const ciphertext = String(body && body.ciphertext || '');
    if (!msgId || !targetNode || !ciphertext) {
      return json({ ok: false, error: 'msgId, targetNode and ciphertext required' }, 400);
    }
    const fromPeer = String(request.headers.get('x-peer-from') || body.prevHop || '').trim();
    const blFwd = await isTargetBlacklisted(env, { nodeId: fromPeer }) || await isTargetBlacklisted(env, { nodeId: targetNode });
    if (blFwd) {
      return json({ ok: false, error: 'node expelled: 30-day high-risk blacklist', blacklist: blFwd }, 403);
    }
    const result = await forwardEnvelope(st, env, cfg, {
      msgId,
      originNode: String(body.originNode || cfg.nodeId).trim(),
      fromCode: body.fromCode || null,
      fromNick: body.fromNick || null,
      fromFp: body.fromFp || null,
      targetNode,
      targetCode: body.targetCode || null,
      ttl: Number.isInteger(Number(body.ttl)) ? Number(body.ttl) : DEFAULT_TTL,
      path: Array.isArray(body.path) ? body.path.map(String) : [],
      ciphertext,
      iv: body.iv || null
    }, fromPeer);
    await saveState(env, st);
    return json(result.body, result.status);
  }

  return json({ ok: false, error: 'unknown federation endpoint', sub }, 404);
}

export async function listFederationPeers(env, cfg) {
  const st = await loadState(env, cfg || parseNodeConfig(env));
  return [...st.peers.values()];
}

export async function upsertFederationPeer(env, cfg, { peerId, endpoint, label = '', enabled = true } = {}) {
  const nodeCfg = cfg || parseNodeConfig(env);
  const cleanId = String(peerId || '').trim();
  const normEp = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!cleanId || cleanId === nodeCfg.nodeId || !normEp || !/^https?:\/\//i.test(normEp)) return null;
  const st = await loadState(env, nodeCfg);
  const prev = st.peers.get(cleanId);
  const rec = prev ? {
    ...prev,
    endpoint: normEp,
    label: String(label || prev.label || cleanId),
    enabled: typeof enabled === 'boolean' ? enabled : prev.enabled
  } : {
    peerId: cleanId,
    endpoint: normEp,
    label: String(label || cleanId),
    enabled: enabled !== false,
    tx: 0,
    rx: 0,
    errors: 0,
    addedAt: Date.now()
  };
  st.peers.set(cleanId, rec);
  if (st.removedSeedPeers) st.removedSeedPeers.delete(cleanId);
  recomputeRoutes(st, nodeCfg.nodeId);
  await saveState(env, st);
  return rec;
}

export async function expelFederationPeer(env, cfg, targetNodeId, endpoint = '') {
  const nodeCfg = cfg || parseNodeConfig(env);
  const st = await loadState(env, nodeCfg);
  const cleanId = String(targetNodeId || '').trim();
  const normEp = String(endpoint || '').trim().replace(/\/+$/, '');
  let expelled = false;
  if (cleanId && st.peers.has(cleanId)) {
    st.peers.delete(cleanId);
    st.peerVectors.delete(cleanId);
    if (st.removedSeedPeers) st.removedSeedPeers.add(cleanId);
    expelled = true;
  }
  if (normEp) {
    for (const [pid, peer] of [...st.peers.entries()]) {
      if (peer && String(peer.endpoint || '').replace(/\/+$/, '') === normEp) {
        st.peers.delete(pid);
        st.peerVectors.delete(pid);
        if (st.removedSeedPeers) st.removedSeedPeers.add(pid);
        expelled = true;
      }
    }
  }
  if (cleanId) {
    for (const vec of st.peerVectors.values()) {
      if (vec && typeof vec.delete === 'function') vec.delete(cleanId);
    }
  }
  recomputeRoutes(st, nodeCfg.nodeId);
  await saveState(env, st);
  return expelled;
}
