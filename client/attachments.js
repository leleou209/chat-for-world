// chat for world · 本地附件缓存（G1）
// 消息只保存附件元数据；附件本体写入独立目录并使用 Electron safeStorage 包裹每文件密钥。
const { app } = require('electron');
const safeStorageCompat = require('./safe-storage');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = 2;
let indexCache = null;

function rootPath() {
  return path.join(app.getPath('userData'), 'attachments');
}
function incomingPath() {
  return path.join(rootPath(), 'incoming');
}
function indexPath() {
  return path.join(rootPath(), 'index.json');
}
async function storageOk() {
  return await safeStorageCompat.isAvailable();
}
async function wrapKey(key) {
  if (await storageOk()) {
    const encrypted = await safeStorageCompat.encryptString(key.toString('base64'));
    return { encrypted: true, value: Buffer.from(encrypted).toString('base64') };
  }
  return { encrypted: false, value: key.toString('base64') };
}
async function unwrapKey(item) {
  if (!item || !item.value) throw new Error('附件密钥缺失');
  const value = item.encrypted && await storageOk()
    ? await safeStorageCompat.decryptString(Buffer.from(item.value, 'base64'))
    : item.value;
  return Buffer.from(value, 'base64');
}
function loadIndex() {
  if (indexCache) return indexCache;
  try {
    const raw = JSON.parse(fs.readFileSync(indexPath(), 'utf8'));
    if (!raw || !raw.items || typeof raw.items !== 'object') throw new Error('invalid attachment index');
    if (raw.version === 1) indexCache = { version: VERSION, items: raw.items, incoming: {} };
    else if (raw.version === VERSION && (!raw.incoming || typeof raw.incoming !== 'object')) indexCache = { ...raw, incoming: {} };
    else if (raw.version === VERSION) indexCache = raw;
    else throw new Error('invalid attachment index');
  } catch (e) {
    indexCache = { version: VERSION, items: {}, incoming: {} };
  }
  return indexCache;
}
function persistIndex() {
  fs.mkdirSync(rootPath(), { recursive: true });
  const tmp = indexPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(loadIndex(), null, 2));
  fs.renameSync(tmp, indexPath());
}
function fileNameFor(fileId) {
  return crypto.createHash('sha256').update(String(fileId)).digest('hex') + '.bin';
}
function parseDataUrl(dataUrl) {
  const value = String(dataUrl || '');
  const match = value.match(/^data:([^;,]+)?(?:;[^;,=]+=[^;,]+)*;base64,([A-Za-z0-9+/=_-]+)$/);
  if (match) {
    const normalized = match[2].replace(/-/g, '+').replace(/_/g, '/');
    return { mime: match[1] || 'application/octet-stream', bytes: Buffer.from(normalized, 'base64') };
  }
  const plain = value.match(/^data:([^;,]+)?(?:;[^;,=]+=[^;,]+)*,(.*)$/);
  if (!plain) throw new Error('附件数据格式无效');
  return { mime: plain[1] || 'application/octet-stream', bytes: Buffer.from(decodeURIComponent(plain[2]), 'utf8') };
}
function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function saveDataUrl(payload = {}) {
  const fileId = String(payload.fileId || '').trim();
  if (!/^f:[A-Za-z0-9._:-]{8,160}$/.test(fileId)) return { ok: false, error: 'invalid fileId' };
  const parsed = parseDataUrl(payload.dataUrl);
  const mime = String(payload.mime || parsed.mime || 'application/octet-stream').split(';')[0].trim().slice(0, 160) || 'application/octet-stream';
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(parsed.bytes), cipher.final()]);
  const packed = Buffer.concat([Buffer.from('CFW1'), iv, cipher.getAuthTag(), ct]);
  const fileName = fileNameFor(fileId);
  fs.mkdirSync(rootPath(), { recursive: true });
  fs.writeFileSync(path.join(rootPath(), fileName), packed);
  const encAvailable = await storageOk();
  const item = {
    fileId,
    name: String(payload.name || '未命名文件').slice(0, 260),
    mime,
    size: parsed.bytes.length,
    sha256: sha256(parsed.bytes),
    fileName,
    key: await wrapKey(key),
    encrypted: encAvailable,
    createdAt: Date.now()
  };
  loadIndex().items[fileId] = item;
  persistIndex();
  return { ok: true, fileId, name: item.name, mime: item.mime, size: item.size, sha256: item.sha256, encrypted: item.encrypted };
}

