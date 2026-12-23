// chat for world · Electron 主进程（B1 窗口骨架；B4 身份模块与 IPC）
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, session, desktopCapturer, shell, powerSaveBlocker, powerMonitor, globalShortcut, clipboard } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const identity = require('./identity');
const mlkem768 = require('./renderer/js/ml-kem-768.js');
const localBackup = require('./local-backup');
const appstore = require('./appstore');
const attachments = require('./attachments');
const profiles = require('./profiles');
// 多实例开发时 GPU 合成偶发白屏（Gpu Cache Creation failed）；软件渲染稳定优先
app.disableHardwareAcceleration();
// 后台隐藏到托盘或被其他窗口遮挡时禁止 Chromium 节流/冻结渲染层定时器，避免心跳停摆导致服务器误判离线
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// 锁定稳定的本地 userData 根目录（chat-for-world-client[-<id>]），杜绝因 productName/升版变更导致旧账户丢失；
// 若默认目录尚无身份文件，自动从历史遗留目录（chat for world / Chat for World）无损迁移。
const activeProfileId = profiles.idFromArg(process.argv);
const explicitProfileLaunch = profiles.explicitlySelected(process.argv);
if (activeProfileId === profiles.DEFAULT_ID) {
  try { profiles.migrateLegacyDefaultDir(); } catch (_) {}
}
app.setPath('userData', profiles.dirFor(activeProfileId));

const backgroundMode = process.argv.includes('--background');
// 锁在设置 userData 后申请：生产环境单实例，B20 的独立 profile 仍可并行联测。
const hasSingleInstanceLock = app.requestSingleInstanceLock();
let mainWindow = null;
let tray = null;
let isQuitting = false;
// 深链暂存：窗口未就绪时先存这里，did-finish-load 后推送给渲染层（绝不丢链）。
let pendingDeepLinkUrl = null;
let keepAliveBlockerId = null;
let lastUnreadCount = 0;
let trayBaseIcon = null;
let trayFlashTimer = null;
let trayFlashPhase = false;
const DEFAULT_SCREENSHOT_SHORTCUT = 'Alt+Shift+A';
let screenshotShortcutRegistered = false;
let screenshotWatchTimer = null;
let screenshotWatchDeadline = 0;
let screenshotBaselineHash = '';

function desktopPrefsPath() {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function readDesktopPrefs() {
  try {
    const raw = JSON.parse(fs.readFileSync(desktopPrefsPath(), 'utf8'));
    return {
      autoLaunch: Boolean(raw && raw.autoLaunch),
      startMinimized: Boolean(raw && raw.startMinimized),
      screenshotShortcut: Boolean(raw && raw.screenshotShortcut)
    };
  } catch (_) {
    return { autoLaunch: false, startMinimized: false, screenshotShortcut: false };
  }
}

function writeDesktopPrefs(patch = {}) {
  const cur = readDesktopPrefs();
  const next = {
    autoLaunch: patch.autoLaunch !== undefined ? Boolean(patch.autoLaunch) : cur.autoLaunch,
    startMinimized: patch.startMinimized !== undefined ? Boolean(patch.startMinimized) : cur.startMinimized,
    screenshotShortcut: patch.screenshotShortcut !== undefined ? Boolean(patch.screenshotShortcut) : cur.screenshotShortcut
  };
  const target = desktopPrefsPath();
  const tmp = target + '.tmp';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(next, null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, target);
  return next;
}

function readClipboardImageSnapshot() {
  try {
    if (!clipboard || typeof clipboard.readImage !== 'function') return null;
    const img = clipboard.readImage();
    if (!img || (typeof img.isEmpty === 'function' && img.isEmpty())) return null;
    const png = typeof img.toPNG === 'function' ? img.toPNG() : null;
    if (!png || !png.length) return null;
    const hash = crypto.createHash('sha256').update(png).digest('hex');
    const size = typeof img.getSize === 'function' ? img.getSize() : { width: 0, height: 0 };
    return { hash, png, width: Number(size && size.width) || 0, height: Number(size && size.height) || 0 };
  } catch (_) {
    return null;
  }
}

function stopScreenshotClipboardWatch() {
  if (screenshotWatchTimer) {
    clearInterval(screenshotWatchTimer);
    screenshotWatchTimer = null;
  }
  screenshotWatchDeadline = 0;
  screenshotBaselineHash = '';
}

function deliverClipboardScreenshot(snap) {
  if (!snap || !snap.png || !snap.png.length) return false;
  stopScreenshotClipboardWatch();
  showMainWindow();
  const wc = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
  if (!wc || wc.isDestroyed()) return false;
  try {
    wc.send('cfw:clipboard-screenshot', {
      pngBase64: snap.png.toString('base64'),
      width: snap.width,
      height: snap.height,
      capturedAt: Date.now()
    });
    return true;
  } catch (_) {
    return false;
  }
}

function checkClipboardForScreenshot() {
  if (!screenshotWatchTimer && !screenshotWatchDeadline) return false;
  if (Date.now() > screenshotWatchDeadline) {
    stopScreenshotClipboardWatch();
    return false;
  }
  const snap = readClipboardImageSnapshot();
  if (snap && snap.hash && snap.hash !== screenshotBaselineHash) {
    return deliverClipboardScreenshot(snap);
  }
  return false;
}

function startScreenshotClipboardWatch(baselineHash, timeoutMs = 60000) {
  stopScreenshotClipboardWatch();
  screenshotBaselineHash = String(baselineHash || '');
  screenshotWatchDeadline = Date.now() + Math.max(5000, Number(timeoutMs) || 60000);
  screenshotWatchTimer = setInterval(() => {
    checkClipboardForScreenshot();
  }, 400);
}

function runScreenshotCommand(cmd, args, baselineHash) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => { if (!settled) { settled = true; resolve(res); } };
    try {
      const child = spawn(cmd, args, { stdio: 'ignore', detached: false });
      child.once('error', (err) => {
        finish({ ok: false, error: (err && err.code === 'ENOENT') ? 'screenshot_tool_unavailable' : String((err && err.message) || err) });
      });
      child.once('close', (code) => {
        const snap = readClipboardImageSnapshot();
        if (snap && snap.hash && snap.hash !== baselineHash) {
          const delivered = deliverClipboardScreenshot(snap);
          finish({ ok: true, captured: true, delivered });
          return;
        }
        finish({ ok: code === 0, captured: false, cancelled: code !== 0 });
      });
    } catch (err) {
      finish({ ok: false, error: String((err && err.message) || err) });
    }
  });
}

