// chat for world · 核心内置能力：服务器集群（1v1 友邻互联 + 多上联多核大服 + Valley-Free 无中转铁律 + 距离矢量路由表 + 跨服密文转发）
//
// 严格遵循架构边界：
// - 本模块仅服务于「服务器集群」（多个独立服务器 / 多核大服经由 Center 边界出口互联），绝不运行于多核内部子核（CFW_ROLE=worker）；
// - 友邻（peer）与多上联大服（upstream）仅存在于本模块；0 活跃友邻时保持静默孤岛模式（island，0 外发 gossip、0 开销）；
// - 没有全网拓扑地图，只与直连邻居交换「可达目标 + 跳数开销」，按 BGP 风格优先级选路并保留多上联备份下一跳；
// - 【Valley-Free 无中转铁律（控制面 + 数据面双重防线）】：
//   1. 控制面：绝不把从上联大服 A 学到的路由再宣告给上联大服 B；
//   2. 数据面：从任一上联大服收到的跨服转发包，绝不允许再转给另一上联大服（403 valley-free-no-transit）；
// - 跨服消息全程保持端到端密文（E2E ciphertext），沿途节点与目标服绝不解密。
import { parseNodeConfig, isSystemModEnabled } from './modules.js';
import { routingInstanceFor } from './shard.js';
import { isTargetBlacklisted } from './trust-wall.js';

const MAX_SEEN_IDS = 1000;
const MAX_INBOX = 100;
const MAX_HOPS = 8;
const DEFAULT_TTL = 6;
// 跨服用户收件箱有界化：信封 14 天未拉取即过期；全局所有收件人合计最多 20000 条，超出按最旧淘汰。
const USER_INBOX_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_USER_INBOX_TOTAL_ITEMS = 20000;

const unitStates = new WeakMap();

function randomHex(byteLen = 4) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return [...buf].map(b => b.toString(16).padStart(2, '0')).join('');
}

function normalizePeerRole(raw) {
  return String(raw || '').trim().toLowerCase() === 'upstream' ? 'upstream' : 'peer';
}

function normalizeHandshakeState(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return ['manual', 'pending', 'mutual'].includes(s) ? s : 'manual';
}

function computeClusterMode(st, modEnabled = true) {
  if (!modEnabled) return 'disabled';
  const enabledPeers = [...st.peers.values()].filter(p => p && p.enabled);
  if (enabledPeers.length === 0) return 'island';
  const upstreamCount = enabledPeers.filter(p => normalizePeerRole(p.role) === 'upstream').length;
  if (upstreamCount >= 2) return 'multi-upstream';
  if (upstreamCount === 1) return 'upstream-attached';
  return 'peer-mesh';
}

function serverClusterModDisabledResponse() {
  return json({
    ok: false,
    error: 'server-cluster-mod-disabled',
    snapshotPreserved: true
  }, 503);
}

function emptyState() {
  return {
    peers: new Map(),       // peerId -> { peerId, endpoint, label, role, handshakeState, enabled, tx, rx, errors, addedAt }
    peerVectors: new Map(), // peerId -> Map<targetNode, { hops, originRole }>（仅保存直连邻居宣告的距离矢量）
    routes: new Map(),      // targetNode -> { targetNode, nextHop, hops, cost, direct, learnedFromRole, viaUpstream, backupNextHops, updatedAt }
    seen: new Map(),        // msgId -> ts (防环去重)
    inbox: [],              // 管理面只读摘要（仅元数据与密文长度/前缀）
    userInbox: new Map(),   // targetCode -> Array<opaque E2E envelope>（供本服用户拉取跨服密文）
    removedSeedPeers: new Set(),
    stats: { received: 0, forwarded: 0, delivered: 0, droppedLoop: 0, droppedTtl: 0, droppedUnreachable: 0, droppedValleyFree: 0, gossipRx: 0, gossipTx: 0 }
  };
}

function inboxItemTs(item) {
  return Number((item && (item.receivedAt || item.ts)) || 0);
}

