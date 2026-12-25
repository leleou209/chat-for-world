// chat for world · SEC1 X3DH + Double Ratchet（PFS/PCS/乱序/防重放）+ 服务端 /registry/prekeys 原子消费门禁
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import worker, { RegistryDO, SignalDO, RelayDO, AdminDO, NickIndexDO, AliasDO } from '../server/src/worker.js';
import { signSessionToken } from '../server/src/auth.js';
import { namespaceFor } from './lib/server-doubles.mjs';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DR = require(path.join(ROOT, 'shared', 'double-ratchet.js'));
const MLKEM = require(path.join(ROOT, 'shared', 'ml-kem-768.js'));

const results = [];
async function step(name, fn) {
  await fn();
  results.push({ name, ok: true });
}

await step('SEC1-01: X3DH + ML-KEM-768 hybrid root key derivation parity', async () => {
  const aliceIk = DR.generateDHKeyPair();
  const aliceEk = DR.generateDHKeyPair();
  const bobIk = DR.generateDHKeyPair();
  const bobSpk = DR.generateDHKeyPair();
  const bobOpk = DR.generateDHKeyPair();
  const bobPq = MLKEM.keygen();
  const encap = MLKEM.encaps(bobPq.ek);
  const decapSs = MLKEM.decaps(bobPq.dk, encap.ct);

  const rkA = await DR.deriveX3dhSharedSecret('initiator', {
    ikPriv: aliceIk.priv,
    ekPriv: aliceEk.priv,
    peerIkPub: bobIk.pub,
    peerSpkPub: bobSpk.pub,
    peerOpkPub: bobOpk.pub,
    pqSecret: encap.ss
  });
  const rkB = await DR.deriveX3dhSharedSecret('responder', {
    ikPriv: bobIk.priv,
    spkPriv: bobSpk.priv,
    opkPriv: bobOpk.priv,
    peerIkPub: aliceIk.pub,
    peerEkPub: aliceEk.pub,
    pqSecret: decapSs
  });
  assert.equal(DR.toB64u(rkA), DR.toB64u(rkB));
});

await step('SEC1-02: alternating dialogue, 25-msg burst, out-of-order delivery, replay & tamper rejection', async () => {
  const bobSpk = DR.generateDHKeyPair();
  const rootKey = new Uint8Array(32).fill(7);
  const alice = await DR.initInitiatorSession(rootKey, bobSpk.pub);
  const bob = DR.initResponderSession(rootKey, bobSpk);
  const ad = 'alice<->bob';

  // Burst 25 messages from Alice; deliver out of order
  const burst = [];
  for (let i = 0; i < 25; i++) {
    burst.push(await DR.ratchetEncrypt(alice, `msg-${i}`, ad));
  }
  // Deliver msg-24 first, then reverse order
  const d24 = await DR.ratchetDecrypt(bob, burst[24], ad);
  assert.equal(d24.text, 'msg-24');
  for (let i = 0; i < 24; i++) {
    const d = await DR.ratchetDecrypt(bob, burst[i], ad);
    assert.equal(d.text, `msg-${i}`);
  }
  // Replay of already-decrypted packet MUST fail
  await assert.rejects(() => DR.ratchetDecrypt(bob, burst[5], ad));

  // Bob replies -> triggers DH ratchet step!
  const reply1 = await DR.ratchetEncrypt(bob, 'bob-reply-1', ad);
  // Tampered AAD MUST fail
  await assert.rejects(() => DR.ratchetDecrypt(alice, reply1, 'wrong-ad'));
  const decReply1 = await DR.ratchetDecrypt(alice, reply1, ad);
  assert.equal(decReply1.text, 'bob-reply-1');

  // Serialization round-trip preserves working session
  const aliceRestored = DR.deserializeSession(DR.serializeSession(alice));
  const bobRestored = DR.deserializeSession(DR.serializeSession(bob));
  const ping = await DR.ratchetEncrypt(aliceRestored, 'after-restart', ad);
  assert.equal((await DR.ratchetDecrypt(bobRestored, ping, ad)).text, 'after-restart');
});

