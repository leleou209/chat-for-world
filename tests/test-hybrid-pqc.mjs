// chat for world · 混合后量子加密（X25519 + NIST FIPS 203 ML-KEM-768）全栈回归测试
//
// 验证 6 道硬安全底线：
// 1. 零依赖 Keccak-f[1600]（SHA3-256 / SHA3-512 / SHAKE128 / SHAKE256）与 Node OpenSSL 3 逐字节一致；
// 2. 纯 JS ML-KEM-768 与 OpenSSL 3.5 原生 FIPS 203 双向跨实现封装/解封装 100% 逐字节互通；
// 3. FIPS 203 隐式拒绝（密文篡改）、§7.2 公钥模数超界拒绝、§7.3 私钥完整性校验、混合密钥域分离；
// 4. shared/e2ee-envelope.js v2 信封强绑定 pq 密文头进 AAD、防降级/防混淆，且 100% 兼容 v1；
// 5. 桌面端（Node diffieHellman）↔ 移动端（WebCrypto X25519）混合后量子端到端加解密互通 + 篡改即拒；
// 6. 服务端 /health 宣告、/registry/pqc-key 强鉴权升级、畸形公钥拒绝、resolve-peers 自动发现升级。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { generateEphemeralX25519, deriveSharedKeyBytes, computeAuthProof } from '../server/src/auth.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const require = createRequire(import.meta.url);
const mlkem = require('../shared/ml-kem-768.js');
const e2eEnv = require('../shared/e2ee-envelope.js');

const ADMIN_TOKEN = 'pqc-admin-token';
const SESSION_SECRET = 'pqc-session-hmac-secret-32bytes-ok';
const api = apiFor('https://pqc.test');

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    gates.push({ name, ok: false });
    console.log(`FAIL  ${name}\n      ${String(error && (error.stack || error.message) || error)}`);
  }
}

let ipSeq = 1;
function freshIp() { return { 'cf-connecting-ip': `198.51.100.${(ipSeq++ % 240) + 1}` }; }
function internalHeaders() { return { 'x-internal-admin': ADMIN_TOKEN }; }

function buildEnv() {
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: ADMIN_TOKEN, SESSION_SECRET, CFW_ENV: 'dev' };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  return { env, calls };
}

await gate('PQC-01 Keccak SHA3-256 / SHA3-512 / SHAKE128 / SHAKE256 matches OpenSSL 3 byte-for-byte', async () => {
  for (const len of [0, 1, 32, 71, 72, 73, 135, 136, 137, 167, 168, 169, 512]) {
    const msg = crypto.randomBytes(len);
    assert.deepEqual(Buffer.from(mlkem.sha3_256(msg)), crypto.createHash('sha3-256').update(msg).digest());
    assert.deepEqual(Buffer.from(mlkem.sha3_512(msg)), crypto.createHash('sha3-512').update(msg).digest());
    assert.deepEqual(Buffer.from(mlkem.shake128(msg, 300)), crypto.createHash('shake128', { outputLength: 300 }).update(msg).digest());
    assert.deepEqual(Buffer.from(mlkem.shake256(msg, 200)), crypto.createHash('shake256', { outputLength: 200 }).update(msg).digest());
  }
});

await gate('PQC-02 Pure-JS ML-KEM-768 bidirectional interop with OpenSSL FIPS 203', async () => {
  // 基本往返测试（任何 Node 版本均执行）
  for (let i = 0; i < 5; i++) {
    const kp = mlkem.keygen();
    assert.equal(kp.ek.length, 1184);
    assert.equal(kp.dk.length, 2400);
    const { ct, ss } = mlkem.encaps(kp.ek);
    assert.equal(ct.length, 1088);
    assert.equal(ss.length, 32);
    const ss2 = mlkem.decaps(kp.dk, ct);
    assert.deepEqual(Buffer.from(ss), Buffer.from(ss2));
  }
  // 若当前运行环境 OpenSSL 支持原生 ml-kem-768，执行双向跨实现互操作性验证
  let nativeSupported = false;
  try {
    const nkp = crypto.generateKeyPairSync('ml-kem-768');
    nativeSupported = Boolean(nkp && typeof crypto.encapsulate === 'function' && typeof crypto.decapsulate === 'function');
    if (nativeSupported) {
      const spkiDer = nkp.publicKey.export({ type: 'spki', format: 'der' });
      const rawEk = new Uint8Array(spkiDer.subarray(spkiDer.length - 1184));
      const { ct, ss } = mlkem.encaps(rawEk);
      const ssOpenSsl = crypto.decapsulate(nkp.privateKey, Buffer.from(ct));
      assert.deepEqual(Buffer.from(ss), ssOpenSsl, 'JS encaps -> OpenSSL decaps mismatch');

      const spkiPrefix = spkiDer.subarray(0, spkiDer.length - 1184);
      const jkp = mlkem.keygen();
      const jsPubObj = crypto.createPublicKey({
        key: Buffer.concat([spkiPrefix, Buffer.from(jkp.ek)]),
        format: 'der',
        type: 'spki'
      });
      const { ciphertext, sharedKey } = crypto.encapsulate(jsPubObj);
      const ssJs = mlkem.decaps(jkp.dk, new Uint8Array(ciphertext));
      assert.deepEqual(Buffer.from(ssJs), sharedKey, 'OpenSSL encaps -> JS decaps mismatch');
    }
  } catch (err) {
    if (nativeSupported) throw err;
  }
});

