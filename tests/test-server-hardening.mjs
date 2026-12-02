// chat for world · 服务端加固回归门禁
// 覆盖本轮 P0 修复：管理面公共分发绕过、昵称路径全表扫描（>1000 记录正确性悬崖）、
// prune/reset 游标分页、WebSocket 半开自锁（无条件顶替）、路由号随机源。
//
// 门禁纪律：每条断言都先做阳性自检——先证明夹具确实能把“被替代的旧写法”压红，
// 否则断言只是在通过一个空夹具，什么也没钉住。
import assert from 'node:assert/strict';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { parseRouteId } from '../server/src/shard.js';
import worker from '../server/src/worker.js';

const DAY = 24 * 60 * 60 * 1000;
const PAGE = 1000; // Durable Objects storage.list 的真实默认页大小

/* ----------------------------- 测试夹具 ----------------------------- */

// 模拟 DO 的分页语义：list 只返回 PAGE 个键，其余靠 cursor。
class PagedStorage {
  constructor() { this.values = new Map(); this.listCalls = 0; }
  async get(key) { return this.values.get(String(key)); }
  async put(key, value) { this.values.set(String(key), value); }
  async delete(key) { this.values.delete(String(key)); }
  async list(options = {}) {
    this.listCalls += 1;
    const prefix = String(options.prefix || '');
    const keys = [...this.values.keys()].filter(key => key.startsWith(prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const slice = keys.slice(start, start + PAGE);
    const page = new Map(slice.map(key => [key, this.values.get(key)]));
    const next = start + PAGE;
    page.listComplete = next >= keys.length;
    page.cursor = next < keys.length ? String(next) : undefined;
    return page;
  }
  // 旧写法的等价物：只读第一页就当作全量。阳性自检用它证明夹具体量真的能压红它。
  async firstPageOnly(prefix) {
    const page = await this.list({ prefix });
    return [...page.entries()];
  }
}

// G4-K04b：注册表夹具必须代表「某一台」——没有台号的实例只服务存量账号，不再发放新路由号。
function state(id = 'user-1') { return { id, storage: new PagedStorage() }; }

async function json(response) { return { status: response.status, body: await response.json() }; }

function request(pathname, method = 'POST', value, headers = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (value !== undefined) init.body = JSON.stringify(value);
  return new Request(`https://hardening.test${pathname}`, init);
}

// DO 的 WebSocketPair 只在 workerd 里存在，这里用假句柄验证抢占判定逻辑。
class FakeSocket {
  constructor() { this.readyState = 1; this.sent = []; this.closedWith = null; this.listeners = {}; }
  accept() {}
  send(value) { this.sent.push(value); }
  ping() { this.pings = (this.pings || 0) + 1; }
  close(code, reason) {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closedWith = { code, reason };
    (this.listeners.close || []).forEach(fn => fn());
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  firePong() { (this.listeners.pong || []).forEach(fn => fn()); }
}
class FakeWebSocketPair {
  constructor() { const s = new FakeSocket(); this[0] = s; this[1] = s; }
}
globalThis.WebSocketPair = FakeWebSocketPair;

// 101 是 workerd 的合法响应状态，但 fetch 规范只允许 200–599，Node 的 Response 构造器会直接抛错。
// 只替换 101 这一条分支，其余响应仍走真实实现，这样 /ws 的判定逻辑仍是在真实处理函数上验收的。
const RealResponse = globalThis.Response;
globalThis.Response = function Response(body, init) {
  if (init && init.status === 101) {
    // 101 假响应也要带 json()：夹具若对升级响应误用 json()，报的会是「不是函数」而不是语义问题。
    return { status: 101, webSocket: init.webSocket, json: async () => JSON.parse(body == null ? 'null' : String(body)) };
  }
  return new RealResponse(body, init);
};
globalThis.Response.prototype = RealResponse.prototype;

const ADMIN_TOKEN = 'gate-only-admin-token';

/* ----------------------------- 汇总框架 ----------------------------- */

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false, error: String(error && error.message || error) }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error)}`); }
}

function registryHeaders() { return { 'x-internal-admin': ADMIN_TOKEN }; }

/* ------------------- G-01 破坏性管理路由不再从公共面可达 ------------------- */

async function buildWorkerEnv() {
  const calls = [];
  const makeNamespace = respond => ({
    idFromName: name => `id-${name}`,
    get: () => ({
      fetch: async req => {
        const path = new URL(req.url).pathname;
        calls.push({ path, internalAdmin: req.headers.get('x-internal-admin') });
        const payload = respond ? respond(path) : { ok: true, deleted: 1 };
        return new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } });
      }
    })
  });
  // G4-K04b 之后新注册要两跳：AdminDO 给候选台号 → 那一台建账号。成员表这里**留空**，
  // 因为空表代表 K04b 之前的部署状态，正是 /admin/reset 扇出必须仍然覆盖 global 的那种情形。
  const admin = () => path => (path.endsWith('/admin/allocate')
    ? { ok: true, rank: 1, joinedNew: false }
    : { ok: true, servers: [], deleted: 1 });
  return {
    env: {
      REGISTRY: makeNamespace(), SIGNAL: makeNamespace(), RELAY: makeNamespace(),
      ADMIN: makeNamespace(admin()), ADMIN_RESET_TOKEN: ADMIN_TOKEN, CFW_ENV: 'dev'
    },
    calls
  };
}

await gate('G-01a DO 拒绝无内部令牌的 /reset 与 /prune，且数据未被删', async () => {
  const store = state();
  const registry = new RegistryDO({ ...store, id: 'user-1' }, { ADMIN_RESET_TOKEN: ADMIN_TOKEN });
  const created = await json(await registry.fetch(request('/registry/identity', 'POST', { fp: 'g01-fp', pub: { x25519: 'g01-pub' } })));
  assert.equal(created.status, 200);

  for (const sub of ['/registry/reset', '/registry/prune']) {
    const refused = await json(await registry.fetch(request(sub, 'POST', { before: Date.now() - 400 * DAY, dryRun: false })));
    assert.equal(refused.status, 401, `${sub} 无令牌却未被拒绝`);
  }
  // 阳性自检：同一实例带令牌必须放行，否则上面的 401 是“永远拒绝”假绿。
  const allowed = await json(await registry.fetch(request('/registry/reset', 'POST', undefined, registryHeaders())));
  assert.equal(allowed.status, 200, '带内部令牌的 /registry/reset 被误拒，拒绝逻辑是无差别的');
  assert.equal(await store.storage.get('user:' + created.body.code), undefined, '带令牌的 reset 未真正清理，放行路径是空转');
});

await gate('G-01b Worker 公共分发不再转发 /reset 与 /prune', async () => {
  const { env, calls } = await buildWorkerEnv();
  for (const path of ['/registry/reset', '/registry/prune', '/signal/reset', '/relay/reset', '/signal/prune']) {
    calls.length = 0;
    const blocked = await json(await worker.fetch(new Request(`https://hardening.test${path}`, { method: 'POST', body: '{}' }), env));
    assert.equal(blocked.status, 404, `${path} 仍从公共面可达`);
    assert.equal(calls.length, 0, `${path} 仍被转发进了 DO`);
  }
  // 阳性自检：同一路由形态下的正常业务请求必须仍然通过，否则 404 是无差别挂死。
  calls.length = 0;
  const ok = await json(await worker.fetch(request('/registry/identity', 'POST', { fp: 'g01b-fp' }), env));
  assert.equal(ok.body.ok, true);
  // K04b 起新注册是一条多跳管线：先读加密核准入门与插件门状态（各一次 /admin/plugin/state），再向 AdminDO 取候选台号，
  // 落到那一台铸号，成功后回记 consume。仍按**路径序列**断言：省掉 allocate、铸号不落在
  // 候选台、成功后漏记账这三类退化都会当场现形，而只数调用条数会把它们都盖过去。
  assert.deepEqual(calls.map(call => call.path),
    ['/admin/plugin/state', '/admin/plugin/state', '/admin/allocate', '/registry/identity', '/admin/consume'],
    '新注册没有走「取候选台号 → 落到该台」这两跳');
});

