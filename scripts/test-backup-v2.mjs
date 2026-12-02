#!/usr/bin/env node
// chat for world · Sprint 7 跨端本地加密备份 v2 互通与防篡改回归门禁（Cell 4）
//
// 纯 Node 22+ 原生、零第三方依赖：
//   B2-01 client/local-backup.js v1 向后兼容往返
//   B2-02 client/local-backup.js v2 完整迁移包往返（chats/groups/blockedPeers）
//   B2-03 错密码 / 密文篡改 / 指纹篡改一律拒收
//   B2-04 mobile/net.js 与 UI 契约（双端支持 v1/v2、历史备份开关）
//   B2-05 WebCrypto(globalThis.crypto.subtle) ↔ Node Crypto 真跨端互解
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { FORMAT, FORMAT_V2, ITERATIONS, computeFpFromX25519Pub, sealLocalBackup, openLocalBackup } =
  require('../client/local-backup.js');

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PASSWORD = 'correct-horse-battery-staple';

/* ── 夹具：真实 X25519 密钥对 + v1/v2 封包 ── */
function makeIdentity() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519');
  const privateJwk = privateKey.export({ format: 'jwk' });
  const publicJwk = publicKey.export({ format: 'jwk' });
  return { privateJwk, publicJwk, fp: computeFpFromX25519Pub(publicJwk.x) };
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function flipMiddleCiphertextByte(backup) {
  const copy = clone(backup);
  const buf = Buffer.from(copy.ct, 'base64');
  const idx = Math.floor(buf.length / 2);
  buf[idx] ^= 0xff;
  copy.ct = buf.toString('base64');
  return copy;
}

const identity = makeIdentity();
const baseInput = {
  privateJwk: identity.privateJwk,
  publicJwk: identity.publicJwk,
  fp: identity.fp,
  localNick: '小P测试号',
  friends: [{ code: '1234567', nick: '好友A' }],
  servers: [{ url: 'https://server-a.example.net', name: 'A 服' }]
};
const historyData = {
  includeHistory: true,
  chats: { 'chat-1': [{ id: 'm1', text: '你好，世界', ts: 1700000000000 }] },
  groups: [{ id: 'group-1', name: '梁山会议', members: ['1234567'] }],
  blockedPeers: { '9999999': { nick: '坏蛋', blockedAt: 1700000000000 } }
};

const v1Backup = sealLocalBackup(clone(baseInput), PASSWORD);
const v2Backup = sealLocalBackup({ ...clone(baseInput), ...clone(historyData) }, PASSWORD);

