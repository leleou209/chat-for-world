// chat for world · 外挂块：trust-wall（大服联合制评分墙 + 变红全网通报 / 转绿逐服亲证 + 30 天 IP & 分级 DNS 封锁）
//
// 核心规则：
// 1. 准入门槛：仅 >= 10 核服务器（或 cf-cluster 多核集群）可挂载本插件成为权威评分墙节点。
// 2. 五态清晰分离：
//    - verified   (绿 · 安全认证)：已由本大服核验网络结构与功能件
//    - newborn    (蓝 · 新生观察)：新接入集群且提交核验信息、处于观察期
//    - unverified (灰 · 陌生未核验)：已连入集群（可正常转发），但从未申请大服核验网络结构；客户端提示风险并主动上报检索/加入情况
//    - warning    (黄 · 危险预警降档)：一般用户提交预警达阈值后仅降档为黄并触发复检，绝不直接变红
//    - high-risk  (红 · 高危封锁)：仅限 >=10 核大服管理者签发 → 立刻全网广播 → 驱逐出集群 → 维持 30 天 IP + 按二级/三级域名区分的 DNS 黑名单；
//                 客户端三禁（禁新用户加入、禁老用户打开、禁信息传递）。
// 3. 不对称传播铁律：「变红全网通报，转绿逐服亲证」——单一大服复核转绿绝不传染其他大服！
import { parseNodeConfig, MIN_TRUST_WALL_CORES } from './modules.js';
import { timingSafeEqualStr } from './auth.js';

export const BLACKLIST_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天全网黑名单
const DEFAULT_WARN_THRESHOLD = 2;
const MAX_SIGHTINGS_LOG = 300;
const MAX_SEEN_ALERTS = 500;

// 常见双段公共后缀，用于准确区分「二级主域（整域封锁）」与「三级及以上子域（精确子域封锁，防误伤公共平台邻居）」
const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.hk', 'org.hk', 'com.tw', 'org.tw', 'co.jp', 'ne.jp',
  'com.au', 'com.sg', 'com.my', 'co.kr', 'com.br', 'com.ru',
  'workers.dev', 'pages.dev', 'sslip.io', 'nip.io', 'xip.io',
  'github.io', 'netlify.app', 'vercel.app', 'fly.dev', 'onrender.com'
]);

const trustStates = new WeakMap();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-federation-token,x-peer-from'
    }
  });
}

export function isIpAddress(host) {
  const h = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(h)) {
    return h.split('.').every(n => Number(n) >= 0 && Number(n) <= 255);
  }
  return h.includes(':') && /^[0-9a-f:]+$/i.test(h);
}

export function extractEmbeddedIp(host) {
  const h = String(host || '').trim().toLowerCase();
  // 识别 sslip.io / nip.io 中的内嵌 IPv4，如 cfw-sg.47.79.233.21.sslip.io
  const m = h.match(/(?:^|\.)(\d{1,3}(?:\.\d{1,3}){3})\.(?:sslip|nip|xip)\.io$/i);
  if (m && isIpAddress(m[1])) return m[1];
  const dash = h.match(/(?:^|\.)(\d{1,3}-\d{1,3}-\d{1,3}-\d{1,3})\.(?:sslip|nip|xip)\.io$/i);
  if (dash) {
    const dotted = dash[1].replace(/-/g, '.');
    if (isIpAddress(dotted)) return dotted;
  }
  return null;
}

/**
 * 按是否三级及以上域名区分 DNS 封锁粒度：
 * - 裸 IP：精确 IP 封锁
 * - 二级主域（如 evil.com / evil.com.cn）：整域封锁（domain，覆盖 evil.com 及 *.evil.com）
 * - 三级及以上子域（如 node1.shared.com / bad.workers.dev / sub.evil.com.cn）：精确封锁该子域（subdomain），不连坐同二级域无辜邻居
 */
