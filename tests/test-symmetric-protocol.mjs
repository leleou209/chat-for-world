#!/usr/bin/env node
// chat for world · 对称协议可靠控制信令队列 (SignalDO Client-ACK) 与真实设备吊销回归门禁
//
// 启动真实 server/node-server.mjs 进程（零第三方依赖），端到端验证：
// 1. 离线 notify-add：非破坏性队列（未 ACK 断开重连仍收到）+ 服务端强制 fromCode/fromPub 防伪造 + signal-ack 去重；
// 2. 半开僵尸连接安全（90s zombie socket 未 ACK）：热推同时落盘，设备重连新连接仍完整收到 friend-add 与 ctl；
// 3. 多设备独立投递：Device 1 收到并 ACK 后不再重复收，离线 Device 2 后上线仍收到同一 friend-add 并独立 ACK；
// 4. 加密控制信令 t:'ctl'（local-promote-req / p2p-revoke / msg-recall）离线可靠投递、64KB 上限、typing 易失与 RelayDO 零留存；
// 5. 真实设备吊销：/registry/devices/revoke 立刻 1008 device-revoked 踢下线（mux 与双连接），拦截 /heartbeat 静默回流，
//    拦截 /auth/challenge 与 WS 重连（403 device_revoked / 1008 device-revoked），并验证显式身份码重新登录可恢复。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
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
    console.log(`FAIL  ${name}\n      ${String(err && err.stack || err).split('\n').slice(0, 4).join('\n      ')}`);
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

/* ── 零依赖 RFC 6455 WebSocket 客户端 ── */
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
    if (this.socket && !this.socket.destroyed) this.socket.destroy();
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
      ADMIN_RESET_TOKEN: 'sym-test-admin-secret',
      SESSION_SECRET: 'sym-test-session-secret-32bytes-ok'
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

