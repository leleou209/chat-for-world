// chat for world · 真实 Cloudflare Staging 实网全链路验收脚本
// 仅从环境变量读取地址与管理令牌（CFW_LIVE_API / CFW_LIVE_ADMIN_TOKEN），绝不把任何令牌写入仓库。
import assert from 'node:assert/strict';
import {
  generateEphemeralX25519,
  deriveSharedKeyBytes,
  computeAuthProof,
  CRED_ALPHABET
} from '../server/src/auth.js';
import { displayRouteId, parseRouteId } from '../server/src/shard.js';

const API = String(process.env.CFW_LIVE_API || '').trim().replace(/\/+$/, '');
const ADMIN_TOKEN = String(process.env.CFW_LIVE_ADMIN_TOKEN || '').trim();
if (!API || !ADMIN_TOKEN) {
  console.error('需要设置环境变量 CFW_LIVE_API 与 CFW_LIVE_ADMIN_TOKEN');
  process.exit(1);
}

const FORBIDDEN_KEYS = [
  'credentialCode', 'credHash', 'credSalt', 'recovery', 'vcHash', 'vcSalt',
  'passwordHash', 'passwordSalt', 'x25519', 'ed25519', 'priv', 'token', 'adminToken'
];
function keysOf(value, sink = new Set()) {
  if (Array.isArray(value)) { for (const item of value) keysOf(item, sink); return sink; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { sink.add(k); keysOf(v, sink); }
  }
  return sink;
}

async function req(path, method = 'GET', body = undefined, headers = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(API + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

async function makeId() {
  const kp = await generateEphemeralX25519();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kp.pubX));
  const fp = [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  return { ...kp, fp };
}

async function handshake(user, deviceId) {
  const ch = await req('/registry/auth/challenge', 'POST', { code: user.code, deviceId });
  assert.equal(ch.status, 200, `challenge 失败：${JSON.stringify(ch)}`);
  const shared = await deriveSharedKeyBytes(user.privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code: ch.body.code, deviceId, nonce: ch.body.nonce
  });
  const v = await req('/registry/auth/verify', 'POST', {
    code: ch.body.code, challengeId: ch.body.challengeId, deviceId, proof
  });
  assert.equal(v.status, 200, `auth/verify 失败：${JSON.stringify(v)}`);
  return v.body.token;
}

const tag = String(Date.now()).slice(-6);
const adminHdr = { 'x-admin-token': ADMIN_TOKEN };
const steps = [];
const ok = (name, detail) => { steps.push({ name, detail }); console.log(`PASS  ${name} — ${detail}`); };

// 1. 认证拦截：无令牌访问管理面 401
const noAdmin = await req('/admin/cluster', 'GET');
assert.equal(noAdmin.status, 401, `无令牌 /admin/cluster 应 401，实际 ${noAdmin.status}`);
ok('LIVE-01 管理面无令牌 401', '已拦截');

// 2. 初始化 3 台集群（rank 1/2/3）
for (const rank of [1, 2, 3]) {
  const j = await req('/admin/cluster', 'POST', { action: 'join', rank }, adminHdr);
  assert.equal(j.status, 200, `join rank ${rank} 失败：${JSON.stringify(j)}`);
}
ok('LIVE-02 3 台分片建台', 'rank 1/2/3 就绪');

// 3. 无密码注册两账号
const alice = await makeId();
const bob = await makeId();
const regA = await req('/registry/identity', 'POST', {
  fp: alice.fp, pub: { x25519: alice.pubX }, deviceId: `win:live-a-${tag}`, platform: 'windows', deviceLabel: '实网甲机'
});
const regB = await req('/registry/identity', 'POST', {
  fp: bob.fp, pub: { x25519: bob.pubX }, deviceId: `android:live-b-${tag}`, platform: 'android', deviceLabel: '实网乙机'
});
assert.equal(regA.status, 200, `Alice 注册失败：${JSON.stringify(regA)}`);
assert.equal(regB.status, 200, `Bob 注册失败：${JSON.stringify(regB)}`);
alice.code = regA.body.code; alice.cred = regA.body.credentialCode;
bob.code = regB.body.code; bob.cred = regB.body.credentialCode;
assert.ok(parseRouteId(alice.code) && parseRouteId(bob.code));
ok('LIVE-03 无密码注册与分片分配', `Alice=${displayRouteId(alice.code)} / Bob=${displayRouteId(bob.code)}`);

// 4. 未携带 Session Token 调受保护接口必须 401
const noTok = await req('/registry/bootstrap', 'POST', { code: alice.code, nick: `e2e-a-${tag}` });
assert.equal(noTok.status, 401, `无 Token bootstrap 应 401，实际 ${noTok.status}`);
ok('LIVE-04 无 Session Token 拦截', '返回 401（SESSION_SECRET 实网生效）');

// 5. 真实 X25519 Challenge-Response 握手换 Token
alice.token = await handshake(alice, `win:live-a-${tag}`);
bob.token = await handshake(bob, `android:live-b-${tag}`);
const authA = { authorization: 'Bearer ' + alice.token };
const authB = { authorization: 'Bearer ' + bob.token };
ok('LIVE-05 X25519 密钥持有握手', '双方拿到 v1 无状态 Session Token');

