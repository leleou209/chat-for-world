#!/usr/bin/env node
// chat for world · Dev CLI Scaffold & Step-2b UX Automated Regression Suite
// Covers:
//   1. Developer CLI (`scripts/cfw.mjs` doctor, sync --check, new mod/shared --dry-run)
//   2. `shared/markdown-lite.js` (XSS neutralization, syntax highlighting, inline/block rendering)
//   3. `shared/group-protocol.js` (group mute role hierarchy, expiry, unmute, meeting lock)
//   4. `shared/i18n.js` (full bilingual key & placeholder parity)
//   5. Desktop & Mobile static wiring checks

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const CFWMarkdown = require(path.join(ROOT, 'shared', 'markdown-lite.js'));
const CFWGroup = require(path.join(ROOT, 'shared', 'group-protocol.js'));
const CFWi18n = require(path.join(ROOT, 'shared', 'i18n.js'));

let passed = 0;
let failed = 0;

function runTest(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

function runCfw(args) {
  return spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'cfw.mjs'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
}

console.log('=== test-dev-scaffold-and-ux ===');

// ── 1. Developer CLI Scaffold ────────────────────────────────────────────────
runTest('cfw.mjs doctor runs cleanly', () => {
  const res = runCfw(['doctor']);
  assert.equal(res.status, 0, `doctor failed: ${res.stderr || res.stdout}`);
  assert.match(res.stdout, /\[cfw doctor\]/);
  assert.match(res.stdout, /sync-shared-clients/);
});

runTest('cfw.mjs sync --check verifies all 12 shared copies + console HTML', () => {
  const res = runCfw(['sync', '--check']);
  assert.equal(res.status, 0, `sync --check failed: ${res.stderr || res.stdout}`);
});

runTest('cfw.mjs new mod & new shared --dry-run succeed without mutating workspace', () => {
  const modRes = runCfw(['new', 'mod', 'smoke-demo', '--dry-run']);
  assert.equal(modRes.status, 0, `new mod --dry-run failed: ${modRes.stderr || modRes.stdout}`);
  assert.match(modRes.stdout, /smoke-demo/);
  assert.equal(fs.existsSync(path.join(ROOT, 'server', 'src', 'mods', 'smoke-demo.js')), false);

  const sharedRes = runCfw(['new', 'shared', 'smoke-helper', '--dry-run']);
  assert.equal(sharedRes.status, 0, `new shared --dry-run failed: ${sharedRes.stderr || sharedRes.stdout}`);
  assert.match(sharedRes.stdout, /smoke-helper/);
  assert.equal(fs.existsSync(path.join(ROOT, 'shared', 'smoke-helper.js')), false);
});

runTest('root package.json & lean AGENTS.md exist with valid scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.type, undefined, 'root package.json must NOT set "type": "module" (shared UMD compatibility)');
  for (const key of ['cfw', 'doctor', 'sync', 'check', 'check:fast', 'build:mobile', 'build:android', 'new:mod', 'new:shared']) {
    assert.ok(pkg.scripts && pkg.scripts[key], `missing npm script: ${key}`);
  }
  const agentMd = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const lines = agentMd.trim().split(/\r?\n/).length;
  assert.ok(lines <= 120, `AGENTS.md should stay concise (<=120 lines), got ${lines}`);
  assert.match(agentMd, /npm run check/);
});

