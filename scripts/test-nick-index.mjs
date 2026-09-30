// chat for world · NickIndexDO 昵称唯一性锁门禁（G4-K05）
//
// 这块的验收重心不是「锁能占住」——那太容易测，也太容易假绿。真正会出事的是四件事：
// ① 占住之后注册中途失败，名字被永久白占（死锁制造机）；
// ② 「租约过期」被当成「无主」，于是**活着的账号**的名字被让给陌生人；
// ③ 锁与建构 104 那份老索引口径不一致，出现两边各说一套；
// ④ 锁或回查口从公共分发漏到外部，任何人都能占/放别人的名字。
// 所以每条拒绝用例都配一条镜像的接受用例，且夹具用**真实的 RegistryDO 与真实的 NickIndexDO**，
// 而不是打桩——打桩会让分片寻址与「条目写进错误的桶」这类失效根本不会被触发。
import assert from 'node:assert/strict';
import { RegistryDO, nickKey } from '../server/src/dos.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import worker from '../server/src/worker.js';
import { formatRouteId, nickShardOf, routingInstanceFor } from '../server/src/shard.js';

const TOKEN = 'nick-gate-token';
const RANKS = [1, 2, 7];                              // §6.1b：集群夹具须覆盖 ≥3 个 rank
const CODES = RANKS.map(rank => formatRouteId(rank, 111111 + rank));
const LEGACY_CODE = '588 459';                        // 建构 104 之前注册的账号形状

class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.get(String(key)); }
  async put(key, value) { this.values.set(String(key), value); }
  async delete(key) { this.values.delete(String(key)); }
  async list(options = {}) {
    const prefix = String(options.prefix || '');
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)));
  }
}

function api(pathname, method = 'POST', value, headers = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (value !== undefined) init.body = JSON.stringify(value);
  return new Request(`https://nick.test${pathname}`, init);
}
async function out(response) { return { status: response.status, body: await response.json() }; }

/**
 * 真 DO 组成的假 namespace：按实例名惰性建真 DO，并记录每次抵达的实例与路径。
 * 记录是必需的——「锁有没有被问」只能从调用面看出来，光看返回值分不出「查过且无主」
 * 与「根本没查」。
 */
function namespaceFor(Class, label, sink, env) {
  const instances = new Map();
  const plainOf = id => id.slice(label.length + 1);
  function instantiate(plain) {
    if (!instances.has(plain)) instances.set(plain, new Class({ id: plain, storage: new MemoryStorage() }, env));
    return instances.get(plain);
  }
  return {
    idFromName: name => `${label}/${name}`,
    // 测试侧要能在第一次网络调用**之前**就拿实例写种子数据，所以取实例走 instantiate，
    // 而不是依赖 get() 的副作用（否则 seedAccount 在空 namespace 上取到 undefined，
    // 报错会长成「Cannot read properties of undefined」，看着像实现有 bug）。
    instantiate,
    instances,
    get(id) {
      const instance = instantiate(plainOf(id));
      return {
        fetch: async request => {
          const path = new URL(request.url).pathname;
          const raw = request.method === 'GET' ? '' : await request.text();
          sink.push({ label, id: plainOf(id), path, body: raw });
          // 内部编排把 body 读过一次，转发前必须原样重建，否则 DO 收到空请求。
          return instance.fetch(new Request(request.url, {
            method: request.method, headers: request.headers, body: request.method === 'GET' ? undefined : raw
          }));
        }
      };
    }
  };
}