async function readBytes(fileId) {
  const item = loadIndex().items[String(fileId)];
  if (!item) return null;
  const packed = fs.readFileSync(path.join(rootPath(), item.fileName));
  if (packed.subarray(0, 4).toString() !== 'CFW1' || packed.length < 32) throw new Error('附件缓存损坏');
  const iv = packed.subarray(4, 16);
  const tag = packed.subarray(16, 32);
  const ct = packed.subarray(32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', await unwrapKey(item.key), iv);
  decipher.setAuthTag(tag);
  const bytes = Buffer.concat([decipher.update(ct), decipher.final()]);
  if (sha256(bytes) !== item.sha256) throw new Error('附件校验失败');
  return { item, bytes };
}

async function readDataUrl(fileId) {
  const result = await readBytes(fileId);
  if (!result) return { ok: false, error: 'attachment not found' };
  return { ok: true, fileId: result.item.fileId, mime: result.item.mime, size: result.item.size, sha256: result.item.sha256, dataUrl: 'data:' + result.item.mime + ';base64,' + result.bytes.toString('base64') };
}

async function readBlob(fileId) {
  const result = await readBytes(fileId);
  if (!result) return { ok: false, error: 'attachment not found' };
  const ab = result.bytes.buffer.slice(result.bytes.byteOffset, result.bytes.byteOffset + result.bytes.byteLength);
  return { ok: true, fileId: result.item.fileId, mime: result.item.mime, size: result.item.size, sha256: result.item.sha256, buffer: ab };
}

function validReceiveId(fileId) {
  return /^f:[A-Za-z0-9._:-]{8,160}$/.test(String(fileId || ''));
}
function incomingChunkPath(fileId, seq) {
  return path.join(incomingPath(), fileNameFor(String(fileId) + ':' + String(seq)) + '.part');
}
function removeIncomingFiles(entry) {
  if (!entry || !validReceiveId(entry.fileId)) return;
  const total = Math.max(0, Math.min(100000, Number(entry.totalChunks) || 0));
  for (let seq = 0; seq < total; seq++) {
    try { fs.rmSync(incomingChunkPath(entry.fileId, seq), { force: true }); } catch (e) { }
  }
}
function normalizeReceiveMeta(payload = {}) {
  const fileId = String(payload.fileId || '').trim();
  const totalChunks = Number(payload.totalChunks);
  const chunkSize = Number(payload.chunkSize || 48000);
  if (!validReceiveId(fileId)) throw new Error('invalid fileId');
  if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 100000) throw new Error('invalid totalChunks');
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > 65536) throw new Error('invalid chunkSize');
  const size = Number(payload.size);
  if (!Number.isFinite(size) || size < 0 || size > Number.MAX_SAFE_INTEGER) throw new Error('invalid attachment size');
  return {
    fileId,
    name: String(payload.name || '未命名文件').slice(0, 260),
    mime: String(payload.mime || 'application/octet-stream').slice(0, 160),
    size,
    sha256: String(payload.sha256 || '').toLowerCase().slice(0, 128),
    totalChunks,
    chunkSize,
    thumbnail: payload.thumbnail && typeof payload.thumbnail === 'object' ? payload.thumbnail : null
  };
}
async function unwrapReceiveKey(entry) {
  return await unwrapKey(entry.key);
}
async function encryptReceiveChunk(entry, seq, bytes) {
  const key = await unwrapReceiveKey(entry), iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(entry.fileId + ':' + seq, 'utf8'));
  const ct = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([Buffer.from('CFWC'), iv, cipher.getAuthTag(), ct]);
}
async function decryptReceiveChunk(entry, seq) {
  const packed = fs.readFileSync(incomingChunkPath(entry.fileId, seq));
  if (packed.subarray(0, 4).toString() !== 'CFWC' || packed.length < 32) throw new Error('附件分块缓存损坏');
  const decipher = crypto.createDecipheriv('aes-256-gcm', await unwrapReceiveKey(entry), packed.subarray(4, 16));
  decipher.setAAD(Buffer.from(entry.fileId + ':' + seq, 'utf8'));
  decipher.setAuthTag(packed.subarray(16, 32));
  return Buffer.concat([decipher.update(packed.subarray(32)), decipher.final()]);
}
async function receiveBegin(payload = {}) {
  const meta = normalizeReceiveMeta(payload), index = loadIndex(), previous = index.incoming[meta.fileId];
  if (previous && previous.totalChunks === meta.totalChunks && previous.size === meta.size && previous.sha256 === meta.sha256) {
    return { ok: true, fileId: meta.fileId, received: previous.received || [], totalChunks: previous.totalChunks, resumed: true };
  }
  if (previous) removeIncomingFiles(previous);
  fs.mkdirSync(incomingPath(), { recursive: true });
  const entry = { ...meta, key: await wrapKey(crypto.randomBytes(32)), received: [], createdAt: Date.now() };
  index.incoming[meta.fileId] = entry;
  persistIndex();
  return { ok: true, fileId: meta.fileId, received: [], totalChunks: meta.totalChunks, resumed: false };
}
async function receiveChunk(payload = {}) {
  const fileId = String(payload.fileId || ''), seq = Number(payload.seq), totalChunks = Number(payload.totalChunks), part = String(payload.part || '');
  if (!validReceiveId(fileId) || !Number.isInteger(seq) || !Number.isInteger(totalChunks) || seq < 0 || seq >= totalChunks || totalChunks < 1 || totalChunks > 100000 || !/^[A-Za-z0-9+/_-]*={0,2}$/.test(part) || part.length > 65536) throw new Error('invalid attachment chunk');
  const entry = loadIndex().incoming[fileId];
  if (!entry || entry.totalChunks !== totalChunks) throw new Error('attachment receive task not found');
  if ((entry.received || []).includes(seq)) return { ok: true, fileId, seq, duplicate: true, received: entry.received.length, totalChunks };
  const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Buffer.from(normalized, 'base64');
  if (!bytes.length && part.length) throw new Error('empty attachment chunk');
  if (Number.isFinite(Number(entry.size)) && Number(entry.receivedBytes || 0) + bytes.length > Number(entry.size)) throw new Error('attachment chunk exceeds declared size');
  fs.mkdirSync(incomingPath(), { recursive: true });
  const chunkPath = incomingChunkPath(fileId, seq);
  if (fs.existsSync(chunkPath)) {
    try {
      const existing = await decryptReceiveChunk(entry, seq);
      if (existing.length === bytes.length && crypto.timingSafeEqual(existing, bytes)) {
        entry.received = Array.from(new Set([...(entry.received || []), seq])).sort((a, b) => a - b);
        entry.receivedBytes = Math.max(Number(entry.receivedBytes || 0), bytes.length);
        persistIndex();
        return { ok: true, fileId, seq, duplicate: true, received: entry.received.length, totalChunks };
      }
    } catch (e) { }
    try { fs.rmSync(chunkPath, { force: true }); } catch (e) { }
  }
  fs.writeFileSync(chunkPath, await encryptReceiveChunk(entry, seq, bytes));
  entry.received = Array.from(new Set([...(entry.received || []), seq])).sort((a, b) => a - b);
  entry.receivedBytes = Number(entry.receivedBytes || 0) + bytes.length;
  persistIndex();
  return { ok: true, fileId, seq, duplicate: false, received: entry.received.length, totalChunks };
}
function receiveProgress(fileId) {
  const entry = loadIndex().incoming[String(fileId || '')];
  if (!entry) return { ok: false, error: 'attachment receive task not found' };
  return { ok: true, fileId: entry.fileId, received: entry.received || [], totalChunks: entry.totalChunks, receivedBytes: entry.receivedBytes || 0 };
}
async function receiveFinish(fileId) {
  const id = String(fileId || ''), index = loadIndex(), entry = index.incoming[id];
  if (!entry) return { ok: false, error: 'attachment receive task not found' };
  const received = new Set(entry.received || []), missing = [];
  for (let seq = 0; seq < entry.totalChunks && missing.length < 32; seq++) if (!received.has(seq)) missing.push(seq);
  if (missing.length || received.size !== entry.totalChunks) return { ok: false, error: 'attachment chunks missing', missing };
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const fileName = fileNameFor(id), finalPath = path.join(rootPath(), fileName), tempPath = finalPath + '.tmp';
  let fd = null, total = 0, digest = crypto.createHash('sha256');
  try {
    fs.mkdirSync(rootPath(), { recursive: true });
    fd = fs.openSync(tempPath, 'w');
    fs.writeSync(fd, Buffer.from('CFW1'));
    fs.writeSync(fd, iv);
    fs.writeSync(fd, Buffer.alloc(16)); // GCM tag is known only after the final cipher block.
    for (let seq = 0; seq < entry.totalChunks; seq++) {
      const bytes = await decryptReceiveChunk(entry, seq);
      total += bytes.length;
      digest.update(bytes);
      fs.writeSync(fd, cipher.update(bytes));
    }
    fs.writeSync(fd, cipher.final());
    fs.writeSync(fd, cipher.getAuthTag(), 0, 16, 16);
    fs.closeSync(fd); fd = null;
    const actual = digest.digest('hex');
    if (total !== Number(entry.size)) throw new Error('附件大小校验失败');
    if (entry.sha256 && actual !== entry.sha256) throw new Error('附件校验失败');
    const old = index.items[id];
    if (old) { try { fs.rmSync(path.join(rootPath(), old.fileName), { force: true }); } catch (e) { } }
    fs.renameSync(tempPath, finalPath);
    const encAvailable = await storageOk();
    index.items[id] = { fileId: id, name: entry.name, mime: entry.mime, size: total, sha256: actual, fileName, key: await wrapKey(key), encrypted: encAvailable, createdAt: entry.createdAt || Date.now() };
    delete index.incoming[id];
    persistIndex();
    removeIncomingFiles(entry);
    return { ok: true, fileId: id, name: entry.name, mime: entry.mime, size: total, sha256: actual, encrypted: encAvailable };
  } catch (error) {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { } }
    try { fs.rmSync(tempPath, { force: true }); } catch (e) { }
    throw error;
  }
}
function receiveAbort(fileId) {
  const id = String(fileId || ''), index = loadIndex(), entry = index.incoming[id];
  if (!entry) return { ok: true, existed: false };
  removeIncomingFiles(entry);
  delete index.incoming[id];
  persistIndex();
  return { ok: true, existed: true };
}
function list() {
  return { ok: true, items: Object.values(loadIndex().items).map(item => ({ ...item, key: undefined })) };
}
function remove(fileId) {
  const id = String(fileId || '');
  const item = loadIndex().items[id];
  if (!item) return { ok: true, existed: false };
  try { fs.rmSync(path.join(rootPath(), item.fileName), { force: true }); } catch (e) { return { ok: false, error: e.message }; }
  delete loadIndex().items[id];
  persistIndex();
  return { ok: true, existed: true };
}

module.exports = { saveDataUrl, readDataUrl, readBlob, receiveBegin, receiveChunk, receiveProgress, receiveFinish, receiveAbort, list, remove, rootPath, indexPath };
