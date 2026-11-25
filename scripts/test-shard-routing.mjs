// chat for world · 信令/中继按台分片的入口路由门禁（G4-K04a）
//
// 为什么必须有这个文件：改完之后 18 个既有测试全绿，但它们**没有一个穿过 `/signal/send`
// 或 `/signal/ws`**——全绿是因为没测到，不是因为测过了。分片路由的错误恰恰表现为
// 「看起来一切正常，只是所有人都还在同一个实例上」。
//
// 夹具的阳性自检放在最前面：先证明这套桩能区分「按台分片」和「永远 global」。
//
// 第二层教训（建构 112）：本文件初版 14 条全绿，却同时把现网每个账号的码断言成「应被拒绝」。
// 夹具里的码全是我自己合成的 7 位以上数字，而服务端实际发放的是 6 位码——**用例里的常量
// 不是真相的来源**。所以 R-08 直接调 `randomCode()`，让路由器和生成器共用同一个真相。
import assert from 'node:assert/strict';
import { SignalDO, RelayDO, RegistryDO, randomCode } from '../server/src/dos.js';
import worker from '../server/src/worker.js';
import { formatRouteId } from '../server/src/shard.js';

const TOKEN = 'routing-gate-token';
const RANKS = [1, 2, 7];                 // ≥3 个 rank，满足 stage-plan §6.1b
const CODES = RANKS.map(rank => formatRouteId(rank, 111111 + rank));

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

function post(path, value, headers = {}) {
  return new Request(`https://routing.test${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value)
  });
}
async function out(response) { return { status: response.status, body: await response.json() }; }

/**
 * 假 namespace：记录每次被要到的**实例名**。
 * `response` 回调用来伪造 DO 的回答（比如 verify 返回目标路由号）。
 */
function fakeNamespace(label, sink, response) {
  return {
    idFromName: name => `${label}/${name}`,
    get: id => ({
      fetch: async request => {
        const body = await request.text();
        sink.push({ id, path: new URL(request.url).pathname, body });
        const payload = response ? response({ id, path: new URL(request.url).pathname, body }) : { ok: true, deleted: 1 };
        return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
      }
    })
  };
}

function buildEnv(extra = {}) {
  const calls = [];
  const adminServers = RANKS.map(rank => ({ rank }));
  const env = {
    REGISTRY: extra.registryNamespace || fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: CODES[2], deleted: 1 })),
    SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, delivered: true, deleted: 3 })),
    RELAY: fakeNamespace('RELAY', calls, () => ({ ok: true, delivered: true, deleted: 5 })),
    ADMIN: extra.noAdmin ? undefined : fakeNamespace('ADMIN', calls, () => ({ ok: true, servers: adminServers, counts: { total: 3 } })),
    ADMIN_RESET_TOKEN: TOKEN,
    CFW_ENV: 'dev'
  };
  return { env, calls };
}

/* ── R-00 阳性自检：夹具必须能区分「分片」与「永远 global」 ───────── */
await gate('R-00 夹具自检：能分辨分片与不分片', async () => {
  const { env, calls } = buildEnv();
  await worker.fetch(post('/signal/send', { to: CODES[1], from: CODES[0], data: { t: 'x' } }), env);
  const ids = new Set(calls.filter(call => call.id.startsWith('SIGNAL/')).map(call => call.id));
  assert.equal(ids.size, 1, '同一次调用被投到多个 SIGNAL 实例');
  assert.ok([...ids][0].includes('user-'), `实例名里没有分片痕迹：${[...ids][0]}`);

  const spread = new Set();
  for (const code of CODES) {
    const probe = buildEnv();
    await worker.fetch(post('/signal/send', { to: code, from: CODES[0], data: { t: 'x' } }), probe.env);
    spread.add(probe.calls.filter(c => c.id.startsWith('SIGNAL/'))[0].id);
  }
  assert.equal(spread.size, RANKS.length, `三个 rank 落到了 ${spread.size} 个实例——桩无法区分分片与否`);
});

/* ── R-01 按 to 而不是按 from 路由 ─────────────────────────────── */
await gate('R-01 /signal/send 按 to 路由，不按 from', async () => {
  const { env, calls } = buildEnv();
  const answer = await out(await worker.fetch(post('/signal/send', { to: CODES[2], from: CODES[0], data: { t: 'msg' } }), env));
  assert.equal(answer.body.ok, true);
  const signal = calls.filter(call => call.id.startsWith('SIGNAL/'));
  assert.equal(signal.length, 1);
  assert.ok(signal[0].id.endsWith('/user-7'), `投错了实例：${signal[0].id}`);
});
await gate('R-01b /relay/ws 按 code 路由，且不同 rank 不同实例', async () => {
  const seen = [];
  for (const code of CODES) {
    const { env, calls } = buildEnv();
    const answer = await out(await worker.fetch(
      new Request(`https://routing.test/relay/ws?code=${encodeURIComponent(code)}&deviceId=win%3Arouting-dev`), env));
    // 桩 namespace 不会产 101，这里要验的是**路由到了哪个实例**，不是握手结果。
    assert.equal(answer.status, 200, `/relay/ws 未抵达桩 DO（status=${answer.status}）`);
    assert.equal(answer.body.ok, true);
    const relay = calls.filter(call => call.id.startsWith('RELAY/'));
    assert.equal(relay.length, 1, `RELAY 被调用 ${relay.length} 次`);
    seen.push(relay[0].id);
  }
  assert.equal(new Set(seen).size, RANKS.length, `ws 仍集中在 ${new Set(seen).size} 个实例——S-01 的 WS 天花板没被解开`);
});

