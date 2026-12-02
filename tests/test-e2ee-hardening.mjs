#!/usr/bin/env node
// chat for world · P0/P1 E2EE 真实性 + 密钥/无痕隐私加固回归门禁
//
// 纯 Node 22 可直接运行（零第三方依赖）：在 vm 沙箱中加载桌面端与移动端真实网络层源码，
// 不依赖 Electron / 浏览器 / 真实服务器，逐项验证：
// 1. 1v1 密文 AAD 绑定（from / to / mid / ts）正常加解密；
// 2. 篡改 from / to / mid / ts 或反射旧信封必失败；
// 3. 重放同一信封必被拒收（E2E_REPLAY），新 iv 重发同 mid 仍可通过（避免破坏正常重试）；
// 4. 通话信令 call-* 以 callId 为 AAD 封装为 call-enc，密文中不出现 SDP/ICE 明文；
// 5. 历史无 aad 字段的 legacy 信封保持过渡兼容；
// 6. /app 无痕端 privateJwk / sessionToken 不写入 sessionStorage（源码静态校验）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALICE = 'fp-alice-e2ee-0001';
const BOB = 'fp-bob-e2ee-0002';
const EVE = 'fp-eve-reflection-003';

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

class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  constructor() { this.readyState = FakeWebSocket.CLOSED; }
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

function loadNetworkModule(relPath, globalName) {
  const source = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const win = {};
  const capture = { fetchBodies: [] };
  const sandbox = {
    window: win,
    document: {
      visibilityState: 'visible',
      hidden: false,
      addEventListener() {},
      removeEventListener() {}
    },
    navigator: { onLine: true, language: 'zh-CN' },
    WebSocket: FakeWebSocket,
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
    console,
    fetch: async (url, opts = {}) => {
      try { capture.fetchBodies.push(opts && opts.body ? JSON.parse(opts.body) : null); } catch { capture.fetchBodies.push(null); }
      return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
    }
  };
  win.addEventListener = () => {};
  win.removeEventListener = () => {};
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: relPath });
  const NET = win[globalName];
  assert.ok(NET, `${relPath} 未导出 ${globalName}`);
  assert.ok(NET._e2e && typeof NET._e2e.encryptFor === 'function' && typeof NET._e2e.decryptFrom === 'function',
    `${relPath} 未暴露最小 E2E 测试钩子`);
  return { NET, capture, win };
}

async function makeSharedKey() {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
  return globalThis.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function cloneEnv(env) { return JSON.parse(JSON.stringify(env)); }

// vm 沙箱内的对象与主 realm 原型不同，deepStrictEqual 会误报；统一走 JSON 归一化后比较
function assertSameJson(actual, expected, message) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);
}

async function legacyEncrypt(key, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(obj))
  );
  return { iv: Buffer.from(iv).toString('base64'), ct: Buffer.from(ct).toString('base64') };
}

function wireFakePeer(NET, fp) {
  const box = { sent: [] };
  NET.peers[fp] = {
    dc: {
      readyState: 'open',
      bufferedAmount: 0,
      send(raw) { box.sent.push(JSON.parse(raw)); },
      addEventListener() {},
      removeEventListener() {}
    },
    pc: { connectionState: 'connected', iceConnectionState: 'connected' }
  };
  return box;
}

