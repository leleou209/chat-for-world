// chat for world · SEC2 1v1 Double Ratchet 全链路集成 + 老端降级 + 群聊 Sender Keys 前向轮换与踢人纪元隔离门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DR = require(path.join(ROOT, 'shared', 'double-ratchet.js'));
const ENV = require(path.join(ROOT, 'shared', 'e2ee-envelope.js'));
const GP = require(path.join(ROOT, 'shared', 'group-protocol.js'));

const results = [];
async function step(name, fn) {
  await fn();
  results.push({ name, ok: true });
}

await step('SEC2-01: 1v1 Double Ratchet SessionManager (aad=3) X3DH handshake, multi-turn & snapshot persistence', async () => {
  const aliceIk = DR.generateDHKeyPair();
  const bobIk = DR.generateDHKeyPair();
  let aliceSaved = null;
  const aliceMgr = DR.createRatchetSessionManager({
    myIkPriv: aliceIk.priv,
    myIkPub: aliceIk.pub,
    onPersist: snap => { aliceSaved = snap; }
  });
  const bobMgr = DR.createRatchetSessionManager({
    myIkPriv: bobIk.priv,
    myIkPub: bobIk.pub
  });
  const bobPubBundle = bobMgr.ensureLocalPrekeys(4);
  assert.ok(bobPubBundle && bobPubBundle.spk && bobPubBundle.opks.length === 4);

  // Alice establishes outbound DR session using Bob's server-hosted bundle
  await aliceMgr.establishOutbound('fp_bob', {
    ikPub: bobIk.pubB64u,
    spk: bobPubBundle.spk,
    opk: bobPubBundle.opks[0]
  });

  // First message carries x3dh init header in aad=3 envelope
  const out1 = await aliceMgr.encryptForPeer('fp_bob', { t: 'msg', text: 'hello PFS!' }, 'fp_alice->fp_bob');
  const env1 = ENV.buildRatchetEnvelope(out1.packet, { meFp: 'fp_alice', fp: 'fp_bob', x3dh: out1.x3dh });
  assert.equal(ENV.isRatchetEnvelope(env1), true);
  assert.equal(env1.aad, 3);
  assert.ok(env1.x3dh && env1.x3dh.opkId === bobPubBundle.opks[0].id);

  // Bob decrypts initial envelope and replies -> triggers DH step
  const dec1 = await bobMgr.decryptFromPeer('fp_alice', env1.dr, env1.x3dh, 'fp_alice->fp_bob');
  assert.equal(JSON.parse(dec1.text).text, 'hello PFS!');
  const out2 = await bobMgr.encryptForPeer('fp_alice', { t: 'msg', text: 'welcome PCS!' }, 'fp_bob->fp_alice');
  const dec2 = await aliceMgr.decryptFromPeer('fp_bob', out2.packet, null, 'fp_bob->fp_alice');
  assert.equal(JSON.parse(dec2.text).text, 'welcome PCS!');

  // Restore Alice from persisted snapshot & forceRotateAll (used on device revocation)
  assert.ok(aliceSaved && aliceSaved.sessions.fp_bob);
  const aliceRestored = DR.createRatchetSessionManager({ myIkPriv: aliceIk.priv, myIkPub: aliceIk.pub });
  aliceRestored.importSnapshot(aliceSaved);
  assert.equal(aliceRestored.forceRotateAll(), 1);
  const out3 = await aliceRestored.encryptForPeer('fp_bob', { t: 'msg', text: 'rotated' }, 'fp_alice->fp_bob');
  const dec3 = await bobMgr.decryptFromPeer('fp_alice', out3.packet, null, 'fp_alice->fp_bob');
  assert.equal(JSON.parse(dec3.text).text, 'rotated');

  // Legacy v1/v2 envelopes cleanly identified as non-ratchet (fallback compat)
  assert.equal(ENV.isRatchetEnvelope({ aad: 1, k: 'dm', iv: 'a', ct: 'b' }), false);
  assert.equal(ENV.isRatchetEnvelope({ aad: 2, k: 'dm', pq: 'x', iv: 'a', ct: 'b' }), false);
});

await step('SEC2-02: Group Sender Keys forward secrecy, out-of-order delivery, replay rejection & kick epoch isolation', async () => {
  let g = GP.createGroupRecord({ name: 'Sec Group', ownerFp: 'fp_owner', ownerCode: '1000001', ownerNick: 'Owner' });
  g = GP.addGroupMember(g, 'fp_owner', { fp: 'fp_alice', code: '1000002', nick: 'Alice' }).group;
  g = GP.addGroupMember(g, 'fp_owner', { fp: 'fp_mallory', code: '1000003', nick: 'Mallory' }).group;

  // Epoch 1: Owner creates Sender Key and distributes to Alice & Mallory
  const skOwnerE1 = GP.initSenderKeyState(g.groupId, 'fp_owner', 1);
  const distE1 = GP.exportSenderKeyDistribution(skOwnerE1);
  const rxAliceE1 = GP.importSenderKeyDistribution(distE1);
  const rxMalloryE1 = GP.importSenderKeyDistribution(distE1);

  const m0 = await GP.ratchetSenderKeyEncrypt(skOwnerE1, { text: 'epoch1-msg0' });
  const m1 = await GP.ratchetSenderKeyEncrypt(skOwnerE1, { text: 'epoch1-msg1' });
  // Out-of-order: Alice receives m1 before m0
  assert.equal((await GP.ratchetSenderKeyDecrypt(rxAliceE1, m1)).payload.text, 'epoch1-msg1');
  assert.equal((await GP.ratchetSenderKeyDecrypt(rxAliceE1, m0)).payload.text, 'epoch1-msg0');
  // Replay & PFS check: Alice CANNOT decrypt m0 a second time
  await assert.rejects(() => GP.ratchetSenderKeyDecrypt(rxAliceE1, m0));
  assert.equal((await GP.ratchetSenderKeyDecrypt(rxMalloryE1, m0)).payload.text, 'epoch1-msg0');

  // Kick Mallory -> group.senderKeyEpoch auto-increments to 2!
  const kicked = GP.removeGroupMember(g, 'fp_owner', 'fp_mallory');
  assert.equal(kicked.ok, true);
  assert.equal(kicked.senderKeyEpoch, 2);

  // Epoch 2: Owner creates fresh Sender Key and distributes ONLY to remaining member Alice
  const skOwnerE2 = GP.initSenderKeyState(g.groupId, 'fp_owner', kicked.senderKeyEpoch);
  const rxAliceE2 = GP.importSenderKeyDistribution(GP.exportSenderKeyDistribution(skOwnerE2));
  const secretE2 = await GP.ratchetSenderKeyEncrypt(skOwnerE2, { text: 'post-kick-secret' });

  // Alice decrypts epoch-2 message; kicked Mallory (holding epoch-1 key) is REJECTED!
  assert.equal((await GP.ratchetSenderKeyDecrypt(rxAliceE2, secretE2)).payload.text, 'post-kick-secret');
  await assert.rejects(() => GP.ratchetSenderKeyDecrypt(rxMalloryE1, secretE2));
});

await step('SEC2-03: desktop & mobile net.js wire /registry/prekeys upload & peer fetch', async () => {
  const deskNet = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'net.js'), 'utf8');
  const mobNet = fs.readFileSync(path.join(ROOT, 'mobile', 'net.js'), 'utf8');
  assert.ok(deskNet.includes('/registry/prekeys') && deskNet.includes('fetchPeerPrekeys'));
  assert.ok(mobNet.includes('/registry/prekeys') && mobNet.includes('fetchPeerPrekeys'));
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
