// chat for world · 只读与受控管理面门禁（G4-K07，plan.md §14.9）
//
// 钉住三条不可商量的约束：
// ① 任何列表/状态响应不得包含凭证与哈希字段（credentialCode/recovery/vcHash/vcSalt/passwordHash/passwordSalt/pub 密钥）；
// ② 所有只读与写侧接口均过 x-admin-token + 内部令牌，且 /registry/admin-accounts 绝不挂在公共分发支路上；
// ③ 每次管理调用落一条审计事件，且不落令牌明文、不落完整来源 IP（只落截断哈希），支持分页读取。
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { parseRouteId } from '../server/src/shard.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const TOKEN = 'k07-secret-admin-token-9911';
const ADMIN_IP = '203.0.113.88';
const api = apiFor('https://admin-api.test');

const FORBIDDEN_KEYS = [
  'credentialCode', 'credHash', 'credSalt', 'recovery', 'vcHash', 'vcSalt',
  'passwordHash', 'passwordSalt', 'x25519', 'ed25519', 'priv', 'token', 'adminToken'
];

function keysOf(value, sink = new Set()) {
  if (Array.isArray(value)) { for (const item of value) keysOf(item, sink); return sink; }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) { sink.add(key); keysOf(inner, sink); }
  }
  return sink;
}

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

function adminReq(path, method = 'GET', body = undefined, headers = {}) {
  return api(path, method, body, { 'x-admin-token': TOKEN, 'cf-connecting-ip': ADMIN_IP, ...headers });
}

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

async function registerUser(env, { fp, nick, vc = '2468' }) {
  const id = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp,
    pub: { x25519: 'secret-x25519-' + fp },
    password: 'super-secret-password',
    recovery: { salt: 'rec-salt', iv: 'rec-iv', ct: 'rec-ct' },
    deviceId: 'win:' + fp.replace(/[^a-z0-9]/gi, '').slice(0, 10).padEnd(8, '0'),
    platform: 'windows',
    deviceLabel: '测试台机'
  }, { 'cf-connecting-ip': '198.51.100.10' }), env));
  assert.equal(id.status, 200, `注册失败：${JSON.stringify(id.body)}`);
  const boot = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
    code: id.body.code, nick, vc
  }, { 'cf-connecting-ip': '198.51.100.11' }), env));
  assert.equal(boot.status, 200, `自举失败：${JSON.stringify(boot.body)}`);
  return { code: id.body.code, rank: parseRouteId(id.body.code).server, fp };
}

/* ── M-01 认证面与公共分发隔离（§14.9 约束②） ───────────────────── */
await gate('M-01 全部 K07 端点缺/错令牌 401 且零 DO 调用；/registry/admin-accounts 不从公共分发外溢', async () => {
  const { env, calls } = buildEnv();
  const endpoints = [
    ['GET', '/admin/cluster'],
    ['GET', '/admin/server/1'],
    ['GET', '/admin/quota'],
    ['GET', '/admin/audit'],
    ['POST', '/admin/cluster', { action: 'join' }],
    ['POST', '/admin/lock', { locked: true }],
    ['POST', '/admin/quota', { daily: 10 }]
  ];
  for (const [method, path, body] of endpoints) {
    calls.length = 0;
    const noToken = await out(await worker.fetch(api(path, method, body), env));
    assert.equal(noToken.status, 401, `${method} ${path} 无令牌未 401`);
    assert.equal(calls.length, 0, `${method} ${path} 无令牌仍碰了 DO`);

    const badToken = await out(await worker.fetch(api(path, method, body, { 'x-admin-token': 'wrong' }), env));
    assert.equal(badToken.status, 401, `${method} ${path} 错令牌未 401`);
    assert.equal(calls.length, 0, `${method} ${path} 错令牌仍碰了 DO`);
  }

  // 公共分发不得放行 /registry/admin-accounts
  calls.length = 0;
  const publicLeak = await out(await worker.fetch(api('/registry/admin-accounts', 'GET'), env));
  assert.equal(publicLeak.status, 404, '/registry/admin-accounts 从公共分发外溢');
  assert.equal(calls.length, 0, '/registry/admin-accounts 触达了 DO');

  // DO 内部直调无令牌也必须 401
  const direct = await out(await env.REGISTRY.instantiate('user-1').fetch(api('/registry/admin-accounts', 'GET')));
  assert.equal(direct.status, 401, 'RegistryDO /admin-accounts 缺少内部令牌守卫');
});

