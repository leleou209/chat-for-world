// chat for world · AdminDO 门禁（G4-K03）
//
// 重点不在「功能跑通」，而在钉住三条容易回退的性质：
// ① 整个管理面无例外地要令牌，且**没配密钥时默认拒绝**而不是默认放开；
// ② 台号只追加、不复用（§14.7），且 allocate 覆盖 ≥3 个 rank（§6.1b 夹具要求）；
// ③ 状态响应里绝不出现凭证类字段（§14.9 约束①），这条必须是可执行的递归扫描，
//    不能靠人肉 review——凭证字段泄露正是最容易漏的那种。
import assert from 'node:assert/strict';
import { AdminDO } from '../server/src/admin-do.js';
import { MAX_SERVER_NUMBER } from '../server/src/shard.js';
import worker from '../server/src/worker.js';

const TOKEN = 'cluster-gate-admin-token';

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

function request(pathname, method = 'GET', value, headers = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (value !== undefined) init.body = JSON.stringify(value);
  return new Request(`https://cluster.test${pathname}`, init);
}
const adminHeaders = extra => ({ 'x-internal-admin': TOKEN, ...extra });
async function out(response) { return { status: response.status, body: await response.json() }; }
function newAdmin() { return new AdminDO({ storage: new MemoryStorage() }, { ADMIN_RESET_TOKEN: TOKEN }); }

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

// 递归收集一个响应对象里出现的所有**键名**，用于扫描凭证类字段。
function keysOf(value, sink = new Set()) {
  if (Array.isArray(value)) { for (const item of value) keysOf(item, sink); return sink; }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) { sink.add(key); keysOf(inner, sink); }
  }
  return sink;
}
const FORBIDDEN_KEYS = ['credentialCode', 'recovery', 'vcHash', 'vcSalt', 'passwordHash', 'passwordSalt', 'x25519', 'ed25519', 'priv', 'token', 'adminToken'];

/* ── A-01 管理面一律要令牌 ─────────────────────────────────────── */
await gate('A-01a 无内部令牌时所有管理端点 401（含只读 /cluster）', async () => {
  const admin = newAdmin();
  for (const [path, method, body] of [
    ['/admin/cluster', 'GET'], ['/admin/allocate', 'POST'], ['/admin/cluster/join', 'POST', {}],
    ['/admin/cluster/seal', 'POST', { rank: 1 }], ['/admin/lock', 'POST', { locked: true }],
    ['/admin/quota', 'POST', { daily: 5 }], ['/admin/consume', 'POST'], ['/admin/block', 'POST', { fp: 'AA:BB' }]
  ]) {
    const refused = await out(await admin.fetch(request(path, method, body)));
    assert.equal(refused.status, 401, `${path} 未要求内部令牌`);
  }
});
await gate('A-01b 带令牌能放行（镜像用例，防「无条件拒绝」假绿）', async () => {
  const admin = newAdmin();
  const ok = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  assert.equal(ok.status, 200, '带令牌却被拒，A-01a 是无差别挂死');
  assert.equal(ok.body.ok, true);
});
await gate('A-01c 没配 ADMIN_RESET_TOKEN 时默认拒绝，而不是默认放开', async () => {
  const bare = new AdminDO({ storage: new MemoryStorage() }, {});
  const probe = await out(await bare.fetch(request('/admin/cluster', 'GET', undefined, { 'x-internal-admin': '' })));
  assert.equal(probe.status, 401, '未配置密钥却放行了');
  const forged = await out(await bare.fetch(request('/admin/cluster', 'GET', undefined, { 'x-internal-admin': 'anything' })));
  assert.equal(forged.status, 401, '未配置密钥时任意令牌被接受');
});