/* ── R-02 转发必须带上原文 body ────────────────────────────────── */
await gate('R-02 为算分片键读过 body 后，转发时原文仍在（不是空 body）', async () => {
  const { env, calls } = buildEnv();
  const payload = { to: CODES[1], from: CODES[0], data: { t: 'msg', id: 'm-42', body: '密文占位' }, toDeviceId: 'win:target-dev' };
  await worker.fetch(post('/signal/send', payload), env);
  const signal = calls.find(call => call.id.startsWith('SIGNAL/'));
  assert.ok(signal, 'SIGNAL 没被调用');
  assert.equal(signal.body, JSON.stringify(payload), '转发 body 与原始 body 不一致——流被消费后没重建');
  assert.deepEqual(JSON.parse(signal.body).data, payload.data, 'data 字段在重建时丢了');
});

/* ── R-03 无效码不得触达 DO ─────────────────────────────────────── */
await gate('R-03 无效/不可路由的码 → 400，且一次 DO 都不碰', async () => {
  // 注意这里**不含** 6 位老码。老码由 R-08 单独验它必须可达。
  for (const bad of ['12345', '0123456', '1000000', '1999999', 'abc', '', '1 2 3 4 5']) {
    const { env, calls } = buildEnv();
    const send = await out(await worker.fetch(post('/signal/send', { to: bad, from: CODES[0], data: { t: 'x' } }), env));
    assert.equal(send.status, 400, `send 未拒绝无效 to="${bad}"`);
    assert.equal(calls.length, 0, `无效 to="${bad}" 仍然触达了 DO`);

    const { env: wsEnv, calls: wsCalls } = buildEnv();
    const ws = await out(await worker.fetch(new Request(`https://routing.test/relay/ws?code=${encodeURIComponent(bad)}`), wsEnv));
    assert.equal(ws.status, 400, `ws 未拒绝无效 code="${bad}"`);
    assert.equal(wsCalls.length, 0, `无效 code="${bad}" 仍然触达了 DO`);
  }
  // 镜像：合法码必须真的走到 DO，否则上面的「零调用」是无差别挂死
  const mirror = buildEnv();
  await worker.fetch(post('/signal/send', { to: CODES[0], from: CODES[1], data: { t: 'x' } }), mirror.env);
  assert.ok(mirror.calls.some(call => call.id.startsWith('SIGNAL/')), '合法码也没抵达 DO，R-03 是无差别拒绝');
});
await gate('R-03b /send 缺 to 或 body 非 JSON → 400 且不碰 DO', async () => {
  const missing = buildEnv();
  const r1 = await out(await worker.fetch(post('/signal/send', { from: CODES[0], data: { t: 'x' } }), missing.env));
  assert.equal(r1.status, 400);
  assert.equal(missing.calls.length, 0);
  const broken = buildEnv();
  const r2 = await out(await worker.fetch(new Request('https://routing.test/signal/send', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json'
  }), broken.env));
  assert.equal(r2.status, 400, '畸形 JSON 应被拒而不是抛未捕获异常');
  assert.equal(broken.calls.length, 0);
});

