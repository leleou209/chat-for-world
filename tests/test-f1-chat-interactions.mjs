// chat for world · F1 引用回复 / Reaction 轻回应 / 2 分钟双向撤回重编 / 15 分钟编辑防伪造门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CI = require(path.join(ROOT, 'shared', 'chat-interactions.js'));

const results = [];
function step(name, fn) {
  fn();
  results.push({ name, ok: true });
}

step('F1-01: replyTo preview & findReplyTarget states (found/recalled/burned/missing)', () => {
  const msgs = [
    { mid: 'm1', who: 'them', text: '  hello   world  ', ts: 1000 },
    { mid: 'm2', who: 'me', text: '', recall: true, ts: 2000 },
    { mid: 'm3', who: 'them', text: '', burned: true, ts: 3000 },
    { mid: 'm4', who: 'me', img: 'data:image/png;base64,abc', ts: 4000 }
  ];
  const r1 = CI.buildReplyTo(msgs[0], 'Alice');
  assert.deepEqual(r1, { id: 'm1', nick: 'Alice', preview: 'hello world' });
  assert.equal(CI.buildReplyTo(msgs[1], 'Me'), null);
  assert.equal(CI.buildReplyTo(msgs[3], 'Me').preview, '[图片]');
  assert.equal(CI.findReplyTarget(msgs, { id: 'm1' }).status, 'found');
  assert.equal(CI.findReplyTarget(msgs, { id: 'm2' }).status, 'recalled');
  assert.equal(CI.findReplyTarget(msgs, { id: 'm3' }).status, 'burned');
  assert.equal(CI.findReplyTarget(msgs, { id: 'm999' }).status, 'missing');
});

step('F1-02: idempotent reaction add/remove & safe emoji whitelist', () => {
  const m = { mid: 'm1', who: 'them', text: 'hi' };
  assert.equal(CI.computeNextReactionAction(m, '👍', 'fpA'), 'add');
  const r1 = CI.applyReaction(m, { emoji: '👍', actorFp: 'fpA', action: 'add' });
  assert.equal(r1.ok, true);
  assert.equal(r1.count, 1);
  // Idempotent duplicate add must NOT remove or duplicate
  const r2 = CI.applyReaction(m, { emoji: '👍', actorFp: 'fpA', action: 'add' });
  assert.equal(r2.count, 1);
  assert.equal(CI.computeNextReactionAction(m, '👍', 'fpA'), 'remove');
  const r3 = CI.applyReaction(m, { emoji: '👍', actorFp: 'fpA', action: 'remove' });
  assert.equal(r3.count, 0);
  assert.equal(m.reactions['👍'], undefined);
  assert.equal(CI.applyReaction(m, { emoji: '<script>', actorFp: 'fpA', action: 'add' }).ok, false);
});

step('F1-03: 2-min local recall, re-edit draft expiry & scrub, incoming anti-forgery', () => {
  const now = 1_700_000_000_000;
  const mine = { mid: 'm1', who: 'me', text: 'typo msg', ts: now - 30_000 };
  const expired = { mid: 'm2', who: 'me', text: 'old', ts: now - CI.RECALL_WINDOW_MS - 1000 };
  assert.equal(CI.applyLocalRecall(expired, { now }).reason, 'expired');
  const res = CI.applyLocalRecall(mine, { now, actorFp: 'meFp' });
  assert.equal(res.ok, true);
  assert.equal(res.canReedit, true);
  assert.equal(mine.text, '');
  assert.equal(CI.hasActiveReedit(mine, now + 1000), true);
  assert.equal(CI.hasActiveReedit(mine, now + CI.RECALL_WINDOW_MS + 1), false);
  assert.equal(CI.consumeReeditDraft(mine, now + 1000), 'typo msg');
  assert.equal(CI.hasActiveReedit(mine, now + 1000), false);

  // Incoming forgery check: peer CANNOT recall MY message or expired peer message
  const myMsg = { mid: 'm3', who: 'me', text: 'untouchable', ts: now - 1000 };
  assert.equal(CI.applyIncomingRecall(myMsg, { now, actorFp: 'evilFp', isGroup: false }).reason, 'forbidden');
  assert.equal(myMsg.recall, undefined);
  const oldPeer = { mid: 'm4', who: 'them', text: 'ancient', ts: now - CI.RECALL_WINDOW_MS - 5000 };
  assert.equal(CI.applyIncomingRecall(oldPeer, { now, actorFp: 'peerFp', isGroup: false }).reason, 'expired');
  const freshPeer = { mid: 'm5', who: 'them', text: 'oops', ts: now - 5000 };
  assert.equal(CI.applyIncomingRecall(freshPeer, { now, actorFp: 'peerFp', isGroup: false }).ok, true);
  assert.equal(freshPeer.recall, true);
  assert.equal(freshPeer.text, '');
});

step('F1-04: 15-min edit window & incoming edit anti-forgery (1v1 and group)', () => {
  const now = 1_700_000_000_000;
  const mine = { mid: 'e1', who: 'me', text: 'v1', ts: now - 60_000 };
  const ok = CI.applyLocalEdit(mine, 'v2', { now });
  assert.equal(ok.ok, true);
  assert.equal(mine.text, 'v2');
  assert.equal(mine.edited, true);

  const expired = { mid: 'e2', who: 'me', text: 'v1', ts: now - CI.EDIT_WINDOW_MS - 1000 };
  assert.equal(CI.applyLocalEdit(expired, 'v2', { now }).reason, 'expired');

  // Incoming forgery: peer cannot edit MY 1v1 message or another author's group message
  assert.equal(CI.applyIncomingEdit(mine, { text: 'hacked' }, { now, actorFp: 'peerFp', isGroup: false }).reason, 'forbidden');
  const grpMsg = { mid: 'g1', who: 'them', authorFp: 'aliceFp', text: 'orig', ts: now - 5000 };
  assert.equal(CI.applyIncomingEdit(grpMsg, { text: 'spoof' }, { now, actorFp: 'bobFp', isGroup: true }).reason, 'forbidden');
  assert.equal(CI.applyIncomingEdit(grpMsg, { text: 'fixed' }, { now, actorFp: 'aliceFp', isGroup: true }).ok, true);
  assert.equal(grpMsg.text, 'fixed');
  assert.equal(grpMsg.edited, true);
});

step('F1-05: desktop & mobile wiring and build assets verified', () => {
  const desk = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  const mob = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const vue = fs.readFileSync(path.join(ROOT, 'mobile-ui', 'src', 'components', 'ChatDetailPane.vue'), 'utf8');
  assert.ok(desk.includes('jumpToReplyMessage') && desk.includes('reeditRecalledMsg') && desk.includes('CFWChatInteractions'));
  assert.ok(mob.includes('reeditMobileRecalledMessage') && mob.includes('CFWChatInteractions'));
  assert.ok(vue.includes('jumpToReply') && vue.includes('onReedit') && vue.includes('hasReedit'));
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