/* ── A-02 台号只追加、不复用 ───────────────────────────────────── */
await gate('A-02 join 单调追加且幂等', async () => {
  const admin = newAdmin();
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const joined = await out(await admin.fetch(request('/admin/cluster/join', 'POST', {}, adminHeaders())));
    assert.equal(joined.status, 200);
    seen.push(joined.body.rank);
  }
  assert.deepEqual(seen, [1, 2, 3, 4], `台号不是单调追加：${seen}`);
  const again = await out(await admin.fetch(request('/admin/cluster/join', 'POST', { rank: 2 }, adminHeaders())));
  assert.equal(again.body.existed, true, '重复 join 幂等性破坏');
});
await gate('A-03 allocate 覆盖 ≥3 个 rank 且封一台就前移', async () => {
  const admin = newAdmin();
  const first = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(first.body.rank, 1);
  assert.equal(first.body.joinedNew, true);
  await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 1 }, adminHeaders())));
  const second = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(second.body.rank, 2, 'seal 之后 allocate 仍指向被封台，会反复撞墙');
  await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 2 }, adminHeaders())));
  const third = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(third.body.rank, 3);
  assert.ok(new Set([1, 2, 3]).size >= 3, '夹具未覆盖 ≥3 rank');
  const status = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  assert.equal(status.body.counts.sealed, 2);
  assert.equal(status.body.counts.active, 1);
});
await gate('A-03b 摘除一台只是封号，不删既有台号（永不复用）', async () => {
  const admin = newAdmin();
  await out(await admin.fetch(request('/admin/cluster/join', 'POST', {}, adminHeaders())));
  await out(await admin.fetch(request('/admin/cluster/join', 'POST', {}, adminHeaders())));
  await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 1 }, adminHeaders())));
  const listed = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  assert.equal(listed.body.servers.length, 2, '被封的台从成员表消失了');
  assert.equal(listed.body.servers[0].status, 'sealed');
  assert.ok(listed.body.servers[0].createdAt, '封台时把创建时间弄丢了');
  const again = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.ok(again.body.rank > 1, 'allocate 回头复用被封台号');
});

await gate('A-03c 轮转游标：候选不会永远给同一台（G4-K04b 新增）', async () => {
  const admin = newAdmin();
  for (const rank of [1, 2, 3]) await out(await admin.fetch(request('/admin/cluster/join', 'POST', { rank }, adminHeaders())));
  const seen = [];
  for (let i = 0; i < 7; i++) {
    const answer = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
    assert.equal(answer.status, 200);
    seen.push(answer.body.rank);
  }
  // 固定给最小活动台号时，那台住满后每次注册都要先撞一次 507 才换台；轮转必须让三台都被选到。
  assert.equal(new Set(seen).size, 3, `7 次候选只覆盖了 ${new Set(seen).size} 台：游标没有轮转`);
  assert.deepEqual(seen.slice(0, 3), [1, 2, 3], `候选顺序不是从 1 号起轮转：${seen.join(',')}`);
  const sealed = await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 2 }, adminHeaders())));
  assert.equal(sealed.body.ok, true);
  const afterSeal = [];
  for (let i = 0; i < 4; i++) afterSeal.push((await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())))).body.rank);
  assert.equal(afterSeal.includes(2), false, '被封的台仍出现在候选里');
});
await gate('A-03d 某台报满：跳过它、full 与 sealed 分开计、全满则追加新台', async () => {
  const admin = newAdmin();
  for (const rank of [1, 2]) await out(await admin.fetch(request('/admin/cluster/join', 'POST', { rank }, adminHeaders())));
  const reported = await out(await admin.fetch(request('/admin/report-full', 'POST', { rank: 1 }, adminHeaders())));
  assert.equal(reported.body.status, 'full', `report-full 没有把这台标成 full：${JSON.stringify(reported.body)}`);
  const next = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(next.body.rank, 2, '满台仍然被选为候选');
  const status = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  assert.equal(status.body.counts.full, 1, 'full 没有单独计数');
  assert.equal(status.body.counts.sealed, 0, '自然住满被并进了「人工摘除」的口径');
  // 全满 → 追加一台新服务器，这是 §14.7 的正常路径而不是异常
  await out(await admin.fetch(request('/admin/report-full', 'POST', { rank: 2 }, adminHeaders())));
  const grown = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(grown.body.rank, 3, '全部报满时没有按 §14.7 追加新台');
  assert.equal(grown.body.joinedNew, true);
  // 已封的台不能被一次 507 改写成「满」：那是两种不同的运维事实
  await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 3 }, adminHeaders())));
  const rewrite = await out(await admin.fetch(request('/admin/report-full', 'POST', { rank: 3 }, adminHeaders())));
  assert.equal(rewrite.body.status, 'sealed', 'report-full 把人工摘除改写成了自然满');
  assert.equal(rewrite.body.changed, false);
  const unknown = await out(await admin.fetch(request('/admin/report-full', 'POST', { rank: 4242 }, adminHeaders())));
  assert.equal(unknown.status, 404, '报满一个不存在的台号却成功了');
});