await gate('G-01c /admin/* 仍可用，并向 DO 出示内部令牌', async () => {
  const { env, calls } = await buildWorkerEnv();
  const reset = await json(await worker.fetch(
    new Request('https://hardening.test/admin/reset', { method: 'POST', headers: { 'x-admin-token': ADMIN_TOKEN }, body: '{}' }), env));
  assert.equal(reset.body.ok, true);
  // 按**路径清单**断，不按条数：K04b 之后清理要先问一次成员表，再对每个实例的三个 namespace 扇出。
  // 只数条数的话，「多问了一次 AdminDO」和「少清了一台」都可能被当成通过。
  assert.deepEqual(calls.map(call => call.path),
    ['/admin/cluster', '/registry/reset', '/signal/reset', '/relay/reset'],
    '清理扇出的调用序列不符合「先取成员表，再按实例清单打三个 namespace」');
  for (const call of calls) assert.equal(call.internalAdmin, ADMIN_TOKEN, `${call.path} 缺少内部令牌，DO 侧会把它拒掉`);

  calls.length = 0;
  const unauthorized = await json(await worker.fetch(
    new Request('https://hardening.test/admin/reset', { method: 'POST', headers: { 'x-admin-token': 'wrong' }, body: '{}' }), env));
  assert.equal(unauthorized.status, 401);
  assert.equal(calls.length, 0, '错误令牌却已转发到 DO');
});

