// chat for world · 多核服务器（集群大服）跨核骨干共用高速路、探活同步与严格逻辑树多跳转发运行时
import { timingSafeEqualStr } from './auth.js';
import { parseNodeConfig, hasModule, isSystemModEnabled } from './modules.js';
import { parseRouteId } from './shard.js';
import {
  defaultTopologyPolicy,
  emptyTopologyState,
  normalizeNode,
  normalizeEdge,
  normalizePolicy,
  ensureTopologyWithMembers,
  detectParentCycle,
  computeClusterRoute,
  compileNextHopTable,
  resolveHopUrls,
  sanitizeTopologyForView,
  summarizeClusterCapacity,
  validateNoSiblingInterconnect,
  computeTopologyDisableImpact
} from './cluster-topology.js';

const centerTopoCache = new WeakMap();  // env -> TopologyState
const workerSyncCache = new WeakMap();  // env -> compiled NextHopTable pushed by Center
const highwayStatsMap = new WeakMap();  // env -> Backbone Shared Highway runtime stats

function randomHex(byteLen = 4) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return [...buf].map(b => b.toString(16).padStart(2, '0')).join('');
}

function getHighwayStats(env) {
  if (!env || typeof env !== 'object') {
    return { totalForwards: 0, internalHits: 0, publicFallbacks: 0, failedHops: 0, totalRttMs: 0, lastForwardAt: null };
  }
  let st = highwayStatsMap.get(env);
  if (!st) {
    st = { totalForwards: 0, internalHits: 0, publicFallbacks: 0, failedHops: 0, totalRttMs: 0, lastForwardAt: null };
    highwayStatsMap.set(env, st);
  }
  return st;
}

function snapshotHighwayStats(env) {
  const st = getHighwayStats(env);
  const completed = st.internalHits + st.publicFallbacks;
  return {
    ...st,
    avgRttMs: completed > 0 ? Math.round(st.totalRttMs / completed) : 0
  };
}

function topologyModDisabledResponse() {
  return json({
    ok: false,
    error: 'cluster-topology-mod-disabled',
    snapshotPreserved: true,
    hint: 'Level 1 系统件 cluster-topology 已软停用，拓扑快照保留于 AdminDO，重新启用即可恢复'
  }, 503);
}

function json(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-cluster-token',
      'access-control-expose-headers': 'retry-after,x-cfw-cluster-path',
      ...extraHeaders
    }
  });
}

function internalHeaders(env) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'x-internal-admin': String((env && env.ADMIN_RESET_TOKEN) || '')
  };
}

export function clusterSecretFor(env, overrideSecret = '') {
  const explicit = String(overrideSecret || '').trim();
  if (explicit) return explicit;
  return String((env && (env.CLUSTER_INTERNAL_TOKEN || env.ADMIN_RESET_TOKEN)) || '').trim();
}

export function requireClusterAuth(request, env) {
  const expected = clusterSecretFor(env);
  const provided = String(request.headers.get('x-cluster-token') || '').trim();
  if (!expected) return json({ ok: false, error: 'cluster internal token is not configured' }, 503);
  if (!provided || !timingSafeEqualStr(provided, expected)) {
    return json({ ok: false, error: 'unauthorized cluster internal call' }, 401);
  }
  return null;
}

async function fetchWithTimeout(url, init, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function listAdminMembers(env) {
  if (!env || !env.ADMIN) return [];
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const res = await admin.fetch(new Request('https://internal/admin/cluster', {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    const data = await res.json().catch(() => null);
    return (res.ok && data && data.ok && Array.isArray(data.servers)) ? data.servers : [];
  } catch {
    return [];
  }
}

export async function loadClusterTopology(env) {
  if (env && env.ADMIN && hasModule(env, 'center')) {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const [topoRes, members] = await Promise.all([
        admin.fetch(new Request('https://internal/admin/topology/state', {
          method: 'GET',
          headers: internalHeaders(env)
        })),
        listAdminMembers(env)
      ]);
      const data = await topoRes.json().catch(() => null);
      const raw = (topoRes.ok && data && data.ok && data.state) ? data.state : centerTopoCache.get(env) || emptyTopologyState();
      const merged = ensureTopologyWithMembers(raw, members);
      // 确保中心本机 rank 节点带有最新配置标识
      const cfg = parseNodeConfig(env);
      const selfKey = String(cfg.selfRank);
      if (merged.nodes[selfKey]) {
        if (!merged.nodes[selfKey].nodeId || merged.nodes[selfKey].nodeId === `core-${cfg.selfRank}`) {
          merged.nodes[selfKey].nodeId = cfg.nodeId;
        }
        if (merged.nodes[selfKey].region === 'default' && cfg.region !== 'default') {
          merged.nodes[selfKey].region = cfg.region;
        }
        if (!merged.nodes[selfKey].publicEndpoint && env.CFW_PUBLIC_URL) {
          merged.nodes[selfKey].publicEndpoint = String(env.CFW_PUBLIC_URL).trim().replace(/\/+$/, '');
        }
      }
      centerTopoCache.set(env, merged);
      return merged;
    } catch {
      /* fallback to memory cache */
    }
  }
  let cached = centerTopoCache.get(env);
  if (!cached) {
    cached = emptyTopologyState();
    centerTopoCache.set(env, cached);
  }
  return cached;
}

export async function saveClusterTopology(env, topo) {
  topo.version = Number(topo.version || 0) + 1;
  topo.updatedAt = Date.now();
  centerTopoCache.set(env, topo);
  if (env && env.ADMIN && hasModule(env, 'center')) {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      await admin.fetch(new Request('https://internal/admin/topology/state', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ state: topo })
      }));
    } catch { /* non-fatal */ }
  }
  return topo;
}