// ── 2. Safe Markdown & Syntax Highlighting ───────────────────────────────────
runTest('markdown-lite neutralizes XSS payloads strictly', () => {
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(2)">',
    '[click](javascript:alert(3))',
    '[data](data:text/html,<script>alert(4)</script>)',
    '```\n<script>alert(5)</script>\n```',
    '**bold <svg onload=alert(6)>**'
  ];
  for (const p of payloads) {
    const html = CFWMarkdown.renderMarkdown(p);
    assert.equal(/<script\b/i.test(html), false, `raw <script> leaked for: ${p}`);
    assert.equal(/<img\b/i.test(html), false, `raw <img> leaked for: ${p}`);
    assert.equal(/<svg\b/i.test(html), false, `raw <svg> leaked for: ${p}`);
    assert.equal(/<[^>]+on[a-z]+\s*=/i.test(html), false, `event handler attribute leaked for: ${p}`);
    assert.equal(/href="javascript:/i.test(html), false, `javascript: link leaked for: ${p}`);
    assert.equal(/href="data:/i.test(html), false, `data: link leaked for: ${p}`);
  }
});

runTest('markdown-lite renders fenced code highlighting, inline formats, lists, quotes & https links', () => {
  assert.equal(CFWMarkdown.hasMarkdownSyntax('普通纯文本消息'), false);
  assert.equal(CFWMarkdown.hasMarkdownSyntax('```js\nconst x = 1;\n```'), true);

  const md = [
    '**粗体** *斜体* ~~删除~~ `inline()`',
    '> 引用内容',
    '- 条目一',
    '- 条目二',
    '[官网](https://example.com/docs)',
    '```js',
    '// comment',
    'const answer = 42;',
    'return "hello";',
    '```',
    '```python',
    'def greet(n):',
    '    return "hi"',
    '```'
  ].join('\n');

  const html = CFWMarkdown.renderMarkdown(md);
  assert.match(html, /<strong>粗体<\/strong>/);
  assert.match(html, /<em>斜体<\/em>/);
  assert.match(html, /<del>删除<\/del>/);
  assert.match(html, /<code class="md-inline-code">inline\(\)<\/code>/);
  assert.match(html, /class="md-quote"/);
  assert.match(html, /class="md-list"/);
  assert.match(html, /<a class="md-link" href="https:\/\/example\.com\/docs" target="_blank" rel="noopener noreferrer">官网<\/a>/);
  assert.match(html, /class="md-code-block"/);
  assert.match(html, /class="md-code-head"/);
  assert.match(html, /class="md-tok-kw"/);
  assert.match(html, /class="md-tok-cmt"/);
  assert.match(html, /class="md-tok-num"/);
  assert.match(html, /class="md-tok-str"/);
});

runTest('markdown-lite highlights @mentions safely without breaking URLs, emails, inline code, or XSS escaping', () => {
  assert.equal(CFWMarkdown.hasMentionSyntax('普通消息没有提及'), false);
  assert.equal(CFWMarkdown.hasMentionSyntax('user@example.com'), false);
  assert.equal(CFWMarkdown.hasMentionSyntax('你好 @Alice 请查收'), true);

  const opts = { highlightMentions: true, myNick: 'Alice', myCode: '1000011', mentionNames: ['Alice', 'Bob Chen'], highlightAll: true };
  const plainHtml = CFWMarkdown.renderMentions('你好 @Alice 和 @Bob Chen，@所有人 注意 <img src=x onerror=alert(1)> foo@bar.com', opts);
  assert.match(plainHtml, /<span class="md-mention is-me">@Alice<\/span>/);
  assert.match(plainHtml, /<span class="md-mention">@Bob Chen<\/span>/);
  assert.match(plainHtml, /<span class="md-mention is-me is-all">@所有人<\/span>/);
  assert.ok(plainHtml.includes('&lt;img src=x onerror=alert(1)&gt;'), 'XSS payload must remain escaped');
  assert.equal(/<img\b/i.test(plainHtml), false);
  assert.equal(plainHtml.includes('class="md-mention">foo@'), false, 'email local-part must not trigger @mention');

  const mdHtml = CFWMarkdown.renderMarkdown('**重要** @Alice 看一下 `@Alice` 和 https://example.com/@Alice', opts);
  assert.match(mdHtml, /<strong>重要<\/strong>/);
  assert.match(mdHtml, /<span class="md-mention is-me">@Alice<\/span>/);
  assert.match(mdHtml, /<code class="md-inline-code">@Alice<\/code>/);
  assert.match(mdHtml, /href="https:\/\/example\.com\/@Alice"/);
});

// ── 3. Group Member Mute Protocol ────────────────────────────────────────────
runTest('group-protocol setGroupMute enforces role hierarchy, expiry, unmute & meeting lock', () => {
  const owner = { fp: 'fp_owner', code: '100001', nick: 'Owner', pub: { x25519: 'pub_o' } };
  const admin = { fp: 'fp_admin', code: '100002', nick: 'Admin', pub: { x25519: 'pub_a' } };
  const host = { fp: 'fp_host', code: '100003', nick: 'Host', pub: { x25519: 'pub_h' } };
  const member = { fp: 'fp_mem', code: '100004', nick: 'Member', pub: { x25519: 'pub_m' } };

  let g = CFWGroup.createGroupRecord({
    name: 'Mute Test',
    ownerFp: owner.fp,
    ownerCode: owner.code,
    ownerNick: owner.nick,
    ownerPub: owner.pub
  });
  for (const m of [admin, host, member]) {
    g = CFWGroup.addGroupMember(g, owner.fp, m).group;
  }
  g = CFWGroup.setGroupAdmin(g, owner.fp, admin.fp, true).group;
  g = CFWGroup.setGroupHost(g, owner.fp, host.fp, true).group;

  // Owner cannot mute self
  assert.equal(CFWGroup.setGroupMute(g, owner.fp, owner.fp, 600).ok, false);
  // Member cannot mute anyone
  assert.equal(CFWGroup.setGroupMute(g, member.fp, host.fp, 600).ok, false);
  // Admin cannot mute owner or self/admin
  assert.equal(CFWGroup.setGroupMute(g, admin.fp, owner.fp, 600).ok, false);
  assert.equal(CFWGroup.setGroupMute(g, admin.fp, admin.fp, 600).ok, false);

  // Admin can mute member for 600s
  const r1 = CFWGroup.setGroupMute(g, admin.fp, member.fp, 600);
  assert.equal(r1.ok, true);
  g = r1.group;

  const now = Date.now();
  const mNow = CFWGroup.isMemberMuted(g, member.fp, now);
  assert.equal(mNow.muted, true);
  assert.ok(mNow.remainingSec > 0 && mNow.remainingSec <= 600);

  // Auto-expires after duration
  const mExpired = CFWGroup.isMemberMuted(g, member.fp, mNow.until + 1000);
  assert.equal(mExpired.muted, false);

  // computeMeetingState blocks muted member even when owner is online
  const meetMuted = CFWGroup.computeMeetingState(g, { onlineFps: [owner.fp], myFp: member.fp });
  assert.equal(meetMuted.canSend, false);
  assert.equal(meetMuted.muted, true);

  // Owner can permanently mute admin (durationSec = 0)
  const r2 = CFWGroup.setGroupMute(g, owner.fp, admin.fp, 0);
  assert.equal(r2.ok, true);
  g = r2.group;
  const mPerm = CFWGroup.isMemberMuted(g, admin.fp, Date.now() + 999999999);
  assert.equal(mPerm.muted, true);
  assert.equal(mPerm.until, 0);

  // applyGroupMeta propagates muted state across snapshots & rejects forged sender
  const snap = CFWGroup.buildMetaSnapshot(g);
  assert.ok(snap.muted && snap.muted[admin.fp]);
  const freshCopy = CFWGroup.createGroupRecord({
    groupId: g.groupId,
    name: 'Mute Test',
    ownerFp: owner.fp,
    ownerCode: owner.code,
    ownerNick: owner.nick,
    ownerPub: owner.pub
  });
  const rejected = CFWGroup.applyGroupMeta(freshCopy, snap, member.fp, member.fp);
  assert.equal(rejected.applied, false);
  const applied = CFWGroup.applyGroupMeta(freshCopy, snap, owner.fp, member.fp);
  assert.equal(applied.applied, true);
  assert.equal(CFWGroup.isMemberMuted(applied.group, admin.fp).muted, true);

  // Owner unmutes admin
  const r3 = CFWGroup.setGroupMute(g, owner.fp, admin.fp, null);
  assert.equal(r3.ok, true);
  assert.equal(CFWGroup.isMemberMuted(r3.group, admin.fp).muted, false);
});

// ── 4. Comprehensive Bilingual i18n Coverage ─────────────────────────────────
runTest('shared/i18n.js has >=150 bilingual keys with 100% key and placeholder parity', () => {
  const dict = CFWi18n.DICTIONARIES;
  assert.ok(dict && dict['zh-CN'] && dict.en, 'DICTIONARIES zh-CN & en missing');
  const zhKeys = Object.keys(dict['zh-CN']).sort();
  const enKeys = Object.keys(dict.en).sort();
  assert.ok(zhKeys.length >= 150, `expected >=150 i18n keys, got ${zhKeys.length}`);
  assert.deepEqual(zhKeys, enKeys, 'zh-CN and en key sets diverged');

  const phRe = /\{[a-zA-Z0-9_]+\}/g;
  for (const k of zhKeys) {
    const zhPh = (String(dict['zh-CN'][k]).match(phRe) || []).sort();
    const enPh = (String(dict.en[k]).match(phRe) || []).sort();
    assert.deepEqual(zhPh, enPh, `placeholder mismatch on key "${k}"`);
  }
});

// ── 5. Desktop & Mobile Static Wiring ────────────────────────────────────────
runTest('Desktop client wires Markdown, multi-select, mute, onboarding & i18n', () => {
  const html = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'css', 'app.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');

  assert.match(html, /js\/markdown-lite\.js/);
  assert.match(html, /id="batchActionBar"/);
  assert.match(html, /id="m-batch-forward"/);
  assert.match(html, /id="m-onboarding"/);
  assert.ok((html.match(/data-i18n=/g) || []).length >= 30, 'expected >=30 data-i18n bindings in Desktop HTML');

  assert.match(css, /\.md-code-block/);
  assert.match(css, /\.batch-action-bar/);
  assert.match(css, /\.mute-pill/);

  assert.match(js, /CFWMarkdown\.renderMarkdown/);
  assert.match(js, /function enterBatchSelectMode/);
  assert.match(js, /function confirmBatchForward/);
  assert.match(js, /function batchExportMedia/);
  assert.match(js, /function setDesktopGroupMute/);
  assert.match(js, /function openOnboardingModal/);
  assert.match(js, /CFWi18n\.applyI18nDom/);
});

