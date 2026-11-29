// chat for world · AdminDO（G4-K03）：集群成员表、轮转游标、注册锁定、全局注册配额、黑名单
//
// 它是**唯一**该保持单全局实例的 DO（plan.md §14.4）：存的是集群级配置，量小、低频、需强一致。
//
// 一条容易搞错的分工：**容量真值不在这里**。「这台住满了没有」由该台的 UserDO 单线程原子判定，
// AdminDO 只维护成员表与轮转游标、给出**候选**建议。把它写成第二个容量计数器，就会得到
// 一个需要跨 DO 对账的分布式计数问题（plan.md §14.3）。
import { jsonResponse as j, requireInternalAdmin, listAll } from './dos.js';
import { MAX_SERVER_NUMBER } from './shard.js';

const RANK_PREFIX = 'cluster:rank:';
const CURSOR_KEY = 'cluster:cursor';
const AUDIT_PREFIX = 'audit:';
const AUDIT_SEQ_KEY = 'audit:seq';
const MAX_AUDIT_ENTRIES = 500;
const AUDIT_TS_CEILING = 9999999999999;
// 轻量化池化回池水位：当自然满员（full）的分片因清退/注销降至此人数以下时，自动回到 active 池。
// 人工封台（sealed）永远不会自动回池。
export const REOPEN_WATERMARK = 80;
const MEMBER_STATUSES = new Set(['active', 'sealed', 'full']);

function rankKey(rank) {
  return RANK_PREFIX + String(rank);
}