function buildEnv(options = {}) {
  const calls = [];
  const registryNamespace = namespaceFor(RegistryDO, 'REGISTRY', calls, { ADMIN_RESET_TOKEN: TOKEN });
  if (options.failRegistryBootstrap) {
    // 故障注入：让注册表在**已经占位之后**才失败。补偿路径（失败必须 release）只有这种
    // 时序能触发——靠前置校验失败是走不到 else 支路的，那样这条门禁等于没验。
    const realGet = registryNamespace.get;
    registryNamespace.get = id => {
      const instance = registryNamespace.instantiate(id.slice('REGISTRY/'.length));
      return {
        fetch: async request => {
          const path = new URL(request.url).pathname;
          const raw = request.method === 'GET' ? '' : await request.text();
          if (path === '/registry/bootstrap') {
            return new Response(JSON.stringify({ ok: false, error: 'injected registry failure' }), { status: 500 });
          }
          return instance.fetch(new Request(request.url, {
            method: request.method, headers: request.headers, body: request.method === 'GET' ? undefined : raw
          }));
        }
      };
    };
  }
  const env = {
    REGISTRY: registryNamespace,
    NICKINDEX: options.noNickIndex ? undefined : namespaceFor(NickIndexDO, 'NICKINDEX', calls, { ADMIN_RESET_TOKEN: TOKEN }),
    ADMIN_RESET_TOKEN: TOKEN,
    CFW_ENV: 'dev'
  };
  return { env, calls };
}
function ipOf(tag) { return { 'cf-connecting-ip': `10.20.${tag}` }; }
// G4-K04b 之后账号记录住在**自己那一台**：夹具必须按路由号取实例，否则把集群码的种子数据写进
// global，路由测试会因为「查无此人」而红——那种红是实现的功劳，不是实现的病。
const registryFor = (env, code) => env.REGISTRY.instantiate(routingInstanceFor(code) || 'global');
const lockFor = (env, nick) => env.NICKINDEX.instantiate('nick-' + nickShardOf(nickKey(nick)));
// DO 的 storage 一律异步。夹具里漏掉一个 await，断言就会拿 Promise 去比字段，
// 报出「CAS 失败但仍然改了条目」这种**听起来像实现有 bug**的假警报——所以统一走这两个助手。
const entryOf = (instance, nick) => instance.state.storage.get('nick:' + nickKey(nick));
const userOf = (env, code) => registryFor(env, code).state.storage.get('user:' + code);
async function expireLease(instance, nick, ageMs = 1) {
  const key = 'nick:' + nickKey(nick);
  const current = await instance.state.storage.get(key);
  await instance.state.storage.put(key, { ...current, leaseExpiresAt: Date.now() - ageMs });
}