/**
 * 同步一份静态父核回退快照（供刚启动还没收到 Center 主动推送的纯运作器 Leaf 使用 CFW_PARENT_URL）。
 */
function fallbackWorkerTableFromEnv(env) {
  const cfg = parseNodeConfig(env);
  if (!cfg.parentUrl || !cfg.parentRank) return null;
  return {
    selfRank: cfg.selfRank,
    version: 0,
    policy: defaultTopologyPolicy(),
    routes: {},
    peers: {
      [String(cfg.selfRank)]: {
        rank: cfg.selfRank,
        nodeId: cfg.nodeId,
        kind: 'local',
        tier: cfg.tier,
        region: cfg.region,
        parentRank: cfg.parentRank,
        publicEndpoint: String(env.CFW_PUBLIC_URL || '').trim().replace(/\/+$/, ''),
        internalEndpoint: ''
      },
      [String(cfg.parentRank)]: {
        rank: cfg.parentRank,
        nodeId: `parent-${cfg.parentRank}`,
        kind: 'remote',
        tier: 'hub',
        region: 'upstream',
        parentRank: null,
        publicEndpoint: cfg.parentUrl,
        internalEndpoint: ''
      }
    },
    defaultParentRank: cfg.parentRank,
    compiledAt: Date.now()
  };
}

export function getWorkerRoutingSnapshot(env) {
  return workerSyncCache.get(env) || fallbackWorkerTableFromEnv(env);
}

/**
 * 向远程子核（或单跳节点）投递 POST /cluster/forward：
 * 严格优先尝试 internalEndpoint（阿里云内网 / BGP 优化专线），失败时自动回退到同一跳的 publicEndpoint，
 * 绝不改变路由跳序，同时统计主干共用高速路（Backbone Shared Highway）指标！
 */
async function sendHopToNode(env, targetNode, forwardBody, policy) {
  const stats = getHighwayStats(env);
  stats.totalForwards++;
  stats.lastForwardAt = Date.now();
  const urls = resolveHopUrls(targetNode, policy);
  if (!urls.length) {
    stats.failedHops++;
    return { ok: false, status: 502, error: `node rank ${targetNode && targetNode.rank} has no reachable endpoint` };
  }
  const secret = clusterSecretFor(env, targetNode.workerSecret);
  const hopSeq = (Array.isArray(forwardBody && forwardBody.trace) ? forwardBody.trace.length : 0) + 1;
  let lastErr = 'hop request failed';
  let lastStatus = 502;
  const attempts = [];

  for (const candidate of urls) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(`${candidate.url}/cluster/forward`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-cluster-token': secret,
          'x-cfw-backbone-hop': String(hopSeq),
          'x-cfw-highway': 'backbone-shared'
        },
        body: JSON.stringify({
          ...forwardBody,
          _lastHopChannel: candidate.channel
        })
      }, 5000);
      const rttMs = Date.now() - t0;
      const data = await res.json().catch(() => ({ ok: false, error: `non-json hop response (HTTP ${res.status})` }));
      attempts.push({ channel: candidate.channel, url: candidate.url, status: res.status, rttMs });
      // 如果拿到了合法业务/拓扑响应（哪怕 4xx 业务拒绝或 200 成功），不再重复投递以免消息重复！
      if (res.status < 500) {
        stats.totalRttMs += rttMs;
        stats.lastForwardAt = Date.now();
        if (candidate.channel === 'internal') stats.internalHits++;
        else if (candidate.channel === 'public') stats.publicFallbacks++;
        return { ok: res.ok && data && data.ok !== false, status: res.status, data, channel: candidate.channel, rttMs, attempts };
      }
      lastStatus = res.status;
      lastErr = (data && data.error) || `HTTP ${res.status}`;
    } catch (err) {
      const rttMs = Date.now() - t0;
      const msg = String(err && err.message || err);
      attempts.push({ channel: candidate.channel, url: candidate.url, error: msg, rttMs });
      lastErr = msg;
      lastStatus = 502;
    }
  }
  stats.failedHops++;
  return { ok: false, status: lastStatus, error: lastErr, attempts };
}