/* ── R-04 notify-add 投到目标所在台 ────────────────────────────── */
await gate('R-04 notify-add 按 verify 解析出的目标路由号投递', async () => {
  const { env, calls } = buildEnv();     // 桩的 REGISTRY.verify 返回 code = CODES[2]（rank 7）
  const answer = await out(await worker.fetch(post('/signal/notify-add', {
    fromFp: 'AA:11', toNick: '目标鲸', vc: '1234', fromCode: CODES[0], fromNick: '阿鲸', fromPub: { x25519: 'p' }
  }), env));
  assert.equal(answer.body.ok, true);
  const signal = calls.filter(call => call.id.startsWith('SIGNAL/'));
  assert.equal(signal.length, 1);
  assert.ok(signal[0].id.endsWith('/user-7'), `加好友通知投错实例：${signal[0].id}`);
  assert.equal(new URL('https://x' + signal[0].path).pathname, '/signal/notify-add');
  // 光验实例名不够：转发出去的**载荷**也得对。曾经有一条只改载荷 toCode 的变异压不红本用例，
  // 因为分片键取的是 vj.code 而不是 body 里的字段——说明当时载荷根本没被检查。
  const forwarded = JSON.parse(signal[0].body);
  assert.equal(forwarded.toCode, CODES[2], '转发的 toCode 不是 verify 解析出的目标路由号');
  assert.equal(forwarded.fromFp, 'AA:11');
  assert.equal(forwarded.fromNick, '阿鲸');
});
await gate('R-04b verify 返回不可路由的码 → 502 且不投信令', async () => {
  const calls = [];
  const env = {
    REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: '12 34' })),
    SIGNAL: fakeNamespace('SIGNAL', calls), RELAY: fakeNamespace('RELAY', calls),
    ADMIN: fakeNamespace('ADMIN', calls), ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const answer = await out(await worker.fetch(post('/signal/notify-add', { fromFp: 'AA', toNick: '目标鲸', vc: '1' }), env));
  assert.equal(answer.status, 502, '目标码无法定位分片却仍然成功返回');
  assert.equal(calls.filter(call => call.id.startsWith('SIGNAL/')).length, 0);
});

