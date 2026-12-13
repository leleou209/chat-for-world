// 预加载桥（B1 占位版本信息；B4 加入身份 IPC）
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cfw', {
  version: '0.1.0-b4',
  platform: process.platform,
  identity: {
    get: () => ipcRenderer.invoke('identity:get'),
    reset: () => ipcRenderer.invoke('identity:reset'),
    set: (patch) => ipcRenderer.invoke('identity:set', patch),
    createRecovery: (password) => ipcRenderer.invoke('identity:create-recovery', password),
    exportBackup: (password, extra) => ipcRenderer.invoke('identity:export-backup', { password, extra }),
    importBackup: (backup, password) => ipcRenderer.invoke('identity:import-backup', { backup, password })
  },
  profiles: {
    list: () => ipcRenderer.invoke('profile:list'),
    launchContext: () => ipcRenderer.invoke('profile:launch-context'),
    create: (label) => ipcRenderer.invoke('profile:create', label),
    switch: (id) => ipcRenderer.invoke('profile:switch', id)
  },
  crypto: {
    shared: (peerPubB64url) => ipcRenderer.invoke('crypto:shared', peerPubB64url),
    sharedHybridEncaps: (peerX25519, peerMlKemEk) => ipcRenderer.invoke('crypto:shared-hybrid-encaps', peerX25519, peerMlKemEk),
    sharedHybridDecaps: (peerX25519, pqCt) => ipcRenderer.invoke('crypto:shared-hybrid-decaps', peerX25519, pqCt)
  },
  appstore: {
    save: (json) => ipcRenderer.invoke('appstore:save', json),
    load: () => ipcRenderer.invoke('appstore:load'),
    clear: () => ipcRenderer.invoke('appstore:clear')
  },
  attachments: {
    saveDataUrl: (payload) => ipcRenderer.invoke('attachments:save-data-url', payload),
    readDataUrl: (fileId) => ipcRenderer.invoke('attachments:read-data-url', fileId),
    readBlob: (fileId) => ipcRenderer.invoke('attachments:read-blob', fileId),
    receiveBegin: (payload) => ipcRenderer.invoke('attachments:receive-begin', payload),
    receiveChunk: (payload) => ipcRenderer.invoke('attachments:receive-chunk', payload),
    receiveProgress: (fileId) => ipcRenderer.invoke('attachments:receive-progress', fileId),
    receiveFinish: (fileId) => ipcRenderer.invoke('attachments:receive-finish', fileId),
    receiveAbort: (fileId) => ipcRenderer.invoke('attachments:receive-abort', fileId),
    list: () => ipcRenderer.invoke('attachments:list'),
    remove: (fileId) => ipcRenderer.invoke('attachments:remove', fileId)
  },
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:toggle-maximize'),
    close: () => ipcRenderer.send('window:close')
  },
  desktop: {
    // OS 级 cfw:// 深链：主进程就绪后推送；渲染层也可主动拉取一次冷启动暂存
    onDeepLink: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, url) => { try { cb(String(url || '')); } catch (_) {} };
      ipcRenderer.on('cfw:deep-link', handler);
      return () => ipcRenderer.removeListener('cfw:deep-link', handler);
    },
    consumePendingDeepLink: () => ipcRenderer.invoke('cfw:consume-pending-deep-link'),
    // 物理隐私保护（防截屏/录屏）、未读角标与任务栏闪烁
    setContentProtection: (enabled) => ipcRenderer.send('cfw:set-content-protection', !!enabled),
    setUnreadBadge: (count) => ipcRenderer.send('cfw:set-unread-badge', Number(count) || 0),
    flashFrame: (enabled) => ipcRenderer.send('cfw:flash-frame', !!enabled),
    getSystemPrefs: () => ipcRenderer.invoke('desktop:get-system-prefs'),
    setSystemPrefs: (patch) => ipcRenderer.invoke('desktop:set-system-prefs', patch),
    triggerScreenshot: () => ipcRenderer.invoke('desktop:trigger-screenshot'),
    onClipboardScreenshot: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, payload) => { try { cb(payload); } catch (_) {} };
      ipcRenderer.on('cfw:clipboard-screenshot', handler);
      return () => ipcRenderer.removeListener('cfw:clipboard-screenshot', handler);
    },
    // 主进程全局快捷键触发的快速锁屏
    onLockScreen: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = () => { try { cb(); } catch (_) {} };
      ipcRenderer.on('cfw:lock-screen', handler);
      return () => ipcRenderer.removeListener('cfw:lock-screen', handler);
    }
  },
  updater: {
    getVersion: () => ipcRenderer.invoke('updater:get-version'),
    fetchJson: (url) => ipcRenderer.invoke('updater:fetch-json', url),
    downloadAndVerify: (payload) => ipcRenderer.invoke('updater:download-and-verify', payload),
    openInstaller: (filePath) => ipcRenderer.invoke('updater:open-installer', filePath),
    openExternalUrl: (url) => ipcRenderer.invoke('updater:open-external', url),
    onProgress: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, data) => {
        try { cb(data); } catch (_) {}
      };
      ipcRenderer.on('cfw:update-progress', handler);
      return () => ipcRenderer.removeListener('cfw:update-progress', handler);
    }
  }
});