/* ── WebCrypto 解密器（模拟移动端浏览器端） ── */
async function webcryptoOpenBackup(backup, password) {
  const obj = typeof backup === 'string' ? JSON.parse(backup) : backup;
  const te = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw', te.encode(String(password)), 'PBKDF2', false, ['deriveKey']
  );
  const key = await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: Buffer.from(obj.salt, 'base64'),
      iterations: Number(obj.iterations) || ITERATIONS,
      hash: 'SHA-256'
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plain = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(obj.iv, 'base64') },
    key,
    Buffer.from(obj.ct, 'base64')
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 5).join('\n      ')}`);
  }
}

/* ── B2-01 v1 向后兼容往返 ── */
await gate('B2-01 cfw-local-backup-v1 向后兼容往返', async () => {
  assert.equal(FORMAT, 'cfw-local-backup-v1', 'FORMAT 常量必须保持 v1（防破坏旧调用方）');
  assert.equal(v1Backup.format, FORMAT, '不传 includeHistory/chats 时必须仍导出 v1');
  assert.ok(v1Backup.salt && v1Backup.iv && v1Backup.ct, 'v1 封包必须含 salt/iv/ct');

  const opened = openLocalBackup(v1Backup, PASSWORD);
  assert.equal(opened.version, 1, 'v1 解密结果 version 必须为 1');
  assert.equal(opened.fp, identity.fp, '指纹必须完整还原');
  assert.ok(opened.privateJwk && opened.privateJwk.d, '私钥必须完整还原');
  assert.equal(opened.publicJwk.x, identity.publicJwk.x, '公钥必须完整还原');
  assert.equal(opened.localNick, baseInput.localNick, '昵称必须完整还原');
  assert.deepEqual(opened.friends, baseInput.friends, '好友清单必须完整还原');
  assert.deepEqual(opened.servers, baseInput.servers, '服务器清单必须完整还原');
});

/* ── B2-02 v2 完整迁移包往返 ── */
await gate('B2-02 cfw-local-backup-v2 完整迁移包往返', async () => {
  assert.equal(FORMAT_V2, 'cfw-local-backup-v2', '必须新增 FORMAT_V2 常量');
  assert.equal(v2Backup.format, FORMAT_V2, '传入历史数据时必须导出 v2');
  assert.equal(v2Backup.iterations, 210000, '必须使用 PBKDF2-SHA256 210000 次迭代');

  const opened = openLocalBackup(v2Backup, PASSWORD);
  assert.equal(opened.version, 2, 'v2 解密结果 version 必须为 2');
  assert.equal(opened.fp, identity.fp, 'v2 指纹必须完整还原');
  assert.deepEqual(opened.chats, historyData.chats, 'chats 必须逐字段一致');
  assert.deepEqual(opened.groups, historyData.groups, 'groups 必须逐字段一致');
  assert.deepEqual(opened.blockedPeers, historyData.blockedPeers, 'blockedPeers 必须逐字段一致');
});

/* ── B2-03 安全底线 ── */
await gate('B2-03 错密码 / 密文篡改 / 指纹篡改一律拒收', async () => {
  assert.throws(() => openLocalBackup(v2Backup, 'wrong-password-123'), '错误密码必须抛错拒绝导入');

  const tamperedCt = flipMiddleCiphertextByte(v2Backup);
  assert.throws(() => openLocalBackup(tamperedCt, PASSWORD), '改动 1 字节密文必须因 GCM 校验失败而拒收');

  const tamperedFp = clone(v2Backup);
  tamperedFp.fp = 'AA:BB:CC:DD:EE:FF:00:11';
  assert.throws(() => openLocalBackup(tamperedFp, PASSWORD), '篡改外层 fp 必须拒绝导入');
});

/* ── B2-04 移动端与 UI 契约 ── */
await gate('B2-04 mobile/net.js 与桌面/移动 UI 双端 v1+v2 契约', async () => {
  const desktop = read('client/local-backup.js');
  assert.match(desktop, /cfw-local-backup-v1/, 'client/local-backup.js 必须继续支持 v1');
  assert.match(desktop, /cfw-local-backup-v2/, 'client/local-backup.js 必须支持 v2');

  const mobileNet = read('mobile/net.js');
  assert.match(mobileNet, /cfw-local-backup-v1/, 'mobile/net.js 必须继续支持 v1');
  assert.match(mobileNet, /cfw-local-backup-v2/, 'mobile/net.js 必须支持 v2');

  const mobileUi = read('mobile-ui/src/components/ModalsLayer.vue');
  assert.match(
    mobileUi,
    /includeHistory|包含本机聊天记录|完整迁移包\s*v2/i,
    '移动端备份弹窗必须暴露历史备份（v2）开关'
  );

  const desktopUi = read('client/renderer/index.html');
  assert.match(
    desktopUi,
    /includeHistory|包含本机聊天记录|完整迁移包\s*v2/i,
    '桌面端备份弹窗必须暴露历史备份（v2）开关'
  );
});

/* ── B2-05 WebCrypto ↔ Node Crypto 真跨端互解 ── */
await gate('B2-05 WebCrypto 解密 Node 端 v2 密文（PBKDF2-SHA256 210000 + AES-256-GCM 互通）', async () => {
  const payload = await webcryptoOpenBackup(v2Backup, PASSWORD);
  assert.equal(payload.v, 2, 'WebCrypto 解密出的 payload.v 必须为 2');
  assert.equal(payload.publicJwk.x, identity.publicJwk.x, 'WebCrypto 解密公钥必须一致');
  assert.equal(payload.privateJwk.d, identity.privateJwk.d, 'WebCrypto 解密私钥必须一致');
  assert.equal(payload.fp, identity.fp, 'WebCrypto 解密指纹必须一致');
  assert.deepEqual(payload.chats, historyData.chats, 'WebCrypto 解密必须还原完整 chats');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nbackup-v2: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
