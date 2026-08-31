// chat for world · Electron 主进程（B1 窗口骨架；B4 身份模块与 IPC）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const crypto = require('crypto');
const identity = require('./identity');
const appstore = require('./appstore');
// 多实例开发时 GPU 合成偶发白屏（Gpu Cache Creation failed）；软件渲染稳定优先
app.disableHardwareAcceleration();

// B20 联测：--cfw-profile=<name> 使用独立 userData（同机双实例互不串身份）
const profileArg = process.argv.find(a => a.startsWith('--cfw-profile='));
if (profileArg) {
  const name = profileArg.split('=')[1].replace(/[^a-zA-Z0-9_-]/g, '');
  if (name) app.setPath('userData', path.join(app.getPath('appData'), 'chat-for-world-client-' + name));
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#F7F8F5',
    autoHideMenuBar: true,
    title: 'chat for world',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 开发诊断：渲染层 console 转发到主进程 stdout
  win.webContents.on('console-message', (e, level, message, line, sourceId) => {
    console.log('[renderer]', message, '(', (sourceId || '').split(/[\\/]/).pop() + ':' + line, ')');
  });
  // 开发验收可显式设置 CFW_DEV_AUTOFILL=1；正式包默认不替用户填写首启向导。
  if (process.env.CFW_DEV_AUTOFILL === '1') {
    const nick = process.env.CFW_DEV_NICK || 'niki';
    win.webContents.on('did-finish-load', () => {
      win.webContents.executeJavaScript('(function(){if(window.__restored)return "restored";const n=document.getElementById("wzNick");if(!n)return "no-wizard";n.value=' + JSON.stringify(nick) + ';wzNickCheck();wzFinish(false).then(function(){enterApp();return "wizard-auto";});return "wizard-auto-started";})()')
        .then(r => console.log('[wizard-dev]', r)).catch(err => console.log('[wizard-dev-err]', String(err)));
      setTimeout(() => {
        win.webContents.executeJavaScript('JSON.stringify({wizardCls:document.getElementById("wizard").className, screenAppHidden:document.getElementById("screen-app").classList.contains("hidden"), sessKeys:Object.keys(sessions).length, friendsN:friends.length})')
          .then(r => console.log('[diag-dev]', r)).catch(err => console.log('[diag-dev-err]', String(err)));
      }, 3500);
    });
  }
}

app.whenReady().then(() => {
  identity.init();
  ipcMain.handle('identity:get', () => identity.publicInfo());
  ipcMain.handle('identity:reset', () => identity.reset());
  ipcMain.handle('identity:set', (e, patch) => identity.setFields(patch || {}));
  // B12：应用数据（好友/会话/收藏/空间）加密持久化
  ipcMain.handle('appstore:save', (e, json) => appstore.save(json));
  ipcMain.handle('appstore:load', () => appstore.loadPublic());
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
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
