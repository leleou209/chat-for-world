// chat for world · 微服务器本体插槽与外挂功能块注册表
//
// 原则：本体永远是同一份轻量微服务器代码，通过环境变量按需挂载外挂块：
// - CFW_ROLE=worker   → 纯运作器（0 个管理外挂块，/admin/* 与 /console 全部 404）
// - CFW_ROLE=center   → 集群中心点（默认兼容现网，挂载 center 块）
// - CFW_MODULES=...   → 显式指定外挂块（如 center,federation 或 federation）

export const MIN_TRUST_WALL_CORES = 10;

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
  if (String(env.CFW_FEDERATION || '').trim() === '1') {
    set.add('federation');
  }
  // worker 角色硬约束：绝不允许挂载 center / trust-wall 管理块，保持纯运作器状态。
  if (role === 'worker') {
    set.delete('center');
    set.delete('trust-wall');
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
  return {
    ok: true,
    nodeId: cfg.nodeId,
    role: cfg.role,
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
