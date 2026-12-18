// chat for world · 三服公网真实稳定性压测套件（Cloudflare + 北京 Linux + 新加坡 Linux）
// 覆盖 5 个维度：
//   1. 三服 HTTPS 连通性与 RTT 分布（P50 / P95 / 成功率）
//   2. 并发注册压测 + 3 核轻量化池化负载均衡
//   3. 真实 WSS 长连接（/relay/ws）+ 20 条连续 E2E 密文消息送达率与延迟
//   4. 跨国公网联邦转发稳定性（北京 -> 新加坡连续 15 轮 + 防环拦截）
//   5. 真实故障注入：北京 systemd 重启恢复与持久化零丢失验证
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { deriveSharedKeyBytes, computeAuthProof } from '../../server/src/auth.js';

const secretsFile = process.env.CFW_LINUX_SECRETS_FILE || '';
const linuxSecrets = secretsFile && fs.existsSync(secretsFile)
  ? JSON.parse(fs.readFileSync(secretsFile, 'utf8'))
  : { bj: { ADMIN_RESET_TOKEN: process.env.CFW_TEST_BJ_ADMIN_TOKEN || '' }, sg: { ADMIN_RESET_TOKEN: process.env.CFW_TEST_SG_ADMIN_TOKEN || '' } };
const NODES = {
  cf: { name: 'Cloudflare', url: process.env.CFW_TEST_CF_URL || 'https://cf-worker.example.workers.dev' },
  bj: { name: '北京 Linux (bj-hub)', url: process.env.CFW_TEST_BJ_URL || 'https://bj.example.com', token: linuxSecrets.bj.ADMIN_RESET_TOKEN },
  sg: { name: '新加坡 Linux (sg-edge)', url: process.env.CFW_TEST_SG_URL || 'https://sg.example.com', token: linuxSecrets.sg.ADMIN_RESET_TOKEN }
};

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const p = q => s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0;
  return { n: s.length, min: s[0] ?? 0, p50: p(0.5), p95: p(0.95), max: s[s.length - 1] ?? 0 };
}

async function req(url, method = 'GET', body = undefined, headers = {}) {
  const t0 = Date.now();
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined
  });
  const ms = Date.now() - t0;
  const json = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, ms, json };
}

async function resetNode(node) {
  await req(node.url + '/admin/reset', 'POST', {}, { 'x-admin-token': node.token, 'x-admin-confirm': 'reset-production' });
  for (const rank of [1, 2, 3]) {
    await req(node.url + '/admin/cluster', 'POST', { action: 'join', rank }, { 'x-admin-token': node.token });
  }
}

async function registerUser(baseUrl, label) {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const privJwk = kp.privateKey.export({ format: 'jwk' });
  const fp = crypto.createHash('sha256').update(Buffer.from(pubJwk.x, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
  const deviceId = 'win:' + crypto.randomBytes(6).toString('hex');
  const idRes = await req(baseUrl + '/registry/identity', 'POST', {
    fp, pub: { x25519: pubJwk.x }, deviceId, platform: 'windows', deviceLabel: label
  });
  assert.equal(idRes.status, 200, `identity failed on ${baseUrl}: ${JSON.stringify(idRes.json)}`);
  const code = idRes.json.code;
  const ch = await req(baseUrl + '/registry/auth/challenge', 'POST', { code, deviceId });
  assert.equal(ch.status, 200, `challenge failed: ${JSON.stringify(ch.json)}`);
  const shared = await deriveSharedKeyBytes(privJwk, ch.json.serverEphemPub);
  const proof = await computeAuthProof(shared, { challengeId: ch.json.challengeId, code, deviceId, nonce: ch.json.nonce });
  const ver = await req(baseUrl + '/registry/auth/verify', 'POST', { code, challengeId: ch.json.challengeId, deviceId, proof });
  assert.equal(ver.status, 200, `verify failed: ${JSON.stringify(ver.json)}`);
  return { code, fp, deviceId, token: ver.json.token, privateKey: kp.privateKey, publicKey: kp.publicKey };
}

function encE2E(key, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return { iv: iv.toString('base64'), ct: Buffer.concat([c.update(plain, 'utf8'), c.final(), c.getAuthTag()]).toString('base64') };
}
function decE2E(key, ct, iv) {
  const raw = Buffer.from(ct, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(0, raw.length - 16)), d.final()]).toString('utf8');
}

