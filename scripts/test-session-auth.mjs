// chat for world · X25519 密钥持有证明与无状态 Session Token 门禁（G4-K09，封堵 A-009 P0）
//
// 钉住五条安全底线：
// 1. 真实 X25519 密钥对 Challenge-Response 握手可换取短效 Session Token，放行全部受保护端点；
// 2. 挑战严格单次消费（重放 401），他人私钥算出的证明一律 403；
// 3. 无 Token / 篡改 Token / 过期 Token 在 Worker 入口直接 401 且零 DO 调用；
// 4. 跨账号冒充（拿甲的合法 Token 操纵乙的 /ws、/send、/notify-add、/bootstrap、/heartbeat）一律 403 且零 DO 调用；
// 5. 生产环境未配 SESSION_SECRET 时 fail-closed 返回 503，绝不静默降级为免认证。
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import {
  generateEphemeralX25519,
  deriveSharedKeyBytes,
  computeAuthProof,
  signSessionToken
} from '../server/src/auth.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const ADMIN_TOKEN = 'k09-admin-token';
const SESSION_SECRET = 'k09-session-hmac-secret-32bytes-ok';
const api = apiFor('https://k09.test');

const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

let ipSeq = 1;
function freshIp() { return { 'cf-connecting-ip': `198.51.100.${(ipSeq++ % 240) + 1}` }; }
function internalHeaders() { return { 'x-internal-admin': ADMIN_TOKEN }; }

function buildEnv({ sessionSecret = SESSION_SECRET, cfwEnv = 'dev' } = {}) {
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: ADMIN_TOKEN, CFW_ENV: cfwEnv };
  if (sessionSecret) env.SESSION_SECRET = sessionSecret;
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  return { env, calls };
}

async function joinRanks(env) {
  const admin = env.ADMIN.instantiate('global');
  for (const rank of [1, 2, 7]) {
    const r = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank }, internalHeaders())));
    assert.equal(r.status, 200);
  }
}

async function makeUser(env, label, deviceId) {
  const kp = await generateEphemeralX25519();
  const fpDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kp.pubX));
  const fp = [...new Uint8Array(fpDigest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const reg = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp, pub: { x25519: kp.pubX }, deviceId, platform: 'windows', deviceLabel: label
  }, freshIp()), env));
  assert.equal(reg.status, 200, `注册失败：${JSON.stringify(reg.body)}`);
  return { ...kp, fp, code: reg.body.code, credentialCode: reg.body.credentialCode, deviceId };
}

async function handshake(env, user, privJwkOverride = null) {
  const ch = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', {
    code: user.code, deviceId: user.deviceId
  }, freshIp()), env));
  assert.equal(ch.status, 200, `challenge 失败：${JSON.stringify(ch.body)}`);
  const shared = await deriveSharedKeyBytes(privJwkOverride || user.privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code: ch.body.code, deviceId: user.deviceId, nonce: ch.body.nonce
  });
  const verify = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code: ch.body.code, challengeId: ch.body.challengeId, deviceId: user.deviceId, proof
  }, freshIp()), env));
  return { ch, verify, proof };
}

