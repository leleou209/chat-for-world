// chat for world · AliasDO（G4-K04c）：老 6 位路由号 → 新 n+6 路由号的投递别名目录
//
// 为什么需要它：老 6 位码里没有服务器号，`routingInstanceFor` 只能把它导回分片前的 `global`。
// 换号之后旧号并没有失效——好友手里存的还是那串 6 位地址，它是**投递地址**，不是垃圾字符串。
// 所以除了 `global` 导流，还需要一份 `老码 → 新路由号` 的目录，否则按旧号来的消息会永远
// 落在已经退役的旧记录上，或者被静默丢弃。
//
// 形状与 NickIndexDO 相同：按哈希分片、单值、一次查询。但它的生命周期语义不同：
// **绑定后不再变更**，到 180 天自动过期并留下 tombstone（不是静默查无此人）。
// 过期后 `resolve` 返回 `state:'expired'`，Worker 据此给发送方点名原因，绝不静默丢弃。
import { jsonResponse as j, requireInternalAdmin, listAll } from './dos.js';
import { aliasShardOf, legacyCodeKey, parseRouteId } from './shard.js';

const LEASE_TTL_MS = 60000;
// 与既有半年清退口径对齐：换号后旧地址继续投递 180 天，之后只保留「已换号」的墓碑。
// 这是产品级时限，不是实现细节；改之前先核对 docs/protocol-schema.md 中的路由号别名时限约定。
export const ALIAS_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const ENTRY_PREFIX = 'alias:';
const STATES = new Set(['leased', 'bound', 'expired']);

function entryKey(oldKey) {
  return ENTRY_PREFIX + oldKey;
}