/**
 * 在当前节点本地 DO 上执行最终落点投递。
 */
async function deliverLocallyAtTarget(env, { kind, subPath, targetRank, payload, method = 'POST' }) {
  const shardId = `user-${targetRank}`;
  const cleanSub = subPath.startsWith('/') ? subPath : '/' + subPath;
  const targetUrl = `https://internal/${kind}${cleanSub}`;
  let ns = null;
  if (kind === 'relay') ns = env.RELAY;
  else if (kind === 'signal') ns = env.SIGNAL;
  else if (kind === 'registry') ns = env.REGISTRY;
  if (!ns) return { ok: false, status: 503, body: { ok: false, error: `namespace ${kind} unavailable` } };

  const init = {
    method,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-internal-admin': String((env && env.ADMIN_RESET_TOKEN) || '') }
  };
  if (method !== 'GET' && payload !== undefined) {
    init.body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  }
  const resp = await ns.get(ns.idFromName(shardId)).fetch(new Request(targetUrl, init));
  const body = await resp.json().catch(() => ({ ok: resp.ok }));
  return { ok: resp.ok && body && body.ok !== false, status: resp.status, body };
}

/**
 * 内部多跳转发处理器：严格服从逻辑树规划路径（plannedPath）或本地已同步路由表（nextHopTable）。
 */
