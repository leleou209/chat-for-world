// chat for world · F3 聊天内纯本地多维全文搜索 & 多选合并转发卡片门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SF = require(path.join(ROOT, 'shared', 'chat-search-forward.js'));

const results = [];
function step(name, fn) {
  fn();
  results.push({ name, ok: true });
}

step('F3-01: multi-dimensional local search filters (keyword/media/file/voice/link/sender/date)', () => {
  const t0 = new Date('2026-12-20T10:00:00Z').getTime();
  const t1 = new Date('2026-12-22T10:00:00Z').getTime();
  const msgs = [
    { mid: '1', who: 'me', from: 'Alice', text: 'check https://example.org/docs', ts: t0 },
    { mid: '2', who: 'them', from: 'Bob', text: '[图片]', img: 'data:image/png;base64,AA', ts: t0 + 1000 },
    { mid: '3', who: 'them', from: 'Bob', text: '', file: { name: 'report-2026.pdf', size: '1.2MB' }, ts: t1 },
    { mid: '4', who: 'me', from: 'Alice', text: '[语音]', audio: 'data:audio/webm;base64,BB', ts: t1 + 1000 },
    { mid: '5', who: 'them', from: 'Bob', text: 'secret burned', burned: true, ts: t1 + 2000 },
    { mid: '6', who: 'me', from: 'Alice', text: 'secret recalled', recall: true, ts: t1 + 3000 }
  ];
  // Burned & recalled MUST never appear in search results
  assert.equal(SF.searchSessionMessages(msgs, { query: 'secret' }).total, 0);
  assert.equal(SF.searchSessionMessages(msgs, { filter: 'link' }).total, 1);
  assert.equal(SF.searchSessionMessages(msgs, { filter: 'media' }).total, 1);
  assert.equal(SF.searchSessionMessages(msgs, { filter: 'file', query: 'report' }).total, 1);
  assert.equal(SF.searchSessionMessages(msgs, { filter: 'voice' }).total, 1);
  assert.equal(SF.searchSessionMessages(msgs, { sender: 'bob' }).total, 2);
  assert.equal(SF.searchSessionMessages(msgs, { dateFrom: '2026-12-22', dateTo: '2026-12-22' }).total, 2);
});

step('F3-02: buildForwardCardPayload & parseForwardCard (structured + legacy text fallback)', () => {
  const msgs = [
    { mid: 'a', who: 'me', from: 'Alice', text: 'Hi Bob', ts: 1000 },
    { mid: 'b', who: 'them', from: 'Bob', text: 'Hello!', ts: 2000 },
    { mid: 'c', who: 'me', from: 'Alice', burned: true, text: 'secret', ts: 3000 }
  ];
  const built = SF.buildForwardCardPayload(msgs, { lang: 'zh' });
  assert.equal(built.forwardCard.count, 3);
  assert.equal(built.forwardCard.items[2].text, '[已阅后即焚]');
  assert.ok(!built.summaryText.includes('secret'));
  const parsedStruct = SF.parseForwardCard({ text: built.summaryText, forwardCard: built.forwardCard });
  assert.equal(parsedStruct.count, 3);
  const parsedLegacy = SF.parseForwardCard({ text: built.summaryText });
  assert.equal(parsedLegacy.count, 3);
  assert.equal(parsedLegacy.items[0].sender, 'Alice');
});

step('F3-03: desktop & mobile wiring verified', () => {
  const desk = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  const mob = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const vue = fs.readFileSync(path.join(ROOT, 'mobile-ui', 'src', 'components', 'ChatDetailPane.vue'), 'utf8');
  assert.ok(desk.includes('setDesktopChatSearchFilter') && desk.includes('CFWChatSearchForward') && desk.includes('cfw-forward-card'));
  assert.ok(mob.includes('chatSearchFilter') && mob.includes('CFWChatSearchForward'));
  assert.ok(vue.includes('setSearchFilter') && vue.includes('cfw-forward-card') && vue.includes('CFWChatSearchForward'));
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
