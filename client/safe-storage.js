// chat for world · Electron safeStorage 兼容封装（优先 Electron 45+ 异步 API，兼容旧同步 API 与测试 Mock）
const { safeStorage } = require('electron');

async function isAvailable() {
  try {
    if (!safeStorage) return false;
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      return Boolean(await safeStorage.isAsyncEncryptionAvailable());
    }
    if (typeof safeStorage.isEncryptionAvailable === 'function') {
      return Boolean(safeStorage.isEncryptionAvailable());
    }
  } catch (_) {}
  return false;
}

async function encryptString(clear) {
  const str = String(clear ?? '');
  if (!safeStorage) throw new Error('safeStorage unavailable');
  if (typeof safeStorage.encryptStringAsync === 'function') {
    return await safeStorage.encryptStringAsync(str);
  }
  if (typeof safeStorage.encryptString === 'function') {
    return safeStorage.encryptString(str);
  }
  throw new Error('safeStorage.encryptString unavailable');
}

async function decryptString(buf) {
  if (!safeStorage) throw new Error('safeStorage unavailable');
  if (typeof safeStorage.decryptStringAsync === 'function') {
    const out = await safeStorage.decryptStringAsync(buf);
    return typeof out === 'string' ? out : String((out && out.result) ?? '');
  }
  if (typeof safeStorage.decryptString === 'function') {
    return safeStorage.decryptString(buf);
  }
  throw new Error('safeStorage.decryptString unavailable');
}

module.exports = { isAvailable, encryptString, decryptString };
