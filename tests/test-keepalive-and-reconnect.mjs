#!/usr/bin/env node
// chat for world · Keep-Alive & Background Reconnect Regression Gate
//
// 纯 Node 22（零第三方依赖），端到端验证桌面端 / 服务端 / 移动端 / Android 原生保活与离线异步送达：
// 1. Desktop client/main.js 强制设置 backgroundThrottling: false、Chromium 抗后台节流开关、powerSaveBlocker 与唤醒恢复；
// 2. Server server/src/dos.js 心跳宽容窗 ONLINE_MS >= 3x 45s 心跳周期、WS_STALE_MS >= 120s，后台抖动不误判离线；
// 3. 真实拉起 server/node-server.mjs 验证异步离线密文送达：A 发密文（B 离线）→ A 断线 → B 独自重连即收密文 + pull-pending + signal-ack；
// 4. Desktop (client/renderer/js/net.js) 与 Mobile (mobile/net.js) 在 VM 沙箱内实测 visibilitychange / focus / resume 立刻探活、重连、刷新 watch/pull-pending 与响应服务端 JSON ping；
// 5. Android 原生保活层（KeepAliveService / NativeWsClient / MainActivity）关键防冻结与后台断链唤醒断言。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RegistryDO, ONLINE_MS, WS_PING_MS, WS_STALE_MS } from '../server/src/dos.js';
import {
  generateEphemeralX25519,
  deriveSharedKeyBytes,
  computeAuthProof
} from '../server/src/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gates = [];

