// chat for world · NickIndexDO（G4-K05）：全集群昵称**唯一性锁**
//
// 它是锁，不是查询目录（plan.md §14.3/§14.4）。区别在于失败时的行为：目录查不到就返回空，
// 锁查不到就意味着「这个名字当前无主」，必须当场占住。昵称在整个集群内全局唯一，所以
// **未来的每一台 UserDO 都必须问同一个东西**——把唯一性留在各台自己的索引里，
// 第二台注册就没有办法知道第一台上已经有人叫「阿鲸」。
//
// 一条关于自身能力的诚实边界：本 DO **不知道某个路由号是否真的存在**。跨 DO 没有事务，
// 也没有反向查询接缝，所以「条目在，人没了」这种僵尸状态只能由调用方（Worker）回查后判定，
// 再带着观察值走 `/preempt` 的 CAS（§14.4 的三步协议）。`claim` 因此**从不自动抢占**——
// 包括过期的 leased 条目：过期只说明上次注册没走完 commit，不等于那个账号不存在。
// 把回查塞进本 DO 会造出第二套分片寻址，违反 §14.10 不变量③。
import { jsonResponse as j, requireInternalAdmin, nickKey, listAll } from './dos.js';
import { nickShardOf, routingInstanceFor } from './shard.js';

// 租约时长：60 秒。这个数字决定「注册中途崩溃」后昵称被白占多久，也决定并发注册同一昵称时
// 第二个人最多等多久。它属于协议级数值，改之前先想清楚（同 nickShardOf 的桶数）。
const LEASE_TTL_MS = 60000;

const ENTRY_PREFIX = 'nick:';
const STATES = new Set(['leased', 'bound']);

function entryKey(nickK) {
  return ENTRY_PREFIX + nickK;
}

