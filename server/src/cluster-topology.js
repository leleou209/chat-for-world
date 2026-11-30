// chat for world · 多核服务器（集群大服）可调图拓扑、同级隔离与严格逻辑树优先算路引擎
//
// 核心原则（严格区分「多核服务器（集群大服）」与外部「服务器集群」）：
// 1. 多核服务器由单一运营者的 1 个 Center 控制面 + N 个内部子核（root / hub / leaf）组成，内部不存在「友邻（peer）」；
// 2. 支持固定数个核共同担当区域关键骨干核（root / hub），地区小核（leaf）就近挂载在区域骨干核下；
// 3. 【硬铁律 · 同级子核互不直连 & 逻辑分支树优先服从】：
//    子核之间仅有父子与同级关系，同级子核绝不私自直连（allowLeafShortcut: false，杜绝内容串流）；
//    只要存在逻辑分支树（parentRank 树边 + 骨干核间显式边），跨核转发一律通过主干共用高速路（Root/Hub）严格遵循树逻辑；
// 4. 双链路调度：每个核支持 publicEndpoint（用户就近公网入口）与 internalEndpoint（阿里云内网/BGP 高速专线），
//    跨核转发默认优先走 internalEndpoint，失败时自动降级到同一跳的 publicEndpoint（绝不破坏拓扑跳序）。

export const NODE_TIERS = new Set(['root', 'hub', 'leaf']);
export const NODE_KINDS = new Set(['local', 'remote']);
export const EDGE_KINDS = new Set([
  'tree',
  'backbone',
  'vpc-internal',
  'bgp-express',
  'regional-fast',
  'direct-public',
  'fallback',
  'override'
]);

const DEFAULT_EDGE_WEIGHTS = Object.freeze({
  'vpc-internal': 10,
  'regional-fast': 15,
  'tree': 20,
  'bgp-express': 25,
  'backbone': 30,
  'override': 35,
  'direct-public': 120,
  'fallback': 200
});

export function defaultTopologyPolicy() {
  return {
    mode: 'tree-first',        // 'tree-first'（逻辑树优先，默认） | 'weighted-graph'（全图加权最短路）
    strictTopology: true,      // 严格服从拓扑图：绝不私自发明未声明的直连抄近道
    allowLeafShortcut: false,  // 禁止叶核↔叶核绕过关键骨干核私自直连
    preferInternalLink: true   // 跨核优先走 internalEndpoint（内网/BGP），不通再退 publicEndpoint
  };
}

export function emptyTopologyState() {
  return {
    version: 1,
    policy: defaultTopologyPolicy(),
    nodes: {}, // String(rank) -> TopologyNode
    edges: [], // Array<TopologyEdge>
    updatedAt: Date.now()
  };
}