/** 直接往注册表塞一个账号，形状与 /identity + /bootstrap 走完之后一致。 */
async function seedAccount(env, { code, nick, fp, listed = true }) {
  const store = registryFor(env, code).state.storage;
  await store.put('user:' + code, { code, fp, nick: nick || null, listed, lastSeen: Date.now(), created: Date.now(), devices: [] });
  await store.put('fp:' + fp, code);
  if (nick && listed) await store.put('nick:' + nickKey(nick), { codes: [code] });
}

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) {
    gates.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`);
  }
}

/* ── N-00 夹具自检：这套桩必须分辨得出「问了锁」与「没问锁」 ───────── */
await gate('N-00 夹具自检：能分辨问锁与不问锁，且昵称真的散到多个桶', async () => {
  const { env, calls } = buildEnv();
  await seedAccount(env, { code: CODES[0], fp: 'FP-A' });
  const answer = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: '阿鲸' }, ipOf(1)), env));
  assert.equal(answer.status, 200, `合法注册未通过：${JSON.stringify(answer.body)}`);
  const lockCalls = calls.filter(call => call.label === 'NICKINDEX');
  assert.ok(lockCalls.length >= 2, `注册一次只打了 ${lockCalls.length} 次锁——夹具没能证明锁被问起`);
  assert.ok(lockCalls.every(call => call.id.startsWith('nick-')), `锁实例名不像按哈希分片：${lockCalls[0].id}`);

  // 镜像：摘掉锁绑定后同一次注册必须失败，而不是「跳过检查照样成功」
  const without = buildEnv({ noNickIndex: true });
  await seedAccount(without.env, { code: CODES[1], fp: 'FP-B' });
  const blocked = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '深潜者' }, ipOf(2)), without.env));
  assert.equal(blocked.status, 503, '锁不可用时注册静默成功了——那等于唯一性检查被跳过');
  assert.equal(await entryOf(registryFor(without.env, CODES[1]), '深潜者'), undefined,
    '锁不可用却已经写了账号侧索引');

  const buckets = new Set(['阿鲸', '深潜者', '小鲸', '潜水员', '海牛', '水手'].map(nick => nickShardOf(nickKey(nick))));
  assert.ok(buckets.size >= 3, `六个昵称只落在 ${buckets.size} 个桶，夹具覆盖不到多分片`);
});

/* ── N-01 状态机：leased → bound，且 lookup 只认 bound ─────────────── */
await gate('N-01 claim→commit 状态机；搜索不得看见未提交的租约', async () => {
  const { env } = buildEnv();
  await seedAccount(env, { code: CODES[2], fp: 'FP-C' });
  const nick = '灯塔守';
  const claimed = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[2], nick }, ipOf(3)), env));
  assert.equal(claimed.status, 200);
  const lock = lockFor(env, nick);
  const entry = await entryOf(lock, nick);
  assert.equal(entry.state, 'bound', `注册成功后条目应是 bound，实际 ${entry.state}`);
  assert.equal(entry.routeId, CODES[2]);
  const peek = await out(await lock.fetch(api('/nick/peek', 'POST', { nick }, { 'x-internal-admin': TOKEN })));
  assert.equal(peek.body.state, 'bound');
  // 未提交的租约对搜索必须不可见：否则对面会拿到一个查无此人的联系人。
  // 注意要用**该昵称自己的桶实例**——'半提交' 与 '灯塔守' 不同桶，拿错实例会被 DO 的
  // 分片守卫拒成 409，那不是被测行为（N-09 才是故意去撞那条守卫的）。
  const halfLock = lockFor(env, '半提交');
  const half = await out(await halfLock.fetch(api('/nick/claim', 'POST', { nick: '半提交', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  assert.equal(half.status, 200, `同桶实例上的占位被拒：${JSON.stringify(half.body)}`);
  const lookup = await out(await halfLock.fetch(api('/nick/lookup', 'POST', { nick: '半提交' }, { 'x-internal-admin': TOKEN })));
  assert.equal(lookup.body.found, false, '搜索能看见停在 leased 的名字，会在对面留下查无此人');
  assert.equal(lookup.body.routeId, null);
});

/* ── N-02 被 stage-plan 点名的那条：claim 后故意不 commit ──────────── */
await gate('N-02 claim 后故意不 commit，第二次注册仍必须成功（缺此条锁会退化成死锁制造机）', async () => {
  const { env } = buildEnv();
  // 故意**不**给 CODES[0] 建账号：这条用例测的就是 §14.4 点名的最坏失败——
  // 「占位成功而账号写失败 ⇒ 昵称被永久占住查无此人」。N-03 是它的对偶（人活着，只是 commit 丢了）。
  const lock = lockFor(env, '占位者');
  const first = await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '占位者', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  assert.equal(first.status, 200, '第一次占位失败');
  const nothing = await out(await worker.fetch(api('/registry/account?code=' + encodeURIComponent(CODES[0]), 'GET', undefined, { ...ipOf(25), 'x-internal-admin': TOKEN }), env));
  assert.equal(nothing.body.exists, false, '夹具失效：占位者其实有账号，这条测的就成了 N-03 的僵尸续租');
  // 什么都不 commit，并把租约改到已过期（等价于注册中途崩溃 + 60 秒已过）
  await expireLease(lock, '占位者');
  await seedAccount(env, { code: CODES[1], fp: 'FP-E' });
  const second = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '占位者' }, ipOf(4)), env));
  assert.equal(second.status, 200, `占位没走完就把名字永久占住了：${JSON.stringify(second.body)}`);
  const entry = await entryOf(lock, '占位者');
  assert.equal(entry.state, 'bound');
  assert.equal(entry.routeId, CODES[1]);
  assert.equal(entry.preemptedFrom, CODES[0], '抢占没有留下「接替了谁」的痕迹，事后无法归因');
});

/* ── N-03 过期 ≠ 无主：账号活着时绝不放名字 ───────────────────────── */
await gate('N-03 租约过期但账号确实存在 → 不得让给陌生人，且要自愈成 bound', async () => {
  const { env } = buildEnv();
  await seedAccount(env, { code: CODES[0], nick: '活人占名', fp: 'FP-F', listed: true });
  const lock = lockFor(env, '活人占名');
  // 模拟「注册成功但 commit 丢失」：条目停在 leased，而账号真实存在
  await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '活人占名', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  await expireLease(lock, '活人占名');
  await seedAccount(env, { code: CODES[1], fp: 'FP-G' });
  const thief = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '活人占名' }, ipOf(5)), env));
  assert.equal(thief.status, 409, '账号还活着，名字却因为租约过期被让给了陌生人');
  const entry = await entryOf(lock, '活人占名');
  assert.equal(entry.routeId, CODES[0], '持有者被改了');
  assert.equal(entry.state, 'bound', '过期租约 + 真人存在时应当修成 bound，否则原主以后每次注册都会被自己绊住');
  // 镜像：原主自己重试必须能成功（幂等续租 + commit）
  const owner = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: '活人占名' }, ipOf(6)), env));
  assert.equal(owner.status, 200, `原主改名回自己却被拒：${JSON.stringify(owner.body)}`);
});

/* ── N-04 claim 从不自动抢占（抢占只走带 CAS 的 /preempt） ─────────── */
await gate('N-04 claim 面对别人的条目一律 409，抢占必须走 /preempt', async () => {
  const { env } = buildEnv();
  const lock = lockFor(env, '被占的名字');
  await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '被占的名字', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  const clash = await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '被占的名字', routeId: CODES[1] }, { 'x-internal-admin': TOKEN })));
  assert.equal(clash.status, 409, 'claim 把别人的条目当成可抢占');
  assert.equal(clash.body.held.routeId, CODES[0]);
  const stalePreempt = await out(await lock.fetch(api('/nick/preempt', 'POST', {
    nick: '被占的名字', routeId: CODES[1], observedRouteId: '不存在的号', observedState: 'bound'
  }, { 'x-internal-admin': TOKEN })));
  assert.equal(stalePreempt.status, 409, '观察值不符却完成了抢占（CAS 没生效）');
  assert.equal((await entryOf(lock, '被占的名字')).routeId, CODES[0], 'CAS 失败但仍然改了条目');
  // commit 与 release 同样只认持有者：否则任何人报一个昵称名就能把别人的租约提交成自己的，
  // 或者把别人正占着名字的活动注册解掉。
  const foreignCommit = await out(await lock.fetch(api('/nick/commit', 'POST', { nick: '被占的名字', routeId: CODES[1] }, { 'x-internal-admin': TOKEN })));
  assert.equal(foreignCommit.status, 409, '非持有者 commit 成功');
  assert.equal((await entryOf(lock, '被占的名字')).state, 'leased', '非持有者的 commit 改了条目状态');
  const foreignRelease = await out(await lock.fetch(api('/nick/release', 'POST', { nick: '被占的名字', routeId: CODES[1] }, { 'x-internal-admin': TOKEN })));
  assert.equal(foreignRelease.status, 409, '非持有者 release 成功，任何人可解别人的锁');
  assert.ok(await entryOf(lock, '被占的名字'), '别人的租约被解掉了');
  const foreignAdopt = await out(await lock.fetch(api('/nick/adopt', 'POST', { nick: '被占的名字', routeId: CODES[2] }, { 'x-internal-admin': TOKEN })));
  assert.equal(foreignAdopt.status, 409, 'adopt 可以覆盖别人的条目，绕过回查与 CAS');
  assert.equal((await entryOf(lock, '被占的名字')).routeId, CODES[0]);
});

await gate('N-05 两个注册者同时看到同一个僵尸：恰一个抢到，另一个拿到点名冲突', async () => {
  const { env } = buildEnv();
  const lock = lockFor(env, '僵尸名');
  await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '僵尸名', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  await expireLease(lock, '僵尸名');
  const observed = { nick: '僵尸名', observedRouteId: CODES[0], observedState: 'leased' };
  const both = await Promise.all([
    out(await lock.fetch(api('/nick/preempt', 'POST', { ...observed, routeId: CODES[1] }, { 'x-internal-admin': TOKEN }))),
    out(await lock.fetch(api('/nick/preempt', 'POST', { ...observed, routeId: CODES[2] }, { 'x-internal-admin': TOKEN })))
  ]);
  const won = both.filter(item => item.status === 200);
  const lost = both.filter(item => item.status === 409);
  assert.equal(won.length, 1, `并发抢占出现了 ${won.length} 个胜者——锁没锁住`);
  assert.equal(lost.length, 1);
  assert.match(lost[0].body.error, /holder changed/, '落败方收到的不是「观察值已过期」这类可重试的原因');
  const holders = [CODES[1], CODES[2]];
  assert.ok(holders.includes((await entryOf(lock, '僵尸名')).routeId));
});

/* ── N-06/N-07 改名与取消自举：老口径必须逐字对齐 ─────────────────── */
await gate('N-06 改名释放旧名字，旧名字随即可以被他人占住', async () => {
  const { env } = buildEnv();
  // 必须用**存量形状**（6 位码，账号与建构 104 那份旧索引都在 global）来验「本人重自举」：
  // Worker 的首触迁移只问 global 的旧索引，若把账号种到分片上，这条分支根本走不到——
  // 我第一版就是这么悄悄丢了威力，是变异检查（把误拒注回实现里却压不红任何用例）发现的。
  await seedAccount(env, { code: LEGACY_CODE, nick: '旧名字', fp: 'FP-H', listed: true });
  await seedAccount(env, { code: CODES[1], fp: 'FP-I' });
  // 先把旧名字**经锁**走一遍：不经过锁的话这条用例测不到「改名要放掉旧名字」，
  // 因为旧名字在锁里压根没有条目，释放一个不存在的条目永远是绿的。
  const selfAgain = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: LEGACY_CODE, nick: '旧名字' }, ipOf(24)), env));
  assert.equal(selfAgain.status, 200, `给自己已经持有的名字再自举一次被拒：${JSON.stringify(selfAgain.body)}`);
  assert.equal((await entryOf(lockFor(env, '旧名字'), '旧名字')).state, 'bound');
  const rename = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: LEGACY_CODE, nick: '新名字' }, ipOf(7)), env));
  assert.equal(rename.status, 200);
  assert.equal((await entryOf(lockFor(env, '新名字'), '新名字')).state, 'bound');
  const oldEntry = await entryOf(lockFor(env, '旧名字'), '旧名字');
  assert.equal(oldEntry, undefined, `改名后旧名字仍被占住：${JSON.stringify(oldEntry)}`);
  const taker = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '旧名字' }, ipOf(8)), env));
  assert.equal(taker.status, 200, '旧名字没释放，别人永远注册不进来');
});

await gate('N-07 取消自举：名字让出来，但账号仍能凭昵称+密码找回（与建构 104 口径一致）', async () => {
  const { env } = buildEnv();
  // 同样用存量形状：取消自举的账号既要走首触迁移（本人重自举），又要验证旧索引那侧的口径。
  await seedAccount(env, { code: LEGACY_CODE, nick: '会消失的名字', fp: 'FP-J', listed: true });
  await seedAccount(env, { code: CODES[1], fp: 'FP-K' });
  const boot = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: LEGACY_CODE, nick: '会消失的名字' }, ipOf(9)), env));
  assert.equal(boot.status, 200);
  const off = await out(await worker.fetch(api('/registry/unbootstrap', 'POST', { code: LEGACY_CODE }, ipOf(10)), env));
  assert.equal(off.status, 200);
  assert.equal(await entryOf(lockFor(env, '会消失的名字'), '会消失的名字'), undefined,
    '取消自举后锁仍占着名字，而账号侧已把名字让出来——两边口径不一致');
  const taker = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '会消失的名字' }, ipOf(11)), env));
  assert.equal(taker.status, 200, '账号侧说名字空闲、锁说不空闲');
  assert.equal((await userOf(env, LEGACY_CODE)).listed, false);
});

await gate('N-08 老索引首触即迁移：锁里没有、账号侧有 → 拒重复并把条目登记成 bound', async () => {
  const { env } = buildEnv();
  // 只写建构 104 那份老索引，模拟 K05 之前注册的存量账号（锁对它一无所知）
  await seedAccount(env, { code: LEGACY_CODE, nick: '存量名字', fp: 'FP-L', listed: true });
  await seedAccount(env, { code: CODES[0], fp: 'FP-M' });
  const clash = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: '存量名字' }, ipOf(12)), env));
  assert.equal(clash.status, 409, '老名字没被迁移进锁，第二个人占住了同一个显示名');
  const entry = await entryOf(lockFor(env, '存量名字'), '存量名字');
  assert.ok(entry, '拒绝之后锁里仍然空着——下一个来的人还会撞上同一次回查');
  assert.equal(entry.state, 'bound');
  assert.equal(entry.routeId, LEGACY_CODE, '迁移进来的持有者不对');
  assert.equal(entry.adopted, true);
  // 镜像：换一个没被占的名字必须成功，证明上面的 409 不是无条件拒绝
  const okCase = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: '全新的名字' }, ipOf(13)), env));
  assert.equal(okCase.status, 200, `镜像用例失败：${JSON.stringify(okCase.body)}`);
});

/* ── N-09 分片：条目只许住在自己的桶里 ───────────────────────────── */
await gate('N-09 同一昵称恒定落同一桶；写进错误桶的调用被 DO 拒绝', async () => {
  const { env } = buildEnv();
  const nick = '分片检查';
  const bucket = nickShardOf(nickKey(nick));
  assert.ok(Number.isInteger(Number(bucket)) && Number(bucket) >= 0 && Number(bucket) < 256, `桶号越界：${bucket}`);
  for (let i = 0; i < 3; i++) {
    await seedAccount(env, { code: CODES[i], fp: `FP-N${i}` });
    const answer = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[i], nick: `${nick}${i}` }, ipOf(`14${i}`)), env));
    assert.equal(answer.status, 200);
    assert.ok(env.NICKINDEX.instances.has('nick-' + nickShardOf(nickKey(`${nick}${i}`))), '实例名与桶号不一致');
  }
  // 直接把调用打到**别的桶**实例上：DO 必须拒收，否则同一名字可以落在两个桶里，
  // 而每个桶都只会说「我这儿没冲突」——那是查不出来的损坏。
  const wrongBucket = String((Number(bucket) + 7) % 256);
  const misplaced = new NickIndexDO({ id: 'nick-' + wrongBucket, storage: new MemoryStorage() }, { ADMIN_RESET_TOKEN: TOKEN });
  const rejected = await out(await misplaced.fetch(api('/nick/claim', 'POST', { nick, routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  assert.equal(rejected.status, 409, '写进错误分片的条目被接受了，唯一性锁从此可以静默失效');
  assert.match(rejected.body.error, /another shard/);
  const inPlace = await out(await lockFor(env, nick).fetch(api('/nick/claim', 'POST', { nick, routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  assert.equal(inPlace.status, 200, '镜像：正确桶里的同一昵称必须能占住');
});

/* ── N-10/N-11 认证面：锁与两条回查口都不得外部可达 ───────────────── */
await gate('N-10 锁的所有端点无内部令牌一律 401，带令牌放行（镜像）', async () => {
  const { env } = buildEnv();
  const lock = lockFor(env, '认证检查');
  for (const sub of ['/claim', '/preempt', '/commit', '/release', '/adopt', '/peek', '/lookup']) {
    const anon = await out(await lock.fetch(api('/nick' + sub, 'POST', { nick: '认证检查', routeId: CODES[0] })));
    assert.equal(anon.status, 401, `/nick${sub} 未要内部令牌——外部可以${sub} 别人的昵称`);
  }
  const anonStats = await out(await lock.fetch(api('/nick/stats', 'GET')));
  assert.equal(anonStats.status, 401, '/nick/stats 免认证');
  const withToken = await out(await lock.fetch(api('/nick/claim', 'POST', { nick: '认证检查', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  assert.equal(withToken.status, 200, '无条件拒绝会让门禁看起来像「已加固」，实际锁根本用不了');
});
await gate('N-11 公共分发不会把 /nick 或两条回查口暴露给外部', async () => {
  const { env } = buildEnv();
  const externalClaim = await out(await worker.fetch(api('/nick/claim', 'POST', { nick: '外部可达', routeId: CODES[0] }, ipOf(15)), env));
  assert.equal(externalClaim.status, 404, '/nick/* 从公共分发漏了出去');
  const anonAccount = await out(await worker.fetch(api('/registry/account?code=' + encodeURIComponent(CODES[0]), 'GET', undefined, ipOf(16)), env));
  assert.equal(anonAccount.status, 401, 'GET /registry/account 外部可读，等于按号码批量扒他人昵称与 fp');
  const anonOwner = await out(await worker.fetch(api('/registry/nick-owner?nick=' + encodeURIComponent('任意'), 'GET', undefined, ipOf(17)), env));
  assert.equal(anonOwner.status, 401, 'GET /registry/nick-owner 外部可读');
  const internal = await out(await worker.fetch(api('/registry/account?code=' + encodeURIComponent(CODES[0]), 'GET', undefined, { ...ipOf(18), 'x-internal-admin': TOKEN }), env));
  assert.equal(internal.status, 200, '镜像：带内部令牌的回查必须可用，否则编排永远 503');
  assert.equal(internal.body.exists, false, '不存在的号应当如实回答 exists=false');
});

/* ── N-12 锁胜过账号侧：老索引看不见，仍然拒 ─────────────────────── */
await gate('N-12 老索引查不到但锁里有真人 → 仍然 409（锁不是账号侧检查的回声）', async () => {
  const { env } = buildEnv();
  await seedAccount(env, { code: CODES[0], fp: 'FP-O' });
  await seedAccount(env, { code: CODES[1], fp: 'FP-O2' });
  // 只在锁里登记，故意不写账号侧那份 nick: 索引
  const lock = lockFor(env, '只在锁里');
  await out(await lock.fetch(api('/nick/adopt', 'POST', { nick: '只在锁里', routeId: CODES[0] }, { 'x-internal-admin': TOKEN })));
  const clash = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '只在锁里' }, ipOf(19)), env));
  assert.equal(clash.status, 409, '锁被降级成账号侧检查的装饰：老索引一瞎就重名');
  assert.equal(await entryOf(registryFor(env, CODES[1]), '只在锁里'), undefined,
    '被拒的注册仍然写了账号侧索引——说明注册表根本没被跳过');
  assert.equal((await userOf(env, CODES[1])).nick, null,
    '被拒的注册把名字写进了账号记录');
});

/* ── N-13 失败补偿：注册表拒了就必须把租约放掉 ────────────────────── */
await gate('N-13 注册表返回失败时租约被释放，不留下占住名字的僵尸条目', async () => {
  const { env, calls } = buildEnv();
  // 有 code 但账号不存在：编排会先回查 exists 并 404，此时**不应**留下任何锁条目
  const answer = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[2], nick: '无主占位' }, ipOf(20)), env));
  assert.equal(answer.status, 404, `账号不存在时应当 404，实际 ${answer.status}`);
  assert.equal(await entryOf(lockFor(env, '无主占位'), '无主占位'), undefined,
    '还没占位就先写了锁，失败路径会留下一把占住名字的僵尸锁');
  // 昵称不合法（太短）：锁当场拒 400，必须**原样透传**而不是压成 503，也不许再打注册表
  await seedAccount(env, { code: CODES[0], fp: 'FP-P' });
  const before = calls.length;
  const broken = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: 'a' }, ipOf(21)), env));
  assert.equal(broken.status, 400, `客户端错误被压成了 ${broken.status}，客户端会以为重试有机会`);
  assert.equal(broken.body.error, 'nick length 2-16', '透传的不是锁给出的那条原因');
  assert.equal(calls.filter(call => call.path === '/registry/bootstrap').length,
    calls.slice(0, before).filter(call => call.path === '/registry/bootstrap').length,
    '校验失败仍然把请求转给了注册表');
  assert.equal(await entryOf(lockFor(env, 'a'), 'a'), undefined,
    '注册失败后租约没释放，这个名字被白占');

  // 真正的补偿路径：占位已经成功，注册表这 afterwards 才失败（注入 500）。
  // 只有这种时序能证明 else 支路存在——前面的 400/404 都在占位**之前**就被拦下了。
  const failing = buildEnv({ failRegistryBootstrap: true });
  await seedAccount(failing.env, { code: CODES[1], fp: 'FP-S' });
  const boom = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[1], nick: '半途而废' }, ipOf(26)), failing.env));
  assert.equal(boom.status, 500, `注入的注册表故障被吞掉了（${boom.status}）`);
  assert.equal(await entryOf(lockFor(failing.env, '半途而废'), '半途而废'), undefined,
    '注册表失败后锁里仍留着这个人占的名字——下一次别人注册同名会被判成重名');
  // 镜像：故障注入下账号侧确实没被写脏
  assert.equal((await userOf(failing.env, CODES[1])).nick, null, '注册表被拒后账号记录里却有了昵称');
});

/* ── N-14 放大面：边缘限流要挡在多次内部调用之前 ──────────────────── */
await gate('N-14 超出限流之后的请求不再产生任何内部调用', async () => {
  const { env, calls } = buildEnv();
  await seedAccount(env, { code: CODES[0], fp: 'FP-Q' });
  const nick = '洪水检查';
  const headers = ipOf(22);
  const inside = () => calls.filter(call => call.label === 'NICKINDEX' || call.label === 'REGISTRY').length;
  for (let i = 0; i < 25; i++) await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick }, headers), env));
  const plateau = inside();
  assert.ok(plateau > 0, '一次内部调用都没有——夹具没走到编排，本用例等于空转');
  for (let i = 0; i < 25; i++) {
    const late = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick }, headers), env));
    assert.equal(late.status, 429, `第 ${25 + i + 1} 次请求没有被限流挡住（${late.status}）`);
  }
  assert.equal(inside(), plateau, '限流之后仍在打内部调用——放大面没堵住');
});

/* ── N-15 数据面纪律：在线态与凭证类字段都不进索引 ────────────────── */
await gate('N-15 锁的响应面不含在线态，也不含任何凭证类字段', async () => {
  const { env } = buildEnv();
  await seedAccount(env, { code: CODES[0], fp: 'FP-R' });
  await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: CODES[0], nick: '纪律检查' }, ipOf(23)), env));
  const lock = lockFor(env, '纪律检查');
  const responses = [
    await out(await lock.fetch(api('/nick/peek', 'POST', { nick: '纪律检查' }, { 'x-internal-admin': TOKEN }))),
    await out(await lock.fetch(api('/nick/lookup', 'POST', { nick: '纪律检查' }, { 'x-internal-admin': TOKEN }))),
    await out(await lock.fetch(api('/nick/stats', 'GET', undefined, { 'x-internal-admin': TOKEN })))
  ];
  const forbidden = ['credentialCode', 'recovery', 'vcHash', 'vcSalt', 'passwordHash', 'passwordSalt',
    'x25519', 'ed25519', 'priv', 'token', 'online', 'lastSeen', 'devices'];
  for (const response of responses) {
    for (const key of keysOf(response.body)) {
      assert.equal(forbidden.includes(key), false, `锁的响应里出现了 ${key}（在线态不进索引，plan.md §14.4）`);
    }
  }
  // 阳性自检：植入一个必须被抓到，否则这轮扫描等于没跑
  const planted = new Set(keysOf({ ok: true, data: { vcHash: 'x' } }));
  assert.ok([...planted].includes('vcHash'), '自检失效：键名扫描器根本收集不到嵌套键');
});

function keysOf(value, sink = new Set()) {
  if (Array.isArray(value)) { for (const item of value) keysOf(item, sink); return sink; }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) { sink.add(key); keysOf(inner, sink); }
  }
  return sink;
}

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（${RANKS.join('/')}）+ 1 个存量 6 位码形状`
  + `｜覆盖=夹具自检与缺绑定退503,状态机与搜索不见未提交,不commit二次注册仍成功,过期但人活着不让名,`
  + `claim不自动抢占,commit/release/adopt只认持有者,CAS并发抢占恰一胜,改名释放与本人重自举,取消自举对齐老口径,老索引首触迁移+镜像,`
  + `桶号恒定与错桶拒收+镜像,锁端点全要令牌,公共分发不暴露/nick与两条回查口,`
  + `锁独立于账号侧生效,失败不留僵尸租约,边缘限流挡在编排前,响应面无在线态与凭证`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