export class NickIndexDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  /**
   * 本实例负责哪个哈希桶。`id` 由 Worker 用 `nickShardOf()` 生成，这里**复算一次**并对不上就拒——
   * 不是防御外部（本 DO 只接受内部调用），而是防未来某个调用方自己拼实例名把条目写进错误的桶：
   * 同一个昵称落在两个桶里，唯一性锁当场失效，而这种损坏是查不出来的（每个桶都说自己没冲突）。
   */
  shardBucket() {
    const raw = (this.state && this.state.id && this.state.id.name) || (this.state && this.state.id) || '';
    const id = String(raw);
    return id.startsWith('nick-') ? id.slice('nick-'.length) : null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/nick/, '') || '/';
    // 整个 DO 都是集群内部接缝：claim/commit/release 若可外部调用，任何人都能占住或释放别人的昵称，
    // 而 lookup 是一个「某昵称是否存在」的权威侦察面。一律要求内部令牌（同 AdminDO 的口径）。
    const guard = requireInternalAdmin(request, this.env, sub, '/nick');
    if (guard) return guard;
    try {
      const body = request.method === 'POST' ? await request.json() : {};
      if (sub === '/claim' && request.method === 'POST') return await this.claim(body);
      if (sub === '/preempt' && request.method === 'POST') return await this.preempt(body);
      if (sub === '/commit' && request.method === 'POST') return await this.commit(body);
      if (sub === '/release' && request.method === 'POST') return await this.release(body);
      if (sub === '/adopt' && request.method === 'POST') return await this.adopt(body);
      if (sub === '/rekey' && request.method === 'POST') return await this.rekey(body);
      if (sub === '/peek' && request.method === 'POST') return await this.peek(body);
      if (sub === '/lookup' && request.method === 'POST') return await this.lookup(body);
      if (sub === '/stats' && request.method === 'GET') return await this.stats();
      return j({ ok: false, error: 'unknown nick index endpoint', sub }, 404);
    } catch (error) {
      return j({ ok: false, error: String(error && error.message || error) }, 400);
    }
  }

  async entry(nick) {
    const key = nickKey(nick);
    if (!key) return null;
    return this.state.storage.get(entryKey(key));
  }

  /**
   * 所有改动入口共用的校验：昵称规格与账号侧 `bootstrap` 的规则一致（trim 后 2–16），
   * 且持有者必须是**可路由**的号。这里刻意只调 `shard.js`，不在本地重写任何解析。
   */
  async accept(body, { needRouteId = true } = {}) {
    const nick = String(body && body.nick || '').trim();
    if (nick.length < 2 || nick.length > 16) return { error: 'nick length 2-16', status: 400 };
    const key = nickKey(nick);
    if (!key) return { error: 'nick normalizes to empty', status: 400 };
    const bucket = this.shardBucket();
    if (bucket === null) return { error: 'instance id does not identify a nick shard', status: 500 };
    const expected = nickShardOf(key);
    if (expected === null || String(expected) !== String(bucket)) {
      return { error: 'nick belongs to another shard', status: 409, shard: bucket, expected };
    }
    const routeId = body && body.routeId !== undefined ? String(body.routeId).trim() : '';
    if (needRouteId) {
      if (!routeId) return { error: 'routeId required', status: 400 };
      // 老 6 位码同样是合法持有者（K04a 之前注册的全部账号），所以这里验的是「可路由」
      // 而不是「符合 n+6」——用 parseRouteId 会把存量账号全部拒掉。
      if (routingInstanceFor(routeId) === null) return { error: 'routeId is not routable', status: 400 };
    } else if (routeId && routingInstanceFor(routeId) === null) {
      return { error: 'routeId is not routable', status: 400 };
    }
    return { key, nick, routeId, fp: body && body.fp ? String(body.fp).trim().slice(0, 80) : null };
  }

  /** 条目当前是否有主：bound 恒有主；leased 只在未过期时有主。 */
  static isLive(entry, now) {
    if (!entry) return false;
    if (entry.state === 'bound') return true;
    return entry.state === 'leased' && Number(entry.leaseExpiresAt) > now;
  }

  async claim(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const now = Date.now();
    const key = checked.key;
    const existing = await this.state.storage.get(entryKey(key));
    if (!existing) {
      await this.state.storage.put(entryKey(key), {
        nickKey: key, routeId: checked.routeId, fp: checked.fp,
        state: 'leased', leasedAt: now, leaseExpiresAt: now + LEASE_TTL_MS, updatedAt: now
      });
      return j({ ok: true, held: null, ttlMs: LEASE_TTL_MS });
    }
    if (existing.routeId === checked.routeId) {
      // 同一个人重试：幂等续租，不重新排队。缺这条会让「写账号成功但 commit 丢失后的重试」
      // 变成永远抢不动的死锁——正是 §14.4 点名要防的那种退化。
      existing.updatedAt = now;
      if (checked.fp) existing.fp = checked.fp;
      if (existing.state === 'leased') {
        existing.leasedAt = now;
        existing.leaseExpiresAt = now + LEASE_TTL_MS;
      }
      await this.state.storage.put(entryKey(key), existing);
      return j({ ok: true, reclaimed: true, state: existing.state, ttlMs: LEASE_TTL_MS });
    }
    // **本方法绝不自动抢占别人的条目**，哪怕租约已经过期。
    // 「过期」只意味着上一次注册没走完 commit，并不等于那个账号不存在——建构 104 之后
    // 有一条真实路径会造出这种条目：注册成功但 commit 丢失，条目停在 leased 而人确实活着。
    // 按过期就抢会把一个真实账号的名字让给陌生人。抢占只走 /preempt，且必须带上
    // 「我回查过这个持有者不存在」的观察值做 CAS。
    return j({
      ok: false, error: 'nick is held', held: {
        state: existing.state, routeId: existing.routeId,
        live: NickIndexDO.isLive(existing, now),
        leaseExpiresAt: Number(existing.leaseExpiresAt) || null
      }
    }, 409);
  }

  /**
   * 带 CAS 的抢占：调用方必须交出它**观察到**的持有者与状态，本方法只在两者仍然吻合时改条目。
   * 为什么不能只判「条目是不是我的」：两个注册者可能同时看到同一个僵尸持有者，若无 CAS，
   * 后写的那一个会把前一个刚抢成功的新条目当成僵尸直接抹掉——那是丢更新，而且不报任何错。
   */
  async preempt(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const observedId = String(body && body.observedRouteId || '').trim();
    const observedState = String(body && body.observedState || '').trim();
    if (!observedId || !STATES.has(observedState)) return j({ ok: false, error: 'observedRouteId and observedState required' }, 400);
    if (observedId === checked.routeId) return j({ ok: false, error: 'cannot preempt your own entry' }, 400);
    const now = Date.now();
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing) return j({ ok: false, error: 'entry is gone, restart the claim' }, 409);
    if (existing.routeId !== observedId || existing.state !== observedState) {
      return j({ ok: false, error: 'holder changed since your observation', held: { state: existing.state, routeId: existing.routeId } }, 409);
    }
    await this.state.storage.put(entryKey(checked.key), {
      nickKey: checked.key, routeId: checked.routeId, fp: checked.fp || existing.fp || null,
      state: 'leased', leasedAt: now, leaseExpiresAt: now + LEASE_TTL_MS, updatedAt: now,
      preemptedFrom: existing.routeId, preemptedFromState: existing.state, preemptedAt: now
    });
    return j({ ok: true, preempted: true, preemptedFrom: existing.routeId, ttlMs: LEASE_TTL_MS });
  }

  async commit(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing) return j({ ok: false, error: 'lease is gone', state: null }, 410);
    if (existing.routeId !== checked.routeId) return j({ ok: false, error: 'not the lease holder', state: existing.state }, 409);
    if (existing.state === 'bound') return j({ ok: true, existed: true, state: 'bound' });
    const now = Date.now();
    await this.state.storage.put(entryKey(checked.key), {
      ...existing, state: 'bound', fp: checked.fp || existing.fp || null,
      leaseExpiresAt: null, committedAt: now, updatedAt: now
    });
    return j({ ok: true, existed: false, state: 'bound' });
  }

  async release(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing) return j({ ok: true, released: false, gone: true });
    // 关键一条：租约过期后可能已被别人抢占，此时**不能**让上一个失败者把自己的旧条目删掉。
    if (existing.routeId !== checked.routeId) {
      return j({ ok: false, error: 'not the lease holder', holderState: existing.state }, 409);
    }
    await this.state.storage.delete(entryKey(checked.key));
    return j({ ok: true, released: true, state: existing.state });
  }

  /**
   * 把「名字其实已经属于某个已存在的账号」这件事如实登记成 bound。
   * 用途是建构 104 遗留索引的**首次触碰即迁移**：K04b 之前老账号只在 RegistryDO 有自己的索引，
   * 锁第一次见到某个昵称时先回查老索引，命中就直接登记成 bound，于是老名字从此也受这把锁保护。
   */
  async adopt(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const now = Date.now();
    const existing = await this.state.storage.get(entryKey(checked.key));
    // adopt 只用于「锁对这个名字还没有表态」或「同一个持有者从 leased 修成 bound」。
    // 任何**别人**的条目都不许被 adopt 覆盖——那必须走 /preempt 的 CAS。少了这条，
    // 一次误判的旧索引读取就能把活人的名字改到另一个人头上，而这是唯一性锁最坏的失效。
    if (existing && existing.routeId !== checked.routeId) {
      return j({ ok: false, error: 'entry belongs to another holder, use preempt', state: existing.state }, 409);
    }
    await this.state.storage.put(entryKey(checked.key), {
      nickKey: checked.key, routeId: checked.routeId, fp: checked.fp || (existing && existing.fp) || null,
      state: 'bound', leasedAt: null, leaseExpiresAt: null, committedAt: now, updatedAt: now,
      adopted: true
    });
    return j({ ok: true, state: 'bound', replaced: !!existing });
  }

  /**
   * 换号时把昵称锁从旧号搬到新号（G4-K04c）。
   *
   * 必须搬而不是「留着旧条目再给新号加一条」：一个昵称只能有一个持有者，两条记录会让
   * `bootstrap` 继续撞旧号、`lookup` 仍返回已经退役的地址。这里只允许旧持有者这次换号
   * 的 `from → to`，任何第三方条目一律 409，不能借换号把别人的名字改走。
   */
  async rekey(body) {
    const checked = await this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const from = String(body && body.from || '').trim();
    if (!from || routingInstanceFor(from) === null) return j({ ok: false, error: 'from must be a routable route id' }, 400);
    if (from === checked.routeId) return j({ ok: true, state: 'bound', already: true });
    const now = Date.now();
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing) {
      // 老账号可能从未在锁里登记（K04b 之前的索引还没被触碰）。换号是它第一次进锁，
      // 直接登记成 bound，否则新号以后自举/被搜索都会落空。
      await this.state.storage.put(entryKey(checked.key), {
        nickKey: checked.key, routeId: checked.routeId, fp: checked.fp || null,
        state: 'bound', leasedAt: null, leaseExpiresAt: null, committedAt: now,
        updatedAt: now, rekeyedFrom: from, adopted: true
      });
      return j({ ok: true, state: 'bound', adopted: true });
    }
    if (existing.routeId === checked.routeId) return j({ ok: true, state: existing.state, already: true });
    if (existing.routeId !== from) {
      return j({ ok: false, error: 'nick is held by another route id', holderState: existing.state }, 409);
    }
    await this.state.storage.put(entryKey(checked.key), {
      ...existing, routeId: checked.routeId, fp: checked.fp || existing.fp || null,
      state: 'bound', leasedAt: null, leaseExpiresAt: null,
      committedAt: existing.committedAt || now, updatedAt: now,
      rekeyedFrom: from, rekeyedAt: now
    });
    return j({ ok: true, state: 'bound', rekeyedFrom: from });
  }

  async peek(body) {
    const checked = await this.accept(body, { needRouteId: false });
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing) return j({ ok: true, found: false, state: null });
    return j({
      ok: true, found: true, state: existing.state, routeId: existing.routeId,
      live: NickIndexDO.isLive(existing, Date.now()),
      leaseExpiresAt: Number(existing.leaseExpiresAt) || null
    });
  }

  /**
   * 搜索入口：**只暴露 bound**。一个还停在 leased 的昵称意味着账号可能根本没写成功，
   * 把它当成可添加的联系人会在对面留下查无此人。
   */
  async lookup(body) {
    const checked = await this.accept(body, { needRouteId: false });
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.state.storage.get(entryKey(checked.key));
    if (!existing || existing.state !== 'bound') return j({ ok: true, found: false, routeId: null, fp: null });
    return j({ ok: true, found: true, routeId: existing.routeId, fp: existing.fp || null });
  }

  async stats() {
    const entries = await listAll(this.state.storage, ENTRY_PREFIX);
    const byState = { leased: 0, bound: 0, other: 0 };
    for (const [, value] of entries) {
      if (value && STATES.has(value.state)) byState[value.state] += 1;
      else byState.other += 1;
    }
    return j({
      ok: true,
      shard: this.shardBucket(),
      total: entries.length,
      // 只回计数：条目里的昵称与路由号属于账号数据，管理面要看得更多得走 K07 的受控列表。
      byState,
      leaseTtlMs: LEASE_TTL_MS
    });
  }
}
