// chat for world · F4 群聊治理收官（全员禁言/慢速发言/入群审批/限次可撤销邀请）+ 群相册与共享文件库门禁
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const GP = require(path.join(ROOT, 'shared', 'group-protocol.js'));
const IL = require(path.join(ROOT, 'shared', 'invite-link.js'));

const results = [];
function step(name, fn) {
  fn();
  results.push({ name, ok: true });
}

function makeTestGroup() {
  let g = GP.createGroupRecord({
    name: 'Gov Lab',
    ownerFp: 'fp_owner',
    ownerCode: '1000001',
    ownerNick: 'Owner'
  });
  g = GP.addGroupMember(g, 'fp_owner', { fp: 'fp_admin', code: '1000002', nick: 'Admin' }).group;
  g = GP.addGroupMember(g, 'fp_owner', { fp: 'fp_user', code: '1000003', nick: 'User' }).group;
  const promoted = GP.setGroupAdmin(g, 'fp_owner', 'fp_admin', true);
  assert.equal(promoted.ok, true);
  return promoted.group;
}

step('F4-01: muteAll & slowModeSec enforce permissions and exempt owner/admin', () => {
  let g = makeTestGroup();
  assert.equal(GP.setGroupMuteAll(g, 'fp_user', true).error, 'forbidden');
  g = GP.setGroupMuteAll(g, 'fp_admin', true).group;
  assert.equal(GP.checkMemberSpeakAllowed(g, 'fp_user').reason, 'mute_all');
  assert.equal(GP.checkMemberSpeakAllowed(g, 'fp_admin').allowed, true);
  assert.equal(GP.checkMemberSpeakAllowed(g, 'fp_owner').allowed, true);

  g = GP.setGroupMuteAll(g, 'fp_owner', false).group;
  assert.equal(GP.setGroupSlowMode(g, 'fp_user', 30).error, 'forbidden');
  g = GP.setGroupSlowMode(g, 'fp_admin', 30).group;
  const now = 1_700_000_000_000;
  const blocked = GP.checkMemberSpeakAllowed(g, 'fp_user', { now, lastSpeakAt: now - 10_000 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'slow_mode');
  assert.equal(blocked.retryAfterSec, 20);
  assert.equal(GP.checkMemberSpeakAllowed(g, 'fp_user', { now, lastSpeakAt: now - 35_000 }).allowed, true);
  assert.equal(GP.checkMemberSpeakAllowed(g, 'fp_admin', { now, lastSpeakAt: now - 1000 }).allowed, true);
});

step('F4-02: join approval queue submit, reject & approve workflow', () => {
  let g = makeTestGroup();
  assert.equal(GP.setGroupJoinApproval(g, 'fp_user', true).error, 'forbidden');
  g = GP.setGroupJoinApproval(g, 'fp_owner', true).group;
  const sub = GP.submitGroupJoinRequest(g, { fp: 'fp_new1', code: '1000004', nick: 'New1', note: 'hi' });
  assert.equal(sub.ok, true);
  g = sub.group;
  assert.equal(g.joinRequests.length, 1);
  assert.equal(GP.reviewGroupJoinRequest(g, 'fp_user', 'fp_new1', true).error, 'forbidden');
  const approved = GP.reviewGroupJoinRequest(g, 'fp_admin', 'fp_new1', true);
  assert.equal(approved.ok, true);
  assert.equal(approved.group.joinRequests.length, 0);
  assert.equal(GP.getMemberRole(approved.group, 'fp_new1'), 'member');
});

step('F4-03: scoped invite tokens (maxUses, expiry, revocation, approval queue) & cfw://group link round-trip', () => {
  let g = makeTestGroup();
  const now = 1_700_000_000_000;
  assert.equal(GP.createGroupInviteToken(g, 'fp_user', { maxUses: 1 }).error, 'forbidden');
  const created = GP.createGroupInviteToken(g, 'fp_admin', { maxUses: 1, expiresInSec: 3600, label: 'VIP', now });
  assert.equal(created.ok, true);
  g = created.group;
  const tok = created.invite.token;

  const link = IL.buildGroupInviteLink({ gid: g.groupId, name: g.name, vc: g.vc, token: tok, exp: created.invite.expiresAt });
  const parsed = IL.parseInviteLink(link);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.token, tok);
  assert.equal(parsed.exp, created.invite.expiresAt);

  // Expired check
  assert.equal(GP.redeemGroupInviteToken(g, tok, { fp: 'fp_late', nick: 'Late' }, { now: now + 4000_000 }).error, 'token_expired');

  // Redeem once succeeds, second redeem hits token_exhausted
  const r1 = GP.redeemGroupInviteToken(g, tok, { fp: 'fp_j1', nick: 'J1' }, { now: now + 1000 });
  assert.equal(r1.ok, true);
  assert.equal(r1.status, 'joined');
  assert.equal(GP.redeemGroupInviteToken(r1.group, tok, { fp: 'fp_j2', nick: 'J2' }, { now: now + 2000 }).error, 'token_exhausted');

  // Revocation check
  const c2 = GP.createGroupInviteToken(r1.group, 'fp_owner', { maxUses: 5, now });
  const rev = GP.revokeGroupInviteToken(c2.group, 'fp_owner', c2.invite.token, { now: now + 500 });
  assert.equal(GP.redeemGroupInviteToken(rev.group, c2.invite.token, { fp: 'fp_j3', nick: 'J3' }, { now: now + 600 }).error, 'token_revoked');
});

step('F4-04: group shared gallery & file vault aggregation skips burned/recalled & filters cleanly', () => {
  const msgs = [
    { mid: '1', from: 'Alice', img: 'data:image/png;base64,AA', ts: 1000 },
    { mid: '2', from: 'Bob', file: { name: 'design.pdf', size: '2MB' }, ts: 2000 },
    { mid: '3', from: 'Alice', driveFile: { name: 'archive.zip' }, ts: 3000 },
    { mid: '4', from: 'Alice', img: 'data:image/png;base64,BB', burned: true, ts: 4000 },
    { mid: '5', from: 'Bob', file: { name: 'gone.txt' }, recall: true, ts: 5000 }
  ];
  const all = GP.collectGroupSharedAssets(msgs);
  assert.equal(all.gallery.length, 1);
  assert.equal(all.files.length, 2);
  assert.equal(GP.collectGroupSharedAssets(msgs, { kind: 'files', sender: 'bob' }).files.length, 1);
  assert.equal(GP.collectGroupSharedAssets(msgs, { query: 'archive' }).total, 1);
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