async function runSuite(label, relPath, globalName) {
  const sender = loadNetworkModule(relPath, globalName);
  const receiver = loadNetworkModule(relPath, globalName);
  const S = sender.NET, R = receiver.NET;
  const key = await makeSharedKey();
  S.me.fp = ALICE;
  R.me.fp = BOB;
  S.keys[BOB] = key;
  R.keys[ALICE] = key;

  await gate(`${label} · 1v1 DM AAD 正常加解密并绑定 from/to/mid/ts`, async () => {
    const payload = { t: 'msg', kind: 'text', id: 'm-e2ee-1', text: '端到端密文正文', ts: Date.now() };
    const env = await S._e2e.encryptFor(BOB, payload);
    assert.equal(env.aad, 1, '信封必须标记 AAD 版本');
    assert.equal(env.k, 'dm', 'DM 信封必须标记 k=dm');
    assert.equal(env.f, ALICE, 'AAD 必须绑定发送方指纹');
    assert.equal(env.t, BOB, 'AAD 必须绑定接收方指纹');
    assert.equal(env.m, payload.id, 'AAD 必须绑定 mid');
    assert.equal(env.s, payload.ts, 'AAD 必须绑定 ts');
    assert.ok(!JSON.stringify(env).includes('端到端密文正文'), '密文信封不得泄漏消息正文');
    const got = await R._e2e.decryptFrom(ALICE, env);
    assertSameJson(got, payload);
  });

  await gate(`${label} · 篡改 from / to / mid / ts 必失败`, async () => {
    const payload = { t: 'msg', id: 'm-e2ee-2', text: 'tamper-me', ts: Date.now() };
    const base = await S._e2e.encryptFor(BOB, payload);

    const badFrom = cloneEnv(base); badFrom.f = EVE;
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, badFrom), /发送方不匹配/);

    const badTo = cloneEnv(base); badTo.t = EVE;
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, badTo), /接收方不匹配/);

    const badMid = cloneEnv(base); badMid.m = 'm-e2ee-evil';
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, badMid));

    const badTs = cloneEnv(base); badTs.s = base.s + 1;
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, badTs));
  });

  await gate(`${label} · 服务器反射旧信封（A→B 密文回投 A）必失败`, async () => {
    const payload = { t: 'msg', id: 'm-e2ee-3', text: 'reflect-me', ts: Date.now() };
    const env = await S._e2e.encryptFor(BOB, payload);
    // 服务器把 A→B 的密文当作 B→A 反射回 A：接收侧期望 from=BOB，但信封 f=ALICE
    await assert.rejects(() => S._e2e.decryptFrom(BOB, env), /发送方不匹配/);
  });

  await gate(`${label} · 同一信封重放必被拒收，新 iv 重试同 mid 仍可送达`, async () => {
    const payload = { t: 'msg', id: 'm-e2ee-4', text: 'replay-me', ts: Date.now() };
    const env = await S._e2e.encryptFor(BOB, payload);
    const first = await R._e2e.decryptFrom(ALICE, env);
    assertSameJson(first, payload);
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, cloneEnv(env)), err => err && err.code === 'E2E_REPLAY');
    // 正常重试会重新加密（新 iv），不得被误杀
    const retry = await S._e2e.encryptFor(BOB, payload);
    assert.notEqual(retry.iv, env.iv);
    const second = await R._e2e.decryptFrom(ALICE, retry);
    assertSameJson(second, payload);
  });

  await gate(`${label} · 异常时间戳（未来 / 超 30 天）被防重放窗口拒收`, async () => {
    const future = { t: 'msg', id: 'm-e2ee-5', text: 'future', ts: Date.now() + 20 * 60 * 1000 };
    const futureEnv = await S._e2e.encryptFor(BOB, future);
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, futureEnv), /时间戳/);

    const ancient = { t: 'msg', id: 'm-e2ee-6', text: 'ancient', ts: Date.now() - 31 * 24 * 60 * 60 * 1000 };
    const ancientEnv = await S._e2e.encryptFor(BOB, ancient);
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, ancientEnv), /时间戳/);

    const recent = { t: 'msg', id: 'm-e2ee-7', text: 'recent', ts: Date.now() - 29 * 24 * 60 * 60 * 1000 };
    const recentEnv = await S._e2e.encryptFor(BOB, recent);
    assertSameJson(await R._e2e.decryptFrom(ALICE, recentEnv), recent);
  });

  await gate(`${label} · 非消息包（typing）使用 pkt AAD 且 nonce 篡改必失败`, async () => {
    const env = await S._e2e.encryptFor(BOB, { t: 'typing' });
    assert.equal(env.aad, 1);
    assert.equal(env.k, 'pkt');
    assert.ok(env.n && env.n.length > 0, 'pkt 信封必须带随机 nonce');
    assertSameJson(await R._e2e.decryptFrom(ALICE, env), { t: 'typing' });
    const bad = cloneEnv(env); bad.n = 'tampered-nonce';
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, bad));
  });

  await gate(`${label} · 通话信令以 callId 为 AAD 封装且不含 SDP 明文`, async () => {
    const offer = { t: 'call-offer', callId: 'call-e2ee-1', sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 10.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111' } };
    const env = await S._e2e.encryptFor(BOB, offer, null, { k: 'call', m: offer.callId });
    assert.equal(env.aad, 1);
    assert.equal(env.k, 'call');
    assert.equal(env.f, ALICE);
    assert.equal(env.t, BOB);
    assert.equal(env.m, offer.callId, 'AAD 必须绑定 callId');
    assert.ok(!JSON.stringify(env).includes('v=0'), '密文信封不得泄漏 SDP');
    assertSameJson(await R._e2e.decryptFrom(ALICE, env), offer);

    const bad = cloneEnv(env); bad.m = 'call-e2ee-evil';
    await assert.rejects(() => R._e2e.decryptFrom(ALICE, bad));
  });

  await gate(`${label} · 真实调用链：sendTo / sendCallSignal 输出 call-enc 且可解密`, async () => {
    S.setApi('http://127.0.0.1:1');
    S.sessionToken = 'test-session-token';
    S.sessionExpiresAt = Date.now() + 60 * 60 * 1000;
    S.peerCodes[BOB] = 'BOB-ROUTE-CODE';
    S.peerDeviceIds[BOB] = null;
    S.peerAllowP2P[BOB] = true;
    const dcBox = wireFakePeer(S, BOB);

    const msg = { t: 'msg', kind: 'text', id: 'm-e2ee-wire', text: 'wire-正文', ts: Date.now() };
    await S.sendTo(BOB, msg);
    assert.equal(dcBox.sent.length, 1, 'sendTo 应通过 DataChannel 发送加密信封');
    const wireEnv = dcBox.sent[0];
    assert.equal(wireEnv.aad, 1);
    assert.equal(wireEnv.k, 'dm');
    assert.ok(!JSON.stringify(wireEnv).includes('wire-正文'), '线上信封不得包含正文明文');
    assertSameJson(await R._e2e.decryptFrom(ALICE, wireEnv), msg);

    const offer = { t: 'call-offer', callId: 'call-wire-1', sdp: { type: 'offer', sdp: 'SECRET-DTLS-FINGERPRINT' } };
    const res = await S.sendCallSignal(BOB, offer);
    assert.equal(res && res.delivered, true, `sendCallSignal 应成功: ${JSON.stringify(res)}`);
    const body = sender.capture.fetchBodies[sender.capture.fetchBodies.length - 1];
    assert.ok(body && body.data, 'sendCallSignal 必须产生 /signal/send 请求');
    assert.equal(body.data.t, 'call-enc', '通话信令必须封装为 call-enc');
    assert.equal(body.data.callId, offer.callId);
    assert.equal(body.data.env.aad, 1);
    assert.equal(body.data.env.k, 'call');
    assert.ok(!JSON.stringify(body.data).includes('SECRET-DTLS-FINGERPRINT'), '线上不得出现 SDP 明文');
    assertSameJson(await R._e2e.decryptFrom(ALICE, body.data.env), offer);
  });

  await gate(`${label} · 历史无 aad 字段信封保持 legacy 过渡兼容`, async () => {
    const payload = { t: 'msg', id: 'm-legacy-1', text: 'legacy', ts: Date.now() };
    const env = await legacyEncrypt(key, payload);
    assert.equal(env.aad, undefined);
    assertSameJson(await R._e2e.decryptFrom(ALICE, env), payload);
  });

  await gate(`${label} · 自有设备（self:）AAD 双向绑定一致`, async () => {
    const meKey = await makeSharedKey();
    S.me.fp = ALICE;
    R.me.fp = ALICE;
    S.keys['self:dev-b'] = meKey;
    R.keys['self:dev-b'] = meKey;
    const payload = { t: 'msg', id: 'm-self-1', text: 'own-device', ts: Date.now() };
    const env = await S._e2e.encryptFor('self:dev-b', payload);
    assert.equal(env.f, ALICE);
    assert.equal(env.t, ALICE);
    assertSameJson(await R._e2e.decryptFrom('self:dev-b', env), payload);
  });
}