await gate('PQC-03 FIPS 203 implicit rejection, ek/dk validation & hybrid combiner domain separation', async () => {
  const kp = mlkem.keygen();
  const { ct, ss } = mlkem.encaps(kp.ek);

  // 密文篡改 1 bit -> 隐式拒绝返回确定性伪随机 32B 密钥且绝不等于原 ss
  const badCt = new Uint8Array(ct);
  badCt[42] ^= 0x80;
  const rej1 = mlkem.decaps(kp.dk, badCt);
  const rej2 = mlkem.decaps(kp.dk, badCt);
  assert.equal(rej1.length, 32);
  assert.notDeepEqual(Buffer.from(rej1), Buffer.from(ss));
  assert.deepEqual(Buffer.from(rej1), Buffer.from(rej2));

  // FIPS 203 §7.2：含 >= 3329 系数的畸形 ek 必须拒绝
  const badEk = new Uint8Array(1184).fill(0xff);
  assert.throws(() => mlkem.encaps(badEk), /3329/);
  assert.equal(mlkem.isValidEkB64(mlkem.bytesToB64url(badEk)), false);
  assert.equal(mlkem.isValidEkB64(mlkem.bytesToB64url(kp.ek)), true);

  // FIPS 203 §7.3：私钥内部 H(ek) 被篡改必须拒绝
  const badDk = new Uint8Array(kp.dk);
  badDk[2340] ^= 0x01;
  assert.throws(() => mlkem.decaps(badDk, ct), /哈希校验失败/);

  // 混合密钥合并器：任意一方变化都会彻底改变最终 AES-256 密钥
  const x1 = crypto.randomBytes(32);
  const x2 = crypto.randomBytes(32);
  const p1 = crypto.randomBytes(32);
  const p2 = crypto.randomBytes(32);
  const k11 = mlkem.combineHybridSecret(x1, p1);
  const k21 = mlkem.combineHybridSecret(x2, p1);
  const k12 = mlkem.combineHybridSecret(x1, p2);
  assert.equal(k11.length, 32);
  assert.notDeepEqual(Buffer.from(k11), Buffer.from(k21));
  assert.notDeepEqual(Buffer.from(k11), Buffer.from(k12));
});

await gate('PQC-04 E2EE Envelope v2 binds pq into AAD and preserves v1 compatibility', async () => {
  const kp = mlkem.keygen();
  const { ct } = mlkem.encaps(kp.ek);
  const pqB64 = mlkem.bytesToB64url(ct);
  assert.equal(pqB64.length, 1451);

  const now = Date.now();
  const h2 = e2eEnv.buildHeader({ fp: 'BB:BB', meFp: 'AA:AA', obj: { id: 'm1', ts: now }, pq: pqB64 });
  assert.equal(h2.aad, 2);
  assert.equal(h2.pq, pqB64);
  assert.ok(e2eEnv.aadText(h2).startsWith('cfw-dm-v2:AA:AA:BB:BB:m1:'));
  assert.ok(e2eEnv.aadText(h2).endsWith(':' + pqB64));
  const parsed2 = e2eEnv.headerOf(h2);
  assert.equal(parsed2.aad, 2);
  assert.equal(parsed2.pq, pqB64);

  // v1 信封保持原样且禁止携带 pq 防协议混淆
  const h1 = e2eEnv.buildHeader({ fp: 'BB:BB', meFp: 'AA:AA', obj: { id: 'm1', ts: now } });
  assert.equal(h1.aad, 1);
  assert.equal(h1.pq, undefined);
  assert.throws(() => e2eEnv.headerOf({ ...h1, pq: pqB64 }), /不允许携带 pq/);
  assert.throws(() => e2eEnv.headerOf({ ...h2, pq: 'short' }), /混合后量子密文头无效/);
});