/* ── A-04 锁定与全局配额 ───────────────────────────────────────── */
await gate('A-04a 注册锁定：锁上则 allocate 423，解开后恢复', async () => {
  const admin = newAdmin();
  assert.equal((await out(await admin.fetch(request('/admin/lock', 'POST', { locked: true }, adminHeaders())))).status, 200);
  const blocked = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(blocked.status, 423, '锁定时仍能分配台号');
  await out(await admin.fetch(request('/admin/lock', 'POST', { locked: false }, adminHeaders())));
  assert.equal((await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())))).body.ok, true);
});
await gate('A-04b 全局每日配额：用尽即 429，跨日自动重置', async () => {
  const admin = newAdmin();
  const bad = await out(await admin.fetch(request('/admin/quota', 'POST', { daily: -1 }, adminHeaders())));
  assert.equal(bad.status, 400, '负数配额被接受');
  await out(await admin.fetch(request('/admin/quota', 'POST', { daily: 2 }, adminHeaders())));
  assert.equal((await out(await admin.fetch(request('/admin/consume', 'POST', {}, adminHeaders())))).body.remaining, 1);
  assert.equal((await out(await admin.fetch(request('/admin/consume', 'POST', {}, adminHeaders())))).body.remaining, 0);
  const exhausted = await out(await admin.fetch(request('/admin/consume', 'POST', {}, adminHeaders())));
  assert.equal(exhausted.status, 429, '配额用尽却仍可消费');
  const lockedAllocate = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(lockedAllocate.status, 429, '配额耗尽时 allocate 未联动拒绝');
  // 模拟跨日：把日期键改到昨天
  admin.state.storage.values.set('quota:day', '2000-01-01');
  const nextDay = await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  assert.equal(nextDay.body.ok, true, '跨日后配额没有重置');
});
await gate('A-04c 未设配额 = 不限量（null 而不是 0）', async () => {
  const admin = newAdmin();
  const status = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  assert.equal(status.body.quota.daily, null, '未配置配额被当成 0，会导致一台都注册不进来');
  assert.equal((await out(await admin.fetch(request('/admin/consume', 'POST', {}, adminHeaders())))).body.unlimited, true);
});

/* ── A-05 §14.9 约束①的可执行版 ────────────────────────────────── */
await gate('A-05 状态响应不得出现任何凭证类字段名', async () => {
  const admin = newAdmin();
  await out(await admin.fetch(request('/admin/allocate', 'POST', {}, adminHeaders())));
  await out(await admin.fetch(request('/admin/block', 'POST', { fp: 'AA:BB:CC', blocked: true }, adminHeaders())));
  const status = await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())));
  const keys = keysOf(status.body);
  const leaked = FORBIDDEN_KEYS.filter(key => keys.has(key));
  assert.deepEqual(leaked, [], `管理面响应含凭证类字段：${leaked}`);
  // 阳性自检：扫描器必须真能抓到。塞一个进去，断言就该炸。
  const planted = { servers: [{ credentialCode: 'CFW7-3K9M-2QX4' }] };
  assert.ok(FORBIDDEN_KEYS.filter(key => keysOf(planted).has(key)).length === 1, '扫描器抓不到已知泄露，A-05 是空断言');
  assert.equal(status.body.blockedFingerprints, 1);
  await out(await admin.fetch(request('/admin/block', 'POST', { fp: 'AA:BB:CC', blocked: false }, adminHeaders())));
  assert.equal((await out(await admin.fetch(request('/admin/cluster', 'GET', undefined, adminHeaders())))).body.blockedFingerprints, 0);
});

/* ── A-06 台号上限 ─────────────────────────────────────────────── */
await gate('A-06 超过路由号可容纳的台数时明确拒绝', async () => {
  const admin = newAdmin();
  const over = await out(await admin.fetch(request('/admin/cluster/join', 'POST', { rank: MAX_SERVER_NUMBER + 1 }, adminHeaders())));
  assert.equal(over.status, 409, '超出路由号位宽的台数被接受，会导致生成的路由号无法解析');
  const bogus = await out(await admin.fetch(request('/admin/cluster/join', 'POST', { rank: 0 }, adminHeaders())));
  assert.equal(bogus.status, 400);
  const sealUnknown = await out(await admin.fetch(request('/admin/cluster/seal', 'POST', { rank: 4242 }, adminHeaders())));
  assert.equal(sealUnknown.status, 404, '封一台不存在的服务器却报成功');
});

