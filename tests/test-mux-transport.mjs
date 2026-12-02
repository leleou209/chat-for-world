#!/usr/bin/env node
// chat for world · Single-Connection Multiplexed WebSocket (/mux/ws) 集成与协议门禁（Build 176）
//
// 零第三方依赖，真实拉起 server/node-server.mjs 子进程，验证：
// 1. /health 自报 capabilities.muxWs === true；
// 2. /mux/ws 零认证绕过接缝（缺/坏 token 1008 unauthorized、跨账号 token 1008 forbidden、非法 deviceId 1008）；
// 3. Alice(/mux/ws 单连接) 与 Bob(传统 /signal/ws + /relay/ws) 全链路互通（watch 实时上下线、signal/relay 投递与 _ch 标注）；
// 4. Alice 离线期间 SignalDO 暂存信令在 /mux/ws 重连后立即 flush 投递；
// 5. 客户端 {"t":"ping"} 仅收到唯一一条 mux pong（不重复），且双 DO 均在线；
// 6. 同 code|deviceId 第二条 /mux/ws 干净顶替旧连接（1000, 'replaced'）；
// 7. 强制 TCP socket.destroy()（模拟内核 RST）立即清理双 DO 并允许 200ms 内瞬时重连零 409/自锁；
// 8. 直调 worker.fetch（模拟 Cloudflare Workers，无 NODE_MUX_SUPPORTED）返回 capabilities.muxWs === false 与 /mux/ws HTTP 501。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/worker.js';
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
    console.log(`FAIL  ${name}\n      ${String(err && err.stack || err).split('\n').slice(0, 3).join('\n      ')}`);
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

/* ── 零依赖 RFC 6455 客户端（支持读取真实 closeCode/closeReason 以及直接 socket.destroy() 模拟 RST） ── */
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
    const list = this._closeWaiters.splice(0);
    for (const fn of list) fn(this.closeInfo);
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

  destroyHard() {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
  }

  resetHard() {
    if (this.socket && !this.socket.destroyed) {
      if (typeof this.socket.resetAndDestroy === 'function') this.socket.resetAndDestroy();
      else this.socket.destroy();
    }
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
      ADMIN_RESET_TOKEN: 'mux-test-admin-secret',
      SESSION_SECRET: 'mux-test-session-secret-32bytes-ok'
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
  if (token) headers['authorization'] = `Bearer ${token}`;
  const resp = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  return { status: resp.status, body: await resp.json().catch(() => null) };
}

async function createAuthedUser(baseUrl, label, deviceId) {
  const kp = await generateEphemeralX25519();
  const fpDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kp.pubX));
  const fp = [...new Uint8Array(fpDigest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const reg = await httpJson(baseUrl, '/registry/identity', {
    method: 'POST',
    body: { fp, pub: { x25519: kp.pubX }, deviceId, platform: 'windows', deviceLabel: label }
  });
  assert.equal(reg.status, 200, `register failed: ${JSON.stringify(reg)}`);
  const code = reg.body.code;

  const ch = await httpJson(baseUrl, '/registry/auth/challenge', {
    method: 'POST',
    body: { code, deviceId }
  });
  assert.equal(ch.status, 200, `challenge failed: ${JSON.stringify(ch)}`);
  const shared = await deriveSharedKeyBytes(kp.privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code: ch.body.code, deviceId, nonce: ch.body.nonce
  });
  const ver = await httpJson(baseUrl, '/registry/auth/verify', {
    method: 'POST',
    body: { code: ch.body.code, challengeId: ch.body.challengeId, deviceId, proof }
  });
  assert.equal(ver.status, 200, `verify failed: ${JSON.stringify(ver)}`);
  return { ...kp, fp, code, deviceId, token: ver.body.token };
}

const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-mux-test-'));
let serverProc = null;