async function executeClusterForward(env, body) {
  const cfg = parseNodeConfig(env);
  const selfRank = cfg.selfRank;
  const targetRank = Number(body && body.targetRank);
  const kind = String(body && body.kind || 'relay').trim().toLowerCase();
  const subPath = String(body && body.subPath || '/send').trim();
  const method = String(body && body.method || 'POST').toUpperCase();
  const maxHops = Math.min(16, Math.max(1, Number(body && body.maxHops) || 12));
  const trace = Array.isArray(body && body.trace) ? body.trace.slice(0, 20) : [];
  const visited = Array.isArray(body && body.visitedRanks) ? body.visitedRanks.map(Number) : [];

  if (!Number.isInteger(targetRank) || targetRank < 1) {
    return json({ ok: false, error: 'valid targetRank required' }, 400);
  }
  if (!['relay', 'signal', 'registry'].includes(kind)) {
    return json({ ok: false, error: 'kind must be relay, signal, or registry' }, 400);
  }
  if (visited.includes(selfRank)) {
    return json({ ok: false, error: 'cluster-routing-loop-detected', selfRank, visited, trace }, 508);
  }
  if (trace.length >= maxHops) {
    return json({ ok: false, error: 'cluster-max-hops-exceeded', maxHops, trace }, 508);
  }

  const nextVisited = [...visited, selfRank];
  const arrivedEntry = {
    rank: selfRank,
    nodeId: cfg.nodeId,
    tier: cfg.tier,
    region: cfg.region,
    viaChannel: body._lastHopChannel || (trace.length === 0 ? 'origin' : 'http'),
    ts: Date.now()
  };

  // 情形 1：已抵达目标核，直接在本地 DO 执行最终投递
  if (selfRank === targetRank) {
    const delivered = await deliverLocallyAtTarget(env, {
      kind,
      subPath,
      targetRank,
      payload: body.payload,
      method
    });
    const finalTrace = [...trace, { ...arrivedEntry, action: 'deliver-local' }];
    return json({
      ...(delivered.body && typeof delivered.body === 'object' ? delivered.body : { ok: delivered.ok }),
      ok: delivered.ok,
      clusterDelivered: true,
      deliveredAtRank: selfRank,
      clusterPath: finalTrace.map(t => t.rank),
      trace: finalTrace
    }, delivered.status, { 'x-cfw-cluster-path': finalTrace.map(t => t.rank).join('->') });
  }

  // 情形 2：中间节点（或起点）——查严格拓扑下一跳！
  let policy = defaultTopologyPolicy();
  let peersMap = null;
  let routeInfo = null;

  if (hasModule(env, 'center')) {
    const topo = await loadClusterTopology(env);
    policy = topo.policy;
    peersMap = topo.nodes;
    // 如果目标节点是本 Center 内部本地 DO 分片（非远程独立机器），且没有被拓扑强制绕行远程核，直接本地交付
    const targetNode = topo.nodes[String(targetRank)];
    const selfNode = topo.nodes[String(selfRank)];
    const planned = Array.isArray(body.plannedPath) ? body.plannedPath.map(Number) : null;
    if (planned && planned.length >= 2) {
      const idx = planned.indexOf(selfRank);
      if (idx >= 0 && idx + 1 < planned.length) {
        routeInfo = { nextHopRank: planned[idx + 1], path: planned, enforcedBy: body.enforcedBy || 'planned-strict-tree' };
      }
    }
    if (!routeInfo) {
      const calc = computeClusterRoute(topo, selfRank, targetRank, { excludeRanks: visited });
      if (!calc.ok) {
        return json({ ok: false, error: calc.error, reason: calc.reason || 'no route', fromRank: selfRank, targetRank, trace }, 503);
      }
      routeInfo = calc;
    }
    // 若下一跳就是目标且目标 kind === 'local'（同进程 DO），直接本地投递
    if (routeInfo.nextHopRank === targetRank && targetNode && targetNode.kind === 'local' && selfNode && selfNode.kind === 'local') {
      const delivered = await deliverLocallyAtTarget(env, { kind, subPath, targetRank, payload: body.payload, method });
      const finalTrace = [...trace, { ...arrivedEntry, action: 'deliver-local-shard', targetRank }];
      return json({
        ...(delivered.body && typeof delivered.body === 'object' ? delivered.body : { ok: delivered.ok }),
        ok: delivered.ok,
        clusterDelivered: true,
        deliveredAtRank: targetRank,
        clusterPath: finalTrace.map(t => t.rank),
        trace: finalTrace
      }, delivered.status, { 'x-cfw-cluster-path': finalTrace.map(t => t.rank).join('->') });
    }
  } else {
    const snap = getWorkerRoutingSnapshot(env);
    if (!snap) {
      return json({ ok: false, error: 'worker has no synced cluster topology', selfRank, targetRank, trace }, 503);
    }
    policy = normalizePolicy(snap.policy);
    peersMap = snap.peers || {};
    const planned = Array.isArray(body.plannedPath) ? body.plannedPath.map(Number) : null;
    if (planned && planned.length >= 2) {
      const idx = planned.indexOf(selfRank);
      if (idx >= 0 && idx + 1 < planned.length) {
        routeInfo = { nextHopRank: planned[idx + 1], path: planned, enforcedBy: body.enforcedBy || 'planned-strict-tree' };
      }
    }
    if (!routeInfo && snap.routes && snap.routes[String(targetRank)]) {
      routeInfo = snap.routes[String(targetRank)];
    }
    if (!routeInfo && snap.defaultParentRank && snap.defaultParentRank !== selfRank) {
      routeInfo = { nextHopRank: snap.defaultParentRank, path: [selfRank, snap.defaultParentRank, targetRank], enforcedBy: 'worker-parent-tree' };
    }
  }

  if (!routeInfo || !Number.isInteger(routeInfo.nextHopRank)) {
    return json({ ok: false, error: 'no-topology-path', fromRank: selfRank, targetRank, trace }, 503);
  }

  const nextRank = routeInfo.nextHopRank;
  const nextNode = peersMap && peersMap[String(nextRank)];
  if (!nextNode) {
    return json({ ok: false, error: `next hop rank ${nextRank} missing from peer directory`, trace }, 502);
  }

  // 仅 Center 进程内允许把本进程 local DO 分片直接本地投递；远程子核视角下其余 rank 一律走远程 HTTP 跳转
  if (hasModule(env, 'center') && nextNode.kind === 'local' && nextRank === targetRank) {
    const delivered = await deliverLocallyAtTarget(env, { kind, subPath, targetRank, payload: body.payload, method });
    const finalTrace = [...trace, { ...arrivedEntry, action: 'deliver-local-shard', targetRank }];
    return json({
      ...(delivered.body && typeof delivered.body === 'object' ? delivered.body : { ok: delivered.ok }),
      ok: delivered.ok,
      clusterDelivered: true,
      deliveredAtRank: targetRank,
      clusterPath: finalTrace.map(t => t.rank),
      trace: finalTrace
    }, delivered.status, { 'x-cfw-cluster-path': finalTrace.map(t => t.rank).join('->') });
  }

  const forwardTrace = [...trace, {
    ...arrivedEntry,
    action: 'forward',
    nextHopRank: nextRank,
    enforcedBy: routeInfo.enforcedBy || 'strict-logical-tree'
  }];

  const hopResult = await sendHopToNode(env, nextNode, {
    envelopeId: body.envelopeId || `cl-${Date.now()}-${randomHex(4)}`,
    fromRank: Number(body.fromRank || selfRank),
    targetRank,
    kind,
    subPath,
    method,
    payload: body.payload,
    plannedPath: routeInfo.path || body.plannedPath || null,
    enforcedBy: routeInfo.enforcedBy || body.enforcedBy || 'strict-logical-tree',
    visitedRanks: nextVisited,
    trace: forwardTrace,
    maxHops
  }, policy);

  if (!hopResult.ok && !hopResult.data) {
    return json({
      ok: false,
      error: 'cluster-hop-failed',
      detail: hopResult.error,
      failedNextRank: nextRank,
      attempts: hopResult.attempts || [],
      trace: forwardTrace
    }, hopResult.status || 502);
  }

  const respData = hopResult.data && typeof hopResult.data === 'object'
    ? hopResult.data
    : { ok: hopResult.ok };
  const outPath = Array.isArray(respData.clusterPath) ? respData.clusterPath.join('->') : '';
  return json(respData, hopResult.status || 200, outPath ? { 'x-cfw-cluster-path': outPath } : {});
}