async function triggerNativeScreenshot() {
  const baseline = readClipboardImageSnapshot();
  const baselineHash = baseline ? baseline.hash : '';
  if (process.platform === 'win32') {
    startScreenshotClipboardWatch(baselineHash, 60000);
    try {
      await shell.openExternal('ms-screenclip:');
      return { ok: true, method: 'ms-screenclip', watching: true };
    } catch (err) {
      stopScreenshotClipboardWatch();
      return { ok: false, error: String((err && err.message) || err) };
    }
  }
  if (process.platform === 'darwin') {
    return await runScreenshotCommand('screencapture', ['-i', '-c'], baselineHash);
  }
  if (process.platform === 'linux') {
    return await runScreenshotCommand('gnome-screenshot', ['-a', '-c'], baselineHash);
  }
  return { ok: false, error: 'unsupported_platform' };
}

function syncScreenshotShortcut(enabled) {
  const want = Boolean(enabled);
  try {
    if (!globalShortcut) {
      screenshotShortcutRegistered = false;
      return false;
    }
    if (typeof globalShortcut.unregister === 'function') {
      try { globalShortcut.unregister(DEFAULT_SCREENSHOT_SHORTCUT); } catch (_) {}
    }
    if (!want) {
      screenshotShortcutRegistered = false;
      return true;
    }
    if (typeof globalShortcut.register === 'function') {
      const ok = globalShortcut.register(DEFAULT_SCREENSHOT_SHORTCUT, () => {
        triggerNativeScreenshot().catch(() => {});
      });
      screenshotShortcutRegistered = (ok !== false);
      return screenshotShortcutRegistered;
    }
  } catch (e) {
    console.warn('[main] screenshot shortcut sync failed:', e && e.message || e);
  }
  screenshotShortcutRegistered = false;
  return false;
}

function loginItemLaunchConfig(prefs) {
  const execPath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  const args = [];
  if (process.defaultApp) args.push(path.resolve(__dirname));
  if (activeProfileId !== profiles.DEFAULT_ID) args.push('--cfw-profile=' + activeProfileId);
  if (prefs && prefs.startMinimized) args.push('--background');
  return { execPath, args };
}

function applyLoginItemSettings(prefs) {
  const { execPath, args } = loginItemLaunchConfig(prefs);
  try {
    if (typeof app.setLoginItemSettings === 'function') {
      app.setLoginItemSettings({
        openAtLogin: Boolean(prefs && prefs.autoLaunch),
        path: execPath,
        args
      });
      return true;
    }
  } catch (e) {
    console.warn('[main] setLoginItemSettings failed:', e && e.message || e);
  }
  return false;
}

if (!hasSingleInstanceLock) {
  app.quit();
}
// 冷启动深链（Windows/Linux 会把 cfw:// 链接作为启动参数传入）
pendingDeepLinkUrl = extractDeepLink(process.argv);