try {
  serverProc = await startNodeServer(port, dataDir);
  const alice = await createAuthedUser(baseUrl, 'Alice-PC', 'win:alice-mux-001');
  const bob = await createAuthedUser(baseUrl, 'Bob-PC', 'win:bob-legacy-01');

  /* ── M-01 /health 声明 capabilities.muxWs === true ── */
  await gate('M-01 Linux Node /health 报告 capabilities.muxWs === true', async () => {
    const res = await httpJson(baseUrl, '/health');
    assert.equal(res.status, 200);
    assert.equal(res.body && res.body.ok, true);
    assert.equal(res.body && res.body.capabilities && res.body.capabilities.muxWs, true);
  });

  /* ── M-02 /mux/ws 零认证绕过接缝 ── */
  await gate('M-02 /mux/ws 拒绝缺失/篡改/跨账号 Token 与非法 deviceId（全部 close 1008）', async () => {
    // 1. 缺 token
    const cNoTok = new RawWsClient(port, `/mux/ws?code=${encodeURIComponent(alice.code)}&deviceId=${encodeURIComponent(alice.deviceId)}`);
    await cNoTok.connect();
    const cl1 = await cNoTok.waitClose();
    assert.equal(cl1.code, 1008, `missing token expected 1008, got ${JSON.stringify(cl1)}`);
    assert.equal(cl1.reason, 'unauthorized');

    // 2. 篡改 token
    const badTok = alice.token.slice(0, -4) + (alice.token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    const cBadTok = new RawWsClient(port, `/mux/ws?code=${encodeURIComponent(alice.code)}&deviceId=${encodeURIComponent(alice.deviceId)}&token=${encodeURIComponent(badTok)}`);
    await cBadTok.connect();
    const cl2 = await cBadTok.waitClose();
    assert.equal(cl2.code, 1008, `tampered token expected 1008, got ${JSON.stringify(cl2)}`);
    assert.equal(cl2.reason, 'unauthorized');

    // 3. 跨账号冒充（Bob 的 token 连 Alice 的 code）
    const cSpoof = new RawWsClient(port, `/mux/ws?code=${encodeURIComponent(alice.code)}&deviceId=${encodeURIComponent(alice.deviceId)}&token=${encodeURIComponent(bob.token)}`);
    await cSpoof.connect();
    const cl3 = await cSpoof.waitClose();
    assert.equal(cl3.code, 1008, `cross-account token expected 1008, got ${JSON.stringify(cl3)}`);
    assert.equal(cl3.reason, 'forbidden');

    // 4. 非法 deviceId
    const cBadDev = new RawWsClient(port, `/mux/ws?code=${encodeURIComponent(alice.code)}&deviceId=${encodeURIComponent('bad-device')}&token=${encodeURIComponent(alice.token)}`);
    await cBadDev.connect();
    const cl4 = await cBadDev.waitClose();
    assert.equal(cl4.code, 1008, `invalid deviceId expected 1008, got ${JSON.stringify(cl4)}`);
  });

  /* ── M-03 Alice(/mux/ws) 与 Bob(传统 /signal/ws + /relay/ws) 全链路互通 ── */
  const aliceMuxUrl = `/mux/ws?code=${encodeURIComponent(alice.code)}&deviceId=${encodeURIComponent(alice.deviceId)}&token=${encodeURIComponent(alice.token)}`;
  const bobSigUrl = `/signal/ws?code=${encodeURIComponent(bob.code)}&deviceId=${encodeURIComponent(bob.deviceId)}&token=${encodeURIComponent(bob.token)}`;
  const bobRelUrl = `/relay/ws?code=${encodeURIComponent(bob.code)}&deviceId=${encodeURIComponent(bob.deviceId)}&token=${encodeURIComponent(bob.token)}`;

  let aliceMux = null;
  let bobSig = null;
  let bobRel = null;

  await gate('M-03 Alice(/mux/ws) 与 Bob(传统双连接) 互通：hello、watch 实时上下线、signal/relay 投递与 _ch 标注', async () => {
    bobSig = await new RawWsClient(port, bobSigUrl).connect();
    await bobSig.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'signal', 3000, 'bob signal hello');
    bobRel = await new RawWsClient(port, bobRelUrl).connect();
    await bobRel.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'relay', 3000, 'bob relay hello');

    aliceMux = await new RawWsClient(port, aliceMuxUrl).connect();
    const hRelay = await aliceMux.waitMessage(m => m && m._ch === 'relay' && m.data && m.data.t === 'hello' && m.data.mux === true, 3000, 'alice relay hello');
    const hSignal = await aliceMux.waitMessage(m => m && m._ch === 'signal' && m.data && m.data.t === 'hello' && m.data.mux === true, 3000, 'alice signal hello');
    const hMux = await aliceMux.waitMessage(m => m && m.from === '__server__' && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'alice mux summary hello');
    assert.deepEqual(hMux.data.channels, ['signal', 'relay']);
    assert.equal(hRelay.data.router, 'relay');
    assert.equal(hSignal.data.router, 'signal');

    // Alice 通过 /mux/ws 订阅 Bob 在线态
    aliceMux.sendJson({ t: 'watch', codes: [bob.code] });
    const batch = await aliceMux.waitMessage(m => m && m._ch === 'relay' && m.data && m.data.t === 'presence-batch', 3000, 'presence-batch');
    assert.equal(batch.data.online[bob.code], true, 'Bob should be online in presence-batch');

    // Bob 发 POST /signal/send -> Alice 收到 _ch: 'signal'
    const sigSend = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'sdp', sdp: 'v=0-offer-test' } }
    });
    assert.equal(sigSend.status, 200);
    assert.equal(sigSend.body.delivered, true);
    const sigRecv = await aliceMux.waitMessage(m => m && m._ch === 'signal' && m.data && m.data.t === 'sdp', 3000, 'alice signal sdp');
    assert.equal(sigRecv.from, bob.fp);
    assert.equal(sigRecv.data.sdp, 'v=0-offer-test');

    // Bob 发 POST /relay/send -> Alice 收到 _ch: 'relay'
    const relSend = await httpJson(baseUrl, '/relay/send', {
      method: 'POST',
      token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'relay', env: { ct: 'ciphertext-176' } } }
    });
    assert.equal(relSend.status, 200);
    assert.equal(relSend.body.delivered, true);
    const relRecv = await aliceMux.waitMessage(m => m && m._ch === 'relay' && m.data && m.data.t === 'relay', 3000, 'alice relay envelope');
    assert.equal(relRecv.from, bob.fp);
    assert.equal(relRecv.data.env.ct, 'ciphertext-176');

    // Bob 断开 /relay/ws -> Alice 实时收到 presence: false
    bobRel.close(1000, 'bye');
    const presOff = await aliceMux.waitMessage(m => m && m._ch === 'relay' && m.data && m.data.t === 'presence' && m.data.code === bob.code && m.data.online === false, 3000, 'bob presence false');
    assert.equal(presOff.data.online, false);

    bobSig.close(1000, 'bye');
  });

  /* ── M-04 客户端 {"t":"ping"} 仅收唯一 mux pong，且双 DO 在线 ── */
  await gate('M-04 /mux/ws {"t":"ping"} 返回唯一一条 mux pong（无重复）且 /relay/presence 为 true', async () => {
    aliceMux.messages.length = 0;
    aliceMux.sendJson({ t: 'ping' });
    const pong = await aliceMux.waitMessage(m => m && m.from === '__server__' && m.data && m.data.t === 'pong', 3000, 'single mux pong');
    assert.equal(pong.data.mux, true, 'pong must carry mux: true');
    // 等待 250ms 确认不会出现第二条重复 pong
    await sleep(250);
    const extraPongs = aliceMux.messages.filter(m => m && m.data && m.data.t === 'pong');
    assert.equal(extraPongs.length, 0, `expected zero duplicate pongs, got ${extraPongs.length}`);

    const pres = await httpJson(baseUrl, '/relay/presence', {
      method: 'POST',
      token: bob.token,
      body: { codes: [alice.code] }
    });
    assert.equal(pres.status, 200);
    assert.equal(pres.body.online[alice.code], true, 'Alice must be online in RelayDO');
  });

  /* ── M-05 同 code|deviceId 第二条 /mux/ws 干净顶替旧连接 (1000, 'replaced') ── */
  await gate('M-05 同 code|deviceId 第二条 /mux/ws 顶替旧连接 (1000, replaced) 且新连接双通道可用', async () => {
    const first = aliceMux;
    const closePromise = first.waitClose(3000);
    const second = await new RawWsClient(port, aliceMuxUrl).connect();
    await second.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'second mux hello');
    const cl = await closePromise;
    assert.equal(cl.code, 1000, `expected replace close code 1000, got ${JSON.stringify(cl)}`);
    assert.equal(cl.reason, 'replaced', `expected close reason 'replaced', got ${JSON.stringify(cl)}`);
    aliceMux = second;

    // 确认新连接同时可收 signal 和 relay
    await httpJson(baseUrl, '/signal/send', {
      method: 'POST', token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'p2p-ready', seq: 2 } }
    });
    const mSig = await aliceMux.waitMessage(m => m && m._ch === 'signal' && m.data && m.data.t === 'p2p-ready', 3000, 'replaced signal');
    assert.equal(mSig.data.seq, 2);

    await httpJson(baseUrl, '/relay/send', {
      method: 'POST', token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'relay', env: { ct: 'after-replace' } } }
    });
    const mRel = await aliceMux.waitMessage(m => m && m._ch === 'relay' && m.data && m.data.t === 'relay', 3000, 'replaced relay');
    assert.equal(mRel.data.env.ct, 'after-replace');
  });

  /* ── M-06 离线暂存信令在 /mux/ws 重连时立即 flush ── */
  await gate('M-06 Alice 离线期间 SignalDO 暂存消息在 /mux/ws 重连后立即 flush（带 _ch: signal）', async () => {
    aliceMux.close(1000, 'going offline');
    await aliceMux.waitClose(3000);
    await sleep(80);

    const offlineSend = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'friend-add', note: 'while-offline-176' } }
    });
    assert.equal(offlineSend.status, 200);
    assert.equal(offlineSend.body.delivered, false, 'offline signal should be stashed, not delivered');

    aliceMux = await new RawWsClient(port, aliceMuxUrl).connect();
    const flushed = await aliceMux.waitMessage(m => m && m._ch === 'signal' && m.data && m.data.t === 'friend-add', 3000, 'flushed offline signal');
    assert.equal(flushed.from, bob.fp);
    assert.equal(flushed.data.note, 'while-offline-176');
    await aliceMux.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'reconnected mux hello');
  });

  /* ── M-07 强制 TCP socket.destroy() (RST) 立即清理双 DO 并支持 200ms 内瞬时重连 ── */
  await gate('M-07 强制 TCP socket.destroy() 立即清理双 DO 并支持 200ms 内瞬时重连零 409', async () => {
    aliceMux.destroyHard();
    // 等待内核 loopback close 事件传播到子进程
    await sleep(120);

    const presAfterRst = await httpJson(baseUrl, '/relay/presence', {
      method: 'POST',
      token: bob.token,
      body: { codes: [alice.code] }
    });
    assert.equal(presAfterRst.status, 200);
    assert.equal(presAfterRst.body.online[alice.code], false, 'RelayDO must clean up immediately after TCP RST');

    const sigWhileDown = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: bob.token,
      body: { to: alice.code, from: bob.fp, data: { t: 'friend-add', note: 'after-rst-stash' } }
    });
    assert.equal(sigWhileDown.status, 200);
    assert.equal(sigWhileDown.body.delivered, false, 'SignalDO must also clean up immediately after TCP RST');

    // 200ms 内立即重连，零 409 / 零自锁，并立即收到暂存信令
    const reconnected = await new RawWsClient(port, aliceMuxUrl).connect();
    const flushed = await reconnected.waitMessage(m => m && m._ch === 'signal' && m.data && m.data.note === 'after-rst-stash', 3000, 'post-rst flushed signal');
    assert.equal(flushed.from, bob.fp);
    await reconnected.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'post-rst mux hello');

    const presAfterReconn = await httpJson(baseUrl, '/relay/presence', {
      method: 'POST',
      token: bob.token,
      body: { codes: [alice.code] }
    });
    assert.equal(presAfterReconn.body.online[alice.code], true, 'Alice must be online again immediately after reconnect');

    // 再测一次真实内核 TCP RST (resetAndDestroy) 立即清理与瞬时重连
    reconnected.resetHard();
    await sleep(120);
    const presAfterKernelRst = await httpJson(baseUrl, '/relay/presence', {
      method: 'POST',
      token: bob.token,
      body: { codes: [alice.code] }
    });
    assert.equal(presAfterKernelRst.body.online[alice.code], false, 'RelayDO must clean up immediately after kernel TCP RST');
    const reconnected2 = await new RawWsClient(port, aliceMuxUrl).connect();
    await reconnected2.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'post-kernel-rst mux hello');
    reconnected2.close(1000, 'done');
  });

  /* ── M-08 模拟 Cloudflare Workers（无 NODE_MUX_SUPPORTED）自动回退 ── */
  await gate('M-08 模拟 Cloudflare Workers：/health capabilities.muxWs === false 且 /mux/ws 返回 501', async () => {
    const cfEnv = { CFW_ENV: 'production', CFW_NODE_ID: 'cf-official', CFW_ROLE: 'center' };
    const healthRes = await worker.fetch(new Request('https://cf.test/health'), cfEnv);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.capabilities && healthJson.capabilities.muxWs, false, 'CF Workers must report muxWs: false');

    const muxRes = await worker.fetch(new Request('https://cf.test/mux/ws?code=1000001'), cfEnv);
    assert.equal(muxRes.status, 501, `CF Workers /mux/ws expected 501, got ${muxRes.status}`);
    const muxJson = await muxRes.json();
    assert.equal(muxJson.ok, false);
    assert.equal(muxJson.error, 'mux_ws_unsupported');
    assert.deepEqual(muxJson.fallback, ['/signal/ws', '/relay/ws']);
  });
} finally {
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill('SIGTERM'); } catch {}
    await sleep(150);
    try { if (serverProc.exitCode === null) serverProc.kill('SIGKILL'); } catch {}
  }
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
}

const failed = gates.filter(g => !g.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过｜覆盖=/health muxWs能力探测,零认证绕过1008,单连接mux与传统双连接互通,ping去重,顶替1000 replaced,离线暂存flush,TCP RST双DO清理与瞬时重连,CF Workers 501回退`);
if (failed.length) {
  console.log('失败项：' + failed.map(g => g.name).join(' · '));
  process.exit(1);
}
console.log('PASS');
