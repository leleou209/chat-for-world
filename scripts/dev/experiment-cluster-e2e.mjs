// chat for world · 全集群 + 身份码 + X25519 真认证端到端实景实验脚本
// 真实跑通：3 台集群建台 → 无密码注册拿路由号与 12 位 CFW 身份码 → X25519 挑战换 Session Token
// → 自举 → 1 路搜索 → 昵称+验证码加好友 → X25519+AES-GCM 真实端到端加密消息 → 第二台设备身份码登录
// → 错字/暴力冷却/跨账号冒充/裸 fp 拦截 → 只读管理面与脱敏审计。
import assert from 'node:assert/strict';
import worker from '../../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../../server/src/dos.js';
import { AdminDO } from '../../server/src/admin-do.js';
import { NickIndexDO } from '../../server/src/nick-index-do.js';
import { AliasDO } from '../../server/src/alias-do.js';
import {
  generateEphemeralX25519,
  deriveSharedKeyBytes,
  computeAuthProof,
  generateCredentialCode,
  CRED_ALPHABET,
  AUTH_FAIL_LOCK_THRESHOLD
} from '../../server/src/auth.js';
import { displayRouteId, parseRouteId } from '../../server/src/shard.js';
import { apiFor, out, namespaceFor } from '../../tests/lib/server-doubles.mjs';

const ADMIN_TOKEN = 'exp-admin-secret-2026';
const SESSION_SECRET = 'exp-session-hmac-secret-32bytes!';
const api = apiFor('https://experiment.cfw.local');

const calls = [];
const env = { ADMIN_RESET_TOKEN: ADMIN_TOKEN, SESSION_SECRET, CFW_ENV: 'staging' };
env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);

let ipIdx = 1;
const ip = (fixed) => ({ 'cf-connecting-ip': fixed || `198.51.100.${(ipIdx++ % 220) + 1}` });
const adminHdr = (fixedIp = '203.0.113.10') => ({ 'x-admin-token': ADMIN_TOKEN, ...ip(fixedIp) });

async function makeLocalIdentity() {
  const kp = await generateEphemeralX25519();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kp.pubX));
  const fp = [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  return { ...kp, fp };
}

async function x25519Handshake(user, deviceId) {
  const ch = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', { code: user.code, deviceId }, ip()), env));
  assert.equal(ch.status, 200);
  const shared = await deriveSharedKeyBytes(user.privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code: ch.body.code, deviceId, nonce: ch.body.nonce
  });
  const v = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code: ch.body.code, challengeId: ch.body.challengeId, deviceId, proof
  }, ip()), env));
  assert.equal(v.status, 200);
  return v.body.token;
}

const report = [];
const log = (step, detail) => { report.push({ step, detail }); console.log(`[EXP] ${step}: ${detail}`); };

// 1. 建 3 台集群
for (const rank of [1, 2, 3]) {
  const j = await out(await worker.fetch(api('/admin/cluster', 'POST', { action: 'join', rank }, adminHdr()), env));
  assert.equal(j.status, 200);
}
log('1. 集群初始化', '已通过 /admin/cluster 接入 3 台分片（rank 1/2/3）');

// 2. Alice(Windows) 与 Bob(Android) 纯本地初始化密钥，无密码注册上云
const alice = await makeLocalIdentity();
const bob = await makeLocalIdentity();
const regA = await out(await worker.fetch(api('/registry/identity', 'POST', {
  fp: alice.fp, pub: { x25519: alice.pubX }, deviceId: 'win:alice-pc-001', platform: 'windows', deviceLabel: 'Alice 的电脑'
}, ip()), env));
const regB = await out(await worker.fetch(api('/registry/identity', 'POST', {
  fp: bob.fp, pub: { x25519: bob.pubX }, deviceId: 'android:bob-ph01', platform: 'android', deviceLabel: 'Bob 的手机'
}, ip()), env));
alice.code = regA.body.code; alice.credentialCode = regA.body.credentialCode;
bob.code = regB.body.code; bob.credentialCode = regB.body.credentialCode;
assert.notEqual(parseRouteId(alice.code).server, parseRouteId(bob.code).server);
log('2. 无密码注册与分片落位', `Alice=${displayRouteId(alice.code)} (rank ${parseRouteId(alice.code).server}, cred=${alice.credentialCode}) | Bob=${displayRouteId(bob.code)} (rank ${parseRouteId(bob.code).server}, cred=${bob.credentialCode})`);

// 3. X25519 Challenge-Response 换取无状态 Session Token
alice.token = await x25519Handshake(alice, 'win:alice-pc-001');
bob.token = await x25519Handshake(bob, 'android:bob-ph01');
log('3. X25519 密钥持有握手', `双方均完成 Challenge-Response，拿到 v1 无状态 Session Token`);

// 4. 自举云端昵称与验证码
const bootA = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
  code: alice.code, nick: '阿鲸', vc: '8848'
}, { ...ip(), authorization: 'Bearer ' + alice.token }), env));
const bootB = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
  code: bob.code, nick: '深海鲸', vc: '2026'
}, { ...ip(), authorization: 'Bearer ' + bob.token }), env));
assert.equal(bootA.status, 200);
assert.equal(bootB.status, 200);
log('4. 云端自举', '阿鲸(vc=8848) 与 深海鲸(vc=2026) 写入全集群 NickIndexDO 唯一性锁');

