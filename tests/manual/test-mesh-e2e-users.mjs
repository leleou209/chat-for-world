// 真实用户视角 · 跨去中心化服务器集群端到端加密聊天实测
// 覆盖：距离矢量路由表（可达性 + 跳数开销）+ 4 名真实用户分布在 6核 / 3核 / 单核服 + X25519 ECDH + AES-256-GCM 双向互传 + 断链绕路自愈
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { deriveSharedKeyBytes, computeAuthProof } from '../../server/src/auth.js';

const ADMIN_TOKEN = 'mesh-lab-admin-token';
const ADMIN_H = { 'x-admin-token': ADMIN_TOKEN, 'content-type': 'application/json' };

async function req(port, method, path, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

function createUserKeypair() {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const privJwk = kp.privateKey.export({ format: 'jwk' });
  const fp = crypto.createHash('sha256')
    .update(Buffer.from(pubJwk.x, 'base64url'))
    .digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
  return { privateKey: kp.privateKey, publicKey: kp.publicKey, pubX: pubJwk.x, privJwk, fp };
}

function deriveSharedKey(myPriv, peerPub) {
  const shared = crypto.diffieHellman({ privateKey: myPriv, publicKey: peerPub });
  return crypto.createHash('sha256').update(shared).digest(); // 32-byte AES-256 key
}

function encryptE2E(myPriv, peerPub, plaintext) {
  const key = deriveSharedKey(myPriv, peerPub);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    ciphertext: Buffer.concat([enc, tag]).toString('base64')
  };
}

function decryptE2E(myPriv, peerPub, ciphertextB64, ivB64) {
  const key = deriveSharedKey(myPriv, peerPub);
  const raw = Buffer.from(ciphertextB64, 'base64');
  const enc = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

async function registerRealUser({ nick, nodeId, port }) {
  const keys = createUserKeypair();
  const deviceId = 'win:' + crypto.randomBytes(6).toString('hex');
  const idRes = await req(port, 'POST', '/registry/identity', {
    fp: keys.fp,
    pub: { x25519: keys.pubX },
    deviceId,
    platform: 'windows',
    deviceLabel: `${nick}-PC`
  });
  assert.equal(idRes.status, 200, `${nick} 注册失败: ${JSON.stringify(idRes.json)}`);
  const code = idRes.json.code;
  const chRes = await req(port, 'POST', '/registry/auth/challenge', { code, deviceId });
  assert.equal(chRes.status, 200, `${nick} 挑战失败: ${JSON.stringify(chRes.json)}`);
  const shared = await deriveSharedKeyBytes(keys.privJwk, chRes.json.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: chRes.json.challengeId,
    code,
    deviceId,
    nonce: chRes.json.nonce
  });
  const verRes = await req(port, 'POST', '/registry/auth/verify', {
    code,
    challengeId: chRes.json.challengeId,
    deviceId,
    proof
  });
  assert.equal(verRes.status, 200, `${nick} 验签失败: ${JSON.stringify(verRes.json)}`);
  const sessionToken = verRes.json.token;
  const boot = await req(port, 'POST', '/registry/bootstrap', {
    code,
    nick: `${nick}_${crypto.randomBytes(2).toString('hex')}`,
    vc: '2468'
  }, sessionToken ? { authorization: `Bearer ${sessionToken}` } : {});
  assert.equal(boot.status, 200, `${nick} 自举失败: ${JSON.stringify(boot.json)}`);
  return { nick, nodeId, port, code, ...keys };
}

async function sendCrossClusterMessage(sender, recipient, plaintext) {
  const { ciphertext, iv } = encryptE2E(sender.privateKey, recipient.publicKey, plaintext);
  assert.ok(!ciphertext.includes(plaintext), '密文不得包含明文');
  const msgId = `chat-${crypto.randomBytes(4).toString('hex')}`;
  const sendRes = await req(sender.port, 'POST', '/federation/send', {
    msgId,
    fromCode: sender.code,
    fromNick: sender.nick,
    fromFp: sender.fp,
    targetNode: recipient.nodeId,
    targetCode: recipient.code,
    ciphertext,
    iv
  });
  assert.equal(sendRes.status, 200, `发送失败: ${JSON.stringify(sendRes.json)}`);
  assert.equal(sendRes.json.action, 'delivered');

  // 目标用户从自己所在服务器拉取密文并端侧解密
  const inboxRes = await req(recipient.port, 'GET', `/federation/user-inbox?code=${encodeURIComponent(recipient.code)}&drain=1`);
  assert.equal(inboxRes.status, 200);
  const envMsg = inboxRes.json.items.find(it => it.msgId === msgId);
  assert.ok(envMsg, `目标用户 ${recipient.nick} 未收到 ${msgId}`);
  const decrypted = decryptE2E(recipient.privateKey, sender.publicKey, envMsg.ciphertext, envMsg.iv);
  assert.equal(decrypted, plaintext, '端侧解密后的明文必须逐字一致');

  // 负向验证：目标服务器管理面收件箱绝无明文泄露
  const adminInbox = await req(recipient.port, 'GET', '/federation/inbox', null, ADMIN_H);
  assert.ok(!JSON.stringify(adminInbox.json).includes(plaintext), '管理面日志绝不得出现消息明文');

  return {
    msgId,
    hops: sendRes.json.hops,
    plannedNextHop: sendRes.json.plannedNextHop,
    plannedHops: sendRes.json.plannedHops,
    path: sendRes.json.path,
    decrypted
  };
}

