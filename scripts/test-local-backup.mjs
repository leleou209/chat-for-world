// G3-I01 验证：本地密码绝不上云 + Windows(Node) ↔ Android(WebCrypto) 加密迁移包逐字节互通
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const localBackup = require(path.join(root, 'client', 'local-backup.js'));

// 1. Load mobile/net.js in a clean VM sandbox with WebCrypto to test real MobileNet.exportLocalBackup / importLocalBackup
const memStore = new Map();
const sandbox = {
  window: {},
  addEventListener() {},
  navigator: { onLine: true },
  document: { visibilityState: 'visible', addEventListener() {} },
  localStorage: {
    getItem: k => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: k => memStore.delete(k)
  },
  crypto: crypto.webcrypto,
  TextEncoder,
  TextDecoder,
  Uint8Array,
  BigInt,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  setTimeout,
  clearTimeout,
  console
};
sandbox.window = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(root, 'mobile', 'net.js'), 'utf8'), sandbox, { filename: 'mobile/net.js' });
const MobileNet = sandbox.window.MobileNet;

const results = [];
async function check(id, name, fn) {
  await fn();
  results.push({ id, name, ok: true });
}

// B-01: Desktop Node seal -> Mobile WebCrypto import (byte-identical X25519 keypair + fp + friends + servers)
await check('B-01', 'Desktop(Node) 导出 -> Mobile(WebCrypto) 离线导入逐字节还原 X25519 密钥与好友', async () => {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const privJwk = kp.privateKey.export({ format: 'jwk' });
  const fp = localBackup.computeFpFromX25519Pub(pubJwk.x);
  const pkg = localBackup.sealLocalBackup({
    privateJwk: privJwk,
    publicJwk: pubJwk,
    fp,
    localNick: 'AliceWin',
    friends: [{ name: 'Bob', fp: '11:22:33:44:55:66:77:88', code: '1234567', pub: { x25519: 'abc' }, sign: 'hi' }],
    servers: [{ name: 'Staging', url: 'https://chat-for-world-server-staging.leleou209.workers.dev', code: '2345678', credentialCode: 'CFW7-3K9M-2QX4' }]
  }, 'MyLocalSecret#2026');

  assert.equal(pkg.format, 'cfw-local-backup-v1');
  assert.equal(pkg.fp, fp);
  assert.ok(!JSON.stringify(pkg).includes(privJwk.d), 'ciphertext must not leak raw private key');

  const restored = await MobileNet.importLocalBackup(pkg, 'MyLocalSecret#2026');
  assert.equal(restored.identity.fp, fp);
  assert.equal(restored.identity.privateJwk.d, privJwk.d);
  assert.equal(restored.identity.publicJwk.x, pubJwk.x);
  assert.equal(restored.localNick, 'AliceWin');
  assert.equal(restored.friends.length, 1);
  assert.equal(restored.friends[0].name, 'Bob');
  assert.equal(restored.servers.length, 1);
});

// B-02: Mobile WebCrypto export -> Desktop Node open (reverse cross-platform direction)
await check('B-02', 'Mobile(WebCrypto) 导出 -> Desktop(Node) 离线导入逐字节还原', async () => {
  const mobPkg = await MobileNet.exportLocalBackup('AnotherStrongPwd!99', {
    localNick: 'BobMob',
    friends: [{ name: 'Carol', fp: 'AA:BB:CC:DD:EE:FF:00:11', code: '3111222' }],
    servers: [{ name: 'S1', url: 'https://example.workers.dev', code: '3111222' }]
  });
  const opened = localBackup.openLocalBackup(mobPkg, 'AnotherStrongPwd!99');
  assert.equal(opened.fp, MobileNet.identity.fp);
  assert.equal(opened.privateJwk.d, MobileNet.identity.privateJwk.d);
  assert.equal(opened.publicJwk.x, MobileNet.identity.publicJwk.x);
  assert.equal(opened.localNick, 'BobMob');
  assert.equal(opened.friends[0].name, 'Carol');
});

// B-03: Wrong password & tampered ciphertext rejected on both platforms
await check('B-03', '错误本地密码与篡改密文在双端一律被 GCM 校验拦截', async () => {
  const mobPkg = await MobileNet.exportLocalBackup('CorrectPassword123', { localNick: 'Test' });
  assert.throws(() => localBackup.openLocalBackup(mobPkg, 'WrongPassword123'), /密码不正确|篡改/);
  await assert.rejects(() => MobileNet.importLocalBackup(mobPkg, 'WrongPassword123'), /密码不正确|篡改/);

  const rawCt = Buffer.from(mobPkg.ct, 'base64');
  rawCt[0] ^= 0xff;
  const tampered = { ...mobPkg, ct: rawCt.toString('base64') };
  assert.throws(() => localBackup.openLocalBackup(tampered, 'CorrectPassword123'), /密码不正确|篡改/);
  await assert.rejects(() => MobileNet.importLocalBackup(tampered, 'CorrectPassword123'), /密码不正确|篡改/);
});

// B-04: Static contract guard — local onboarding makes ZERO cloud requests & cloud registration NEVER sends password/recovery
await check('B-04', '双端本地首启与云端接入静态守卫：密码永不上云、首启零云端请求', async () => {
  const desktopApp = fs.readFileSync(path.join(root, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  const wzFinishBlock = desktopApp.slice(desktopApp.indexOf('async function wzFinish'), desktopApp.indexOf('function enterApp'));
  assert.ok(!wzFinishBlock.includes("api('/identity'"), 'desktop wzFinish must be pure local-first (no /identity)');
  assert.ok(!wzFinishBlock.includes('createRecovery'), 'desktop wzFinish must NOT call createRecovery');
  const deskCloudBlock = desktopApp.slice(desktopApp.indexOf('async function submitCloudJoin'), desktopApp.indexOf('function addOfficialServer'));
  assert.ok(deskCloudBlock.includes("api('/identity'"), 'desktop submitCloudJoin should call /identity');
  assert.ok(!deskCloudBlock.includes('createRecovery'), 'desktop submitCloudJoin must NOT call createRecovery');
  assert.ok(!/api\('\/identity'[^\n]*password/.test(deskCloudBlock), 'desktop submitCloudJoin /identity must NOT send password');

  const mobileApp = fs.readFileSync(path.join(root, 'mobile', 'app.js'), 'utf8');
  const setupBlock = mobileApp.slice(mobileApp.indexOf('async function setupLocalOnlyAccount'), mobileApp.indexOf('async function loginAccount'));
  assert.ok(!setupBlock.includes('/registry/identity'), 'mobile setup must be pure local-first (no /registry/identity)');
  assert.ok(!setupBlock.includes('createRecovery'), 'mobile setup must NOT call createRecovery');
  assert.ok(!/registry\/identity[^\n]*password/.test(mobileApp), 'mobile /registry/identity must NEVER send password');
});

console.log(JSON.stringify({ ok: true, total: results.length, passed: results.length, results }, null, 2));
