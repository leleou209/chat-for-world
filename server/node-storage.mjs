// chat for world · Linux 独立微服务器持久化 DO 存储 + 零依赖 RFC 6455 WebSocket 桥接
// 无需任何第三方 npm 依赖，标准 Node.js 20+ 即可直接运行整套 server/src/worker.js + 6 个 Durable Objects。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function clone(v) {
  return v === undefined ? undefined : structuredClone(v);
}

export class PersistentDOStorage {
  constructor(filePath) {
    this.filePath = filePath;
    this.map = new Map();
    this._dirty = false;
    this._timer = null;
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      if (raw && typeof raw === 'object') {
        for (const [k, v] of Object.entries(raw)) this.map.set(k, v);
      }
    } catch { /* 空库或损坏文件从空启动 */ }
  }

  _scheduleSave() {
    this._dirty = true;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flushSync();
    }, 80);
    if (this._timer.unref) this._timer.unref();
  }

  flushSync() {
    if (!this._dirty) return;
    this._dirty = false;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const obj = Object.fromEntries(this.map.entries());
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  async get(key) {
    if (Array.isArray(key)) {
      const out = new Map();
      for (const k of key) if (this.map.has(k)) out.set(k, clone(this.map.get(k)));
      return out;
    }
    return this.map.has(key) ? clone(this.map.get(key)) : undefined;
  }

  async put(key, value) {
    if (key && typeof key === 'object' && !Array.isArray(key)) {
      for (const [k, v] of Object.entries(key)) this.map.set(k, clone(v));
    } else {
      this.map.set(key, clone(value));
    }
    this._scheduleSave();
  }

  async delete(key) {
    let changed = false;
    if (Array.isArray(key)) {
      let n = 0;
      for (const k of key) if (this.map.delete(k)) { n++; changed = true; }
      if (changed) this._scheduleSave();
      return n;
    }
    changed = this.map.delete(key);
    if (changed) this._scheduleSave();
    return changed;
  }

  async deleteAll() {
    if (this.map.size > 0) {
      this.map.clear();
      this._scheduleSave();
    }
  }

  async list(opts = {}) {
    let entries = [...this.map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (opts.prefix) entries = entries.filter(([k]) => k.startsWith(opts.prefix));
    if (opts.start) entries = entries.filter(([k]) => k >= opts.start);
    if (opts.startAfter) entries = entries.filter(([k]) => k > opts.startAfter);
    if (opts.end) entries = entries.filter(([k]) => k < opts.end);
    if (opts.reverse) entries.reverse();
    if (Number.isInteger(opts.limit)) entries = entries.slice(0, opts.limit);
    return new Map(entries.map(([k, v]) => [k, clone(v)]));
  }
}

export function persistentNamespaceFor(DOClass, nsName, dataDir, env) {
  const instances = new Map();
  const storages = [];
  const safeNs = nsName.replace(/[^a-zA-Z0-9._-]/g, '_');

  function instantiate(name) {
    const key = String(name);
    if (!instances.has(key)) {
      const safeKey = key.replace(/[^a-zA-Z0-9._-]/g, '_');
      const filePath = path.join(dataDir, safeNs, `${safeKey}.json`);
      const storage = new PersistentDOStorage(filePath);
      storages.push(storage);
      const state = {
        id: { name: key, toString: () => key },
        storage,
        waitUntil(p) { Promise.resolve(p).catch(() => {}); }
      };
      instances.set(key, new DOClass(state, env));
    }
    return instances.get(key);
  }

  return {
    idFromName(name) { return { name: String(name), toString: () => String(name) }; },
    get(id) {
      const inst = instantiate(id && id.name ? id.name : id);
      return { fetch: req => inst.fetch(req) };
    },
    instantiate,
    flushAll() { for (const s of storages) s.flushSync(); }
  };
}

/* ── 零依赖 RFC 6455 WebSocket 适配器（桥接 Node net.Socket ↔ DO WebSocket API） ── */
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

export class NodeSocketWebSocket {
  constructor(socket) {
    this.socket = socket;
    this.readyState = 1; // OPEN
    this._closed = false;
    this._listeners = new Map();
    this._buf = Buffer.alloc(0);

    socket.on('data', chunk => this._onData(chunk));
    socket.on('close', () => {
      this._finalizeClose(1000, '');
    });
    socket.on('error', err => {
      this._emit('error', err);
    });
  }

  accept() { /* Node socket 已在 HTTP 101 升级时就绪 */ }

  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    if (this._listeners.has(type)) this._listeners.get(type).delete(fn);
  }

  _emit(type, ev) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of set) {
      try { fn(ev); } catch { /* 隔离单监听器异常 */ }
    }
  }

  _finalizeClose(code = 1000, reason = '') {
    this.readyState = 3;
    if (this._closed) return;
    this._closed = true;
    this._emit('close', { code, reason });
  }

  send(data) {
    if (this.readyState !== 1) return;
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    const opcode = typeof data === 'string' ? 0x1 : 0x2;
    try { this.socket.write(encodeWsFrame(opcode, buf)); } catch { /* ignore */ }
  }

  ping(data = '') {
    if (this.readyState !== 1) return;
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data || []);
    const payload = buf.length > 125 ? buf.subarray(0, 125) : buf;
    try { this.socket.write(encodeWsFrame(0x9, payload)); } catch { /* ignore */ }
  }

  close(code = 1000, reason = '') {
    if (this._closed || this.readyState >= 2) {
      this._finalizeClose(code, reason);
      return;
    }
    this.readyState = 2;
    const reasonBuf = Buffer.from(String(reason || ''), 'utf8').subarray(0, 123);
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try { this.socket.write(encodeWsFrame(0x8, payload)); } catch { /* ignore */ }
    try { this.socket.end(); } catch { /* ignore */ }
    const forceDestroy = setTimeout(() => {
      try { if (!this.socket.destroyed) this.socket.destroy(); } catch { /* ignore */ }
    }, 1000);
    if (forceDestroy.unref) forceDestroy.unref();
    this._finalizeClose(code, reason);
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        payloadLen = Number(this._buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (this._buf.length < offset + maskLen + payloadLen) return;
      const maskKey = masked ? this._buf.subarray(offset, offset + 4) : null;
      offset += maskLen;
      const payload = Buffer.from(this._buf.subarray(offset, offset + payloadLen));
      this._buf = this._buf.subarray(offset + payloadLen);
      if (maskKey) {
        for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
      }
      if (opcode === 0x8) {
        this.close(1000, 'peer closed');
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        try { this.socket.write(encodeWsFrame(0xA, payload)); } catch { /* ignore */ }
        continue;
      }
      if (opcode === 0xA) {
        this._emit('pong', { data: payload });
        continue;
      }
      if (opcode === 0x1) {
        this._emit('message', { data: payload.toString('utf8') });
      } else if (opcode === 0x2) {
        this._emit('message', { data: payload });
      }
    }
  }
}

export function upgradeHttpToWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  return new NodeSocketWebSocket(socket);
}