/* ── X-01 完整 X25519 握手与全链路放行 ──────────────────────────── */
await gate('X-01 真实 X25519 Challenge-Response 换取 Session Token 并放行全部受保护端点', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  const alice = await makeUser(env, '甲机', 'win:alice-dev-01');
  const bob = await makeUser(env, '乙机', 'win:bob-dev-0001');

  const hsA = await handshake(env, alice);
  assert.equal(hsA.verify.status, 200, JSON.stringify(hsA.verify.body));
  assert.ok(hsA.verify.body.token && hsA.verify.body.token.startsWith('v1.'));
  const authA = { authorization: 'Bearer ' + hsA.verify.body.token };

  const hsB = await handshake(env, bob);
  assert.equal(hsB.verify.status, 200);
  const authB = { authorization: 'Bearer ' + hsB.verify.body.token };

  const bootA = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: alice.code, nick: '握手鲸甲', vc: '1111' }, { ...freshIp(), ...authA }), env));
  assert.equal(bootA.status, 200, JSON.stringify(bootA.body));
  const bootB = await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: bob.code, nick: '握手鲸乙', vc: '2222' }, { ...freshIp(), ...authB }), env));
  assert.equal(bootB.status, 200);

  const hbA = await out(await worker.fetch(api('/registry/heartbeat', 'POST', { code: alice.code, deviceId: alice.deviceId, platform: 'windows' }, { ...freshIp(), ...authA }), env));
  assert.equal(hbA.status, 200);

  const devA = await out(await worker.fetch(api('/registry/devices?code=' + encodeURIComponent(alice.code), 'GET', undefined, { ...freshIp(), ...authA }), env));
  assert.equal(devA.status, 200);

  const send = await out(await worker.fetch(api('/relay/send', 'POST', {
    to: bob.code, from: alice.fp, data: { t: 'relay', env: { ct: 'ok' } }
  }, { ...freshIp(), ...authA }), env));
  assert.equal(send.status, 200, JSON.stringify(send.body));

  const notify = await out(await worker.fetch(api('/signal/notify-add', 'POST', {
    fromFp: alice.fp, fromCode: alice.code, fromNick: '握手鲸甲', fromPub: { x25519: alice.pubX },
    toNick: '握手鲸乙', vc: '2222'
  }, { ...freshIp(), ...authA }), env));
  assert.equal(notify.status, 200, JSON.stringify(notify.body));
});

/* ── X-02 重放攻击与错私钥拒收 ──────────────────────────────────── */
await gate('X-02 挑战严格单次消费（重放 401）；陌生私钥证明一律 403', async () => {
  const { env } = buildEnv();
  await joinRanks(env);
  const alice = await makeUser(env, '甲机', 'win:replay-dev-1');
  const stranger = await generateEphemeralX25519();

  // 陌生私钥 → 403
  const forged = await handshake(env, alice, stranger.privJwk);
  assert.equal(forged.verify.status, 403, `陌生私钥未被 403 拒绝：${forged.verify.status}`);

  // 正常握手后重放同一 challengeId + proof → 401
  const ok = await handshake(env, alice);
  assert.equal(ok.verify.status, 200);
  const replay = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code: ok.ch.body.code, challengeId: ok.ch.body.challengeId, deviceId: alice.deviceId, proof: ok.proof
  }, freshIp()), env));
  assert.equal(replay.status, 401, '同一挑战允许二次重放');
});

/* ── X-03 无 Token / 篡改 Token / 过期 Token 一律 401 且零 DO 调用 ─ */
await gate('X-03 无/篡改/过期 Token 在入口 401 且零 DO 调用', async () => {
  const { env, calls } = buildEnv();
  await joinRanks(env);
  const alice = await makeUser(env, '甲机', 'win:token-dev-01');
  const expired = await signSessionToken({ code: alice.code, fp: alice.fp, deviceId: alice.deviceId }, SESSION_SECRET, Date.now() - 10000, 1000);
  const fresh = await signSessionToken({ code: alice.code, fp: alice.fp, deviceId: alice.deviceId }, SESSION_SECRET);
  const tampered = fresh.token.slice(0, -4) + (fresh.token.endsWith('AAAA') ? 'BBBB' : 'AAAA');

  const protectedCalls = [
    ['GET', `/signal/ws?code=${encodeURIComponent(alice.code)}`],
    ['POST', '/signal/send', { to: alice.code, from: alice.fp, data: { t: 'x' } }],
    ['POST', '/relay/send', { to: alice.code, from: alice.fp, data: { t: 'x' } }],
    ['POST', '/signal/notify-add', { fromFp: alice.fp, toNick: '谁都行', vc: '1' }],
    ['POST', '/registry/heartbeat', { code: alice.code }],
    ['POST', '/registry/bootstrap', { code: alice.code, nick: '无证鲸' }],
    ['POST', '/registry/unbootstrap', { code: alice.code }],
    ['GET', `/registry/devices?code=${encodeURIComponent(alice.code)}`],
    ['POST', '/registry/identity', { code: alice.code, fp: alice.fp, pub: { x25519: alice.pubX } }]
  ];

  for (const [label, extraHeaders] of [
    ['missing', {}],
    ['expired', { authorization: 'Bearer ' + expired.token }],
    ['tampered', { authorization: 'Bearer ' + tampered }]
  ]) {
    for (const [method, path, body] of protectedCalls) {
      calls.length = 0;
      const res = await out(await worker.fetch(api(path, method, body, { ...freshIp(), ...extraHeaders }), env));
      assert.equal(res.status, 401, `${label} ${method} ${path} 未返回 401（实际 ${res.status}）`);
      assert.equal(calls.length, 0, `${label} ${method} ${path} 在 401 前触达了 DO`);
    }
  }
});

