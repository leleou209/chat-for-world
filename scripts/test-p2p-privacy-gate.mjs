// 建构 139 验证：P2P 隐私硬边界（云端联系人严格禁 P2P 防暴露 IP；仅本地信任好友与自有设备允许 P2P）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

function loadNet(relPath) {
  let rtcCreated = 0;
  class FakeRTCPeerConnection {
    constructor() { rtcCreated++; this.iceConnectionState = 'new'; }
    createDataChannel() { return { readyState: 'connecting' }; }
    createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0' }); }
    setLocalDescription() { return Promise.resolve(); }
    setRemoteDescription() { return Promise.resolve(); }
    addIceCandidate() { return Promise.resolve(); }
    close() {}
  }
  const statuses = [];
  const mem = new Map();
  const sandbox = {
    window: {},
    addEventListener() {},
    navigator: { onLine: true },
    document: { visibilityState: 'visible', addEventListener() {} },
    localStorage: { getItem: k => mem.get(k) || null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) },
    RTCPeerConnection: FakeRTCPeerConnection,
    RTCSessionDescription: class { constructor(x) { Object.assign(this, x); } },
    RTCIceCandidate: class { constructor(x) { Object.assign(this, x); } },
    WebSocket: class { constructor() { this.readyState = 1; } close() {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    crypto: crypto.webcrypto,
    TextEncoder, TextDecoder, Uint8Array, BigInt,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    setTimeout, clearTimeout, console
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(root, relPath), 'utf8'), sandbox, { filename: relPath });
  const net = sandbox.window.NET || sandbox.window.MobileNet;
  net.started = true;
  net.me = { code: '1111111', fp: 'AA:AA:AA:AA:AA:AA:AA:AA', deviceId: 'dev-1' };
  net.hooks = { onStatus: (fp, st) => statuses.push({ fp, st }) };
  return { net, getRtcCreated: () => rtcCreated, statuses };
}

for (const [label, rel] of [['desktop', 'client/renderer/js/net.js'], ['mobile', 'mobile/net.js']]) {
  const { net, getRtcCreated, statuses } = loadNet(rel);
  const cloudFp = 'BB:BB:BB:BB:BB:BB:BB:BB';
  const localFp = 'CC:CC:CC:CC:CC:CC:CC:CC';

  // 1. 云端联系人默认 allowP2P=false -> connectPeer 严禁创建 RTCPeerConnection，且不得伪造在线/假绿状态
  net.registerPeer(cloudFp, { code: '2222222', pub: { x25519: 'abc' }, name: 'CloudStranger' });
  net.connectPeer(cloudFp);
  assert.equal(getRtcCreated(), 0, `${label}: cloud peer must NEVER trigger RTCPeerConnection`);
  assert.equal(statuses.some(s => s.fp === cloudFp && (s.st === 'direct' || s.st === 'relay')), false, `${label}: connectPeer must NOT emit fake-green direct/relay status for cloud peer`);

  // 2. 升入本地账户（setPeerP2PAllowed(true)）-> 允许建立 RTCPeerConnection P2P
  net.registerPeer(localFp, { code: '3333333', pub: { x25519: 'def' }, name: 'TrustedLocal', allowP2P: true });
  net.connectPeer(localFp);
  assert.ok(getRtcCreated() >= 1, `${label}: trusted local peer MUST be allowed to create RTCPeerConnection`);

  // 3. 降权关闭 P2P -> 立即销毁连接并回退 relay
  net.setPeerP2PAllowed(localFp, false);
  assert.equal(net.peers[localFp], undefined, `${label}: revoking P2P must tear down peer connection`);

  // 4. 伪造 self: 前缀的陌生人指纹必须被 isP2PAllowed 拒绝
  const forgedSelf = 'self:attacker-fake-device';
  assert.equal(net.isP2PAllowed(forgedSelf), false, `${label}: forged self: fp must NOT bypass P2P gate`);
  net.knownOwnDevices.add('my-real-phone');
  assert.equal(net.isP2PAllowed('self:my-real-phone'), true, `${label}: registered own device should allow P2P`);
}

console.log(JSON.stringify({ ok: true, verified: ['desktop', 'mobile'], checks: ['cloud-peer-zero-ice-no-ip-leak', 'local-peer-p2p-allowed', 'revoke-p2p-teardown', 'forged-self-prefix-blocked'] }, null, 2));