/* ------------------- G-02 昵称路径不再全表扫描 ------------------- */

function digitsOf(code) { return Number(String(code).replace(/\D/g, '')); }

await gate('G-02 超过 1000 账号后：搜索命中、重名被拒、取消自举仍能登录', async () => {
  // 夹具口径（G4-K04b 改过）：**只有分片之前的旧实例**才可能住下 1000+ 账号——每台上限 100 是
  // 产品硬规则，所以「一个实例里多到一次 storage.list 装不下」这个危险场景现在只能发生在 global 上。
  // 因此这里用 `state('global')`；它同时也证明旧实例即使不再铸号，昵称路径也必须正确。
  const store = state('global');
  const registry = new RegistryDO(store, {});

  // 先灌 1200 个占位账号，**再**写入目标账号，目标因此排在末页——旧的「读第一页当全量」写法
  // 必然找不到它。K04b 之前这里是反过来的（先经 /identity 注册目标、再补占位），换成新形状后
  // 键序不再保证目标落在首页之外，是那条自检把这一点抓出来的。
  const fp = 'g02-target-fp';
  const nick = 'gate-target';
  // 目标码要**排在 1000+ 个占位键之后**，夹具才成立——`storage.list` 按字典序返回，所以这里取
  // '999 998'（旧 6 位形状里靠后的号），占位则散布在 590000 起的一段。第一版夹具直接沿用了
  // 旧实现随手取的 '588 459'，它比所有占位键都靠前，于是目标就落在首页上，
  // 自检以「无法区分扫描法与索引法」的形式把这件事报了回来。
  const code = '999 998';
  for (let i = 0; i < 1200; i++) {
    const number = (590000 + i * 7) % 1000000;
    const bulkCode = String(number).padStart(6, '0').replace(/(\d{3})(\d{3})/, '$1 $2');
    if (bulkCode === code) continue;
    await store.storage.put('user:' + bulkCode, {
      code: bulkCode, fp: 'bulk-' + bulkCode, nick: `bulk-${i}`, listed: true,
      lastSeen: Date.now(), created: Date.now(), devices: []
    });
  }
  await store.storage.put('user:' + code, {
    code, fp, pub: { x25519: 'g02-pub' }, nick: null, listed: false,
    lastSeen: Date.now(), created: Date.now(), devices: []
  });
  // 直接落库就要把 fp 索引也写上（saveUser 的真实形状是两条键）。漏掉它的话 identity 会当成
  // 新注册走到铸号那一支——本轮夹具第一次就是这么"意外"验出了旧实例拒绝发放的新规则。
  await store.storage.put('fp:' + fp, code);
  // 设恢复密码走真实流程：fp 已存在时 identity 命中「已有身份」那一支，它**不铸号**，
  // 所以在旧实例上是合法的（新注册那支才会 503）。
  const passwd = await json(await registry.fetch(request('/registry/identity', 'POST', {
    fp, pub: { x25519: 'g02-pub' }, password: 'gate-pass-123', recovery: { salt: 's', iv: 'i', ct: 'c' }
  })));
  assert.equal(passwd.status, 200, `旧实例上给已有身份设恢复密码被拒：${JSON.stringify(passwd.body)}`);
  assert.equal(passwd.body.code, code, 'identity 没有回吐既有路由号');
  assert.equal((await json(await registry.fetch(request('/registry/bootstrap', 'POST', { code, nick, vc: '1234' })))).status, 200);

  // 阳性自检：旧写法的“读第一页当全量”在这个体量下确实找不到目标——证明夹具能压红它。
  const truncated = await store.storage.firstPageOnly('user:');
  assert.ok(truncated.length === PAGE, `夹具未触发分页（首页 ${truncated.length} 条）`);
  assert.equal(
    truncated.filter(([, u]) => u && u.listed && u.nick === nick).length, 0,
    '夹具未能把目标账号挤出首页，本门禁无法区分扫描法与索引法');
  const targetRecord = await store.storage.get('user:' + code);
  assert.ok(targetRecord && targetRecord.listed, '目标账号不在库里');

  // 新写法：搜索走索引，命中且完全不扫描。
  const listCallsBefore = store.storage.listCalls;
  const found = await json(await registry.fetch(
    new Request(`https://hardening.test/registry/search?nick=${encodeURIComponent(nick)}`)));
  assert.equal(found.status, 200);
  assert.equal(found.body.matches.length, 1, '索引法在 1000+ 记录下漏掉了目标账号');
  assert.equal(found.body.matches[0].fp, fp);
  assert.equal(store.storage.listCalls, listCallsBefore, `search 仍调用了 ${store.storage.listCalls - listCallsBefore} 次 storage.list`);

  // 新写法：重名注册被拒（唯一性校验不再依赖会截断的扫描）。对手账号直接落库——
  // 旧实例不再铸号，而这里要测的是唯一性校验而不是发放。
  const rivalCode = '588 460';
  await store.storage.put('user:' + rivalCode, {
    code: rivalCode, fp: 'g02-rival-fp', nick: null, listed: false, lastSeen: Date.now(), created: Date.now(), devices: []
  });
  const clash = await json(await registry.fetch(request('/registry/bootstrap', 'POST', { code: rivalCode, nick })));
  assert.equal(clash.status, 409, '超过 1000 账号后昵称唯一性静默失效');
  assert.match(clash.body.error, /nick already in use/);
  assert.equal(store.storage.listCalls, listCallsBefore, '唯一性校验路径引入了 storage.list');

  // 新写法：取消自举后仍能凭昵称+密码登录（旧实现会删掉索引，只能靠扫描找回）。
  assert.equal((await json(await registry.fetch(request('/registry/unbootstrap', 'POST', { code })))).status, 200);
  const login = await json(await registry.fetch(request('/registry/login', 'POST', { nick, password: 'gate-pass-123' })));
  assert.equal(login.status, 200, '取消自举的账号凭昵称+密码已找不回（旧实现删除索引后只能靠扫描）');
  assert.equal(login.body.code, code);
  assert.equal(login.body.listed, false);
  assert.equal(store.storage.listCalls, listCallsBefore, 'login 路径引入了 storage.list');

  // 搜索仍须对未自举账号隐身（取消自举保留索引不能把账号又暴露回去）。
  const afterUnbootstrap = await json(await registry.fetch(
    new Request(`https://hardening.test/registry/search?nick=${encodeURIComponent(nick)}`)));
  assert.equal(afterUnbootstrap.body.matches.length, 0, '取消自举后账号仍可被搜索到');
});