async function createWindow() {
  const saved = await appstore.loadPublic();
  const hasProfile = !!(saved && saved.data && saved.data.me && (saved.data.me.fp || saved.data.me.nick || saved.data.me.code));
  const sysPrefs = readDesktopPrefs();
  const shouldStartHidden = !explicitProfileLaunch && (backgroundMode || sysPrefs.startMinimized) && hasProfile;
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#F7F8F5',
    show: !shouldStartHidden,
    frame: false,
    autoHideMenuBar: true,
    title: 'Chat for World',
    icon: path.join(__dirname, 'build', process.platform === 'win32' ? 'icon-v2.ico' : 'icon-v2.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  mainWindow = win;
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', () => {
    if (pendingDeepLinkUrl) {
      const url = pendingDeepLinkUrl;
      pendingDeepLinkUrl = null;
      try { win.webContents.send('cfw:deep-link', url); } catch (_) { pendingDeepLinkUrl = url; }
    }
  });
  win.on('focus', () => {
    stopTrayFlash();
    clearWindowFlashFrame(win);
    checkClipboardForScreenshot();
  });
  win.on('show', () => {
    notifyRendererResume('window-show');
    stopTrayFlash();
    clearWindowFlashFrame(win);
    checkClipboardForScreenshot();
  });
  win.on('restore', () => notifyRendererResume('window-restore'));
  win.on('close', (event) => {
    // QQ/Codex 风格：关闭窗口只隐藏，托盘菜单中的“退出并下线”才真正退出进程。
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  createTray();
  // 开发诊断：渲染层 console 转发到主进程 stdout（Electron 35+ 单参数事件签名）
  win.webContents.on('console-message', (event) => {
    const message = event && event.message !== undefined ? event.message : '';
    const line = event && event.lineNumber !== undefined ? event.lineNumber : 0;
    const sourceId = (event && event.sourceId) || '';
    console.log('[renderer]', message, '(', String(sourceId).split(/[\\/]/).pop() + ':' + line, ')');
  });
  // 开发验收可显式设置 CFW_DEV_AUTOFILL=1；正式包默认不替用户填写首启向导。
  if (process.env.CFW_DEV_AUTOFILL === '1') {
    const nick = process.env.CFW_DEV_NICK || 'niki';
    win.webContents.on('did-finish-load', () => {
      win.webContents.executeJavaScript('(function(){window.__DEV_AUTOFILL__=true;if(window.__restored)return "restored";const n=document.getElementById("wzNick");if(!n)return "no-wizard";n.value=' + JSON.stringify(nick) + ';document.getElementById("wzPassword").value="cfw-dev-autofill-1";document.getElementById("wzPasswordConfirm").value="cfw-dev-autofill-1";wz1Check();wzFinish(false).then(function(){enterApp();return "wizard-auto";});return "wizard-auto-started";})()')
        .then(r => console.log('[wizard-dev]', r)).catch(err => console.log('[wizard-dev-err]', String(err)));
      setTimeout(() => {
        win.webContents.executeJavaScript('JSON.stringify({wizardCls:document.getElementById("wizard").className, screenAppHidden:document.getElementById("screen-app").classList.contains("hidden"), sessKeys:Object.keys(sessions).length, friendsN:friends.length})')
          .then(r => console.log('[diag-dev]', r)).catch(err => console.log('[diag-dev-err]', String(err)));
      }, 3500);
    });
  }
}

function notifyRendererResume(reason = 'main-resume') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const wc = mainWindow.webContents;
  if (!wc || wc.isDestroyed()) return;
  wc.executeJavaScript('window.NET && typeof window.NET.resume === "function" && window.NET.resume(' + JSON.stringify(String(reason || 'main-resume')) + ')').catch(() => {});
}

function startKeepAliveBlocker() {
  try {
    if (powerSaveBlocker && (keepAliveBlockerId === null || !powerSaveBlocker.isStarted(keepAliveBlockerId))) {
      // prevent-app-suspension：防止系统 EcoQoS / App Nap 挂起后台托盘进程，但不阻止显示器正常息屏
      keepAliveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } catch (e) { console.warn('[main] powerSaveBlocker start failed:', e && e.message || e); }
}

function stopKeepAliveBlocker() {
  try {
    if (powerSaveBlocker && keepAliveBlockerId !== null && powerSaveBlocker.isStarted(keepAliveBlockerId)) {
      powerSaveBlocker.stop(keepAliveBlockerId);
    }
  } catch (_) {}
  keepAliveBlockerId = null;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow().catch((err) => console.error('[main] createWindow failed:', err));
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  notifyRendererResume('tray-show');
}

/* ── OS 级 cfw:// 深度链接 ─────────────────────────────────── */
function extractDeepLink(argv) {
  const args = Array.isArray(argv) ? argv : [];
  for (let i = args.length - 1; i >= 0; i--) {
    const arg = String(args[i] || '');
    if (/^cfw:\/\//i.test(arg)) return arg;
  }
  return null;
}

function deliverDeepLink(url) {
  if (!url) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingDeepLinkUrl = url; // 窗口还没建好：暂存，did-finish-load 后补发
    return;
  }
  // 不在此处清空：即使推送早于渲染层挂载监听，渲染层仍可通过 consumePendingDeepLink() 取回；
  // 渲染层按 URL 去重，重复消费不会二次弹窗。
  try { mainWindow.webContents.send('cfw:deep-link', String(url)); } catch (_) {}
  pendingDeepLinkUrl = url;
}

/* ── 托盘提示、未读闪烁 & Windows 任务栏未读角标 ─────────────── */
function clearWindowFlashFrame(win) {
  if (!win || win.isDestroyed()) return;
  try {
    if (typeof win.flashFrame === 'function') win.flashFrame(false);
  } catch (_) {}
}

function stopTrayFlash() {
  if (trayFlashTimer) {
    clearInterval(trayFlashTimer);
    trayFlashTimer = null;
  }
  trayFlashPhase = false;
  if (tray && trayBaseIcon && !trayBaseIcon.isEmpty()) {
    try { tray.setImage(trayBaseIcon); } catch (_) {}
  }
}

function startTrayFlash(count) {
  if (!tray) return;
  const badgeImg = buildUnreadBadgeImage(count);
  if (!badgeImg || badgeImg.isEmpty() || !trayBaseIcon || trayBaseIcon.isEmpty()) return;
  if (trayFlashTimer) {
    clearInterval(trayFlashTimer);
    trayFlashTimer = null;
  }
  trayFlashPhase = true;
  try { tray.setImage(badgeImg); } catch (_) {}
  trayFlashTimer = setInterval(() => {
    if (!tray) { stopTrayFlash(); return; }
    trayFlashPhase = !trayFlashPhase;
    try {
      tray.setImage(trayFlashPhase ? badgeImg : trayBaseIcon);
    } catch (_) {
      stopTrayFlash();
    }
  }, 850);
}

function buildUnreadBadgeImage(count) {
  const n = Math.max(1, Math.min(999, Number(count) || 0));
  const label = n > 99 ? '99+' : String(n);
  const fontSize = label.length >= 3 ? 12 : 15;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32">'
    + '<circle cx="16" cy="16" r="16" fill="#dc2626"/>'
    + '<text x="16" y="' + (label.length >= 3 ? 21 : 22) + '" font-size="' + fontSize + '" font-family="Arial, sans-serif" '
    + 'font-weight="700" fill="#ffffff" text-anchor="middle">' + label + '</text></svg>';
  return nativeImage.createFromDataURL('data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64'));
}