// 6. 自举、搜索、昵称+验证码加好友
const nickA = `e2e-a-${tag}`;
const nickB = `e2e-b-${tag}`;
assert.equal((await req('/registry/bootstrap', 'POST', { code: alice.code, nick: nickA, vc: '8848' }, authA)).status, 200);
assert.equal((await req('/registry/bootstrap', 'POST', { code: bob.code, nick: nickB, vc: '2026' }, authB)).status, 200);

const search = await req('/registry/search?nick=' + encodeURIComponent(nickB), 'GET');
assert.equal(search.status, 200);
assert.equal(search.body.matches.length, 1);
assert.equal(search.body.matches[0].fp, bob.fp);

const bareFp = await req('/registry/verify', 'POST', { fp: bob.fp, vc: '2026' });
assert.equal(bareFp.status, 400, '实网裸 fp 试码未被 400 拒绝');
const verify = await req('/registry/verify', 'POST', { nick: nickB, vc: '2026' });
assert.equal(verify.status, 200);
assert.equal(verify.body.code, bob.code);

const notify = await req('/signal/notify-add', 'POST', {
  fromFp: alice.fp, fromCode: alice.code, fromNick: nickA, fromPub: { x25519: alice.pubX },
  toNick: nickB, vc: '2026'
}, authA);
assert.equal(notify.status, 200, `notify-add 失败：${JSON.stringify(notify)}`);
ok('LIVE-06 自举/搜索/加好友全链路', '1 路搜索命中 + 裸 fp 400 + notify-add 200');

// 7. 跨账号冒充拦截 + 认证 Relay 投递
const spoof = await req('/relay/send', 'POST', {
  to: alice.code, from: bob.fp, data: { t: 'spoof' }
}, authA);
assert.equal(spoof.status, 403, `跨账号冒充应 403，实际 ${spoof.status}`);
const send = await req('/relay/send', 'POST', {
  to: bob.code, from: alice.fp, data: { t: 'relay', env: { ct: 'live-e2e-ciphertext' } }
}, authA);
assert.equal(send.status, 200, `relay/send 失败：${JSON.stringify(send)}`);
ok('LIVE-07 跨账号冒充拦截与认证投递', '冒充 403 + 合法投递 200');

// 8. 12 位 CFW 身份码登录（含错字拦截与第二台设备登记）
const badChar = CRED_ALPHABET[(CRED_ALPHABET.indexOf(alice.cred.at(-1)) + 1) % 32];
const typo = await req('/registry/login', 'POST', { nick: nickA, credentialCode: alice.cred.slice(0, -1) + badChar });
assert.equal(typo.status, 400, `错字身份码应 400，实际 ${typo.status}`);
const login2 = await req('/registry/login', 'POST', {
  nick: nickA, credentialCode: alice.cred,
  deviceId: `android:live-a2-${tag}`, platform: 'android', deviceLabel: '实网甲二机'
});
assert.equal(login2.status, 200, `身份码登录失败：${JSON.stringify(login2)}`);
assert.equal(login2.body.authMethod, 'credentialCode');
assert.equal(login2.body.devices.length, 2);
ok('LIVE-08 12 位身份码第二台设备登录', 'GF(32) 错字 400 + 正确登录 200（2 设备槽位）');

// 9. 管理面只读与脱敏审计检查
const cluster = await req('/admin/cluster', 'GET', undefined, adminHdr);
assert.equal(cluster.status, 200);
assert.ok(cluster.body.totalUsers >= 2);
const rankA = parseRouteId(alice.code).server;
const serverA = await req(`/admin/server/${rankA}`, 'GET', undefined, adminHdr);
assert.equal(serverA.status, 200);
const audit = await req('/admin/audit?limit=20', 'GET', undefined, adminHdr);
assert.equal(audit.status, 200);
for (const [label, payload] of [['cluster', cluster.body], ['server', serverA.body], ['audit', audit.body]]) {
  const leaked = FORBIDDEN_KEYS.filter(k => keysOf(payload).has(k));
  assert.deepEqual(leaked, [], `${label} 泄露凭证字段：${leaked}`);
}
assert.equal(JSON.stringify(audit.body).includes(ADMIN_TOKEN), false, '审计泄露管理令牌');
ok('LIVE-09 管理面与脱敏审计', `totalUsers=${cluster.body.totalUsers}, auditItems=${audit.body.items.length}, 零凭证泄露`);

// 10. 清理 staging 演示数据
const reset = await req('/admin/reset', 'POST', {}, adminHdr);
assert.equal(reset.status, 200, `staging reset 失败：${JSON.stringify(reset)}`);
ok('LIVE-10 Staging 测试数据清理', `已重置 ${reset.body.instances.length} 个实例`);

console.log(`\nLIVE STAGING PASS: ${steps.length}/${steps.length} 全链路实网验收通过 (${API})`);
