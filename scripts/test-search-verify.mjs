// chat for world · 搜索按昵称解析 + 加好友寻址契约门禁（G4-K06 / G4-K11）
//
// 为什么必须独立成套门禁：
// 1. K04b 之后账号落在 user-1/user-2/user-7，而老测试只验 global——不跑 3 台真 DO 组合，
//    「写进分片却搜不到、加不了好友、登不进去」这类断链完全不会报错。
// 2. K06 要求集群内恒为 1 路（无扇出）且 NickIndex 死条目必须自愈清理。
// 3. K11 要求 /verify 与 /signal/notify-add 一律以昵称为入口、拒绝裸 fp / 裸 routeId 试码，
//    且试码限流按解析出的目标那一台独立计费。
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO, nickKey } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { nickShardOf, parseRouteId, routingInstanceFor } from '../server/src/shard.js';
import { apiFor, out, namespaceFor, seedAccount } from './lib/server-doubles.mjs';

const TOKEN = 'k06-k11-gate-token';
const api = apiFor('https://k06.test');
const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

let ipSeq = 1;
function freshIp() { return { 'cf-connecting-ip': `198.51.100.${(ipSeq++ % 240) + 1}` }; }
function internalHeaders() { return { 'x-internal-admin': TOKEN }; }

function buildEnv() {
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev' };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  return { env, calls };
}

async function joinThreeRanks(env, ranks = [1, 2, 7]) {
  const admin = env.ADMIN.instantiate('global');
  for (const rank of ranks) {
    const r = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank }, internalHeaders())));
    assert.equal(r.status, 200, `join rank ${rank} 失败：${JSON.stringify(r.body)}`);
  }
}

async function registerAndBootstrap(env, { fp, nick, vc = '8848', password = 'password-1234' }) {
  const id = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp, pub: { x25519: 'pub-' + fp },
    password, recovery: { salt: 'salt-' + fp, iv: 'iv-' + fp, ct: 'ct-' + fp },
    deviceId: 'win:' + fp.replace(/[^a-z0-9]/gi, '').slice(0, 12).padEnd(8, '0'),
    platform: 'windows', deviceLabel: '测试机'
  }, freshIp()), env));
  assert.equal(id.status, 200, `注册失败：${JSON.stringify(id.body)}`);
  const boot = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
    code: id.body.code, nick, vc
  }, freshIp()), env));
  assert.equal(boot.status, 200, `自举失败：${JSON.stringify(boot.body)}`);
  return { code: id.body.code, rank: parseRouteId(id.body.code).server, fp };
}

/* ── K-00 夹具自检：3 个 rank 分布在不同实例 ────────────────────── */
await gate('K-00 夹具自检：3 个新账号落在 3 台不同 rank，满足 ≥3 rank 硬要求', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  const a = await registerAndBootstrap(env, { fp: 'fp-rank-a', nick: '鲸一号' });
  const b = await registerAndBootstrap(env, { fp: 'fp-rank-b', nick: '鲸二号' });
  const c = await registerAndBootstrap(env, { fp: 'fp-rank-c', nick: '鲸三号' });
  const ranks = new Set([a.rank, b.rank, c.rank]);
  assert.equal(ranks.size, 3, `3 个账号未分散到 3 台：${[...ranks].join(',')}`);
});

