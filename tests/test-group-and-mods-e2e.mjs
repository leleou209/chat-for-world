#!/usr/bin/env node
// chat for world · 群聊（梁山会议 + 多主持账本收敛 + 云端密文账本）+ 核心盲扇出 + 双端 Mod 插座 E2E 验收
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { signSessionToken } from '../server/src/auth.js';

const require = createRequire(import.meta.url);
const GP = require('../shared/group-protocol.js');
const MC = require('../shared/mod-client.js');

const ADMIN_TOK = 'grp-e2e-admin-secret';
const SESS_TOK = 'grp-e2e-session-secret';
const ADMIN_H = { 'x-admin-token': ADMIN_TOK };
const tempDirs = [];

function makeEnv({ plugins = 'quota-guard,offline-mailbox,cloud-drive,media-relay,ai-bot,email-gate' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-grp-e2e-'));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_TOK,
    CFW_ENV: 'test',
    CFW_NODE_ID: 'grp-center',
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_PLUGINS: plugins,
    CFW_CORES: '4'
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
  const blobs = new Map();
  env.__LINUX_BLOB_STORE = {
    async put(k, dataB64, meta) { blobs.set(k, { dataB64, meta }); return { ok: true, backend: 'linux-disk' }; },
    async get(k) { return blobs.get(k) || null; },
    async delete(k) { return blobs.delete(k); }
  };
  return { env, blobs };
}

function makeFetchForEnv(env) {
  return async (url, init = {}) => {
    const req = new Request(typeof url === 'string' ? url : url.url, init);
    return await worker.fetch(req, env);
  };
}

async function createUser(env, nick, code) {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const privJwk = kp.privateKey.export({ format: 'jwk' });
  const fp = crypto.createHash('sha256').update(Buffer.from(pubJwk.x, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
  const token = (await signSessionToken({ code, fp }, SESS_TOK)).token;
  return { nick, code, fp, pub: { x25519: pubJwk.x }, privJwk, token };
}

async function main() {
  console.log('=== Group Chat (Liangshan Meeting + Cloud Ledger), Core Blind Fanout & Mod Socket E2E ===');
  const { env, blobs } = makeEnv();
  const fetchImpl = makeFetchForEnv(env);
  const API = 'https://grp.test';

  const alice = await createUser(env, 'Alice', '1000011');
  const bob = await createUser(env, 'Bob', '1000022');
  const carol = await createUser(env, 'Carol', '1000033');
  const dave = await createUser(env, 'Dave', '1000044');
  const eve = await createUser(env, 'Eve', '1000055');
  const frank = await createUser(env, 'Frank', '1000066');

  /* ── 1. Core Blind Fanout (/relay/fanout & /signal/fanout) + /health capabilities & halfTierNotice ── */
  {
    const h = await (await fetchImpl(`${API}/health`)).json();
    assert.equal(h.capabilities.fanout, true);
    assert.equal(h.capabilities.maxFanoutTargets, 100);
    assert.equal(h.halfTierNotice.active, true);
    assert.equal(h.halfTierNotice.badge, 'verified-caution');
    assert.equal(h.halfTierNotice.severity, 'half-tier');

    // Unauthenticated fanout -> 401
    const unauth = await fetchImpl(`${API}/relay/fanout`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: alice.fp, targets: [bob.code], data: { t: 'x' } })
    });
    assert.equal(unauth.status, 401);

    // Oversized > 64KB -> 413
    const huge = await fetchImpl(`${API}/relay/fanout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}` },
      body: JSON.stringify({ from: alice.fp, targets: [bob.code], data: { pad: 'x'.repeat(70000) } })
    });
    assert.equal(huge.status, 413);

    // Authenticated multi-target signal fanout (offline queued in SignalDO)
    const sigFan = await MC.sendFanout(API, 'signal', {
      sessionToken: alice.token,
      from: alice.fp,
      targets: [bob.code, carol.code, bob.code], // includes duplicate to verify server dedup!
      data: { t: 'ctl', payload: 'cipher-ctl' },
      fetchImpl
    });
    assert.equal(sigFan.ok, true);
    assert.equal(sigFan.totalTargets, 2, 'duplicate targets must be deduplicated');
    console.log('PASS  [1/5] Core Blind Fanout (/relay/fanout & /signal/fanout) auth, 64KB cap, dedup & halfTierNotice');
  }

  /* ── 2. Immutable groupId, Roles (1 Owner, <=3 Admins, Unlimited Hosts), PGP Non-Friend Interop & Tamper Proof ── */
  let group = GP.createGroupRecord({
    name: '梁山聚义厅',
    announcement: '开会同步账本',
    ownerFp: alice.fp,
    ownerCode: alice.code,
    ownerNick: alice.nick,
    ownerPub: alice.pub,
    ledgerMode: 'cloud',
    ledgerToken: GP.generateLedgerToken()
  });
  assert.ok(group.groupId.startsWith('grp_'));

  // Add 5 members & verify MAX_ADMINS = 3 hard limit + unlimited hosts
  for (const u of [bob, carol, dave, eve, frank]) {
    const res = GP.addGroupMember(group, alice.fp, { fp: u.fp, code: u.code, nick: u.nick, pub: u.pub });
    assert.equal(res.ok, true);
    group = res.group;
  }
  for (const adm of [bob, carol, dave]) {
    const r = GP.setGroupAdmin(group, alice.fp, adm.fp, true);
    assert.equal(r.ok, true);
    group = r.group;
  }
  const adm4 = GP.setGroupAdmin(group, alice.fp, eve.fp, true);
  assert.equal(adm4.ok, false);
  assert.equal(adm4.error, 'max_admins_reached');

  // Unlimited hosts: make Eve & Frank hosts too
  group = GP.setGroupHost(group, alice.fp, eve.fp, true).group;
  group = GP.setGroupHost(group, alice.fp, frank.fp, true).group;
  assert.equal(GP.listAllHostFps(group).length, 6, 'owner + 3 admins + 2 hosts = 6 hosts');

  // Non-friend interop: Bob seals 1 message ONCE; Carol (never 1v1 friends with Bob!) opens via group.roster[bob.fp].pub!
  const sealed1 = await GP.sealGroupPayload({
    groupId: group.groupId,
    authorFp: bob.fp,
    myPrivJwk: bob.privJwk,
    recipients: GP.listRecipientMembers(group),
    plaintextObj: { text: '大家好，我是 Bob！', from: bob.nick }
  });
  const openedByCarol = await GP.openGroupPayload({
    envelope: sealed1,
    myFp: carol.fp,
    myPrivJwk: carol.privJwk,
    authorPub: group.roster[bob.fp].pub
  });
  assert.equal(openedByCarol.ok, true);
  assert.equal(openedByCarol.payload.text, '大家好，我是 Bob！');

  // Rogue host tampers ciphertext -> MUST fail AES-GCM auth!
  const tampered = { ...sealed1, cipher: sealed1.cipher.slice(0, -4) + 'AAAA' };
  const badOpen = await GP.openGroupPayload({
    envelope: tampered,
    myFp: carol.fp,
    myPrivJwk: carol.privJwk,
    authorPub: group.roster[bob.fp].pub
  });
  assert.equal(badOpen.ok, false);
  console.log('PASS  [2/5] Immutable groupId, <=3 Admins / unlimited Hosts, PGP non-friend interop & tamper rejection');

  /* ── 3. Liangshan Meeting Quiet Lock + Multi-Host Ledger Convergence & 3s Anti-Storm Cooldown ── */
  {
    const meetingGroup = { ...group, ledgerMode: 'meeting' };
    // 0 hosts online -> quiet mode!
    const quiet = GP.computeMeetingState(meetingGroup, { onlineFps: new Set(), cloudLedgerAvailable: false, myFp: '' });
    assert.equal(quiet.active, false);
    assert.equal(quiet.mode, 'quiet');
    assert.equal(quiet.canSend, false);

    // 3 hosts online (alice owner + carol admin self + eve host) -> active meeting!
    const active = GP.computeMeetingState(meetingGroup, { onlineFps: new Set([alice.fp, eve.fp]), cloudLedgerAvailable: false, myFp: carol.fp });
    assert.equal(active.active, true);
    assert.equal(active.mode, 'meeting');
    assert.equal(active.onlineHosts.length, 3);

    // Multi-host convergence: Host A has [m1, m2], Host B has [m2, m3] -> both converge to [m1, m2, m3]
    const sealed2 = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: alice.fp, myPrivJwk: alice.privJwk,
      recipients: GP.listRecipientMembers(group), plaintextObj: { text: '议题二', from: alice.nick }, ts: sealed1.ts + 10
    });
    const sealed3 = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: eve.fp, myPrivJwk: eve.privJwk,
      recipients: GP.listRecipientMembers(group), plaintextObj: { text: '议题三', from: eve.nick }, ts: sealed1.ts + 20
    });
    const hostAEvents = [sealed1, sealed2];
    const hostBEvents = [sealed2, sealed3];
    const missingAtA = GP.computeMissingMids(hostAEvents, GP.buildLedgerDigest(hostBEvents).mids);
    assert.deepEqual(missingAtA, [sealed3.mid]);
    const patchForA = GP.selectEventsByMids(hostBEvents, missingAtA);
    const mergedA = GP.mergeLedgerEvents(hostAEvents, patchForA);
    assert.equal(mergedA.addedCount, 1);
    assert.equal(mergedA.merged.length, 3);

    const sched = GP.createHostSyncScheduler(3000);
    assert.equal(sched.canSync(group.groupId, eve.fp, 10000), true);
    sched.markSynced(group.groupId, eve.fp, 10000);
    assert.equal(sched.canSync(group.groupId, eve.fp, 11000), false, '3s cooldown blocks sync storm');
    assert.equal(sched.canSync(group.groupId, eve.fp, 13500), true);
    console.log('PASS  [3/5] Liangshan Meeting quiet-lock, multi-host diff convergence & 3s anti-storm cooldown');
  }

  /* ── 4. Cloud Group Ledger (offline-mailbox) + Zero-Plaintext + Kick Token Rotation ── */
  {
    const oldToken = group.ledgerToken;
    const initRes = await MC.groupLedgerInit(API, alice.token, { groupId: group.groupId, ledgerToken: oldToken }, { fetchImpl });
    assert.equal(initRes.ok, true);

    // Reject plaintext attempt
    const plainRes = await fetchImpl(`${API}/plugins/offline-mailbox/group/append`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${alice.token}`, 'x-group-token': oldToken },
      body: JSON.stringify({ groupId: group.groupId, eventId: 'bad1', cipher: 'x', plaintext: 'LEAK' })
    });
    assert.equal(plainRes.status, 400);

    // Append sealed1 -> offline Carol pulls via x-group-token header!
    const app1 = await MC.groupLedgerAppend(API, bob.token, oldToken, {
      groupId: group.groupId, eventId: sealed1.mid, authorFp: sealed1.authorFp,
      ts: sealed1.ts, kind: sealed1.kind, cipher: sealed1.cipher, iv: sealed1.iv, heads: sealed1.heads
    }, { fetchImpl });
    assert.equal(app1.ok, true);
    assert.equal(app1.seq, 1);

    const pullCarol = await MC.groupLedgerPull(API, carol.token, oldToken, { groupId: group.groupId, after: 0 }, { fetchImpl });
    assert.equal(pullCarol.ok, true);
    assert.equal(pullCarol.items.length, 1);
    assert.equal(pullCarol.items[0].eventId, sealed1.mid);

    // Alice kicks Frank -> rotates ledgerToken on cloud ledger -> Frank gets 403 with old token!
    const kicked = GP.removeGroupMember(group, alice.fp, frank.fp);
    assert.equal(kicked.ok, true);
    group = kicked.group;
    assert.notEqual(group.ledgerToken, oldToken);
    const rot = await MC.groupLedgerRotateToken(API, alice.token, {
      groupId: group.groupId, oldToken, newToken: group.ledgerToken
    }, { fetchImpl });
    assert.equal(rot.ok, true);

    const frankDenied = await MC.groupLedgerPull(API, frank.token, oldToken, { groupId: group.groupId, after: 0 }, { fetchImpl });
    assert.equal(frankDenied.ok, false);
    assert.equal(frankDenied.status, 403);

    // Post-kick sealed message excludes Frank's key head!
    const afterKick = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: alice.fp, myPrivJwk: alice.privJwk,
      recipients: GP.listRecipientMembers(group), plaintextObj: { text: '踢人后的秘密消息', from: alice.nick }
    });
    const frankOpen = await GP.openGroupPayload({
      envelope: afterKick, myFp: frank.fp, myPrivJwk: frank.privJwk, authorPub: alice.pub
    });
    assert.equal(frankOpen.ok, false);
    assert.equal(frankOpen.reason, 'not-a-recipient');
    console.log('PASS  [4/5] Cloud Group Ledger (zero-plaintext, pull, kick token rotation 403 & recipient exclusion)');
  }

  /* ── 5. Unified Mod Client Socket (Registration Gates, Cloud Drive E2EE, Media Relay Burn, AI Bot) ── */
  {
    // Enable inviteOnly + email-gate allowlist, then verify inspectRegistrationRequirements detects BOTH!
    await fetchImpl(`${API}/admin/mods/toggle`, {
      method: 'POST', headers: { ...ADMIN_H, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'quota-guard', enabled: true, config: { inviteOnly: true, inviteCodes: ['GRP-VIP'] } })
    });
    await fetchImpl(`${API}/admin/mods/toggle`, {
      method: 'POST', headers: { ...ADMIN_H, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'email-gate', enabled: true, config: { mode: 'allowlist', hashOnly: true, allowedDomains: ['cfw.org'] } })
    });
    const reqs = await MC.inspectRegistrationRequirements(API, { fetchImpl });
    assert.equal(reqs.inviteOnly, true);
    assert.equal(reqs.emailGate.mode, 'allowlist');
    assert.equal(reqs.emailGate.hashOnly, true);

    // Cloud Drive client-side AES-256-GCM upload -> server stores ONLY ciphertext -> Carol decrypts exact bytes!
    const rawFile = new TextEncoder().encode('TOP_SECRET_GROUP_DESIGN_DOC_2026');
    const up = await MC.uploadEncryptedDriveFile(API, alice.token, {
      roomId: group.groupId, name: 'spec.txt', mime: 'text/plain', arrayBuffer: rawFile.buffer
    }, { fetchImpl });
    assert.equal(up.ok, true);
    const storedBlob = blobs.get(`cloud-drive/${up.file.fileId}`);
    assert.ok(storedBlob && !storedBlob.dataB64.includes('TOP_SECRET'), 'cloud-drive blob must NEVER contain plaintext');
    const dl = await MC.downloadEncryptedDriveFile(API, carol.token, {
      fileId: up.file.fileId, keyB64: up.keyB64, ivB64: up.ivB64
    }, { fetchImpl });
    assert.equal(dl.ok, true);
    assert.equal(new TextDecoder().decode(dl.bytes), 'TOP_SECRET_GROUP_DESIGN_DOC_2026');

    // Media Relay burn-on-fetch encrypted voice clip
    const rawAudio = new TextEncoder().encode('OPUS_VOICE_BYTES_SECRET');
    const clip = await MC.uploadBurnMediaClip(API, alice.token, {
      kind: 'audio', toCode: carol.code, arrayBuffer: rawAudio.buffer, durationMs: 2500, burnOnFetch: true
    }, { fetchImpl });
    assert.equal(clip.ok, true);
    const f1 = await MC.fetchBurnMediaClip(API, carol.token, { clipId: clip.clipId, keyB64: clip.keyB64, ivB64: clip.ivB64 }, { fetchImpl });
    assert.equal(f1.ok, true);
    assert.equal(new TextDecoder().decode(f1.bytes), 'OPUS_VOICE_BYTES_SECRET');
    const f2 = await MC.fetchBurnMediaClip(API, carol.token, { clipId: clip.clipId, keyB64: clip.keyB64, ivB64: clip.ivB64 }, { fetchImpl });
    assert.equal(f2.ok, false);
    assert.equal(f2.status, 404, 'burn-on-fetch clip must vanish after first fetch');

    // AI Bot explicit @bot check
    const passiveGroup = await MC.askBot(API, alice.token, { mode: 'group', prompt: '普通聊天不艾特', senderNick: alice.nick }, { fetchImpl });
    assert.equal(passiveGroup.ok, false);
    const explicitBot = await MC.askBot(API, alice.token, { mode: 'group', prompt: '@bot 测试群助手', senderNick: alice.nick }, { fetchImpl });
    assert.equal(explicitBot.ok, true);
    assert.ok(explicitBot.reply.length > 0);
    console.log('PASS  [5/5] Mod Client Socket (dynamic reg gates, Cloud Drive AES-GCM, Burn Media 404, explicit @Bot)');
  }

  console.log('\nALL 5/5 GROUP CHAT & MOD SOCKET E2E TESTS PASSED!');
}

try {
  await main();
} finally {
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
