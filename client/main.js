// chat for world · Electron 主进程（B1 窗口骨架；B4 身份模块与 IPC）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const crypto = require('crypto');
const identity = require('./identity');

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
}

app.whenReady().then(() => {
  identity.init();
  ipcMain.handle('identity:get', () => identity.publicInfo());
  ipcMain.handle('identity:reset', () => identity.reset());
  ipcMain.handle('identity:set', (e, patch) => identity.setFields(patch || {}));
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
