// chat for world · 外挂块：federation（去中心化服务器集群 · 本地邻居交接与多跳转发）
//
// 严格遵循去中心化体积云边界（appeal.md 2026-11-27）：
// - 本模块**没有全网拓扑视图**，只维护与当前单元直连的邻居交接表（Peers）；
// - 只负责按交接关系转接密文信封（/federation/forward），带 TTL 递减与 msgId 防环；
// - 绝不窥探密文内容，绝不管辖邻居内部账号或配置。
import { parseNodeConfig } from './modules.js';

const MAX_SEEN_IDS = 1000;
const MAX_INBOX = 100;
const DEFAULT_TTL = 6;

// 按 env 对象隔离每个自治单元的本地路由状态（本地多单元实验与单实例 Worker 均安全隔离）。
const unitStates = new WeakMap();

function getState(env) {
  let st = unitStates.get(env);
  if (!st) {
    st = {
      peers: new Map(),      // peerId -> { peerId, endpoint, label, enabled, tx, rx, errors, addedAt }
      seen: new Map(),       // msgId -> ts (防环去重)
      inbox: [],             // 投递到本单元的密文信封摘要
      stats: { received: 0, forwarded: 0, delivered: 0, droppedLoop: 0, droppedTtl: 0, droppedUnreachable: 0 }
    };
    unitStates.set(env, st);
  }
  return st;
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

export async function handleFederation(request, env, { requireExternalAdmin }) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/federation/, '') || '/';
  const cfg = parseNodeConfig(env);
  const st = getState(env);

  // GET /federation/peers — 只读本单元的直连邻居与本地转发计数（绝无全网视图）
  if (sub === '/peers' && request.method === 'GET') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    return json({
      ok: true,
      nodeId: cfg.nodeId,
      unitType: cfg.unitType,
      peers: [...st.peers.values()],
      stats: { ...st.stats },
      inboxCount: st.inbox.length
    });
  }

  // POST /federation/peers — 增删/启停与本单元直连的邻居交接关系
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
      return json({ ok: true, action: 'remove', peerId, existed });
    }
    if (action === 'toggle') {
      const existing = st.peers.get(peerId);
      if (!existing) return json({ ok: false, error: 'unknown peerId' }, 404);
      existing.enabled = typeof body.enabled === 'boolean' ? body.enabled : !existing.enabled;
      return json({ ok: true, action: 'toggle', peer: existing });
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
    return json({ ok: true, action: 'upsert', peer: record });
  }

  // GET /federation/inbox — 查看投递到本单元的密文信封（仅元数据与密文摘要）
  if (sub === '/inbox' && request.method === 'GET') {
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    return json({ ok: true, nodeId: cfg.nodeId, items: st.inbox.slice().reverse() });
  }

  // POST /federation/forward — 去中心化多跳转发（只认直连邻居，带 TTL 与 msgId 防环）
  if (sub === '/forward' && request.method === 'POST') {
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const msgId = String(body && body.msgId || '').trim();
    const targetNode = String(body && body.targetNode || '').trim();
    const originNode = String(body && body.originNode || cfg.nodeId).trim();
    const fromPeer = String(request.headers.get('x-peer-from') || body.prevHop || '').trim();
    const ttl = Number.isInteger(Number(body && body.ttl)) ? Number(body.ttl) : DEFAULT_TTL;
    const pathTrace = Array.isArray(body && body.path) ? body.path.map(String) : [];
    const ciphertext = String(body && body.ciphertext || '');

    if (!msgId || !targetNode || !ciphertext) {
      return json({ ok: false, error: 'msgId, targetNode and ciphertext required' }, 400);
    }

    st.stats.received++;
    if (fromPeer && st.peers.has(fromPeer)) {
      st.peers.get(fromPeer).rx++;
    }

    // ① 防环去重
    if (!recordSeen(st, msgId)) {
      st.stats.droppedLoop++;
      return json({ ok: true, action: 'dropped', reason: 'loop-detected', nodeId: cfg.nodeId, msgId });
    }

    const nextPath = [...pathTrace, cfg.nodeId];

    // ② 目标就是本单元 → 本地签收（密文原样保留，不解密）
    if (targetNode === cfg.nodeId) {
      st.stats.delivered++;
      const entry = {
        msgId,
        originNode,
        targetNode,
        targetCode: body.targetCode || null,
        hops: Math.max(0, nextPath.length - 1),
        path: nextPath,
        ciphertextPreview: ciphertext.slice(0, 32),
        ciphertextBytes: ciphertext.length,
        receivedAt: Date.now()
      };
      st.inbox.push(entry);
      if (st.inbox.length > MAX_INBOX) st.inbox.shift();
      return json({ ok: true, action: 'delivered', nodeId: cfg.nodeId, msgId, hops: entry.hops, path: nextPath });
    }

    // ③ TTL 耗尽 → 丢弃
    if (ttl <= 0) {
      st.stats.droppedTtl++;
      return json({ ok: true, action: 'dropped', reason: 'ttl-expired', nodeId: cfg.nodeId, msgId });
    }

    // ④ 选路：优先直连邻居命中目标；否则按本地邻居表受控转发（排除来源邻居与已走路径）
    const enabledPeers = [...st.peers.values()].filter(p => p.enabled && p.peerId !== fromPeer && !nextPath.includes(p.peerId));
    const direct = enabledPeers.find(p => p.peerId === targetNode);
    const candidates = direct ? [direct] : enabledPeers;

    if (!candidates.length) {
      st.stats.droppedUnreachable++;
      return json({ ok: false, action: 'dropped', reason: 'no-available-neighbor', nodeId: cfg.nodeId, msgId }, 502);
    }

    const payload = JSON.stringify({
      msgId,
      originNode,
      targetNode,
      targetCode: body.targetCode || null,
      ttl: ttl - 1,
      prevHop: cfg.nodeId,
      path: nextPath,
      ciphertext
    });

    for (const peer of candidates) {
      try {
        peer.tx++;
        st.stats.forwarded++;
        const resp = await fetch(`${peer.endpoint}/federation/forward`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-peer-from': cfg.nodeId },
          body: payload
        });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data && data.action === 'delivered') {
          return json({
            ok: true,
            action: 'delivered',
            via: peer.peerId,
            nodeId: cfg.nodeId,
            msgId,
            hops: data.hops,
            path: data.path
          });
        }
      } catch {
        peer.errors++;
      }
    }

    st.stats.droppedUnreachable++;
    return json({ ok: false, action: 'dropped', reason: 'unreachable-via-neighbors', nodeId: cfg.nodeId, msgId }, 502);
  }

  return json({ ok: false, error: 'unknown federation endpoint', sub }, 404);
}