export class AliasDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  shardBucket() {
    const raw = (this.state && this.state.id && this.state.id.name) || (this.state && this.state.id) || '';
    const id = String(raw);
    return id.startsWith('alias-') ? id.slice('alias-'.length) : null;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/alias/, '') || '/';
    // 整条目录都是内部接缝：resolve 能暴露「某人换过号没有、新号是什么」，
    // claim/commit 能改变投递去向，绝不能从公共分发到达。
    const guard = requireInternalAdmin(request, this.env, sub, '/alias');
    if (guard) return guard;
    try {
      const body = request.method === 'POST' ? await request.json() : {};
      if (sub === '/resolve' && request.method === 'POST') return await this.resolve(body);
      if (sub === '/resolve-batch' && request.method === 'POST') return await this.resolveBatch(body);
      if (sub === '/claim' && request.method === 'POST') return await this.claim(body);
      if (sub === '/preempt' && request.method === 'POST') return await this.preempt(body);
      if (sub === '/commit' && request.method === 'POST') return await this.commit(body);
      if (sub === '/release' && request.method === 'POST') return await this.release(body);
      if (sub === '/stats' && request.method === 'GET') return await this.stats();
      if (sub === '/reset' && request.method === 'POST') return await this.resetAll();
      return j({ ok: false, error: 'unknown alias endpoint', sub }, 404);
    } catch (error) {
      return j({ ok: false, error: String(error && error.message || error) }, 400);
    }
  }

  /** 所有入口共用的校验：老码规范形与分片桶必须对得上，且新地址必须是可解析的集群码。 */
  accept(body, { needRouteId = true } = {}) {
    const old = legacyCodeKey(body && body.old);
    if (old === null) return { error: 'old must be a 6-digit legacy route id', status: 400 };
    const bucket = this.shardBucket();
    if (bucket === null) return { error: 'instance id does not identify an alias shard', status: 500 };
    const expected = aliasShardOf(old);
    if (expected === null || String(expected) !== String(bucket)) {
      return { error: 'legacy route id belongs to another shard', status: 409, shard: bucket, expected };
    }
    const routeId = body && body.routeId !== undefined ? String(body.routeId).trim() : '';
    if (needRouteId) {
      if (routeId === '') return { error: 'routeId required', status: 400 };
      // 别名目标只能是换号后的 n+6 集群码。用 parseRouteId 而不是 routingInstanceFor：
      // 后者会把 6 位码也判成可路由（导回 global），那会让一次错误的换号把旧号指向旧世界。
      if (parseRouteId(routeId) === null) return { error: 'routeId must be a cluster route id', status: 400 };
    }
    return { old, routeId };
  }

  async load(old) {
    const entry = await this.state.storage.get(entryKey(old));
    if (!entry) return null;
    if (entry.state !== 'expired' && Number(entry.expiresAt) <= Date.now()) {
      const expired = {
        ...entry, state: 'expired', routeId: null,
        expiredAt: Date.now(), updatedAt: Date.now()
      };
      await this.state.storage.put(entryKey(old), expired);
      return expired;
    }
    return entry;
  }

  async resolve(body) {
    const checked = this.accept(body, { needRouteId: false });
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const entry = await this.load(checked.old);
    if (!entry) return j({ ok: true, found: false, old: checked.old });
    return j({
      ok: true, found: true, old: checked.old, state: entry.state,
      routeId: entry.state === 'expired' ? null : (entry.routeId || null),
      renumberedAt: Number(entry.renumberedAt) || null,
      expiresAt: Number(entry.expiresAt) || null,
      expiredAt: Number(entry.expiredAt) || null
    });
  }

  /**
   * 批量解析**同一分片桶内**的旧码别名。Worker 扇出按 aliasShardOf 分桶后每桶只调一次，
   * 替代逐目标 /resolve，把 200 人大群的别名解析从 O(目标数) 次 RPC 压到 O(桶数) 次。
   * 单个目标非法/跨桶只影响该条目，不拖垮整批。
   */
  async resolveBatch(body) {
    const rawTargets = Array.isArray(body && body.targets) ? body.targets : [];
    const bucket = this.shardBucket();
    if (bucket === null) return j({ ok: false, error: 'instance id does not identify an alias shard' }, 500);
    const seen = new Set();
    const cleaned = [];
    for (const item of rawTargets) {
      const old = legacyCodeKey(item);
      if (old === null || seen.has(old)) continue;
      seen.add(old);
      cleaned.push(old);
      if (cleaned.length >= 200) break;
    }
    const resolved = {};
    for (const old of cleaned) {
      if (String(aliasShardOf(old)) !== String(bucket)) {
        resolved[old] = { ok: false, error: 'legacy route id belongs to another shard', status: 409 };
        continue;
      }
      const entry = await this.load(old);
      if (!entry) {
        resolved[old] = { ok: true, found: false, old };
        continue;
      }
      resolved[old] = {
        ok: true, found: true, old, state: entry.state,
        routeId: entry.state === 'expired' ? null : (entry.routeId || null),
        renumberedAt: Number(entry.renumberedAt) || null,
        expiresAt: Number(entry.expiresAt) || null,
        expiredAt: Number(entry.expiredAt) || null
      };
    }
    return j({ ok: true, resolved, count: Object.keys(resolved).length });
  }

  /**
   * 占住「这个老号以后投到哪个新号」。与 NickIndex 的 claim 一样**从不自动抢占**：
   * 过期的 leased 条目可能是上一次换号没走完 commit，不是无主地址。抢占只走 /preempt，
   * 且必须带上观察值；bound 条目永不被覆盖。
   */
  async claim(body) {
    const checked = this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const now = Date.now();
    const existing = await this.load(checked.old);
    if (!existing) {
      await this.state.storage.put(entryKey(checked.old), {
        old: checked.old, routeId: checked.routeId, state: 'leased',
        leasedAt: now, leaseExpiresAt: now + LEASE_TTL_MS,
        renumberedAt: now, expiresAt: now + ALIAS_TTL_MS, updatedAt: now
      });
      return j({ ok: true, state: 'leased', ttlMs: LEASE_TTL_MS, expiresAt: now + ALIAS_TTL_MS });
    }
    if (existing.state === 'expired') {
      return j({ ok: false, error: 'alias already expired', state: 'expired', expiredAt: existing.expiredAt }, 410);
    }
    if (existing.routeId === checked.routeId) {
      // 同一个换号重试：幂等续租，避免「账号已建好但 commit 丢失」变成死锁。
      if (existing.state === 'leased') {
        existing.leasedAt = now;
        existing.leaseExpiresAt = now + LEASE_TTL_MS;
      }
      existing.updatedAt = now;
      await this.state.storage.put(entryKey(checked.old), existing);
      return j({ ok: true, state: existing.state, reclaimed: true, ttlMs: LEASE_TTL_MS, expiresAt: existing.expiresAt });
    }
    return j({
      ok: false, error: 'alias is held',
      held: {
        state: existing.state, routeId: existing.routeId,
        leaseExpiresAt: Number(existing.leaseExpiresAt) || null
      }
    }, 409);
  }

  async preempt(body) {
    const checked = this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const observedRouteId = String(body && body.observedRouteId || '').trim();
    const observedState = String(body && body.observedState || '').trim();
    const observedLease = Number(body && body.observedLeaseExpiresAt) || 0;
    if (!observedRouteId || !STATES.has(observedState)) return j({ ok: false, error: 'observedRouteId and observedState required' }, 400);
    if (observedRouteId === checked.routeId) return j({ ok: false, error: 'cannot preempt your own entry' }, 400);
    const now = Date.now();
    const existing = await this.load(checked.old);
    if (!existing) return j({ ok: false, error: 'entry is gone, restart the claim' }, 409);
    if (existing.routeId !== observedRouteId || existing.state !== observedState) {
      return j({ ok: false, error: 'holder changed since your observation', held: { state: existing.state, routeId: existing.routeId } }, 409);
    }
    // 只有**已过期的 leased** 才能被抢占。bound 与未过期租约都不行——
    // 「过期只代表上次没走完」这条口径在昵称锁上成立，在这里同样成立。
    if (existing.state !== 'leased' || Number(existing.leaseExpiresAt) > now || Number(existing.leaseExpiresAt) !== observedLease) {
      return j({ ok: false, error: 'held alias is still live or observation is stale', held: { state: existing.state, routeId: existing.routeId } }, 409);
    }
    await this.state.storage.put(entryKey(checked.old), {
      old: checked.old, routeId: checked.routeId, state: 'leased',
      leasedAt: now, leaseExpiresAt: now + LEASE_TTL_MS,
      renumberedAt: existing.renumberedAt || now, expiresAt: existing.expiresAt,
      updatedAt: now, preemptedFrom: existing.routeId
    });
    return j({ ok: true, state: 'leased', preempted: true, ttlMs: LEASE_TTL_MS });
  }

  async commit(body) {
    const checked = this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.load(checked.old);
    if (!existing) return j({ ok: false, error: 'lease is gone' }, 410);
    if (existing.state === 'expired') return j({ ok: false, error: 'alias already expired' }, 410);
    if (existing.routeId !== checked.routeId) return j({ ok: false, error: 'not the lease holder', state: existing.state }, 409);
    if (existing.state === 'bound') return j({ ok: true, state: 'bound', existed: true });
    const now = Date.now();
    await this.state.storage.put(entryKey(checked.old), {
      ...existing, state: 'bound', leaseExpiresAt: null, committedAt: now, updatedAt: now
    });
    return j({ ok: true, state: 'bound', existed: false });
  }

  async release(body) {
    const checked = this.accept(body);
    if (checked.error) return j({ ok: false, error: checked.error, status: checked.status }, checked.status);
    const existing = await this.load(checked.old);
    if (!existing) return j({ ok: true, released: false, gone: true });
    if (existing.routeId !== checked.routeId) {
      return j({ ok: false, error: 'not the lease holder', holderState: existing.state }, 409);
    }
    // bound 是已完成的换号，不能因为一次补偿调用被撤销；只有还没提交的租约可以放掉。
    if (existing.state === 'bound') return j({ ok: false, error: 'alias is already bound' }, 409);
    await this.state.storage.delete(entryKey(checked.old));
    return j({ ok: true, released: true, state: existing.state });
  }

  async stats() {
    const entries = await listAll(this.state.storage, ENTRY_PREFIX);
    const byState = { leased: 0, bound: 0, expired: 0, other: 0 };
    for (const [, value] of entries) {
      if (value && STATES.has(value.state)) byState[value.state] += 1;
      else byState.other += 1;
    }
    return j({ ok: true, shard: this.shardBucket(), total: entries.length, byState, ttlMs: ALIAS_TTL_MS });
  }

  async resetAll() {
    const entries = await listAll(this.state.storage, '');
    let deleted = 0;
    for (const [key] of entries) {
      await this.state.storage.delete(key);
      deleted++;
    }
    return j({ ok: true, deleted });
  }
}
