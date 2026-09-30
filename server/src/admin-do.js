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
const MEMBER_STATUSES = new Set(['active', 'sealed']);   // sealed = 不再接受新注册，但现任用户不受影响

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
    const active = list.filter(item => item.status === 'active');
    const quota = await this.quotaView();
    const blocked = (await listAll(this.state.storage, 'block:')).length;
    return j({
      ok: true,
      locked: await this.state.storage.get('cluster:locked') === true,
      servers: list.map(({ rank, status, createdAt, sealedAt }) => ({ rank, status, createdAt, sealedAt: sealedAt || null })),
      counts: {
        total: list.length,
        active: active.length,
        sealed: list.length - active.length,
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
   * 给出一个可接受的候选台号。全部已存在的台都 sealed 时自动追加新台——
   * 「加新服务器」是这里的正常路径，「把老服务器往上合并」在本产品里不存在（plan.md §14.7）。
   */
  async allocate() {
    if (await this.state.storage.get('cluster:locked') === true) return j({ ok: false, error: 'registration locked' }, 423);
    const quota = await this.quotaView();
    if (quota.remaining !== null && quota.remaining <= 0) return j({ ok: false, error: 'daily registration quota exhausted', ...quota }, 429);

    const list = await this.members();
    const open = list.find(item => item.status === 'active');
    if (open) return j({ ok: true, rank: open.rank, joinedNew: false });

    const highest = list.length ? list[list.length - 1].rank : 0;
    if (highest >= MAX_SERVER_NUMBER) return j({ ok: false, error: 'cluster is at rank capacity', rank: highest, max: MAX_SERVER_NUMBER }, 507);
    const rank = highest + 1;
    await this.state.storage.put(rankKey(rank), { rank, status: 'active', createdAt: Date.now() });
    return j({ ok: true, rank, joinedNew: true });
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