await gate('PQC-05 Cross-platform Desktop (Node ECDH) <-> Mobile (WebCrypto X25519) Hybrid E2EE & v1 compat', async () => {
  // Alice = Desktop (Node crypto), Bob = Mobile (WebCrypto)
  const aliceX = crypto.generateKeyPairSync('x25519');
  const alicePubX = aliceX.publicKey.export({ format: 'jwk' }).x;
  const alicePq = mlkem.keygen();

  const bobPair = await crypto.webcrypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
  const bobPubJwk = await crypto.webcrypto.subtle.exportKey('jwk', bobPair.publicKey);
  const bobPrivJwk = await crypto.webcrypto.subtle.exportKey('jwk', bobPair.privateKey);
  const bobPq = mlkem.keygen();

  const aliceFp = 'AA:11:22:33';
  const bobFp = 'BB:44:55:66';
  const msgObj = { id: 'dm-pqc-1', ts: Date.now(), text: '混合后量子端到端加密消息 X25519+ML-KEM-768' };

  // 1) Alice (Desktop) encrypts Hybrid v2 -> Bob (Mobile) decrypts
  const bobPubKeyNode = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: bobPubJwk.x }, format: 'jwk' });
  const xRawAlice = crypto.diffieHellman({ privateKey: aliceX.privateKey, publicKey: bobPubKeyNode });
  const { ct: pqCt, ss: pqSs } = mlkem.encaps(bobPq.ek);
  const keyAlice = await crypto.webcrypto.subtle.importKey('raw', mlkem.combineHybridSecret(xRawAlice, pqSs), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.randomBytes(12);
  const header = e2eEnv.buildHeader({ fp: bobFp, meFp: aliceFp, obj: msgObj, pq: mlkem.bytesToB64url(pqCt) });
  const encBuf = await crypto.webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: e2eEnv.aadBytes(header) },
    keyAlice,
    new TextEncoder().encode(JSON.stringify(msgObj))
  );
  const wireEnv = Object.assign({}, header, { iv: iv.toString('base64'), ct: Buffer.from(encBuf).toString('base64') });

  // Bob (Mobile WebCrypto) decapsulates & decrypts
  const parsedHeader = e2eEnv.headerOf(wireEnv);
  e2eEnv.verifyHeader(parsedHeader, { fp: aliceFp, meFp: bobFp });
  const bobPrivKey = await crypto.webcrypto.subtle.importKey('jwk', bobPrivJwk, { name: 'X25519' }, false, ['deriveBits']);
  const alicePubKeyWeb = await crypto.webcrypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: alicePubX }, { name: 'X25519' }, false, []);
  const xRawBob = new Uint8Array(await crypto.webcrypto.subtle.deriveBits({ name: 'X25519', public: alicePubKeyWeb }, bobPrivKey, 256));
  const pqSsBob = mlkem.decaps(bobPq.dk, mlkem.b64urlToBytes(parsedHeader.pq));
  const keyBob = await crypto.webcrypto.subtle.importKey('raw', mlkem.combineHybridSecret(xRawBob, pqSsBob), 'AES-GCM', false, ['decrypt']);
  const plainBuf = await crypto.webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(wireEnv.iv, 'base64'), additionalData: e2eEnv.aadBytes(parsedHeader) },
    keyBob,
    Buffer.from(wireEnv.ct, 'base64')
  );
  const decrypted = JSON.parse(new TextDecoder().decode(plainBuf));
  assert.deepEqual(decrypted, msgObj);

  // 2) Tampering 1 char in wireEnv.pq must fail AES-GCM decryption (both implicit rejection & AAD mismatch!)
  const tamperedPq = (wireEnv.pq[0] === 'A' ? 'B' : 'A') + wireEnv.pq.slice(1);
  const tamperedEnv = { ...wireEnv, pq: tamperedPq };
  const tamperedH = e2eEnv.headerOf(tamperedEnv);
  const pqSsTampered = mlkem.decaps(bobPq.dk, mlkem.b64urlToBytes(tamperedH.pq));
  const keyTampered = await crypto.webcrypto.subtle.importKey('raw', mlkem.combineHybridSecret(xRawBob, pqSsTampered), 'AES-GCM', false, ['decrypt']);
  await assert.rejects(async () => {
    await crypto.webcrypto.subtle.decrypt(
      { name: 'AES-GCM', iv: Buffer.from(tamperedEnv.iv, 'base64'), additionalData: e2eEnv.aadBytes(tamperedH) },
      keyTampered,
      Buffer.from(tamperedEnv.ct, 'base64')
    );
  });

  // 3) Backward-compat v1 (legacy v0.37 client without mlkem768) still interoperates cleanly
  const v1KeyAlice = await crypto.webcrypto.subtle.importKey('raw', crypto.createHash('sha256').update(xRawAlice).digest(), 'AES-GCM', false, ['encrypt']);
  const v1KeyBob = await crypto.webcrypto.subtle.importKey('raw', crypto.createHash('sha256').update(xRawBob).digest(), 'AES-GCM', false, ['decrypt']);
  const v1Header = e2eEnv.buildHeader({ fp: bobFp, meFp: aliceFp, obj: msgObj });
  assert.equal(v1Header.aad, 1);
  const v1Ct = await crypto.webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: e2eEnv.aadBytes(v1Header) },
    v1KeyAlice,
    new TextEncoder().encode(JSON.stringify(msgObj))
  );
  const v1Pt = await crypto.webcrypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: e2eEnv.aadBytes(v1Header) },
    v1KeyBob,
    v1Ct
  );
  assert.deepEqual(JSON.parse(new TextDecoder().decode(v1Pt)), msgObj);
  assert.equal(alicePq.ek.length, 1184);
});