/**
 * 清理过期（14 天）的跨服用户信封；无时间戳的历史数据不擅自丢弃。
 * 导出供测试与运维脚本复用（有界化逻辑只允许这一份实现）。
 */
export function pruneFederationUserInbox(st, now = Date.now()) {
  if (!st || !st.userInbox) return 0;
  let removed = 0;
  for (const [code, list] of [...st.userInbox.entries()]) {
    if (!Array.isArray(list) || !list.length) {
      st.userInbox.delete(code);
      continue;
    }
    const kept = list.filter(item => {
      const ts = inboxItemTs(item);
      return ts <= 0 || now - ts < USER_INBOX_TTL_MS;
    });
    removed += list.length - kept.length;
    if (kept.length) st.userInbox.set(code, kept);
    else st.userInbox.delete(code);
  }
  return removed;
}

/**
 * 全局总条数上限：按 (receivedAt/ts) 全局淘汰最旧项，防 fed:state 无界增长。
 */
export function enforceFederationUserInboxCap(st, maxItems = MAX_USER_INBOX_TOTAL_ITEMS) {
  if (!st || !st.userInbox) return 0;
  let total = 0;
  for (const list of st.userInbox.values()) total += Array.isArray(list) ? list.length : 0;
  if (total <= maxItems) return 0;
  const all = [];
  for (const [code, list] of st.userInbox.entries()) {
    if (!Array.isArray(list)) continue;
    for (const item of list) all.push({ code, ts: inboxItemTs(item) });
  }
  all.sort((a, b) => a.ts - b.ts);
  let excess = total - maxItems;
  const dropCount = new Map();
  for (const entry of all) {
    if (excess <= 0) break;
    dropCount.set(entry.code, (dropCount.get(entry.code) || 0) + 1);
    excess--;
  }
  let removed = 0;
  for (const [code, n] of dropCount) {
    const list = st.userInbox.get(code) || [];
    const next = list.slice(n);
    removed += list.length - next.length;
    if (next.length) st.userInbox.set(code, next);
    else st.userInbox.delete(code);
  }
  return removed;
}