export function classifyBlacklistTarget(endpoint, explicitIp = '') {
  let host = '';
  try {
    const raw = String(endpoint || '').trim();
    if (raw) {
      const u = /^https?:\/\//i.test(raw) ? new URL(raw) : new URL('https://' + raw);
      host = String(u.hostname || '').trim().toLowerCase().replace(/\.$/, '');
    }
  } catch { /* ignore */ }
  const cleanIp = String(explicitIp || '').trim().replace(/^\[|\]$/g, '');
  const detectedIp = isIpAddress(cleanIp)
    ? cleanIp
    : (isIpAddress(host) ? host : extractEmbeddedIp(host));

  if (!host) {
    return { host: '', scope: detectedIp ? 'ip' : 'none', ip: detectedIp || '' };
  }
  if (isIpAddress(host)) {
    return { host, scope: 'ip', ip: host };
  }
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) {
    return { host, scope: 'domain', ip: detectedIp || '' };
  }
  const lastTwo = labels.slice(-2).join('.');
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo)) {
    // 若后缀本身属于公共平台（如 workers.dev / sslip.io）或双段国家后缀：
    // - bad.workers.dev (3 段) -> 精确子域封锁（绝不封杀整个 workers.dev）
    // - evil.com.cn (3 段) -> 若是普通国家二级后缀（com.cn/co.uk），3 段是独立主域，4+ 段是子域
    const sharedPlatforms = new Set(['workers.dev', 'pages.dev', 'sslip.io', 'nip.io', 'xip.io', 'github.io', 'netlify.app', 'vercel.app', 'fly.dev', 'onrender.com']);
    if (sharedPlatforms.has(lastTwo)) {
      return { host, scope: 'subdomain', ip: detectedIp || '' };
    }
    return { host, scope: labels.length === 3 ? 'domain' : 'subdomain', ip: detectedIp || '' };
  }
  // 普通域名（如 a.b.com 属于三级及以上域名）→ 精确子域封锁，不连坐 b.com
  return { host, scope: 'subdomain', ip: detectedIp || '' };
}

export function matchBlacklistEntry(entry, candidateUrl, candidateIp = '', candidateNodeId = '', now = Date.now()) {
  if (!entry || (entry.expiresAt && now > Number(entry.expiresAt))) return false;
  if (candidateNodeId && entry.nodeId && String(entry.nodeId) === String(candidateNodeId)) return true;
  const target = classifyBlacklistTarget(candidateUrl, candidateIp);
  if (entry.ip && target.ip && entry.ip === target.ip) return true;
  if (entry.host && target.host) {
    if (entry.scope === 'domain') {
      if (target.host === entry.host || target.host.endsWith('.' + entry.host)) return true;
    } else if (entry.scope === 'subdomain' || entry.scope === 'ip') {
      if (target.host === entry.host) return true;
    }
  }
  return false;
}

function emptyTrustState() {
  return {
    servers: {},        // nodeId -> ServerTrustRecord
    blacklist: [],      // Array<BlacklistEntry> (30-day TTL)
    seenAlerts: {},     // alertId -> ts
    sightings: [],      // recent client search/join sightings of unverified servers
    updatedAt: Date.now()
  };
}

function pruneExpiredBlacklist(st, now = Date.now()) {
  if (!Array.isArray(st.blacklist)) { st.blacklist = []; return false; }
  const before = st.blacklist.length;
  st.blacklist = st.blacklist.filter(item => item && Number(item.expiresAt || 0) > now);
  return st.blacklist.length !== before;
}

function computeSafetyGrade(rec) {
  if (!rec) return 'U';
  if (rec.status === 'high-risk') return 'F';
  if (rec.status === 'warning') return 'C';
  if (rec.status === 'unverified') return 'U';
  if (rec.status === 'newborn') return 'B';
  if ((Number(rec.cores) || 1) >= MIN_TRUST_WALL_CORES) return 'A+';
  return 'A';
}

function computeTrustScore(rec) {
  if (!rec) return 0;
  if (rec.status === 'high-risk') return 0;
  let score = rec.status === 'verified' ? 84 : rec.status === 'newborn' ? 70 : rec.status === 'warning' ? 52 : 60;
  if (rec.verifiedStructure) score += 6;
  if ((Number(rec.cores) || 1) >= MIN_TRUST_WALL_CORES) score += 6;
  if (Array.isArray(rec.modules) && rec.modules.includes('trust-wall')) score += 4;
  if (rec.status === 'warning') score = Math.min(score, 58);
  return Math.max(0, Math.min(100, score));
}