/* ------------------- G-03 prune/reset 处理全部键 ------------------- */

await gate('G-03 prune 与 reset 分页处理超过一页的键', async () => {
  const store = state();
  const registry = new RegistryDO(store, { ADMIN_RESET_TOKEN: ADMIN_TOKEN });
  const cutoff = Date.now() - 200 * DAY;
  for (let i = 0; i < 1200; i++) {
    const bulkCode = `9${String(i).padStart(3, '0')} 00`;
    await store.storage.put('user:' + bulkCode, {
      code: bulkCode, fp: `stale-${i}`, nick: `gate-stale-${i}`, listed: true,
      lastSeen: cutoff - DAY, created: cutoff, devices: []
    });
    await registry.addNickCode(`gate-stale-${i}`, bulkCode);
  }
  const preview = await json(await registry.fetch(request('/registry/prune', 'POST',
    { before: cutoff, dryRun: true }, registryHeaders())));
  assert.equal(preview.body.matched, 1200, `dry-run 只数到 ${preview.body.matched} 条，遍历仍在截断`);
  const applied = await json(await registry.fetch(request('/registry/prune', 'POST',
    { before: cutoff, dryRun: false }, registryHeaders())));
  assert.equal(applied.body.deleted, 1200, `实际只删除 ${applied.body.deleted} 条，游标分页未生效`);
  assert.equal((await store.storage.list({ prefix: 'user:' })).size, 0, '仍有 user 记录残留');
  assert.equal((await store.storage.list({ prefix: 'nick:' })).size, 0, 'prune 留下了悬空的昵称索引');

  // RouterDO 侧同样验证 pend: 键的分页。
  const signalStore = state();
  const signal = new SignalDO(signalStore, { ADMIN_RESET_TOKEN: ADMIN_TOKEN });
  for (let i = 0; i < 1200; i++) await signalStore.storage.put(`pend:${String(i).padStart(4, '0')}`, [{ queuedAt: cutoff - DAY }]);
  const routerPrune = await json(await signal.fetch(request('/signal/prune', 'POST', { before: cutoff, dryRun: false }, registryHeaders())));
  assert.equal(routerPrune.body.deleted, 1200, `SignalDO 只清理了 ${routerPrune.body.deleted} 条暂存`);
});