/* ── M-02 集群成员表写侧 + 只读占用聚合（覆盖 ≥3 个 rank） ──────── */
await gate('M-02 POST /admin/cluster 增台/封台，GET /admin/cluster 返回每台占用/余量与总人数', async () => {
  const { env } = buildEnv();
  for (const rank of [1, 2, 3]) {
    const joined = await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'join', rank }), env));
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    assert.equal(joined.body.rank, rank);
  }
  const badAction = await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'drop' }), env));
  assert.equal(badAction.status, 400);

  // 3 台上共注册 4 个账号
  const u1 = await registerUser(env, { fp: 'fp-m02-1', nick: '管理鲸一' });
  const u2 = await registerUser(env, { fp: 'fp-m02-2', nick: '管理鲸二' });
  const u3 = await registerUser(env, { fp: 'fp-m02-3', nick: '管理鲸三' });
  const u4 = await registerUser(env, { fp: 'fp-m02-4', nick: '管理鲸四' });
  assert.equal(new Set([u1.rank, u2.rank, u3.rank]).size, 3, '夹具未覆盖 3 台');

  // 摘除 2 号台（不动数据）
  const sealed = await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'seal', rank: 2 }), env));
  assert.equal(sealed.status, 200);
  assert.equal(sealed.body.status, 'sealed');

  const cluster = await out(await worker.fetch(adminReq('/admin/cluster', 'GET'), env));
  assert.equal(cluster.status, 200, JSON.stringify(cluster.body));
  assert.equal(cluster.body.totalUsers, 4);
  assert.equal(cluster.body.rankWidth, 1);
  assert.equal(cluster.body.counts.active, 2);
  assert.equal(cluster.body.counts.sealed, 1);
  const rank1 = cluster.body.servers.find(s => s.rank === 1);
  const rank2 = cluster.body.servers.find(s => s.rank === 2);
  assert.equal(rank1.used, 2);
  assert.equal(rank1.remaining, 98);
  assert.equal(rank2.used, 1, '封台不该删掉既有账号');
  assert.equal(rank2.status, 'sealed');
  assert.equal(u4.rank, 1);
});

/* ── M-03 单台账号列表与凭证零外泄断言（§14.9 约束①） ───────────── */
await gate('M-03 GET /admin/server/:rank 列出安全投影；全部管理面响应递归扫描零凭证字段', async () => {
  const { env } = buildEnv();
  for (const rank of [1, 2, 3]) {
    await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'join', rank }), env));
  }
  const u1 = await registerUser(env, { fp: 'fp-m03-1', nick: '投影鲸甲', vc: '9988' });
  await registerUser(env, { fp: 'fp-m03-2', nick: '投影鲸乙', vc: '7766' });

  const badRank = await out(await worker.fetch(adminReq('/admin/server/0', 'GET'), env));
  assert.equal(badRank.status, 400);
  const alphaRank = await out(await worker.fetch(adminReq('/admin/server/abc', 'GET'), env));
  assert.equal(alphaRank.status, 400);

  const list1 = await out(await worker.fetch(adminReq(`/admin/server/${u1.rank}`, 'GET'), env));
  assert.equal(list1.status, 200, JSON.stringify(list1.body));
  assert.equal(list1.body.rank, u1.rank);
  assert.equal(list1.body.accounts.length, 1);
  assert.equal(list1.body.accounts[0].routeId, u1.code);
  assert.equal(list1.body.accounts[0].nick, '投影鲸甲');
  assert.equal(list1.body.accounts[0].fp, u1.fp);
  assert.equal(list1.body.accounts[0].listed, true);
  assert.ok(list1.body.accounts[0].lastSeen > 0);

  const cluster = await out(await worker.fetch(adminReq('/admin/cluster', 'GET'), env));
  const quota = await out(await worker.fetch(adminReq('/admin/quota', 'GET'), env));
  const audit = await out(await worker.fetch(adminReq('/admin/audit', 'GET'), env));

  for (const [label, payload] of [
    ['server/:rank', list1.body],
    ['cluster', cluster.body],
    ['quota', quota.body],
    ['audit', audit.body]
  ]) {
    const leaked = FORBIDDEN_KEYS.filter(key => keysOf(payload).has(key));
    assert.deepEqual(leaked, [], `${label} 响应泄露了凭证/密钥字段：${leaked.join(',')}`);
  }
});

