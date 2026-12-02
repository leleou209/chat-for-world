// chat for world · 账号存储按台分片的门禁（G4-K04b）
//
// 这块要钉的只有一件事：**每台 100 人是产品硬上限，而且它真的守得住**。
// 最难守住的地方不是「数错了」，是「数和写之间有 await」——DO 单 isolate 但并发请求会在 await 处
// 交错，两个注册同时读到 99 就会一起写进去，把上限冲成 101。所以 U-02 用真并发压它，
// 而 U-00 先自证这套夹具确实会交错（不会交错的话 U-02 是一条永绿的假门禁）。
//
// 分工：U-01…U-04、U-06…U-09 打在**指定那一台**上（容量本来就是该台的职责，而 Worker 的候选会
// 轮转，经 Worker 就没法断言账号落在哪一台）；只有 U-05 走 Worker，它验的正是「满了就换台」。
import assert from 'node:assert/strict';
import { RegistryDO, MAX_ACCOUNTS_PER_SERVER } from '../server/src/dos.js';
import { SignalDO, RelayDO } from '../server/src/dos.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AdminDO } from '../server/src/admin-do.js';
import worker from '../server/src/worker.js';
import { parseRouteId, formatRouteId, routingInstanceFor } from '../server/src/shard.js';
import { apiFor, out, namespaceFor, seedAccount } from './lib/server-doubles.mjs';

const TOKEN = 'user-shard-token';
const RANKS = [1, 2, 7];                        // §6.1b：集群夹具须覆盖 ≥3 个 rank
const DAY = 24 * 60 * 60 * 1000;
const api = apiFor('https://shard.test');
const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

// identity 的限流是 10 次/分/IP（docs/rate-limits.md）。上限类用例要连发上百次，必须换来源 IP，
// 否则「被限流」会被读成「容量规则生效」——那是最坏的一种假绿。
let ipSeed = 0;
const freshIp = () => ({ 'cf-connecting-ip': `10.31.${Math.floor(ipSeed / 9)}.${ipSeed++ % 9}` });

function buildEnv() {
  const calls = [];
  const doEnv = { ADMIN_RESET_TOKEN: TOKEN };
  const env = {
    REGISTRY: namespaceFor(RegistryDO, 'REGISTRY', calls, doEnv),
    SIGNAL: namespaceFor(SignalDO, 'SIGNAL', calls, doEnv),
    RELAY: namespaceFor(RelayDO, 'RELAY', calls, doEnv),
    NICKINDEX: namespaceFor(NickIndexDO, 'NICKINDEX', calls, doEnv),
    ADMIN: namespaceFor(AdminDO, 'ADMIN', calls, doEnv),
    ADMIN_RESET_TOKEN: TOKEN,
    CFW_ENV: 'dev'
  };
  return { env, calls };
}
const registryOf = (env, rank) => env.REGISTRY.instantiate(`user-${rank}`);
const internalHeaders = () => ({ 'x-internal-admin': TOKEN });

/** 直接在某一台上注册一个账号。 */
async function registerOn(env, rank, fp) {
  return out(await registryOf(env, rank).fetch(api('/registry/identity', 'POST', {
    fp, pub: { x25519: fp }, deviceId: 'win:gateway-' + fp, platform: 'windows', deviceLabel: '门禁机'
  }, { ...internalHeaders(), ...freshIp() })));
}
/** 经 Worker 注册：这条路会先向 AdminDO 取候选台号。 */
async function registerViaWorker(env, fp) {
  return out(await worker.fetch(api('/registry/identity', 'POST', {
    fp, pub: { x25519: fp }, deviceId: 'win:gateway-' + fp, platform: 'windows', deviceLabel: '门禁机'
  }, freshIp()), env));
}
async function userKeys(env, rank) {
  return [...(await registryOf(env, rank).state.storage.list({ prefix: 'user:' })).keys()];
}

/* ── U-00 并发前提自检 ─────────────────────────────────────── */
await gate('U-00 夹具自检：并发请求确实会在 await 处交错（否则 U-02 是永绿的假门禁）', async () => {
  const order = [];
  await Promise.all([1, 2].map(async n => {
    order.push(`enter-${n}`);
    await new Promise(resolve => { setTimeout(resolve, 0); });     // 让出事件循环，强制交错
    order.push(`leave-${n}`);
  }));
  assert.deepEqual(order, ['enter-1', 'enter-2', 'leave-1', 'leave-2'], `并发没有交错：${order.join(',')}`);
});

