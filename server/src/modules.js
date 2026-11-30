// chat for world · 微服务器本体插槽、内置网络能力与 Level 1 系统件开关注册表
//
// 严格术语边界：
// - 多核服务器（集群大服）：单一运营者的 1 Center + N 子核（root/hub/leaf），内部无友邻（peer），
//   同级子核互不直连（allowLeafShortcut: false），跨核统一走骨干共用高速路（cluster-topology / cluster-runtime）。
// - 服务器集群：多个独立服务器（单核服 + 作为统一外联实体的多核大服）通过 Center 边界出口互联，
//   1v1 友邻（peer）与多上联大服（upstream，Valley-Free 无中转铁律）仅存在于此（federation）。
//
// 本体挂载原则：
// - CFW_ROLE=worker   → 多核服务器内部纯子核运作器（严禁 center / trust-wall / federation，/admin/* 与 /federation/* 全部 404）
// - CFW_ROLE=center   → 独立服务器或多核大服中心控制面（默认内置 center 与 federation 1v1 友邻/服务器集群能力，可用 CFW_FEDERATION=0 关闭）
// - CFW_MODULES=...   → 显式指定外挂块（如 center,federation,trust-wall）

export const MIN_TRUST_WALL_CORES = 10;
export const SYSTEM_MOD_IDS = Object.freeze(['cluster-topology', 'server-cluster', 'trust-wall']);

const memSystemOverrides = new WeakMap(); // env -> { overrides: Record<string, boolean>, updatedAt: number }

function normalizeSystemOverrides(raw) {
  const overrides = {};
  if (raw && raw.overrides && typeof raw.overrides === 'object') {
    for (const id of SYSTEM_MOD_IDS) {
      if (typeof raw.overrides[id] === 'boolean') {
        overrides[id] = raw.overrides[id];
      }
    }
  }
  return {
    overrides,
    updatedAt: Number(raw && raw.updatedAt) || 0
  };
}

export async function getSystemModOverrides(env) {
  const hasEnvObj = !!(env && typeof env === 'object');
  const fallback = (hasEnvObj && memSystemOverrides.get(env)) || { overrides: {}, updatedAt: 0 };
  if (hasEnvObj && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
    try {
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      const res = await admin.fetch(new Request('https://internal/admin/plugin/state?ns=system-mods', {
        method: 'GET',
        headers: { 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') }
      }));
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.ok && data.state && typeof data.state === 'object') {
        const normalized = normalizeSystemOverrides(data.state);
        memSystemOverrides.set(env, normalized);
        return normalized;
      }
    } catch { /* fallback to memSystemOverrides */ }
  }
  const normalizedFallback = normalizeSystemOverrides(fallback);
  if (hasEnvObj) memSystemOverrides.set(env, normalizedFallback);
  return normalizedFallback;
}

export async function setSystemModOverride(env, modId, enabled) {
  const id = String(modId || '').trim().toLowerCase();
  if (!SYSTEM_MOD_IDS.includes(id)) {
    throw new Error(`unsupported system mod id: ${modId}`);
  }
  const current = await getSystemModOverrides(env);
  const next = {
    overrides: { ...current.overrides, [id]: !!enabled },
    updatedAt: Date.now()
  };
  if (env && typeof env === 'object') {
    memSystemOverrides.set(env, next);
    if (env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
      try {
        const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
        await admin.fetch(new Request('https://internal/admin/plugin/state', {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '')
          },
          body: JSON.stringify({ ns: 'system-mods', state: next })
        }));
      } catch { /* non-fatal in ephemeral tests */ }
    }
  }
  return next;
}

export async function isSystemModEnabled(env, modId) {
  const id = String(modId || '').trim().toLowerCase();
  const cfg = parseNodeConfig(env);
  if (id === 'server-cluster') {
    if (cfg.role === 'worker' || String((env && env.CFW_FEDERATION) || '').trim() === '0' || !cfg.modules.includes('federation')) {
      return false;
    }
    const { overrides } = await getSystemModOverrides(env);
    return overrides['server-cluster'] !== false;
  }
  if (id === 'trust-wall') {
    if (!cfg.modules.includes('trust-wall')) return false;
    const { overrides } = await getSystemModOverrides(env);
    return overrides['trust-wall'] !== false;
  }
  if (id === 'cluster-topology') {
    const { overrides } = await getSystemModOverrides(env);
    return overrides['cluster-topology'] !== false;
  }
  return true;
}