/* ── M-04 配额读写与注册锁定生效 ───────────────────────────────── */
await gate('M-04 GET/POST /admin/quota 与 POST /admin/lock 生效，且支持重置为不限量(null)', async () => {
  const { env } = buildEnv();
  await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'join', rank: 1 }), env));

  const setQ = await out(await worker.fetch(adminReq('/admin/quota', 'POST', { daily: 5 }), env));
  assert.equal(setQ.status, 200);
  assert.equal(setQ.body.daily, 5);

  const readQ = await out(await worker.fetch(adminReq('/admin/quota', 'GET'), env));
  assert.equal(readQ.status, 200);
  assert.equal(readQ.body.quota.daily, 5);
  assert.equal(readQ.body.quota.remaining, 5);

  const clearQ = await out(await worker.fetch(adminReq('/admin/quota', 'POST', { daily: null }), env));
  assert.equal(clearQ.status, 200);
  assert.equal(clearQ.body.daily, null);

  // 锁定注册 → 新注册被 423 拒绝；解锁后恢复
  const locked = await out(await worker.fetch(adminReq('/admin/lock', 'POST', { locked: true }), env));
  assert.equal(locked.status, 200);
  assert.equal(locked.body.locked, true);

  const blocked = await out(await worker.fetch(api('/registry/identity', 'POST', { fp: 'fp-locked-test' }), env));
  assert.equal(blocked.status, 423, '注册锁定后仍允许新账号注册');

  const unlocked = await out(await worker.fetch(adminReq('/admin/lock', 'POST', { locked: false }), env));
  assert.equal(unlocked.body.locked, false);
  const ok = await out(await worker.fetch(api('/registry/identity', 'POST', { fp: 'fp-locked-test' }), env));
  assert.equal(ok.status, 200);
});

/* ── M-05 审计日志分页与隐私约束（§14.9 约束③） ────────────────── */
await gate('M-05 每次管理调用落审计；分页完整且绝不落令牌明文与完整来源 IP', async () => {
  const { env } = buildEnv();
  await out(await worker.fetch(adminReq('/admin/cluster', 'POST', { action: 'join', rank: 1 }), env));
  await out(await worker.fetch(adminReq('/admin/quota', 'POST', { daily: 10 }), env));
  await out(await worker.fetch(adminReq('/admin/lock', 'POST', { locked: true }), env));
  await out(await worker.fetch(adminReq('/admin/lock', 'POST', { locked: false }), env));
  await out(await worker.fetch(adminReq('/admin/server/1', 'GET'), env));

  const page1 = await out(await worker.fetch(adminReq('/admin/audit?limit=2', 'GET'), env));
  assert.equal(page1.status, 200, JSON.stringify(page1.body));
  assert.equal(page1.body.items.length, 2);
  assert.ok(page1.body.nextCursor, '5 条审计只取 2 条却没有 nextCursor');

  const page2 = await out(await worker.fetch(
    adminReq('/admin/audit?limit=2&cursor=' + encodeURIComponent(page1.body.nextCursor), 'GET'), env));
  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 2);
  const ids1 = new Set(page1.body.items.map(item => item.id));
  assert.equal(page2.body.items.some(item => ids1.has(item.id)), false, '分页出现重复条目');

  const all = await out(await worker.fetch(adminReq('/admin/audit?limit=50', 'GET'), env));
  assert.equal(all.body.items.length, 5);
  const serialized = JSON.stringify(all.body);
  assert.equal(serialized.includes(TOKEN), false, '审计日志泄露了管理令牌明文');
  assert.equal(serialized.includes(ADMIN_IP), false, '审计日志泄露了完整来源 IP');
  for (const item of all.body.items) {
    assert.match(item.ipHash, /^[0-9a-f]{16}$/, `ipHash 格式不对：${item.ipHash}`);
    assert.ok(item.ts > 0 && item.action);
  }
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（1/2/3）`
  + `｜覆盖=K07全端点401与零DO调用,/registry/admin-accounts隔离,成员表增删与占用聚合,`
  + `单台账号安全投影与全响应递归扫零凭证字段,配额读写与注册锁定联动,审计分页且无明文令牌/完整IP`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