/* ── K-01 K06 搜索跨 3 台命中且恒为 1 路无扇出 ──────────────────── */
await gate('K-01 /registry/search 经 NickIndexDO 一次解析 + 一次回查目标台，无扇出', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const a = await registerAndBootstrap(env, { fp: 'fp-search-a', nick: '北极鲸' });
  const b = await registerAndBootstrap(env, { fp: 'fp-search-b', nick: '南极鲸' });
  const c = await registerAndBootstrap(env, { fp: 'fp-search-c', nick: '深海鲸' });

  for (const target of [
    { nick: '北极鲸', expected: a },
    { nick: '南极鲸', expected: b },
    { nick: '深海鲸', expected: c }
  ]) {
    calls.length = 0;
    const res = await out(await worker.fetch(
      api('/registry/search?nick=' + encodeURIComponent(target.nick), 'GET', undefined, freshIp()), env));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.ok, true);
    assert.equal(res.body.matches.length, 1, `${target.nick} 未搜到`);
    assert.equal(res.body.matches[0].fp, target.expected.fp);
    assert.equal(res.body.matches[0].online, true);
    assert.ok(res.body.matches[0].lastSeen > 0);

    const regCalls = calls.filter(call => call.label === 'REGISTRY');
    assert.equal(regCalls.length, 1, `搜索 ${target.nick} 发生了扇出：碰了 ${regCalls.length} 次 REGISTRY`);
    assert.equal(regCalls[0].id, `user-${target.expected.rank}`, `查错了台：${regCalls[0].id}`);
    assert.equal(regCalls[0].path, '/registry/account');
  }
});

/* ── K-02 昵称不存在返回空数组而非错误 ──────────────────────────── */
await gate('K-02 昵称不存在或超短/超长时返回 200 空数组，不报错且不扇出', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  await registerAndBootstrap(env, { fp: 'fp-only-one', nick: '唯一鲸' });

  calls.length = 0;
  const miss = await out(await worker.fetch(
    api('/registry/search?nick=' + encodeURIComponent('查无此鲸'), 'GET', undefined, freshIp()), env));
  assert.equal(miss.status, 200);
  assert.equal(miss.body.ok, true);
  assert.deepEqual(miss.body.matches, []);
  const shardCalls = calls.filter(call => call.label === 'REGISTRY' && call.id.startsWith('user-'));
  assert.equal(shardCalls.length, 0, '不存在的昵称不该碰任何分片台');

  calls.length = 0;
  const tooShort = await out(await worker.fetch(api('/registry/search?nick=a', 'GET', undefined, freshIp()), env));
  assert.equal(tooShort.status, 200);
  assert.deepEqual(tooShort.body.matches, []);
  assert.equal(calls.length, 0, '长度不合法的昵称无需碰任何 DO');
});

/* ── K-03 NickIndex 死条目自愈清理 ─────────────────────────────── */
await gate('K-03 NickIndex 有条目但目标分片已无此人 → 返回空数组并自愈清掉死条目', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  const ghost = await registerAndBootstrap(env, { fp: 'fp-ghost', nick: '幽灵鲸' });

  // 模拟目标分片上账号已被清退/删除，但 NickIndex 仍残留 bound 条目
  const shardStore = env.REGISTRY.instantiate(`user-${ghost.rank}`).state.storage;
  await shardStore.delete('user:' + ghost.code);
  await shardStore.delete('fp:' + ghost.fp);

  const res = await out(await worker.fetch(
    api('/registry/search?nick=' + encodeURIComponent('幽灵鲸'), 'GET', undefined, freshIp()), env));
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.deepEqual(res.body.matches, [], '已删除账号仍然出现在搜索结果里');

  // 验证死条目已被清掉（查 NickIndex 桶确认 entry 已删）
  const bucket = nickShardOf(nickKey('幽灵鲸'));
  const entry = await env.NICKINDEX.instantiate('nick-' + bucket).state.storage.get('nick:' + nickKey('幽灵鲸'));
  assert.equal(entry, undefined, '搜索命中死条目后没有自愈清掉 NickIndex 条目');
});

/* ── K-04 存量老账号首次搜索命中 global 并迁移进 NickIndex ──────── */
await gate('K-04 存量老账号未进 NickIndex 时首次搜索命中 global 并首触迁移，二次搜索直命中 NickIndex', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  await seedAccount(env, 'global', { code: '588 459', nick: '老古董鲸', fp: 'fp-old-whale', listed: true });

  calls.length = 0;
  const first = await out(await worker.fetch(
    api('/registry/search?nick=' + encodeURIComponent('老古董鲸'), 'GET', undefined, freshIp()), env));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.matches.length, 1);
  assert.equal(first.body.matches[0].fp, 'fp-old-whale');
  assert.ok(calls.some(call => call.label === 'NICKINDEX' && call.path === '/nick/adopt'), '未触发首触迁移');

  calls.length = 0;
  const second = await out(await worker.fetch(
    api('/registry/search?nick=' + encodeURIComponent('老古董鲸'), 'GET', undefined, freshIp()), env));
  assert.equal(second.status, 200);
  assert.equal(second.body.matches.length, 1);
  assert.equal(calls.some(call => call.path === '/registry/nick-owner'), false, '迁移后第二次搜索仍回查了老索引');
});

