// chat for world · 应用数据存储（B12）：好友/会话/收藏/空间 加密持久化
// 与 identity.js 同一套 safeStorage 机制，文件分立避免互相干扰。
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

let cache = null; // {friends, sessions, me:{nick,space,code,vc}, midSeq}

function storePath() {
  return path.join(app.getPath('userData'), 'app-state.json');
}
function storageOk() {
  try { return safeStorage.isEncryptionAvailable(); } catch (e) { return false; }
}
function encrypt(clear) {
  if (storageOk()) return { enc: true, data: safeStorage.encryptString(clear).toString('base64') };
  return { enc: false, data: Buffer.from(clear, 'utf8').toString('base64') };
}
function decrypt(raw) {
  const buf = Buffer.from(raw.data, 'base64');
  if (raw.enc && storageOk()) return safeStorage.decryptString(buf);
  return buf.toString('utf8');
}
function persist() {
  if (!cache) return;
  const p = storePath();
  const tmp = p + '.tmp';
  const bak = p + '.bak';
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(encrypt(JSON.stringify(cache)), null, 2), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (fs.existsSync(p)) {
    try { fs.copyFileSync(p, bak); } catch (e) {}
  }
  fs.renameSync(tmp, p);
}
function readAppStateFile(p) {
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const parsed = JSON.parse(decrypt(raw));
  return typeof parsed === 'string' ? JSON.parse(parsed) : parsed;
}
function load() {
  const p = storePath();
  const bak = p + '.bak';
  try {
    if (fs.existsSync(p)) {
      cache = readAppStateFile(p);
      return cache;
    }
  } catch (e) {
    try { fs.copyFileSync(p, `${p}.corrupt.${Date.now()}`); } catch (e2) {}
  }
  try {
    if (fs.existsSync(bak)) {
      cache = readAppStateFile(bak);
      return cache;
    }
  } catch (e) {}
  cache = null;
  return cache;
}
function save(patch) {
  // IPC 允许旧客户端传 JSON 字符串，新客户端直接传对象。
  try { cache = typeof patch === 'string' ? JSON.parse(patch) : patch; }
  catch (e) { return { ok: false, error: 'invalid app state' }; }
  if (!cache || typeof cache !== 'object') return { ok: false, error: 'invalid app state' };
  persist();
  return { ok: true, path: storePath(), encrypted: storageOk() };
}
function loadPublic() {
  const c = load();
  return { data: c || null, encrypted: storageOk(), storePath: storePath() };
}
function clear() {
  cache = null;
  try { fs.rmSync(storePath(), { force: true }); } catch (e) { return { ok: false, error: e.message }; }
  return { ok: true, path: storePath() };
}
module.exports = { save, loadPublic, storePath, clear };
