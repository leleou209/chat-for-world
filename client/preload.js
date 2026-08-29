// 预加载桥（B1 占位：仅暴露版本信息；B4 起逐步加入 安全存储/密钥/IPC）
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('cfw', {
  version: '0.1.0-skeleton',
  platform: process.platform
});
