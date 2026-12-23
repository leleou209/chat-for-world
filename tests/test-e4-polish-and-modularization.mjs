// E4 (Day 4): Electron 45 deprecation cleanup, Desktop/Mobile UX polish & Android MainActivity modularization
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const require = createRequire(import.meta.url);
const Module = require('module');

let passed = 0;
let failed = 0;

async function gate(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL  ${name}\n      ${err && err.stack ? err.stack : err}`);
  }
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

/* ── E4-01 client/safe-storage.js Electron 45 async API & sync fallback ── */
await gate('E4-01 client/safe-storage.js Electron 45 async API + {result} 解包与旧版降级兼容', async () => {
  const safeStoragePath = path.resolve(ROOT, 'client', 'safe-storage.js');
  const origLoad = Module._load;

  // 1) Electron 45+ async-only mock: must NOT touch deprecated sync methods
  try {
    let syncCalled = false;
    const electron45Mock = {
      safeStorage: {
        isAsyncEncryptionAvailable: async () => true,
        encryptStringAsync: async (s) => Buffer.from('enc45:' + s, 'utf8'),
        decryptStringAsync: async (buf) => ({
          shouldReEncrypt: false,
          result: Buffer.from(buf).toString('utf8').replace(/^enc45:/, '')
        }),
        isEncryptionAvailable: () => { syncCalled = true; return true; },
        encryptString: () => { syncCalled = true; return Buffer.from(''); },
        decryptString: () => { syncCalled = true; return ''; }
      }
    };
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return electron45Mock;
      return origLoad.apply(this, arguments);
    };
    delete require.cache[safeStoragePath];
    const ss = require(safeStoragePath);
    assert.equal(await ss.isAvailable(), true);
    const cipher = await ss.encryptString('secret-v45');
    assert.ok(Buffer.isBuffer(cipher));
    assert.equal(await ss.decryptString(cipher), 'secret-v45');
    assert.equal(syncCalled, false, 'Electron 45 异步 API 存在时不得调用已弃用的同步方法');
  } finally {
    Module._load = origLoad;
    delete require.cache[safeStoragePath];
  }

  // 2) Legacy sync-only mock fallback (like unit test harness)
  try {
    const legacyMock = {
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (s) => Buffer.from('sync:' + s, 'utf8'),
        decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^sync:/, '')
      }
    };
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') return legacyMock;
      return origLoad.apply(this, arguments);
    };
    delete require.cache[safeStoragePath];
    const ss = require(safeStoragePath);
    assert.equal(await ss.isAvailable(), true);
    const cipher = await ss.encryptString('secret-legacy');
    assert.equal(await ss.decryptString(cipher), 'secret-legacy');
  } finally {
    Module._load = origLoad;
    delete require.cache[safeStoragePath];
  }
});

/* ── E4-02 client/* 零直接调用已弃用 safeStorage 同步方法 + console-message 单参数签名 ── */
await gate('E4-02 Electron 主进程无直接调用弃用 safeStorage 方法且 console-message 使用单参数签名', async () => {
  for (const rel of ['client/identity.js', 'client/appstore.js', 'client/attachments.js']) {
    const src = read(rel);
    assert.ok(src.includes("require('./safe-storage')"), `${rel} 必须复用 ./safe-storage`);
    assert.ok(!/safeStorage\.(?:isEncryptionAvailable|encryptString|decryptString)\b/.test(src),
      `${rel} 不得直接调用已弃用的 safeStorage 同步 API`);
  }
  const mainJs = read('client/main.js');
  assert.match(mainJs, /win\.webContents\.on\(\s*'console-message'\s*,\s*\(\s*event\s*\)\s*=>/,
    'client/main.js console-message 必须使用 Electron 35+ 单参数 (event) 签名');
  assert.match(mainJs, /await\s+identity\.init\(\)/, 'app.whenReady 必须 await identity.init()');
  assert.match(mainJs, /async function createWindow\(/, 'createWindow 必须支持 async appstore.loadPublic()');
});

/* ── E4-03 Electron 45 真实冷启零 deprecation 告警实测 ── */
await gate('E4-03 Electron 45 真实进程冷启零 deprecation stderr 告警', async () => {
  let electronExe = null;
  try {
    electronExe = require(path.join(ROOT, 'client', 'node_modules', 'electron'));
  } catch (_) {}
  if (!electronExe || !fs.existsSync(electronExe)) {
    console.log('      [skip] Electron binary not installed in this environment');
    return;
  }

  const probeProfile = 'e4-test-probe-' + process.pid;
  const probeDir = path.join(os.homedir(), 'AppData', 'Roaming', `chat-for-world-client-${probeProfile}`);
  try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch (_) {}

  const res = await new Promise((resolve) => {
    const child = spawn(electronExe, [path.resolve(ROOT, 'client'), `--cfw-profile=${probeProfile}`], {
      cwd: ROOT,
      env: { ...process.env }
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      setTimeout(() => resolve({ stderr }), 400);
    }, 3500);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve({ stderr });
    });
  });

  try { fs.rmSync(probeDir, { recursive: true, force: true }); } catch (_) {}
  assert.ok(!/is deprecated/i.test(res.stderr), `Electron 45 冷启不应出现任何 deprecation 告警:\n${res.stderr}`);
  assert.ok(!/UnhandledPromiseRejection/i.test(res.stderr), `Electron 45 冷启不应出现未捕获 Promise 异常:\n${res.stderr}`);
});

/* ── E4-04 双端输入自适应、未读跳转、切页过渡与减弱动态效果尊重 ── */
await gate('E4-04 双端输入框自适应、未读/@定位跳转与 prefers-reduced-motion 尊重契约', async () => {
  const detailVue = read('mobile-ui/src/components/ChatDetailPane.vue');
  assert.match(detailVue, /function prefersReducedMotion\(/, 'Mobile ChatDetailPane 必须提供 prefersReducedMotion()');
  assert.match(detailVue, /prefersReducedMotion\(\)\s*\?\s*'auto'\s*:\s*'smooth'/, 'Mobile 跳转与滚动必须尊重 prefers-reduced-motion');
  assert.match(detailVue, /watch\(draftText,\s*\(\)\s*=>\s*\{[\s\S]*?nextTick\(autoGrowComposer\)/, 'Mobile draftText 变化必须自动同步输入框高度');
  assert.match(detailVue, /overflowY\s*=\s*raw\s*>\s*112\s*\?\s*'auto'\s*:\s*'hidden'/, 'Mobile 输入框高度未达上限时应隐藏滚动条防闪烁');

  const themeCss = read('mobile-ui/src/styles/theme.css');
  assert.match(themeCss, /@keyframes cfwMentionPulse/, 'Mobile theme.css 必须包含 cfwMentionPulse 定位闪烁动画');

  const deskJs = read('client/renderer/js/app.js');
  assert.match(deskJs, /function desktopPrefersReducedMotion\(/, 'Desktop app.js 必须提供 desktopPrefersReducedMotion()');
  assert.match(deskJs, /desktopPrefersReducedMotion\(\)\s*\?\s*'auto'\s*:\s*'smooth'/, 'Desktop 跳转与回底必须尊重 prefers-reduced-motion');

  const deskCss = read('client/renderer/css/app.css');
  assert.match(deskCss, /@keyframes msgMentionPulse/, 'Desktop app.css 必须包含 msgMentionPulse 定位闪烁动画');

  const builtCss = read('mobile/ui/f7-ui.css');
  assert.match(builtCss, /cfwMentionPulse/, 'mobile/ui/f7-ui.css 构建产物必须包含最新定位高亮动画');
});

/* ── E4-05 Android MainActivity 模块化瘦身 >= 35% 与契约完整 ── */
await gate('E4-05 Android MainActivity 模块化抽离瘦身 >= 35% 且保留全部 JSBridge 与 K-05 保活契约', async () => {
  const mainActivity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');
  const shareHelper = read('android/app/src/main/java/com/chatforworld/mobile/ShareIntentHelper.java');
  const lockHelper = read('android/app/src/main/java/com/chatforworld/mobile/AppLockHelper.java');

  const lineCount = mainActivity.split(/\r?\n/).length;
  assert.ok(lineCount <= 2380, `MainActivity.java 应瘦身至 <= 2380 行（>= 35% 降幅），当前为 ${lineCount} 行`);
  assert.ok(notifHelper.includes('class NotificationBridgeHelper'), '必须抽离 NotificationBridgeHelper');
  assert.ok(shareHelper.includes('class ShareIntentHelper'), '必须抽离 ShareIntentHelper');
  assert.ok(lockHelper.includes('class AppLockHelper'), '必须抽离 AppLockHelper');

  for (const bridgeMethod of [
    'public boolean notifyChat(',
    'public void cancelNotification(',
    'public void clearAllMessageNotifications(',
    'public boolean setUnreadBadgeCount(',
    'public int getUnreadBadgeCount(',
    'public String consumePendingMarkReadIds(',
    'public String consumePendingQuickReplies(',
    'public String consumePendingShare(',
    'public String readSharedFileBase64(',
    'public void clearPendingShareFiles(',
    'public boolean setNotifyPrivacyMode(',
    'public boolean getNotifyPrivacyMode(',
    'public boolean setPrivacyScreen(',
    'public boolean isPrivacyScreenEnabled(',
    'public String getAppLockMode(',
    'public boolean isAppLockAvailable(',
    'public boolean setAppLockMode(',
    'public void lockAppNow('
  ]) {
    assert.ok(mainActivity.includes(bridgeMethod), `MainActivity.NativeSecretBridge 缺少 @JavascriptInterface 契约 ${bridgeMethod}`);
  }
});

console.log(`\n${passed + failed} gates: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