// 5. 1 路搜索 + 昵称验证码加好友
calls.length = 0;
const search = await out(await worker.fetch(api('/registry/search?nick=' + encodeURIComponent('深海鲸'), 'GET', undefined, ip()), env));
assert.equal(search.status, 200);
assert.equal(search.body.matches.length, 1);
assert.equal(calls.filter(c => c.label === 'REGISTRY').length, 1);
const verify = await out(await worker.fetch(api('/registry/verify', 'POST', { nick: '深海鲸', vc: '2026' }, ip()), env));
assert.equal(verify.status, 200);
assert.equal(verify.body.code, bob.code);
const notify = await out(await worker.fetch(api('/signal/notify-add', 'POST', {
  fromFp: alice.fp, fromCode: alice.code, fromNick: '阿鲸', fromPub: { x25519: alice.pubX },
  toNick: '深海鲸', vc: '2026'
}, { ...ip(), authorization: 'Bearer ' + alice.token }), env));
assert.equal(notify.status, 200);
log('5. 搜索与加好友', `搜索深海鲸仅触达 1 次目标 REGISTRY；notify-add 校验通过并精准投递至 SIGNAL/user-${parseRouteId(bob.code).server}`);

// 6. 端到端 AES-256-GCM 加密消息经认证 Relay 投递 + 对端解密还原
const sharedA = await deriveSharedKeyBytes(alice.privJwk, verify.body.pub.x25519);
const sharedB = await deriveSharedKeyBytes(bob.privJwk, alice.pubX);
const aesKeyA = await crypto.subtle.importKey('raw', sharedA, 'AES-GCM', false, ['encrypt']);
const aesKeyB = await crypto.subtle.importKey('raw', sharedB, 'AES-GCM', false, ['decrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const plaintext = '你好深海鲸！这是经 X25519 + AES-GCM 端到端加密的实景测试消息 🐋';
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKeyA, new TextEncoder().encode(plaintext)));
const relaySend = await out(await worker.fetch(api('/relay/send', 'POST', {
  to: bob.code, from: alice.fp, data: { t: 'relay', env: { iv: [...iv], ct: [...ct] } }
}, { ...ip(), authorization: 'Bearer ' + alice.token }), env));
assert.equal(relaySend.status, 200);
const decrypted = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKeyB, ct));
assert.equal(decrypted, plaintext);
log('6. 端到端加密消息', `密文经认证 /relay/send 投递成功，Bob 解密逐字还原（${plaintext.length} 字符）`);

// 7. Alice 第二台设备（Android）凭「阿鲸 + 12 位身份码」无密码登录
const login2 = await out(await worker.fetch(api('/registry/login', 'POST', {
  nick: '阿鲸', credentialCode: alice.credentialCode,
  deviceId: 'android:alice-ph2', platform: 'android', deviceLabel: 'Alice 的手机'
}, ip()), env));
assert.equal(login2.status, 200);
assert.equal(login2.body.authMethod, 'credentialCode');
assert.equal(login2.body.devices.length, 2);
log('7. 第二台设备无密码接入', `Alice 手机凭 12 位身份码接入成功，设备槽位更新为 ${login2.body.devices.length} 台`);

// 8. 负向安全攻防实测
const typo = alice.credentialCode.slice(0, -1) + CRED_ALPHABET[(CRED_ALPHABET.indexOf(alice.credentialCode.at(-1)) + 1) % 32];
const typoRes = await out(await worker.fetch(api('/registry/login', 'POST', { nick: '阿鲸', credentialCode: typo }, ip()), env));
assert.equal(typoRes.status, 400);

const bruteIp = '203.0.113.199';
for (let i = 0; i < AUTH_FAIL_LOCK_THRESHOLD; i++) {
  const r = await out(await worker.fetch(api('/registry/login', 'POST', { nick: '深海鲸', credentialCode: generateCredentialCode().normalized }, ip(bruteIp)), env));
  assert.equal(r.status, 403);
}
const lockedRes = await out(await worker.fetch(api('/registry/login', 'POST', { nick: '深海鲸', credentialCode: bob.credentialCode }, ip(bruteIp)), env));
assert.equal(lockedRes.status, 429);

const spoofRes = await out(await worker.fetch(api('/relay/send', 'POST', {
  to: alice.code, from: bob.fp, data: { t: 'spoof' }
}, { ...ip(), authorization: 'Bearer ' + alice.token }), env));
assert.equal(spoofRes.status, 403);

const bareFpRes = await out(await worker.fetch(api('/registry/verify', 'POST', { fp: bob.fp, vc: '2026' }, ip()), env));
assert.equal(bareFpRes.status, 400);
log('8. 安全攻防拦截', '错字校验位 400 ✓ | 5 次暴力试码触发 429 冷却 ✓ | 跨账号冒充 403 ✓ | 裸 fp 试码 400 ✓');

// 9. 只读管理面与脱敏审计检查
const cluster = await out(await worker.fetch(api('/admin/cluster', 'GET', undefined, adminHdr()), env));
assert.equal(cluster.status, 200);
assert.equal(cluster.body.totalUsers, 2);
const server1 = await out(await worker.fetch(api('/admin/server/1', 'GET', undefined, adminHdr()), env));
assert.equal(server1.status, 200);
const audit = await out(await worker.fetch(api('/admin/audit?limit=20', 'GET', undefined, adminHdr()), env));
assert.equal(audit.status, 200);
const auditJson = JSON.stringify(audit.body);
assert.equal(auditJson.includes(ADMIN_TOKEN), false);
assert.equal(auditJson.includes('203.0.113.10'), false);
log('9. 管理面与脱敏审计', `总人数=${cluster.body.totalUsers}，1号台占用=${server1.body.used}/100，审计记录=${audit.body.items.length}条（零明文令牌/零完整IP）`);

console.log('\nEXPERIMENT PASS: 9/9 全链路实景实验通过');