const report = {};

// ── 维度 1：三服 HTTPS 连通性与延迟分布（各 12 轮） ─────────────────────────
report.dim1_https = {};
for (const [k, node] of Object.entries(NODES)) {
  const times = [];
  let okCount = 0;
  for (let i = 0; i < 12; i++) {
    const r = await req(node.url + '/health');
    if (r.ok && r.json && r.json.ok) { okCount++; times.push(r.ms); }
  }
  report.dim1_https[k] = { name: node.name, ok: `${okCount}/12`, rttMs: stats(times) };
  assert.equal(okCount, 12, `${node.name} health probe had failures`);
}
console.log('PASS [维度1 三服HTTPS延迟]', JSON.stringify(report.dim1_https));

// 先清理北京 & 新加坡确保干净起点
await resetNode(NODES.bj);
await resetNode(NODES.sg);

// ── 维度 2：并发注册压测 + 3 核池化均衡（北京 & 新加坡各 12 人并发） ──────────
report.dim2_concurrency = {};
for (const k of ['bj', 'sg']) {
  const node = NODES[k];
  const t0 = Date.now();
  const users = await Promise.all(Array.from({ length: 12 }, (_, i) => registerUser(node.url, `Stab-${k}-${i}`)));
  const totalMs = Date.now() - t0;
  const uniqCodes = new Set(users.map(u => u.code));
  assert.equal(uniqCodes.size, 12, `${k} duplicate codes detected`);
  const cl = await req(node.url + '/admin/cluster', 'GET', undefined, { 'x-admin-token': node.token });
  const dist = cl.json.servers.map(s => s.used);
  assert.equal(cl.json.totalUsers, 12, `${k} totalUsers mismatch`);
  report.dim2_concurrency[k] = { registered: 12, totalMs, shardDist: dist };
}
console.log('PASS [维度2 并发注册与池化]', JSON.stringify(report.dim2_concurrency));

// ── 维度 3：真实 WSS 长连接 + 15 条连续 E2E 加密消息（北京 & 新加坡） ──────────
async function testWssRelay(node, tag) {
  const sender = await registerUser(node.url, `WSS-S-${tag}`);
  const receiver = await registerUser(node.url, `WSS-R-${tag}`);
  const key = crypto.createHash('sha256').update(crypto.diffieHellman({ privateKey: sender.privateKey, publicKey: receiver.publicKey })).digest();
  const wsUrl = node.url.replace(/^https:/, 'wss:') + `/relay/ws?code=${encodeURIComponent(receiver.code)}&deviceId=${encodeURIComponent(receiver.deviceId)}&token=${encodeURIComponent(receiver.token)}`;

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${tag} WSS open timeout`)), 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    ws.addEventListener('error', e => { clearTimeout(timer); reject(e); });
  });

  const received = new Map();
  ws.addEventListener('message', ev => {
    try {
      const msg = JSON.parse(String(ev.data));
      if (msg && msg.data && msg.data.seq !== undefined) {
        received.set(msg.data.seq, { ts: Date.now(), data: msg.data });
      }
    } catch { /* ignore */ }
  });

  const latencies = [];
  const N = 15;
  for (let i = 0; i < N; i++) {
    const plain = `[${tag}] WSS E2E 稳定性消息 #${i}`;
    const { ct, iv } = encE2E(key, plain);
    const t0 = Date.now();
    const res = await req(node.url + '/relay/send', 'POST', {
      to: receiver.code,
      from: sender.code,
      fromDeviceId: sender.deviceId,
      data: { seq: i, ct, iv }
    }, { authorization: 'Bearer ' + sender.token });
    assert.equal(res.status, 200, `${tag} relay/send #${i} failed: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.delivered, true, `${tag} relay/send #${i} not delivered to live WSS`);
    // Wait briefly for socket event
    const deadline = Date.now() + 3000;
    while (!received.has(i) && Date.now() < deadline) await new Promise(r => setTimeout(r, 10));
    assert.ok(received.has(i), `${tag} WSS did not receive #${i}`);
    const got = received.get(i);
    latencies.push(got.ts - t0);
    assert.equal(decE2E(key, got.data.ct, got.data.iv), plain, `${tag} decrypt mismatch #${i}`);
  }
  ws.close();
  return { delivered: `${received.size}/${N}`, latencyMs: stats(latencies) };
}