/* ── U-01 100 硬上限 ───────────────────────────────────────── */
await gate('U-01 第 101 个注册被拒（507 + 机器可读的换台信号），库里恰好 100 条', async () => {
  const { env } = buildEnv();
  const results = [];
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) results.push(await registerOn(env, 1, `fp-a${i}`));
  const firstBad = results.find(item => item.status !== 200);
  assert.equal(firstBad, undefined, `前 ${MAX_ACCOUNTS_PER_SERVER} 个注册里有失败的：${JSON.stringify(firstBad)}`);
  const overflow = await registerOn(env, 1, 'fp-overflow');
  assert.equal(overflow.status, 507, `超卖没被拒（${overflow.status}）`);
  assert.equal(overflow.body.reason, 'server-full', '拒绝里没有机器可读的换台信号，Worker 无法据此换台');
  assert.equal((await userKeys(env, 1)).length, MAX_ACCOUNTS_PER_SERVER, '库里的条数与上限不符');
  assert.equal(await registryOf(env, 1).accountCount(), MAX_ACCOUNTS_PER_SERVER, '计数与实际条数不符');
  // 镜像：另一台完全不受影响，否则「满」会变成整个集群停摆
  const elsewhere = await registerOn(env, 2, 'fp-elsewhere');
  assert.equal(elsewhere.status, 200, `1 号台满了导致 2 号台也注册不了：${JSON.stringify(elsewhere.body)}`);
  assert.equal((await userKeys(env, 2)).length, 1);
});

/* ── U-02 并发不超卖（本块的核心） ─────────────────────────── */
await gate('U-02 12 路并发抢 5 个空位：恰 5 成功、7 被拒、库里恰好 100 条', async () => {
  const { env } = buildEnv();
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER - 5; i++) await registerOn(env, 1, `fp-pre${i}`);
  assert.equal((await userKeys(env, 1)).length, MAX_ACCOUNTS_PER_SERVER - 5, '预置阶段就不对');
  const race = await Promise.all(Array.from({ length: 12 }, (_, n) => registerOn(env, 1, `fp-race${n}`)));
  const granted = race.filter(item => item.status === 200).length;
  const refused = race.filter(item => item.status === 507).length;
  assert.equal(granted, 5, `${granted} 路被放行，而剩余额度只有 5——超卖了`);
  assert.equal(refused, 7, `被拒的只有 ${refused} 路：${JSON.stringify(race.find(i => i.status !== 200 && i.status !== 507))}`);
  assert.equal((await userKeys(env, 1)).length, MAX_ACCOUNTS_PER_SERVER, '并发后库里的条数超过上限');
  assert.equal(await registryOf(env, 1).accountCount(), MAX_ACCOUNTS_PER_SERVER, '计数键与实际条数会一起漂');
  const codes = race.filter(item => item.status === 200).map(item => item.body.code);
  assert.equal(new Set(codes).size, codes.length, '并发注册发出了重复路由号');
});

/* ── U-03 用户位必须散开，不得连号 ─────────────────────────── */
await gate('U-03 100 个用户位散开（极差远大于 100）、属本台、不落保留位、不重复', async () => {
  const { env } = buildEnv();
  const slots = [];
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) {
    const answer = await registerOn(env, 1, `fp-s${i}`);
    assert.equal(answer.status, 200, `第 ${i + 1} 个注册失败：${JSON.stringify(answer.body)}`);
    const parsed = parseRouteId(answer.body.code);
    assert.ok(parsed, `发回了不可解析的路由号：${answer.body.code}`);
    assert.equal(parsed.server, 1, `${answer.body.code} 不属于 1 号台`);
    assert.ok(parsed.user >= 1 && parsed.user <= 999998, `用户位落进保留区：${answer.body.code}`);
    assert.equal(routingInstanceFor(answer.body.code), 'user-1', '路由号回指不到本台');
    slots.push(parsed.user);
  }
  assert.equal(new Set(slots).size, slots.length, '用户位出现重复');
  const spread = Math.max(...slots) - Math.min(...slots);
  // 连号发放会让万分之一的猜中密度当场归零（试前 100 个号就 100% 命中）。均匀散布在 999,998 格
  // 里的 100 个样本极差应在十万量级；下界取 10,000，宽松到几乎不可能误报，但任何退化都跑不掉。
  assert.ok(spread > 10000, `100 个用户位的极差只有 ${spread}，发放疑似连号`);
  const sorted = [...slots].sort((a, b) => a - b);
  const adjacent = sorted.slice(1).filter((value, index) => value === sorted[index] + 1).length;
  assert.ok(adjacent < 12, `100 个号里有 ${adjacent} 对相邻连号，发放疑似连号`);
});

