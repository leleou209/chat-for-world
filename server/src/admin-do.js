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
// active = 可以接受新注册；sealed = 人工摘除（不再接受，但现任用户不受影响）；
// full = **该台自己报告**住满了（G4-K04b）。三者都不能复用台号、都不删数据。
// 为什么要单独一个 full：容量真值住在 UserDO（§14.3），AdminDO 不可能自己知道谁满了；
// 但如果只靠轮转游标跳过，一个满台会被反复选中、反复 507，注册就在那一台上打转。
// 反过来也要清楚它的代价：full 是单向的——那台清退到 100 以下时 AdminDO 不会自动知道，
// 解除只能靠人工把状态改回 active。这是刻意的保守（宁可少用一台，不可超卖一格）。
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
      if (sub === '/cluster/join' && request.method === 'POST') return await this.join(await request.json());
      if (sub === '/cluster/seal' && request.method === 'POST') return await this.seal(await request.json());
      if (sub === '/allocate' && request.method === 'POST') return await this.allocate();
      if (sub === '/report-full' && request.method === 'POST') return await this.reportFull(await request.json());
      if (sub === '/lock' && request.method === 'POST') return await this.setLock(await request.json());
      if (sub === '/quota' && request.method === 'POST') return await this.setQuota(await request.json());
      if (sub === '/consume' && request.method === 'POST') return await this.consumeQuota();
      if (sub === '/block' && request.method === 'POST') return await this.setBlock(await request.json());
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
    return j({
      ok: true,
      locked: await this.state.storage.get('cluster:locked') === true,
      servers: list.map(({ rank, status, createdAt, sealedAt, fullAt }) => ({
        rank, status, createdAt, sealedAt: sealedAt || null, fullAt: fullAt || null
      })),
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
  async allocate() {
    if (await this.state.storage.get('cluster:locked') === true) return j({ ok: false, error: 'registration locked' }, 423);
    const quota = await this.quotaView();
    if (quota.remaining !== null && quota.remaining <= 0) return j({ ok: false, error: 'daily registration quota exhausted', ...quota }, 429);

    const list = await this.members();
    const active = list.filter(item => item.status === 'active');
    if (active.length) {
      const cursor = Number(await this.state.storage.get(CURSOR_KEY));
      const index = Number.isInteger(cursor) && cursor >= 0 ? cursor % active.length : 0;
      await this.state.storage.put(CURSOR_KEY, (index + 1) % active.length);
      return j({ ok: true, rank: active[index].rank, joinedNew: false, activeServers: active.length });
    }

    const highest = list.length ? list[list.length - 1].rank : 0;
    if (highest >= MAX_SERVER_NUMBER) return j({ ok: false, error: 'cluster is at rank capacity', rank: highest, max: MAX_SERVER_NUMBER }, 507);
    const rank = highest + 1;
    await this.state.storage.put(rankKey(rank), { rank, status: 'active', createdAt: Date.now() });
    await this.state.storage.put(CURSOR_KEY, 0);
    return j({ ok: true, rank, joinedNew: true, activeServers: 1 });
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
    await this.state.storage.put(key, { ...member, status: 'full', fullAt: Date.now() });
    await this.state.storage.put(CURSOR_KEY, 0);
    return j({ ok: true, rank: next, status: 'full', changed: true });
  }

  async setLock({ locked } = {}) {
    if (typeof locked !== 'boolean') return j({ ok: false, error: 'locked must be a boolean' }, 400);
    await this.state.storage.put('cluster:locked', locked);
    return j({ ok: true, locked });
  }

  async setQuota({ daily } = {}) {
    const value = Number(daily);
    if (!Number.isInteger(value) || value < 0) return j({ ok: false, error: 'daily must be a non-negative integer' }, 400);
    await this.state.storage.put('quota:daily', value);
    return j({ ok: true, daily: value });
  }

  async dayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  async quotaView() {
    const daily = await this.state.storage.get('quota:daily');
    if (!Number.isInteger(daily)) return { daily: null, used: 0, remaining: null };
    const today = await this.dayKey();
    const storedDay = await this.state.storage.get('quota:day');
    const used = storedDay === today ? (await this.state.storage.get('quota:used')) || 0 : 0;
    return { daily, used, remaining: Math.max(0, daily - used) };
  }

  async consumeQuota() {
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
