// chat for world · Built-in Level 2 Mod: account-reaper（🟢 死亡账户分层清理 · server-only）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。
// 分层清理未自举幽灵号与长期沉睡号、释放昵称锁并同步分片负载以触发 full 分片自动回池。

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_HISTORY_ENTRIES = 50;

function uniqueStringList(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const s = String(item || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function resolveThresholds(rawCfg, payload, envMode) {
  const isTest = String(envMode || 'dev').trim().toLowerCase() === 'test';
  const minGhostDays = isTest ? 0 : 7;
  const minDormantDays = isTest ? 0 : 30;
  const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
  const pay = payload && typeof payload === 'object' ? payload : {};

  const rawGhostDays = pay.ghostDays !== undefined ? Number(pay.ghostDays) : Number(cfg.ghostDays);
  const ghostDays = Number.isFinite(rawGhostDays)
    ? Math.max(minGhostDays, Math.min(3650, rawGhostDays))
    : 30;

  const rawDormantDays = pay.dormantDays !== undefined ? Number(pay.dormantDays) : Number(cfg.dormantDays);
  const dormantDays = Number.isFinite(rawDormantDays)
    ? Math.max(minDormantDays, Math.min(3650, rawDormantDays))
    : 180;

  const now = Date.now();
  let before = now - dormantDays * DAY_MS;
  let unbootstrappedBefore = now - ghostDays * DAY_MS;

  if (isTest && pay.before !== undefined && pay.before !== null) {
    const explicitBefore = Number(pay.before);
    if (Number.isFinite(explicitBefore) && explicitBefore > 0) before = explicitBefore;
  }
  if (isTest && pay.unbootstrappedBefore !== undefined && pay.unbootstrappedBefore !== null) {
    const explicitGhost = Number(pay.unbootstrappedBefore);
    if (Number.isFinite(explicitGhost) && explicitGhost > 0) unbootstrappedBefore = explicitGhost;
  }

  return {
    isTest,
    ghostDays,
    dormantDays,
    autoSweep: Boolean(cfg.autoSweep === true),
    before,
    unbootstrappedBefore
  };
}

async function loadState(kv) {
  const stored = (await kv.get('account-reaper')) || {};
  return {
    protectedCodes: uniqueStringList(stored.protectedCodes),
    protectedFps: uniqueStringList(stored.protectedFps),
    lastRun: stored.lastRun || null,
    history: Array.isArray(stored.history) ? stored.history.slice(-MAX_HISTORY_ENTRIES) : []
  };
}

function mergeProtected(rawCfg, state) {
  const cfg = rawCfg && typeof rawCfg === 'object' ? rawCfg : {};
  return {
    protectedCodes: uniqueStringList([...(cfg.protectedCodes || []), ...(state.protectedCodes || [])]),
    protectedFps: uniqueStringList([...(cfg.protectedFps || []), ...(state.protectedFps || [])])
  };
}

export default {
  contractVersion: 1,
  id: 'account-reaper',
  name: '死亡账户分层清理',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'governance',
  visibility: 'server-only',
  trustLevel: 'green',
  yellowReason: null,
  defaultEnabled: false,
  description: '按未自举幽灵号与长期沉睡号两档阈值分层清理死号、释放昵称锁并触发满载分片回池',
  routes: [],

  async handle(_request, ctx) {
    return ctx.json({ ok: false, error: 'unknown plugin route' }, 404);
  },

  async adminAction(action, payload = {}, ctx) {
    const { kv, config: rawCfg, enabled, envMode, adminOps, json } = ctx;
    if (!adminOps || typeof adminOps.pruneAllShards !== 'function') {
      return json({ ok: false, error: 'adminOps unavailable' }, 503);
    }

    const state = await loadState(kv);
    const thresholds = resolveThresholds(rawCfg, payload, envMode);
    const { protectedCodes, protectedFps } = mergeProtected(rawCfg, state);

    if (action === 'status') {
      return json({
        ok: true,
        enabled: Boolean(enabled),
        config: {
          ghostDays: thresholds.ghostDays,
          dormantDays: thresholds.dormantDays,
          autoSweep: thresholds.autoSweep,
          protectedCodes,
          protectedFps
        },
        lastRun: state.lastRun,
        history: state.history
      }, 200);
    }

    if (action === 'protect') {
      const op = String((payload && payload.op) || '').trim().toLowerCase();
      if (op !== 'add' && op !== 'remove') {
        return json({ ok: false, error: 'op must be add or remove' }, 400);
      }
      const code = String((payload && payload.code) || '').trim();
      const fp = String((payload && payload.fp) || '').trim();
      if (!code && !fp) {
        return json({ ok: false, error: 'code or fp required' }, 400);
      }
      const nextCodes = new Set(state.protectedCodes);
      const nextFps = new Set(state.protectedFps);
      if (op === 'add') {
        if (code) nextCodes.add(code);
        if (fp) nextFps.add(fp);
      } else {
        if (code) nextCodes.delete(code);
        if (fp) nextFps.delete(fp);
      }
      state.protectedCodes = [...nextCodes];
      state.protectedFps = [...nextFps];
      await kv.put('account-reaper', state);
      const merged = mergeProtected(rawCfg, state);
      return json({
        ok: true,
        op,
        protectedCodes: merged.protectedCodes,
        protectedFps: merged.protectedFps
      }, 200);
    }

    const namespace = String((payload && payload.namespace) || '').trim();

    if (action === 'dry-run') {
      const res = await adminOps.pruneAllShards({
        before: thresholds.before,
        unbootstrappedBefore: thresholds.unbootstrappedBefore,
        dryRun: true,
        namespace,
        protectedCodes,
        protectedFps
      });
      const perShard = Array.isArray(res && res.perShard) ? res.perShard : [];
      let totalMatched = 0;
      let ghostMatched = 0;
      let dormantMatched = 0;
      let skippedProtected = 0;
      for (const s of perShard) {
        totalMatched += Number(s.matched || 0);
        ghostMatched += Number(s.ghostMatched || 0);
        dormantMatched += Number(s.dormantMatched || 0);
        skippedProtected += Number(s.skippedProtected || 0);
      }
      return json({
        ok: true,
        dryRun: true,
        cutoff: thresholds.before,
        unbootstrappedBefore: thresholds.unbootstrappedBefore,
        totalMatched,
        ghostMatched,
        dormantMatched,
        skippedProtected,
        perShard: perShard.map(({ deletedAccounts: _omit, ...rest }) => rest)
      }, 200);
    }

    if (action === 'reap') {
      if (!(payload && payload.confirm === true)) {
        const dryRes = await adminOps.pruneAllShards({
          before: thresholds.before,
          unbootstrappedBefore: thresholds.unbootstrappedBefore,
          dryRun: true,
          namespace,
          protectedCodes,
          protectedFps
        });
        const dryShards = Array.isArray(dryRes && dryRes.perShard) ? dryRes.perShard : [];
        let totalMatched = 0;
        let ghostMatched = 0;
        let dormantMatched = 0;
        let skippedProtected = 0;
        for (const s of dryShards) {
          totalMatched += Number(s.matched || 0);
          ghostMatched += Number(s.ghostMatched || 0);
          dormantMatched += Number(s.dormantMatched || 0);
          skippedProtected += Number(s.skippedProtected || 0);
        }
        return json({
          ok: false,
          error: 'confirmation_required',
          requiresConfirm: true,
          preview: {
            cutoff: thresholds.before,
            unbootstrappedBefore: thresholds.unbootstrappedBefore,
            totalMatched,
            ghostMatched,
            dormantMatched,
            skippedProtected,
            perShard: dryShards.map(({ deletedAccounts: _omit, ...rest }) => rest)
          }
        }, 409);
      }

      const applied = await adminOps.pruneAllShards({
        before: thresholds.before,
        unbootstrappedBefore: thresholds.unbootstrappedBefore,
        dryRun: false,
        namespace,
        protectedCodes,
        protectedFps
      });
      const perShard = Array.isArray(applied && applied.perShard) ? applied.perShard : [];
      let totalDeleted = 0;
      let ghostDeleted = 0;
      let dormantDeleted = 0;
      let skippedProtected = 0;
      let nicksReleased = 0;
      const loadUpdates = [];

      for (const s of perShard) {
        totalDeleted += Number(s.deleted || 0);
        ghostDeleted += Number(s.ghostDeleted || 0);
        dormantDeleted += Number(s.dormantDeleted || 0);
        skippedProtected += Number(s.skippedProtected || 0);
        if (Number.isInteger(s.rank) && s.rank >= 1 && Number.isInteger(s.accounts)) {
          loadUpdates.push({ rank: s.rank, used: s.accounts });
        }
        if (Array.isArray(s.deletedAccounts) && typeof adminOps.releaseNickLock === 'function') {
          for (const acc of s.deletedAccounts) {
            if (!acc || !acc.nick || !acc.code) continue;
            try {
              const rel = await adminOps.releaseNickLock(acc.nick, acc.code);
              if (!rel || !rel.body || rel.body.ok !== false) nicksReleased++;
            } catch { /* best-effort lock cleanup */ }
          }
        }
      }

      let reopenedRanks = [];
      if (loadUpdates.length && typeof adminOps.syncShardLoad === 'function') {
        try {
          const syncRes = await adminOps.syncShardLoad(loadUpdates);
          if (syncRes && Array.isArray(syncRes.reopened)) {
            reopenedRanks = syncRes.reopened;
          }
        } catch { /* non-fatal */ }
      }

      const runRecord = {
        ts: Date.now(),
        cutoff: thresholds.before,
        unbootstrappedBefore: thresholds.unbootstrappedBefore,
        totalDeleted,
        ghostDeleted,
        dormantDeleted,
        skippedProtected,
        nicksReleased,
        reopenedRanks
      };
      state.lastRun = runRecord;
      state.history = [...state.history, runRecord].slice(-MAX_HISTORY_ENTRIES);
      await kv.put('account-reaper', state);

      return json({
        ok: true,
        dryRun: false,
        cutoff: thresholds.before,
        unbootstrappedBefore: thresholds.unbootstrappedBefore,
        totalDeleted,
        ghostDeleted,
        dormantDeleted,
        skippedProtected,
        nicksReleased,
        reopenedRanks,
        perShard: perShard.map(s => ({
          instance: s.instance,
          rank: s.rank,
          ok: s.ok,
          matched: s.matched,
          ghostMatched: s.ghostMatched,
          dormantMatched: s.dormantMatched,
          skippedProtected: s.skippedProtected,
          deleted: s.deleted,
          ghostDeleted: s.ghostDeleted,
          dormantDeleted: s.dormantDeleted,
          accounts: s.accounts,
          signalDeleted: s.signalDeleted,
          relayDeleted: s.relayDeleted
        }))
      }, 200);
    }

    return json({ ok: false, error: `unknown account-reaper action: ${action}` }, 400);
  }
};