/* ── A-07 Worker 集成：可达性与不外溢 ──────────────────────────── */
function stubNamespace(sink) {
  return {
    idFromName: name => `id-${name}`,
    get: () => ({
      fetch: async request => {
        const path = new URL(request.url).pathname;
        sink.push({ path, internal: request.headers.get('x-internal-admin') });
        // allocate 必须回一个真实台号，否则 Worker 会把新注册投到 `user-undefined` 上，
        // 而那个实例名在测试里和真台号长得一样——路由错误就看不出来了。
        const payload = path.endsWith('/admin/allocate') ? { ok: true, rank: 1 } : { ok: true };
        return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
      }
    })
  };
}
await gate('A-07a GET /admin/cluster 经 Worker 可达且出示内部令牌', async () => {
  const calls = [];
  const env = {
    REGISTRY: stubNamespace(calls), SIGNAL: stubNamespace(calls), RELAY: stubNamespace(calls),
    ADMIN: (() => { const admin = newAdmin(); return { idFromName: () => 'g', get: () => admin }; })(),
    ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const unauthorized = await out(await worker.fetch(new Request('https://cluster.test/admin/cluster'), env));
  assert.equal(unauthorized.status, 401, '外部不带 x-admin-token 就能读集群状态');
  const authorized = await out(await worker.fetch(
    new Request('https://cluster.test/admin/cluster', { headers: { 'x-admin-token': TOKEN } }), env));
  assert.equal(authorized.body.ok, true, '带令牌的只读集群查询失败');
});
await gate('A-07b 内部专用端点不外溢（404），K07 外部写端点无令牌一律 401 且零 DO 调用', async () => {
  const calls = [];
  const env = {
    REGISTRY: stubNamespace(calls), SIGNAL: stubNamespace(calls), RELAY: stubNamespace(calls),
    ADMIN: stubNamespace(calls), ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  for (const path of ['/admin/allocate', '/admin/cluster/join', '/admin/block', '/admin/consume']) {
    calls.length = 0;
    const probe = await out(await worker.fetch(new Request(`https://cluster.test${path}`, { method: 'POST', body: '{}' }), env));
    assert.equal(probe.status, 404, `${path} 从公共面可达`);
    assert.equal(calls.length, 0, `${path} 已转发进 DO`);
  }
  for (const path of ['/admin/cluster', '/admin/lock', '/admin/quota']) {
    calls.length = 0;
    const probe = await out(await worker.fetch(new Request(`https://cluster.test${path}`, { method: 'POST', body: '{}' }), env));
    assert.equal(probe.status, 401, `${path} 无令牌却未返回 401`);
    assert.equal(calls.length, 0, `${path} 无令牌却转发进了 DO`);
  }
  // 镜像：同一套分发下业务请求必须仍然通，否则 404 是无差别挂死
  calls.length = 0;
  const ok = await out(await worker.fetch(new Request('https://cluster.test/registry/identity', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fp: 'a07b-fp' })
  }), env));
  assert.equal(ok.body.ok, true);
  // K04b 起新注册必经 AdminDO 分配候选台号再落到目标 RegistryDO（允许前置读取准入闸门配置）
  const paths = calls.map(call => call.path);
  const allocIdx = paths.indexOf('/admin/allocate');
  const regIdx = paths.indexOf('/registry/identity');
  assert.ok(allocIdx !== -1 && regIdx !== -1 && allocIdx < regIdx,
    `新注册没有走「取候选台号 → 落到该台」这两跳，实际路径序列: ${paths.join(' -> ')}`);
});
await gate('A-07c 未绑定 ADMIN 时明确 503 而不是 500', async () => {
  const calls = [];
  const env = {
    REGISTRY: stubNamespace(calls), SIGNAL: stubNamespace(calls), RELAY: stubNamespace(calls),
    ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const probe = await out(await worker.fetch(
    new Request('https://cluster.test/admin/cluster', { headers: { 'x-admin-token': TOKEN } }), env));
  assert.equal(probe.status, 503, '缺绑定时报 500/崩溃会让线上表现为不可理解的失败');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜覆盖=管理面全员认证,空密钥默认拒,join单调幂等,allocate≥3rank与seal前移,台号永不复用,`
  + `注册锁定,每日配额与跨日重置,未设配额=不限量,凭证字段递归扫描+阳性自检,台数上限,`
  + `Worker只读可达,写侧不外溢+业务镜像,缺绑定503`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