/**
 * 供 worker.js 在 /relay/send、/signal/send、/signal/notify-add 上自动调用：
 * 如果目标核需要经集群拓扑图转发（远程核，或本节点作为叶核/骨干核需要转发至其他核），
 * 则严格按逻辑树路径多跳转发并返回 Response；否则返回 null 继续原本地 DO 快速路径。
 */
export async function maybeForwardClusterDelivery(env, { kind, subPath, targetCode, payload, method = 'POST' }) {
  const parsed = parseRouteId(targetCode);
  if (!parsed) return null; // 旧 6 位码走本地 legacy
  const targetRank = parsed.server;
  const cfg = parseNodeConfig(env);
  const selfRank = cfg.selfRank;

  // 若本节点是远程工作核/区域骨干核，且目标不是自己，必须严格按同步拓扑转发！
  if (!hasModule(env, 'center')) {
    if (targetRank === selfRank) return null;
    const snap = getWorkerRoutingSnapshot(env);
    if (!snap) return null; // 独立单机纯运作器无拓扑绑定时，维持本地兼容
    return await executeClusterForward(env, {
      fromRank: selfRank,
      targetRank,
      kind,
      subPath,
      method,
      payload
    });
  }

  // 本节点是 Center：检查拓扑中 targetRank 是否是 remote 节点，或者存在需要远程中转的拓扑路径
  const topo = await loadClusterTopology(env);
  const targetNode = topo.nodes[String(targetRank)];
  if (!targetNode) return null;
  if (targetRank === selfRank && targetNode.kind === 'local') return null;

  // 如果拓扑里根本没有任何 remote 节点，完全保持零开销本地 DO 路径
  const hasRemoteNodes = Object.values(topo.nodes).some(n => n && n.kind === 'remote');
  if (!hasRemoteNodes) return null;

  const route = computeClusterRoute(topo, selfRank, targetRank);
  // 检查路径上是否有任何 remote 节点（如果有，必须走严格拓扑转发！）
  const touchesRemote = route.ok
    ? route.path.some(r => {
        const n = topo.nodes[String(r)];
        return n && n.kind === 'remote';
      })
    : targetNode.kind === 'remote';

  if (touchesRemote && !(await isSystemModEnabled(env, 'cluster-topology'))) {
    return topologyModDisabledResponse();
  }

  if (!route.ok) {
    if (topo.policy.strictTopology) {
      return json({ ok: false, error: route.error, reason: route.reason, fromRank: selfRank, targetRank }, 503);
    }
    return null;
  }

  if (!touchesRemote) return null;

  return await executeClusterForward(env, {
    fromRank: selfRank,
    targetRank,
    kind,
    subPath,
    method,
    payload,
    plannedPath: route.path,
    enforcedBy: route.enforcedBy
  });
}

/**
 * 主动探测单个远程子核（双链路：先内网 internalEndpoint 再公网 publicEndpoint）并下发最新编译路由表。
 */
