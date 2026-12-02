// chat for world · Linux 独立微服务器持久化 DO 存储 + 零依赖 RFC 6455 WebSocket 桥接
// 无需任何第三方 npm 依赖，标准 Node.js 20+ 即可直接运行整套 server/src/worker.js + 6 个 Durable Objects。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function clone(v) {
  return v === undefined ? undefined : structuredClone(v);
}

// .bak 节流：首次（.bak 不存在）立即生成；此后每 5 分钟或每 50 次 flush 才刷新一次，
// 避免心跳/暂存高频写把「整库拷贝」放大成同频磁盘风暴。
const BAK_THROTTLE_MS = 5 * 60 * 1000;
const BAK_THROTTLE_FLUSHES = 50;

export class PersistentDOStorage {
  constructor(filePath) {
    this.filePath = filePath;
    this.map = new Map();
    this._dirty = false;
    this._timer = null;
    this._flushCount = 0;
    this._lastBakAt = 0;
    this._load();
  }

  _loadFile(p) {
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid store payload');
    return raw;
  }

  _load() {
    const bak = this.filePath + '.bak';
    if (!fs.existsSync(this.filePath)) {
      try {
        const fromBak = this._loadFile(bak);
        if (fromBak) {
          for (const [k, v] of Object.entries(fromBak)) this.map.set(k, v);
        }
      } catch { /* no valid backup */ }
      return;
    }
    try {
      const raw = this._loadFile(this.filePath);
      if (raw) {
        for (const [k, v] of Object.entries(raw)) this.map.set(k, v);
      }
      return;
    } catch (err) {
      // 主库损坏：绝不静默清空覆写，隔离损坏文件并优先从 .bak 恢复
      try {
        fs.copyFileSync(this.filePath, `${this.filePath}.corrupt.${Date.now()}`);
      } catch { /* ignore */ }
      try {
        const fromBak = this._loadFile(bak);
        if (fromBak) {
          for (const [k, v] of Object.entries(fromBak)) this.map.set(k, v);
          console.error('[PersistentDOStorage] primary corrupt, recovered from .bak:', this.filePath);
          return;
        }
      } catch { /* ignore */ }
      console.error('[PersistentDOStorage] primary corrupt and no valid .bak:', this.filePath, err && err.message);
    }
  }

  _scheduleSave() {
    this._dirty = true;
    if (this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      try { this.flushSync(); } catch (err) {
        console.error('[PersistentDOStorage] flushSync failed:', this.filePath, err && err.message);
      }
    }, 80);
    if (this._timer.unref) this._timer.unref();
  }

  flushSync() {
    if (!this._dirty) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const obj = Object.fromEntries(this.map.entries());
    const tmp = this.filePath + '.tmp';
    const bak = this.filePath + '.bak';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(obj), 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // 原子替换照旧；.bak 改为节流备份（首次立即，之后按时间/次数），主库损坏时仍可从 .bak 恢复。
    this._flushCount += 1;
    const now = Date.now();
    const bakMissing = !fs.existsSync(bak);
    const bakDue = this._flushCount >= BAK_THROTTLE_FLUSHES || now - this._lastBakAt >= BAK_THROTTLE_MS;
    if (fs.existsSync(this.filePath) && (bakMissing || bakDue)) {
      try {
        fs.copyFileSync(this.filePath, bak);
        this._lastBakAt = now;
        this._flushCount = 0;
      } catch { /* best-effort backup */ }
    }
    fs.renameSync(tmp, this.filePath);
    this._dirty = false;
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
    // RFC 6455 分片重组状态（按连接）：fragmentOpcode 0x1/0x2，chunks 仅保存数据帧负载
    this._fragmentOpcode = null;
    this._fragments = [];
    this._fragmentBytes = 0;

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

  _resetFragments() {
    this._fragmentOpcode = null;
    this._fragments = [];
    this._fragmentBytes = 0;
  }

  _emitMessage(opcode, payload) {
    if (opcode === 0x1) this._emit('message', { data: payload.toString('utf8') });
    else if (opcode === 0x2) this._emit('message', { data: payload });
  }

  _onData(chunk) {
    const MAX_WS_FRAME_BYTES = 512 * 1024;
    if (this._buf.length + chunk.length > MAX_WS_FRAME_BYTES + 1024) {
      this._buf = Buffer.alloc(0);
      this._resetFragments();
      this.close(1009, 'message too big');
      return;
    }
    this._buf = Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      // RFC 6455 §5.1：客户端发来的帧必须掩码，否则 fail-close（1002），绝不静默收下。
      if (!masked) {
        this._buf = Buffer.alloc(0);
        this._resetFragments();
        this.close(1002, 'unmasked client frame');
        return;
      }
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        const bigLen = this._buf.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_WS_FRAME_BYTES)) {
          this._buf = Buffer.alloc(0);
          this._resetFragments();
          this.close(1009, 'frame too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }
      if (payloadLen > MAX_WS_FRAME_BYTES) {
        this._buf = Buffer.alloc(0);
        this._resetFragments();
        this.close(1009, 'frame too large');
        return;
      }
      const maskLen = 4;
      if (this._buf.length < offset + maskLen + payloadLen) return;
      const maskKey = this._buf.subarray(offset, offset + 4);
      offset += maskLen;
      const payload = Buffer.from(this._buf.subarray(offset, offset + payloadLen));
      this._buf = this._buf.subarray(offset + payloadLen);
      for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
      // 控制帧：允许与分片数据帧交错，且不参与分片重组。
      if (opcode === 0x8) {
        this.close(1000, 'peer closed');
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong，同时触发 pong 活性事件刷新 DO lastSeen
        try { this.socket.write(encodeWsFrame(0xA, payload)); } catch { /* ignore */ }
        this._emit('pong', { data: payload });
        continue;
      }
      if (opcode === 0xA) {
        this._emit('pong', { data: payload });
        continue;
      }
      // 数据帧：0x1/0x2 起始，0x0 continuation 续传；FIN 决定是否结束一条消息。
      if (opcode === 0x1 || opcode === 0x2) {
        if (this._fragmentOpcode !== null) {
          this._buf = Buffer.alloc(0);
          this._resetFragments();
          this.close(1002, 'new data frame during fragmented message');
          return;
        }
        if (fin) {
          this._emitMessage(opcode, payload);
        } else {
          this._fragmentOpcode = opcode;
          this._fragments = [payload];
          this._fragmentBytes = payload.length;
        }
        continue;
      }
      if (opcode === 0x0) {
        if (this._fragmentOpcode === null) {
          this._buf = Buffer.alloc(0);
          this.close(1002, 'unexpected continuation frame');
          return;
        }
        this._fragmentBytes += payload.length;
        // 上限按**整条重组消息**累计，而不是按单帧，防止用分片绕过 512KB 预算。
        if (this._fragmentBytes > MAX_WS_FRAME_BYTES) {
          this._buf = Buffer.alloc(0);
          this._resetFragments();
          this.close(1009, 'message too big');
          return;
        }
        this._fragments.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragments);
          const messageOpcode = this._fragmentOpcode;
          this._resetFragments();
          this._emitMessage(messageOpcode, full);
        }
        continue;
      }
      // 保留 opcode：协议错误
      this._buf = Buffer.alloc(0);
      this._resetFragments();
      this.close(1002, 'unknown opcode');
      return;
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
  try {
    socket.setTimeout(0);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30000);
  } catch { /* ignore */ }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  return new NodeSocketWebSocket(socket);
}