// 1. 验证距离矢量路由表（可达性 + 跳数开销）
const solo5Routes = await req(8808, 'GET', '/federation/routes');
assert.equal(solo5Routes.status, 200);
assert.equal(solo5Routes.json.reachableCount, 7, 'solo-5 应通过去中心化路由收敛出其余 7 个平等单元');
const routeToC6 = await req(8808, 'GET', '/federation/routes?target=cluster-6');
assert.equal(routeToC6.json.reachable, true);
assert.equal(routeToC6.json.hops, 3);
console.log(`PASS  [路由表] solo-5 收敛出 ${solo5Routes.json.reachableCount} 个可达单元；到 cluster-6: reachable=${routeToC6.json.reachable}, nextHop=${routeToC6.json.nextHop}, cost=${routeToC6.json.hops} 跳`);

// 2. 在 6核 / 3核 / 单核服上注册 4 名真实用户
const alice = await registerRealUser({ nick: 'Alice', nodeId: 'solo-5',     port: 8808 });
const bob   = await registerRealUser({ nick: 'Bob',   nodeId: 'cluster-6',  port: 8801 });
const carol = await registerRealUser({ nick: 'Carol', nodeId: 'cluster-3a', port: 8802 });
const dave  = await registerRealUser({ nick: 'Dave',  nodeId: 'solo-1',     port: 8804 });
console.log(`PASS  [用户分布] Alice(${alice.code}@solo-5) | Bob(${bob.code}@cluster-6) | Carol(${carol.code}@cluster-3a) | Dave(${dave.code}@solo-1)`);

// 3. 真实 E2E 跨服互传
const m1 = await sendCrossClusterMessage(alice, bob, '你好 Bob！我是 Alice，从单核服 solo-5 跨 3 跳发来的加密消息');
console.log(`PASS  [E2E 互传 1] Alice@solo-5 -> Bob@cluster-6 | 规划=${m1.plannedNextHop}(${m1.plannedHops}跳) | 实走=${m1.path.join(' -> ')} | 解密一致`);

const m2 = await sendCrossClusterMessage(bob, alice, '收到 Alice！我在 6 核集群服 cluster-6，密文完好无损');
console.log(`PASS  [E2E 互传 2] Bob@cluster-6 -> Alice@solo-5 | 规划=${m2.plannedNextHop}(${m2.plannedHops}跳) | 实走=${m2.path.join(' -> ')} | 解密一致`);

const m3 = await sendCrossClusterMessage(carol, dave, 'Hi Dave，我是 3 核服 cluster-3a 的 Carol！');
console.log(`PASS  [E2E 互传 3] Carol@cluster-3a -> Dave@solo-1 | 规划=${m3.plannedNextHop}(${m3.plannedHops}跳) | 实走=${m3.path.join(' -> ')} | 解密一致`);

// 4. 中途砍断 solo-5 <-> solo-2，重新收敛路由表，验证路由切换与用户无感继续聊天
await req(8808, 'POST', '/federation/peers', { action: 'toggle', peerId: 'solo-2', enabled: false }, ADMIN_H);
await req(8805, 'POST', '/federation/peers', { action: 'toggle', peerId: 'solo-5', enabled: false }, ADMIN_H);
await req(8800, 'POST', '/lab/converge');

const rerouted = await req(8808, 'GET', '/federation/routes?target=cluster-6');
assert.equal(rerouted.json.reachable, true);
assert.equal(rerouted.json.nextHop, 'solo-4', '断链后 solo-5 到 cluster-6 的下一跳应切换为 solo-4');

const m4 = await sendCrossClusterMessage(alice, bob, '断链后路由自动切到 solo-4，Bob 你还能无感收到吗？');
assert.ok(m4.path.includes('solo-4') && !m4.path.includes('solo-2'));
console.log(`PASS  [断链自愈] 断开 solo-5<->solo-2 后路由表切至 nextHop=${rerouted.json.nextHop}(cost=${rerouted.json.hops}) | 实走=${m4.path.join(' -> ')} | 解密一致`);

// 恢复链路并重新收敛，保持本地实验网健康
await req(8808, 'POST', '/federation/peers', { action: 'toggle', peerId: 'solo-2', enabled: true }, ADMIN_H);
await req(8805, 'POST', '/federation/peers', { action: 'toggle', peerId: 'solo-5', enabled: true }, ADMIN_H);
await req(8800, 'POST', '/lab/converge');

console.log('ALL_MESH_E2E_USER_TESTS_PASSED');