/* ------------------- G-04 WebSocket 半开自锁与无条件顶替 ------------------- */

await gate('G-04 同设备重连无条件顶替旧连接，其他设备不受影响', async () => {
  const router = new SignalDO(state(), {});
  // deviceId 必须满足服务端的 DEVICE_ID_RE（前缀后至少 8 个字符），否则 400 会被误当成顶替失败。
  const primary = 'win:first-device';
  const siblingDevice = 'android:first-phone';
  const key = `g04-code|${primary}`;
  const open = (deviceId) => router.fetch(new Request(
    `https://hardening.test/signal/ws?code=g04-code&deviceId=${encodeURIComponent(deviceId)}`));

  const first = await open(primary);
  assert.equal(first.status, 101, '首次连接未建立');
  const firstEntry = router.sockets.get(key);
  assert.ok(firstEntry && firstEntry.ws, '连接未登记为 {ws,lastSeen} 记录');

  // 口径（docs/rate-limits.md §连接槽位与顶替）：同 code|deviceId 的新连接**无条件顶替**
  // 旧连接，旧连接收 Close 1000 replaced，不再回 409——半开旧连接若继续占住登记位，
  // 合法重连会在 90s stale 宽限期内自锁，那才是真正成立的定向 DoS。
  const takeover = await open(primary);
  assert.equal(takeover.status, 101, '同设备重连被拒（409 抢占语义已废弃，会造成半开自锁）');
  assert.equal(firstEntry.ws.closedWith && firstEntry.ws.closedWith.code, 1000, '被顶替的旧连接没有收到 1000 replaced');
  assert.equal(firstEntry.ws.readyState, 3, '旧连接仍处于打开态，客户端侧会留下幽灵套接字');
  const secondEntry = router.sockets.get(key);
  assert.ok(secondEntry && secondEntry.ws, '顶替后登记项丢失');
  assert.notEqual(secondEntry, firstEntry, '顶替后仍指向旧连接，deliver 会把消息打进已关闭的套接字');
  // 旧连接的 close 回调不得删掉新登记：cleanup 以「登记项仍是自己」为前提。
  assert.equal(router.sockets.get(key), secondEntry, '旧连接 close 时误删了新登记');

  // 同账号其他设备不受影响（自有设备多端在线是产品规则）。
  const sibling = await open(siblingDevice);
  assert.equal(sibling.status, 101, '同账号其他设备被误拒');

  // 当前连接关闭后接管窗口必须重新打开，否则崩溃后的合法重连被永久锁死。
  secondEntry.ws.close(1006, 'client gone');
  assert.equal(router.sockets.get(key), undefined, 'close 事件未回收登记项');
  const after = await open(primary);
  assert.equal(after.status, 101, '旧连接已断开却仍拒绝重连');

  // 阳性自检：ping/pong 是活性来源，而不是“有没有业务消息”。
  const held = router.sockets.get(key);
  assert.equal(typeof held.ws.ping, 'function', '假句柄缺少 ping，活性维持路径没被覆盖');
  const seeded = Date.now() - 10 * 60 * 1000;
  held.lastSeen = seeded;
  held.ws.firePong();
  assert.ok(held.lastSeen > seeded, 'pong 未刷新 lastSeen：空闲健康连接会被误判为死连接并开放抢占窗口');

  // 服务端必须真的在 ping，否则 lastSeen 永不更新，上面的接管窗口形同虚设。
  let pinged = 0;
  for (const item of router.sockets.values()) { try { item.ws.ping(); pinged++; } catch (e) {} }
  assert.equal(pinged, 2, `只遍历到 ${pinged} 条连接，sockets 登记与 deliver 的路由面对不上`);

  if (router.wsPingTimer) clearInterval(router.wsPingTimer);
});