/* ── R-05 管理清理必须覆盖全部分片实例 + 老 global ───────────────── */
await gate('R-05 /admin/prune 扇出到全部 rank 与 global 并汇总删除数', async () => {
  const { env, calls } = buildEnv();
  const expected = RANKS.length + 1;                       // 3 台 + 分片前的 global
  const cutoff = Date.now() - 200 * 24 * 60 * 60 * 1000;
  const answer = await out(await worker.fetch(
    post('/admin/prune', { before: cutoff, dryRun: false, namespace: 'e2e-' }, { 'x-admin-token': TOKEN }), env));
  assert.equal(answer.body.ok, true);
  const signal = calls.filter(call => call.id.startsWith('SIGNAL/'));
  const relay = calls.filter(call => call.id.startsWith('RELAY/'));
  assert.equal(signal.length, expected, `prune 只清了 ${signal.length} 个实例，其余上的暂存会留着却报成功`);
  assert.equal(relay.length, expected);
  assert.equal(answer.body.shards.signal, expected);
  assert.equal(answer.body.deleted.signal, 3 * expected, '未按实例汇总删除数');
  assert.equal(answer.body.deleted.relay, 5 * expected);
  const paths = new Set(signal.map(call => call.path));
  assert.deepEqual([...paths], ['/signal/prune']);
  // 老账号的数据全在 global 里，漏了它这条清理就是假的
  assert.ok(signal.some(call => call.id === 'SIGNAL/global'), 'prune 未覆盖分片前的 global 实例');
  // K04b 起注册表也是多实例的：漏掉任何一台，那上面的账号就留着而回执照样报成功
  const registry = calls.filter(call => call.id.startsWith('REGISTRY/'));
  assert.equal(registry.length, expected, `prune 只清了 ${registry.length} 个注册表实例`);
  assert.ok(registry.some(call => call.id === 'REGISTRY/global'), 'prune 漏掉了注册表的 global 实例');
  assert.ok(registry.every(call => call.path === '/registry/prune'), '注册表被清了不该被碰的路径');
  assert.equal(answer.body.ranksSource, 'admin');
  assert.equal(answer.body.authoritativeRanks, true);
  assert.deepEqual(answer.body.instances, ['global', 'user-1', 'user-2', 'user-7']);
});
await gate('R-05b /admin/reset 同样扇出，且仍要求二次确认', async () => {
  const { env, calls } = buildEnv();
  const answer = await out(await worker.fetch(
    new Request('https://routing.test/admin/reset', { method: 'POST', headers: { 'x-admin-token': TOKEN } }), env));
  assert.equal(answer.body.ok, true);
  assert.equal(calls.filter(call => call.id.startsWith('SIGNAL/')).length, RANKS.length + 1);
  // 注册表分片后 reset 同样要覆盖每一台 + 旧 global（K04b）
  const resetRegistry = calls.filter(call => call.id.startsWith('REGISTRY/'));
  assert.equal(resetRegistry.length, RANKS.length + 1, `reset 只清了 ${resetRegistry.length} 个注册表实例`);
  assert.ok(resetRegistry.some(call => call.id === 'REGISTRY/global'), 'reset 漏掉了注册表的 global 实例');
  // reset 的回执必须自己说清「这次覆盖是不是权威的」，口径与 prune 一致（两条变异各自守一条）。
  assert.equal(answer.body.ranksSource, 'admin');
  assert.equal(answer.body.authoritativeRanks, true);
  assert.deepEqual(answer.body.instances, ['global', 'user-1', 'user-2', 'user-7']);
  const prod = buildEnv();
  const refused = await out(await worker.fetch(new Request('https://routing.test/admin/reset', {
    method: 'POST', headers: { 'x-admin-token': TOKEN }
  }), (() => { prod.env.CFW_ENV = 'production'; return prod.env; })()));
  assert.equal(refused.status, 403, '生产环境缺 x-admin-confirm 却执行了重置');
  assert.equal(refused.body.ok, false, '被拒的响应应当显式 ok:false，而不是依赖字段缺失');
  assert.equal(refused.body.deleted, undefined, '403 响应里不该带任何执行结果');
});
await gate('R-05c AdminDO 缺席时退回 global 实例，不静默跳过清理', async () => {
  const { env, calls } = buildEnv({ noAdmin: true });
  const cutoff = Date.now() - 200 * 24 * 60 * 60 * 1000;
  const answer = await out(await worker.fetch(
    post('/admin/prune', { before: cutoff, dryRun: false, namespace: 'e2e-' }, { 'x-admin-token': TOKEN }), env));
  assert.equal(answer.body.ok, true);
  assert.equal(answer.body.shards.signal, 1);
  assert.equal(calls.filter(call => call.id.startsWith('SIGNAL/'))[0].id, 'SIGNAL/global',
    '退回的实例名必须正是老账号所在的那个');
  assert.equal(answer.body.ranksSource, 'admin-unbound');
  assert.equal(answer.body.authoritativeRanks, false, '成员表不可用却声称是权威枚举');
});
await gate('R-05d 成员表为空 ≠ 集群只有一台（K04b 前allocate无调用方）', async () => {
  const calls = [];
  const env = {
    REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: CODES[0], deleted: 1 })),
    SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, deleted: 0 })),
    RELAY: fakeNamespace('RELAY', calls, () => ({ ok: true, deleted: 0 })),
    ADMIN: fakeNamespace('ADMIN', calls, () => ({ ok: true, servers: [], counts: { total: 0 } })),
    ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const cutoff = Date.now() - 200 * 24 * 60 * 60 * 1000;
  const answer = await out(await worker.fetch(
    post('/admin/prune', { before: cutoff, dryRun: false, namespace: 'e2e-' }, { 'x-admin-token': TOKEN }), env));
  assert.equal(answer.body.ok, true);
  assert.equal(answer.body.ranksSource, 'admin-empty');
  assert.equal(answer.body.authoritativeRanks, false);
  assert.deepEqual(answer.body.instances, ['global'], '空成员表被当成「一台都没有」而什么都不清');
  assert.ok(calls.some(call => call.id === 'SIGNAL/global'), '空成员表时跳过了 global 清理');
});
await gate('R-05e AdminDO 报错时仍清 global，并把不可靠来源带进响应', async () => {
  const calls = [];
  const brokenAdmin = {
    idFromName: name => `ADMIN/${name}`,
    get: () => ({ fetch: async () => { throw new Error('admin down'); } })
  };
  const env = {
    REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: CODES[0], deleted: 1 })),
    SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, deleted: 2 })),
    RELAY: fakeNamespace('RELAY', calls, () => ({ ok: true, deleted: 2 })),
    ADMIN: brokenAdmin, ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const answer = await out(await worker.fetch(new Request('https://routing.test/admin/reset', {
    method: 'POST', headers: { 'x-admin-token': TOKEN }
  }), env));
  assert.equal(answer.body.ok, true, 'AdminDO 故障不应让整次重置失败');
  assert.equal(answer.body.ranksSource, 'admin-error');
  assert.equal(answer.body.authoritativeRanks, false);
  assert.ok(calls.some(call => call.id === 'SIGNAL/global'));
});

