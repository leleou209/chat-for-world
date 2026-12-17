#!/usr/bin/env node
// chat for world · 群聊（梁山会议 + 多主持账本收敛 + 云端密文账本）+ 核心盲扇出 + 双端 Mod 插座 E2E 验收
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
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
const MD = require('../shared/markdown-lite.js');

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
    console.log('PASS  [1/6] Core Blind Fanout (/relay/fanout & /signal/fanout) auth, 64KB cap, dedup & halfTierNotice');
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
  console.log('PASS  [2/6] Immutable groupId, <=3 Admins / unlimited Hosts, PGP non-friend interop & tamper rejection');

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
    console.log('PASS  [3/6] Liangshan Meeting quiet-lock, multi-host diff convergence & 3s anti-storm cooldown');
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
    console.log('PASS  [4/6] Cloud Group Ledger (zero-plaintext, pull, kick token rotation 403 & recipient exclusion)');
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
    console.log('PASS  [5/6] Mod Client Socket (dynamic reg gates, Cloud Drive AES-GCM, Burn Media 404, explicit @Bot)');
  }

  /* ── 6. T3-01 Pinned Group Announcement, History, Welcome Text, Auth & E2E Sync ── */
  {
    const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const oldToken = group.ledgerToken;

    // 6a. Non-admin (Eve is only a host, not owner/admin) MUST NOT create group-announcement
    const eveForbidden = GP.createGroupAnnouncementEvent(group, eve.fp, {
      text: '越权公告',
      welcomeText: '越权欢迎语',
      pinned: true
    });
    assert.equal(eveForbidden.ok, false);
    assert.equal(eveForbidden.error, 'forbidden');

    // 6b. Owner (Alice) creates pinned announcement + welcomeText
    const ann1Res = GP.createGroupAnnouncementEvent(group, alice.fp, {
      text: '今晚 20:00 召开版本评审会',
      welcomeText: '欢迎新成员加入！请先查看顶部置顶公告。',
      pinned: true,
      authorCode: alice.code,
      authorNick: alice.nick
    });
    assert.equal(ann1Res.ok, true);
    assert.equal(ann1Res.event.t, 'group-announcement');
    assert.ok(ann1Res.event.id.startsWith('ann_'));
    assert.equal(ann1Res.event.authorCode, alice.code);
    assert.equal(ann1Res.event.pinned, true);
    assert.equal(ann1Res.event.welcomeText, '欢迎新成员加入！请先查看顶部置顶公告。');
    assert.ok(ann1Res.event.updatedAt > 0);
    group = ann1Res.group;

    // Bootstrap Carol's local group copy via g-meta snapshot (simulates new member join)
    const metaSnap = GP.buildMetaSnapshot(group);
    assert.equal(metaSnap.announcementId, ann1Res.event.id);
    assert.equal(metaSnap.welcomeText, '欢迎新成员加入！请先查看顶部置顶公告。');
    assert.ok(Array.isArray(metaSnap.announcementHistory) && metaSnap.announcementHistory.length >= 2);
    const carolBoot = GP.applyGroupMeta(null, metaSnap, alice.fp, carol.fp);
    assert.equal(carolBoot.applied, true);
    let carolGroup = carolBoot.group;
    assert.equal(carolGroup.announcementId, ann1Res.event.id);
    assert.equal(carolGroup.welcomeText, '欢迎新成员加入！请先查看顶部置顶公告。');

    // 6c. Forged group-announcement frame from non-admin (Eve) MUST be rejected on receiver
    const forgedByEve = {
      t: 'group-announcement',
      gid: group.groupId,
      id: 'ann_forged_1',
      text: '假冒群公告',
      authorCode: alice.code,
      authorFp: alice.fp,
      updatedAt: Date.now() + 5000,
      pinned: true
    };
    assert.equal(GP.applyGroupAnnouncement(carolGroup, forgedByEve, eve.fp).applied, false);
    assert.equal(GP.applyGroupAnnouncement(carolGroup, { ...forgedByEve, authorFp: eve.fp }, eve.fp).reason, 'unauthorized_sender');

    // 6d. Admin (Bob) issues a new encrypted group-announcement over Cloud Ledger -> Carol pulls & applies
    const ann2Res = GP.createGroupAnnouncementEvent(group, bob.fp, {
      text: '会议材料已归档至加密云盘',
      pinned: true,
      authorCode: bob.code,
      authorNick: bob.nick
    });
    assert.equal(ann2Res.ok, true);
    group = ann2Res.group;

    const sealedAnn = await GP.sealGroupPayload({
      groupId: group.groupId,
      authorFp: bob.fp,
      myPrivJwk: bob.privJwk,
      recipients: GP.listRecipientMembers(group),
      plaintextObj: ann2Res.event,
      kind: 'group-announcement',
      mid: ann2Res.event.id,
      ts: ann2Res.event.updatedAt
    });
    const appAnn = await MC.groupLedgerAppend(API, bob.token, oldToken, {
      groupId: group.groupId,
      eventId: sealedAnn.mid,
      authorFp: sealedAnn.authorFp,
      ts: sealedAnn.ts,
      kind: sealedAnn.kind,
      cipher: sealedAnn.cipher,
      iv: sealedAnn.iv,
      heads: sealedAnn.heads
    }, { fetchImpl });
    assert.equal(appAnn.ok, true);

    const pullAnn = await MC.groupLedgerPull(API, carol.token, oldToken, { groupId: group.groupId, after: 1 }, { fetchImpl });
    assert.equal(pullAnn.ok, true);
    const pulledEnv = pullAnn.items.find(it => it.eventId === sealedAnn.mid);
    assert.ok(pulledEnv, 'group-announcement sealed envelope must sync via cloud ledger');
    assert.equal(JSON.stringify(pulledEnv).includes('会议材料已归档'), false, 'cloud ledger must store zero plaintext');

    const openedAnn = await GP.openGroupPayload({
      envelope: { v: 1, gid: group.groupId, mid: pulledEnv.eventId, authorFp: pulledEnv.authorFp, ts: pulledEnv.ts, kind: pulledEnv.kind, cipher: pulledEnv.cipher, iv: pulledEnv.iv, heads: pulledEnv.heads },
      myFp: carol.fp,
      myPrivJwk: carol.privJwk,
      authorPub: carolGroup.roster[bob.fp].pub
    });
    assert.equal(openedAnn.ok, true);
    const appliedAnn = GP.applyGroupAnnouncement(carolGroup, openedAnn.payload, pulledEnv.authorFp);
    assert.equal(appliedAnn.applied, true);
    assert.equal(appliedAnn.isNewAnnouncement, true);
    carolGroup = appliedAnn.group;
    assert.equal(carolGroup.announcement, '会议材料已归档至加密云盘');
    assert.equal(carolGroup.announcementId, ann2Res.event.id);
    assert.ok(carolGroup.announcementHistory.length >= 2);
    assert.equal(carolGroup.announcementHistory[0].id, ann2Res.event.id);
    assert.equal(carolGroup.announcementHistory[1].id, ann1Res.event.id);

    // Duplicate & stale rejection
    assert.equal(GP.applyGroupAnnouncement(carolGroup, openedAnn.payload, pulledEnv.authorFp).reason, 'duplicate_announcement');
    assert.equal(GP.applyGroupAnnouncement(carolGroup, ann1Res.event, alice.fp).reason, 'stale_announcement');

    // 6e. Desktop & Mobile UI wiring parity checks
    const deskHtml = fs.readFileSync(path.join(ROOT, 'client/renderer/index.html'), 'utf8');
    const deskJs = fs.readFileSync(path.join(ROOT, 'client/renderer/js/app.js'), 'utf8');
    const mobJs = fs.readFileSync(path.join(ROOT, 'mobile/app.js'), 'utf8');
    const mobDetailVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ChatDetailPane.vue'), 'utf8');
    const mobModalsVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ModalsLayer.vue'), 'utf8');
    const mobBundleJs = fs.readFileSync(path.join(ROOT, 'mobile/ui/f7-ui.js'), 'utf8');

    assert.ok(deskHtml.includes('id="groupAnnouncementBar"') && deskHtml.includes('id="gmWelcomeInput"'));
    assert.ok(deskJs.includes('renderGroupAnnouncementBar') && deskJs.includes('ackDesktopGroupAnnouncement') && deskJs.includes('ensureDesktopGroupWelcomeCard'));
    assert.ok(mobJs.includes('ackGroupAnnouncement') && mobJs.includes('ensureMobileGroupWelcomeCard') && mobJs.includes("env.kind==='group-announcement'"));
    assert.ok(mobDetailVue.includes('data-testid="group-announce-banner"') && mobDetailVue.includes('data-testid="group-welcome-card"') && mobDetailVue.includes('ackAnnouncement'));
    assert.ok(mobModalsVue.includes('gmGroupWelcome') && mobModalsVue.includes('gmWelcomeDraft'));
    assert.ok(mobBundleJs.includes('group-announce-banner') && mobBundleJs.includes('group-welcome-card'));

    console.log('PASS  [6/6] T3-01 Pinned Group Announcement, History, Welcome Card, Auth & Encrypted Sync');
  }

  /* ── 7. T3-02 Group @Mentions, @All Role Gate, Unread Detection & Cross-Platform Parity ── */
  {
    const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const oldToken = group.ledgerToken;

    // 7a. Candidate list: owner/admin sees @所有人, regular member/host does NOT; fuzzy match by nick or 路由号(code)
    const ownerCands = GP.listMentionCandidates(group, { myFp: alice.fp, query: '' });
    assert.equal(ownerCands[0].isAll, true, 'owner must see @所有人 first');
    assert.equal(ownerCands[0].insert, '@所有人 ');

    const adminCands = GP.listMentionCandidates(group, { myFp: bob.fp, query: 'all' });
    assert.equal(adminCands.some(c => c.isAll), true, 'admin must see @所有人 when filtering "all"');

    const eveCands = GP.listMentionCandidates(group, { myFp: eve.fp, query: '' });
    assert.equal(eveCands.some(c => c.isAll), false, 'non-admin host/member must NOT see @所有人');

    const codeMatch = GP.listMentionCandidates(group, { myFp: alice.fp, query: carol.code });
    assert.equal(codeMatch.length, 1);
    assert.equal(codeMatch[0].fp, carol.fp, 'candidate search must match by 路由号(code)');

    // 7b. Mention extraction & role enforcement
    const ownerMentions = GP.extractGroupMentions(group, '@所有人 @Carol 请同步会议纪要', alice.fp);
    assert.deepEqual(ownerMentions, { all: true, codes: [carol.code] });

    const eveMentions = GP.extractGroupMentions(group, '@所有人 @Carol 请注意', eve.fp);
    assert.equal(Boolean(eveMentions && eveMentions.all), false, 'non-admin @所有人 must NOT set mentions.all');
    assert.deepEqual(eveMentions, { codes: [carol.code] });

    // Local P2P member without route code -> falls back to fps
    const localGrp = GP.createGroupRecord({ name: '本地P2P群', ownerFp: alice.fp, ownerNick: alice.nick, ownerPub: alice.pub });
    const localWithBob = GP.addGroupMember(localGrp, alice.fp, { fp: bob.fp, code: '', nick: 'LocalBob', pub: bob.pub }).group;
    const localMentions = GP.extractGroupMentions(localWithBob, '@LocalBob 收到请回复', alice.fp);
    assert.deepEqual(localMentions, { fps: [bob.fp] });

    // 7c. Encrypted E2EE transport & @me matching (plus forged @all rejection)
    const sealedMention = await GP.sealGroupPayload({
      groupId: group.groupId,
      authorFp: alice.fp,
      myPrivJwk: alice.privJwk,
      recipients: GP.listRecipientMembers(group),
      plaintextObj: { text: '@所有人 @Carol 请看下最新版本', from: alice.nick, mentions: ownerMentions }
    });
    assert.equal(JSON.stringify(sealedMention).includes('1000033'), false, 'mentions.codes must stay inside E2EE ciphertext');
    await MC.groupLedgerAppend(API, alice.token, oldToken, {
      groupId: group.groupId,
      eventId: sealedMention.mid,
      authorFp: sealedMention.authorFp,
      ts: sealedMention.ts,
      kind: sealedMention.kind,
      cipher: sealedMention.cipher,
      iv: sealedMention.iv,
      heads: sealedMention.heads
    }, { fetchImpl });

    const openedMention = await GP.openGroupPayload({
      envelope: sealedMention,
      myFp: dave.fp,
      myPrivJwk: dave.privJwk,
      authorPub: group.roster[alice.fp].pub
    });
    assert.equal(openedMention.ok, true);
    assert.equal(
      GP.isMessageMentioningMe(group, { ...openedMention.payload, authorFp: sealedMention.authorFp }, { myCode: dave.code, myFp: dave.fp, myNick: dave.nick, authorFp: sealedMention.authorFp }),
      true,
      'owner @所有人 must trigger @me for every member'
    );
    assert.equal(
      GP.isMessageMentioningMe(group, { ...openedMention.payload, authorFp: sealedMention.authorFp }, { myCode: alice.code, myFp: alice.fp, myNick: alice.nick, authorFp: sealedMention.authorFp }),
      false,
      'author self-mention must NOT trigger unread @me'
    );

    // Forged mentions.all from non-admin Eve must be rejected by receiver
    assert.equal(
      GP.isMessageMentioningMe(group, { text: '@所有人 假冒全员', mentions: { all: true }, authorFp: eve.fp }, { myCode: dave.code, myFp: dave.fp, myNick: dave.nick, authorFp: eve.fp }),
      false,
      'forged mentions.all from non-admin must NOT match Dave'
    );
    assert.equal(
      GP.isMessageMentioningMe(group, { text: '@Carol 单独找你', mentions: eveMentions, authorFp: eve.fp }, { myCode: carol.code, myFp: carol.fp, myNick: carol.nick, authorFp: eve.fp }),
      true,
      'targeted @Carol must match Carol'
    );
    assert.equal(
      GP.isMessageMentioningMe(group, { text: '@Carol 单独找你', mentions: eveMentions, authorFp: eve.fp }, { myCode: dave.code, myFp: dave.fp, myNick: dave.nick, authorFp: eve.fp }),
      false,
      'targeted @Carol must NOT match Dave'
    );

    // 7d. XSS-safe mention highlight parity
    const hl = MD.renderMentions('请 @Carol 与 @所有人 确认 <script>alert(1)</script>', {
      myNick: 'Carol',
      myCode: carol.code,
      mentionNames: ['Carol', 'Bob'],
      highlightAll: true
    });
    assert.match(hl, /<span class="md-mention is-me">@Carol<\/span>/);
    assert.match(hl, /<span class="md-mention is-me is-all">@所有人<\/span>/);
    assert.equal(/<script\b/i.test(hl), false);

    // 7e. Desktop & Mobile UI wiring parity checks
    const deskHtml = fs.readFileSync(path.join(ROOT, 'client/renderer/index.html'), 'utf8');
    const deskCss = fs.readFileSync(path.join(ROOT, 'client/renderer/css/app.css'), 'utf8');
    const deskJs = fs.readFileSync(path.join(ROOT, 'client/renderer/js/app.js'), 'utf8');
    const mobJs = fs.readFileSync(path.join(ROOT, 'mobile/app.js'), 'utf8');
    const mobDetailVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ChatDetailPane.vue'), 'utf8');
    const mobListVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ChatSessionList.vue'), 'utf8');
    const mobBundleJs = fs.readFileSync(path.join(ROOT, 'mobile/ui/f7-ui.js'), 'utf8');

    assert.ok(deskHtml.includes('id="mentionJumpBtn"') && deskCss.includes('.sess-mention') && deskCss.includes('.md-mention'));
    assert.ok(deskJs.includes('extractGroupMentions') && deskJs.includes('jumpToNextUnreadMention') && deskJs.includes('CFWMarkdown.renderMentions'));
    assert.ok(mobJs.includes('extractGroupMentions') && mobJs.includes('isMessageMentioningMe') && mobJs.includes('markGroupMentionRead'));
    assert.ok(mobDetailVue.includes('data-testid="mention-jump-pill"') && mobDetailVue.includes('jumpToUnreadMention'));
    assert.ok(mobListVue.includes('data-testid="session-mention-badge"') && mobListVue.includes('hasUnreadMention'));
    assert.ok(mobBundleJs.includes('mention-jump-pill') && mobBundleJs.includes('session-mention-badge'));

    console.log('PASS  [7/7] T3-02 Group @Mentions, @All Role Gate, Unread Detection, XSS & UI Parity');
  }

  /* ── 8. T3-03 Group Mute Mode ('all'|'mentions_only'|'none') + @Me Penetration Matrix & Runtime Alerts ── */
  {
    const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

    // 8a. Normalization & legacy boolean muted compatibility
    assert.equal(GP.normalizeGroupMuteMode(undefined, false), 'all');
    assert.equal(GP.normalizeGroupMuteMode(undefined, true), 'mentions_only');
    assert.equal(GP.normalizeGroupMuteMode({ muted: true }), 'mentions_only');
    assert.equal(GP.normalizeGroupMuteMode({ muteMode: 'none', muted: true }), 'none');
    assert.equal(GP.normalizeGroupMuteMode({ muteMode: 'all', muted: false }), 'all');
    assert.equal(GP.normalizeGroupMuteMode('invalid_value', false), 'all');

    // 8b. Full 3 x 3 Notification Routing Matrix: muteMode x (normal | @me | @all)
    const matrixCases = [
      // all: everything notifies, penetrated=false
      { mode: 'all', mentionMe: false, mentionAll: false, expectNotify: true, expectPenetrated: false },
      { mode: 'all', mentionMe: true, mentionAll: false, expectNotify: true, expectPenetrated: false },
      { mode: 'all', mentionMe: false, mentionAll: true, expectNotify: true, expectPenetrated: false },
      // mentions_only: normal silent, @me & @all penetrate with ring+vibrate+flash
      { mode: 'mentions_only', mentionMe: false, mentionAll: false, expectNotify: false, expectPenetrated: false },
      { mode: 'mentions_only', mentionMe: true, mentionAll: false, expectNotify: true, expectPenetrated: true },
      { mode: 'mentions_only', mentionMe: false, mentionAll: true, expectNotify: true, expectPenetrated: true },
      // none: everything silent
      { mode: 'none', mentionMe: false, mentionAll: false, expectNotify: false, expectPenetrated: false },
      { mode: 'none', mentionMe: true, mentionAll: false, expectNotify: false, expectPenetrated: false },
      { mode: 'none', mentionMe: false, mentionAll: true, expectNotify: false, expectPenetrated: false }
    ];
    for (const tc of matrixCases) {
      const p = GP.resolveGroupNotificationPolicy(tc.mode, { mentionMe: tc.mentionMe, mentionAll: tc.mentionAll });
      assert.equal(p.shouldNotify, tc.expectNotify, `${tc.mode} mentionMe=${tc.mentionMe} mentionAll=${tc.mentionAll} shouldNotify`);
      assert.equal(p.shouldRing, tc.expectNotify, `${tc.mode} shouldRing`);
      assert.equal(p.shouldVibrate, tc.expectNotify, `${tc.mode} shouldVibrate`);
      assert.equal(p.shouldFlash, tc.expectNotify, `${tc.mode} shouldFlash`);
      assert.equal(p.penetrated, tc.expectPenetrated, `${tc.mode} penetrated`);
    }
    assert.equal(GP.resolveGroupNotificationPolicy('all', { isMe: true, mentionAll: true }).shouldNotify, false, 'own message never notifies');
    assert.equal(GP.resolveGroupNotificationPolicy('all', { isLedgerSync: true, mentionMe: true }).shouldNotify, false, 'ledger catchup never notifies');

    // 8c. Real E2EE decrypt + forged @all anti-bypass + alertable unread count
    const carolLocalGroup = { ...group, muteMode: 'mentions_only', muted: true };
    const normalEnv = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: dave.fp, myPrivJwk: dave.privJwk,
      recipients: GP.listRecipientMembers(group),
      plaintextObj: { text: '普通群聊消息，不艾特任何人', from: dave.nick }
    });
    const forgedAllEnv = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: eve.fp, myPrivJwk: eve.privJwk,
      recipients: GP.listRecipientMembers(group),
      plaintextObj: { text: '@所有人 试图伪造穿透免打扰', from: eve.nick, mentions: { all: true } }
    });
    const directMentionEnv = await GP.sealGroupPayload({
      groupId: group.groupId, authorFp: dave.fp, myPrivJwk: dave.privJwk,
      recipients: GP.listRecipientMembers(group),
      plaintextObj: { text: '@Carol 紧急确认一下', from: dave.nick, mentions: GP.extractGroupMentions(group, '@Carol 紧急确认一下', dave.fp) }
    });

    const openForCarol = async (env, author) => {
      const opened = await GP.openGroupPayload({ envelope: env, myFp: carol.fp, myPrivJwk: carol.privJwk, authorPub: author.pub });
      assert.equal(opened.ok, true);
      const normMentions = GP.normalizeMentions(opened.payload.mentions, { group: carolLocalGroup, authorFp: env.authorFp });
      const mentionMe = GP.isMessageMentioningMe(carolLocalGroup, { text: opened.payload.text, mentions: normMentions, authorFp: env.authorFp }, { myCode: carol.code, myFp: carol.fp, myNick: carol.nick, authorFp: env.authorFp });
      const policy = GP.resolveGroupNotificationPolicy(carolLocalGroup, { mentionMe, mentionAll: Boolean(normMentions && normMentions.all) });
      return { opened, normMentions, mentionMe, policy };
    };

    const rNormal = await openForCarol(normalEnv, dave);
    assert.equal(rNormal.policy.shouldNotify, false, 'mentions_only silences normal message');
    const rForgedAll = await openForCarol(forgedAllEnv, eve);
    assert.equal(rForgedAll.mentionMe, false);
    assert.equal(rForgedAll.policy.shouldNotify, false, 'non-admin forged @all MUST NOT bypass mentions_only DND');
    const rMention = await openForCarol(directMentionEnv, dave);
    assert.equal(rMention.mentionMe, true);
    assert.equal(rMention.policy.shouldNotify, true);
    assert.equal(rMention.policy.penetrated, true, 'real @me penetrates mentions_only DND');

    const sessSample = {
      unread: 3,
      messages: [
        { mid: 'm1', read: false, mentionMe: false },
        { mid: 'm2', read: false, mentionMe: false },
        { mid: 'm3', read: false, mentionMe: true, mentionUnread: true }
      ]
    };
    assert.equal(GP.countAlertableSessionUnread({ group: true, muteMode: 'all' }, sessSample), 3);
    assert.equal(GP.countAlertableSessionUnread({ group: true, muteMode: 'mentions_only', muted: true }, sessSample), 1);
    assert.equal(GP.countAlertableSessionUnread({ group: true, muteMode: 'none', muted: true }, sessSample), 0);
    assert.equal(GP.countAlertableSessionUnread({ group: false, muted: true }, sessSample), 0);

    // 8d. VM sandbox check of mobile triggerMobileIncomingAlert & totalMobileUnreadCount
    const mobJs = fs.readFileSync(path.join(ROOT, 'mobile/app.js'), 'utf8');
    const unreadStart = mobJs.indexOf('function totalMobileUnreadCount(){');
    const unreadEnd = mobJs.indexOf('function getMobileBootstrappedAccounts(){', unreadStart);
    const alertStart = mobJs.indexOf('function triggerMobileIncomingAlert(');
    const alertEnd = mobJs.indexOf('restoreAppearanceFromVaultIfNeeded();', alertStart);
    assert.ok(unreadStart !== -1 && unreadEnd > unreadStart && alertStart !== -1 && alertEnd > alertStart);

    const notifyCalls = [];
    const banners = [];
    let chimes = 0;
    let haptics = 0;
    let inBg = true;
    const mockFriends = [{ id: 'g:1', name: '测试大群', group: true, muteMode: 'mentions_only', muted: true }];
    const mockSessions = { 'g:1': { unread: 2, messages: [{ mid: '1', read: false, mentionMe: false }, { mid: '2', read: false, mentionMe: true, mentionUnread: true }] } };
    const mockWs = { local: { id: 'local', friends: mockFriends, sessions: mockSessions } };

    const sb = {
      state: { authenticated: true, activeWsId: 'local', page: 'chats', chatId: '', friends: mockFriends, sessions: mockSessions },
      ensureMobileWorkspaces: () => mockWs,
      getMobileGP: () => GP,
      getMobileNotifyPrefs: () => ({ notifyEnabled: true, notifyPreview: true }),
      isMobileInBackground: () => inBg,
      playMobileMsgChime: () => { chimes++; },
      mobileHaptic: () => { haptics++; },
      syncMobileKeepAliveStatus: () => {},
      showToast: () => {},
      nativeMobileBridge: () => sb.window.CfwNative,
      window: {
        CfwNative: {
          setUnreadBadgeCount: () => true,
          notifyChat: (cid, title, body, kind, unread) => notifyCalls.push({ cid, title, body, kind, unread })
        },
        __cfwF7InAppBanner: b => banners.push(b)
      },
      globalThis: { CFWGroupProtocol: GP },
      Object, Array, Number, Math, Boolean, String
    };
    vm.createContext(sb);
    vm.runInContext(mobJs.slice(unreadStart, unreadEnd) + '\n' + mobJs.slice(alertStart, alertEnd), sb);

    assert.equal(sb.totalMobileUnreadCount(), 1, 'mentions_only badge counts only penetrated @me');
    // Normal message in mentions_only -> suppressed completely
    sb.triggerMobileIncomingAlert({ chatId: 'g:1', title: '测试大群', preview: 'Dave: 吃了吗', mentionMe: false, mentionAll: false });
    assert.equal(notifyCalls.length, 0);
    // @me in mentions_only (background) -> triggers Android notifyChat with [@我]
    sb.triggerMobileIncomingAlert({ chatId: 'g:1', title: '测试大群', preview: 'Dave: 快看', mentionMe: true, mentionAll: false });
    assert.equal(notifyCalls.length, 1);
    assert.ok(notifyCalls[0].title.includes('[有人@我]'));
    // @all in mentions_only (foreground) -> triggers chime + haptic + inAppBanner
    inBg = false;
    sb.triggerMobileIncomingAlert({ chatId: 'g:1', title: '测试大群', preview: '@所有人 通知', mentionMe: true, mentionAll: true });
    assert.equal(chimes, 1);
    assert.equal(haptics, 1);
    assert.equal(banners.length, 1);
    assert.equal(banners[0].penetrated, true);
    // none mode -> even @me & @all stay completely silent
    mockFriends[0].muteMode = 'none';
    assert.equal(sb.totalMobileUnreadCount(), 0);
    sb.triggerMobileIncomingAlert({ chatId: 'g:1', title: '测试大群', preview: '@Carol', mentionMe: true, mentionAll: true });
    assert.equal(chimes, 1);
    assert.equal(haptics, 1);
    assert.equal(banners.length, 1);

    // 8e. Cross-platform UI wiring parity checks
    const deskHtml = fs.readFileSync(path.join(ROOT, 'client/renderer/index.html'), 'utf8');
    const deskJs = fs.readFileSync(path.join(ROOT, 'client/renderer/js/app.js'), 'utf8');
    const mobListVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ChatSessionList.vue'), 'utf8');
    const mobModalsVue = fs.readFileSync(path.join(ROOT, 'mobile-ui/src/components/ModalsLayer.vue'), 'utf8');
    const mobBundleJs = fs.readFileSync(path.join(ROOT, 'mobile/ui/f7-ui.js'), 'utf8');

    assert.ok(deskHtml.includes('id="csGroupMuteRow"') && deskHtml.includes('id="gmMuteModeBox"') && deskHtml.includes('data-cs-mute-mode="mentions_only"'));
    assert.ok(deskJs.includes('setDesktopFriendMuteMode') && deskJs.includes('triggerDesktopIncomingAlert') && deskJs.includes('resolveGroupNotificationPolicy'));
    assert.ok(mobJs.includes('setMobileMuteMode') && mobJs.includes('getMobileFriendMuteMode') && mobJs.includes('resolveGroupNotificationPolicy'));
    assert.ok(mobListVue.includes('data-testid="session-mute-icon"') && mobListVue.includes('muted: isSessionMuted(f)'));
    assert.ok(mobModalsVue.includes('data-testid="group-mute-mode-selector"') && mobModalsVue.includes('data-testid="gm-mute-mode-selector"'));
    assert.ok(mobBundleJs.includes('group-mute-mode-selector') && mobBundleJs.includes('session-mute-icon'));

    console.log('PASS  [8/8] T3-03 Group Mute Mode Matrix, @Me Penetration, Runtime Alert & UI Parity');
  }

  console.log('\nALL 8/8 GROUP CHAT & MOD SOCKET E2E TESTS PASSED!');
}

try {
  await main();
} finally {
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