async function probeAndSyncRemoteNode(env, topo, node) {
  const secret = clusterSecretFor(env, node.workerSecret);
  const urls = resolveHopUrls(node, topo.policy);
  const checks = [];
  let bestChannel = null;
  let bestUrl = '';
  let bestRttMs = null;
  let pingData = null;

  for (const cand of urls) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(`${cand.url}/cluster/ping`, {
        method: 'GET',
        headers: { 'x-cluster-token': secret }
      }, 4500);
      const rttMs = Date.now() - t0;
      const data = await res.json().catch(() => null);
      const ok = res.ok && data && data.ok === true;
      checks.push({ channel: cand.channel, url: cand.url, ok, status: res.status, rttMs, error: ok ? null : ((data && data.error) || `HTTP ${res.status}`) });
      if (ok && bestChannel === null) {
        bestChannel = cand.channel;
        bestUrl = cand.url;
        bestRttMs = rttMs;
        pingData = data;
      }
    } catch (err) {
      checks.push({ channel: cand.channel, url: cand.url, ok: false, rttMs: Date.now() - t0, error: String(err && err.message || err) });
    }
  }

  let synced = false;
  let syncError = null;
  if (bestUrl) {
    const compiled = compileNextHopTable(topo, node.rank);
    try {
      const sRes = await fetchWithTimeout(`${bestUrl}/cluster/topology/sync`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-cluster-token': secret
        },
        body: JSON.stringify(compiled)
      }, 4500);
      const sData = await sRes.json().catch(() => null);
      synced = sRes.ok && sData && sData.ok === true;
      if (!synced) syncError = (sData && sData.error) || `HTTP ${sRes.status}`;
    } catch (err) {
      syncError = String(err && err.message || err);
    }
  }

  node.health = {
    ok: bestChannel !== null,
    activeChannel: bestChannel,
    rttMs: bestRttMs,
    synced,
    syncError,
    checks,
    role: pingData ? pingData.role : null,
    reportedCores: pingData ? pingData.cores : null,
    reportedNodeId: pingData ? pingData.nodeId : null,
    modules: pingData && Array.isArray(pingData.modules) ? pingData.modules : node.modules,
    lastProbeAt: Date.now()
  };
  return {
    rank: node.rank,
    nodeId: node.nodeId,
    ok: node.health.ok,
    activeChannel: bestChannel,
    rttMs: bestRttMs,
    synced,
    syncError,
    checks
  };
}

/**
 * 中心点管理 API（全部要求 hasModule('center') + x-admin-token）。
 */