async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 5).join('\n      ')}`);
  }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function encodeClientFrame(opcode, payloadBuf) {
  const mask = crypto.randomBytes(4);
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

class RawWsClient {
  constructor(port, pathWithQuery) {
    this.port = port;
    this.pathWithQuery = pathWithQuery;
    this.socket = null;
    this.messages = [];
    this.waiters = [];
    this.closed = false;
    this.closeInfo = null;
    this._closeWaiters = [];
    this._buf = Buffer.alloc(0);
    this._upgraded = false;
  }

  connect(timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`WS connect timeout: ${this.pathWithQuery}`)), timeoutMs);
      const sock = net.createConnection({ host: '127.0.0.1', port: this.port });
      this.socket = sock;
      const key = crypto.randomBytes(16).toString('base64');

      sock.on('connect', () => {
        sock.write(
          `GET ${this.pathWithQuery} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${this.port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: ${key}\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });

      sock.on('error', err => {
        clearTimeout(timer);
        if (!this._upgraded) reject(err);
      });

      sock.on('data', chunk => {
        this._buf = Buffer.concat([this._buf, chunk]);
        if (!this._upgraded) {
          const idx = this._buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = this._buf.subarray(0, idx).toString('utf8');
          this._buf = this._buf.subarray(idx + 4);
          clearTimeout(timer);
          if (!head.startsWith('HTTP/1.1 101')) {
            this._finishClose(1006, head.split('\r\n')[0]);
            reject(new Error(`Unexpected upgrade response: ${head.split('\r\n')[0]}`));
            return;
          }
          this._upgraded = true;
          resolve(this);
        }
        this._parseFrames();
      });

      sock.on('close', () => {
        clearTimeout(timer);
        this._finishClose(1006, 'tcp closed');
      });
    });
  }

  _finishClose(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this.closeInfo = { code, reason };
    for (const fn of this._closeWaiters.splice(0)) fn(this.closeInfo);
  }

  _parseFrames() {
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const opcode = b0 & 0x0f;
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
      if (this._buf.length < offset + payloadLen) return;
      const payload = Buffer.from(this._buf.subarray(offset, offset + payloadLen));
      this._buf = this._buf.subarray(offset + payloadLen);

      if (opcode === 0x8) {
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
        const reason = payload.length > 2 ? payload.subarray(2).toString('utf8') : '';
        this._finishClose(code, reason);
        try { this.socket.end(); } catch {}
        return;
      }
      if (opcode === 0x9) {
        try { this.socket.write(encodeClientFrame(0xA, payload)); } catch {}
        continue;
      }
      if (opcode === 0x1) {
        const text = payload.toString('utf8');
        let parsed = text;
        try { parsed = JSON.parse(text); } catch {}
        this._pushMessage(parsed);
      }
    }
  }

  _pushMessage(msg) {
    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      if (w.pred(msg)) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
        return;
      }
    }
    this.messages.push(msg);
  }

  sendJson(obj) {
    const buf = Buffer.from(JSON.stringify(obj), 'utf8');
    this.socket.write(encodeClientFrame(0x1, buf));
  }

  waitMessage(pred, timeoutMs = 4000, label = 'message') {
    for (let i = 0; i < this.messages.length; i++) {
      if (pred(this.messages[i])) {
        return Promise.resolve(this.messages.splice(i, 1)[0]);
      }
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex(w => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timeout waiting for ${label} (buffered=${JSON.stringify(this.messages)})`));
      }, timeoutMs);
      this.waiters.push({ pred, resolve, timer });
    });
  }

  waitClose(timeoutMs = 4000) {
    if (this.closed) return Promise.resolve(this.closeInfo);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout waiting for WS close')), timeoutMs);
      this._closeWaiters.push(info => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }

  close(code = 1000, reason = '') {
    if (this.closed || !this.socket || this.socket.destroyed) return;
    const reasonBuf = Buffer.from(reason, 'utf8');
    const payload = Buffer.alloc(2 + reasonBuf.length);
    payload.writeUInt16BE(code, 0);
    reasonBuf.copy(payload, 2);
    try { this.socket.write(encodeClientFrame(0x8, payload)); } catch {}
    try { this.socket.end(); } catch {}
  }
}

async function startNodeServer(port, dataDir) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'server', 'node-server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      CFW_ENV: 'production',
      CFW_INIT_CORES: '1',
      ADMIN_RESET_TOKEN: 'keepalive-test-admin-secret',
      SESSION_SECRET: 'keepalive-test-session-secret-32b'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timeout.\nstdout=${stdoutBuf}\nstderr=${stderrBuf}`)), 10000);
    proc.stdout.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.includes('CFW_LINUX_SERVER_READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', chunk => { stderrBuf += chunk.toString('utf8'); });
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Server exited early with code ${code}.\nstdout=${stdoutBuf}\nstderr=${stderrBuf}`));
    });
  });
  return proc;
}

async function httpJson(baseUrl, pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(baseUrl + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, body: json, raw: text };
}

async function registerAndAuth(baseUrl, { fp, deviceId }) {
  const { privJwk, pubX } = await generateEphemeralX25519();
  const platform = String(deviceId || '').startsWith('android:') ? 'android' : 'windows';
  const idRes = await httpJson(baseUrl, '/registry/identity', {
    method: 'POST',
    body: { fp, pub: { x25519: pubX }, deviceId, platform, deviceLabel: platform === 'android' ? 'TestPhone' : 'TestPC' }
  });
  assert.equal(idRes.status, 200, `identity failed: ${JSON.stringify(idRes)}`);
  const code = idRes.body.code;

  const chRes = await httpJson(baseUrl, '/registry/auth/challenge', {
    method: 'POST',
    body: { code, deviceId }
  });
  assert.equal(chRes.status, 200, `challenge failed: ${JSON.stringify(chRes)}`);
  const shared = await deriveSharedKeyBytes(privJwk, chRes.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: chRes.body.challengeId,
    code,
    deviceId,
    nonce: chRes.body.nonce
  });
  const vRes = await httpJson(baseUrl, '/registry/auth/verify', {
    method: 'POST',
    body: { code, challengeId: chRes.body.challengeId, deviceId, proof }
  });
  assert.equal(vRes.status, 200, `verify failed: ${JSON.stringify(vRes)}`);
  return { code, fp, deviceId, privJwk, pubX, token: vRes.body.token };
}

async function encryptEnvelope(senderPrivJwk, receiverPubX, payload) {
  const shared = await deriveSharedKeyBytes(senderPrivJwk, receiverPubX);
  const aesKey = await globalThis.crypto.subtle.importKey('raw', shared, 'AES-GCM', false, ['encrypt']);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  return { iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') };
}

async function decryptEnvelope(receiverPrivJwk, senderPubX, env) {
  const shared = await deriveSharedKeyBytes(receiverPrivJwk, senderPubX);
  const aesKey = await globalThis.crypto.subtle.importKey('raw', shared, 'AES-GCM', false, ['decrypt']);
  const pt = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: Buffer.from(env.iv, 'base64') },
    aesKey,
    Buffer.from(env.ct, 'base64')
  );
  return JSON.parse(new TextDecoder().decode(pt));
}

function makeMemoryStorage() {
  const map = new Map();
  return {
    async get(k) { return map.get(k); },
    async put(k, v) { map.set(k, v); },
    async delete(k) { return map.delete(k); },
    async list({ prefix = '' } = {}) {
      const out = new Map();
      for (const [k, v] of map.entries()) {
        if (!prefix || k.startsWith(prefix)) out.set(k, v);
      }
      return out;
    }
  };
}

function loadNetInSandbox(relPath, globalName) {
  const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const sockets = [];
  const docListeners = new Map();
  const winListeners = new Map();

  class MockWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      this.url = url;
      this.readyState = MockWebSocket.CONNECTING;
      this.sent = [];
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      sockets.push(this);
    }
    openNow() {
      this.readyState = MockWebSocket.OPEN;
      if (this.onopen) this.onopen({});
    }
    receiveJson(obj) {
      if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) });
    }
    send(data) {
      if (this.readyState !== MockWebSocket.OPEN) throw new Error('socket not open');
      this.sent.push(data);
    }
    close(code = 1000, reason = '') {
      if (this.readyState === MockWebSocket.CLOSED) return;
      this.readyState = MockWebSocket.CLOSED;
      if (this.onclose) this.onclose({ code, reason });
    }
    addEventListener() {}
    removeEventListener() {}
  }

  const doc = {
    visibilityState: 'visible',
    hidden: false,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    emit(type) {
      for (const fn of (docListeners.get(type) || [])) fn({});
    }
  };
  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener() {},
    emit(type) {
      for (const fn of (winListeners.get(type) || [])) fn({});
    }
  };

  const sandbox = {
    window: win,
    document: doc,
    navigator: { onLine: true, language: 'zh-CN' },
    WebSocket: MockWebSocket,
    RTCPeerConnection: class { close() {} },
    RTCSessionDescription: class { constructor(init) { Object.assign(this, init || {}); } },
    AbortController,
    crypto: globalThis.crypto,
    atob,
    btoa,
    TextEncoder,
    TextDecoder,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console: { log() {}, warn() {}, error() {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) })
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: relPath });

  return {
    NET: win[globalName],
    sockets,
    doc,
    win,
    docListeners,
    winListeners,
    MockWebSocket
  };
}

/* ── K-01 Desktop Electron main.js 防后台节流配置 ── */
await gate('K-01 client/main.js 设置 backgroundThrottling: false、抗后台节流开关、powerSaveBlocker 与恢复钩子', async () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'client', 'main.js'), 'utf8');
  assert.match(mainSrc, /backgroundThrottling\s*:\s*false/, 'BrowserWindow webPreferences 必须设置 backgroundThrottling: false');
  assert.match(mainSrc, /disable-background-timer-throttling/, '必须禁用 Chromium 后台定时器节流');
  assert.match(mainSrc, /disable-renderer-backgrounding/, '必须禁用 Chromium 渲染进程后台降级');
  assert.match(mainSrc, /disable-backgrounding-occluded-windows/, '必须禁用被遮挡窗口后台节流');
  assert.match(mainSrc, /powerSaveBlocker\.start\(\s*['"]prevent-app-suspension['"]\s*\)/, '必须启用 prevent-app-suspension 防止系统挂起托盘保活进程');
  assert.match(mainSrc, /powerMonitor\.on\(\s*['"]resume['"]/, '必须监听系统睡眠唤醒触发网络恢复');
  assert.match(mainSrc, /NET\.resume/, '窗口显示/恢复或系统唤醒必须触发渲染层 NET.resume');
});

/* ── K-02 服务端心跳宽容窗与零 node:* 约束 ── */
await gate('K-02 server/src/dos.js ONLINE_MS >= 3x 心跳间隔、WS_STALE_MS >= 120s 且容忍后台抖动', async () => {
  const dosSrc = fs.readFileSync(path.join(ROOT, 'server', 'src', 'dos.js'), 'utf8');
  assert.ok(!/from\s+['"]node:/.test(dosSrc), '铁律：server/src/dos.js 严禁导入 node:*');

  const CLIENT_HEARTBEAT_MS = 45 * 1000;
  assert.ok(ONLINE_MS >= 3 * CLIENT_HEARTBEAT_MS, `ONLINE_MS (${ONLINE_MS}) 必须 >= 3x 客户端 45s 心跳 (${3 * CLIENT_HEARTBEAT_MS})`);
  assert.ok(WS_STALE_MS >= 120 * 1000, `WS_STALE_MS (${WS_STALE_MS}) 必须 >= 120s`);
  assert.ok(WS_STALE_MS >= 5 * WS_PING_MS, `WS_STALE_MS (${WS_STALE_MS}) 必须 >= 5x WS_PING_MS (${WS_PING_MS})`);

  // 实测 RegistryDO.search：100 秒后台定时器抖动内仍保持 online=true，超过 ONLINE_MS 才判 offline
  const storage = makeMemoryStorage();
  const reg = new RegistryDO({ id: { name: 'user-1' }, storage }, {});
  const idRes = await reg.fetch(new Request('https://do/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fp: 'fp-grace-1', pub: { x25519: 'pub-grace-1' } })
  }));
  const idBody = await idRes.json();
  assert.equal(idBody.ok, true);
  await reg.fetch(new Request('https://do/registry/bootstrap', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: idBody.code, nick: 'GraceUser' })
  }));

  const userKey = 'user:' + idBody.code;
  const saved = await storage.get(userKey);
  saved.lastSeen = Date.now() - 100 * 1000; // 100s 前（旧 65s 窗口会误判离线！）
  await storage.put(userKey, saved);

  const search100 = await (await reg.fetch(new Request('https://do/registry/search?nick=GraceUser'))).json();
  assert.equal(search100.matches.length, 1);
  assert.equal(search100.matches[0].online, true, '100s 后台抖动期间必须仍判定在线');

  saved.lastSeen = Date.now() - (ONLINE_MS + 5000);
  await storage.put(userKey, saved);
  const searchExpired = await (await reg.fetch(new Request('https://do/registry/search?nick=GraceUser'))).json();
  assert.equal(searchExpired.matches[0].online, false, '超过 ONLINE_MS 后应判定离线');
});

/* ── K-03 异步离线密文送达（无需双方同时在线）+ pull-pending ── */
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-keepalive-test-'));
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
let serverProc = null;

try {
  serverProc = await startNodeServer(port, tmpDir);

  await gate('K-03 异步离线送达：A 在 B 断线时发密文 → A 下线 → B 独自重连自动收到密文并解密，且支持 pull-pending', async () => {
    const alice = await registerAndAuth(baseUrl, { fp: 'fp-async-alice', deviceId: 'win:async-alice-1' });
    const bob = await registerAndAuth(baseUrl, { fp: 'fp-async-bob', deviceId: 'android:async-bob-1' });

    const muxUrl = u => `/mux/ws?code=${encodeURIComponent(u.code)}&deviceId=${encodeURIComponent(u.deviceId)}&token=${encodeURIComponent(u.token)}`;

    // 1. Alice 在线，Bob 离线（模拟 Bob 切后台/断网）
    const aliceWs = await new RawWsClient(port, muxUrl(alice)).connect();
    await aliceWs.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'alice hello');

    const secretPayload = { t: 'ctl-msg', id: 'm-async-01', text: '你切后台时发的加密消息', ts: Date.now() };
    const env = await encryptEnvelope(alice.privJwk, bob.pubX, secretPayload);
    assert.ok(!JSON.stringify(env).includes('你切后台时发的加密消息'), '发送密文不得包含明文');

    const sendRes = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: { to: bob.code, from: alice.fp, fromDeviceId: alice.deviceId, data: { t: 'ctl', env } }
    });
    assert.equal(sendRes.status, 200);
    assert.equal(sendRes.body.delivered, false, 'Bob 离线时应返回 delivered=false');
    assert.equal(sendRes.body.stashed, true, '离线密文必须由 SignalDO 暂存');
    const sigId = sendRes.body.sigId;
    assert.ok(sigId, '必须返回 sigId');

    // 2. Alice 彻底断开连接（模拟双方从未同时在线！）
    aliceWs.close(1000, 'alice-bg-off');
    await aliceWs.waitClose(3000);
    await sleep(80);
    const alicePres = await httpJson(baseUrl, '/relay/presence', {
      method: 'POST',
      token: bob.token,
      body: { codes: [alice.code] }
    });
    assert.equal(alicePres.body.online[alice.code], false, '确认 Alice 已彻底离线');

    // 3. Bob 独自上线：无需 Alice 在线，立即收到暂存密文并还原明文
    const bobWs = await new RawWsClient(port, muxUrl(bob)).connect();
    const got = await bobWs.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === sigId && m.data && m.data.t === 'ctl',
      3000,
      'bob async offline ciphertext'
    );
    const decrypted = await decryptEnvelope(bob.privJwk, alice.pubX, got.data.env);
    assert.deepEqual(decrypted, secretPayload, 'Bob 独自上线必须完整解密还原 Alice 的离线密文');
    await bobWs.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'bob hello');

    // 4. 未 ACK 前，客户端恢复前台发送 pull-pending 仍可主动补拉未确认密文
    bobWs.messages.length = 0;
    bobWs.sendJson({ _ch: 'signal', t: 'pull-pending' });
    const redelivered = await bobWs.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === sigId,
      3000,
      'bob pull-pending redelivery'
    );
    assert.equal(redelivered._sigId, sigId);

    // 5. 发送 signal-ack 后再次 pull-pending 不再重复投递
    bobWs.sendJson({ _ch: 'signal', t: 'signal-ack', ids: [sigId] });
    await sleep(100);
    bobWs.messages.length = 0;
    bobWs.sendJson({ _ch: 'signal', t: 'pull-pending' });
    await sleep(150);
    assert.equal(bobWs.messages.filter(m => m && m._sigId === sigId).length, 0, 'ACK 后不得再重复投递');

    bobWs.close(1000, 'done');
    await bobWs.waitClose(3000);
  });
} finally {
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
    await sleep(100);
  }
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}

/* ── K-04 Desktop & Mobile 网络层 visibilitychange / focus / resume / ping-pong 实测 ── */
async function verifyClientNet(label, relPath, globalName) {
  await gate(`K-04 (${label}) visibilitychange/focus 立刻探活、刷新 watch/pull-pending、重置断链退避并回复服务端 ping`, async () => {
    const env = loadNetInSandbox(relPath, globalName);
    const { NET, sockets, doc, win, docListeners, winListeners, MockWebSocket } = env;
    assert.ok((docListeners.get('visibilitychange') || []).length >= 1, `${label} 必须注册 visibilitychange 监听`);
    assert.ok((winListeners.get('focus') || []).length >= 1, `${label} 必须注册 focus 监听`);
    assert.ok((winListeners.get('online') || []).length >= 1, `${label} 必须注册 online 监听`);

    let reconnectHookCalls = 0;
    NET.hooks.onReconnect = () => { reconnectHookCalls++; };
    NET.setApi('http://127.0.0.1:18787');
    NET.sessionToken = 'mock-valid-token';
    NET.sessionExpiresAt = Date.now() + 60 * 60 * 1000;
    NET._watchedCodes = ['100001', '100002'];
    NET.init({ code: '100009', fp: 'fp-me-ka', deviceId: 'win:ka-test-1' });
    await sleep(20);

    assert.ok(sockets.length >= 1, `${label} init 必须发起 WS 连接`);
    const ws1 = sockets[sockets.length - 1];
    ws1.openNow();

    // 1. 收到服务端主动 JSON ping 必须立即回 pong
    ws1.sent.length = 0;
    ws1.receiveJson({ from: '__server__', data: { t: 'ping', ts: Date.now() } });
    assert.ok(ws1.sent.some(s => s === '{"t":"pong"}'), `${label} 收到服务端 JSON ping 必须回 {"t":"pong"}`);

    // 2. 模拟切后台隐藏再切回前台（WS 仍 OPEN）：必须立刻发 ping + watch + pull-pending 并触发 onReconnect
    ws1.sent.length = 0;
    doc.visibilityState = 'hidden';
    doc.emit('visibilitychange');
    assert.ok(ws1.sent.some(s => s.includes('"ping"')), `${label} 切入后台瞬间应补发一次 ping`);

    ws1.sent.length = 0;
    doc.visibilityState = 'visible';
    doc.emit('visibilitychange');
    assert.ok(ws1.sent.some(s => s.includes('"ping"')), `${label} 回到前台必须立刻发送探活 ping`);
    assert.ok(ws1.sent.some(s => s.includes('"watch"')), `${label} 回到前台必须立刻重发 watch 刷新在线态`);
    assert.ok(ws1.sent.some(s => s.includes('"pull-pending"')), `${label} 回到前台必须立刻发送 pull-pending 拉取未确认密文`);
    assert.ok(reconnectHookCalls >= 1, `${label} 从后台返回前台必须触发 onReconnect 刷新在线态与待发队列`);

    // 3. 模拟 WS 断链处于退避等待中，切回前台（focus）必须立刻重置退避并新建连接
    const beforeCount = sockets.length;
    ws1.close(1006, 'bg-drop');
    win.emit('focus');
    await sleep(30);
    assert.ok(sockets.length > beforeCount, `${label} 断链后回到前台必须立刻重建 WS（不得卡在长退避中）`);

    // 清理定时器避免事件循环悬挂
    NET.stop();
  });
}

await verifyClientNet('Desktop', 'client/renderer/js/net.js', 'NET');
await verifyClientNet('Mobile', 'mobile/net.js', 'MobileNet');

/* ── K-05 Android 原生保活层关键加固检查 ── */
await gate('K-05 Android KeepAliveService / NativeWsClient / MainActivity 后台保活与断链唤醒校验', async () => {
  const kaSrc = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/chatforworld/mobile/KeepAliveService.java'), 'utf8');
  const wsSrc = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/chatforworld/mobile/NativeWsClient.java'), 'utf8');
  const maSrc = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/chatforworld/mobile/MainActivity.java'), 'utf8');

  const alarmMatch = kaSrc.match(/BG_ALARM_INTERVAL_MS\s*=\s*([0-9_]+)L/);
  assert.ok(alarmMatch, 'KeepAliveService 必须定义 BG_ALARM_INTERVAL_MS');
  const alarmMs = Number(alarmMatch[1].replace(/_/g, ''));
  assert.ok(alarmMs > 0 && alarmMs <= 30000, `BG_ALARM_INTERVAL_MS (${alarmMs}) 应 <= 30s`);

  const staleMatch = wsSrc.match(/STALE_TIMEOUT_MS\s*=\s*([0-9_]+)L/);
  assert.ok(staleMatch, 'NativeWsClient 必须定义 STALE_TIMEOUT_MS');
  const nativeStaleMs = Number(staleMatch[1].replace(/_/g, ''));
  assert.ok(nativeStaleMs >= 100000, `NativeWsClient STALE_TIMEOUT_MS (${nativeStaleMs}) 应 >= 100s 以容忍 Doze 休眠`);
  assert.ok(wsSrc.includes('sendPing();\n                sendText("{\\"t\\":\\"ping\\"}");')
    || wsSrc.includes('sendPing();\r\n                sendText("{\\"t\\":\\"ping\\"}");'),
    'NativeWsClient readLoop 超时必须同时发送 RFC 6455 Ping 与 JSON ping');

  const tmSrc = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/com/chatforworld/mobile/NativeTransportManager.java'), 'utf8');
  assert.match(maSrc, /"close"\.equals\(eventType\)/, 'MainActivity 后台收到原生 WS close 事件时必须唤醒 WebView 定时器以触发自动重连');
  assert.match(maSrc, /onResume[\s\S]{0,650}TRANSPORT_MANAGER\.(?:heartbeatAll|ensureConnectedOrHeartbeat)\(/, 'MainActivity.onResume 必须立即触发原生 WS 心跳探活/重连');
  assert.match(maSrc, /onPause[\s\S]{0,400}TRANSPORT_MANAGER\.heartbeatAll\(\)/, 'MainActivity.onPause 切后台瞬间必须刷新一次原生心跳');
  assert.match(maSrc, /onRenderProcessGone\(/, 'MainActivity 必须实现 onRenderProcessGone 以在 WebView 渲染进程被杀后自动重建自愈');
  assert.match(maSrc, /onDestroy[\s\S]{0,400}!KeepAliveService\.isRunning\(\)/, 'MainActivity.onDestroy 在保活服务运行时不得误杀原生保活服务与连接');
  assert.match(tmSrc, /ensureConnectedOrHeartbeat\(/, 'NativeTransportManager 必须提供原生自主重连与智慧心跳驱动入口');
  assert.match(tmSrc, /bufferFrame\(/, 'NativeTransportManager 必须在 WebView 不可达时缓冲业务消息帧');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nkeepalive-and-reconnect: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