function inferNodeCores(env = {}, unitType = '') {
  const explicit = Number(env.CFW_CORES);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  const initCores = Number(env.CFW_INIT_CORES);
  if (Number.isInteger(initCores) && initCores > 0) return initCores;
  const m = String(unitType || '').match(/(\d+)\s*core/i);
  if (m) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) return n;
  }
  if (String(unitType || '').toLowerCase() === 'cf-cluster') return MIN_TRUST_WALL_CORES;
  return 1;
}

export function parseNodeConfig(env = {}) {
  const roleRaw = String(env.CFW_ROLE || 'center').trim().toLowerCase();
  const role = roleRaw === 'worker' ? 'worker' : 'center';
  const unitType = String(env.CFW_UNIT_TYPE || (role === 'worker' ? 'worker' : 'cluster')).trim();
  const cores = inferNodeCores(env, unitType);
  const explicit = String(env.CFW_MODULES || '').trim();
  const set = new Set();
  if (explicit) {
    for (const item of explicit.split(',')) {
      const name = item.trim().toLowerCase();
      if (name) set.add(name);
    }
  } else if (role === 'center') {
    set.add('center');
  }
  // 1v1 友邻与多上联服务器集群路由已晋升为独立服 / Center 核内置基础能力（静默孤岛零开销，CFW_FEDERATION=0 可显式关闭）
  const fedFlag = String(env.CFW_FEDERATION || '').trim();
  if (role === 'center' && fedFlag !== '0') {
    set.add('federation');
  } else if (fedFlag === '0') {
    set.delete('federation');
  }
  // worker 角色硬约束：多核服务器内部子核绝不允许挂载 center / trust-wall / federation，保持纯运作器状态。
  if (role === 'worker') {
    set.delete('center');
    set.delete('trust-wall');
    set.delete('federation');
  }
  // 大服评分墙准入铁律：必须 >= 10 核（或官方 cf-cluster 等价多核集群）方可激活 trust-wall 插件
  let trustWallRejected = null;
  if (set.has('trust-wall') && cores < MIN_TRUST_WALL_CORES && unitType.toLowerCase() !== 'cf-cluster') {
    set.delete('trust-wall');
    trustWallRejected = `requires >= ${MIN_TRUST_WALL_CORES} cores (current: ${cores})`;
  }
  const rawSelfRank = Number(env.CFW_SELF_RANK);
  const selfRank = Number.isInteger(rawSelfRank) && rawSelfRank >= 1 ? rawSelfRank : 1;
  const rawTier = String(env.CFW_TIER || '').trim().toLowerCase();
  const tier = ['root', 'hub', 'leaf'].includes(rawTier) ? rawTier : (role === 'worker' ? 'leaf' : 'root');
  const region = String(env.CFW_REGION || 'default').trim().toLowerCase() || 'default';
  const parentUrl = String(env.CFW_PARENT_URL || '').trim().replace(/\/+$/, '');
  const rawParentRank = Number(env.CFW_PARENT_RANK);
  const parentRank = Number.isInteger(rawParentRank) && rawParentRank >= 1 ? rawParentRank : null;
  return {
    nodeId: String(env.CFW_NODE_ID || 'local-unit').trim(),
    role,
    unitType,
    cores,
    selfRank,
    tier,
    region,
    parentRank,
    parentUrl,
    modules: [...set],
    trustWallRejected
  };
}

export function hasModule(env, name) {
  const cfg = parseNodeConfig(env);
  return cfg.modules.includes(String(name || '').toLowerCase());
}

export function nodeCapabilities(env) {
  const cfg = parseNodeConfig(env);
  const serverRoleType = cfg.role === 'worker'
    ? 'multi-core-subcore'
    : (cfg.cores > 1 ? 'multi-core-center' : 'standalone-center');
  return {
    ok: true,
    nodeId: cfg.nodeId,
    role: cfg.role,
    serverRoleType,
    unitType: cfg.unitType,
    cores: cfg.cores,
    selfRank: cfg.selfRank,
    tier: cfg.tier,
    region: cfg.region,
    ...(cfg.parentRank ? { parentRank: cfg.parentRank } : {}),
    ...(cfg.parentUrl ? { parentUrl: cfg.parentUrl } : {}),
    modules: cfg.modules,
    ...(cfg.trustWallRejected ? { trustWallRejected: cfg.trustWallRejected } : {}),
    env: String((env && env.CFW_ENV) || 'dev')
  };
}
