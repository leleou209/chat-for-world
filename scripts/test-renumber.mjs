// chat for world · 存量账号被动换号与旧号投递门禁（G4-K04c）
//
// 这块要钉的不是「换号跑通一次」，而是换号之后**旧地址仍然是一个真实可投递的地址**，
// 且任何一步失败都不会让两个陌生人共用一个旧码。旧码是好友手里存着的地址，不是垃圾字符串；
// 180 天后它可以失效，但失效必须点名原因，不能静默丢弃。
import assert from 'node:assert/strict';
import { RegistryDO, SignalDO, RelayDO, nickKey } from '../server/src/dos.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AdminDO } from '../server/src/admin-do.js';
import { AliasDO, ALIAS_TTL_MS } from '../server/src/alias-do.js';
import worker from '../server/src/worker.js';
import { parseRouteId, routingInstanceFor, legacyCodeKey, aliasShardOf, nickShardOf } from '../server/src/shard.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const TOKEN = 'renumber-token';
const OLD = '588 459';
const OLD_KEY = legacyCodeKey(OLD);
const PASSWORD = 'password123';
const api = apiFor('https://renumber.test');
const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

let ipSeed = 0;
const freshIp = () => ({ 'cf-connecting-ip': `10.44.${Math.floor(ipSeed / 9)}.${ipSeed++ % 9}` });
const internalHeaders = () => ({ 'x-internal-admin': TOKEN });

function buildEnv({ alias = true, aliasOverride = null } = {}) {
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
  if (alias) env.ALIAS = aliasOverride || namespaceFor(AliasDO, 'ALIAS', calls, doEnv);
  return { env, calls };
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

async function seedLegacy(env, { code = OLD, fp = 'fp-legacy', nick = '旧号甲', password = PASSWORD, listed = true } = {}) {
  const store = env.REGISTRY.instantiate('global').state.storage;
  const salt = 's';
  await store.put('user:' + code, {
    code, fp, pub: { x25519: fp }, nick, listed,
    passwordSalt: salt, passwordHash: await sha256Hex(salt + ':' + password),
    recovery: { salt, iv: 'i', ct: 'c' },
    lastSeen: Date.now(), created: Date.now(), devices: []
  });
  await store.put('fp:' + fp, code);
  if (nick && listed) await store.put('nick:' + nickKey(nick), { codes: [code] });
  return store;
}

async function joinRanks(env, ranks = [1, 2, 7]) {
  const admin = env.ADMIN.instantiate('global');
  for (const rank of ranks) {
    const joined = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank }, internalHeaders())));
    assert.equal(joined.body.ok, true, `预置台号 ${rank} 失败：${JSON.stringify(joined.body)}`);
  }
}

async function identityOld(env, { code = OLD, fp = 'fp-legacy', device = 'win:renumber-0001' } = {}) {
  return out(await worker.fetch(api('/registry/identity', 'POST', {
    code, fp, pub: { x25519: fp }, deviceId: device, platform: 'windows', deviceLabel: '旧机器'
  }, freshIp()), env));
}

async function aliasEntry(env, code = OLD) {
  const bucket = aliasShardOf(code);
  return env.ALIAS.instantiate('alias-' + bucket).state.storage.get('alias:' + legacyCodeKey(code));
}

async function nickEntry(env, nick) {
  return env.NICKINDEX.instantiate('nick-' + nickShardOf(nickKey(nick))).state.storage.get('nick:' + nickKey(nick));
}

async function userKeys(env, instanceName) {
  return [...(await env.REGISTRY.instantiate(instanceName).state.storage.list({ prefix: 'user:' })).keys()];
}

async function accountOn(env, code) {
  return env.REGISTRY.instantiate(routingInstanceFor(code)).state.storage.get('user:' + code);
}

