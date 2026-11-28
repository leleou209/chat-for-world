// chat for world · Electron 主进程（B1 窗口骨架；B4 身份模块与 IPC）
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, session, desktopCapturer } = require('electron');
const path = require('path');
const crypto = require('crypto');
const identity = require('./identity');
const localBackup = require('./local-backup');
const appstore = require('./appstore');
const attachments = require('./attachments');
const profiles = require('./profiles');
// 多实例开发时 GPU 合成偶发白屏（Gpu Cache Creation failed）；软件渲染稳定优先
app.disableHardwareAcceleration();

// B20 联测：--cfw-profile=<name> 使用独立 userData（同机双实例互不串身份）
const activeProfileId = profiles.idFromArg(process.argv);
if (activeProfileId !== profiles.DEFAULT_ID) app.setPath('userData', profiles.dirFor(activeProfileId));

const backgroundMode = process.argv.includes('--background');
// 锁在设置 userData 后申请：生产环境单实例，B20 的独立 profile 仍可并行联测。
const hasSingleInstanceLock = app.requestSingleInstanceLock();
let mainWindow = null;
let tray = null;
let isQuitting = false;

if (!hasSingleInstanceLock) {
  app.quit();
}

function createWindow() {
  const saved = appstore.loadPublic();
  const hasProfile = !!(saved && saved.data && saved.data.me && (saved.data.me.fp || saved.data.me.nick || saved.data.me.code));
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#F7F8F5',
    show: !(backgroundMode && hasProfile),
    frame: false,
    autoHideMenuBar: true,
    title: 'chat for world',
    icon: path.join(__dirname, 'build', 'icon-v2.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow = win;
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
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
  // 开发诊断：渲染层 console 转发到主进程 stdout
  win.webContents.on('console-message', (e, level, message, line, sourceId) => {
    console.log('[renderer]', message, '(', (sourceId || '').split(/[\\/]/).pop() + ':' + line, ')');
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

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  const iconPath = path.join(__dirname, 'build', 'icon-v2.ico');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip('chat for world · 后台保活中');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开 chat for world', click: showMainWindow },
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
  app.on('second-instance', () => showMainWindow());
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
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
  identity.init();
  profiles.ensure(activeProfileId, { nick: identity.get().nick });
  ipcMain.handle('identity:get', () => identity.publicInfo());
  ipcMain.handle('identity:reset', () => identity.reset());
  ipcMain.handle('identity:set', (e, patch) => {
    const next = identity.setFields(patch || {});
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
      publicJwk: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub }, fp: id.fp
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
  ipcMain.handle('identity:import-backup', (e, { backup, password } = {}) => {
    const restored = localBackup.openLocalBackup(backup, password);
    const info = identity.restoreFromX25519({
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
  // B9：ECDH 派生与好友的对称密钥（X25519 + SHA256），交给渲染层做 AES-GCM
  ipcMain.handle('crypto:shared', (e, peerPubB64url) => {
    const id = identity.get();
    const priv = crypto.createPrivateKey({ key: { kty: 'OKP', crv: 'X25519', x: id.x25519.pub, d: id.x25519.priv }, format: 'jwk' });
    const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: peerPubB64url }, format: 'jwk' });
    const shared = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
    return crypto.createHash('sha256').update(shared).digest('base64');
  });
  createWindow();
  app.on('activate', () => {
    showMainWindow();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

app.on('window-all-closed', () => {
  // 主窗口关闭时由 close 处理器隐藏；只有托盘菜单“退出并下线”才结束进程。
  if (isQuitting && process.platform !== 'darwin') app.quit();
});