await gate('PQC-06 Server /health, authenticated /registry/pqc-key upgrade & /registry/resolve-peers discovery', async () => {
  const { env } = buildEnv();
  const admin = env.ADMIN.instantiate('global');
  const jr = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank: 1 }, internalHeaders())));
  assert.equal(jr.status, 200);

  // 1) /health advertises hybridPqc
  const health = await out(await worker.fetch(api('/health', 'GET', undefined, freshIp()), env));
  assert.equal(health.status, 200);
  assert.equal(health.body.capabilities.hybridPqc, 'X25519+ML-KEM-768');

  // 2) Register legacy v0.37 user (only x25519, no mlkem768)
  const kp = await generateEphemeralX25519();
  const fpDigest = await crypto.webcrypto.subtle.digest('SHA-256', Buffer.from(kp.pubX, 'base64url'));
  const fp = [...new Uint8Array(fpDigest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const reg = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp, pub: { x25519: kp.pubX }, deviceId: 'android:aabbccddeeff001122334455', platform: 'android'
  }, freshIp()), env));
  assert.equal(reg.status, 200);
  const code = reg.body.code;
  assert.equal(reg.body.pub && reg.body.pub.mlkem768, undefined);

  // 3) Unauthenticated POST /registry/pqc-key MUST be rejected (401)
  const pqKp = mlkem.keygen();
  const pqEkB64 = mlkem.bytesToB64url(pqKp.ek);
  const unauthRes = await out(await worker.fetch(api('/registry/pqc-key', 'POST', {
    code, mlkem768: pqEkB64
  }, freshIp()), env));
  assert.equal(unauthRes.status, 401);

  // 4) Authenticate via X25519 Challenge-Verify
  const ch = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', {
    code, deviceId: 'android:aabbccddeeff001122334455'
  }, freshIp()), env));
  assert.equal(ch.status, 200);
  const shared = await deriveSharedKeyBytes(kp.privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId,
    code,
    deviceId: 'android:aabbccddeeff001122334455',
    nonce: ch.body.nonce
  });
  const ver = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code, challengeId: ch.body.challengeId, deviceId: 'android:aabbccddeeff001122334455', proof
  }, freshIp()), env));
  assert.equal(ver.status, 200);
  const token = ver.body.token;
  const authH = { ...freshIp(), authorization: 'Bearer ' + token };

  // 5) Malformed mlkem768 rejected (400)
  const badUp = await out(await worker.fetch(api('/registry/pqc-key', 'POST', {
    code, mlkem768: 'not-a-valid-key'
  }, authH), env));
  assert.equal(badUp.status, 400);

  // 6) Valid authenticated upgrade succeeds (200)
  const goodUp = await out(await worker.fetch(api('/registry/pqc-key', 'POST', {
    code, mlkem768: pqEkB64
  }, authH), env));
  assert.equal(goodUp.status, 200);
  assert.equal(goodUp.body.pub.mlkem768, pqEkB64);

  // 7) resolve-peers returns updated pub.mlkem768 for existing friends to auto-upgrade
  const resolved = await out(await worker.fetch(api('/registry/resolve-peers', 'POST', {
    peers: [{ fp, pubX25519: kp.pubX }]
  }, authH), env));
  assert.equal(resolved.status, 200);
  assert.equal(resolved.body.peers.length, 1);
  assert.equal(resolved.body.peers[0].pub.mlkem768, pqEkB64);
});

const failed = gates.filter(g => !g.ok);
console.log(`\nhybrid-pqc: ${gates.length - failed.length}/${gates.length} passed`);
if (failed.length) process.exit(1);