/* ── A-00 别名状态机 ─────────────────────────────────────────── */
await gate('A-00 别名按旧码规范形分桶：错桶/无令牌拒收，claim→commit→resolve 状态收敛，过期返回 expired', async () => {
  const { env } = buildEnv();
  const bucket = aliasShardOf(OLD);
  const wrong = String((Number(bucket) + 1) % 256);
  const right = env.ALIAS.instantiate('alias-' + bucket);
  const wrongInstance = env.ALIAS.instantiate('alias-' + wrong);
  const claim = async (instance, body, headers = internalHeaders()) => out(await instance.fetch(api('/alias/claim', 'POST', body, headers)));

  assert.equal((await claim(right, { old: OLD_KEY, routeId: '1000001' }, {})).status, 401, '无内部令牌也能改别名');
  assert.equal((await claim(wrongInstance, { old: OLD_KEY, routeId: '1000001' })).status, 409, '错桶没有被拒');
  assert.equal((await claim(right, { old: OLD_KEY, routeId: '588459' })).status, 400, '别名目标接受了旧 6 位码');

  const leased = await claim(right, { old: OLD_KEY, routeId: '1000001' });
  assert.equal(leased.status, 200, JSON.stringify(leased.body));
  assert.equal(leased.body.state, 'leased');
  const held = await claim(right, { old: OLD_KEY, routeId: '1000002' });
  assert.equal(held.status, 409, '另一个新号抢走了未提交的租约');
  const foreign = await out(await right.fetch(api('/alias/commit', 'POST', { old: OLD_KEY, routeId: '1000002' }, internalHeaders())));
  assert.equal(foreign.status, 409, '非租约持有者也能提交别名');
  const committed = await out(await right.fetch(api('/alias/commit', 'POST', { old: OLD_KEY, routeId: '1000001' }, internalHeaders())));
  assert.equal(committed.body.state, 'bound');
  const resolved = await out(await right.fetch(api('/alias/resolve', 'POST', { old: OLD_KEY }, internalHeaders())));
  assert.equal(resolved.body.state, 'bound');
  assert.equal(resolved.body.routeId, '1000001');

  const entry = await right.state.storage.get('alias:' + OLD_KEY);
  await right.state.storage.put('alias:' + OLD_KEY, { ...entry, expiresAt: Date.now() - 1 });
  const expired = await out(await right.fetch(api('/alias/resolve', 'POST', { old: OLD_KEY }, internalHeaders())));
  assert.equal(expired.body.state, 'expired');
  assert.equal(expired.body.routeId, null, '过期后仍返回新号，调用方会继续投递');
  assert.equal(expired.body.expiredAt > 0, true);
  assert.equal((await claim(right, { old: OLD_KEY, routeId: '1000003' })).status, 410, '过期别名被重新占用');
  assert.equal(ALIAS_TTL_MS, 180 * 24 * 60 * 60 * 1000, '别名有效期不是 180 天');
});