await gate('R-05f reset 与 prune 对「覆盖是否权威」的声明必须一致', async () => {
  const cutoff = Date.now() - 200 * 24 * 60 * 60 * 1000;
  for (const variant of [{ noAdmin: true }, 'empty', 'error']) {
    let env, calls;
    if (variant === 'empty') {
      calls = [];
      env = {
        REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: CODES[0], deleted: 1 })),
        SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, deleted: 0 })),
        RELAY: fakeNamespace('RELAY', calls, () => ({ ok: true, deleted: 0 })),
        ADMIN: fakeNamespace('ADMIN', calls, () => ({ ok: true, servers: [] })),
        ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
      };
    } else if (variant === 'error') {
      calls = [];
      env = {
        REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: CODES[0], deleted: 1 })),
        SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, deleted: 0 })),
        RELAY: fakeNamespace('RELAY', calls, () => ({ ok: true, deleted: 0 })),
        ADMIN: { idFromName: name => `ADMIN/${name}`, get: () => ({ fetch: async () => { throw new Error('down'); } }) },
        ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
      };
    } else {
      const built = buildEnv(variant);
      env = built.env; calls = built.calls;
    }
    const source = variant === 'empty' ? 'admin-empty' : variant === 'error' ? 'admin-error' : 'admin-unbound';
    const reset = await out(await worker.fetch(new Request('https://routing.test/admin/reset', {
      method: 'POST', headers: { 'x-admin-token': TOKEN }
    }), env));
    const beforeReset = calls.filter(call => call.id.startsWith('SIGNAL/')).length;
    const prune = await out(await worker.fetch(
      post('/admin/prune', { before: cutoff, dryRun: false, namespace: 'e2e-' }, { 'x-admin-token': TOKEN }), env));
    const afterPrune = calls.filter(call => call.id.startsWith('SIGNAL/')).length;
    assert.equal(beforeReset, 1, `${variant}：reset 应清 1 个实例（global）`);
    assert.equal(afterPrune - beforeReset, 1, `${variant}：prune 覆盖数与 reset 不一致`);
    for (const [label, body] of [['reset', reset.body], ['prune', prune.body]]) {
      assert.equal(body.ranksSource, source, `${label} 在 ${variant} 下报错来源`);
      assert.equal(body.authoritativeRanks, false, `${label} 在 ${variant} 下谎称权威枚举`);
      assert.deepEqual(body.instances, ['global'], `${label} 在 ${variant} 下的覆盖清单不对`);
    }
  }
});