function setUnreadBadge(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const prev = lastUnreadCount;
  lastUnreadCount = n;
  try {
    if (tray) tray.setToolTip(n > 0 ? ('Chat for World · ' + n + ' 条未读') : 'Chat for World');
  } catch (_) {}
  try {
    if (typeof app.setBadgeCount === 'function') app.setBadgeCount(n);
  } catch (_) {}
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  if (process.platform === 'win32' && win) {
    try {
      if (n > 0) {
        win.setOverlayIcon(buildUnreadBadgeImage(n), n > 99 ? '99+ 条未读' : (n + ' 条未读'));
      } else {
        win.setOverlayIcon(null, '');
      }
    } catch (_) {}
  }
  const unfocused = !win || !win.isFocused() || !win.isVisible();
  if (n > 0 && unfocused) {
    startTrayFlash(n);
    if (n > prev && win) {
      try {
        if (typeof win.flashFrame === 'function') win.flashFrame(true);
      } catch (_) {}
    }
  } else {
    stopTrayFlash();
    if (n === 0 && win) clearWindowFlashFrame(win);
  }
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon-v2.ico' : 'icon-v2.png');
  const icon = nativeImage.createFromPath(iconPath);
  trayBaseIcon = icon;
  tray = new Tray(icon);
  tray.setToolTip('Chat for World');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 Chat for World', click: showMainWindow },
    { type: 'separator' },
    { label: '退出并下线', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('click', showMainWindow);
}

app.on('web-contents-created', (event, contents) => {
  contents.on('will-navigate', (navEvent, navUrl) => {
    if (!String(navUrl || '').startsWith('file://')) navEvent.preventDefault();
  });
  if (typeof contents.setWindowOpenHandler === 'function') {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }
});

if (hasSingleInstanceLock) {
  app.on('second-instance', (event, argv) => {
    const url = extractDeepLink(argv);
    showMainWindow();
    if (url) deliverDeepLink(url);
  });
}
// macOS：从 Dock/浏览器唤起 cfw:// 链接
app.on('open-url', (event, url) => {
  event.preventDefault();
  showMainWindow();
  deliverDeepLink(String(url || ''));
});

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  // 注册 OS 级 cfw:// 协议（dev 模式下可能抛错，安全包裹）
  try { app.setAsDefaultProtocolClient('cfw'); } catch (e) { console.warn('[main] setAsDefaultProtocolClient failed:', e && e.message || e); }
  try {
    const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications']);
    if (session && session.defaultSession) {
      if (typeof session.defaultSession.setPermissionRequestHandler === 'function') {
        session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
          const url = String((webContents && webContents.getURL && webContents.getURL()) || '');
          callback(url.startsWith('file://') && ALLOWED_PERMISSIONS.has(permission));
        });
      }
      if (typeof session.defaultSession.setDisplayMediaRequestHandler === 'function') {
        session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
          desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
            if (sources && sources.length) {
              const grant = { video: sources[0] };
              if (request && request.audioRequested) grant.audio = 'loopback';
              callback(grant);
            } else {
              callback({});
            }
          }).catch(() => callback({}));
        });
      }
    }
  } catch (e) { console.warn('[main] permission handler init failed:', e && e.message || e); }
  await identity.init();
  profiles.ensure(activeProfileId, { nick: identity.get().nick });
  ipcMain.handle('identity:get', () => identity.publicInfo());
  ipcMain.handle('identity:reset', () => identity.reset());
  ipcMain.handle('identity:set', async (e, patch) => {
    const next = await identity.setFields(patch || {});
    if (patch && (Object.prototype.hasOwnProperty.call(patch, 'nick') || Object.prototype.hasOwnProperty.call(patch, 'label'))) {
      profiles.ensure(activeProfileId, { nick: next.nick, label: patch.label });
    }
    return next;
  });
  // 新设备恢复：私钥只在主进程读取，用用户密码派生 AES-GCM 密钥后上传密文包。
  ipcMain.handle('identity:create-recovery', (e, password) => {
    if (typeof password !== 'string' || password.length < 8) throw new Error('登录密码至少需要 8 位');
    const id = identity.get();
    const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
    const key = crypto.pbkdf2Sync(password, salt, 210000, 32, 'sha256');
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const clear = Buffer.from(JSON.stringify({
      privateJwk: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv },
      publicJwk: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub },
      mlkem768: id.mlkem768 || null,
      fp: id.fp
    }), 'utf8');
    const ct = Buffer.concat([cipher.update(clear), cipher.final(), cipher.getAuthTag()]);
    return { salt: salt.toString('base64'), iv: iv.toString('base64'), ct: ct.toString('base64') };
  });
  // G3-I01：端侧本地密码加密迁移包导出/导入（私钥不出主进程，密码永不发往服务器）
  ipcMain.handle('identity:export-backup', (e, { password, extra } = {}) => {
    const id = identity.get();
    return localBackup.sealLocalBackup({
      privateJwk: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv },
      publicJwk: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub },
      fp: id.fp,
      localNick: (extra && extra.localNick) || id.nick || '',
      friends: (extra && extra.friends) || [],
      servers: (extra && extra.servers) || []
    }, password);
  });
  ipcMain.handle('identity:import-backup', async (e, { backup, password } = {}) => {
    const restored = localBackup.openLocalBackup(backup, password);
    const info = await identity.restoreFromX25519({
      x: restored.publicJwk.x,
      d: restored.privateJwk.d,
      nick: restored.localNick || null
    });
    if (restored.localNick) {
      profiles.ensure(activeProfileId, { nick: restored.localNick });
    }
    return {
      ok: true,
      identity: info,
      localNick: restored.localNick,
      friends: restored.friends,
      servers: restored.servers
    };
  });
  ipcMain.handle('profile:list', () => profiles.list(activeProfileId));
  ipcMain.handle('profile:launch-context', () => ({
    activeId: activeProfileId,
    explicitProfile: explicitProfileLaunch,
    profiles: profiles.list(activeProfileId)
  }));
  ipcMain.handle('profile:create', (e, label) => {
    const base = profiles.sanitizeId(label) === profiles.DEFAULT_ID ? 'account' : profiles.sanitizeId(label);
    let id = base;
    let n = 2;
    while (profiles.list(activeProfileId).some(p => p.id === id)) id = base + '-' + n++;
    profiles.ensure(id, { label: String(label || '').trim() || id });
    return { ok: true, id };
  });
  ipcMain.handle('profile:switch', (e, requestedId) => {
    const id = profiles.sanitizeId(requestedId);
    if (id === activeProfileId) return { ok: true, current: true };
    const args = process.argv.slice(1).filter(a => !a.startsWith('--cfw-profile=') && a !== '--background');
    args.push('--cfw-profile=' + id);
    const relaunchOpts = { args };
    // electron-builder 便携版从临时目录解压运行，退出后临时目录即被清理；必须以 PORTABLE_EXECUTABLE_FILE 重启外层便携 exe。
    if (process.env.PORTABLE_EXECUTABLE_FILE) {
      relaunchOpts.execPath = process.env.PORTABLE_EXECUTABLE_FILE;
    }
    app.relaunch(relaunchOpts);
    isQuitting = true;
    app.exit(0);
    return { ok: true, id };
  });
  // B12：应用数据（好友/会话/收藏/空间）加密持久化
  ipcMain.handle('appstore:save', (e, json) => appstore.save(json));
  ipcMain.handle('appstore:load', () => appstore.loadPublic());
  ipcMain.handle('appstore:clear', () => appstore.clear());
  ipcMain.handle('attachments:save-data-url', (e, payload) => attachments.saveDataUrl(payload || {}));
  ipcMain.handle('attachments:read-data-url', (e, fileId) => attachments.readDataUrl(fileId));
  ipcMain.handle('attachments:read-blob', (e, fileId) => attachments.readBlob(fileId));
  ipcMain.handle('attachments:receive-begin', (e, payload) => attachments.receiveBegin(payload || {}));
  ipcMain.handle('attachments:receive-chunk', (e, payload) => attachments.receiveChunk(payload || {}));
  ipcMain.handle('attachments:receive-progress', (e, fileId) => attachments.receiveProgress(fileId));
  ipcMain.handle('attachments:receive-finish', (e, fileId) => attachments.receiveFinish(fileId));
  ipcMain.handle('attachments:receive-abort', (e, fileId) => attachments.receiveAbort(fileId));
  ipcMain.handle('attachments:list', () => attachments.list());
  ipcMain.handle('attachments:remove', (e, fileId) => attachments.remove(fileId));
  ipcMain.on('window:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.on('window:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.isMaximized() ? win.unmaximize() : win.maximize();
  });
  ipcMain.on('window:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });
  // 物理隐私保护：窗口内容保护（防录屏/截屏，平台支持时生效）
  ipcMain.on('cfw:set-content-protection', (event, enabled) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    try {
      if (typeof win.setContentProtection === 'function') win.setContentProtection(Boolean(enabled));
    } catch (_) {}
  });
  // 托盘提示 + Windows 任务栏未读角标 & 闪烁
  ipcMain.on('cfw:set-unread-badge', (event, count) => setUnreadBadge(count));
  ipcMain.on('cfw:flash-frame', (event, enabled) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (enabled) {
      if (!win.isFocused() || !win.isVisible()) {
        try { if (typeof win.flashFrame === 'function') win.flashFrame(true); } catch (_) {}
      }
    } else {
      clearWindowFlashFrame(win);
    }
  });
  ipcMain.handle('desktop:get-system-prefs', () => {
    const prefs = readDesktopPrefs();
    let osOpenAtLogin = prefs.autoLaunch;
    try {
      if (typeof app.getLoginItemSettings === 'function') {
        const { execPath, args } = loginItemLaunchConfig(prefs);
        const st = app.getLoginItemSettings({ path: execPath, args });
        if (st && typeof st.openAtLogin === 'boolean') osOpenAtLogin = st.openAtLogin;
      }
    } catch (_) {}
    return {
      autoLaunch: prefs.autoLaunch || osOpenAtLogin,
      startMinimized: prefs.startMinimized,
      screenshotShortcut: prefs.screenshotShortcut,
      screenshotShortcutRegistered,
      screenshotAccelerator: DEFAULT_SCREENSHOT_SHORTCUT,
      supported: process.platform === 'win32' || process.platform === 'darwin'
    };
  });
  ipcMain.handle('desktop:set-system-prefs', (_event, patch) => {
    const safePatch = (patch && typeof patch === 'object') ? patch : {};
    const next = writeDesktopPrefs({
      autoLaunch: safePatch.autoLaunch,
      startMinimized: safePatch.startMinimized,
      screenshotShortcut: safePatch.screenshotShortcut
    });
    const loginItemApplied = applyLoginItemSettings(next);
    const shortcutApplied = syncScreenshotShortcut(next.screenshotShortcut);
    return {
      ok: true,
      autoLaunch: next.autoLaunch,
      startMinimized: next.startMinimized,
      screenshotShortcut: next.screenshotShortcut,
      screenshotShortcutRegistered,
      screenshotAccelerator: DEFAULT_SCREENSHOT_SHORTCUT,
      shortcutApplied,
      loginItemApplied
    };
  });
  ipcMain.handle('desktop:trigger-screenshot', () => triggerNativeScreenshot());
  ipcMain.handle('cfw:consume-pending-deep-link', () => {
    const url = pendingDeepLinkUrl;
    pendingDeepLinkUrl = null;
    return url;
  });
  // B9：ECDH 派生与好友的对称密钥（X25519 + SHA256），交给渲染层做 AES-GCM（v1 兼容）
  ipcMain.handle('crypto:shared', (e, peerPubB64url) => {
    const id = identity.get();
    const priv = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv }, format: 'jwk' });
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peerPubB64url }, format: 'jwk' });
    const shared = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
    return crypto.createHash('sha256').update(shared).digest('base64');
  });
  // Hybrid PQC (FIPS 203)：X25519 + ML-KEM-768 封装派生 32B AES-256 密钥（私钥不出主进程）
  ipcMain.handle('crypto:shared-hybrid-encaps', (e, peerX25519B64url, peerMlKemEkB64url) => {
    const id = identity.get();
    const priv = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv }, format: 'jwk' });
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peerX25519B64url }, format: 'jwk' });
    const xRaw = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
    const ekBytes = mlkem768.b64urlToBytes(peerMlKemEkB64url);
    const { ct, ss } = mlkem768.encaps(ekBytes);
    const hybridKey = mlkem768.combineHybridSecret(xRaw, ss);
    return {
      keyB64: Buffer.from(hybridKey).toString('base64'),
      pqCtB64url: mlkem768.bytesToB64url(ct)
    };
  });
  // Hybrid PQC (FIPS 203)：X25519 + ML-KEM-768 解封装派生 32B AES-256 密钥（dk 私钥不出主进程）
  ipcMain.handle('crypto:shared-hybrid-decaps', (e, peerX25519B64url, pqCtB64url) => {
    const id = identity.get();
    if (!id.mlkem768 || !id.mlkem768.dk) throw new Error('本地缺少 ML-KEM-768 解封装私钥');
    const priv = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv }, format: 'jwk' });
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peerX25519B64url }, format: 'jwk' });
    const xRaw = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
    const dkBytes = mlkem768.b64urlToBytes(id.mlkem768.dk);
    const ctBytes = mlkem768.b64urlToBytes(pqCtB64url);
    const pqSs = mlkem768.decaps(dkBytes, ctBytes);
    const hybridKey = mlkem768.combineHybridSecret(xRaw, pqSs);
    return Buffer.from(hybridKey).toString('base64');
  });

  // 安全更新 IPC：显式按需拉取 JSON / 流式下载并强制 SHA-256 校验 / 受限打开安装包
  const UPDATE_DIR = path.resolve(path.join(os.tmpdir(), 'cfw-updates'));
  const MAX_UPDATE_JSON_BYTES = 256 * 1024;
  const UPDATE_JSON_TIMEOUT_MS = 10000;

  function loadCfwVersionInfo() {
    let raw = null;
    try {
      raw = require(path.join(__dirname, 'renderer', 'js', 'version.js'));
    } catch (_) {
      try {
        raw = require(path.join(__dirname, '..', 'shared', 'version.js'));
      } catch (__) {
        raw = null;
      }
    }
    const ext = String((raw && (raw.external || raw.version)) || '0.20');
    return {
      version: ext,
      external: ext,
      semver: String((raw && raw.semver) || '0.2.0'),
      protocol: Number(raw && raw.protocol) || 2,
      channel: String((raw && raw.channel) || 'stable'),
      repo: String((raw && raw.repo) || 'leleou209/chat-for-world'),
      platform: process.platform,
      arch: process.arch
    };
  }

  function isSafeUpdateUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || '').trim());
      if (u.protocol === 'https:') return true;
      if (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) return true;
      return false;
    } catch (_) {
      return false;
    }
  }

  function isStrictHttpsUrl(rawUrl) {
    try {
      const u = new URL(String(rawUrl || '').trim());
      return u.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  function sanitizeUpdateFileName(fileName) {
    const base = path.basename(String(fileName || '').trim() || 'chat-for-world-update.bin');
    const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
    return cleaned.slice(0, 128) || 'chat-for-world-update.bin';
  }

  function isInsideUpdateDir(targetPath) {
    const resolved = path.resolve(String(targetPath || ''));
    const prefix = UPDATE_DIR.endsWith(path.sep) ? UPDATE_DIR : UPDATE_DIR + path.sep;
    if (process.platform === 'win32') {
      return resolved.toLowerCase().startsWith(prefix.toLowerCase());
    }
    return resolved.startsWith(prefix);
  }

  ipcMain.handle('updater:get-version', () => loadCfwVersionInfo());

  ipcMain.handle('updater:fetch-json', async (event, rawUrl) => {
    if (!isSafeUpdateUrl(rawUrl)) {
      throw new Error('invalid_url');
    }
    const info = loadCfwVersionInfo();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), UPDATE_JSON_TIMEOUT_MS);
    try {
      const resp = await fetch(new URL(String(rawUrl).trim()).toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': `chat-for-world/${info.external}`
        },
        credentials: 'omit',
        redirect: 'follow',
        signal: ctrl.signal
      });
      if (resp.url && !isSafeUpdateUrl(resp.url)) {
        throw new Error('unsafe_redirect');
      }
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const contentLen = Number(resp.headers.get('content-length') || 0);
      if (contentLen > MAX_UPDATE_JSON_BYTES) {
        throw new Error('response_too_large');
      }
      const chunks = [];
      let total = 0;
      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > MAX_UPDATE_JSON_BYTES) {
            try { await reader.cancel(); } catch (_) {}
            throw new Error('response_too_large');
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const ab = await resp.arrayBuffer();
        if (ab.byteLength > MAX_UPDATE_JSON_BYTES) {
          throw new Error('response_too_large');
        }
        chunks.push(Buffer.from(ab));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      return JSON.parse(text);
    } finally {
      clearTimeout(timer);
    }
  });

  ipcMain.handle('updater:download-and-verify', async (event, payload = {}) => {
    const { url, sha256, fileName } = payload || {};
    if (!isSafeUpdateUrl(url)) {
      return { ok: false, error: 'invalid_url' };
    }
    const expectedSha = typeof sha256 === 'string' ? sha256.trim().toLowerCase() : '';
    if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
      return { ok: false, error: 'invalid_sha256' };
    }

    const info = loadCfwVersionInfo();
    const safeName = sanitizeUpdateFileName(fileName);
    fs.mkdirSync(UPDATE_DIR, { recursive: true });
    const destPath = path.resolve(path.join(UPDATE_DIR, safeName));
    if (!isInsideUpdateDir(destPath)) {
      return { ok: false, error: 'invalid_dest_path' };
    }

    const emitProgress = (received, total) => {
      const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
      const targetContents = (mainWindow && !mainWindow.isDestroyed())
        ? mainWindow.webContents
        : (event && event.sender && !event.sender.isDestroyed() ? event.sender : null);
      if (targetContents) {
        try {
          targetContents.send('cfw:update-progress', { received, total, pct });
        } catch (_) {}
      }
    };

    const cleanupFile = () => {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch (_) {}
    };

    const ctrl = new AbortController();
    const dlTimer = setTimeout(() => ctrl.abort(), 10 * 60 * 1000);
    let writeStream = null;
    try {
      const resp = await fetch(new URL(String(url).trim()).toString(), {
        method: 'GET',
        headers: { 'User-Agent': `chat-for-world/${info.external}` },
        credentials: 'omit',
        redirect: 'follow',
        signal: ctrl.signal
      });
      if (resp.url && !isSafeUpdateUrl(resp.url)) {
        return { ok: false, error: 'unsafe_redirect' };
      }
      if (!resp.ok) {
        return { ok: false, error: `http_${resp.status}` };
      }

      const total = Number(resp.headers.get('content-length') || 0);
      const hash = crypto.createHash('sha256');
      writeStream = fs.createWriteStream(destPath);
      const streamErrorPromise = new Promise((_, reject) => {
        writeStream.once('error', reject);
      });

      let received = 0;
      let lastEmit = 0;
      emitProgress(0, total);

      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          const buf = Buffer.from(value);
          hash.update(buf);
          received += buf.byteLength;
          if (!writeStream.write(buf)) {
            await Promise.race([
              new Promise((resolve) => writeStream.once('drain', resolve)),
              streamErrorPromise
            ]);
          }
          const now = Date.now();
          if (now - lastEmit >= 120) {
            lastEmit = now;
            emitProgress(received, total);
          }
        }
      } else {
        const ab = await resp.arrayBuffer();
        const buf = Buffer.from(ab);
        hash.update(buf);
        received = buf.byteLength;
        writeStream.write(buf);
      }

      await Promise.race([
        new Promise((resolve, reject) => {
          writeStream.once('finish', resolve);
          writeStream.once('error', reject);
          writeStream.end();
        }),
        streamErrorPromise
      ]);
      writeStream = null;
      emitProgress(received, total || received);

      const computed = hash.digest('hex').toLowerCase();
      if (computed !== expectedSha) {
        cleanupFile();
        return { ok: false, error: 'sha256_mismatch' };
      }
      return { ok: true, filePath: destPath, sha256: computed, size: received };
    } catch (err) {
      if (writeStream) {
        try { writeStream.destroy(); } catch (_) {}
      }
      cleanupFile();
      return { ok: false, error: String((err && err.message) || err || 'download_failed') };
    } finally {
      clearTimeout(dlTimer);
    }
  });

  ipcMain.handle('updater:open-installer', async (event, filePath) => {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return { ok: false, error: 'invalid_path' };
    }
    const resolved = path.resolve(filePath);
    if (!isInsideUpdateDir(resolved) || !fs.existsSync(resolved)) {
      return { ok: false, error: 'invalid_installer_path' };
    }
    try {
      const st = fs.statSync(resolved);
      if (!st.isFile()) return { ok: false, error: 'not_a_file' };
    } catch (_) {
      return { ok: false, error: 'stat_failed' };
    }
    if (resolved.toLowerCase().endsWith('.zip')) {
      shell.showItemInFolder(resolved);
      return { ok: true, action: 'revealed' };
    }
    const openErr = await shell.openPath(resolved);
    if (openErr) {
      return { ok: false, error: openErr };
    }
    return { ok: true, action: 'opened' };
  });

  ipcMain.handle('updater:open-external', async (event, rawUrl) => {
    if (!isStrictHttpsUrl(rawUrl)) {
      return { ok: false, error: 'invalid_https_url' };
    }
    await shell.openExternal(new URL(String(rawUrl).trim()).toString());
    return { ok: true };
  });
  // 快速锁屏全局快捷键 Ctrl+Shift+L（macOS 同样可用 Control+Shift+L）
  try {
    if (globalShortcut && typeof globalShortcut.register === 'function') {
      globalShortcut.register('CommandOrControl+Shift+L', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try { mainWindow.webContents.send('cfw:lock-screen'); } catch (_) {}
        }
      });
    }
  } catch (e) { console.warn('[main] globalShortcut register failed:', e && e.message || e); }
  startKeepAliveBlocker();
  try {
    const bootPrefs = readDesktopPrefs();
    if (bootPrefs.autoLaunch) applyLoginItemSettings(bootPrefs);
    if (bootPrefs.screenshotShortcut) syncScreenshotShortcut(true);
  } catch (_) {}
  try {
    if (powerMonitor && typeof powerMonitor.on === 'function') {
      powerMonitor.on('resume', () => notifyRendererResume('power-resume'));
      powerMonitor.on('unlock-screen', () => notifyRendererResume('screen-unlock'));
    }
  } catch (_) {}
  await createWindow();
  app.on('activate', () => {
    showMainWindow();
  });
}).catch((err) => {
  console.error('[main] app startup failed:', err && err.stack || err);
});

app.on('before-quit', () => {
  isQuitting = true;
  stopTrayFlash();
  stopScreenshotClipboardWatch();
  screenshotShortcutRegistered = false;
  try { if (globalShortcut && typeof globalShortcut.unregisterAll === 'function') globalShortcut.unregisterAll(); } catch (_) {}
  stopKeepAliveBlocker();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  // 主窗口关闭时由 close 处理器隐藏；只有托盘菜单“退出并下线”才结束进程。
  if (isQuitting && process.platform !== 'darwin') app.quit();
});