/* ── R-01 首登即换号 + 旧号投递 ─────────────────────────────── */
await gate('R-01 旧码首次 identity 被动换号：新号落台、旧记录留墓碑、昵称锁迁移、旧码 send/ws 仍可达新台', async () => {
  const { env, calls } = buildEnv();
  await joinRanks(env);
  await seedLegacy(env);

  const answer = await identityOld(env);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.renumbered, true, '响应没有告诉客户端路由号已变');
  assert.equal(answer.body.previousCode, OLD);
  const newCode = answer.body.code;
  assert.ok(parseRouteId(newCode), `换号返回了非集群码：${newCode}`);
  const rank = parseRouteId(newCode).server;
  assert.equal(routingInstanceFor(newCode), `user-${rank}`);

  const oldRecord = await env.REGISTRY.instantiate('global').state.storage.get('user:' + OLD);
  assert.equal(oldRecord.renumberedTo, newCode, '旧记录没有墓碑，后续登录/搜索仍会把它当活账号');
  const adopted = await accountOn(env, newCode);
  assert.ok(adopted, '新台上没有账号');
  assert.equal(adopted.importedFrom, OLD_KEY);
  assert.equal(adopted.devices.some(device => device.id === 'win:renumber-0001'), true, '设备没有随换号迁走');

  const alias = await aliasEntry(env);
  assert.equal(alias.state, 'bound');
  assert.equal(alias.routeId, newCode);
  const nick = await nickEntry(env, '旧号甲');
  assert.equal(nick.routeId, newCode, '昵称锁还指着旧号，之后自举/搜索会撞墓碑');
  const hijack = await out(await env.NICKINDEX.instantiate('nick-' + nickShardOf(nickKey('旧号甲'))).fetch(api('/nick/rekey', 'POST', {
    nick: '旧号甲', from: '1000002', routeId: '1000003'
  }, internalHeaders())));
  assert.equal(hijack.status, 409, '第三方借 rekey 改走了别人的昵称锁');

  calls.length = 0;
  const sent = await out(await worker.fetch(api('/relay/send', 'POST', {
    to: OLD, fromFp: 'fp-friend', payload: { ciphertext: 'x' }
  }, freshIp()), env));
  assert.notEqual(sent.status, 410, '换号后旧码投递被当成过期');
  const relayCall = calls.filter(call => call.label === 'RELAY').at(-1);
  assert.equal(relayCall.id, `user-${rank}`, `旧码投递落到了 ${relayCall.id}，不是新台`);
  assert.equal(JSON.parse(relayCall.body).to, newCode, '投递信封里的 to 没有改写成新号');

  calls.length = 0;
  await worker.fetch(api('/signal/ws?code=' + encodeURIComponent(OLD), 'GET', undefined, freshIp()), env);
  const wsCall = calls.filter(call => call.label === 'SIGNAL').at(-1);
  assert.equal(wsCall.id, `user-${rank}`, `旧码 WebSocket 连到了 ${wsCall.id}，不是新台`);
});

/* ── R-02 换号后登录与改密 ─────────────────────────────────── */
await gate('R-02 换号后旧昵称登录仍返回新号；在新台改密后，旧号密码失效也能通过昵称锁回落到新台', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  await seedLegacy(env);
  const first = await identityOld(env);
  const newCode = first.body.code;

  const login = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '旧号甲', password: PASSWORD,
    deviceId: 'win:renumber-login-1', platform: 'windows', deviceLabel: '新电脑'
  }, freshIp()), env));
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.code, newCode, '登录没有把客户端带到新号');
  assert.equal(login.body.renumbered, true);
  const adopted = await accountOn(env, newCode);
  assert.equal(adopted.devices.some(device => device.id === 'win:renumber-login-1'), true, '登录设备登记在了旧记录上');

  const changed = await out(await worker.fetch(api('/registry/identity', 'POST', {
    code: newCode, fp: 'fp-legacy', pub: { x25519: 'fp-legacy' },
    password: 'newpassword123', recovery: { salt: 's2', iv: 'i2', ct: 'c2' },
    deviceId: 'win:renumber-0001', platform: 'windows', deviceLabel: '旧机器'
  }, freshIp()), env));
  assert.equal(changed.status, 200, JSON.stringify(changed.body));

  const relogin = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '旧号甲', password: 'newpassword123',
    deviceId: 'android:renumber-login-2', platform: 'android', deviceLabel: '第三台'
  }, freshIp()), env));
  assert.equal(relogin.status, 200, `旧台密码过期后没有回落到新台：${JSON.stringify(relogin.body)}`);
  assert.equal(relogin.body.code, newCode);
});

/* ── R-03 180 天后的明确失败 ───────────────────────────────── */
await gate('R-03 别名过期：投递与心跳明确 410 recipient-renumbered；本人拿旧码仍可被引导到新台', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  await seedLegacy(env);
  const first = await identityOld(env);
  const newCode = first.body.code;
  const bucket = aliasShardOf(OLD);
  const instance = env.ALIAS.instantiate('alias-' + bucket);
  const entry = await instance.state.storage.get('alias:' + OLD_KEY);
  await instance.state.storage.put('alias:' + OLD_KEY, { ...entry, expiresAt: Date.now() - 1 });

  const sent = await out(await worker.fetch(api('/relay/send', 'POST', {
    to: OLD, fromFp: 'fp-friend', payload: { ciphertext: 'x' }
  }, freshIp()), env));
  assert.equal(sent.status, 410, `过期旧码投递没有被点名拒绝（${sent.status}）`);
  assert.equal(sent.body.reason, 'recipient-renumbered');
  assert.equal(sent.body.state, 'expired');

  const beat = await out(await worker.fetch(api('/registry/heartbeat', 'POST', {
    code: OLD, deviceId: 'win:renumber-0001', platform: 'windows', deviceLabel: '旧机器'
  }, freshIp()), env));
  assert.equal(beat.status, 410);
  assert.equal(beat.body.reason, 'recipient-renumbered');

  const recovered = await identityOld(env);
  assert.equal(recovered.status, 200, `本人拿旧码也被永久挡住：${JSON.stringify(recovered.body)}`);
  assert.equal(recovered.body.code, newCode, '本人没有被引导到新号');
});