async function loadTrustState(env) {
  if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/trust/state', {
        method: 'GET',
        headers: { 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') }
      }));
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok && data.state && typeof data.state === 'object') {
        const st = Object.assign(emptyTrustState(), data.state);
        pruneExpiredBlacklist(st);
        trustStates.set(env, st);
        return st;
      }
    } catch { /* fallback */ }
  }
  let st = trustStates.get(env);
  if (!st) {
    st = emptyTrustState();
    trustStates.set(env, st);
  }
  pruneExpiredBlacklist(st);
  return st;
}

async function saveTrustState(env, st) {
  st.updatedAt = Date.now();
  pruneExpiredBlacklist(st, st.updatedAt);
  trustStates.set(env, st);
  if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      await admin.fetch(new Request('https://internal/admin/trust/state', {
        method: 'POST',
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '')
        },
        body: JSON.stringify({ state: st })
      }));
    } catch { /* non-fatal */ }
  }
}

function normalizeUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

function keyForTarget(nodeId, endpoint) {
  const cleanId = String(nodeId || '').trim();
  if (cleanId) return cleanId;
  const info = classifyBlacklistTarget(endpoint);
  return info.host ? ('host:' + info.host) : ('url:' + normalizeUrl(endpoint));
}

function requireFederationAuth(request, env) {
  const expected = String((env && (env.FEDERATION_TOKEN || env.ADMIN_RESET_TOKEN)) || '').trim();
  const provided = String(request.headers.get('x-federation-token') || request.headers.get('x-admin-token') || '').trim();
  if (!expected) return json({ ok: false, error: 'federation token is not configured' }, 503);
  if (!provided || !timingSafeEqualStr(provided, expected)) {
    return json({ ok: false, error: 'unauthorized federation sync' }, 401);
  }
  return null;
}