export async function handleAdminTopology(request, env, { requireExternalAdmin, recordAdminAudit }) {
  const denied = requireExternalAdmin(request, env);
  if (denied) return denied;
  const path = new URL(request.url).pathname;

  if (path === '/admin/topology' && request.method === 'GET') {
    const [topo, modEnabled] = await Promise.all([
      loadClusterTopology(env),
      isSystemModEnabled(env, 'cluster-topology')
    ]);
    const cfg = parseNodeConfig(env);
    const capacity = summarizeClusterCapacity(topo, cfg.cores);
    const view = sanitizeTopologyForView(topo);
    const siblingIsolation = validateNoSiblingInterconnect(topo);
    const highwayStats = snapshotHighwayStats(env);
    const routingMatrix = {};
    for (const r of Object.keys(topo.nodes)) {
      routingMatrix[r] = compileNextHopTable(topo, Number(r)).routes;
    }
    await recordAdminAudit(env, request, { action: 'topology.read', status: 200, ok: true });
    return json({ ok: true, modEnabled, topology: view, capacity, routingMatrix, siblingIsolation, highwayStats });
  }

  if (path === '/admin/topology/node' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const topo = await loadClusterTopology(env);
    try {
      const rank = Number(body && body.rank);
      const existing = Number.isInteger(rank) && rank >= 1 ? topo.nodes[String(rank)] : null;
      const node = normalizeNode(body, existing);
      if (node.parentRank && detectParentCycle(topo.nodes, node.rank, node.parentRank)) {
        return json({ ok: false, error: 'parentRank would create a cycle in logical tree' }, 409);
      }
      // 确保 AdminDO 成员表里已登记该 rank
      if (env.ADMIN) {
        const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
        const joinRes = await admin.fetch(new Request('https://internal/admin/cluster/join', {
          method: 'POST',
          headers: internalHeaders(env),
          body: JSON.stringify({ rank: node.rank })
        }));
        if (!joinRes.ok) {
          const jd = await joinRes.json().catch(() => ({ ok: false, error: 'failed to join rank' }));
          return json(jd, joinRes.status);
        }
      }
      topo.nodes[String(node.rank)] = node;
      await saveClusterTopology(env, topo);
      const cfg = parseNodeConfig(env);
      const capacity = summarizeClusterCapacity(topo, cfg.cores);
      await recordAdminAudit(env, request, { action: 'topology.node.upsert', targetRank: node.rank, status: 200, ok: true });
      return json({ ok: true, node: sanitizeTopologyForView({ nodes: { [node.rank]: node } }).nodes[node.rank], capacity, version: topo.version });
    } catch (err) {
      return json({ ok: false, error: String(err && err.message || err) }, 400);
    }
  }

  if (path === '/admin/topology/node/remove' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const rank = Number(body && body.rank);
    if (!Number.isInteger(rank) || rank < 1) return json({ ok: false, error: 'valid rank required' }, 400);
    const topo = await loadClusterTopology(env);
    if (!topo.nodes[String(rank)]) return json({ ok: false, error: 'unknown rank' }, 404);
    delete topo.nodes[String(rank)];
    topo.edges = (topo.edges || []).filter(e => e && e.from !== rank && e.to !== rank);
    for (const n of Object.values(topo.nodes)) {
      if (n && n.parentRank === rank) n.parentRank = null;
    }
    if (body && body.seal !== false && env.ADMIN) {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      await admin.fetch(new Request('https://internal/admin/cluster/seal', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ rank })
      })).catch(() => null);
    }
    await saveClusterTopology(env, topo);
    await recordAdminAudit(env, request, { action: 'topology.node.remove', targetRank: rank, status: 200, ok: true });
    return json({ ok: true, removedRank: rank, version: topo.version });
  }

  if (path === '/admin/topology/edge' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const topo = await loadClusterTopology(env);
    try {
      const edge = normalizeEdge(body);
      if (!topo.nodes[String(edge.from)] || !topo.nodes[String(edge.to)]) {
        return json({ ok: false, error: 'both edge endpoints must exist in topology nodes' }, 404);
      }
      topo.edges = (topo.edges || []).filter(e => !(e && ((e.from === edge.from && e.to === edge.to) || (edge.bidirectional && e.from === edge.to && e.to === edge.from))));
      topo.edges.push(edge);
      await saveClusterTopology(env, topo);
      await recordAdminAudit(env, request, { action: 'topology.edge.upsert', targetRank: edge.to, status: 200, ok: true });
      return json({ ok: true, edge, version: topo.version });
    } catch (err) {
      return json({ ok: false, error: String(err && err.message || err) }, 400);
    }
  }

  if (path === '/admin/topology/edge/remove' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const from = Number(body && body.from);
    const to = Number(body && body.to);
    if (!Number.isInteger(from) || !Number.isInteger(to)) return json({ ok: false, error: 'from/to ranks required' }, 400);
    const topo = await loadClusterTopology(env);
    const before = (topo.edges || []).length;
    topo.edges = (topo.edges || []).filter(e => !(e && ((e.from === from && e.to === to) || (e.from === to && e.to === from))));
    await saveClusterTopology(env, topo);
    await recordAdminAudit(env, request, { action: 'topology.edge.remove', targetRank: to, status: 200, ok: true });
    return json({ ok: true, removed: before - topo.edges.length, version: topo.version });
  }

  if (path === '/admin/topology/policy' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const topo = await loadClusterTopology(env);
    topo.policy = normalizePolicy(body, topo.policy);
    await saveClusterTopology(env, topo);
    await recordAdminAudit(env, request, { action: 'topology.policy.update', status: 200, ok: true });
    return json({ ok: true, policy: topo.policy, version: topo.version });
  }

  if (path === '/admin/topology/route-preview' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const topo = await loadClusterTopology(env);
    const route = computeClusterRoute(topo, body && body.fromRank, body && body.toRank, {
      excludeRanks: Array.isArray(body && body.excludeRanks) ? body.excludeRanks.map(Number) : [],
      excludeEdges: Array.isArray(body && body.excludeEdges) ? body.excludeEdges : []
    });
    return json({ ...route, policy: topo.policy }, route.ok ? 200 : 404);
  }

  if (path === '/admin/topology/probe' && request.method === 'POST') {
    const topo = await loadClusterTopology(env);
    const remotes = Object.values(topo.nodes).filter(n => n && n.kind === 'remote');
    const results = await Promise.all(remotes.map(node => probeAndSyncRemoteNode(env, topo, node)));
    await saveClusterTopology(env, topo);
    const cfg = parseNodeConfig(env);
    const capacity = summarizeClusterCapacity(topo, cfg.cores);
    await recordAdminAudit(env, request, { action: 'topology.probe', status: 200, ok: true });
    return json({ ok: true, probed: results.length, results, capacity, version: topo.version });
  }

  return json({ ok: false, error: 'unknown topology admin endpoint', path }, 404);
}

