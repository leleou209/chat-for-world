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
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(encrypt(JSON.stringify(cache)), null, 2));
}
function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    cache = JSON.parse(decrypt(raw));
  } catch (e) { cache = null; }
  return cache;
}
function save(patch) {
  cache = patch; // 渲染层每次传全量（数据量小：文本记录）
  persist();
  return { ok: true, path: storePath(), encrypted: storageOk() };
}
function loadPublic() {
  const c = load();
  return { data: c || null, encrypted: storageOk(), storePath: storePath() };
}
module.exports = { save, loadPublic, storePath };