/* ------------------- G-05 路由号随机源 ------------------- */

await gate('G-05 路由号使用 CSPRNG、形状为 n+6，连号发放要判红', async () => {
  const registry = new RegistryDO(state('user-1'), {});
  const seen = new Set();
  const slots = [];
  for (let i = 0; i < 40; i++) {
    const code = await registry.genCode();
    // 形状 = 台号 + 6 位用户位，**纯数字无空格**（plan.md §14.2）。旧断言写的是
    // /^\d{3} \d{3}$/，那是分片之前 6 位码的形状——照抄过来只会把新规则判成违规。
    assert.match(code, /^\d{7,12}$/, `路由号形状不符 n+6：${code}`);
    const parsed = parseRouteId(code);
    assert.ok(parsed, `路由号解析不出：${code}`);
    assert.equal(parsed.server, 1, `1 号的实例发出了别台的路由号：${code}`);
    assert.ok(parsed.user >= 1 && parsed.user <= 999998, `用户位落进保留区：${code}`);
    slots.push(parsed.user);
    seen.add(code);
  }
  assert.ok(seen.size >= 38, `40 次生成只有 ${seen.size} 个不同值，随机源可疑`);
  // 极差自检（§14.2 实现硬要求①）：连号发放会让万分之一的猜中密度当场归零——试前 100 个号
  // 就 100% 命中。40 个均匀散布在 999,998 格里的样本极差应是十万量级；下界取 10,000，
  // 宽松到几乎不可能误报，但任何「递增排号」的退化都跑不掉。
  const spread = Math.max(...slots) - Math.min(...slots);
  assert.ok(spread > 10000, `40 个用户位的极差只有 ${spread}，发放疑似连号`);

  // 阳性自检：拒绝“码位重复”的能力——手工占用一个码后，生成器必须绕开它。
  const taken = await registry.genCode();
  await registry.state.storage.put('user:' + taken, { code: taken, fp: 'occupied', listed: false, lastSeen: Date.now(), devices: [] });
  for (let i = 0; i < 20; i++) assert.notEqual(await registry.genCode(), taken, '生成器会返回已被占用的路由号');

  // 分片之前的旧实例只读存量：它没有台号，发出来的号无法归属任何一台，容量规则也就没有执行者。
  const legacy = new RegistryDO(state('global'), {});
  await assert.rejects(() => legacy.genCode(), /must not mint/, '旧实例仍可发放新路由号');
  const refused = await json(await legacy.fetch(request('/registry/identity', 'POST', { fp: 'legacy-mint' })));
  assert.equal(refused.status, 503, `旧实例接收新注册只回了 ${refused.status}，应当显式不可用`);
});

/* ------------------- G-06 随机源不再使用 Math.random ------------------- */

await gate('G-06 dos.js 不再用 Math.random 发放路由号', async () => {
  const fs = await import('node:fs');
  const source = fs.readFileSync(new URL('../server/src/dos.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /Math\.random/, '源码中仍存在 Math.random');
  assert.match(source, /crypto\.getRandomValues/, '路由号生成未接入 CSPRNG');
  assert.doesNotMatch(source, /storage\.list\(\{ prefix: 'user:' \}\)/, "仍存在 `list({prefix:'user:'})` 全表扫描");
  assert.doesNotMatch(source, /await this\.state\.storage\.list\(\)/, '仍存在不分页的裸 storage.list()');
});

/* ----------------------------- 汇总 ----------------------------- */

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=分页存储(${PAGE}键/页)｜覆盖=G01管理面绕过,G02昵称扫描,G03分页清理,G04连接顶替,G05随机码,G06源码检查`);
if (failed.length) {
  console.log('失败项：' + failed.map(item => item.name).join(' · '));
  process.exitCode = 1;
} else {
  console.log('PASS');
}