/* ── U-04 每台独立计数、跨台不串 ───────────────────────────── */
await gate('U-04 三台并存时各自计数，任何一台都没有别的台的账号', async () => {
  const { env } = buildEnv();
  for (let i = 0; i < 6; i++) await registerOn(env, RANKS[i % RANKS.length], `fp-m${i}`);
  const perRank = [];
  for (const rank of RANKS) {
    const keys = await userKeys(env, rank);
    for (const key of keys) {
      const code = key.slice('user:'.length);
      assert.equal(routingInstanceFor(code), `user-${rank}`, `${rank} 号台里出现了别的台的账号：${code}`);
    }
    perRank.push([rank, await registryOf(env, rank).accountCount(), keys.length]);
  }
  assert.equal(perRank.reduce((sum, item) => sum + item[2], 0), 6, '三台条数之和不等于实发账号数');
  for (const [rank, counted, keys] of perRank) assert.equal(counted, keys, `${rank} 号台的计数与条数不符`);
  assert.deepEqual(perRank.map(item => item[1]), [2, 2, 2], `每台计数不是 2：${JSON.stringify(perRank)}`);
});

/* ── U-05 满台换台：走 Worker 的完整两跳 ───────────────────── */
await gate('U-05 两台都满后 Worker 转达 report-full 并追加第三台；full 与 sealed 分开计', async () => {
  const { env, calls } = buildEnv();
  const admin = env.ADMIN.instantiate('global');
  for (const rank of [1, 2]) {
    const joined = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank }, internalHeaders())));
    assert.equal(joined.body.ok, true, `预置台号 ${rank} 失败：${JSON.stringify(joined.body)}`);
  }
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) await registerOn(env, 1, `fp-fill1-${i}`);
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) await registerOn(env, 2, `fp-fill2-${i}`);
  calls.length = 0;
  const probe = await registerViaWorker(env, 'fp-after-full');
  assert.equal(probe.status, 200, `两台都满了却没追加新服务器：${JSON.stringify(probe.body)}`);
  assert.equal(parseRouteId(probe.body.code).server, 3, '新账号没有落在追加出来的 3 号台上');
  assert.ok(calls.some(call => call.path === '/admin/report-full'), '满台没有被转达给成员表');
  assert.ok(calls.some(call => call.path === '/admin/allocate'), '换台没有重新取候选');
  const status = await out(await admin.fetch(api('/admin/cluster', 'GET', undefined, internalHeaders())));
  assert.equal(status.body.counts.full, 2, `full 计数不是 2：${JSON.stringify(status.body.counts)}`);
  assert.equal(status.body.counts.sealed, 0, '自然住满被并进了「人工摘除」的口径');
  assert.equal(status.body.counts.active, 1);
});

/* ── U-06 计数键丢失走清点，而不是当成 0 ───────────────────── */
await gate('U-06 计数键缺失时用清点和好：住满的机器不会因此再收 100 个', async () => {
  const { env } = buildEnv();
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) await registerOn(env, 1, `fp-d${i}`);
  const store = registryOf(env, 1).state.storage;
  await store.delete('meta:accountCount');                    // 模拟计数键丢失（迁移、人工改动、写失败）
  const overflow = await registerOn(env, 1, 'fp-after-loss');
  assert.equal(overflow.status, 507, '计数键一丢就把住满的机器当成空的——超卖 100 个');
  assert.equal(await registryOf(env, 1).accountCount(), MAX_ACCOUNTS_PER_SERVER, '清点兜底没有把计数补回来');
  // 镜像：删掉两个账号后必须能再注册两个，否则自愈会变成永久锁死
  for (const key of (await userKeys(env, 1)).slice(0, 2)) await store.delete(key);
  assert.equal((await registerOn(env, 1, 'fp-freed-1')).status, 200, '自愈之后空位再也用不上');
  assert.equal((await registerOn(env, 1, 'fp-freed-2')).status, 200);
  assert.equal((await registerOn(env, 1, 'fp-freed-3')).status, 507, '补回的空位不等于多出的空位');
});

