// chat for world · 微服务器本体插槽与外挂功能块注册表
//
// 原则：本体永远是同一份轻量微服务器代码，通过环境变量按需挂载外挂块：
// - CFW_ROLE=worker   → 纯运作器（0 个管理外挂块，/admin/* 与 /console 全部 404）
// - CFW_ROLE=center   → 集群中心点（默认兼容现网，挂载 center 块）
// - CFW_MODULES=...   → 显式指定外挂块（如 center,federation 或 federation）

export function parseNodeConfig(env = {}) {
  const roleRaw = String(env.CFW_ROLE || 'center').trim().toLowerCase();
  const role = roleRaw === 'worker' ? 'worker' : 'center';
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
  // worker 角色硬约束：绝不允许挂载 center 管理块，保持纯运作器状态。
  if (role === 'worker') {
    set.delete('center');
  }
  return {
    nodeId: String(env.CFW_NODE_ID || 'local-unit').trim(),
    role,
    unitType: String(env.CFW_UNIT_TYPE || (role === 'worker' ? 'worker' : 'cluster')).trim(),
    modules: [...set]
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
    modules: cfg.modules,
    env: String((env && env.CFW_ENV) || 'dev')
  };
}