/* ── R-04 换号中途失败必须补偿 ─────────────────────────────── */
await gate('R-04 别名 claim 失败：回滚删掉刚铸的新账号、旧记录不退役、不留下共用旧码', async () => {
  const { env, calls } = buildEnv();
  await joinRanks(env, [1, 2]);
  await seedLegacy(env);
  const base = env.ALIAS;
  env.ALIAS = {
    idFromName: base.idFromName,
    instantiate: base.instantiate,
    instances: base.instances,
    get(id) {
      const instance = base.get(id);
      return {
        fetch: async request => {
          if (new URL(request.url).pathname.endsWith('/claim')) {
            return new Response(JSON.stringify({ ok: false, error: 'injected claim failure' }), {
              status: 503, headers: { 'content-type': 'application/json' }
            });
          }
          return instance.fetch(request);
        }
      };
    }
  };

  const answer = await identityOld(env);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.code, OLD, '换号失败却把客户端带到了一个没有别名的新号');
  assert.equal(answer.body.renumberPending, true, '失败没有如实标记');
  const oldRecord = await env.REGISTRY.instantiate('global').state.storage.get('user:' + OLD);
  assert.equal(oldRecord.renumberedTo, undefined, '失败后旧记录仍被退役');
  assert.equal(await aliasEntry(env, OLD), undefined, '失败后仍留下了别名');
  const newAccounts = (await userKeys(env, 'user-1')).length + (await userKeys(env, 'user-2')).length;
  assert.equal(newAccounts, 0, `补偿没删掉刚铸的新账号（还剩 ${newAccounts} 个）`);
  assert.ok(calls.some(call => call.path === '/registry/discard'), '没有调用补偿删号');
});

/* ── R-05 未绑别名目录时 fail-open ─────────────────────────── */
await gate('R-05 ALIAS 未绑定：旧码照旧登录、不触发换号、不产生墓碑（存量账号不能被新功能锁死）', async () => {
  const { env } = buildEnv({ alias: false });
  await joinRanks(env, [1]);
  await seedLegacy(env);
  const answer = await identityOld(env);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.code, OLD, '没有别名目录时仍改写了旧码');
  const oldRecord = await env.REGISTRY.instantiate('global').state.storage.get('user:' + OLD);
  assert.equal(oldRecord.renumberedTo, undefined);
  assert.equal((await userKeys(env, 'user-1')).length, 0);
});

/* ── R-06 并发登录不能铸出两个新号 ─────────────────────────── */
await gate('R-06 同一旧账号两路并发 identity：最终只有一个新账号、一个别名，两个响应拿到同一个新号', async () => {
  const { env } = buildEnv();
  await joinRanks(env, [1, 2]);
  await seedLegacy(env);
  const [a, b] = await Promise.all([
    identityOld(env, { device: 'win:renumber-race-a1' }),
    identityOld(env, { device: 'win:renumber-race-b1' })
  ]);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(b.status, 200, JSON.stringify(b.body));
  assert.equal(a.body.code, b.body.code, `并发换号铸出了两个新号：${a.body.code} / ${b.body.code}`);
  const newAccounts = (await userKeys(env, 'user-1')).length + (await userKeys(env, 'user-2')).length;
  assert.equal(newAccounts, 1, `并发后留下了 ${newAccounts} 个新账号`);
  const alias = await aliasEntry(env);
  assert.equal(alias.state, 'bound');
  assert.equal(alias.routeId, a.body.code);
});