/* ── U-07 清退后计数重算 ───────────────────────────────────── */
await gate('U-07 清退腾出的空位真的能再用，且上限不被放宽', async () => {
  const { env } = buildEnv();
  for (let i = 0; i < MAX_ACCOUNTS_PER_SERVER; i++) await registerOn(env, 1, `fp-c${i}`);
  const registry = registryOf(env, 1);
  const old = Date.now() - 400 * DAY;
  for (const key of (await userKeys(env, 1)).slice(0, 3)) {
    const user = await registry.state.storage.get(key);
    await registry.state.storage.put(key, { ...user, lastSeen: old });
  }
  const pruned = await out(await registry.fetch(api('/registry/prune', 'POST',
    { before: old + DAY / 2, dryRun: false }, internalHeaders())));
  assert.equal(pruned.body.deleted, 3, `只清退了 ${pruned.body.deleted} 个`);
  assert.equal(pruned.body.accounts, MAX_ACCOUNTS_PER_SERVER - 3, '清退后计数没有重算');
  for (let i = 0; i < 3; i++) {
    const reused = await registerOn(env, 1, `fp-re${i}`);
    assert.equal(reused.status, 200, `清退腾出的第 ${i + 1} 个空位用不了：${JSON.stringify(reused.body)}`);
  }
  assert.equal((await registerOn(env, 1, 'fp-re3')).status, 507, '重算把上限放宽了');
});

/* ── U-08 reset 归零，且旧码与集群码各落各台 ───────────────── */
await gate('U-08 reset 后计数归零且仍能接收；旧 6 位码心跳落回 global、集群码落到本台', async () => {
  const { env } = buildEnv();
  for (let i = 0; i < 4; i++) await registerOn(env, 1, `fp-r${i}`);
  const registry = registryOf(env, 1);
  const reset = await out(await registry.fetch(api('/registry/reset', 'POST', undefined, internalHeaders())));
  assert.equal(reset.body.ok, true);
  assert.equal(await registry.accountCount(), 0, 'reset 后计数还留着');
  assert.equal((await registerOn(env, 1, 'fp-after-reset')).status, 200, 'reset 后这台再也收不进注册');

  await seedAccount(env, 'global', { code: '588 459', fp: 'fp-legacy-hb', listed: true });
  // heartbeat 的 deviceId 必须带 platform 才合法（缺 platform 会被判成"无效设备身份"而不是"没设备"），
  // 所以这里给全三个字段——否则这条用例会因为夹具自己的漏字段而红。
  const beat = await out(await worker.fetch(api('/registry/heartbeat', 'POST',
    { code: '588 459', deviceId: 'win:legacy-device-0001', platform: 'windows', deviceLabel: '旧机器' }, freshIp()), env));
  assert.equal(beat.status, 200, `旧码心跳被拒：${JSON.stringify(beat.body)}`);
  const clusterCode = (await registerOn(env, 7, 'fp-cluster-hb')).body.code;
  const beat2 = await out(await worker.fetch(api('/registry/heartbeat', 'POST',
    { code: clusterCode, deviceId: 'win:cluster-device-0001', platform: 'windows', deviceLabel: '新机器' }, freshIp()), env));
  assert.equal(beat2.status, 200, `集群码心跳被拒：${JSON.stringify(beat2.body)}`);
  assert.ok(env.REGISTRY.instances.get('user-7'), '集群码心跳没有落到 7 号台');
});

/* ── U-09 发出去的号必须往返一致、纯数字 ───────────────────── */
await gate('U-09 铸造出的路由号可解析、可合成回同一个号、且不含空格', async () => {
  const { env } = buildEnv();
  const answer = await registerOn(env, 14, 'fp-roundtrip');
  assert.equal(answer.status, 200, `14 号台注册失败：${JSON.stringify(answer.body)}`);
  const code = answer.body.code;
  const parsed = parseRouteId(code);
  assert.ok(parsed, `路由号不可解析：${code}`);
  assert.equal(parsed.server, 14);
  assert.equal(formatRouteId(parsed.server, parsed.user), code, '往返断了：同一个账号会被存成两个号');
  assert.equal(routingInstanceFor(code), 'user-14');
  assert.ok(String(code).length >= 7, `新码长度 ${String(code).length}，短于 n+6`);
  assert.equal(String(code).includes(' '), false, '新码里混进了空格，存储与传输必须是纯数字');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=${RANKS.length} 个 rank（${RANKS.join('/')}）+ 旧 6 位码形状｜上限=${MAX_ACCOUNTS_PER_SERVER} 人/台`
  + `｜覆盖=并发交错自检,第101拒且别台可用,12路并发恰5胜7拒不超卖且号不重复,用户位散开属本台不重复,`
  + `三台独立计数不串台,两台全满则追加第三台并分开计full与sealed,计数键丢失走清点而非当0,`
  + `清退后重算空位可用,reset归零且旧码与集群码各落各台,路由号往返可逆且无空格`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