await runSuite('Desktop', 'client/renderer/js/net.js', 'NET');
await runSuite('Mobile', 'mobile/net.js', 'MobileNet');

await gate('/app 无痕端：privateJwk / sessionToken 不写入 sessionStorage', async () => {
  const file = path.join(ROOT, 'server', 'src', 'web-app-html.js');
  const src = fs.readFileSync(file, 'utf8');
  assert.ok(!/\b(document\.cookie|localStorage|indexedDB)\b/.test(src), '/app 源码不得出现 document.cookie / localStorage / indexedDB');
  assert.ok(!/sessionStorage\.setItem\(\s*SESSION_KEY\s*,\s*JSON\.stringify\(\s*state\s*\)\)/.test(src),
    '禁止把整个 state（含 privateJwk/sessionToken）序列化进 sessionStorage');

  const keysDecl = src.match(/const\s+EPHEMERAL_UI_KEYS\s*=\s*\[([^\]]*)\]/);
  assert.ok(keysDecl, '必须声明 sessionStorage 白名单 EPHEMERAL_UI_KEYS');
  assert.ok(!/privateJwk|sessionToken|identity|messages|friends|pendingReqs/.test(keysDecl[1]),
    'sessionStorage 白名单不得包含身份/令牌/消息/好友字段');

  const saveIdx = src.indexOf('function saveEphemeral()');
  const loadIdx = src.indexOf('function loadEphemeral()');
  assert.ok(saveIdx > 0 && loadIdx > saveIdx, 'saveEphemeral / loadEphemeral 必须存在');
  const saveBody = src.slice(saveIdx, loadIdx);
  assert.ok(/persistablePrefs\s*\(/.test(saveBody), 'saveEphemeral 必须只序列化白名单偏好');
  assert.ok(!/sessionToken|privateJwk|identity/.test(saveBody), 'saveEphemeral 不得触碰 sessionToken/privateJwk/identity');

  const loadBody = src.slice(loadIdx, src.indexOf('function t(key)', loadIdx));
  assert.ok(/state\.identity\s*=\s*null/.test(loadBody), 'loadEphemeral 必须丢弃历史 identity 残留');
  assert.ok(/state\.sessionToken\s*=\s*null/.test(loadBody), 'loadEphemeral 必须丢弃历史 sessionToken 残留');
});