export function normalizeEndpoint(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

export function normalizePolicy(input, prev = defaultTopologyPolicy()) {
  const base = { ...defaultTopologyPolicy(), ...(prev || {}) };
  if (!input || typeof input !== 'object') return base;
  if (input.mode === 'tree-first' || input.mode === 'weighted-graph') base.mode = input.mode;
  if (typeof input.strictTopology === 'boolean') base.strictTopology = input.strictTopology;
  if (typeof input.allowLeafShortcut === 'boolean') base.allowLeafShortcut = input.allowLeafShortcut;
  if (typeof input.preferInternalLink === 'boolean') base.preferInternalLink = input.preferInternalLink;
  return base;
}

export function normalizeNode(input, existing = null) {
  const rank = Number(input && input.rank !== undefined ? input.rank : (existing && existing.rank));
  if (!Number.isInteger(rank) || rank < 1) {
    throw new Error('rank must be a positive integer');
  }
  const base = existing ? { ...existing } : {
    rank,
    nodeId: `core-${rank}`,
    label: `核 #${rank}`,
    kind: 'local',
    tier: rank === 1 ? 'root' : 'leaf',
    region: 'default',
    parentRank: null,
    publicEndpoint: '',
    internalEndpoint: '',
    workerSecret: '',
    modules: [],
    status: 'active',
    x: null,
    y: null,
    health: null,
    createdAt: Date.now()
  };

  if (input && input.nodeId !== undefined) {
    const id = String(input.nodeId || '').trim().slice(0, 64);
    if (id) base.nodeId = id;
  }
  if (input && input.label !== undefined) {
    base.label = String(input.label || '').trim().slice(0, 64) || base.nodeId;
  }
  if (input && input.kind !== undefined) {
    const k = String(input.kind).trim().toLowerCase();
    if (!NODE_KINDS.has(k)) throw new Error('kind must be local or remote');
    base.kind = k;
  }
  if (input && input.tier !== undefined) {
    const t = String(input.tier).trim().toLowerCase();
    if (!NODE_TIERS.has(t)) throw new Error('tier must be root, hub, or leaf');
    base.tier = t;
  }
  if (input && input.region !== undefined) {
    base.region = String(input.region || 'default').trim().toLowerCase().slice(0, 32) || 'default';
  }
  if (input && input.parentRank !== undefined) {
    if (input.parentRank === null || input.parentRank === '' || input.parentRank === 0) {
      base.parentRank = null;
    } else {
      const p = Number(input.parentRank);
      if (!Number.isInteger(p) || p < 1) throw new Error('parentRank must be null or a positive integer');
      if (p === rank) throw new Error('parentRank cannot equal self rank');
      base.parentRank = p;
    }
  }
  if (input && input.publicEndpoint !== undefined) {
    const raw = String(input.publicEndpoint || '').trim();
    if (raw && !/^https?:\/\//i.test(raw)) throw new Error('publicEndpoint must start with http:// or https://');
    base.publicEndpoint = normalizeEndpoint(raw);
  }
  if (input && input.internalEndpoint !== undefined) {
    const raw = String(input.internalEndpoint || '').trim();
    if (raw && !/^https?:\/\//i.test(raw)) throw new Error('internalEndpoint must start with http:// or https://');
    base.internalEndpoint = normalizeEndpoint(raw);
  }
  if (input && input.workerSecret !== undefined) {
    base.workerSecret = String(input.workerSecret || '').trim().slice(0, 128);
  }
  if (input && Array.isArray(input.modules)) {
    base.modules = [...new Set(input.modules.map(m => String(m || '').trim().toLowerCase()).filter(Boolean))];
  }
  if (input && input.status !== undefined) {
    const st = String(input.status).trim().toLowerCase();
    if (['active', 'sealed', 'full'].includes(st)) base.status = st;
  }
  if (input && Number.isFinite(Number(input.x))) base.x = Math.round(Number(input.x));
  if (input && Number.isFinite(Number(input.y))) base.y = Math.round(Number(input.y));
  if (input && input.health && typeof input.health === 'object') base.health = { ...input.health };

  // 远程核必须有至少一个可达地址
  if (base.kind === 'remote' && !base.publicEndpoint && !base.internalEndpoint) {
    throw new Error('remote node requires publicEndpoint or internalEndpoint');
  }
  base.updatedAt = Date.now();
  return base;
}

export function normalizeEdge(input) {
  const from = Number(input && input.from);
  const to = Number(input && input.to);
  if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1) {
    throw new Error('edge from/to must be positive integers');
  }
  if (from === to) throw new Error('edge cannot connect a node to itself');
  const kind = String(input && input.kind || 'backbone').trim().toLowerCase();
  if (!EDGE_KINDS.has(kind)) throw new Error(`unsupported edge kind: ${kind}`);
  const rawWeight = input && input.weight !== undefined ? Number(input.weight) : DEFAULT_EDGE_WEIGHTS[kind];
  const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? Math.min(100000, Math.round(rawWeight)) : DEFAULT_EDGE_WEIGHTS[kind];
  const bidirectional = input && input.bidirectional !== undefined ? !!input.bidirectional : true;
  const enabled = input && input.enabled !== undefined ? !!input.enabled : true;
  const label = String(input && input.label || '').trim().slice(0, 64);
  return {
    id: `${from}->${to}`,
    from,
    to,
    kind,
    weight,
    bidirectional,
    enabled,
    label,
    updatedAt: Date.now()
  };
}

export function ensureTopologyWithMembers(topologyInput, members = []) {
  const st = topologyInput && typeof topologyInput === 'object'
    ? {
        version: Number(topologyInput.version || 1),
        policy: normalizePolicy(topologyInput.policy),
        nodes: { ...(topologyInput.nodes || {}) },
        edges: Array.isArray(topologyInput.edges) ? topologyInput.edges.map(e => ({ ...e })) : [],
        updatedAt: Number(topologyInput.updatedAt || Date.now())
      }
    : emptyTopologyState();

  for (const m of members || []) {
    if (!m || !Number.isInteger(m.rank) || m.rank < 1) continue;
    const key = String(m.rank);
    if (!st.nodes[key]) {
      st.nodes[key] = {
        rank: m.rank,
        nodeId: `core-${m.rank}`,
        label: m.rank === 1 ? '主核 #1' : `核 #${m.rank}`,
        kind: 'local',
        tier: m.rank === 1 ? 'root' : 'leaf',
        region: 'default',
        parentRank: m.rank === 1 ? null : (st.nodes['1'] || members.some(x => x.rank === 1) ? 1 : null),
        publicEndpoint: '',
        internalEndpoint: '',
        workerSecret: '',
        modules: [],
        status: m.status || 'active',
        x: null,
        y: null,
        health: null,
        createdAt: m.createdAt || Date.now(),
        updatedAt: Date.now()
      };
    } else {
      st.nodes[key] = { ...st.nodes[key], status: m.status || st.nodes[key].status || 'active' };
    }
  }
  return st;
}

export function isBackboneTier(tier) {
  return tier === 'root' || tier === 'hub';
}

/**
 * 检测 parentRank 是否成环（逻辑树绝不允许环路）。
 */
export function detectParentCycle(nodesMap, startRank, proposedParentRank) {
  if (!proposedParentRank) return false;
  let cur = Number(proposedParentRank);
  const seen = new Set([Number(startRank)]);
  let guard = 0;
  while (Number.isInteger(cur) && cur >= 1 && guard < 256) {
    if (seen.has(cur)) return true;
    seen.add(cur);
    const n = nodesMap[String(cur)];
    if (!n || !n.parentRank) break;
    cur = Number(n.parentRank);
    guard++;
  }
  return false;
}

/**
 * 构建邻接表。
 * phase = 'tree-backbone'：只收录
 *   1) 节点 parentRank 构成的逻辑分支树边（双向，child ↔ parent）；
 *   2) 显式声明在 edges 里、且连接骨干核（root/hub ↔ root/hub）的启用边，或 kind==='tree' 的边。
 * phase = 'full-declared'：收录所有管理员显式声明的启用边 + 树边；
 *   当 allowLeafShortcut === false 时，过滤掉非 override 的 leaf ↔ leaf 直连边。
 */
function buildAdjacency(topology, phase, { excludeRanks = new Set(), excludeEdges = new Set() } = {}) {
  const nodes = (topology && topology.nodes) || {};
  const policy = normalizePolicy(topology && topology.policy);
  const adj = new Map();
  const ensure = r => {
    if (!adj.has(r)) adj.set(r, []);
    return adj.get(r);
  };
  const addDir = (u, v, meta) => {
    if (u === v) return;
    if (excludeRanks.has(u) || excludeRanks.has(v)) return;
    if (excludeEdges.has(`${u}->${v}`)) return;
    const list = ensure(u);
    const existing = list.find(e => e.to === v && e.kind === meta.kind);
    if (!existing || meta.weight < existing.weight) {
      if (existing) {
        existing.weight = meta.weight;
        existing.label = meta.label;
      } else {
        list.push({ to: v, ...meta });
      }
    }
  };

  // 1. 逻辑分支树边（由节点 parentRank 产生）
  for (const rawNode of Object.values(nodes)) {
    if (!rawNode || !Number.isInteger(rawNode.rank)) continue;
    const child = rawNode.rank;
    const parent = Number(rawNode.parentRank);
    if (!Number.isInteger(parent) || parent < 1 || !nodes[String(parent)]) continue;
    // 检查是否有显式边覆盖这条树边的权重/启用态
    const custom = (topology.edges || []).find(
      e => e && ((e.from === child && e.to === parent) || (e.bidirectional !== false && e.from === parent && e.to === child))
    );
    if (custom && custom.enabled === false) continue;
    const weight = custom ? Number(custom.weight || 20) : DEFAULT_EDGE_WEIGHTS.tree;
    const kind = custom ? custom.kind : 'tree';
    const label = custom ? (custom.label || 'tree') : 'tree';
    addDir(child, parent, { weight, kind, label, source: 'tree' });
    addDir(parent, child, { weight, kind, label, source: 'tree' });
  }

  // 2. 显式声明边
  for (const edge of topology.edges || []) {
    if (!edge || edge.enabled === false) continue;
    const u = Number(edge.from);
    const v = Number(edge.to);
    const nu = nodes[String(u)];
    const nv = nodes[String(v)];
    if (!nu || !nv) continue;

    const bothBackbone = isBackboneTier(nu.tier) && isBackboneTier(nv.tier);
    const bothLeaf = nu.tier === 'leaf' && nv.tier === 'leaf';
    const isTreeKind = edge.kind === 'tree';

    if (phase === 'tree-backbone') {
      // 逻辑树优先阶段：只允许树边 + 关键骨干核（root/hub）之间的直连边！
      // 绝不允许叶核私自跨过关键核抄近道。
      if (!bothBackbone && !isTreeKind) continue;
    } else {
      // 全声明图回退阶段：若禁止叶核直连，仍屏蔽非 override 的 leaf ↔ leaf 边
      if (bothLeaf && !policy.allowLeafShortcut && edge.kind !== 'override') continue;
    }

    const weight = Number(edge.weight) || DEFAULT_EDGE_WEIGHTS[edge.kind] || 30;
    const meta = { weight, kind: edge.kind || 'backbone', label: edge.label || edge.kind || 'backbone', source: bothBackbone ? 'backbone' : 'declared-edge' };
    addDir(u, v, meta);
    if (edge.bidirectional !== false) {
      addDir(v, u, meta);
    }
  }
  return adj;
}

function dijkstra(adj, startRank, targetRank) {
  const dist = new Map();
  const prev = new Map();
  const visited = new Set();
  dist.set(startRank, 0);

  while (true) {
    let u = null;
    let best = Infinity;
    for (const [node, d] of dist.entries()) {
      if (!visited.has(node) && d < best) {
        best = d;
        u = node;
      }
    }
    if (u === null) break;
    if (u === targetRank) break;
    visited.add(u);
    const neighbors = adj.get(u) || [];
    for (const edge of neighbors) {
      if (visited.has(edge.to)) continue;
      const alt = best + edge.weight;
      const cur = dist.has(edge.to) ? dist.get(edge.to) : Infinity;
      // 权重相同时按较小 rank 稳定打破平局，保证算路完全确定性
      if (alt < cur || (alt === cur && prev.has(edge.to) && u < prev.get(edge.to).from)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { from: u, edge });
      }
    }
  }

  if (!dist.has(targetRank)) return null;
  const path = [];
  const hops = [];
  let cur = targetRank;
  while (cur !== startRank) {
    path.unshift(cur);
    const step = prev.get(cur);
    if (!step) return null;
    hops.unshift({
      from: step.from,
      to: cur,
      kind: step.edge.kind,
      weight: step.edge.weight,
      source: step.edge.source,
      label: step.edge.label
    });
    cur = step.from;
  }
  path.unshift(startRank);
  return { path, hops, totalWeight: dist.get(targetRank) };
}

/**
 * 计算集群内部从 fromRank 到 toRank 的权威路由路径。
 * 严格落实「逻辑分支树优先服从」原则：
 * - 当 policy.mode === 'tree-first' 时，优先在（逻辑树 parentRank + 关键骨干核连边）上算路；
 *   只要树/骨干路径连通，就强制按该路径执行（哪怕两叶核物理极近也绝不私自直连）！
 * - 只有当树/骨干路径不连通时，才回退到其他管理员显式声明的启用边；
 * - 若仍不可达且 strictTopology === true，返回不可达错误，绝不越权直连。
 */
export function computeClusterRoute(topology, fromRankInput, toRankInput, opts = {}) {
  const fromRank = Number(fromRankInput);
  const toRank = Number(toRankInput);
  const nodes = (topology && topology.nodes) || {};
  const policy = normalizePolicy(topology && topology.policy);

  if (!Number.isInteger(fromRank) || fromRank < 1 || !Number.isInteger(toRank) || toRank < 1) {
    return { ok: false, error: 'invalid rank', fromRank, toRank };
  }
  if (!nodes[String(fromRank)] || !nodes[String(toRank)]) {
    return { ok: false, error: 'unknown rank in topology', fromRank, toRank };
  }
  if (fromRank === toRank) {
    return {
      ok: true,
      fromRank,
      toRank,
      path: [fromRank],
      hops: [],
      nextHopRank: fromRank,
      totalWeight: 0,
      enforcedBy: 'local-self'
    };
  }

  const excludeRanks = new Set(opts.excludeRanks || []);
  const excludeEdges = new Set(opts.excludeEdges || []);

  // 判断当前拓扑是否存在逻辑树结构（有节点挂了 parentRank 或存在骨干/树边）
  const hasLogicalTree = Object.values(nodes).some(n => n && Number.isInteger(n.parentRank) && n.parentRank >= 1);

  if (policy.mode === 'tree-first' && hasLogicalTree) {
    const treeAdj = buildAdjacency(topology, 'tree-backbone', { excludeRanks, excludeEdges });
    const treeRes = dijkstra(treeAdj, fromRank, toRank);
    if (treeRes) {
      return {
        ok: true,
        fromRank,
        toRank,
        path: treeRes.path,
        hops: treeRes.hops,
        nextHopRank: treeRes.path[1],
        totalWeight: treeRes.totalWeight,
        enforcedBy: 'strict-logical-tree'
      };
    }
  }

  const declaredAdj = buildAdjacency(topology, 'full-declared', { excludeRanks, excludeEdges });
  const declaredRes = dijkstra(declaredAdj, fromRank, toRank);
  if (declaredRes) {
    return {
      ok: true,
      fromRank,
      toRank,
      path: declaredRes.path,
      hops: declaredRes.hops,
      nextHopRank: declaredRes.path[1],
      totalWeight: declaredRes.totalWeight,
      enforcedBy: policy.mode === 'tree-first' ? 'declared-fallback-graph' : 'weighted-graph'
    };
  }

  if (policy.strictTopology) {
    return {
      ok: false,
      error: 'no-topology-path',
      reason: 'strict topology policy forbids undeclared direct shortcut',
      fromRank,
      toRank
    };
  }

  return {
    ok: true,
    fromRank,
    toRank,
    path: [fromRank, toRank],
    hops: [{ from: fromRank, to: toRank, kind: 'direct-public', weight: DEFAULT_EDGE_WEIGHTS['direct-public'], source: 'relaxed-direct', label: 'direct' }],
    nextHopRank: toRank,
    totalWeight: DEFAULT_EDGE_WEIGHTS['direct-public'],
    enforcedBy: 'relaxed-direct'
  };
}

/**
 * 为指定节点生成完整的下一跳路由表（下发给远程子核热生效，子核无需维护全局编辑权限）。
 */
export function compileNextHopTable(topology, selfRank) {
  const nodes = (topology && topology.nodes) || {};
  const policy = normalizePolicy(topology && topology.policy);
  const routes = {};
  const peers = {};

  for (const n of Object.values(nodes)) {
    if (!n || !Number.isInteger(n.rank)) continue;
    peers[String(n.rank)] = {
      rank: n.rank,
      nodeId: n.nodeId,
      label: n.label,
      kind: n.rank === Number(selfRank) ? 'local' : 'remote',
      tier: n.tier,
      region: n.region,
      parentRank: n.parentRank || null,
      publicEndpoint: n.publicEndpoint || '',
      internalEndpoint: n.internalEndpoint || '',
      status: n.status || 'active'
    };
    if (n.rank === Number(selfRank)) continue;
    const res = computeClusterRoute(topology, selfRank, n.rank);
    if (res.ok) {
      routes[String(n.rank)] = {
        targetRank: n.rank,
        nextHopRank: res.nextHopRank,
        path: res.path,
        totalWeight: res.totalWeight,
        enforcedBy: res.enforcedBy
      };
    }
  }

  return {
    selfRank: Number(selfRank),
    version: Number(topology && topology.version || 1),
    policy,
    routes,
    peers,
    compiledAt: Date.now()
  };
}

/**
 * 选出跨核跳转时的候选 URL 列表：优先 internalEndpoint（阿里云内网/BGP专线），其次 publicEndpoint。
 */
export function resolveHopUrls(node, policy = defaultTopologyPolicy()) {
  if (!node) return [];
  const internal = normalizeEndpoint(node.internalEndpoint);
  const pub = normalizeEndpoint(node.publicEndpoint);
  const out = [];
  if (policy.preferInternalLink !== false) {
    if (internal) out.push({ channel: 'internal', url: internal });
    if (pub && pub !== internal) out.push({ channel: 'public', url: pub });
  } else {
    if (pub) out.push({ channel: 'public', url: pub });
    if (internal && internal !== pub) out.push({ channel: 'internal', url: internal });
  }
  return out;
}

/**
 * 计算集群服务器对外公开的结构脱敏摘要（绝不泄露 workerSecret 或内网敏感凭证）。
 */
export function sanitizeTopologyForView(topology, { includeSecrets = false } = {}) {
  const nodes = {};
  for (const [k, n] of Object.entries((topology && topology.nodes) || {})) {
    if (!n) continue;
    const copy = { ...n };
    if (!includeSecrets) {
      copy.hasCustomSecret = !!copy.workerSecret;
      delete copy.workerSecret;
    }
    nodes[k] = copy;
  }
  return {
    version: Number(topology && topology.version || 1),
    policy: normalizePolicy(topology && topology.policy),
    nodes,
    edges: Array.isArray(topology && topology.edges) ? topology.edges.map(e => ({ ...e })) : [],
    updatedAt: Number(topology && topology.updatedAt || Date.now())
  };
}

/**
 * 计算多核大服双口径核数：
 * - 上指：本机真实通量核数（localCores）
 * - 下指：集群服务器纳管的独立活跃核总数（含健康远程子核 + 本地活跃核）
 */
export function summarizeClusterCapacity(topology, localDeclaredCores = 1) {
  const nodes = Object.values((topology && topology.nodes) || {});
  let localSubCores = 0;
  let remoteTotal = 0;
  let remoteHealthy = 0;
  let rootCount = 0;
  let hubCount = 0;
  let leafCount = 0;
  const regions = new Set();

  for (const n of nodes) {
    if (!n) continue;
    if (n.region) regions.add(n.region);
    if (n.tier === 'root') rootCount++;
    else if (n.tier === 'hub') hubCount++;
    else leafCount++;
    if (n.kind === 'remote') {
      remoteTotal++;
      if (!n.health || n.health.ok !== false) remoteHealthy++;
    } else if (n.status !== 'sealed') {
      localSubCores++;
    }
  }

  const managedCores = localSubCores + remoteHealthy;
  const effectiveCores = Math.max(Number(localDeclaredCores) || 1, managedCores);
  return {
    localDeclaredCores: Number(localDeclaredCores) || 1,
    localSubCores,
    remoteTotal,
    remoteHealthy,
    managedCores,
    effectiveCores,
    rootCount,
    hubCount,
    leafCount,
    regions: [...regions],
    bigNodeEligible: effectiveCores >= 10,
    qualificationBasis: (Number(localDeclaredCores) || 1) >= 10
      ? (managedCores >= 10 ? 'dual-qualified' : 'vertical-high-throughput')
      : (managedCores >= 10 ? 'horizontal-cluster-cores' : 'below-threshold')
  };
}

/**
 * 校验多核服务器内部「同级子核互不直连」铁律：
 * 检查 topology.nodes 与 topology.edges 在当前 policy 下的合规性；
 * 当 allowLeafShortcut === false 时，标记所有启用的非 override leaf↔leaf 边（算路引擎会自动屏蔽之）。
 */
export function validateNoSiblingInterconnect(topology) {
  const nodes = (topology && topology.nodes) || {};
  const edges = Array.isArray(topology && topology.edges) ? topology.edges : [];
  const policy = normalizePolicy(topology && topology.policy);
  const allowLeafShortcut = !!policy.allowLeafShortcut;
  const directLeafEdges = [];
  const violations = [];

  for (const edge of edges) {
    if (!edge || edge.enabled === false) continue;
    const from = Number(edge.from);
    const to = Number(edge.to);
    const nu = nodes[String(from)];
    const nv = nodes[String(to)];
    if (!nu || !nv) continue;
    if (nu.tier === 'leaf' && nv.tier === 'leaf') {
      const kind = String(edge.kind || 'backbone');
      directLeafEdges.push({ from, to, kind });
      if (!allowLeafShortcut && kind !== 'override') {
        violations.push(
          `检测到启用的同级叶核直连边 #${from}↔#${to}（${kind}），当前策略 allowLeafShortcut=false 已由算路引擎强制屏蔽，跨核流量将走主干共用高速路`
        );
      }
    }
  }

  if (allowLeafShortcut) {
    violations.push('当前策略 allowLeafShortcut=true 允许同级叶核直连，存在同级子核内容串流风险，建议保持 false');
  }

  return {
    ok: !allowLeafShortcut && violations.length === 0,
    allowLeafShortcut,
    directLeafEdges,
    violations
  };
}

/**
 * Level 1 受保护系统件 `cluster-topology` 软停用前的干跑影响分析（Dry-Run Impact Engine）。
 * 停用仅暂停跨核骨干共用高速路转发，完整保留 AdminDO 中的拓扑图谱与挂载快照，随时可一键恢复。
 */
export function computeTopologyDisableImpact(topology, localDeclaredCores = 1) {
  const nodesMap = (topology && topology.nodes) || {};
  const nodesList = Object.values(nodesMap).filter(Boolean);
  const edgesList = Array.isArray(topology && topology.edges) ? topology.edges : [];

  let localNodes = 0;
  let remoteNodes = 0;
  let remoteHealthy = 0;
  let treeEdges = 0;
  const orphanedLeafRanks = [];

  for (const n of nodesList) {
    if (n.kind === 'remote') {
      remoteNodes++;
      if (!n.health || n.health.ok !== false) remoteHealthy++;
    } else {
      localNodes++;
    }
    if (Number.isInteger(Number(n.parentRank)) && Number(n.parentRank) >= 1) {
      treeEdges++;
    }
    if (n.kind === 'remote' || n.tier !== 'root') {
      if (Number.isInteger(Number(n.rank))) orphanedLeafRanks.push(Number(n.rank));
    }
  }
  orphanedLeafRanks.sort((a, b) => a - b);

  const totalNodes = nodesList.length;
  const backboneEdges = edgesList.filter(e => e && e.enabled !== false).length;
  const cap = summarizeClusterCapacity(topology, localDeclaredCores);
  const currentEffectiveCores = cap.effectiveCores;
  const afterDisableEffectiveCores = Number(localDeclaredCores) || 1;
  const losesBigServerQualification = currentEffectiveCores >= 10 && afterDisableEffectiveCores < 10;

  const warnings = [];
  if (remoteNodes > 0) {
    warnings.push(`停用后将暂停 ${remoteNodes} 个远程子核（其中健康 ${remoteHealthy} 个）的跨核骨干共用高速路转发`);
  } else if (orphanedLeafRanks.length > 0) {
    warnings.push(`停用后将暂停 ${orphanedLeafRanks.length} 个非主干子核的跨核拓扑编排，仅保留本机直连分片`);
  }
  warnings.push(
    `拓扑图谱与节点挂载快照（${totalNodes} 节点 / ${treeEdges} 条树边 / ${backboneEdges} 条骨干边）将保留在 AdminDO，重新启用后立即恢复`
  );
  if (losesBigServerQualification) {
    warnings.push(
      `警告：有效核数将从 ${currentEffectiveCores} 核降至 ${afterDisableEffectiveCores} 核，可能丧失 ≥10 核大服评分墙资格！`
    );
  }

  return {
    severity: (remoteNodes > 0 || losesBigServerQualification) ? 'high' : 'medium',
    preservesSnapshot: true,
    metrics: {
      totalNodes,
      localNodes,
      remoteNodes,
      remoteHealthy,
      treeEdges,
      backboneEdges,
      orphanedLeafRanks,
      currentEffectiveCores,
      afterDisableEffectiveCores,
      losesBigServerQualification
    },
    warnings
  };
}