/* ── R-06 注册表分片后的两条真实口径（G4-K04b）────────────────── */
await gate('R-06 按 code 寻址的注册表路径落到那一台；旧 6 位码落回 global', async () => {
  for (const [index, code] of CODES.entries()) {
    const probe = buildEnv();
    const answer = await out(await worker.fetch(post('/registry/heartbeat', { code }), probe.env));
    assert.equal(answer.body.ok, true);
    const hit = probe.calls.filter(call => call.id.startsWith('REGISTRY/'))[0];
    assert.equal(hit.id, `REGISTRY/user-${RANKS[index]}`, `集群码没有落到自己那一台：${hit.id}`);
  }
  // 旧 6 位码仍然必须可用——K04a 的导流在注册表这条路上同样成立，否则存量账号会当场失联。
  const legacyProbe = buildEnv();
  const legacy = await out(await worker.fetch(post('/registry/heartbeat', { code: '588459' }), legacyProbe.env));
  assert.equal(legacy.status, 200, `旧码 heartbeat 被拒：${JSON.stringify(legacy.body)}`);
  assert.equal(legacyProbe.calls.filter(call => call.id.startsWith('REGISTRY/'))[0].id, 'REGISTRY/global');
  // GET 形态（?code=）也必须同路
  const getProbe = buildEnv();
  await out(await worker.fetch(new Request(`https://routing.test/registry/devices?code=${encodeURIComponent(CODES[2])}`), getProbe.env));
  assert.equal(getProbe.calls.filter(call => call.id.startsWith('REGISTRY/'))[0].id, 'REGISTRY/user-7');
});
await gate('R-06c 未绑 NICKINDEX 时 login/search/verify 回退 global；裸 fp 试码一律 400 不碰 DO', async () => {
  // K06/K11 落地后：有 NICKINDEX 时走目录解析（见 test-search-verify.mjs）；
  // 本用例的桩未绑 NICKINDEX，验证无目录部署时三条昵称路径仍能平滑回退 global，
  // 同时验证裸 fp（不带 nick）在入口就被 400 拦下、一次 DO 都不碰。
  for (const [path, payload] of [
    ['/registry/login', { nick: '阿鲸', password: 'whatever-123' }],
    ['/registry/verify', { nick: '阿鲸', vc: '1234' }]
  ]) {
    const { env, calls } = buildEnv();
    await out(await worker.fetch(post(path, payload), env));
    const registry = calls.filter(call => call.id.startsWith('REGISTRY/'));
    assert.ok(registry.length >= 1, `${path} 没有抵达注册表`);
    assert.equal(registry[0].id, 'REGISTRY/global', `${path} 在无 NICKINDEX 时未回退 global`);
  }
  const searchProbe = buildEnv();
  await out(await worker.fetch(new Request('https://routing.test/registry/search?nick=' + encodeURIComponent('阿鲸')), searchProbe.env));
  assert.equal(searchProbe.calls.filter(call => call.id.startsWith('REGISTRY/'))[0].id, 'REGISTRY/global');

  const bareFp = buildEnv();
  const rejected = await out(await worker.fetch(post('/registry/verify', { fp: 'AA:11', vc: '1234' }), bareFp.env));
  assert.equal(rejected.status, 400, '裸 fp 试码未被 400 拒绝');
  assert.equal(bareFp.calls.length, 0, '裸 fp 试码仍然触达了 DO');
});
await gate('R-06b 未知首段路径仍然 404', async () => {
  const { env, calls } = buildEnv();
  for (const path of ['/bogus/send', '/', '/admin/unknown', '/signal']) {
    const probe = buildEnv();
    const answer = await out(await worker.fetch(new Request(`https://routing.test${path}`, { method: 'POST', body: '{}' }), probe.env));
    assert.equal(answer.status, 404, `${path} 未返回 404`);
  }
});