await gate('桌面端云盘密钥迁移 + 导入身份网络缓存重置（源码约束）', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  assert.ok(/driveKeys\s*:/.test(src) && /st\.data\.driveKeys/.test(src), '云盘密钥必须随加密 app-state 持久化/恢复');
  const loadIdx = src.indexOf('function loadCloudDriveKeys()');
  assert.ok(loadIdx > 0, '缺少 loadCloudDriveKeys');
  const loadBody = src.slice(loadIdx, src.indexOf('function rememberCloudDriveKey', loadIdx));
  assert.ok(/localStorage\.removeItem\(CLOUD_DRIVE_KEYS_STORAGE\)/.test(loadBody), '迁移后必须清理旧明文 localStorage 键');
  assert.ok(!/localStorage\.setItem\(CLOUD_DRIVE_KEYS_STORAGE/.test(loadBody), '不得再向 localStorage 写入云盘密钥');

  const importIdx = src.indexOf('async function importDesktopLocalBackup()');
  assert.ok(importIdx > 0);
  const importBody = src.slice(importIdx, src.indexOf('let clearArm=', importIdx));
  assert.ok(/NET\.stop\s*\(/.test(importBody), '导入新身份后必须 NET.stop()');
  assert.ok(/NET\.keys\s*=\s*\{\}/.test(importBody) && /NET\.peerPubs\s*=\s*\{\}/.test(importBody), '必须清空 NET.keys / peerPubs 派生缓存');
  assert.ok(/NET\.setMe\s*\(/.test(importBody), '必须用新身份 NET.setMe');
  assert.ok(/NET\.init\s*\(/.test(importBody), '必须重新连接并认证');
});

const failed = gates.filter(g => !g.ok);
console.log('');
console.log(`Summary: ${gates.length - failed.length}/${gates.length} gates passed`);
if (failed.length) {
  for (const f of failed) console.log(`  FAILED: ${f.name} — ${f.error || ''}`);
  process.exit(1);
}
console.log('PASS  [E2EE 加固] AAD 绑定 / 防重放 / 通话信令加密 / /app 秘密仅留内存 全部通过');