/* ── X-04 跨账号冒充全部 403 且零 DO 调用（封死 A-009 P0） ──────── */
await gate('X-04 拿甲的合法 Token 冒充乙连接/发消息/改资料 → 全部 403 且零 DO 调用', async () => {
  const { env, calls } = buildEnv();
  await joinRanks(env);
  const alice = await makeUser(env, '甲机', 'win:imp-alice-01');
  const bob = await makeUser(env, '乙机', 'win:imp-bob-0001');
  const hsA = await handshake(env, alice);
  assert.equal(hsA.verify.status, 200);
  const authA = { authorization: 'Bearer ' + hsA.verify.body.token };

  const spoofCalls = [
    ['GET', `/signal/ws?code=${encodeURIComponent(bob.code)}&token=${encodeURIComponent(hsA.verify.body.token)}`],
    ['POST', '/signal/send', { to: alice.code, from: bob.fp, data: { t: 'spoof' } }],
    ['POST', '/relay/send', { to: alice.code, from: bob.fp, data: { t: 'spoof' } }],
    ['POST', '/signal/notify-add', { fromFp: bob.fp, toNick: '任意鲸', vc: '1' }],
    ['POST', '/registry/heartbeat', { code: bob.code }],
    ['POST', '/registry/bootstrap', { code: bob.code, nick: '冒名鲸' }],
    ['GET', `/registry/devices?code=${encodeURIComponent(bob.code)}`]
  ];

  for (const [method, path, body] of spoofCalls) {
    calls.length = 0;
    const res = await out(await worker.fetch(api(path, method, body, { ...freshIp(), ...authA }), env));
    assert.equal(res.status, 403, `跨账号冒充 ${method} ${path} 未返回 403（实际 ${res.status}）`);
    assert.equal(calls.length, 0, `跨账号冒充 ${method} ${path} 触达了 DO`);
  }
});

/* ── X-05 生产环境缺 SESSION_SECRET 必须 fail-closed 503 ────────── */
await gate('X-05 生产环境未配 SESSION_SECRET 时 fail-closed 返回 503 且零 DO 调用', async () => {
  const { env, calls } = buildEnv({ sessionSecret: '', cfwEnv: 'production' });
  await joinRanks(env);
  const alice = await makeUser(env, '生产机', 'win:prod-dev-001');

  calls.length = 0;
  const res = await out(await worker.fetch(api('/registry/heartbeat', 'POST', { code: alice.code }, freshIp()), env));
  assert.equal(res.status, 503, `生产缺 SESSION_SECRET 未 fail-closed 503（实际 ${res.status}）`);
  assert.equal(calls.length, 0, '生产缺密钥仍触达了 DO');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（1/2/7）+ 真实 X25519 密钥对`
  + `｜覆盖=X25519挑战握手与Token放行,单次消费防重放与错私钥403,无/篡改/过期Token401零DO,`
  + `跨账号冒充403零DO(封死A-009),生产缺密钥fail-closed 503`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