async function fetchWithTimeout(url, init, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function isTargetBlacklisted(env, { nodeId = '', endpoint = '', ip = '' } = {}) {
  const st = await loadTrustState(env);
  const now = Date.now();
  for (const entry of st.blacklist || []) {
    if (matchBlacklistEntry(entry, endpoint, ip, nodeId, now)) return entry;
  }
  return null;
}

function applyHighRiskLocal(st, { alertId, targetNodeId, endpoint, ip, reason, evidence, issuedBy, now }) {
  const id = keyForTarget(targetNodeId, endpoint);
  const normEp = normalizeUrl(endpoint);
  const classified = classifyBlacklistTarget(normEp, ip);
  const existing = st.servers[id] || {
    nodeId: id,
    name: targetNodeId || classified.host || id,
    endpoint: normEp,
    cores: 1,
    unitType: 'unknown',
    modules: [],
    verifiedStructure: false,
    warningReporters: {},
    warningCount: 0,
    sightingCount: 0,
    greenAttestations: {},
    createdAt: now
  };
  existing.endpoint = normEp || existing.endpoint;
  existing.status = 'high-risk';
  // 变红时清空所有大服历史转绿证明：整改后必须各大服逐个重新复核转绿！
  existing.greenAttestations = {};
  existing.highRisk = {
    alertId,
    reason: String(reason || '高危安全违规').slice(0, 240),
    evidence: String(evidence || '').slice(0, 300),
    issuedBy: String(issuedBy || 'unknown-authority'),
    issuedAt: now,
    expiresAt: now + BLACKLIST_TTL_MS
  };
  existing.updatedAt = now;
  st.servers[id] = existing;

  // 写入 30 天全网 IP + 按二级/三级域名区分的 DNS 黑名单
  const blEntry = {
    id: alertId,
    nodeId: id,
    endpoint: normEp,
    ip: classified.ip || '',
    host: classified.host || '',
    scope: classified.scope || 'none',
    reason: existing.highRisk.reason,
    issuedBy: existing.highRisk.issuedBy,
    createdAt: now,
    expiresAt: now + BLACKLIST_TTL_MS
  };
  st.blacklist = (st.blacklist || []).filter(b => b && b.nodeId !== id && (b.host !== blEntry.host || !blEntry.host));
  st.blacklist.push(blEntry);
  st.seenAlerts[alertId] = now;
  const alertKeys = Object.keys(st.seenAlerts);
  if (alertKeys.length > MAX_SEEN_ALERTS) {
    alertKeys.sort((a, b) => st.seenAlerts[a] - st.seenAlerts[b]).slice(0, alertKeys.length - MAX_SEEN_ALERTS).forEach(k => delete st.seenAlerts[k]);
  }
  return { record: existing, blacklistEntry: blEntry };
}

export async function handleTrustWall(request, env, helpers = {}) {
  const cfg = parseNodeConfig(env);
  const url = new URL(request.url);
  const path = url.pathname;

  // 10 核大服准入门禁：未激活 trust-wall 插件时拒绝评分墙管理与发布接口
  const isTrustWallActive = cfg.modules.includes('trust-wall');
  if (!isTrustWallActive) {
    return json({
      ok: false,
      error: cfg.trustWallRejected || 'trust-wall plugin is not enabled on this server',
      requiredCores: MIN_TRUST_WALL_CORES,
      currentCores: cfg.cores
    }, 403);
  }

  const st = await loadTrustState(env);
  const now = Date.now();

  // 确保本大服自身及当前联邦已共网邻居出现在评分墙中（未核验的共网小服默认标为 unverified 陌生服）
  const fedPeers = typeof helpers.listFederationPeers === 'function' ? await helpers.listFederationPeers(env, cfg) : [];
  if (!st.servers[cfg.nodeId]) {
    st.servers[cfg.nodeId] = {
      nodeId: cfg.nodeId,
      name: String(env.CFW_NODE_NAME || cfg.nodeId),
      endpoint: normalizeUrl(env.CFW_PUBLIC_URL || ''),
      cores: cfg.cores,
      unitType: cfg.unitType,
      modules: cfg.modules,
      status: 'verified',
      verifiedStructure: true,
      warningReporters: {},
      warningCount: 0,
      sightingCount: 0,
      greenAttestations: { [cfg.nodeId]: { at: now, by: cfg.nodeId, note: 'self-authority' } },
      createdAt: now,
      updatedAt: now
    };
  }
  for (const p of fedPeers) {
    if (!p || !p.peerId) continue;
    if (!st.servers[p.peerId]) {
      // 已连上集群但未向大服申请结构核验的邻居：精确标为 unverified（陌生），集群仍维持正常转发意愿！
      st.servers[p.peerId] = {
        nodeId: p.peerId,
        name: p.label || p.peerId,
        endpoint: normalizeUrl(p.endpoint),
        cores: Number(p.cores) || 1,
        unitType: p.unitType || 'federated-peer',
        modules: Array.isArray(p.modules) ? p.modules : [],
        status: 'unverified',
        verifiedStructure: false,
        warningReporters: {},
        warningCount: 0,
        sightingCount: 0,
        greenAttestations: {},
        createdAt: p.addedAt || now,
        updatedAt: now
      };
    } else if (p.endpoint && !st.servers[p.peerId].endpoint) {
      st.servers[p.peerId].endpoint = normalizeUrl(p.endpoint);
    }
  }

  // 1) GET /trust/wall — 向周边连接用户公开本大服共网评分墙、核数、功能件与 30 天黑名单
  if (path === '/trust/wall' && request.method === 'GET') {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const allServers = Object.values(st.servers || {});
    const bigNodeCount = Math.max(1, allServers.filter(s => s && ((Number(s.cores) || 0) >= MIN_TRUST_WALL_CORES || (Array.isArray(s.modules) && s.modules.includes('trust-wall')))).length);
    const list = allServers
      .filter(s => {
        if (!s) return false;
        if (!q) return true;
        return String(s.name || '').toLowerCase().includes(q)
          || String(s.nodeId || '').toLowerCase().includes(q)
          || String(s.endpoint || '').toLowerCase().includes(q)
          || (Array.isArray(s.modules) && s.modules.some(m => String(m).toLowerCase().includes(q)));
      })
      .map(s => {
        const greens = Object.keys(s.greenAttestations || {});
        return {
          nodeId: s.nodeId,
          name: s.name || s.nodeId,
          endpoint: s.endpoint || '',
          cores: Number(s.cores) || 1,
          unitType: s.unitType || 'unknown',
          modules: Array.isArray(s.modules) ? s.modules : [],
          status: s.status || 'unverified',
          safetyGrade: computeSafetyGrade(s),
          trustScore: computeTrustScore(s),
          verifiedStructure: !!s.verifiedStructure,
          greenBy: greens,
          greenCount: greens.length,
          totalBigNodes: bigNodeCount,
          warningCount: Number(s.warningCount || 0),
          sightingCount: Number(s.sightingCount || 0),
          highRisk: s.status === 'high-risk' ? (s.highRisk || null) : null,
          updatedAt: s.updatedAt || now
        };
      })
      .sort((a, b) => b.trustScore - a.trustScore || b.cores - a.cores);

    return json({
      ok: true,
      authority: {
        nodeId: cfg.nodeId,
        cores: cfg.cores,
        unitType: cfg.unitType,
        modules: cfg.modules,
        minTrustWallCores: MIN_TRUST_WALL_CORES
      },
      blacklistTtlDays: 30,
      servers: list,
      blacklist: (st.blacklist || []).filter(b => b && Number(b.expiresAt || 0) > now),
      updatedAt: st.updatedAt || now
    }, 200);
  }

  // 2) POST /trust/sighting — 用户搜索或加入陌生（未核验）服务器时主动上报检索/加入情况
  if (path === '/trust/sighting' && request.method === 'POST') {
    const body = await request.json().catch(() => null);
    if (!body || (!body.endpoint && !body.nodeId)) {
      return json({ ok: false, error: 'endpoint or nodeId required' }, 400);
    }
    const id = keyForTarget(body.nodeId, body.endpoint);
    const normEp = normalizeUrl(body.endpoint);
    const blHit = (st.blacklist || []).find(b => matchBlacklistEntry(b, normEp, body.ip || '', id, now));
    if (blHit) {
      return json({ ok: true, blocked: true, status: 'high-risk', blacklist: blHit }, 200);
    }
    let rec = st.servers[id];
    if (!rec) {
      const info = classifyBlacklistTarget(normEp);
      rec = {
        nodeId: id,
        name: String(body.name || info.host || id).slice(0, 64),
        endpoint: normEp,
        cores: Math.max(1, Number(body.cores) || 1),
        unitType: String(body.unitType || 'unverified-peer').slice(0, 32),
        modules: Array.isArray(body.modules) ? body.modules.slice(0, 12) : [],
        status: 'unverified',
        verifiedStructure: false,
        warningReporters: {},
        warningCount: 0,
        sightingCount: 0,
        greenAttestations: {},
        createdAt: now,
        updatedAt: now
      };
      st.servers[id] = rec;
    }
    rec.sightingCount = Number(rec.sightingCount || 0) + 1;
    rec.updatedAt = now;
    st.sightings = (st.sightings || []).slice(-(MAX_SIGHTINGS_LOG - 1));
    st.sightings.push({
      nodeId: id,
      endpoint: normEp,
      action: body.action === 'join' ? 'join' : 'search',
      at: now
    });
    await saveTrustState(env, st);
    return json({
      ok: true,
      blocked: false,
      nodeId: id,
      status: rec.status,
      verifiedStructure: !!rec.verifiedStructure,
      sightingCount: rec.sightingCount
    }, 200);
  }

  // 3) POST /trust/report — 一般登录用户发布危险预警：仅触发降档（warning），绝不直接拉红！
  if (path === '/trust/report' && request.method === 'POST') {
    if (typeof helpers.requireSessionAuth === 'function') {
      const auth = await helpers.requireSessionAuth(request, env);
      if (auth.error) return auth.error;
      const body = await request.json().catch(() => null);
      if (!body || (!body.targetNodeId && !body.endpoint)) {
        return json({ ok: false, error: 'targetNodeId or endpoint required' }, 400);
      }
      const id = keyForTarget(body.targetNodeId, body.endpoint);
      const normEp = normalizeUrl(body.endpoint);
      const rec = st.servers[id] || (st.servers[id] = {
        nodeId: id,
        name: String(body.targetNodeId || classifyBlacklistTarget(normEp).host || id),
        endpoint: normEp,
        cores: 1,
        unitType: 'unknown',
        modules: [],
        status: 'unverified',
        verifiedStructure: false,
        warningReporters: {},
        warningCount: 0,
        sightingCount: 0,
        greenAttestations: {},
        createdAt: now,
        updatedAt: now
      });
      if (rec.status === 'high-risk') {
        return json({ ok: true, nodeId: id, status: 'high-risk', note: 'already high-risk blacklisted' }, 200);
      }
      const reporterKey = String(auth.session?.fp || auth.session?.code || 'anon');
      rec.warningReporters = rec.warningReporters || {};
      rec.warningReporters[reporterKey] = {
        at: now,
        reason: String(body.reason || '用户提交危险预警').slice(0, 160)
      };
      // 清理超过 7 天的过期预警投票
      const cutoff = now - 7 * 24 * 60 * 60 * 1000;
      for (const [rk, rv] of Object.entries(rec.warningReporters)) {
        if (!rv || Number(rv.at || 0) < cutoff) delete rec.warningReporters[rk];
      }
      rec.warningCount = Object.keys(rec.warningReporters).length;
      const threshold = Math.max(1, Number(env.CFW_WARN_THRESHOLD || DEFAULT_WARN_THRESHOLD));
      let downgraded = false;
      if (rec.warningCount >= threshold && rec.status !== 'warning') {
        rec.status = 'warning';
        downgraded = true;
      }
      rec.updatedAt = now;
      await saveTrustState(env, st);
      return json({
        ok: true,
        nodeId: id,
        status: rec.status,
        downgraded,
        warningCount: rec.warningCount,
        threshold,
        note: '普通用户预警仅触发降档与大服复检，不会直接签发高危红牌'
      }, 200);
    }
    return json({ ok: false, error: 'session auth unavailable' }, 503);
  }

  // 4) POST /admin/trust/register — 大服管理者登记/核验服务器结构（verified 或 newborn）
  if (path === '/admin/trust/register' && request.method === 'POST') {
    const authErr = helpers.requireExternalAdmin ? helpers.requireExternalAdmin(request, env) : json({ ok: false, error: 'admin guard missing' }, 503);
    if (authErr) return authErr;
    const body = await request.json().catch(() => null);
    if (!body || (!body.nodeId && !body.endpoint)) return json({ ok: false, error: 'nodeId or endpoint required' }, 400);
    const id = keyForTarget(body.nodeId, body.endpoint);
    const normEp = normalizeUrl(body.endpoint);
    const existing = st.servers[id];
    if (existing && existing.status === 'high-risk') {
      return json({ ok: false, error: 'high-risk server must be cleared via /admin/trust/verify-green' }, 409);
    }
    const status = body.status === 'newborn' ? 'newborn' : (body.status === 'unverified' ? 'unverified' : 'verified');
    const rec = Object.assign(existing || {
      warningReporters: {}, warningCount: 0, sightingCount: 0, greenAttestations: {}, createdAt: now
    }, {
      nodeId: id,
      name: String(body.name || id).slice(0, 64),
      endpoint: normEp || (existing && existing.endpoint) || '',
      cores: Math.max(1, Number(body.cores) || 1),
      unitType: String(body.unitType || 'cluster').slice(0, 32),
      modules: Array.isArray(body.modules) ? body.modules.slice(0, 16) : [],
      status,
      verifiedStructure: status !== 'unverified',
      updatedAt: now
    });
    if (status === 'verified') {
      rec.greenAttestations = rec.greenAttestations || {};
      rec.greenAttestations[cfg.nodeId] = { at: now, by: cfg.nodeId, note: 'structure-verified' };
    }
    st.servers[id] = rec;
    await saveTrustState(env, st);
    return json({ ok: true, server: rec }, 200);
  }

  // 5) POST /admin/trust/high-risk — 仅 >=10 核大服管理者签发高危：立即驱逐集群 + 30天 IP/DNS 黑名单 + 全网大服广播！
  if (path === '/admin/trust/high-risk' && request.method === 'POST') {
    const authErr = helpers.requireExternalAdmin ? helpers.requireExternalAdmin(request, env) : json({ ok: false, error: 'admin guard missing' }, 503);
    if (authErr) return authErr;
    const body = await request.json().catch(() => null);
    if (!body || (!body.targetNodeId && !body.endpoint)) {
      return json({ ok: false, error: 'targetNodeId or endpoint required' }, 400);
    }
    const alertId = 'hr:' + cfg.nodeId + ':' + now + ':' + Math.random().toString(36).slice(2, 8);
    const { record, blacklistEntry } = applyHighRiskLocal(st, {
      alertId,
      targetNodeId: body.targetNodeId,
      endpoint: body.endpoint,
      ip: body.ip || '',
      reason: body.reason || '大服核验确认高危违规',
      evidence: body.evidence || '',
      issuedBy: cfg.nodeId,
      now
    });
    await saveTrustState(env, st);

    // 立即将犯规服务器驱逐出本节点联邦集群
    let expelled = false;
    if (typeof helpers.expelFederationPeer === 'function') {
      expelled = await helpers.expelFederationPeer(env, cfg, record.nodeId, record.endpoint);
    }

    // 变红全网通报：立即向全部共网大服邻居广播 HIGH_RISK_ALERT
    const fedToken = String((env && (env.FEDERATION_TOKEN || env.ADMIN_RESET_TOKEN)) || '').trim();
    const broadcastResults = [];
    for (const peer of fedPeers) {
      if (!peer || !peer.enabled || !peer.endpoint || peer.peerId === record.nodeId) continue;
      try {
        const res = await fetchWithTimeout(peer.endpoint.replace(/\/+$/, '') + '/federation/trust-sync', {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-peer-from': cfg.nodeId,
            ...(fedToken ? { 'x-federation-token': fedToken } : {})
          },
          body: JSON.stringify({
            action: 'high-risk',
            alertId,
            targetNodeId: record.nodeId,
            endpoint: record.endpoint,
            ip: blacklistEntry.ip,
            reason: blacklistEntry.reason,
            evidence: record.highRisk.evidence,
            issuedBy: cfg.nodeId
          })
        }, 5000);
        broadcastResults.push({ peerId: peer.peerId, ok: res.ok, status: res.status });
      } catch (err) {
        broadcastResults.push({ peerId: peer.peerId, ok: false, error: String(err && err.message || err) });
      }
    }

    return json({
      ok: true,
      action: 'high-risk',
      expelled,
      blacklistEntry,
      broadcast: broadcastResults
    }, 200);
  }

  // 6) POST /admin/trust/verify-green — 转绿只能各大服独立复核逐个转！绝不自动传染把其他大服洗绿！
  if (path === '/admin/trust/verify-green' && request.method === 'POST') {
    const authErr = helpers.requireExternalAdmin ? helpers.requireExternalAdmin(request, env) : json({ ok: false, error: 'admin guard missing' }, 503);
    if (authErr) return authErr;
    const body = await request.json().catch(() => null);
    if (!body || (!body.targetNodeId && !body.endpoint)) {
      return json({ ok: false, error: 'targetNodeId or endpoint required' }, 400);
    }
    const id = keyForTarget(body.targetNodeId, body.endpoint);
    const rec = st.servers[id];
    if (!rec) return json({ ok: false, error: 'server not found on trust wall' }, 404);

    // 仅将本大服自己的评分墙视图转绿并签发本服的独立转绿背书
    rec.status = 'verified';
    rec.verifiedStructure = true;
    rec.warningReporters = {};
    rec.warningCount = 0;
    rec.greenAttestations = rec.greenAttestations || {};
    rec.greenAttestations[cfg.nodeId] = {
      at: now,
      by: cfg.nodeId,
      note: String(body.note || '本大服独立复核通过').slice(0, 160)
    };
    rec.updatedAt = now;
    // 解除本大服本地黑名单（其他大服的黑名单仍保持生效，直到它们各自独立复核！）
    st.blacklist = (st.blacklist || []).filter(b => b && b.nodeId !== id);
    await saveTrustState(env, st);

    // 仅同步「本服已独立转绿的进度背书」，不命令其他大服自动转绿
    const fedToken = String((env && (env.FEDERATION_TOKEN || env.ADMIN_RESET_TOKEN)) || '').trim();
    const notifiedPeers = [];
    for (const peer of fedPeers) {
      if (!peer || !peer.enabled || !peer.endpoint || peer.peerId === id) continue;
      try {
        const res = await fetchWithTimeout(peer.endpoint.replace(/\/+$/, '') + '/federation/trust-sync', {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-peer-from': cfg.nodeId,
            ...(fedToken ? { 'x-federation-token': fedToken } : {})
          },
          body: JSON.stringify({
            action: 'green-attestation',
            targetNodeId: id,
            endpoint: rec.endpoint,
            attestedBy: cfg.nodeId,
            note: rec.greenAttestations[cfg.nodeId].note
          })
        }, 5000);
        notifiedPeers.push({ peerId: peer.peerId, ok: res.ok, status: res.status });
      } catch (err) {
        notifiedPeers.push({ peerId: peer.peerId, ok: false, error: String(err && err.message || err) });
      }
    }

    return json({
      ok: true,
      action: 'verify-green',
      nodeId: id,
      status: rec.status,
      greenBy: Object.keys(rec.greenAttestations),
      notifiedPeers
    }, 200);
  }

  // 7) POST /federation/trust-sync — 联邦大服间同步路由：
  //    - action === 'high-risk'：立刻拉红 + 写入 30 天 IP/DNS 黑名单 + 驱逐出集群 + 续传邻居
  //    - action === 'green-attestation'：仅记录队友大服的复核背书进度，绝不自动把本服的 high-risk 改成 verified！
  if (path === '/federation/trust-sync' && request.method === 'POST') {
    const authErr = requireFederationAuth(request, env);
    if (authErr) return authErr;
    const body = await request.json().catch(() => null);
    if (!body || !body.action) return json({ ok: false, error: 'action required' }, 400);

    if (body.action === 'high-risk') {
      const alertId = String(body.alertId || '').trim();
      if (!alertId || (!body.targetNodeId && !body.endpoint)) {
        return json({ ok: false, error: 'alertId and targetNodeId/endpoint required' }, 400);
      }
      if (st.seenAlerts && st.seenAlerts[alertId]) {
        return json({ ok: true, duplicate: true, alertId }, 200);
      }
      const { record, blacklistEntry } = applyHighRiskLocal(st, {
        alertId,
        targetNodeId: body.targetNodeId,
        endpoint: body.endpoint,
        ip: body.ip || '',
        reason: body.reason || '联合网大服高危通报',
        evidence: body.evidence || '',
        issuedBy: body.issuedBy || request.headers.get('x-peer-from') || 'peer-authority',
        now
      });
      await saveTrustState(env, st);
      if (typeof helpers.expelFederationPeer === 'function') {
        await helpers.expelFederationPeer(env, cfg, record.nodeId, record.endpoint);
      }
      return json({ ok: true, applied: 'high-risk', nodeId: record.nodeId, blacklistEntry }, 200);
    }

    if (body.action === 'green-attestation') {
      const id = keyForTarget(body.targetNodeId, body.endpoint);
      const attestedBy = String(body.attestedBy || request.headers.get('x-peer-from') || '').trim();
      if (!id || !attestedBy) return json({ ok: false, error: 'targetNodeId and attestedBy required' }, 400);
      const rec = st.servers[id];
      if (!rec) return json({ ok: true, ignored: true, reason: 'unknown target locally' }, 200);
      rec.greenAttestations = rec.greenAttestations || {};
      rec.greenAttestations[attestedBy] = {
        at: now,
        by: attestedBy,
        note: String(body.note || '队友大服独立复核通过').slice(0, 160)
      };
      // 铁律：收到队友转绿背书绝不自动改写本大服的 high-risk 状态！
      rec.updatedAt = now;
      await saveTrustState(env, st);
      return json({
        ok: true,
        applied: 'green-attestation-only',
        nodeId: id,
        localStatusUnchanged: rec.status,
        greenBy: Object.keys(rec.greenAttestations)
      }, 200);
    }

    return json({ ok: false, error: 'unknown trust-sync action' }, 400);
  }

  return json({ ok: false, error: 'unknown trust-wall route', path }, 404);
}