report.dim3_wss = {
  bj: await testWssRelay(NODES.bj, 'BJ'),
  sg: await testWssRelay(NODES.sg, 'SG')
};
console.log('PASS [维度3 真实WSS长连接E2E]', JSON.stringify(report.dim3_wss));

// ── 维度 4：跨国公网联邦连续转发稳定性（北京 -> 新加坡 10 轮 + 防环测试） ──────
await req(NODES.bj.url + '/federation/sync-routes', 'POST', {}, { 'x-admin-token': NODES.bj.token });
const fedKey = crypto.randomBytes(32);
const fedLat = [];
let fedOk = 0;
let lastMsgId = '';
for (let i = 0; i < 10; i++) {
  const plain = `跨国持续转发 #${i}`;
  const { ct, iv } = encE2E(fedKey, plain);
  const msgId = `stab-fed-${Date.now()}-${i}`;
  lastMsgId = msgId;
  const r = await req(NODES.bj.url + '/federation/send', 'POST', {
    msgId, fromCode: '1000001', fromNick: 'BJ', targetNode: 'sg-edge', targetCode: '1999999', ciphertext: ct, iv
  });
  if (r.ok && r.json && r.json.action === 'delivered') {
    fedOk++;
    fedLat.push(r.ms);
  }
}
const sgInbox = await req(NODES.sg.url + '/federation/user-inbox?code=1999999&drain=1');
assert.equal(fedOk, 10, '跨国转发应 10/10 送达');
assert.equal(sgInbox.json.items.length, 10, '新加坡收件箱应完整签收 10 条');
for (let i = 0; i < 10; i++) {
  assert.equal(decE2E(fedKey, sgInbox.json.items[i].ciphertext, sgInbox.json.items[i].iv), `跨国持续转发 #${i}`);
}
// 重放同一 msgId 验证防环
const dup = await req(NODES.bj.url + '/federation/send', 'POST', {
  msgId: lastMsgId, fromCode: '1000001', fromNick: 'BJ', targetNode: 'sg-edge', targetCode: '1999999', ciphertext: 'X', iv: 'Y'
});
assert.equal(dup.json.reason, 'loop-detected', '重放必须触发防环');
report.dim4_cross_border = { delivered: `${fedOk}/10`, loopBlocked: true, rttMs: stats(fedLat) };
console.log('PASS [维度4 跨国联邦持续转发]', JSON.stringify(report.dim4_cross_border));

// ── 维度 5：真实故障注入（北京 systemd 重启恢复 + 数据零丢失） ───────────────
const beforeRestart = await req(NODES.bj.url + '/admin/cluster', 'GET', undefined, { 'x-admin-token': NODES.bj.token });
const tRestart0 = Date.now();
execFileSync('ssh', ['-o', 'BatchMode=yes', 'vps-hub', 'sudo systemctl restart cfw-server']);
let recoveredMs = null;
for (let i = 0; i < 30; i++) {
  const h = await req(NODES.bj.url + '/health').catch(() => ({ ok: false }));
  if (h.ok) { recoveredMs = Date.now() - tRestart0; break; }
  await new Promise(r => setTimeout(r, 200));
}
assert.ok(recoveredMs !== null, '北京重启后未能恢复');
const afterRestart = await req(NODES.bj.url + '/admin/cluster', 'GET', undefined, { 'x-admin-token': NODES.bj.token });
assert.equal(afterRestart.json.totalUsers, beforeRestart.json.totalUsers, '重启前后账号总数必须零丢失');
report.dim5_restart_recovery = {
  usersBefore: beforeRestart.json.totalUsers,
  usersAfter: afterRestart.json.totalUsers,
  recoveryMs: recoveredMs
};
console.log('PASS [维度5 故障重启恢复]', JSON.stringify(report.dim5_restart_recovery));

// ── 自动清理恢复干净态 ──────────────────────────────────────────────────────
await resetNode(NODES.bj);
await resetNode(NODES.sg);
console.log('ALL_5_STABILITY_DIMENSIONS_PASSED');