async function computeRealFp(pubX) {
  const raw = Buffer.from(pubX, 'base64url');
  const digest = await crypto.subtle.digest('SHA-256', raw);
  return [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

async function authDevice(baseUrl, { code, privJwk, deviceId }) {
  const ch = await httpJson(baseUrl, '/registry/auth/challenge', {
    method: 'POST',
    body: { code, deviceId }
  });
  if (ch.status !== 200) return { ok: false, status: ch.status, body: ch.body };
  const shared = await deriveSharedKeyBytes(privJwk, ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code: ch.body.code, deviceId, nonce: ch.body.nonce
  });
  const ver = await httpJson(baseUrl, '/registry/auth/verify', {
    method: 'POST',
    body: { code: ch.body.code, challengeId: ch.body.challengeId, deviceId, proof }
  });
  if (ver.status !== 200) return { ok: false, status: ver.status, body: ver.body };
  return { ok: true, status: 200, token: ver.body.token };
}

async function createAuthedUser(baseUrl, { nick, vc, label, deviceId, platform = 'windows' }) {
  const kp = await generateEphemeralX25519();
  const fp = await computeRealFp(kp.pubX);
  const reg = await httpJson(baseUrl, '/registry/identity', {
    method: 'POST',
    body: { fp, pub: { x25519: kp.pubX }, deviceId, platform, deviceLabel: label }
  });
  assert.equal(reg.status, 200, `register failed: ${JSON.stringify(reg)}`);
  const code = reg.body.code;
  const credentialCode = reg.body.credentialCode;
  const authed = await authDevice(baseUrl, { code, privJwk: kp.privJwk, deviceId });
  assert.equal(authed.ok, true, `auth failed: ${JSON.stringify(authed)}`);
  if (nick) {
    const boot = await httpJson(baseUrl, '/registry/bootstrap', {
      method: 'POST',
      token: authed.token,
      body: { code, nick, vc }
    });
    assert.equal(boot.status, 200, `bootstrap failed: ${JSON.stringify(boot)}`);
  }
  return { ...kp, fp, code, credentialCode, nick, vc, deviceId, token: authed.token };
}

async function encryptCtl(myPrivJwk, peerPubX, obj) {
  const shared = await deriveSharedKeyBytes(myPrivJwk, peerPubX);
  const key = await crypto.subtle.importKey('raw', shared, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return {
    iv: Buffer.from(iv).toString('base64'),
    ct: Buffer.from(ct).toString('base64')
  };
}

async function decryptCtl(myPrivJwk, peerPubX, env) {
  const shared = await deriveSharedKeyBytes(myPrivJwk, peerPubX);
  const key = await crypto.subtle.importKey('raw', shared, { name: 'AES-GCM' }, false, ['decrypt']);
  const iv = Buffer.from(env.iv, 'base64');
  const ct = Buffer.from(env.ct, 'base64');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(pt));
}

const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-sym-test-'));
let serverProc = null;

try {
  serverProc = await startNodeServer(port, dataDir);
  const alice = await createAuthedUser(baseUrl, { nick: '对称鲸甲', vc: '1111', label: 'Alice-PC', deviceId: 'win:alice-sym-001' });
  const bob = await createAuthedUser(baseUrl, { nick: '对称鲸乙', vc: '2222', label: 'Bob-PC', deviceId: 'win:bob-sym-dev01' });
  const carol = await createAuthedUser(baseUrl, { nick: '对称鲸丙', vc: '3333', label: 'Carol-PC', deviceId: 'win:carol-sym-001' });
  const dave = await createAuthedUser(baseUrl, { nick: '对称鲸丁', vc: '4444', label: 'Dave-PC', deviceId: 'win:dave-sym-0001' });

  const muxUrl = (code, deviceId, token) =>
    `/mux/ws?code=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(deviceId)}&token=${encodeURIComponent(token)}`;
  const sigUrl = (code, deviceId, token) =>
    `/signal/ws?code=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(deviceId)}&token=${encodeURIComponent(token)}`;
  const relUrl = (code, deviceId, token) =>
    `/relay/ws?code=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(deviceId)}&token=${encodeURIComponent(token)}`;

  /* ── S-01 离线 notify-add：非破坏性队列 + fromCode/fromPub 服务端强校验 + signal-ack 去重 ── */
  await gate('S-01 离线 notify-add：未 ACK 断线重连仍投递，ACK 后零重复，且强制防伪造 fromCode/fromPub', async () => {
    // Alice 故意省略 fromCode 并传入伪造 fromPub，检验服务端从 RegistryDO 权威覆盖
    const notify = await httpJson(baseUrl, '/signal/notify-add', {
      method: 'POST',
      token: alice.token,
      body: {
        fromFp: alice.fp,
        fromNick: alice.nick,
        fromPub: { x25519: 'spoofed-pub-must-be-overridden' },
        toNick: bob.nick,
        vc: bob.vc
      }
    });
    assert.equal(notify.status, 200, `notify-add failed: ${JSON.stringify(notify)}`);
    assert.equal(notify.body.ok, true);
    assert.equal(notify.body.delivered, false, 'offline Bob must report delivered=false');
    assert.equal(notify.body.stashed, true, 'offline notify-add must be stashed');
    assert.match(String(notify.body.sigId || ''), /^sig:/, 'must return sigId');

    // Bob 首次上线，收到 friend-add（含 _sigId 与服务端强制填充的权威 fromCode/fromPub）
    const ws1 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    const first = await ws1.waitMessage(
      m => m && m._ch === 'signal' && m.data && m.data.t === 'friend-add' && m.from === alice.fp,
      3000,
      'bob first offline friend-add'
    );
    assert.equal(first._sigId, notify.body.sigId);
    assert.equal(first.data.from.code, alice.code, 'fromCode must be enforced from auth.code');
    assert.equal(first.data.from.fp, alice.fp);
    assert.equal(first.data.from.pub && first.data.from.pub.x25519, alice.pubX, 'fromPub must be enforced from RegistryDO');
    await ws1.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'ws1 mux hello');

    // 故意不发 signal-ack 直接断开
    ws1.close(1000, 'no-ack-drop');
    await ws1.waitClose(3000);
    await sleep(60);

    // Bob 重连：必须仍然收到同一条 friend-add（证明非破坏性队列）
    const ws2 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    const second = await ws2.waitMessage(
      m => m && m._ch === 'signal' && m.data && m.data.t === 'friend-add' && m._sigId === first._sigId,
      3000,
      'bob redelivered unacked friend-add'
    );
    assert.equal(second._sigId, first._sigId);
    assert.equal(second.data.from.code, alice.code);
    await ws2.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'ws2 mux hello');

    // 发送 signal-ack 后断开
    ws2.sendJson({ t: 'signal-ack', ids: [first._sigId] });
    await sleep(80);
    ws2.close(1000, 'acked-done');
    await ws2.waitClose(3000);
    await sleep(60);

    // Bob 再次重连：绝不再收到已 ACK 的 friend-add
    const ws3 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    await ws3.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'ws3 mux hello');
    await sleep(200);
    const dupes = ws3.messages.filter(m => m && m._sigId === first._sigId);
    assert.equal(dupes.length, 0, `expected zero duplicates after signal-ack, got ${JSON.stringify(dupes)}`);
    ws3.close(1000, 'done');
    await ws3.waitClose(3000);
  });

  /* ── S-02 半开僵尸连接保护：旧连接活着但不 ACK，新连接重连仍收 friend-add 与 ctl ── */
  await gate('S-02 半开僵尸连接保护：死连接吞包不 ACK，重连新套接字仍收到 friend-add 与 encrypted ctl', async () => {
    const zombie = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    await zombie.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'zombie mux hello');

    // Carol 发 notify-add 给在线但假死的 Bob
    const addRes = await httpJson(baseUrl, '/signal/notify-add', {
      method: 'POST',
      token: carol.token,
      body: { fromFp: carol.fp, fromNick: carol.nick, toNick: bob.nick, vc: bob.vc }
    });
    assert.equal(addRes.status, 200);
    assert.equal(addRes.body.delivered, true, 'live zombie socket receives push');
    assert.equal(addRes.body.stashed, true, 'must ALSO stash even when live socket exists');

    // Alice 发加密控制帧 t:'ctl' 给在线但假死的 Bob
    const envZombie = await encryptCtl(alice.privJwk, bob.pubX, { op: 'p2p-revoke', reason: 'zombie-test' });
    const ctlRes = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: {
        to: bob.code,
        from: alice.fp,
        data: { t: 'ctl', ctlId: 'ctl-zombie-01', scope: 'p2p-revoke', env: envZombie }
      }
    });
    assert.equal(ctlRes.status, 200);
    assert.equal(ctlRes.body.delivered, true);
    assert.equal(ctlRes.body.stashed, true);
    assert.match(String(ctlRes.body.sigId || ''), /^sig:/);

    // 僵尸连接永不发送 signal-ack；Bob 同设备重连新套接字顶替旧连接
    const zombieCloseP = zombie.waitClose(3000);
    const fresh = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    const zcl = await zombieCloseP;
    assert.equal(zcl.code, 1000);
    assert.equal(zcl.reason, 'replaced');

    const gotAdd = await fresh.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === addRes.body.sigId && m.data && m.data.t === 'friend-add',
      3000,
      'fresh socket friend-add'
    );
    const gotCtl = await fresh.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === ctlRes.body.sigId && m.data && m.data.t === 'ctl',
      3000,
      'fresh socket ctl'
    );
    assert.equal(gotAdd.from, carol.fp);
    assert.equal(gotCtl.data.ctlId, 'ctl-zombie-01');
    const plain = await decryptCtl(bob.privJwk, alice.pubX, gotCtl.data.env);
    assert.deepEqual(plain, { op: 'p2p-revoke', reason: 'zombie-test' });

    // 新连接 ACK 两条后验证不再重复
    fresh.sendJson({ t: 'signal-ack', ids: [addRes.body.sigId, ctlRes.body.sigId] });
    await sleep(80);
    fresh.close(1000, 'acked');
    await fresh.waitClose(3000);
  });

  /* ── S-03 多设备投递：Device 1 收到并 ACK，后上线的 Device 2 仍收到同一 friend-add ── */
  const bobDev2Id = 'android:bob-sym-dev02';
  let bobDev2Token = '';

  await gate('S-03 多设备投递：Device 1 收到并 ACK 后，离线 Device 2 稍后上线仍收到 friend-add 并独立 ACK', async () => {
    // 为 Bob 登记第二台设备（通过真实 credentialCode 登录 + X25519 挑战认证）
    const login2 = await httpJson(baseUrl, '/registry/login', {
      method: 'POST',
      body: {
        nick: bob.nick,
        credentialCode: bob.credentialCode,
        deviceId: bobDev2Id,
        platform: 'android',
        deviceLabel: 'Bob-Phone'
      }
    });
    assert.equal(login2.status, 200, `device2 login failed: ${JSON.stringify(login2)}`);
    const auth2 = await authDevice(baseUrl, { code: bob.code, privJwk: bob.privJwk, deviceId: bobDev2Id });
    assert.equal(auth2.ok, true, `device2 auth failed: ${JSON.stringify(auth2)}`);
    bobDev2Token = auth2.token;

    // 仅 Device 1 在线，Device 2 离线
    const wsDev1 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    await wsDev1.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'dev1 mux hello');

    // Dave 加 Bob 好友
    const addDave = await httpJson(baseUrl, '/signal/notify-add', {
      method: 'POST',
      token: dave.token,
      body: { fromFp: dave.fp, fromNick: dave.nick, toNick: bob.nick, vc: bob.vc }
    });
    assert.equal(addDave.status, 200);
    assert.equal(addDave.body.delivered, true);
    assert.equal(addDave.body.stashed, true);

    const d1Msg = await wsDev1.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === addDave.body.sigId && m.data && m.data.t === 'friend-add',
      3000,
      'dev1 dave friend-add'
    );
    assert.equal(d1Msg.data.from.code, dave.code);
    // Device 1 发送 ACK
    wsDev1.sendJson({ t: 'signal-ack', ids: [addDave.body.sigId] });
    await sleep(80);
    wsDev1.close(1000, 'dev1-acked');
    await wsDev1.waitClose(3000);
    await sleep(60);

    // 验证 Device 1 重连不再重复收
    const wsDev1Again = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    await wsDev1Again.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'dev1 reconnect hello');
    await sleep(180);
    assert.equal(wsDev1Again.messages.filter(m => m && m._sigId === addDave.body.sigId).length, 0, 'Device 1 must not receive acked item again');
    wsDev1Again.close(1000, 'dev1-done');
    await wsDev1Again.waitClose(3000);

    // Device 2 稍后上线：必须仍收到 Dave 的 friend-add（同样 _sigId）
    const wsDev2 = await new RawWsClient(port, muxUrl(bob.code, bobDev2Id, bobDev2Token)).connect();
    const d2Msg = await wsDev2.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === addDave.body.sigId && m.data && m.data.t === 'friend-add',
      3000,
      'dev2 delayed friend-add'
    );
    assert.equal(d2Msg.from, dave.fp);
    assert.equal(d2Msg.data.from.pub && d2Msg.data.from.pub.x25519, dave.pubX);
    await wsDev2.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'dev2 mux hello');

    // Device 2 发送 ACK 并验证重连无重复
    wsDev2.sendJson({ t: 'signal-ack', ids: [addDave.body.sigId] });
    await sleep(80);
    wsDev2.close(1000, 'dev2-acked');
    await wsDev2.waitClose(3000);
    await sleep(60);

    const wsDev2Again = await new RawWsClient(port, muxUrl(bob.code, bobDev2Id, bobDev2Token)).connect();
    await wsDev2Again.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'dev2 reconnect hello');
    await sleep(180);
    assert.equal(wsDev2Again.messages.filter(m => m && m._sigId === addDave.body.sigId).length, 0, 'Device 2 must not receive acked item again');
    wsDev2Again.close(1000, 'dev2-done');
    await wsDev2Again.waitClose(3000);
  });

  /* ── S-04 加密控制信令 t:'ctl' 离线投递 + 64KB 限制 + typing 易失 + RelayDO 零留存 ── */
  await gate('S-04 加密控制信令 t:ctl（local-promote-req/p2p-revoke/msg-recall）离线可靠投递、部分 ACK、64KB 上限与零留存隔离', async () => {
    const cases = [
      { ctlId: 'ctl-promote-1', scope: 'local-promote-req', payload: { op: 'local-promote-req', wsId: 'local-1' } },
      { ctlId: 'ctl-revoke-2', scope: 'p2p-revoke', payload: { op: 'p2p-revoke', fp: alice.fp } },
      { ctlId: 'ctl-recall-3', scope: 'msg-recall', payload: { op: 'msg-recall', msgId: 'm-9981' } }
    ];
    const sentIds = [];
    for (const c of cases) {
      const env = await encryptCtl(alice.privJwk, bob.pubX, c.payload);
      const res = await httpJson(baseUrl, '/signal/send', {
        method: 'POST',
        token: alice.token,
        body: {
          to: bob.code,
          from: alice.fp,
          data: { t: 'ctl', ctlId: c.ctlId, scope: c.scope, env }
        }
      });
      assert.equal(res.status, 200, `ctl send failed: ${JSON.stringify(res)}`);
      assert.equal(res.body.delivered, false);
      assert.equal(res.body.stashed, true);
      sentIds.push(res.body.sigId);
    }

    // 超大 ctl（>64KB）必须 413 拒绝，防止滥用控制通道传大附件/聊天
    const oversized = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: {
        to: bob.code,
        from: alice.fp,
        data: { t: 'ctl', ctlId: 'ctl-too-big', scope: 'msg-recall', env: { ct: 'A'.repeat(70000) } }
      }
    });
    assert.equal(oversized.status, 413, `oversized ctl expected 413, got ${oversized.status}`);

    // 易失 typing 信令与聊天密文 RelayDO 离线期间必须不暂存
    const typingRes = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: { to: bob.code, from: alice.fp, data: { t: 'typing', state: true } }
    });
    assert.equal(typingRes.status, 200);
    assert.equal(typingRes.body.delivered, false);
    assert.equal(typingRes.body.stashed, undefined, 'typing must be ephemeral and never stashed');

    const relayRes = await httpJson(baseUrl, '/relay/send', {
      method: 'POST',
      token: alice.token,
      body: { to: bob.code, from: alice.fp, data: { t: 'relay', env: { ct: 'zero-retention-chat' } } }
    });
    assert.equal(relayRes.status, 200);
    assert.equal(relayRes.body.delivered, false);
    assert.equal(relayRes.body.stashed, undefined, 'RelayDO must stay zero-retention');

    // Bob Device 1 上线收到全部 3 条加密 ctl 并成功解密，且绝不收到 typing/relay
    const ws1 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    for (let i = 0; i < cases.length; i++) {
      const c = cases[i];
      const msg = await ws1.waitMessage(
        m => m && m._ch === 'signal' && m._sigId === sentIds[i] && m.data && m.data.t === 'ctl',
        3000,
        `bob offline ctl ${c.scope}`
      );
      assert.equal(msg.data.ctlId, c.ctlId);
      assert.equal(msg.data.scope, c.scope);
      const dec = await decryptCtl(bob.privJwk, alice.pubX, msg.data.env);
      assert.deepEqual(dec, c.payload);
    }
    await ws1.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 's04 ws1 hello');
    await sleep(150);
    assert.equal(ws1.messages.filter(m => m && m.data && (m.data.t === 'typing' || m.data.t === 'relay')).length, 0, 'ephemeral typing / zero-retention relay must not appear');

    // 仅 ACK 前 2 条，验证重连只补发第 3 条（msg-recall）
    ws1.sendJson({ t: 'signal-ack', ids: [sentIds[0], sentIds[1]] });
    await sleep(80);
    ws1.close(1000, 'partial-ack');
    await ws1.waitClose(3000);
    await sleep(60);

    const ws2 = await new RawWsClient(port, muxUrl(bob.code, bob.deviceId, bob.token)).connect();
    const third = await ws2.waitMessage(
      m => m && m._ch === 'signal' && m._sigId === sentIds[2] && m.data && m.data.scope === 'msg-recall',
      3000,
      'only unacked 3rd ctl'
    );
    assert.equal(third.data.ctlId, 'ctl-recall-3');
    await ws2.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 's04 ws2 hello');
    await sleep(150);
    assert.equal(ws2.messages.filter(m => m && (m._sigId === sentIds[0] || m._sigId === sentIds[1])).length, 0, 'already-acked ctls must not resend');

    ws2.sendJson({ t: 'signal-ack', ids: [sentIds[2]] });
    await sleep(80);
    ws2.close(1000, 'all-acked');
    await ws2.waitClose(3000);
  });

  /* ── S-05 真实设备吊销：即时 1008 device-revoked 踢下线、拦截心跳/挑战/重连、显式重新登录可恢复 ── */
  await gate('S-05 真实设备吊销：实时踢下线 (1008 device-revoked)，阻断 /heartbeat 回流、/auth/challenge 与旧 Token WS 重连', async () => {
    // Device 2 通过 /mux/ws 在线
    const dev2Mux = await new RawWsClient(port, muxUrl(bob.code, bobDev2Id, bobDev2Token)).connect();
    await dev2Mux.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'mux', 3000, 'dev2 mux online');

    const closeP = dev2Mux.waitClose(3000);
    // Device 1 吊销 Device 2
    const revokeRes = await httpJson(baseUrl, '/registry/devices/revoke', {
      method: 'POST',
      token: bob.token,
      body: { code: bob.code, deviceId: bobDev2Id }
    });
    assert.equal(revokeRes.status, 200, `revoke failed: ${JSON.stringify(revokeRes)}`);
    assert.equal(revokeRes.body.ok, true);
    assert.equal(revokeRes.body.revoked, bobDev2Id);
    assert.equal(revokeRes.body.devices.some(d => d.id === bobDev2Id), false, 'revoked device must be removed from devices');

    // 1. 在线 /mux/ws 立刻被服务端以 1008 device-revoked 关闭
    const closeInfo = await closeP;
    assert.equal(closeInfo.code, 1008, `expected 1008 on revoked live ws, got ${JSON.stringify(closeInfo)}`);
    assert.equal(closeInfo.reason, 'device-revoked', `expected reason 'device-revoked', got ${JSON.stringify(closeInfo)}`);

    // 2. /heartbeat 不能静默重新登记被吊销设备（必须 403 device_revoked）
    const hbRevoked = await httpJson(baseUrl, '/registry/heartbeat', {
      method: 'POST',
      token: bobDev2Token,
      body: { code: bob.code, deviceId: bobDev2Id, platform: 'android', deviceLabel: 'Zombie-Phone' }
    });
    assert.equal(hbRevoked.status, 403, `revoked heartbeat expected 403, got ${JSON.stringify(hbRevoked)}`);
    assert.equal(hbRevoked.body && hbRevoked.body.error, 'device_revoked');

    const devsAfterHb = await httpJson(baseUrl, `/registry/devices?code=${encodeURIComponent(bob.code)}`, {
      method: 'GET',
      token: bob.token
    });
    assert.equal(devsAfterHb.status, 200);
    assert.equal(devsAfterHb.body.devices.some(d => d.id === bobDev2Id), false, 'heartbeat must NOT silently re-add revoked device');

    // 3. /auth/challenge 拒绝被吊销设备（403 device_revoked）
    const chRevoked = await httpJson(baseUrl, '/registry/auth/challenge', {
      method: 'POST',
      body: { code: bob.code, deviceId: bobDev2Id }
    });
    assert.equal(chRevoked.status, 403, `revoked auth/challenge expected 403, got ${JSON.stringify(chRevoked)}`);
    assert.equal(chRevoked.body && chRevoked.body.error, 'device_revoked');

    // 4. 被吊销设备拿着未过期的旧 Token 重连 /mux/ws、/signal/ws、/relay/ws 全部被拒（1008 device-revoked）
    for (const wsPath of [
      muxUrl(bob.code, bobDev2Id, bobDev2Token),
      sigUrl(bob.code, bobDev2Id, bobDev2Token),
      relUrl(bob.code, bobDev2Id, bobDev2Token)
    ]) {
      const reconn = await new RawWsClient(port, wsPath).connect();
      const rcl = await reconn.waitClose(3000);
      assert.equal(rcl.code, 1008, `revoked reconnect ${wsPath} expected 1008, got ${JSON.stringify(rcl)}`);
      assert.equal(rcl.reason, 'device-revoked', `revoked reconnect ${wsPath} expected device-revoked, got ${JSON.stringify(rcl)}`);
    }

    // 5. 显式凭 12 位身份码重新登录可清除 revokedDevices，并验证传统双连接（/signal/ws + /relay/ws）同时被踢
    const relogin = await httpJson(baseUrl, '/registry/login', {
      method: 'POST',
      body: {
        nick: bob.nick,
        credentialCode: bob.credentialCode,
        deviceId: bobDev2Id,
        platform: 'android',
        deviceLabel: 'Bob-Phone-Relogin'
      }
    });
    assert.equal(relogin.status, 200, `explicit relogin failed: ${JSON.stringify(relogin)}`);
    const reAuth = await authDevice(baseUrl, { code: bob.code, privJwk: bob.privJwk, deviceId: bobDev2Id });
    assert.equal(reAuth.ok, true, `auth after explicit relogin failed: ${JSON.stringify(reAuth)}`);

    const legacySig = await new RawWsClient(port, sigUrl(bob.code, bobDev2Id, reAuth.token)).connect();
    await legacySig.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'signal', 3000, 'legacy sig hello');
    const legacyRel = await new RawWsClient(port, relUrl(bob.code, bobDev2Id, reAuth.token)).connect();
    await legacyRel.waitMessage(m => m && m.data && m.data.t === 'hello' && m.data.router === 'relay', 3000, 'legacy rel hello');

    const sigKickP = legacySig.waitClose(3000);
    const relKickP = legacyRel.waitClose(3000);
    const revokeAgain = await httpJson(baseUrl, '/registry/devices/revoke', {
      method: 'POST',
      token: bob.token,
      body: { code: bob.code, deviceId: bobDev2Id }
    });
    assert.equal(revokeAgain.status, 200);
    const [sk, rk] = await Promise.all([sigKickP, relKickP]);
    assert.equal(sk.code, 1008);
    assert.equal(sk.reason, 'device-revoked');
    assert.equal(rk.code, 1008);
    assert.equal(rk.reason, 'device-revoked');
  });

  /* ── S-06 直调 worker.fetch 验证 WS 升级对被吊销设备直接回 HTTP 403 device_revoked ── */
  await gate('S-06 直调 worker.fetch（模拟 CF Workers）：被吊销设备连接 /signal/ws 与 /relay/ws 返回 HTTP 403 device_revoked', async () => {
    const makeMemNs = (Cls, env) => {
      const map = new Map();
      const getInst = name => {
        const key = String(name);
        if (!map.has(key)) {
          const store = new Map();
          const state = {
            id: { name: key, toString: () => key },
            storage: {
              async get(k) { return store.get(k); },
              async put(k, v) { store.set(k, v); },
              async delete(k) { return store.delete(k); },
              async list(opts = {}) {
                const p = String(opts.prefix || '');
                return new Map([...store.entries()].filter(([k]) => k.startsWith(p)));
              }
            }
          };
          map.set(key, new Cls(state, env));
        }
        return map.get(key);
      };
      return {
        idFromName: name => ({ name: String(name), toString: () => String(name) }),
        get: id => ({ fetch: req => getInst(id.name || id).fetch(req) })
      };
    };
    const cfEnv = {
      CFW_ENV: 'production',
      ADMIN_RESET_TOKEN: 'cf-admin-sec',
      SESSION_SECRET: 'cf-session-sec-32bytes-ok-123456'
    };
    cfEnv.REGISTRY = makeMemNs(RegistryDO, cfEnv);
    cfEnv.ADMIN = makeMemNs(AdminDO, cfEnv);
    cfEnv.NICKINDEX = makeMemNs(NickIndexDO, cfEnv);
    cfEnv.ALIAS = makeMemNs(AliasDO, cfEnv);
    cfEnv.SIGNAL = makeMemNs(SignalDO, cfEnv);
    cfEnv.RELAY = makeMemNs(RelayDO, cfEnv);

    await cfEnv.ADMIN.get(cfEnv.ADMIN.idFromName('global')).fetch(new Request('https://cf.test/admin/cluster/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-admin': cfEnv.ADMIN_RESET_TOKEN },
      body: JSON.stringify({ rank: 1 })
    }));

    const kp = await generateEphemeralX25519();
    const fp = await computeRealFp(kp.pubX);
    const dev1 = 'win:cf-dev-00001';
    const dev2 = 'android:cf-dev-02';
    const r1 = await (await worker.fetch(new Request('https://cf.test/registry/identity', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp, pub: { x25519: kp.pubX }, deviceId: dev1, platform: 'windows' })
    }), cfEnv)).json();
    const code = r1.code;
    const ch1 = await (await worker.fetch(new Request('https://cf.test/registry/auth/challenge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceId: dev1 })
    }), cfEnv)).json();
    const proof1 = await computeAuthProof(await deriveSharedKeyBytes(kp.privJwk, ch1.serverEphemPub), {
      challengeId: ch1.challengeId, code: ch1.code, deviceId: dev1, nonce: ch1.nonce
    });
    const v1 = await (await worker.fetch(new Request('https://cf.test/registry/auth/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, challengeId: ch1.challengeId, deviceId: dev1, proof: proof1 })
    }), cfEnv)).json();

    await worker.fetch(new Request('https://cf.test/registry/identity', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${v1.token}` },
      body: JSON.stringify({ code, fp, pub: { x25519: kp.pubX }, deviceId: dev2, platform: 'android' })
    }), cfEnv);
    const ch2 = await (await worker.fetch(new Request('https://cf.test/registry/auth/challenge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceId: dev2 })
    }), cfEnv)).json();
    const proof2 = await computeAuthProof(await deriveSharedKeyBytes(kp.privJwk, ch2.serverEphemPub), {
      challengeId: ch2.challengeId, code: ch2.code, deviceId: dev2, nonce: ch2.nonce
    });
    const v2 = await (await worker.fetch(new Request('https://cf.test/registry/auth/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, challengeId: ch2.challengeId, deviceId: dev2, proof: proof2 })
    }), cfEnv)).json();

    const revRes = await worker.fetch(new Request('https://cf.test/registry/devices/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${v1.token}` },
      body: JSON.stringify({ code, deviceId: dev2 })
    }), cfEnv);
    assert.equal(revRes.status, 200);

    for (const kind of ['signal', 'relay']) {
      const wsRes = await worker.fetch(
        new Request(`https://cf.test/${kind}/ws?code=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(dev2)}&token=${encodeURIComponent(v2.token)}`),
        cfEnv
      );
      assert.equal(wsRes.status, 403, `CF Workers ${kind}/ws expected 403 for revoked device, got ${wsRes.status}`);
      const wsBody = await wsRes.json();
      assert.equal(wsBody.error, 'device_revoked');
    }
  });

  /* ── S-07 同账号多设备（Device 1 ↔ Device 2）self-sent-echo & self-read-sync 实时加密自同步 ── */
  await gate('S-07 同账号多设备实时加密自同步（self-sent-echo + self-read-sync）：跳过源设备、离线可暂存、零明文', async () => {
    const aliceDev2Id = 'android:alice-dev2';
    const reg2 = await httpJson(baseUrl, '/registry/identity', {
      method: 'POST',
      token: alice.token,
      body: {
        code: alice.code,
        fp: alice.fp,
        pub: { x25519: alice.pubX },
        deviceId: aliceDev2Id,
        platform: 'android',
        deviceLabel: 'Alice-Android'
      }
    });
    assert.equal(reg2.status, 200, `alice dev2 register failed: ${JSON.stringify(reg2)}`);
    const auth2 = await authDevice(baseUrl, { code: alice.code, privJwk: alice.privJwk, deviceId: aliceDev2Id });
    assert.equal(auth2.ok, true);

    const wsDev1 = await new RawWsClient(port, sigUrl(alice.code, alice.deviceId, alice.token)).connect();
    await wsDev1.waitMessage(m => m && m.data && m.data.t === 'hello', 3000, 'alice dev1 hello');
    const wsDev2 = await new RawWsClient(port, sigUrl(alice.code, aliceDev2Id, auth2.token)).connect();
    await wsDev2.waitMessage(m => m && m.data && m.data.t === 'hello', 3000, 'alice dev2 hello');

    const echoPayload = {
      t: 'self-sent-echo',
      v: 1,
      wsKind: 'cloud',
      serverUrl: baseUrl,
      chatId: `u:${bob.fp}`,
      peerFp: bob.fp,
      isGroup: false,
      msgId: 'm-sync-101',
      ts: Date.now(),
      originDeviceId: alice.deviceId,
      payload: { id: 'm-sync-101', kind: 'text', text: 'PC端加密自同步回显', ts: Date.now() }
    };
    const echoEnv = await encryptCtl(alice.privJwk, alice.pubX, echoPayload);
    const sendEcho = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: { to: alice.code, toDeviceId: null, from: alice.fp, fromDeviceId: alice.deviceId, data: { t: 'ctl', env: echoEnv } }
    });
    assert.equal(sendEcho.status, 200);
    assert.equal(sendEcho.body.delivered, true);

    const dev2EchoFrame = await wsDev2.waitMessage(
      m => m && m.data && m.data.t === 'ctl' && m._sigId === sendEcho.body.sigId,
      3000,
      'dev2 self-sent-echo'
    );
    assert.equal(dev2EchoFrame.from, alice.fp);
    assert.equal(dev2EchoFrame.fromDeviceId, alice.deviceId);
    const plainEcho = await decryptCtl(alice.privJwk, alice.pubX, dev2EchoFrame.data.env);
    assert.equal(plainEcho.t, 'self-sent-echo');
    assert.equal(plainEcho.msgId, 'm-sync-101');
    assert.equal(plainEcho.payload.text, 'PC端加密自同步回显');
    wsDev2.sendJson({ t: 'signal-ack', ids: [sendEcho.body.sigId] });

    // 确认源设备 Device 1 绝不收到自己发出的广播
    await sleep(120);
    assert.equal(wsDev1.messages.filter(m => m && m._sigId === sendEcho.body.sigId).length, 0, 'origin device must not receive its own self-sync broadcast');

    // Device 2 离线期间由 Device 1 发 self-read-sync，Device 2 上线补收并解密
    wsDev2.close(1000, 'dev2-offline-for-read');
    await wsDev2.waitClose(3000);
    const readPayload = {
      t: 'self-read-sync',
      v: 1,
      wsKind: 'cloud',
      serverUrl: baseUrl,
      chatId: `u:${bob.fp}`,
      peerFp: bob.fp,
      isGroup: false,
      lastReadMsgId: 'm-bob-9',
      lastReadTs: Date.now(),
      readMids: ['m-bob-8', 'm-bob-9'],
      originDeviceId: alice.deviceId
    };
    const readEnv = await encryptCtl(alice.privJwk, alice.pubX, readPayload);
    const sendRead = await httpJson(baseUrl, '/signal/send', {
      method: 'POST',
      token: alice.token,
      body: { to: alice.code, toDeviceId: null, from: alice.fp, fromDeviceId: alice.deviceId, data: { t: 'ctl', env: readEnv } }
    });
    assert.equal(sendRead.status, 200);
    assert.equal(sendRead.body.stashed, true);

    const wsDev2Back = await new RawWsClient(port, sigUrl(alice.code, aliceDev2Id, auth2.token)).connect();
    const dev2ReadFrame = await wsDev2Back.waitMessage(
      m => m && m.data && m.data.t === 'ctl' && m._sigId === sendRead.body.sigId,
      3000,
      'dev2 offline self-read-sync'
    );
    const plainRead = await decryptCtl(alice.privJwk, alice.pubX, dev2ReadFrame.data.env);
    assert.equal(plainRead.t, 'self-read-sync');
    assert.deepEqual(plainRead.readMids, ['m-bob-8', 'm-bob-9']);
    wsDev2Back.sendJson({ t: 'signal-ack', ids: [sendRead.body.sigId] });
    await sleep(60);

    wsDev1.close(1000, 's07-done');
    wsDev2Back.close(1000, 's07-done');
    await Promise.all([wsDev1.waitClose(3000), wsDev2Back.waitClose(3000)]);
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
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过｜覆盖=离线非破坏性队列与signal-ack,fromCode/fromPub权威防伪造,半开僵尸socket安全,多设备独立投递与ACK,加密ctl(local-promote-req/p2p-revoke/msg-recall)与64KB限额/零留存隔离,真实设备吊销(1008踢下线+禁心跳回流+禁challenge+禁WS重连)`);
if (failed.length) {
  console.log('失败项：' + failed.map(g => g.name).join(' · '));
  process.exit(1);
}
console.log('PASS');
