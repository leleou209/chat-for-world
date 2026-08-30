// chat for world · Electron 主进程（B1 窗口骨架；B4 身份模块与 IPC）
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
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
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
