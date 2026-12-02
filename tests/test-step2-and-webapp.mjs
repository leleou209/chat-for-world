#!/usr/bin/env node
// chat for world · Step-2 UX（QR/cfw://、阅后即焚、移动端编辑、桌面分页、双语 i18n）+ 官方 #9 无痕云 App Mod 自动化验收
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Invite = require('../shared/invite-link.js');
const Qr = require('../shared/qr-svg.js');
const I18n = require('../shared/i18n.js');

const ADMIN_TOK = 'step2-admin-secret';
const SESS_TOK = 'step2-session-secret';
const ADMIN_H = { 'x-admin-token': ADMIN_TOK };
const tempDirs = [];

function makeEnv({ role = 'center', modules = 'center,federation', plugins = 'quota-guard,media-relay' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cfw-s2-${role}-`));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_TOK,
    CFW_ENV: 'test',
    CFW_NODE_ID: `s2-${role}`,
    CFW_ROLE: role,
    CFW_MODULES: modules,
    CFW_PLUGINS: plugins,
    CFW_CORES: '2'
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
  return env;
}

async function req(env, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://s2.test${p}`, init), env);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, text, data };
}

async function main() {
  console.log('=== Step-2 UX SDKs & Ephemeral web-app Mod E2E ===');

  /* ── 1. shared/invite-link.js (cfw://join, friend, group, #cfw= fallback & XSS rejection) ── */
  {
    const joinUri = Invite.buildServerJoinLink({ server: 'https://chat.example.org/', name: '泡泡鲸测试服', invite: 'VIP-99' });
    assert.ok(joinUri.startsWith('cfw://join?'));
    const pJoin = Invite.parseInviteLink(joinUri);
    assert.equal(pJoin.ok, true);
    assert.equal(pJoin.kind, 'join');
    assert.equal(pJoin.server, 'https://chat.example.org');
    assert.equal(pJoin.invite, 'VIP-99');

    const friendUri = Invite.buildFriendInviteLink({ server: 'https://chat.example.org', nick: 'Alice', vc: '2468' });
    const pFriend = Invite.parseInviteLink(`欢迎加我好友：${friendUri} 谢谢`);
    assert.equal(pFriend.ok, true);
    assert.equal(pFriend.kind, 'friend');
    assert.equal(pFriend.nick, 'Alice');
    assert.equal(pFriend.vc, '2468');

    const groupUri = Invite.buildGroupInviteLink({ gid: 'grp_deadbeef', name: '梁山群', vc: '135790', server: 'https://chat.example.org' });
    const webUrl = Invite.buildWebAppShareLink('https://chat.example.org', groupUri);
    const pWeb = Invite.parseInviteLink(webUrl);
    assert.equal(pWeb.ok, true);
    assert.equal(pWeb.kind, 'group');
    assert.equal(pWeb.gid, 'grp_deadbeef');
    assert.equal(pWeb.vc, '135790');

    // XSS & unsafe schemes MUST be rejected!
    assert.equal(Invite.sanitizeServerUrl('javascript:alert(1)'), '');
    assert.equal(Invite.sanitizeServerUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(Invite.sanitizeServerUrl('file:///etc/passwd'), '');
    assert.equal(Invite.sanitizeServerUrl('http://evil.example.com'), '');
    assert.equal(Invite.sanitizeServerUrl('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
    assert.equal(Invite.parseInviteLink('cfw://join?server=javascript:alert(1)').ok, false);
    console.log('PASS  [1/5] shared/invite-link.js (join/friend/group/#cfw= & strict XSS/scheme guard)');
  }

  /* ── 2. shared/qr-svg.js (ISO/IEC 18004 matrix + finder patterns + compact SVG) ── */
  {
    const longUri = Invite.buildServerJoinLink({
      server: 'https://chat.example.org',
      name: 'Chat for World Open Source Community Server',
      invite: 'OPEN-SOURCE-2026-AGPL'
    });
    const mat = Qr.encodeMatrix(longUri, { ecc: 'M' });
    assert.ok(mat.version >= 4 && mat.version <= 12);
    assert.equal(mat.size, 17 + 4 * mat.version);
    assert.equal(mat.modules.length, mat.size * mat.size);
    // Verify top-left 7x7 finder center (3,3) is dark and ring (1,1) is light
    assert.equal(mat.modules[3 * mat.size + 3], 1);
    assert.equal(mat.modules[1 * mat.size + 1], 0);
    const svg = Qr.renderQrSvg(longUri, { size: 220 });
    assert.ok(svg.startsWith('<svg ') && svg.includes('<path ') && svg.includes(' d="') && svg.endsWith('</svg>'));
    assert.ok(Qr.renderQrDataUrl(longUri).startsWith('data:image/svg+xml;charset=utf-8,'));
    console.log('PASS  [2/5] shared/qr-svg.js (ISO QR matrix V4+, finder patterns & compact SVG)');
  }

  /* ── 3. shared/i18n.js (100% zh-CN / en key parity & interpolation) ── */
  {
    const zhKeys = Object.keys(I18n.DICTIONARIES['zh-CN']).sort();
    const enKeys = Object.keys(I18n.DICTIONARIES['en']).sort();
    assert.deepEqual(zhKeys, enKeys, 'zh-CN and en dictionaries must have identical keys');
    assert.ok(zhKeys.length >= 45);
    I18n.setLang('en');
    assert.equal(I18n.getLang(), 'en');
    assert.ok(I18n.t('nav.chat').toLowerCase().includes('chat'));
    I18n.setLang('zh-CN');
    assert.equal(I18n.getLang(), 'zh-CN');
    assert.equal(I18n.t('term.publicSearch'), '公开可被搜索');
    console.log('PASS  [3/5] shared/i18n.js (100% bilingual parity & plain-language terminology)');
  }

  /* ── 4. Official Mod #9: web-app (default off, zero-cookie/zero-localStorage, /app alias, Worker 404) ── */
  {
    const centerEnv = makeEnv({ role: 'center' });
    const workerEnv = makeEnv({ role: 'worker', modules: '', plugins: 'quota-guard,media-relay,web-app' });

    // Default disabled -> /app 404, /plugins/web-app/ 403, NOT in yellowPlugins
    const appOff = await req(centerEnv, '/app');
    assert.equal(appOff.status, 404);
    const modOff = await req(centerEnv, '/plugins/web-app/');
    assert.equal(modOff.status, 403);
    const hOff = await req(centerEnv, '/health');
    assert.ok(!hOff.data.yellowPlugins.includes('web-app'));

    // Hot-enable via /admin/mods/toggle -> /app & /plugins/web-app/ return 200 HTML with CSP!
    const enRes = await req(centerEnv, '/admin/mods/toggle', {
      method: 'POST', headers: ADMIN_H, body: { id: 'web-app', enabled: true }
    });
    assert.equal(enRes.status, 200);
    assert.equal(enRes.data.enabled, true);

    const infoRes = await req(centerEnv, '/plugins/web-app/info');
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.data.ephemeral, true);
    assert.equal(infoRes.data.zeroCookies, true);
    assert.equal(infoRes.data.zeroLongTermStorage, true);

    const appOn = await req(centerEnv, '/app');
    assert.equal(appOn.status, 200);
    assert.ok(appOn.headers.get('content-type').includes('text/html'));
    assert.ok(appOn.headers.get('content-security-policy'), 'web-app must emit CSP header');
    assert.ok(!appOn.text.includes('document.cookie'), 'web-app MUST NEVER touch document.cookie');
    assert.ok(!appOn.text.includes('localStorage'), 'web-app MUST NEVER touch localStorage');
    assert.ok(!appOn.text.includes('indexedDB'), 'web-app MUST NEVER touch indexedDB');
    assert.ok(appOn.text.includes('sessionStorage'), 'web-app uses sessionStorage + RAM only');

    // Inline script syntax check
    const mScript = appOn.text.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(mScript && mScript[1].length > 500);
    new Function(mScript[1]);

    // Half-tier caution disclosure in /health
    const hOn = await req(centerEnv, '/health');
    assert.ok(hOn.data.yellowPlugins.includes('web-app'));
    assert.equal(hOn.data.halfTierNotice.active, true);
    assert.ok(hOn.data.halfTierNotice.plugins.includes('web-app'));

    // Pure worker strictly returns 404 for /app
    const wApp = await req(workerEnv, '/app');
    assert.equal(wApp.status, 404, 'worker sub-core must return 404 on /app');
    console.log('PASS  [4/5] Official Mod #9 web-app (default off, zero-cookie/localStorage, CSP, /app alias, Worker 404)');
  }

  /* ── 5. Dual-Client Step-2 Integration Wiring Check ── */
  {
    const deskHtml = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'index.html'), 'utf8');
    const deskJs = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
    for (const s of ['group-protocol.js', 'mod-client.js', 'invite-link.js', 'qr-svg.js', 'i18n.js']) {
      assert.ok(deskHtml.includes(`js/${s}`), `Desktop index.html missing ${s}`);
    }
    for (const fn of ['openQrShareModal', 'applyImportedInviteLink', 'sessionRenderWindow', 'loadEarlierMsgs', 'sweepExpiredBurnMessages', 'setDesktopLang']) {
      assert.ok(deskJs.includes(fn), `Desktop app.js missing ${fn}`);
    }

    const mobHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'index.html'), 'utf8');
    const mobJs = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
    for (const s of ['group-protocol.js', 'mod-client.js', 'invite-link.js', 'qr-svg.js', 'i18n.js']) {
      assert.ok(mobHtml.includes(`src="${s}"`), `Mobile index.html missing ${s}`);
    }
    for (const fn of ['buildShareQr', 'parseAndApplyInviteLink', 'editMobileMessage', 'sweepExpiredBurnMessages', 'setMobileLang']) {
      assert.ok(mobJs.includes(fn), `Mobile app.js missing ${fn}`);
    }
    console.log('PASS  [5/5] Desktop & Mobile Step-2 wiring (5 shared SDKs, QR, Burn Timer, Mobile Edit, Desktop Pagination, i18n)');
  }

  console.log('\nALL 5/5 STEP-2 UX & EPHEMERAL WEB-APP MOD TESTS PASSED!');
}

try {
  await main();
} finally {
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