/* ── K-05 集群新账号直接经 NickIndex 登录目标分片 ───────────────── */
await gate('K-05 集群新账号凭昵称+密码 /registry/login 直达目标台，不打 global 且不误标 renumbered', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const created = await registerAndBootstrap(env, { fp: 'fp-login-cluster', nick: '登录鲸', password: 'secret-password-9' });

  calls.length = 0;
  const login = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '登录鲸', password: 'secret-password-9',
    deviceId: 'android:login-dev-01', platform: 'android', deviceLabel: '新手机'
  }, freshIp()), env));
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.code, created.code);
  assert.equal(login.body.renumbered, undefined, '全新集群账号登录被误标成 renumbered:true');
  assert.equal(calls.some(call => call.label === 'REGISTRY' && call.id === 'global'), false, '新账号登录白打了一次 global');
  assert.ok(calls.some(call => call.label === 'REGISTRY' && call.id === `user-${created.rank}` && call.path === '/registry/login-by-code'));
});

/* ── K-06 K11 拒绝裸 fp / 裸 routeId 试码，且一次 DO 都不碰 ─────── */
await gate('K-06 K11 /registry/verify 与 /signal/notify-add 拒绝裸 fp / 裸 routeId，且零 DO 调用', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const target = await registerAndBootstrap(env, { fp: 'fp-target-k11', nick: '守门鲸', vc: '2468' });

  calls.length = 0;
  const bareFp = await out(await worker.fetch(api('/registry/verify', 'POST', { fp: target.fp, vc: '2468' }, freshIp()), env));
  assert.equal(bareFp.status, 400, '裸 fp 试码未被 400 拒绝');
  assert.equal(calls.length, 0, '裸 fp 试码触达了 DO');

  const bareCode = await out(await worker.fetch(api('/registry/verify', 'POST', { code: target.code, vc: '2468' }, freshIp()), env));
  assert.equal(bareCode.status, 400, '裸 routeId 试码未被 400 拒绝');
  assert.equal(calls.length, 0, '裸 routeId 试码触达了 DO');

  const bareNotify = await out(await worker.fetch(api('/signal/notify-add', 'POST', {
    fromFp: 'fp-caller', toFp: target.fp, vc: '2468'
  }, freshIp()), env));
  assert.equal(bareNotify.status, 400, 'notify-add 接受了裸 toFp');
  assert.equal(calls.length, 0, '裸 toFp notify-add 触达了 DO');
});