export class AdminDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/admin/, '') || '/';
    // 整个 DO 都是管理面，所以**无条件**要求内部令牌——只读接口也不例外（plan.md §14.9 约束②：
    // 成员表、每台余量、黑名单条数本身就是有价值的侦察面）。
    // 注意不能用 internalAdminGuard：它按子路径白名单判定，本 DO 的 /cluster、/allocate 不在名单里，
    // 会让所有管理端点变成免认证——这正是 §14.10 禁止的「第二处能绕过的接缝」。
    const guard = requireInternalAdmin(request, this.env, sub, '/admin');
    if (guard) return guard;
    try {
      if (sub === '/cluster' && request.method === 'GET') return await this.clusterStatus();
      if (sub === '/quota' && request.method === 'GET') return await this.quotaStatus();
      if (sub === '/audit' && request.method === 'GET') return await this.listAudit(url);
      if (sub === '/audit/record' && request.method === 'POST') return await this.recordAudit(await request.json());
      if (sub === '/cluster/join' && request.method === 'POST') return await this.join(await request.json());
      if (sub === '/cluster/seal' && request.method === 'POST') return await this.seal(await request.json());
      if (sub === '/allocate' && request.method === 'POST') return await this.allocate(await request.json().catch(() => ({})));
      if (sub === '/report-full' && request.method === 'POST') return await this.reportFull(await request.json());
      if (sub === '/sync-load' && request.method === 'POST') return await this.syncLoad(await request.json());
      if (sub === '/lock' && request.method === 'POST') return await this.setLock(await request.json());
      if (sub === '/quota' && request.method === 'POST') return await this.setQuota(await request.json());
      if (sub === '/consume' && request.method === 'POST') return await this.consumeQuota(await request.json().catch(() => ({})));
      if (sub === '/block' && request.method === 'POST') return await this.setBlock(await request.json());
      if (sub === '/topology/state' && request.method === 'GET') {
        const topo = await this.state.storage.get('topology:state');
        return j({ ok: true, state: topo || null });
      }
      if (sub === '/topology/state' && request.method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body || typeof body.state !== 'object' || body.state === null) {
          return j({ ok: false, error: 'state object required' }, 400);
        }
        await this.state.storage.put('topology:state', body.state);
        return j({ ok: true });
      }
      if (sub === '/plugin/state' && request.method === 'GET') {
        const ns = String(url.searchParams.get('ns') || 'registry').trim().replace(/[^a-z0-9._-]/gi, '').slice(0, 48);
        if (!ns) return j({ ok: false, error: 'ns required' }, 400);
        const val = await this.state.storage.get('plugin:' + ns);
        return j({ ok: true, ns, state: val || null });
      }
      if (sub === '/plugin/state' && request.method === 'POST') {
        const body = await request.json().catch(() => null);
        const ns = String(body && body.ns || '').trim().replace(/[^a-z0-9._-]/gi, '').slice(0, 48);
        if (!ns || !body || typeof body.state !== 'object' || body.state === null) {
          return j({ ok: false, error: 'ns and state object required' }, 400);
        }
        await this.state.storage.put('plugin:' + ns, body.state);
        return j({ ok: true, ns });
      }
      if (sub === '/federation/state' && request.method === 'GET') {
        const fed = await this.state.storage.get('fed:state');
        return j({ ok: true, state: fed || null });
      }
      if (sub === '/federation/state' && request.method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body || typeof body.state !== 'object' || body.state === null) {
          return j({ ok: false, error: 'state object required' }, 400);
        }
        await this.state.storage.put('fed:state', body.state);
        return j({ ok: true });
      }
      if (sub === '/trust/state' && request.method === 'GET') {
        const trust = await this.state.storage.get('trust:state');
        return j({ ok: true, state: trust || null });
      }
      if (sub === '/trust/state' && request.method === 'POST') {
        const body = await request.json().catch(() => null);
        if (!body || typeof body.state !== 'object' || body.state === null) {
          return j({ ok: false, error: 'state object required' }, 400);
        }
        await this.state.storage.put('trust:state', body.state);
        return j({ ok: true });
      }
      return j({ ok: false, error: 'unknown admin endpoint', sub }, 404);
    } catch (error) {
      return j({ ok: false, error: String(error && error.message || error) }, 400);
    }
  }

  async members() {
    const entries = await listAll(this.state.storage, RANK_PREFIX);
    return entries
      .map(([, value]) => value)
      .filter(value => value && Number.isInteger(value.rank))
      .sort((a, b) => a.rank - b.rank);
  }

  async clusterStatus() {
    const list = await this.members();
    const countOf = status => list.filter(item => item.status === status).length;
    const quota = await this.quotaView();
    const blocked = (await listAll(this.state.storage, 'block:')).length;
    const highest = list.length ? list[list.length - 1].rank : 0;
    return j({
      ok: true,
      locked: await this.state.storage.get('cluster:locked') === true,
      rankWidth: highest > 0 ? String(highest).length : 1,
      servers: list.map(({ rank, status, createdAt, sealedAt, fullAt, reopenedAt, approxUsed }) => ({
        rank,
        status,
        createdAt,
        sealedAt: sealedAt || null,
        fullAt: fullAt || null,
        reopenedAt: reopenedAt || null,
        approxUsed: Number.isInteger(approxUsed) ? approxUsed : 0
      })),
      pooling: { strategy: 'least-loaded', reopenWatermark: REOPEN_WATERMARK },
      counts: {
        total: list.length,
        active: countOf('active'),
        // 分开口径而不是「其余都算 sealed」：一台自然住满和一台被人工摘除是两件不同的事，
        // 混成一个数字后管理面就看不出该加新台还是该查故障。
        sealed: countOf('sealed'),
        full: countOf('full'),
        maxServers: MAX_SERVER_NUMBER
      },
      quota,
      blockedFingerprints: blocked
    });
  }

  async join({ rank } = {}) {
    const list = await this.members();
    const highest = list.length ? list[list.length - 1].rank : 0;
    const next = rank === undefined ? highest + 1 : Number(rank);
    if (!Number.isInteger(next) || next < 1) return j({ ok: false, error: 'rank must be a positive integer' }, 400);
    if (next > MAX_SERVER_NUMBER) return j({ ok: false, error: 'rank exceeds the current route-id width', rank: next, max: MAX_SERVER_NUMBER }, 409);
    const key = rankKey(next);
    const existing = await this.state.storage.get(key);
    if (existing) return j({ ok: true, existed: true, rank: existing.rank, status: existing.status });
    await this.state.storage.put(key, { rank: next, status: 'active', createdAt: Date.now() });
    return j({ ok: true, existed: false, rank: next, status: 'active' });
  }

  async seal({ rank } = {}) {
    const next = Number(rank);
    if (!Number.isInteger(next) || next < 1) return j({ ok: false, error: 'rank must be a positive integer' }, 400);
    const key = rankKey(next);
    const member = await this.state.storage.get(key);
    if (!member) return j({ ok: false, error: 'unknown rank' }, 404);
    if (member.status !== 'sealed') await this.state.storage.put(key, { ...member, status: 'sealed', sealedAt: Date.now() });
    // 只停止接受新注册，不动任何数据：摘除一台服务器不等于删掉住在上面的账号。
    return j({ ok: true, rank: next, status: 'sealed' });
  }

  /**
   * 给出一个可接受的候选台号。全部已存在的台都不可用时自动追加新台——
   * 「加新服务器」是这里的正常路径，「把老服务器往上合并」在本产品里不存在（plan.md §14.7）。
   *
   * 候选按**轮转游标**给，不是固定给最小活动台号：注册是「Worker 拿候选 → 该台自己判容量」，
   * 如果候选永远是同一台，那台住满之后每次注册都要先撞一次 507 才换台，等于把 §14.3 设计的
   * 容量分片退化成一台带备用机。游标只在 active 之间回绕，所以封一台/报满一台都会自然收敛。
   */
  async allocate(opts = {}) {
    if (await this.state.storage.get('cluster:locked') === true) return j({ ok: false, error: 'registration locked' }, 423);
    const quota = await this.quotaView();
    if (quota.remaining !== null && quota.remaining <= 0) return j({ ok: false, error: 'daily registration quota exhausted', ...quota }, 429);

    const list = await this.members();
    let active = list.filter(item => item.status === 'active');
    const preferredRegion = String(opts && opts.region || '').trim().toLowerCase();
    let regionMatched = false;
    if (preferredRegion && active.length > 1) {
      const topo = await this.state.storage.get('topology:state');
      const nodes = topo && topo.nodes ? topo.nodes : {};
      const regional = active.filter(item => {
        const n = nodes[String(item.rank)];
        return n && String(n.region || '').toLowerCase() === preferredRegion;
      });
      if (regional.length) {
        active = regional;
        regionMatched = true;
      }
    }
    if (active.length === 1) {
      return j({ ok: true, rank: active[0].rank, joinedNew: false, activeServers: 1, strategy: regionMatched ? 'regional-solo' : 'solo-fastpath', regionMatched });
    }
    if (active.length > 1) {
      // 轻量化池化调度：优先挑 approxUsed 最小的活跃分片；负载相同时按轮转游标打散，0 额外跨节点 RPC。
      let minUsed = Infinity;
      for (const item of active) {
        const u = Number.isInteger(item.approxUsed) ? item.approxUsed : 0;
        if (u < minUsed) minUsed = u;
      }
      const leastLoaded = active.filter(item => (Number.isInteger(item.approxUsed) ? item.approxUsed : 0) === minUsed);
      const cursor = Number(await this.state.storage.get(CURSOR_KEY));
      const index = Number.isInteger(cursor) && cursor >= 0 ? cursor % leastLoaded.length : 0;
      const chosen = leastLoaded[index];
      await this.state.storage.put(CURSOR_KEY, (index + 1) % leastLoaded.length);
      return j({ ok: true, rank: chosen.rank, joinedNew: false, activeServers: active.length, strategy: regionMatched ? 'regional-least-loaded' : 'least-loaded', regionMatched });
    }

    const highest = list.length ? list[list.length - 1].rank : 0;
    if (highest >= MAX_SERVER_NUMBER) return j({ ok: false, error: 'cluster is at rank capacity', rank: highest, max: MAX_SERVER_NUMBER }, 507);
    const rank = highest + 1;
    await this.state.storage.put(rankKey(rank), { rank, status: 'active', approxUsed: 0, createdAt: Date.now() });
    await this.state.storage.put(CURSOR_KEY, 0);
    return j({ ok: true, rank, joinedNew: true, activeServers: 1, strategy: 'auto-expand' });
  }

  /**
   * 某台报告自己住满了（由 Worker 在收到该台的 507 后转达）。
   * 只接受从 active 变过来：已封的台不该被一次 507 改写成「满」，那是两种不同的运维事实，
   * 混在一起会让管理面看不出这台到底是人工摘的还是自然满的。
   */
  async reportFull({ rank } = {}) {
    const next = Number(rank);
    if (!Number.isInteger(next) || next < 1) return j({ ok: false, error: 'rank must be a positive integer' }, 400);
    const key = rankKey(next);
    const member = await this.state.storage.get(key);
    if (!member) return j({ ok: false, error: 'unknown rank' }, 404);
    if (member.status !== 'active') return j({ ok: true, rank: next, status: member.status, changed: false });
    await this.state.storage.put(key, { ...member, status: 'full', approxUsed: 100, fullAt: Date.now() });
    await this.state.storage.put(CURSOR_KEY, 0);
    return j({ ok: true, rank: next, status: 'full', changed: true });
  }

  /**
   * 轻量化池化校准与自动回池：同步分片真实占用数；
   * 若自然满员（full）的分片因清退/注销降至 REOPEN_WATERMARK 以下，自动恢复为 active 回池。
   * 人工封台（sealed）永远不受自动回池影响。
   */
  async syncLoad({ updates = [] } = {}) {
    if (!Array.isArray(updates)) return j({ ok: false, error: 'updates array required' }, 400);
    const reopened = [];
    for (const item of updates) {
      const rank = Number(item && item.rank);
      const used = Number(item && item.used);
      if (!Number.isInteger(rank) || rank < 1 || !Number.isInteger(used) || used < 0) continue;
      const key = rankKey(rank);
      const member = await this.state.storage.get(key);
      if (!member) continue;
      const next = { ...member, approxUsed: used };
      if (member.status === 'full' && used < REOPEN_WATERMARK) {
        next.status = 'active';
        next.fullAt = null;
        next.reopenedAt = Date.now();
        reopened.push(rank);
      }
      await this.state.storage.put(key, next);
    }
    return j({ ok: true, synced: updates.length, reopened });
  }

  async setLock({ locked } = {}) {
    if (typeof locked !== 'boolean') return j({ ok: false, error: 'locked must be a boolean' }, 400);
    await this.state.storage.put('cluster:locked', locked);
    return j({ ok: true, locked });
  }

  async setQuota({ daily } = {}) {
    if (daily === null) {
      await this.state.storage.delete('quota:daily');
      return j({ ok: true, daily: null });
    }
    const value = Number(daily);
    if (!Number.isInteger(value) || value < 0) return j({ ok: false, error: 'daily must be a non-negative integer' }, 400);
    await this.state.storage.put('quota:daily', value);
    return j({ ok: true, daily: value });
  }

  async quotaStatus() {
    const quota = await this.quotaView();
    const locked = await this.state.storage.get('cluster:locked') === true;
    const blockedFingerprints = (await listAll(this.state.storage, 'block:')).length;
    return j({ ok: true, quota, locked, blockedFingerprints });
  }

  /**
   * 管理面审计日志（G4-K07，plan.md §14.9 约束③）：
   * 仅落白名单安全字段 { id, ts, action, targetRank, status, ok, ipHash }；
   * 绝不落管理令牌明文，绝不落完整来源 IP（调用方只传脱敏哈希）。
   */
  async recordAudit(body = {}) {
    const action = String(body && body.action || '').trim().slice(0, 64);
    if (!action) return j({ ok: false, error: 'action required' }, 400);
    const ts = Number.isFinite(Number(body.ts)) && Number(body.ts) > 0 ? Math.floor(Number(body.ts)) : Date.now();
    const seq = ((Number(await this.state.storage.get(AUDIT_SEQ_KEY)) || 0) + 1) % 1000000;
    await this.state.storage.put(AUDIT_SEQ_KEY, seq);
    const invTs = String(Math.max(0, AUDIT_TS_CEILING - ts)).padStart(13, '0');
    const invSeq = String(999999 - seq).padStart(6, '0');
    const id = `${invTs}-${invSeq}`;
    const rankNum = body.targetRank === null || body.targetRank === undefined ? null : Number(body.targetRank);
    const targetRank = Number.isInteger(rankNum) && rankNum >= 1 ? rankNum : null;
    const rawHash = String(body.ipHash || '').trim();
    const ipHash = /^[0-9a-f]{8,64}$/i.test(rawHash) ? rawHash.toLowerCase().slice(0, 16) : 'unknown';
    const entry = {
      id,
      ts,
      action,
      targetRank,
      status: Number.isInteger(Number(body.status)) ? Number(body.status) : 200,
      ok: body.ok !== false,
      ipHash
    };
    await this.state.storage.put(AUDIT_PREFIX + id, entry);
    // 超过上限时裁剪最旧记录，防止审计键无限增长。
    const all = await listAll(this.state.storage, AUDIT_PREFIX);
    if (all.length > MAX_AUDIT_ENTRIES) {
      for (const [oldKey] of all.slice(MAX_AUDIT_ENTRIES)) {
        await this.state.storage.delete(oldKey);
      }
    }
    return j({ ok: true, entry });
  }

  async listAudit(url) {
    const rawLimit = Number(url.searchParams.get('limit'));
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 50;
    const cursor = String(url.searchParams.get('cursor') || '').trim();
    const all = (await listAll(this.state.storage, AUDIT_PREFIX))
      .filter(([key]) => key !== AUDIT_SEQ_KEY)
      .map(([, value]) => value)
      .filter(value => value && value.id);
    const startIndex = cursor ? all.findIndex(item => item.id > cursor) : 0;
    const slice = startIndex < 0 ? [] : all.slice(startIndex, startIndex + limit);
    const hasMore = startIndex >= 0 && startIndex + limit < all.length;
    return j({
      ok: true,
      items: slice,
      total: all.length,
      nextCursor: hasMore && slice.length ? slice[slice.length - 1].id : null
    });
  }

  async dayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  async quotaView() {
    const daily = await this.state.storage.get('quota:daily');
    if (!Number.isInteger(daily)) {
      return { daily: null, used: 0, remaining: null, ratio: 0, alertLevel: 'unlimited', thresholds: [0.5, 0.75, 0.9] };
    }
    const today = await this.dayKey();
    const storedDay = await this.state.storage.get('quota:day');
    const used = storedDay === today ? (await this.state.storage.get('quota:used')) || 0 : 0;
    const remaining = Math.max(0, daily - used);
    const ratio = daily > 0 ? Number((used / daily).toFixed(4)) : 1;
    const alertLevel = remaining <= 0 ? 'exhausted'
      : ratio >= 0.9 ? 'critical_90'
      : ratio >= 0.75 ? 'high_75'
      : ratio >= 0.5 ? 'warn_50'
      : 'ok';
    return { daily, used, remaining, ratio, alertLevel, thresholds: [0.5, 0.75, 0.9] };
  }

  async consumeQuota(body = {}) {
    const rank = Number(body && body.rank);
    if (Number.isInteger(rank) && rank >= 1) {
      const key = rankKey(rank);
      const member = await this.state.storage.get(key);
      if (member) {
        const cur = Number.isInteger(member.approxUsed) ? member.approxUsed : 0;
        await this.state.storage.put(key, { ...member, approxUsed: cur + 1 });
      }
    }
    const quota = await this.quotaView();
    if (quota.remaining === null) return j({ ok: true, unlimited: true });
    if (quota.remaining <= 0) return j({ ok: false, error: 'daily registration quota exhausted', ...quota }, 429);
    await this.state.storage.put('quota:day', await this.dayKey());
    await this.state.storage.put('quota:used', quota.used + 1);
    return j({ ok: true, ...await this.quotaView() });
  }

  async setBlock({ fp, blocked = true } = {}) {
    const id = String(fp || '').trim();
    if (!id || id.length > 80) return j({ ok: false, error: 'fp required' }, 400);
    const key = 'block:' + id;
    if (blocked === false) await this.state.storage.delete(key);
    else await this.state.storage.put(key, true);
    return j({ ok: true, fp: id, blocked: blocked !== false });
  }
}