/* ── R-07 换号后旧码的管理路径也改写 ───────────────────────── */
await gate('R-07 换号后旧码 heartbeat/devices/bootstrap 均返回新号并落到新台', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  await seedLegacy(env);
  const first = await identityOld(env);
  const newCode = first.body.code;

  const beat = await out(await worker.fetch(api('/registry/heartbeat', 'POST', {
    code: OLD, deviceId: 'win:renumber-0001', platform: 'windows', deviceLabel: '旧机器'
  }, freshIp()), env));
  assert.equal(beat.status, 200, JSON.stringify(beat.body));
  assert.equal(beat.body.code, newCode);
  assert.equal(beat.body.previousCode, OLD);
  assert.equal(beat.body.renumbered, true);

  const devices = await out(await worker.fetch(api('/registry/devices?code=' + encodeURIComponent(OLD), 'GET', undefined, freshIp()), env));
  assert.equal(devices.status, 200, JSON.stringify(devices.body));
  assert.equal(devices.body.code, newCode);
  assert.equal(devices.body.devices.some(device => device.id === 'win:renumber-0001'), true);

  const boot = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
    code: OLD, nick: '旧号甲', vc: ''
  }, freshIp()), env));
  assert.equal(boot.status, 200, JSON.stringify(boot.body));
  assert.equal(boot.body.code, newCode);

  const oldRecord = await env.REGISTRY.instantiate('global').state.storage.get('user:' + OLD);
  assert.equal(oldRecord.nick, '旧号甲', '旧记录被误改');
  assert.equal((await accountOn(env, newCode)).nick, '旧号甲', '新记录没有保留昵称');
});

/* ── R-08 claim 后崩溃：恢复必须先退役旧记录 ─────────────────── */
await gate('R-08 别名停在 leased 且旧记录仍活着：投递不得抢先 commit，旧码 identity 必须先补 retire/rekey 再放行', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  await seedLegacy(env);
  const first = await identityOld(env);
  const newCode = first.body.code;

  const oldStore = env.REGISTRY.instantiate('global').state.storage;
  const oldRecord = await oldStore.get('user:' + OLD);
  delete oldRecord.renumberedTo;
  delete oldRecord.renumberedAt;
  await oldStore.put('user:' + OLD, oldRecord);

  const bucket = aliasShardOf(OLD);
  const aliasStore = env.ALIAS.instantiate('alias-' + bucket).state.storage;
  const entry = await aliasStore.get('alias:' + OLD_KEY);
  await aliasStore.put('alias:' + OLD_KEY, { ...entry, state: 'leased', leaseExpiresAt: Date.now() + 60_000 });

  const sent = await out(await worker.fetch(api('/relay/send', 'POST', {
    to: OLD, fromFp: 'fp-friend', payload: { ciphertext: 'x' }
  }, freshIp()), env));
  assert.notEqual(sent.status, 410, JSON.stringify(sent.body));
  assert.equal((await aliasEntry(env)).state, 'leased', '旧记录未退役时，旧码 send 抢先提交了别名');

  const resumed = await identityOld(env, { device: 'win:renumber-resume-1' });
  assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
  assert.equal(resumed.body.code, newCode, '恢复后没有回到原新号');
  assert.equal((await oldStore.get('user:' + OLD)).renumberedTo, newCode, '旧记录仍未退役');
  const recovered = await aliasEntry(env);
  assert.equal(recovered.state, 'bound');
  assert.equal(recovered.routeId, newCode);
  assert.equal((await accountOn(env, newCode)).devices.some(device => device.id === 'win:renumber-resume-1'), true);
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过｜夹具=旧 6 位码 ${OLD} + rank 1/2/7`
  + `｜覆盖=别名状态机与错桶/令牌,首登换号与旧码 send/ws,换号后登录与改密回落,180 天过期点名 410,`
  + `claim 失败补偿,未绑目录 fail-open,并发换号不重复,旧码管理路径改写,claim 后崩溃的 retire/rekey 恢复`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