/* ── K-07 K11 按昵称校验与加好友通知准确落到目标台 ──────────────── */
await gate('K-07 K11 /registry/verify 与 /signal/notify-add 按昵称定位目标台，错码 403 / 查无此人 404 / 禁加自己', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const caller = await registerAndBootstrap(env, { fp: 'fp-caller-a', nick: '发起鲸', vc: '1111' });
  const peer = await registerAndBootstrap(env, { fp: 'fp-peer-b', nick: '被加鲸', vc: '6789' });

  // 查无此人 → 404
  const notFound = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '不存在鲸', vc: '6789' }, freshIp()), env));
  assert.equal(notFound.status, 404);

  // 验证码错误 → 403（且只打目标那一台）
  calls.length = 0;
  const wrong = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '被加鲸', vc: '0000' }, freshIp()), env));
  assert.equal(wrong.status, 403);
  const verifyCalls = calls.filter(call => call.label === 'REGISTRY');
  assert.equal(verifyCalls.length, 1);
  assert.equal(verifyCalls[0].id, `user-${peer.rank}`);

  // 验证码正确 → 200 返回目标路由号与公钥
  const ok = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '被加鲸', vc: '6789' }, freshIp()), env));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.code, peer.code);
  assert.equal(ok.body.fp, peer.fp);
  assert.equal(ok.body.nick, '被加鲸');

  // 自己加自己 → 400
  const selfAdd = await out(await worker.fetch(api('/signal/notify-add', 'POST', {
    fromFp: peer.fp, fromCode: peer.code, fromNick: '被加鲸', fromPub: { x25519: 'p' },
    toNick: '被加鲸', vc: '6789'
  }, freshIp()), env));
  assert.equal(selfAdd.status, 400, '允许自己加自己');

  // 正常加好友 → 验证走 REGISTRY/user-<peer.rank>，通知落 SIGNAL/user-<peer.rank>
  calls.length = 0;
  const added = await out(await worker.fetch(api('/signal/notify-add', 'POST', {
    fromFp: caller.fp, fromCode: caller.code, fromNick: '发起鲸', fromPub: { x25519: 'pub-caller' },
    toNick: '被加鲸', vc: '6789'
  }, freshIp()), env));
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const sigCalls = calls.filter(call => call.label === 'SIGNAL');
  assert.equal(sigCalls.length, 1);
  assert.equal(sigCalls[0].id, `user-${peer.rank}`, `通知投错台：${sigCalls[0].id}`);
  assert.equal(JSON.parse(sigCalls[0].body).toCode, peer.code);
});

/* ── K-08 K11 试码预算按目标那一台独立计（30 次/分） ─────────────── */
await gate('K-08 K11 试码预算按解析出的目标台计（30 次/分），不影响其他台上的目标', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  const t1 = await registerAndBootstrap(env, { fp: 'fp-rate-1', nick: '限流鲸甲', vc: '1111' });
  const t2 = await registerAndBootstrap(env, { fp: 'fp-rate-2', nick: '限流鲸乙', vc: '2222' });
  assert.notEqual(t1.rank, t2.rank, '夹具要求两个目标在不同台上');

  const sameIp = { 'cf-connecting-ip': '203.0.113.55' };
  for (let i = 0; i < 30; i++) {
    const r = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '限流鲸甲', vc: '9999' }, sameIp), env));
    assert.equal(r.status, 403, `第 ${i + 1} 次应为 403，实际 ${r.status}`);
  }
  const blocked = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '限流鲸甲', vc: '1111' }, sameIp), env));
  assert.equal(blocked.status, 429, '目标台第 31 次试码未被 429 限流');

  // 另一台上的目标仍可正常校验（证明限流确实落在目标台，不是 worker 全局一锅端）
  const other = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '限流鲸乙', vc: '2222' }, sameIp), env));
  assert.equal(other.status, 200, `另一台目标被误限流：${JSON.stringify(other.body)}`);
});

/* ── K-09 verify 命中死条目时返回 404 并自愈清理 ────────────────── */
await gate('K-09 /registry/verify 命中 NickIndex 死条目 → 404 并自愈清掉死条目', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  const gone = await registerAndBootstrap(env, { fp: 'fp-verify-gone', nick: '过期鲸', vc: '4321' });
  const shardStore = env.REGISTRY.instantiate(`user-${gone.rank}`).state.storage;
  await shardStore.delete('user:' + gone.code);
  await shardStore.delete('fp:' + gone.fp);

  const res = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '过期鲸', vc: '4321' }, freshIp()), env));
  assert.equal(res.status, 404);
  const bucket = nickShardOf(nickKey('过期鲸'));
  const entry = await env.NICKINDEX.instantiate('nick-' + bucket).state.storage.get('nick:' + nickKey('过期鲸'));
  assert.equal(entry, undefined, 'verify 命中死条目后没有自愈清理');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（1/2/3）+ 存量 6 位老码`
  + `｜覆盖=3台分布自检,搜索1路无扇出,不存在返回空数组,搜索死条目自愈,老账号首触迁移,新账号直达分片登录,`
  + `拒收裸fp/裸routeId零DO调用,按昵称verify与notify-add投目标台,试码限流按目标台计,verify死条目自愈`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