/* ── R-07 真实 DO 实例：分片后数据不串台 ─────────────────────────── */
await gate('R-07 两个 rank 的暂存互不可见（真实 SignalDO）', async () => {
  const stores = new Map();
  const storageFor = id => {
    if (!stores.has(id)) stores.set(id, { storage: new Map() });
    const backing = stores.get(id);
    return { storage: {
      async get(key) { return backing.storage.get(key); },
      async put(key, value) { backing.storage.set(key, value); },
      async delete(key) { backing.storage.delete(key); },
      async list(options = {}) {
        const prefix = String(options.prefix || '');
        return new Map([...backing.storage.entries()].filter(([key]) => key.startsWith(prefix)));
      }
    } };
  };
  const signalA = new SignalDO(storageFor('user-1'), {});
  const signalB = new SignalDO(storageFor('user-2'), {});
  await signalA.stash(CODES[0], { from: 'AA', data: { t: 'friend-add' } });
  await signalB.stash(CODES[1], { from: 'BB', data: { t: 'friend-add' } });
  const pendA = await storageFor('user-1').storage.get('pend:' + CODES[0]);
  const pendBOnA = await storageFor('user-1').storage.get('pend:' + CODES[1]);
  assert.equal(pendA.length, 1);
  assert.equal(pendBOnA, undefined, 'B 台的暂存出现在 A 台——分片后数据串了');
  assert.equal((await signalA.flushPending(CODES[1])).length, 0);
  assert.equal((await signalB.flushPending(CODES[1])).length, 1);
  [signalA, signalB].forEach(router => { if (router.wsPingTimer) clearInterval(router.wsPingTimer); });
});

/* ── R-08 现网真实发放的码必须全部可路由 ─────────────────────────
 * 这一条是建构 112 存在的理由。K04a 初版按 §14.2 的 n+6 规则用 shardIdFor 解析，
 * 而 `randomCode()` 至今发放 6 位码 ⇒ 解析得 null ⇒ 现网**每一个**账号的 /ws 变 400、
 * 加好友变 502。当时的 14 条门禁全绿，因为它们清一色用合成 7 位以上码，
 * 连 R-03 都把 '588459' 这个真实老码断言成「应当 400」——把故障写成了期望值。
 * 所以这里直接用**生成器本身**当夹具：改码规则的那一天，这条就会把路由器一起要求改。
 */
