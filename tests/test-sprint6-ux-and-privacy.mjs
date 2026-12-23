#!/usr/bin/env node
// chat for world · Sprint 6 桌面 / 移动端 / Android 体验与隐私防线回归门禁（Cell 4）
//
// 纯 Node 22+ 原生、零第三方依赖，仅做源码契约与静态回归断言：
//   S6-01 桌面端 Deep Link、隐私保护与托盘红点
//   S6-02 Android 原生 Deep Link、FLAG_SECURE 与自适应保活
//   S6-03 移动端多行输入、静音/拉黑、跨区红点与相机扫码
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 5).join('\n      ')}`);
  }
}

function requireAll(src, tokens, label) {
  for (const token of tokens) {
    assert.ok(src.includes(token), `${label} 缺少关键标记 ${token}`);
  }
}

/* ── S6-01 桌面端 Deep Link、隐私保护与托盘红点 ── */
await gate('S6-01 桌面端 Deep Link / 内容保护 / 托盘未读红点契约', async () => {
  const main = read('client/main.js');
  requireAll(main, [
    'setAsDefaultProtocolClient',
    'cfw:deep-link',
    'setContentProtection',
    'setOverlayIcon'
  ], 'client/main.js');

  const preload = read('client/preload.js');
  requireAll(preload, [
    'onDeepLink',
    'consumePendingDeepLink',
    'setContentProtection',
    'setUnreadBadge'
  ], 'client/preload.js');

  const app = read('client/renderer/js/app.js');
  assert.match(app, /blockedPeers/, 'client/renderer/js/app.js 必须包含本地拉黑 blockedPeers');
  assert.match(app, /setContentProtection/, 'app.js 必须调用锁屏内容保护 setContentProtection');
  assert.match(app, /setUnreadBadge/, 'app.js 必须调用托盘/徽章未读汇总 setUnreadBadge');
});

/* ── S6-02 Android 原生 Deep Link、FLAG_SECURE 与自适应保活 ── */
await gate('S6-02 Android Deep Link / FLAG_SECURE / 自适应保活契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:scheme\s*=\s*"cfw"/, 'AndroidManifest 必须声明 android:scheme="cfw"');
  assert.match(manifest, /singleTask/, 'AndroidManifest 必须使用 singleTask 启动模式');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const lockHelper = read('android/app/src/main/java/com/chatforworld/mobile/AppLockHelper.java');
  requireAll(activity, [
    'cfw-deep-link',
    'consumePendingDeepLink',
    'setPrivacyScreen',
    'setKeepAliveMode'
  ], 'MainActivity.java');
  assert.ok(lockHelper.includes('FLAG_SECURE'), 'AppLockHelper.java 必须设置 FLAG_SECURE');

  const keepAlive = read('android/app/src/main/java/com/chatforworld/mobile/KeepAliveService.java');
  assert.match(keepAlive, /balanced/, 'KeepAliveService 必须包含 balanced 档位');
  assert.match(keepAlive, /aggressive/, 'KeepAliveService 必须包含 aggressive 档位');
});

/* ── S6-03 移动端多行输入、静音/拉黑、跨区红点与相机扫码 ── */
await gate('S6-03 移动端多行输入 / TOFU 指纹对比 / 静音拉黑 / 相机扫码契约', async () => {
  const chat = read('mobile-ui/src/components/ChatDetailPane.vue');
  assert.match(chat, /<textarea\b/, '聊天输入必须是多行 <textarea>');
  assert.match(chat, /id\s*=\s*"messageInput"/, '必须保留 id="messageInput" 自动化钩子');
  assert.match(chat, /TOFU|tofu/i, '必须包含 TOFU 信任链展示');
  assert.match(chat, /指纹|fingerprint/i, '必须展示新旧指纹对比信息');

  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  assert.match(modals, /静音|mute/i, '必须提供单会话静音入口');
  assert.match(modals, /拉黑|block/i, '必须提供拉黑入口');
  assert.match(modals, /getUserMedia/, '必须支持摄像头扫码 getUserMedia');
  assert.match(modals, /\.stop\s*\(\s*\)/, '关闭扫码时必须释放视频轨 stop()');

  const mobileApp = read('mobile/app.js');
  assert.match(mobileApp, /blockedPeers/, 'mobile/app.js 必须包含纯本地拉黑 blockedPeers');
  assert.match(mobileApp, /cfw-deep-link/, 'mobile/app.js 必须监听 cfw-deep-link');
  assert.match(mobileApp, /unread/i, 'mobile/app.js 必须汇总未读');
  assert.match(mobileApp, /reduce|汇总|合计/, 'mobile/app.js 必须实现跨工作区未读汇总');
});

/* ── S6-04 桌面端托盘未读闪烁 / 任务栏 flashFrame / 开机自启与静默最小化（契约 + 运行时） ── */
await gate('S6-04 桌面端托盘未读闪烁 / flashFrame / 开机自启与静默最小化实测', async () => {
  const main = read('client/main.js');
  requireAll(main, [
    'startTrayFlash',
    'stopTrayFlash',
    'flashFrame',
    'setLoginItemSettings',
    'desktop:get-system-prefs',
    'desktop:set-system-prefs',
    'cfw:flash-frame'
  ], 'client/main.js');

  const preload = read('client/preload.js');
  requireAll(preload, [
    'flashFrame',
    'getSystemPrefs',
    'setSystemPrefs'
  ], 'client/preload.js');
  const exposedSection = preload.slice(preload.indexOf('exposeInMainWorld'));
  assert.ok(!/:\s*ipcRenderer\b|,\s*ipcRenderer\b/.test(exposedSection), 'preload.js 严禁直接暴露原始 ipcRenderer 对象');

  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-t506-main-'));
  try {
    const harness = `
      const assert = require('node:assert/strict');
      const Module = require('node:module');
      const path = require('node:path');
      const fs = require('node:fs');
      const EventEmitter = require('node:events');

      const appDataRoot = process.env.CFW_TEST_APPDATA;
      let userDataDir = path.join(appDataRoot, 'chat-for-world-client');
      const calls = {
        loginItems: [],
        flashFrame: [],
        overlayIcons: [],
        trayTooltips: [],
        trayImages: [],
        badgeCounts: [],
        windowOpts: [],
        openExternal: [],
        sentEvents: []
      };
      const registeredShortcuts = new Map();
      let mockClipboardPng = null;
      const ipcHandlers = new Map();
      const ipcListeners = new Map();
      let winFocused = false;
      let winVisible = true;
      let currentWin = null;

      class MockBrowserWindow extends EventEmitter {
        constructor(opts) {
          super();
          calls.windowOpts.push(opts);
          currentWin = this;
          this.webContents = new EventEmitter();
          this.webContents.send = (ch, payload) => { calls.sentEvents.push({ ch, payload }); };
          this.webContents.getURL = () => 'file:///index.html';
          this.webContents.isDestroyed = () => false;
          this.webContents.executeJavaScript = async () => null;
          this.webContents.setWindowOpenHandler = () => {};
        }
        loadFile() {}
        isDestroyed() { return false; }
        isFocused() { return winFocused; }
        isVisible() { return winVisible; }
        isMinimized() { return false; }
        show() { winVisible = true; this.emit('show'); }
        hide() { winVisible = false; }
        focus() { winFocused = true; this.emit('focus'); }
        flashFrame(flag) { calls.flashFrame.push(Boolean(flag)); }
        setOverlayIcon(img, desc) { calls.overlayIcons.push({ hasImg: Boolean(img), desc }); }
        setContentProtection() {}
      }
      MockBrowserWindow.fromWebContents = () => currentWin;

      class MockTray extends EventEmitter {
        constructor(img) { super(); this._img = img; }
        setToolTip(tip) { calls.trayTooltips.push(tip); }
        setContextMenu() {}
        setImage(img) { calls.trayImages.push(img); }
        destroy() {}
      }

      const appEmitter = new EventEmitter();
      const mockApp = Object.assign(appEmitter, {
        disableHardwareAcceleration() {},
        commandLine: { appendSwitch() {} },
        setPath(k, v) { if (k === 'userData') userDataDir = v; },
        getPath(k) { return k === 'appData' ? appDataRoot : userDataDir; },
        requestSingleInstanceLock() { return true; },
        setAsDefaultProtocolClient() {},
        setBadgeCount(n) { calls.badgeCounts.push(n); },
        setLoginItemSettings(opts) { calls.loginItems.push(opts); },
        getLoginItemSettings() {
          const last = calls.loginItems[calls.loginItems.length - 1];
          return { openAtLogin: Boolean(last && last.openAtLogin) };
        },
        whenReady() { return Promise.resolve(); },
        quit() {},
        exit() {}
      });

      const makeImg = (tag) => ({ _tag: tag, isEmpty: () => false });
      const electronMock = {
        app: mockApp,
        BrowserWindow: MockBrowserWindow,
        ipcMain: {
          handle(ch, fn) { ipcHandlers.set(ch, fn); },
          on(ch, fn) { ipcListeners.set(ch, fn); }
        },
        Tray: MockTray,
        Menu: { buildFromTemplate: (t) => t },
        nativeImage: {
          createFromPath: (p) => makeImg('path:' + path.basename(p)),
          createFromDataURL: (u) => makeImg('svg:' + u.length)
        },
        session: { defaultSession: {} },
        desktopCapturer: { getSources: async () => [] },
        shell: { openExternal: async (u) => { calls.openExternal.push(u); } },
        clipboard: {
          readImage: () => ({
            isEmpty: () => !mockClipboardPng,
            toPNG: () => mockClipboardPng,
            getSize: () => ({ width: 120, height: 80 })
          })
        },
        powerSaveBlocker: { start: () => 1, isStarted: () => true, stop() {} },
        powerMonitor: new EventEmitter(),
        globalShortcut: {
          register(acc, cb) { registeredShortcuts.set(acc, cb); return true; },
          unregister(acc) { registeredShortcuts.delete(acc); },
          unregisterAll() { registeredShortcuts.clear(); }
        },
        safeStorage: { isEncryptionAvailable: () => false }
      };

      const origLoad = Module._load;
      Module._load = function(request, parent, isMain) {
        if (request === 'electron') return electronMock;
        return origLoad.apply(this, arguments);
      };

      require(path.join(process.cwd(), 'client', 'main.js'));
      setImmediate(async () => {
        try {
          assert.equal(calls.windowOpts[0].show, true, '初次无偏好且非 --background 时窗口应显示');
          const initial = await ipcHandlers.get('desktop:get-system-prefs')({});
          assert.equal(initial.autoLaunch, false);
          assert.equal(initial.startMinimized, false);
          assert.equal(initial.screenshotShortcut, false);
          assert.equal(registeredShortcuts.has('Alt+Shift+A'), false);

          const updated = await ipcHandlers.get('desktop:set-system-prefs')({}, { autoLaunch: true, startMinimized: true, screenshotShortcut: true });
          assert.equal(updated.ok, true);
          assert.equal(updated.autoLaunch, true);
          assert.equal(updated.startMinimized, true);
          assert.equal(updated.screenshotShortcut, true);
          assert.equal(updated.screenshotShortcutRegistered, true);
          assert.equal(registeredShortcuts.has('Alt+Shift+A'), true, '开启全局截图快捷键必须注册 Alt+Shift+A');
          assert.ok(calls.loginItems.length >= 1, '必须调用 app.setLoginItemSettings');
          const lastLogin = calls.loginItems[calls.loginItems.length - 1];
          assert.equal(lastLogin.openAtLogin, true);
          assert.ok(lastLogin.args.includes('--background'), '启用启动最小化后 loginItem args 必须含 --background');

          const savedPrefs = JSON.parse(fs.readFileSync(path.join(userDataDir, 'desktop-prefs.json'), 'utf8'));
          assert.deepEqual(savedPrefs, { autoLaunch: true, startMinimized: true, screenshotShortcut: true });

          // 验证全局快捷键截图：既有旧剪贴板图不误发；截完新图返回窗口自动投递 cfw:clipboard-screenshot
          mockClipboardPng = Buffer.from('old-clip-png');
          if (process.platform === 'win32') {
            const shotRes = await ipcHandlers.get('desktop:trigger-screenshot')({});
            assert.equal(shotRes.ok, true);
            assert.ok(calls.openExternal.includes('ms-screenclip:'), 'Windows 截图必须拉起 ms-screenclip:');
            currentWin.focus();
            assert.equal(calls.sentEvents.filter(e => e.ch === 'cfw:clipboard-screenshot').length, 0, '剪贴板未变化时不得误发旧图');
            mockClipboardPng = Buffer.from('new-shot-png-bytes');
            currentWin.focus();
            const shots = calls.sentEvents.filter(e => e.ch === 'cfw:clipboard-screenshot');
            assert.equal(shots.length, 1, '新截图写入剪贴板后切回窗口必须投递 cfw:clipboard-screenshot');
            assert.equal(shots[0].payload.pngBase64, Buffer.from('new-shot-png-bytes').toString('base64'));
          }

          // 写入最小公开 profile 以验证再次启动时应静默隐藏到托盘
          fs.writeFileSync(path.join(userDataDir, 'app-state.json'), JSON.stringify({
            enc: false,
            data: Buffer.from(JSON.stringify({ me: { nick: 'test', fp: 'AA:BB' } }), 'utf8').toString('base64')
          }));

          // 失焦时收到未读 -> tray tooltip + badge + trayImages + flashFrame(true)
          winFocused = false;
          ipcListeners.get('cfw:set-unread-badge')({ sender: currentWin.webContents }, 3);
          assert.ok(calls.trayTooltips.includes('Chat for World · 3 条未读'));
          assert.ok(calls.badgeCounts.includes(3));
          assert.ok(calls.flashFrame.includes(true), '失焦增加未读时必须触发 flashFrame(true)');
          assert.ok(calls.trayImages.length >= 1, '失焦未读时必须切换托盘闪烁图标');

          // 聚焦窗口 -> 立即清除 flashFrame(false)
          const beforeFocusFalseCount = calls.flashFrame.filter(x => x === false).length;
          currentWin.focus();
          const afterFocusFalseCount = calls.flashFrame.filter(x => x === false).length;
          assert.ok(afterFocusFalseCount > beforeFocusFalseCount, '窗口聚焦必须清除 flashFrame(false)');

          // 聚焦状态调用 cfw:flash-frame(true) 不得触发闪烁；失焦时可触发
          const beforeFocusedFlash = calls.flashFrame.filter(x => x === true).length;
          ipcListeners.get('cfw:flash-frame')({ sender: currentWin.webContents }, true);
          assert.equal(calls.flashFrame.filter(x => x === true).length, beforeFocusedFlash, '聚焦时 cfw:flash-frame(true) 不应闪烁');
          winFocused = false;
          ipcListeners.get('cfw:flash-frame')({ sender: currentWin.webContents }, true);
          assert.equal(calls.flashFrame.filter(x => x === true).length, beforeFocusedFlash + 1, '失焦时 cfw:flash-frame(true) 应触发闪烁');

          // 清零未读 -> tooltip 恢复 + flashFrame(false)
          ipcListeners.get('cfw:set-unread-badge')({ sender: currentWin.webContents }, 0);
          assert.equal(calls.trayTooltips[calls.trayTooltips.length - 1], 'Chat for World');

          // 模拟第二次启动（已有 profile + startMinimized=true）：校验 shouldStartHidden -> show: false
          mockApp.emit('before-quit');
          delete require.cache[require.resolve(path.join(process.cwd(), 'client', 'main.js'))];
          require(path.join(process.cwd(), 'client', 'main.js'));
          setImmediate(() => {
            try {
              const secondWinOpts = calls.windowOpts[calls.windowOpts.length - 1];
              assert.equal(secondWinOpts.show, false, '已建号且开启 startMinimized 时启动窗口必须默认隐藏到托盘');
              mockApp.emit('before-quit');
              console.log('MAIN_HARNESS_OK');
              process.exit(0);
            } catch (e) {
              console.error(e);
              process.exit(1);
            }
          });
        } catch (err) {
          console.error(err);
          process.exit(1);
        }
      });
    `;
    const res = spawnSync(process.execPath, ['-e', harness], {
      cwd: ROOT,
      env: { ...process.env, CFW_TEST_APPDATA: tmpAppData },
      encoding: 'utf8',
      timeout: 8000
    });
    assert.equal(res.status, 0, `main.js 运行时自检失败: ${res.stderr || res.stdout}`);
    assert.ok((res.stdout || '').includes('MAIN_HARNESS_OK'), 'main.js 运行时自检未输出 OK 标记');
  } finally {
    fs.rmSync(tmpAppData, { recursive: true, force: true });
  }
});

/* ── S6-05 桌面端多文件拖放与 Ctrl+V 剪贴板贴图预览确认（契约 + VM 实测） ── */
await gate('S6-05 桌面端多文件拖放 / Ctrl+V 剪贴板贴图预览确认契约与 VM 实测', async () => {
  const html = read('client/renderer/index.html');
  requireAll(html, [
    'id="chatDropOverlay"',
    'id="m-media-preview"',
    'id="mediaPreviewList"',
    'id="mediaPreviewCaption"',
    'id="mediaPreviewSendBtn"',
    'id="deskStartupSettingsBlock"',
    'id="autoLaunchToggle"',
    'id="startMinimizedToggle"',
    'id="screenshotShortcutToggle"',
    'accept="image/*" multiple'
  ], 'client/renderer/index.html');

  const appJs = read('client/renderer/js/app.js');
  requireAll(appJs, [
    'sendDesktopImageFile',
    'sendDesktopAttachmentFile',
    'openMediaPreviewModal',
    'confirmMediaPreviewSend',
    'extractClipboardMediaFiles',
    'extractDroppedMediaFiles',
    'handleDesktopClipboardScreenshot',
    'clearMediaPreviewState',
    'syncDesktopSystemPrefsUI',
    'toggleDesktopAutoLaunch',
    'toggleDesktopStartMinimized',
    'toggleDesktopScreenshotShortcut'
  ], 'client/renderer/js/app.js');

  const i18nJs = read('shared/i18n.js');
  requireAll(i18nJs, [
    'desktop.autoLaunch',
    'desktop.startMinimized',
    'desktop.screenshotShortcut',
    'desktop.previewScreenshotTitle',
    'desktop.dropHint',
    'desktop.previewSendBtn'
  ], 'shared/i18n.js');

  // 从 app.js 提取预览辅助函数到 VM 沙箱实测边界行为
  const sliceStart = appJs.indexOf('/* ── T5-06：拖放多文件 & Ctrl+V 剪贴板贴图预览确认');
  const fnBlockEnd = appJs.indexOf('/* ================= 搜索与加好友', sliceStart);
  assert.ok(sliceStart > 0 && fnBlockEnd > sliceStart, 'app.js 必须包含 T5-06 预览辅助块');
  const blockSrc = appJs.slice(sliceStart, fnBlockEnd);

  const elements = new Map();
  const makeEl = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        id,
        value: '',
        textContent: '',
        innerHTML: '',
        disabled: false,
        classList: new Set(['hidden']),
        focus() {},
        contains: () => false
      });
      const el = elements.get(id);
      el.classList.add = (c) => el.classList.add ? Set.prototype.add.call(el.classList, c) : null;
      const cls = new Set(['hidden']);
      el.classList = {
        add: (c) => cls.add(c),
        remove: (c) => cls.delete(c),
        contains: (c) => cls.has(c),
        toggle: (c, f) => (f === undefined ? (cls.has(c) ? cls.delete(c) : cls.add(c)) : (f ? cls.add(c) : cls.delete(c)))
      };
    }
    return elements.get(id);
  };
  ['m-media-preview', 'mediaPreviewList', 'mediaPreviewTitle', 'mediaPreviewCount', 'mediaPreviewPeerSub', 'mediaPreviewSendBtn', 'mediaPreviewCaption'].forEach(makeEl);

  const createdUrls = [];
  const revokedUrls = [];
  const toasts = [];
  let urlSeq = 0;

  const ctx = {
    me: { fp: 'AA:BB', nick: 'Alice' },
    current: 'u:bob',
    deskLocked: false,
    $: (id) => elements.get(id) || null,
    friend: () => ({ name: 'Bob', cloudNick: 'Bob' }),
    esc: (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    fmtSize: (b) => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB',
    isDesktopImageFile: (f) => Boolean(f && String(f.type || '').startsWith('image/')),
    toast: (msg, kind) => toasts.push({ msg, kind }),
    openModal: (id) => makeEl(id).classList.remove('hidden'),
    closeModal: (id) => {
      makeEl(id).classList.add('hidden');
      if (id === 'm-media-preview') ctx.clearMediaPreviewState();
    },
    URL: {
      createObjectURL: (f) => { const u = 'blob:mock/' + (++urlSeq) + '/' + (f.name || 'clip'); createdUrls.push(u); return u; },
      revokeObjectURL: (u) => revokedUrls.push(u)
    },
    window: { CFWi18n: { getLang: () => 'zh-CN' } },
    CFWi18n: { getLang: () => 'zh-CN' },
    atob: (s) => Buffer.from(String(s || ''), 'base64').toString('binary'),
    Blob,
    File: typeof File === 'function' ? File : class MockFile extends Blob {
      constructor(parts, name, opts = {}) { super(parts, opts); this.name = name; }
    },
    setTimeout: () => 0
  };
  vm.runInNewContext(blockSrc + `
    this.extractClipboardMediaFiles = extractClipboardMediaFiles;
    this.extractDroppedMediaFiles = extractDroppedMediaFiles;
    this.handleDesktopClipboardScreenshot = handleDesktopClipboardScreenshot;
    this.openMediaPreviewModal = openMediaPreviewModal;
    this.removeMediaPreviewItem = removeMediaPreviewItem;
    this.clearMediaPreviewState = clearMediaPreviewState;
    this.getState = () => _mediaPreviewState;
  `, ctx);

  // 1) 剪贴板粘贴图片提取与去重
  const pasteImg = { name: 'image.png', size: 2048, type: 'image/png' };
  const clipFiles = ctx.extractClipboardMediaFiles({
    items: [
      { kind: 'string', getAsFile: () => null },
      { kind: 'file', getAsFile: () => pasteImg },
      { kind: 'file', getAsFile: () => ({ name: 'image.png', size: 2048, type: 'image/png' }) }
    ],
    files: [pasteImg]
  });
  assert.equal(clipFiles.length, 1, '重复剪贴板图片必须去重');

  // 打开剪贴板贴图预览并检查规范化命名与弹窗可见
  ctx.openMediaPreviewModal(clipFiles, { source: 'paste' });
  assert.equal(makeEl('m-media-preview').classList.contains('hidden'), false, '粘贴图片必须弹出预览确认框');
  assert.equal(ctx.getState().items[0].name, '剪贴板截图_1.png');
  assert.equal(makeEl('mediaPreviewTitle').textContent, '发送剪贴板截图');

  // 关闭弹窗必须释放所有 ObjectURL
  ctx.closeModal('m-media-preview');
  assert.equal(revokedUrls.length, createdUrls.length, '关闭预览窗必须 revokeObjectURL 释放内存');

  // 1b) 全局快捷键截图投递载荷直接打开「发送屏幕截图」预览窗
  const shotOk = ctx.handleDesktopClipboardScreenshot({
    pngBase64: Buffer.from('fake-png-data').toString('base64'),
    width: 320,
    height: 180
  });
  assert.equal(shotOk, true, 'handleDesktopClipboardScreenshot 必须成功打开截图预览');
  assert.equal(makeEl('m-media-preview').classList.contains('hidden'), false);
  assert.equal(makeEl('mediaPreviewTitle').textContent, '发送屏幕截图');
  ctx.closeModal('m-media-preview');
  assert.equal(revokedUrls.length, createdUrls.length, '截图预览关闭后必须零残留 ObjectURL');

  // 2) 拖拽多文件 + 目录过滤 + 超限 20 个文件拦截
  const dropRes = ctx.extractDroppedMediaFiles({
    items: [
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => ({ name: 'folder', size: 0, type: '' }) },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => ({ name: 'a.pdf', size: 5000, type: 'application/pdf' }) },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => ({ name: 'b.jpg', size: 8000, type: 'image/jpeg' }) }
    ]
  });
  assert.equal(dropRes.skippedDir, true, '拖拽目录必须被标记跳过');
  assert.equal(dropRes.files.length, 2, '拖拽目录内的有效文件必须保留');

  const batch22 = Array.from({ length: 22 }, (_, i) => ({ name: `f${i}.png`, size: 1024, type: 'image/png' }));
  ctx.openMediaPreviewModal(batch22, { source: 'drop' });
  assert.equal(ctx.getState().items.length, 20, '单次批量发送必须受 20 个文件上限保护');
  const prevRevoked = revokedUrls.length;
  const firstId = ctx.getState().items[0].id;
  ctx.removeMediaPreviewItem(firstId);
  assert.equal(ctx.getState().items.length, 19);
  assert.equal(revokedUrls.length, prevRevoked + 1, '移除单项必须释放对应 ObjectURL');
  ctx.closeModal('m-media-preview');
  assert.equal(revokedUrls.length, createdUrls.length, '全部关闭后必须零残留 ObjectURL');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nsprint6-ux-and-privacy: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
