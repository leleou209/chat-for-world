// 建构 137 验证：独立本地 P2P 直连层（切服不断 P2P）+ 多云端账户并发连接池（serverConns）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

function makeMockWebSocketClass() {
  const created = [];
  class MockWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.closed = false;
      created.push(this);
    }
    close() { this.readyState = 3; this.closed = true; }
  }
  MockWS.OPEN = 1; MockWS.CLOSED = 3; MockWS.CLOSING = 2;
  return { MockWS, created };
}

function loadNet(relPath) {
  const { MockWS, created } = makeMockWebSocketClass();
  const mem = new Map();
  const sandbox = {
    window: {},
    addEventListener() {},
    navigator: { onLine: true },
    document: { visibilityState: 'visible', addEventListener() {} },
    localStorage: { getItem: k => mem.get(k) || null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) },
    WebSocket: MockWS,
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    crypto: crypto.webcrypto,
    TextEncoder, TextDecoder, Uint8Array, BigInt,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: (fn, ms, ...args) => { const t = setTimeout(fn, ms, ...args); if (t && typeof t.unref === 'function') t.unref(); return t; },
    clearTimeout,
    setInterval: (fn, ms, ...args) => { const t = setInterval(fn, ms, ...args); if (t && typeof t.unref === 'function') t.unref(); return t; },
    clearInterval,
    console
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(root, relPath), 'utf8'), sandbox, { filename: relPath });
  return { net: sandbox.window.NET || sandbox.window.MobileNet, created };
}

for (const [label, rel] of [['desktop', 'client/renderer/js/net.js'], ['mobile', 'mobile/net.js']]) {
  const { net } = loadNet(rel);
  // 1. 建立模拟本地 P2P 直连
  let p2pClosed = false;
  net.peers['AA:BB:CC:DD:EE:FF:00:11'] = {
    status: 'direct',
    pc: { close() { p2pClosed = true; } },
    dc: { readyState: 'open' }
  };

  // 2. 切换云端服务器（switchServerTransport）绝不关闭已建好的 P2P 连接
  net.switchServerTransport({ api: 'https://server-b.workers.dev', code: '2345678', fp: '11:22:33:44:55:66:77:88' });
  assert.equal(p2pClosed, false, `${label}: switching cloud server must NOT close live P2P DataChannel`);
  assert.ok(net.peers['AA:BB:CC:DD:EE:FF:00:11'], `${label}: P2P peer entry must remain intact`);

  // 3. 多云端账户并发连接池：同时连接 cloud:prod 和 cloud:guild，断开其一不影响另一台与 P2P
  const c1 = net.connectCloudWorkspace('cloud:prod', { api: 'https://prod.workers.dev', code: '1111111' });
  const c2 = net.connectCloudWorkspace('cloud:guild', { api: 'https://guild.workers.dev', code: '2222222' });
  assert.ok(c1 && c2);
  assert.equal(Object.keys(net.serverConns).length, 2);

  net.disconnectCloudWorkspace('cloud:prod');
  assert.equal(Object.keys(net.serverConns).length, 1);
  assert.ok(net.serverConns['cloud:guild'], `${label}: disconnecting cloud:prod must leave cloud:guild alive`);
  assert.equal(p2pClosed, false, `${label}: disconnecting cloud workspace must NOT close P2P`);
}

console.log(JSON.stringify({ ok: true, verified: ['desktop', 'mobile'], checks: ['p2p-survives-server-switch', 'multi-cloud-connection-pool'] }, null, 2));