await gate('R-08 randomCode 发放的码全部可路由（连接/投递/加好友三条路都验）', async () => {
  const sample = [];
  for (let i = 0; i < 300; i++) sample.push(randomCode());
  assert.ok(sample.every(code => /^\d{3} \d{3}$/.test(code)),
    '夹具失效：randomCode 的形状已不是「三位 空格 三位」，本用例需要按新形状重写');
  // 这里**不**断言 300 个码互不相同：6 位码空间 10^6，300 个样本撞上重复的概率约 4.5%。
  // 一条每隔二十来次就自己红一次的门禁，下次红的时候没人会去看实现——它换来的假警报
  // 比它防住的漏检更贵。形状与条数才是这条用例真正依赖的前提。
  assert.equal(sample.length, 300);

  const { env, calls } = buildEnv();
  for (const code of sample.slice(0, 60)) {
    const ws = await out(await worker.fetch(
      new Request(`https://routing.test/signal/ws?code=${encodeURIComponent(code)}&deviceId=win%3Arouting-dev`), env));
    assert.equal(ws.status, 200, `老码 /ws 被拒：${code} → ${JSON.stringify(ws.body)}`);
    const send = await out(await worker.fetch(post('/signal/send', { to: code, from: sample[0], data: { t: 'x' } }), env));
    assert.equal(send.status, 200, `老码 /send 被拒：${code} → ${JSON.stringify(send.body)}`);
  }
  const signal = calls.filter(call => call.id.startsWith('SIGNAL/'));
  assert.ok(signal.length >= 120, `老码一次都没抵达 DO（实际 ${signal.length} 次）`);
  assert.ok(signal.every(call => call.id === 'SIGNAL/global'),
    `老码被投进了分片实例：${[...new Set(signal.map(call => call.id))].join(',')}`);

  // 镜像：同一次运行里集群码必须仍去 user-N，否则本用例只是「全投 global」的另一种假绿。
  const mirror = buildEnv();
  await worker.fetch(post('/signal/send', { to: CODES[2], from: sample[0], data: { t: 'x' } }), mirror.env);
  const clusterCall = mirror.calls.find(call => call.id.startsWith('SIGNAL/'));
  assert.equal(clusterCall.id, 'SIGNAL/user-7', '集群码被一起退化成 global——分片没生效');
});
await gate('R-08b notify-add 的目标是老码时投 global，不再误报 502', async () => {
  const calls = [];
  const env = {
    REGISTRY: fakeNamespace('REGISTRY', calls, () => ({ ok: true, code: '588 459', deleted: 1 })),
    SIGNAL: fakeNamespace('SIGNAL', calls, () => ({ ok: true, delivered: true })),
    RELAY: fakeNamespace('RELAY', calls), ADMIN: fakeNamespace('ADMIN', calls),
    ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev'
  };
  const answer = await out(await worker.fetch(post('/signal/notify-add', {
    fromFp: 'AA:11', toNick: '老码鲸', vc: '1234', fromCode: CODES[0], fromNick: '阿鲸', fromPub: { x25519: 'p' }
  }), env));
  assert.equal(answer.body.ok, true, '目标持老码时加好友不该失败');
  const signal = calls.filter(call => call.id.startsWith('SIGNAL/'));
  assert.equal(signal[0].id, 'SIGNAL/global');
});

/* ── R-09 混合部署：老账号与集群账号互不串台 ─────────────────────── */
await gate('R-09 老码与集群码各自稳定落在自己的实例', async () => {
  const seen = new Map();
  for (const code of ['588459', '111 111', '000123', CODES[0], CODES[1], CODES[2]]) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const probe = buildEnv();
      await worker.fetch(post('/signal/send', { to: code, from: CODES[0], data: { t: 'x' } }), probe.env);
      const hit = probe.calls.find(call => call.id.startsWith('SIGNAL/'));
      const key = hit ? hit.id : 'NONE';
      if (seen.has(code)) assert.equal(seen.get(code), key, `同一码两次解析出不同实例：${code}`);
      else seen.set(code, key);
    }
  }
  assert.equal(seen.get('588459'), 'SIGNAL/global');
  assert.equal(seen.get('000123'), 'SIGNAL/global');
  assert.equal(new Set([seen.get(CODES[0]), seen.get(CODES[1]), seen.get(CODES[2])]).size, 3,
    '集群码之间没分开');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（${RANKS.join('/')}）+ 300 个 randomCode 真实码`
  + `｜覆盖=夹具自检,按to路由,ws按code分实例,原文body重建,无效码零触达+镜像,notify-add按目标路由,`
  + `不可路由码502,prune/reset扇出含global与汇总,生产二次确认,AdminDO缺席/空表/故障三态均退global且声明来源,`
  + `reset与prune覆盖声明一致,`
  + `注册表仍global,未知路径404,分片间暂存不串台,真实发放码全可路由+镜像,老码notify-add,混合部署不串台`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