runTest('Mobile client & Vue bundle wire Markdown, multi-select, mute, onboarding & i18n', () => {
  const html = fs.readFileSync(path.join(ROOT, 'mobile', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const chatVue = fs.readFileSync(path.join(ROOT, 'mobile-ui', 'src', 'components', 'ChatDetailPane.vue'), 'utf8');
  const modalsVue = fs.readFileSync(path.join(ROOT, 'mobile-ui', 'src', 'components', 'ModalsLayer.vue'), 'utf8');
  const bundleJs = fs.readFileSync(path.join(ROOT, 'mobile', 'ui', 'f7-ui.js'), 'utf8');

  assert.match(html, /markdown-lite\.js/);
  assert.match(appJs, /renderMessageMarkdown/);
  assert.match(appJs, /batchMergeForward/);
  assert.match(appJs, /batchSaveMedia/);
  assert.match(appJs, /setGroupMemberMute/);
  assert.match(appJs, /openOnboardingModal/);

  assert.match(chatVue, /cfw-batch-bar/);
  assert.match(chatVue, /renderMessageMarkdown/);
  assert.match(modalsVue, /batch-forward/);
  assert.match(modalsVue, /onboarding/);
  assert.match(modalsVue, /setGroupMemberMute/);

  assert.match(bundleJs, /cfw-batch-bar/);
  assert.match(bundleJs, /batchMergeForward/);
  assert.match(bundleJs, /setGroupMemberMute/);
});

console.log(`=== Result: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