/**
 * 集群内部治理与跨核多跳转发端点（/cluster/ping、/cluster/topology/sync、/cluster/forward）。
 * 中心点与纯运作器（CFW_ROLE=worker）均支持，但严格要求 x-cluster-token 鉴权。
 */
export async function handleClusterInternal(request, env) {
  const denied = requireClusterAuth(request, env);
  if (denied) return denied;
  const path = new URL(request.url).pathname;
  const cfg = parseNodeConfig(env);

  if (path === '/cluster/ping' && request.method === 'GET') {
    const snap = getWorkerRoutingSnapshot(env);
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      role: cfg.role,
      selfRank: cfg.selfRank,
      tier: cfg.tier,
      region: cfg.region,
      cores: cfg.cores,
      modules: cfg.modules,
      syncedTopologyVersion: snap ? snap.version : 0,
      ts: Date.now()
    });
  }

  if (path === '/cluster/topology/sync' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    if (!body || typeof body !== 'object' || typeof body.peers !== 'object') {
      return json({ ok: false, error: 'invalid topology snapshot payload' }, 400);
    }
    const snapshot = {
      selfRank: Number(body.selfRank || cfg.selfRank),
      version: Number(body.version || 1),
      policy: normalizePolicy(body.policy),
      routes: body.routes && typeof body.routes === 'object' ? body.routes : {},
      peers: body.peers,
      compiledAt: Number(body.compiledAt || Date.now()),
      receivedAt: Date.now()
    };
    workerSyncCache.set(env, snapshot);
    return json({ ok: true, selfRank: snapshot.selfRank, version: snapshot.version, routeCount: Object.keys(snapshot.routes).length });
  }

  if (path === '/cluster/forward' && request.method === 'POST') {
    if (hasModule(env, 'center') && !(await isSystemModEnabled(env, 'cluster-topology'))) {
      return topologyModDisabledResponse();
    }
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    return await executeClusterForward(env, body || {});
  }

  return json({ ok: false, error: 'unknown cluster internal endpoint', path }, 404);
}

/**
 * 供管理面与插件宿主预览软停用 Level 1 `cluster-topology` 系统件的真实影响。
 */
export async function getTopologyDisableImpact(env) {
  const topo = await loadClusterTopology(env);
  const cfg = parseNodeConfig(env);
  return computeTopologyDisableImpact(topo, cfg.cores);
}

/**
 * 供 /health 输出脱敏集群容量与拓扑摘要（不泄露密钥或内网地址）。
 */
export async function getHealthTopologySummary(env) {
  const cfg = parseNodeConfig(env);
  const hw = getHighwayStats(env);
  const compactHighway = {
    totalForwards: hw.totalForwards,
    internalHits: hw.internalHits,
    publicFallbacks: hw.publicFallbacks,
    failedHops: hw.failedHops
  };
  if (!hasModule(env, 'center')) {
    const snap = getWorkerRoutingSnapshot(env);
    const allowLeafShortcut = !!(snap && snap.policy && snap.policy.allowLeafShortcut);
    return {
      modEnabled: true,
      mode: snap && snap.policy ? snap.policy.mode : 'tree-first',
      selfRank: cfg.selfRank,
      tier: cfg.tier,
      region: cfg.region,
      parentRank: cfg.parentRank || null,
      syncedTopologyVersion: snap ? snap.version : 0,
      effectiveCores: cfg.cores,
      siblingIsolation: { allowLeafShortcut, enforced: !allowLeafShortcut },
      highwayStats: compactHighway
    };
  }
  const [topo, modEnabled] = await Promise.all([
    loadClusterTopology(env),
    isSystemModEnabled(env, 'cluster-topology')
  ]);
  const cap = summarizeClusterCapacity(topo, cfg.cores);
  const iso = validateNoSiblingInterconnect(topo);
  return {
    modEnabled,
    mode: topo.policy.mode,
    strictTopology: topo.policy.strictTopology,
    selfRank: cfg.selfRank,
    tier: cfg.tier,
    region: cfg.region,
    managedCores: cap.managedCores,
    remoteHealthyCores: cap.remoteHealthy,
    effectiveCores: modEnabled ? cap.effectiveCores : (Number(cfg.cores) || 1),
    bigNodeEligible: modEnabled ? cap.bigNodeEligible : ((Number(cfg.cores) || 1) >= 10),
    qualificationBasis: cap.qualificationBasis,
    regions: cap.regions,
    siblingIsolation: { allowLeafShortcut: iso.allowLeafShortcut, enforced: !iso.allowLeafShortcut },
    highwayStats: compactHighway,
    version: topo.version
  };
}