function applySeedPeers(st, env, myNodeId) {
  const raw = String((env && env.CFW_PEERS) || '').trim();
  if (!raw) return false;
  let changed = false;
  for (const item of raw.split(',')) {
    const idx = item.indexOf('=');
    if (idx <= 0) continue;
    const peerId = item.slice(0, idx).trim();
    let rawEndpoint = item.slice(idx + 1).trim();
    let role = 'peer';
    const hashIdx = rawEndpoint.indexOf('#');
    if (hashIdx >= 0) {
      const tag = rawEndpoint.slice(hashIdx + 1).trim().toLowerCase();
      if (tag === 'upstream' || tag === 'peer') {
        role = tag;
        rawEndpoint = rawEndpoint.slice(0, hashIdx).trim();
      }
    }
    const endpoint = rawEndpoint.replace(/\/+$/, '');
    if (!peerId || peerId === myNodeId || !endpoint || !/^https?:\/\//i.test(endpoint)) continue;
    if (st.removedSeedPeers && st.removedSeedPeers.has(peerId)) continue;
    if (!st.peers.has(peerId)) {
      st.peers.set(peerId, {
        peerId,
        endpoint,
        label: peerId,
        role,
        handshakeState: 'manual',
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
      if (p && p.peerId && p.endpoint) {
        st.peers.set(String(p.peerId), {
          ...p,
          peerId: String(p.peerId),
          role: normalizePeerRole(p.role),
          handshakeState: normalizeHandshakeState(p.handshakeState)
        });
      }
    }
  }
  if (raw.peerVectors && typeof raw.peerVectors === 'object') {
    for (const [k, entries] of Object.entries(raw.peerVectors)) {
      if (Array.isArray(entries)) {
        const peer = st.peers.get(String(k));
        const fallbackRole = peer ? normalizePeerRole(peer.role) : 'peer';
        const vecMap = new Map();
        for (const pair of entries) {
          if (!Array.isArray(pair) || pair.length < 2) continue;
          const target = String(pair[0] || '');
          const val = pair[1];
          if (!target) continue;
          if (val && typeof val === 'object') {
            const hops = Number(val.hops);
            if (Number.isInteger(hops) && hops >= 0) {
              vecMap.set(target, { hops, originRole: normalizePeerRole(val.originRole || fallbackRole) });
            }
          } else {
            const hops = Number(val);
            if (Number.isInteger(hops) && hops >= 0) {
              vecMap.set(target, { hops, originRole: fallbackRole });
            }
          }
        }
        st.peerVectors.set(String(k), vecMap);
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
  // 载入时也做一次有界化：历史 state 里的过期/超限信封不得原样复活。
  pruneFederationUserInbox(st);
  enforceFederationUserInboxCap(st);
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

function routePreference(c) {
  if (c.direct && c.learnedFromRole === 'peer') return 0;
  if (c.direct && c.learnedFromRole === 'upstream') return 1;
  if (!c.direct && c.learnedFromRole === 'peer') return 2;
  return 3;
}

function compareRouteCandidates(a, b) {
  const pa = routePreference(a);
  const pb = routePreference(b);
  if (pa !== pb) return pa - pb;
  if (a.hops !== b.hops) return a.hops - b.hops;
  return a.nextHop.localeCompare(b.nextHop);
}

function recomputeRoutes(st, myNodeId) {
  const next = new Map();
  const now = Date.now();
  // targetNode -> Map<nextHop, candidate>
  const candidatesByTarget = new Map();
  const addCandidate = (cand) => {
    if (!cand.targetNode || cand.targetNode === myNodeId) return;
    let byHop = candidatesByTarget.get(cand.targetNode);
    if (!byHop) {
      byHop = new Map();
      candidatesByTarget.set(cand.targetNode, byHop);
    }
    const prev = byHop.get(cand.nextHop);
    if (!prev || compareRouteCandidates(cand, prev) < 0) {
      byHop.set(cand.nextHop, cand);
    }
  };

  // 1) 所有已启用的直连邻居默认 1 跳可达
  for (const peer of st.peers.values()) {
    if (!peer || !peer.enabled) continue;
    const role = normalizePeerRole(peer.role);
    addCandidate({
      targetNode: peer.peerId,
      nextHop: peer.peerId,
      hops: 1,
      direct: true,
      learnedFromRole: role
    });
  }

  // 2) 合并直连邻居宣告的距离矢量（BGP 风格优先级 + 多上联备份下一跳）
  for (const [peerId, vec] of st.peerVectors.entries()) {
    const peer = st.peers.get(peerId);
    if (!peer || !peer.enabled) continue;
    const learnedFromRole = normalizePeerRole(peer.role);
    for (const [targetNode, entry] of vec.entries()) {
      if (!targetNode || targetNode === myNodeId) continue;
      const rawHops = (entry && typeof entry === 'object') ? Number(entry.hops) : Number(entry);
      const candidateHops = rawHops + 1;
      if (!Number.isInteger(candidateHops) || candidateHops < 1 || candidateHops > MAX_HOPS) continue;
      addCandidate({
        targetNode,
        nextHop: peerId,
        hops: candidateHops,
        direct: targetNode === peerId && candidateHops === 1,
        learnedFromRole
      });
    }
  }

  // 3) 按确定性偏好排序，生成主选路与多上联备份 nextHops
  for (const [targetNode, byHop] of candidatesByTarget.entries()) {
    const sorted = [...byHop.values()].sort(compareRouteCandidates);
    if (!sorted.length) continue;
    const best = sorted[0];
    const backupNextHops = sorted.slice(1).map(c => c.nextHop);
    next.set(targetNode, {
      targetNode,
      nextHop: best.nextHop,
      hops: best.hops,
      cost: best.hops,
      direct: best.direct,
      learnedFromRole: best.learnedFromRole,
      viaUpstream: best.learnedFromRole === 'upstream',
      backupNextHops,
      updatedAt: now
    });
  }
  st.routes = next;
  return next;
}

/**
 * Valley-Free 控制面宣告过滤器（Split Horizon + 绝不把上联大服 A 的路由转告给上联大服 B）。
 */
function buildVectorForPeer(st, peer, myNodeId) {
  const targetRole = normalizePeerRole(peer && peer.role);
  const vector = [{ targetNode: myNodeId, hops: 0 }];
  for (const r of st.routes.values()) {
    if (r.nextHop === peer.peerId || r.hops >= MAX_HOPS) continue;
    if (targetRole === 'upstream' && r.learnedFromRole === 'upstream') continue;
    vector.push({ targetNode: r.targetNode, hops: r.hops });
  }
  return vector;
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
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-peer-from,x-federation-token'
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
    // 水平分割（Split Horizon）+ Valley-Free 无中转出口铁律
    const vector = buildVectorForPeer(st, peer, myNodeId);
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
      // 有界化：14 天 TTL 清理 + 全局总条数上限，避免离线信封永久堆积撑爆 fed:state
      pruneFederationUserInbox(st, receivedAt);
      enforceFederationUserInboxCap(st);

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

  // ④ 查本地距离矢量路由表 + Valley-Free 数据面无中转过滤（上联 A 的入向流量绝不可转给上联 B！）
  recomputeRoutes(st, cfg.nodeId);
  const incomingPeer = fromPeer ? (st.peers.get(fromPeer) || null) : null;
  const incomingIsUpstream = !!(incomingPeer && normalizePeerRole(incomingPeer.role) === 'upstream');
  const enabledPeers = [...st.peers.values()].filter(p => p.enabled && p.peerId !== fromPeer && !nextPath.includes(p.peerId));
  const route = st.routes.get(targetNode);
  const ordered = [];
  const pushPeerById = id => {
    const p = enabledPeers.find(x => x.peerId === id);
    if (p && !ordered.includes(p)) ordered.push(p);
  };
  if (route) {
    pushPeerById(route.nextHop);
    if (Array.isArray(route.backupNextHops)) {
      for (const backupId of route.backupNextHops) pushPeerById(backupId);
    }
  }
  for (const p of enabledPeers) {
    if (!ordered.includes(p)) ordered.push(p);
  }

  let candidates = ordered;
  let filteredByValleyFree = 0;
  if (incomingIsUpstream) {
    candidates = ordered.filter(p => {
      if (normalizePeerRole(p.role) === 'upstream') {
        filteredByValleyFree++;
        return false;
      }
      return true;
    });
    // 若已知目标路由仅能经由其他上联大服到达，禁止借无关 1v1 友邻盲目泛洪绕过 Valley-Free
    if (route && route.viaUpstream && filteredByValleyFree > 0) {
      const plannedSet = new Set([route.nextHop, ...(Array.isArray(route.backupNextHops) ? route.backupNextHops : [])]);
      const hasPlannedNonUpstream = candidates.some(p => plannedSet.has(p.peerId));
      if (!hasPlannedNonUpstream) {
        candidates = [];
      }
    }
  }

  if (!candidates.length) {
    if (incomingIsUpstream && filteredByValleyFree > 0) {
      st.stats.droppedValleyFree = (st.stats.droppedValleyFree || 0) + 1;
      return {
        status: 403,
        body: {
          ok: false,
          action: 'dropped',
          reason: 'valley-free-no-transit',
          nodeId: cfg.nodeId,
          msgId
        }
      };
    }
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
  // 强校验依赖：漏传 requireSessionAuth 绝不能静默降级为匿名（/send、/user-inbox 都靠它做归属鉴权）。
  if (typeof requireSessionAuth !== 'function') {
    return json({ ok: false, error: 'federation session auth dependency is not configured' }, 500);
  }
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/federation/, '') || '/';
  const cfg = parseNodeConfig(env);
  const st = await loadState(env, cfg);

  // GET /federation/routes — 查本单元的距离矢量路由表（可达性、下一跳、跳数开销；软停用期间仍可读）
  if (sub === '/routes' && request.method === 'GET') {
    const denied = requireExternalAdmin ? requireExternalAdmin(request, env) : null;
    if (denied) return denied;
    const modEnabled = await isSystemModEnabled(env, 'server-cluster');
    const clusterMode = computeClusterMode(st, modEnabled);
    recomputeRoutes(st, cfg.nodeId);
    const target = String(url.searchParams.get('target') || '').trim();
    const list = [...st.routes.values()].sort((a, b) => a.hops - b.hops || a.targetNode.localeCompare(b.targetNode));
    if (target) {
      if (target === cfg.nodeId) {
        return json({
          ok: true,
          nodeId: cfg.nodeId,
          targetNode: target,
          reachable: true,
          hops: 0,
          cost: 0,
          nextHop: 'self',
          modEnabled,
          clusterMode,
          valleyFreeProtected: true
        });
      }
      const hit = st.routes.get(target);
      return json({
        ok: true,
        nodeId: cfg.nodeId,
        targetNode: target,
        reachable: !!hit,
        hops: hit ? hit.hops : null,
        cost: hit ? hit.cost : null,
        nextHop: hit ? hit.nextHop : null,
        viaUpstream: hit ? !!hit.viaUpstream : false,
        backupNextHops: hit ? (hit.backupNextHops || []) : [],
        modEnabled,
        clusterMode,
        valleyFreeProtected: true
      });
    }
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      unitType: cfg.unitType,
      modEnabled,
      clusterMode,
      valleyFreeProtected: true,
      reachableCount: list.length,
      routes: list
    });
  }

  // POST /federation/gossip — 接收直连邻居宣告的距离矢量并更新本地路由表（必须校验节点间令牌）
  if (sub === '/gossip' && request.method === 'POST') {
    const peerDenied = requireFederationPeerAuth(request, env);
    if (peerDenied) return peerDenied;
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
    }
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const fromPeer = String(request.headers.get('x-peer-from') || (body && body.fromPeer) || '').trim();
    const peer = st.peers.get(fromPeer);
    if (!peer || !peer.enabled) {
      return json({ ok: false, error: 'gossip accepted only from enabled direct neighbor' }, 403);
    }
    const originRole = normalizePeerRole(peer.role);
    const vector = Array.isArray(body && body.vector) ? body.vector : [];
    const vecMap = new Map();
    for (const item of vector) {
      const t = String(item && item.targetNode || '').trim();
      const h = Number(item && item.hops);
      if (t && t !== cfg.nodeId && Number.isInteger(h) && h >= 0 && h < MAX_HOPS) {
        vecMap.set(t, { hops: h, originRole });
      }
    }
    st.peerVectors.set(fromPeer, vecMap);
    st.stats.gossipRx++;
    recomputeRoutes(st, cfg.nodeId);
    await saveState(env, st);
    return json({ ok: true, nodeId: cfg.nodeId, reachableCount: st.routes.size });
  }

  // POST /federation/sync-routes — 主动向所有直连邻居广播本单元的距离矢量（遵循 Split Horizon + Valley-Free）
  if (sub === '/sync-routes' && request.method === 'POST') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
    }
    const { sent, results } = await broadcastGossip(st, env, cfg.nodeId);
    await saveState(env, st);
    return json({ ok: true, nodeId: cfg.nodeId, notifiedPeers: sent, reachableCount: st.routes.size, results });
  }

  // GET /federation/peers — 只读本单元的直连友邻/上联大服与本地转发计数（软停用期间仍可读）
  if (sub === '/peers' && request.method === 'GET') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    const modEnabled = await isSystemModEnabled(env, 'server-cluster');
    const clusterMode = computeClusterMode(st, modEnabled);
    recomputeRoutes(st, cfg.nodeId);
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      unitType: cfg.unitType,
      modEnabled,
      clusterMode,
      valleyFreeProtected: true,
      peers: [...st.peers.values()],
      reachableCount: st.routes.size,
      stats: { ...st.stats },
      inboxCount: st.inbox.length
    });
  }

  // POST /federation/peers — 增删/启停与本单元直连的友邻或上联大服关系（自动重算本地路由表）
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
    const role = body.role !== undefined ? normalizePeerRole(body.role) : (prev ? normalizePeerRole(prev.role) : 'peer');
    const handshakeState = body.handshakeState !== undefined
      ? normalizeHandshakeState(body.handshakeState)
      : (prev ? normalizeHandshakeState(prev.handshakeState) : 'manual');
    const record = prev ? {
      ...prev,
      endpoint,
      label: String(body.label || prev.label || peerId),
      role,
      handshakeState,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : prev.enabled
    } : {
      peerId,
      endpoint,
      label: String(body.label || peerId),
      role,
      handshakeState,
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

  // POST /federation/handshake/request — 发起 1v1 双向友邻/上联大服握手
  if (sub === '/handshake/request' && request.method === 'POST') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
    }
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const peerId = String(body && body.peerId || '').trim();
    const endpoint = String(body && body.endpoint || '').trim().replace(/\/+$/, '');
    const role = normalizePeerRole(body && body.role);
    const label = String(body && body.label || peerId).trim() || peerId;
    if (!peerId || peerId === cfg.nodeId) return json({ ok: false, error: 'valid peerId required' }, 400);
    if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
      return json({ ok: false, error: 'valid http(s) endpoint required' }, 400);
    }
    const blTarget = await isTargetBlacklisted(env, { nodeId: peerId, endpoint });
    if (blTarget) {
      return json({ ok: false, error: 'target server expelled: 30-day high-risk blacklist', blacklist: blTarget }, 403);
    }
    const fromEndpoint = String(
      (body && body.myEndpoint) || (env && env.CFW_PUBLIC_URL) || url.origin
    ).trim().replace(/\/+$/, '');
    const nonce = randomHex(8);
    const fedToken = federationToken(env);
    const headers = { 'content-type': 'application/json', 'x-peer-from': cfg.nodeId };
    if (fedToken) headers['x-federation-token'] = fedToken;
    try {
      const resp = await fetchWithTimeout(`${endpoint}/federation/handshake/incoming`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fromNodeId: cfg.nodeId,
          fromEndpoint,
          role,
          label: cfg.nodeId,
          nonce
        })
      }, 5000);
      const data = await resp.json().catch(() => null);
      if (resp.status === 200 && data && data.ok === true && data.accepted === true) {
        const prev = st.peers.get(peerId);
        const record = prev ? {
          ...prev,
          endpoint,
          label,
          role,
          handshakeState: 'mutual',
          enabled: true
        } : {
          peerId,
          endpoint,
          label,
          role,
          handshakeState: 'mutual',
          enabled: true,
          tx: 0,
          rx: 0,
          errors: 0,
          addedAt: Date.now()
        };
        st.peers.set(peerId, record);
        if (st.removedSeedPeers) st.removedSeedPeers.delete(peerId);
        recomputeRoutes(st, cfg.nodeId);
        await saveState(env, st);
        return json({
          ok: true,
          accepted: true,
          handshakeState: 'mutual',
          peer: record,
          remoteNodeId: data.nodeId || peerId,
          reachableCount: st.routes.size
        }, 200);
      }
      if (resp.status === 202 && data && data.ok === true && data.pending === true) {
        const prev = st.peers.get(peerId);
        const record = prev ? {
          ...prev,
          endpoint,
          label,
          role,
          handshakeState: 'pending',
          enabled: false
        } : {
          peerId,
          endpoint,
          label,
          role,
          handshakeState: 'pending',
          enabled: false,
          tx: 0,
          rx: 0,
          errors: 0,
          addedAt: Date.now()
        };
        st.peers.set(peerId, record);
        if (st.removedSeedPeers) st.removedSeedPeers.delete(peerId);
        recomputeRoutes(st, cfg.nodeId);
        await saveState(env, st);
        return json({
          ok: true,
          accepted: false,
          pending: true,
          handshakeState: 'pending',
          peer: record,
          remoteNodeId: data.nodeId || peerId,
          reachableCount: st.routes.size
        }, 202);
      }
      return json({
        ok: false,
        error: (data && data.error) || `handshake failed (HTTP ${resp.status})`,
        status: resp.status
      }, resp.status >= 400 ? resp.status : 502);
    } catch (err) {
      return json({ ok: false, error: 'handshake request failed', detail: String(err && err.message || err) }, 502);
    }
  }

  // POST /federation/handshake/incoming — 接收对端发起的 1v1 双向握手请求（必须校验节点间令牌）
  if (sub === '/handshake/incoming' && request.method === 'POST') {
    const peerDenied = requireFederationPeerAuth(request, env);
    if (peerDenied) return peerDenied;
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
    }
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const fromNodeId = String((body && body.fromNodeId) || request.headers.get('x-peer-from') || '').trim();
    const fromEndpoint = String(body && body.fromEndpoint || '').trim().replace(/\/+$/, '');
    if (!fromNodeId || fromNodeId === cfg.nodeId || !fromEndpoint || !/^https?:\/\//i.test(fromEndpoint)) {
      return json({ ok: false, error: 'valid fromNodeId and http(s) fromEndpoint required' }, 400);
    }
    const bl = await isTargetBlacklisted(env, { nodeId: fromNodeId, endpoint: fromEndpoint });
    if (bl) {
      return json({ ok: false, error: 'peer expelled: 30-day high-risk blacklist', blacklist: bl }, 403);
    }
    const reciprocalRole = normalizePeerRole(body.reciprocalRole || (body.role === 'upstream' ? 'peer' : 'peer'));
    const label = String(body.label || fromNodeId).trim() || fromNodeId;
    const requireManual = String((env && env.CFW_AUTO_ACCEPT_HANDSHAKE) || '').trim() === '0' || body.requireManualAccept === true;
    const prev = st.peers.get(fromNodeId);
    if (requireManual) {
      const record = prev ? {
        ...prev,
        endpoint: fromEndpoint,
        label,
        role: reciprocalRole,
        handshakeState: 'pending',
        enabled: false
      } : {
        peerId: fromNodeId,
        endpoint: fromEndpoint,
        label,
        role: reciprocalRole,
        handshakeState: 'pending',
        enabled: false,
        tx: 0,
        rx: 0,
        errors: 0,
        addedAt: Date.now()
      };
      st.peers.set(fromNodeId, record);
      if (st.removedSeedPeers) st.removedSeedPeers.delete(fromNodeId);
      recomputeRoutes(st, cfg.nodeId);
      await saveState(env, st);
      return json({
        ok: true,
        accepted: false,
        pending: true,
        nodeId: cfg.nodeId,
        handshakeState: 'pending',
        peer: record
      }, 202);
    }
    const record = prev ? {
      ...prev,
      endpoint: fromEndpoint,
      label,
      role: reciprocalRole,
      handshakeState: 'mutual',
      enabled: true
    } : {
      peerId: fromNodeId,
      endpoint: fromEndpoint,
      label,
      role: reciprocalRole,
      handshakeState: 'mutual',
      enabled: true,
      tx: 0,
      rx: 0,
      errors: 0,
      addedAt: Date.now()
    };
    st.peers.set(fromNodeId, record);
    if (st.removedSeedPeers) st.removedSeedPeers.delete(fromNodeId);
    recomputeRoutes(st, cfg.nodeId);
    await saveState(env, st);
    return json({
      ok: true,
      accepted: true,
      nodeId: cfg.nodeId,
      handshakeState: 'mutual',
      peer: record
    }, 200);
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
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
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
    const msgId = String(body.msgId || ('u-' + randomHex(4)));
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

  // POST /federation/forward — 节点间多跳转发入口（必须校验节点间令牌，内置 Valley-Free 数据面无中转防线）
  if (sub === '/forward' && request.method === 'POST') {
    const peerDenied = requireFederationPeerAuth(request, env);
    if (peerDenied) return peerDenied;
    if (!(await isSystemModEnabled(env, 'server-cluster'))) {
      return serverClusterModDisabledResponse();
    }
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

export async function upsertFederationPeer(env, cfg, { peerId, endpoint, label = '', enabled = true, role, handshakeState } = {}) {
  const nodeCfg = cfg || parseNodeConfig(env);
  const cleanId = String(peerId || '').trim();
  const normEp = String(endpoint || '').trim().replace(/\/+$/, '');
  if (!cleanId || cleanId === nodeCfg.nodeId || !normEp || !/^https?:\/\//i.test(normEp)) return null;
  const st = await loadState(env, nodeCfg);
  const prev = st.peers.get(cleanId);
  const nextRole = role !== undefined ? normalizePeerRole(role) : (prev ? normalizePeerRole(prev.role) : 'peer');
  const nextHandshake = handshakeState !== undefined
    ? normalizeHandshakeState(handshakeState)
    : (prev ? normalizeHandshakeState(prev.handshakeState) : 'manual');
  const rec = prev ? {
    ...prev,
    endpoint: normEp,
    label: String(label || prev.label || cleanId),
    role: nextRole,
    handshakeState: nextHandshake,
    enabled: typeof enabled === 'boolean' ? enabled : prev.enabled
  } : {
    peerId: cleanId,
    endpoint: normEp,
    label: String(label || cleanId),
    role: nextRole,
    handshakeState: nextHandshake,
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

/**
 * 供管理面与插件宿主预览软停用 Level 1 `server-cluster` 系统件的真实影响。
 */
export async function getServerClusterDisableImpact(env) {
  const cfg = parseNodeConfig(env);
  const st = await loadState(env, cfg);
  recomputeRoutes(st, cfg.nodeId);
  const modEnabled = await isSystemModEnabled(env, 'server-cluster');
  const allPeers = [...st.peers.values()];
  const enabledList = allPeers.filter(p => p && p.enabled);
  const totalPeers = allPeers.length;
  const enabledPeers = enabledList.length;
  const peerRoleCount = enabledList.filter(p => normalizePeerRole(p.role) === 'peer').length;
  const upstreamRoleCount = enabledList.filter(p => normalizePeerRole(p.role) === 'upstream').length;
  const reachableRoutes = st.routes.size;
  const clusterMode = computeClusterMode(st, modEnabled);

  const warnings = [];
  if (enabledPeers > 0) {
    warnings.push(
      `停用后将暂停与 ${enabledPeers} 个直连节点（${peerRoleCount} 个 1v1 友邻 / ${upstreamRoleCount} 个上联多核大服）的跨服转发与路由同步，${reachableRoutes} 条跨服路由将暂时不可用`
    );
  } else {
    warnings.push('当前处于静默孤岛模式（0 个活跃友邻），停用 server-cluster 不会中断现有跨服流量');
  }
  if (upstreamRoleCount >= 2) {
    warnings.push(`当前已接入 ${upstreamRoleCount} 个多核大服上联通道（multi-upstream 冗余模式），停用后将暂时脱离大服骨干网络`);
  }
  warnings.push('所有友邻配置、上联大服记录与本地密文收件箱快照将完整保留于 AdminDO，重新启用后立即恢复');

  return {
    severity: enabledPeers > 0 ? 'high' : 'low',
    preservesSnapshot: true,
    metrics: {
      totalPeers,
      enabledPeers,
      peerRoleCount,
      upstreamRoleCount,
      reachableRoutes,
      clusterMode
    },
    warnings
  };
}

/**
 * 供 /health 输出服务器集群轻量化摘要（不含任何内部拓扑细节或密钥）。
 */
export async function getHealthClusterSummary(env) {
  const cfg = parseNodeConfig(env);
  const modEnabled = await isSystemModEnabled(env, 'server-cluster');
  if (cfg.role === 'worker' || !cfg.modules.includes('federation')) {
    return {
      enabled: false,
      mode: 'disabled',
      peerCount: 0,
      upstreamCount: 0,
      reachableRoutes: 0,
      valleyFree: true
    };
  }
  const st = await loadState(env, cfg);
  recomputeRoutes(st, cfg.nodeId);
  const enabledPeers = [...st.peers.values()].filter(p => p && p.enabled);
  const upstreamCount = enabledPeers.filter(p => normalizePeerRole(p.role) === 'upstream').length;
  return {
    enabled: modEnabled,
    mode: computeClusterMode(st, modEnabled),
    peerCount: enabledPeers.length,
    upstreamCount,
    reachableRoutes: modEnabled ? st.routes.size : 0,
    valleyFree: true
  };
}