await step('SEC1-03: mathematical PFS (post-state cannot decrypt past) & PCS (heals after DH turn)', async () => {
  const bobSpk = DR.generateDHKeyPair();
  const rootKey = new Uint8Array(32).fill(11);
  const alice = await DR.initInitiatorSession(rootKey, bobSpk.pub);
  const bob = DR.initResponderSession(rootKey, bobSpk);

  const p0 = await DR.ratchetEncrypt(alice, 'secret-0', 'ad');
  const p1 = await DR.ratchetEncrypt(alice, 'secret-1', 'ad');
  assert.equal((await DR.ratchetDecrypt(bob, p0, 'ad')).text, 'secret-0');
  assert.equal((await DR.ratchetDecrypt(bob, p1, 'ad')).text, 'secret-1');

  // PFS: snapshot Bob's state AFTER decrypting p0 & p1; attacker cannot decrypt p0 again!
  const stolenBob = DR.deserializeSession(DR.serializeSession(bob));
  await assert.rejects(() => DR.ratchetDecrypt(stolenBob, p0, 'ad'));

  // PCS (Signal Spec §3.3): attacker steals BOTH Alice and Bob states at this moment.
  // After one full DH turn where Bob generates a fresh DHs'' unknown to attacker, the session heals!
  const stolenAlice = DR.deserializeSession(DR.serializeSession(alice));
  const mBob = await DR.ratchetEncrypt(bob, 'turn-1', 'ad');
  assert.equal((await DR.ratchetDecrypt(alice, mBob, 'ad')).text, 'turn-1');
  const mAliceTurn = await DR.ratchetEncrypt(alice, 'turn-2', 'ad');
  assert.equal((await DR.ratchetDecrypt(bob, mAliceTurn, 'ad')).text, 'turn-2');
  // Now Bob's DHs has rotated to a brand-new ephemeral key pair unknown to stolenAlice / stolenBob!
  const mBobHealed = await DR.ratchetEncrypt(bob, 'post-compromise-secret', 'ad');
  assert.equal((await DR.ratchetDecrypt(alice, mBobHealed, 'ad')).text, 'post-compromise-secret');
  // Neither stolen state can decrypt the healed ciphertext!
  await assert.rejects(() => DR.ratchetDecrypt(stolenAlice, mBobHealed, 'ad'));
  await assert.rejects(() => DR.ratchetDecrypt(stolenBob, mBobHealed, 'ad'));

  // forceDhStep triggers immediate ephemeral DH rotation (used on device revocation)
  const prevDh = DR.toB64u(alice.DHs.pub);
  DR.forceDhStep(alice);
  const rotated = await DR.ratchetEncrypt(alice, 'after-device-revoke', 'ad');
  assert.notEqual(rotated.header.dh, prevDh);
  assert.equal((await DR.ratchetDecrypt(bob, rotated, 'ad')).text, 'after-device-revoke');
});

await step('SEC1-04: server POST/GET /registry/prekeys auth, spoofing block & atomic OPK consumption', async () => {
  const SECRET = 'sec1-prekeys-session-secret';
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: 'sec1-admin-tok', SESSION_SECRET: SECRET, CFW_ENV: 'dev' };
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
  // Register Alice & Bob via /registry/identity
  const reg = async (fp, hexId) => {
    const devId = 'android:' + hexId;
    const r = await worker.fetch(new Request('https://cfw.local/registry/identity', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.10' },
      body: JSON.stringify({ fp, pub: { x25519: DR.generateDHKeyPair().pubB64u }, deviceId: devId, platform: 'android' })
    }), env);
    const d = await r.json();
    assert.equal(r.status, 200, JSON.stringify(d));
    const { token } = await signSessionToken({ code: d.code, fp, deviceId: devId }, SECRET);
    return { code: d.code, fp, token };
  };
  const alice = await reg('AA:BB:CC:DD:11:22:33:44', 'aa00112233445566778899aa');
  const bob = await reg('EE:FF:00:11:55:66:77:88', 'bb00112233445566778899bb');
  const bobBundle = DR.generatePreKeyBundle(2);

  // Unauthenticated upload -> 401
  const r401 = await worker.fetch(new Request('https://cfw.local/registry/prekeys', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: bob.code, ...bobBundle.publicBundle })
  }), env);
  assert.equal(r401.status, 401);

  // Alice trying to overwrite Bob's prekeys -> 403
  const r403 = await worker.fetch(new Request('https://cfw.local/registry/prekeys', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
    body: JSON.stringify({ code: bob.code, ...bobBundle.publicBundle })
  }), env);
  assert.equal(r403.status, 403);

  // Bob uploads 2 OPKs -> 200
  const rUp = await worker.fetch(new Request('https://cfw.local/registry/prekeys', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${bob.token}` },
    body: JSON.stringify({ code: bob.code, ...bobBundle.publicBundle })
  }), env);
  const upData = await rUp.json();
  assert.equal(rUp.status, 200);
  assert.equal(upData.opkCount, 2);

  // Alice fetches Bob's prekeys 3 times: pops OPK1, pops OPK2, then degrades cleanly to opk=null
  const fetchPk = async () => {
    const r = await worker.fetch(new Request(`https://cfw.local/registry/prekeys?code=${encodeURIComponent(bob.code)}`, {
      headers: { authorization: `Bearer ${alice.token}` }
    }), env);
    assert.equal(r.status, 200);
    return await r.json();
  };
  const f1 = await fetchPk();
  const f2 = await fetchPk();
  const f3 = await fetchPk();
  assert.ok(f1.opk && f2.opk && f1.opk.id !== f2.opk.id, 'OPKs must be consumed atomically without reuse');
  assert.equal(f1.remainingOpks, 1);
  assert.equal(f2.remainingOpks, 0);
  assert.equal(f3.opk, null);
  assert.equal(f3.spk.pub, bobBundle.publicBundle.spk.pub);
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
