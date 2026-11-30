// chat for world · Built-in Level 2 Mod: auto-scaler（🟢 自动扩容与自设内核 · server-only）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。
// Linux 宿主机真实硬件遥测由 server/node-server.mjs 经 env.__LINUX_HOST_METRICS 注入。

const SHARD_CAPACITY = 100;
const MAX_HISTORY_ENTRIES = 50;

function clampNum(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function resolveConfig(rawCfg, platform) {
  const isLinux = platform === 'linux-node';
  const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
  const explicitMaxShards = Number(cfg.maxShards);
  const hasExplicitMax = Number.isInteger(explicitMaxShards) && explicitMaxShards >= 1;
  return {
    scaleUpThreshold: clampNum(cfg.scaleUpThreshold, 0.05, 0.99, 0.50),
    scaleUpRatio: clampNum(cfg.scaleUpRatio, 0.01, 1.0, 0.10),
    maxStep: Math.max(1, Math.min(32, Math.floor(Number(cfg.maxStep) || 4))),
    cooldownSec: Math.max(0, Math.min(86400, Number.isFinite(Number(cfg.cooldownSec)) ? Math.floor(Number(cfg.cooldownSec)) : 300)),
    maxMemoryRatio: clampNum(cfg.maxMemoryRatio, 0.20, 0.98, 0.75),
    minFreeMemMb: Math.max(16, Number.isFinite(Number(cfg.minFreeMemMb)) ? Math.floor(Number(cfg.minFreeMemMb)) : 256),
    maxLoadPerCore: clampNum(cfg.maxLoadPerCore, 0.10, 8.0, 0.80),
    maxEventLoopLagMs: Math.max(5, Number.isFinite(Number(cfg.maxEventLoopLagMs)) ? Number(cfg.maxEventLoopLagMs) : 80),
    maxTempC: clampNum(cfg.maxTempC, 40, 115, 80),
    perShardMemBudgetMb: Math.max(4, Number.isFinite(Number(cfg.perShardMemBudgetMb)) ? Number(cfg.perShardMemBudgetMb) : 24),
    maxShards: hasExplicitMax ? Math.min(1000, explicitMaxShards) : (isLinux ? 64 : 10),
    hasExplicitMaxShards: hasExplicitMax
  };
}

export function evaluateWallStatus(cfg, hostMetrics, cluster, platform) {
  const isLinux = platform === 'linux-node';
  const servers = Array.isArray(cluster && cluster.servers) ? cluster.servers : [];
  const activeServers = servers.filter(s => s && s.status === 'active');
  const activeShards = activeServers.length;
  const totalCapacity = activeShards * SHARD_CAPACITY;
  const totalUsed = activeServers.reduce((sum, s) => {
    const used = Number.isInteger(s.used) ? s.used : Number(s.approxUsed || 0);
    return sum + Math.max(0, used);
  }, 0);
  const fullShards = servers.filter(s => s && s.status === 'full').length;
  const ratio = totalCapacity > 0
    ? Number((totalUsed / totalCapacity).toFixed(4))
    : (fullShards > 0 ? 1 : 0);

  const utilization = {
    activeShards,
    totalShards: servers.length,
    fullShards,
    totalCapacity,
    totalUsed,
    ratio
  };

  const reasons = [];
  if (isLinux) {
    const mem = hostMetrics && hostMetrics.memory ? hostMetrics.memory : null;
    const load = hostMetrics && hostMetrics.load ? hostMetrics.load : null;
    const totalMb = mem && Number.isFinite(Number(mem.totalMb)) ? Number(mem.totalMb) : 0;
    const selfKernelCap = totalMb > 0
      ? Math.max(1, Math.floor((totalMb * cfg.maxMemoryRatio) / cfg.perShardMemBudgetMb))
      : cfg.maxShards;
    const effectiveMaxShards = Math.min(cfg.maxShards, selfKernelCap);

    const memoryWall = Boolean(
      mem && (
        (Number.isFinite(Number(mem.ratio)) && Number(mem.ratio) >= cfg.maxMemoryRatio)
        || (Number.isFinite(Number(mem.freeMb)) && Number(mem.freeMb) < cfg.minFreeMemMb)
      )
    );
    const powerThermalWall = Boolean(
      load && (
        (Number.isFinite(Number(load.loadPerCore)) && Number(load.loadPerCore) >= cfg.maxLoadPerCore)
        || (Number.isFinite(Number(load.eventLoopLagMs)) && Number(load.eventLoopLagMs) >= cfg.maxEventLoopLagMs)
        || (load.tempC !== null && load.tempC !== undefined && Number.isFinite(Number(load.tempC)) && Number(load.tempC) >= cfg.maxTempC)
      )
    );
    const kernelCapWall = activeShards >= effectiveMaxShards;

    if (memoryWall) reasons.push('memory_wall');
    if (powerThermalWall) reasons.push('power_thermal_wall');
    if (kernelCapWall) reasons.push('kernel_cap_wall');

    return {
      utilization,
      walls: {
        blocked: reasons.length > 0,
        reasons,
        platform,
        selfKernelCap,
        effectiveMaxShards,
        memoryWall,
        powerThermalWall,
        kernelCapWall,
        hostMetrics: hostMetrics || null
      }
    };
  }

  // Cloudflare Workers 底座：以预算封顶墙为硬边界
  const effectiveMaxShards = cfg.maxShards;
  const budgetWall = activeShards >= effectiveMaxShards;
  if (budgetWall) reasons.push('budget_wall');
  return {
    utilization,
    walls: {
      blocked: reasons.length > 0,
      reasons,
      platform,
      effectiveMaxShards,
      budgetWall,
      hostMetrics: null
    }
  };
}

function computeDelta(cfg, utilization, walls) {
  const room = Math.max(0, Number(walls.effectiveMaxShards || 0) - utilization.activeShards);
  if (room <= 0) return 0;
  const base = Math.max(1, Math.ceil(Math.max(1, utilization.activeShards) * cfg.scaleUpRatio));
  return Math.min(cfg.maxStep, room, base);
}

async function loadState(kv) {
  const stored = (await kv.get('auto-scaler')) || {};
  return {
    lastScaledAt: Number(stored.lastScaledAt || 0),
    history: Array.isArray(stored.history) ? stored.history.slice(-MAX_HISTORY_ENTRIES) : []
  };
}

export default {
  contractVersion: 1,
  id: 'auto-scaler',
  name: '自动扩容与自设内核',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'governance',
  visibility: 'server-only',
  trustLevel: 'green',
  yellowReason: null,
  defaultEnabled: false,
  description: '按活跃分片容量水位与宿主机内存/热功耗墙自动扩容，支持 Linux 自设内核上限与冷却期防抖',
  routes: [],

  async handle(_request, ctx) {
    return ctx.json({ ok: false, error: 'unknown plugin route' }, 404);
  },

  async adminAction(action, payload = {}, ctx) {
    const { kv, config: rawCfg, enabled, platform, hostMetrics, adminOps, json } = ctx;
    if (!adminOps || typeof adminOps.getClusterSummary !== 'function') {
      return json({ ok: false, error: 'adminOps unavailable' }, 503);
    }

    const cfg = resolveConfig(rawCfg, platform);
    const [cluster, state] = await Promise.all([
      adminOps.getClusterSummary(),
      loadState(kv)
    ]);
    const now = Date.now();
    const { utilization, walls } = evaluateWallStatus(cfg, hostMetrics, cluster, platform);
    const elapsedSec = state.lastScaledAt > 0 ? Math.floor((now - state.lastScaledAt) / 1000) : Infinity;
    const cooldownRemainingSec = state.lastScaledAt > 0 && elapsedSec < cfg.cooldownSec
      ? Math.max(0, cfg.cooldownSec - elapsedSec)
      : 0;

    if (action === 'status') {
      return json({
        ok: true,
        enabled: Boolean(enabled),
        config: {
          scaleUpThreshold: cfg.scaleUpThreshold,
          scaleUpRatio: cfg.scaleUpRatio,
          maxStep: cfg.maxStep,
          cooldownSec: cfg.cooldownSec,
          maxMemoryRatio: cfg.maxMemoryRatio,
          minFreeMemMb: cfg.minFreeMemMb,
          maxLoadPerCore: cfg.maxLoadPerCore,
          maxEventLoopLagMs: cfg.maxEventLoopLagMs,
          maxTempC: cfg.maxTempC,
          perShardMemBudgetMb: cfg.perShardMemBudgetMb,
          maxShards: cfg.maxShards
        },
        platform,
        utilization,
        walls,
        cooldownRemainingSec,
        lastScaledAt: state.lastScaledAt || null,
        history: state.history
      }, 200);
    }

    if (action === 'evaluate') {
      const ignoreCooldown = Boolean(payload && payload.ignoreCooldown);
      let shouldScale = false;
      let delta = 0;
      let reason = 'below_threshold';
      if (walls.blocked) {
        reason = walls.reasons.join(',');
      } else if (!ignoreCooldown && cooldownRemainingSec > 0) {
        reason = 'cooldown_active';
      } else if (utilization.ratio > cfg.scaleUpThreshold) {
        delta = computeDelta(cfg, utilization, walls);
        if (delta > 0) {
          shouldScale = true;
          reason = 'scale_up_recommended';
        } else {
          reason = platform === 'linux-node' ? 'kernel_cap_wall' : 'budget_wall';
        }
      }
      return json({
        ok: true,
        shouldScale,
        delta,
        reason,
        utilization,
        walls,
        cooldownRemainingSec
      }, 200);
    }

    if (action === 'tick') {
      const force = Boolean(payload && payload.force);
      const ignoreCooldown = Boolean(payload && payload.ignoreCooldown);
      if (!enabled && !force) {
        return json({
          ok: true,
          scaled: false,
          reason: 'mod_disabled',
          utilization,
          walls
        }, 200);
      }
      if (walls.blocked) {
        return json({
          ok: true,
          scaled: false,
          blocked: true,
          reason: walls.reasons.join(','),
          walls,
          utilization
        }, 200);
      }
      if (!ignoreCooldown && cooldownRemainingSec > 0) {
        return json({
          ok: true,
          scaled: false,
          reason: 'cooldown_active',
          cooldownRemainingSec,
          utilization,
          walls
        }, 200);
      }
      if (utilization.ratio <= cfg.scaleUpThreshold) {
        return json({
          ok: true,
          scaled: false,
          reason: 'below_threshold',
          utilization,
          walls
        }, 200);
      }

      const delta = computeDelta(cfg, utilization, walls);
      if (delta <= 0) {
        return json({
          ok: true,
          scaled: false,
          blocked: true,
          reason: platform === 'linux-node' ? 'kernel_cap_wall' : 'budget_wall',
          walls,
          utilization
        }, 200);
      }

      const addedRanks = [];
      for (let i = 0; i < delta; i++) {
        const res = await adminOps.joinShard();
        if (res && res.ok && Number.isInteger(res.rank)) {
          addedRanks.push(res.rank);
        } else {
          break;
        }
      }

      const beforeActive = utilization.activeShards;
      const afterActive = beforeActive + addedRanks.length;
      if (addedRanks.length > 0) {
        const entry = {
          ts: now,
          addedRanks,
          beforeActive,
          afterActive,
          utilizationRatio: utilization.ratio,
          walls: {
            blocked: walls.blocked,
            reasons: walls.reasons,
            effectiveMaxShards: walls.effectiveMaxShards,
            ...(walls.selfKernelCap !== undefined ? { selfKernelCap: walls.selfKernelCap } : {})
          }
        };
        const nextHistory = [...state.history, entry].slice(-MAX_HISTORY_ENTRIES);
        await kv.put('auto-scaler', { lastScaledAt: now, history: nextHistory });
      }

      return json({
        ok: true,
        scaled: addedRanks.length > 0,
        addedRanks,
        beforeActive,
        afterActive,
        reason: addedRanks.length > 0 ? 'scaled_up' : 'join_failed',
        utilization,
        walls
      }, 200);
    }

    return json({ ok: false, error: `unknown auto-scaler action: ${action}` }, 400);
  }
};
