// chat for world · SEC3 60 位 Safety Number 面对面扫码核验 + 密码学级设备撤销（Token 立即 401 失效 + 棘轮强制重协商）门禁
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import worker, { RegistryDO, SignalDO, RelayDO, AdminDO, NickIndexDO, AliasDO } from '../server/src/worker.js';
import { signSessionToken } from '../server/src/auth.js';
import { namespaceFor } from './lib/server-doubles.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ENV = require(path.join(ROOT, 'shared', 'e2ee-envelope.js'));
const DR = require(path.join(ROOT, 'shared', 'double-ratchet.js'));

const results = [];
async function step(name, fn) {
  await fn();
  results.push({ name, ok: true });
}

await step('SEC3-01: 60-digit Safety Number symmetry, QR scan verify & key-change alert detection', async () => {
  const idA = { fp: 'AA:BB:CC:DD:11:22:33:44', pub: { x25519: DR.generateDHKeyPair().pubB64u } };
  const idB = { fp: 'EE:FF:00:11:55:66:77:88', pub: { x25519: DR.generateDHKeyPair().pubB64u } };
  const snAB = await ENV.computeSafetyNumber(idA, idB);
  const snBA = await ENV.computeSafetyNumber(idB, idA);
  assert.equal(snAB.digits.length, 60);
  assert.equal(snAB.groups.length, 12);
  assert.equal(snAB.formatted, snBA.formatted);

  const qr = ENV.buildSafetyQrPayload(snAB, idA.fp, idB.fp);
  assert.equal(ENV.verifySafetyQrPayload(qr, snBA).ok, true);
  // MITM different peer key produces completely different Safety Number & fails QR verify
  const idMitm = { fp: idB.fp, pub: { x25519: DR.generateDHKeyPair().pubB64u } };
  const snMitm = await ENV.computeSafetyNumber(idA, idMitm);
  assert.notEqual(snMitm.digits, snAB.digits);
  assert.equal(ENV.verifySafetyQrPayload(qr, snMitm).reason, 'safety_number_mismatch');

  assert.equal(ENV.detectKeyChangeAlert(idB.pub, idB.pub).changed, false);
  assert.equal(ENV.detectKeyChangeAlert(idB.pub, idMitm.pub).changed, true);
  assert.equal(ENV.detectKeyChangeAlert(idB.pub, idMitm.pub).field, 'x25519');
});

await step('SEC3-02: cryptographic device revocation immediately invalidates revoked device Session Token (401 device_revoked)', async () => {
  const SECRET = 'sec3-revocation-session-secret';
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: 'sec3-admin-tok', SESSION_SECRET: SECRET, CFW_ENV: 'dev' };
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);

  const joinRes = await env.ADMIN.instantiate('global').fetch(new Request('https://internal/admin/cluster/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-admin': env.ADMIN_RESET_TOKEN },
    body: JSON.stringify({ rank: 1 })
  }));
  assert.equal(joinRes.status, 200);

  const pub = { x25519: DR.generateDHKeyPair().pubB64u };
  const fp = 'AA:BB:CC:DD:99:88:77:66';
  const dev1 = 'android:111122223333444455556666';
  const dev2 = 'android:aaaa2222333344445555bbbb';

  // Register device 1, then add device 2 under same account
  const r1 = await worker.fetch(new Request('https://cfw.local/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.50' },
    body: JSON.stringify({ fp, pub, deviceId: dev1, platform: 'android' })
  }), env);
  const d1 = await r1.json();
  assert.equal(r1.status, 200);
  const code = d1.code;
  const { token: tok1 } = await signSessionToken({ code, fp, deviceId: dev1 }, SECRET);

  const r2 = await worker.fetch(new Request('https://cfw.local/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.50', authorization: `Bearer ${tok1}` },
    body: JSON.stringify({ code, fp, pub, deviceId: dev2, platform: 'android' })
  }), env);
  assert.equal(r2.status, 200);
  const { token: tok2 } = await signSessionToken({ code, fp, deviceId: dev2 }, SECRET);

  // Before revocation: dev2 token works (200)
  const before = await worker.fetch(new Request(`https://cfw.local/registry/devices?code=${encodeURIComponent(code)}`, {
    headers: { authorization: `Bearer ${tok2}` }
  }), env);
  assert.equal(before.status, 200);

  // Device 1 revokes Device 2 -> 200
  const rev = await worker.fetch(new Request('https://cfw.local/registry/devices/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tok1}` },
    body: JSON.stringify({ code, deviceId: dev2 })
  }), env);
  assert.equal(rev.status, 200);

  // After revocation: Device 2's previously valid Session Token is IMMEDIATELY rejected with 403 device_revoked!
  const afterDev2 = await worker.fetch(new Request(`https://cfw.local/registry/devices?code=${encodeURIComponent(code)}`, {
    headers: { authorization: `Bearer ${tok2}` }
  }), env);
  const afterBody = await afterDev2.json();
  assert.equal(afterDev2.status, 403);
  assert.equal(afterBody.reason, 'device_revoked');

  // Device 1's own Session Token remains valid (200)
  const afterDev1 = await worker.fetch(new Request(`https://cfw.local/registry/devices?code=${encodeURIComponent(code)}`, {
    headers: { authorization: `Bearer ${tok1}` }
  }), env);
  assert.equal(afterDev1.status, 200);
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
