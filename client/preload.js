// 预加载桥（B1 占位版本信息；B4 加入身份 IPC）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cfw', {
  version: '0.1.0-b4',
  platform: process.platform,
  identity: {
    get: () => ipcRenderer.invoke('identity:get'),
    reset: () => ipcRenderer.invoke('identity:reset'),
    set: (patch) => ipcRenderer.invoke('identity:set', patch)
  },
  crypto: {
    shared: (peerPubB64url) => ipcRenderer.invoke('crypto:shared', peerPubB64url)
  },
  appstore: {
    save: (json) => ipcRenderer.invoke('appstore:save', json),
    load: () => ipcRenderer.invoke('appstore:load')
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close')
  }
});
