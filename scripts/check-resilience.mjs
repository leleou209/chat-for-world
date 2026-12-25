#!/usr/bin/env node
// chat for world · 自动化抗风险与健壮性门禁检查（Build 165）
// 覆盖 12 项可回归的工程安全与容灾不变量（静态门禁 + 真实运行时行为验证），已接入 build-all.ps1。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
  }
}

/* 1. 运行时实测：禁止无 code 注册接管已存在 fp 账号 & 禁止覆写已有公钥 */
await check('runtime:no-identity-takeover-409', async () => {
  const { RegistryDO } = await import('../server/src/dos.js');
  const map = new Map();
  const state = {
    id: { name: 'user-1' },
    storage: {
      async get(k) { return map.get(k); },
      async put(k, v) { if (typeof k === 'object') Object.entries(k).forEach(([a, b]) => map.set(a, b)); else map.set(k, v); },
      async delete(k) { return map.delete(k); },
      async list(opts = {}) {
        const out = new Map();
        for (const [k, v] of map.entries()) {
          if (!opts.prefix || k.startsWith(opts.prefix)) out.set(k, v);
        }
        return out;
      }
    }
  };
  const reg = new RegistryDO(state, { ADMIN_RESET_TOKEN: 'adm', SESSION_SECRET: 'sec', CFW_ENV: 'production' });
  const r1 = await reg.fetch(new Request('https://do/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cfw-new-registration': '1' },
    body: JSON.stringify({ fp: 'AA:BB:CC:DD:EE:FF:11:22', pub: { x25519: 'victim-pub-key-1' }, deviceId: 'win:victim000001', platform: 'windows' })
  }));
  const d1 = await r1.json();
  assert.equal(r1.status, 200);
  assert.equal(d1.ok, true);

  // 攻击 1：无 code + 同 fp + 攻击者公钥尝试新建注册接管 -> 必须 409
  const r2 = await reg.fetch(new Request('https://do/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cfw-new-registration': '1' },
    body: JSON.stringify({ fp: 'AA:BB:CC:DD:EE:FF:11:22', pub: { x25519: 'attacker-pub-key' }, deviceId: 'win:evil00000001', platform: 'windows' })
  }));
  assert.equal(r2.status, 409, 'code-less duplicate fp registration must return 409');

  // 攻击 2：即便非新建标记，也绝不允许用不同公钥覆写原账号公钥 -> 必须 409
  const r3 = await reg.fetch(new Request('https://do/registry/identity', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fp: 'AA:BB:CC:DD:EE:FF:11:22', pub: { x25519: 'attacker-pub-key' } })
  }));
  assert.equal(r3.status, 409, 'public key overwrite for existing fp must return 409');
  const stored = map.get('user:' + d1.code);
  assert.equal(stored.pub.x25519, 'victim-pub-key-1', 'victim pubkey must remain untouched');
});

/* 2. 运行时实测：联邦面 4 条敏感入口全部强制鉴权，拒绝伪造 x-peer-from 与匿名清空 inbox */
await check('runtime:federation-auth-enforced', async () => {
  const { default: worker } = await import('../server/src/worker.js');
  const adminMap = new Map();
  const makeNs = () => ({
    idFromName: name => name,
    get: () => ({
      async fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === '/admin/fed-state' && req.method === 'GET') {
          return new Response(JSON.stringify({ ok: true, state: adminMap.get('fed:state') || null }), { status: 200 });
        }
        if (u.pathname === '/admin/fed-state' && req.method === 'POST') {
          const b = await req.json();
          adminMap.set('fed:state', b.state);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    })
  });
  const env = {
    CFW_ENV: 'production',
    CFW_NODE_ID: 'cf-official',
    CFW_MODULES: 'center,federation',
    ADMIN_RESET_TOKEN: 'super-secret-admin',
    SESSION_SECRET: 'super-secret-session',
    ADMIN: makeNs(),
    RELAY: makeNs()
  };
  const rRoutes = await worker.fetch(new Request('https://x.test/federation/routes'), env);
  assert.equal(rRoutes.status, 401, '/federation/routes must reject unauthenticated');

  const rInbox = await worker.fetch(new Request('https://x.test/federation/user-inbox?code=1000001&drain=1'), env);
  assert.equal(rInbox.status, 401, '/federation/user-inbox must reject unauthenticated drain');

  const rSend = await worker.fetch(new Request('https://x.test/federation/send', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetNode: 'sg-edge', targetCode: '1000001', ciphertext: 'abc' })
  }), env);
  assert.equal(rSend.status, 401, '/federation/send must reject unauthenticated');

  const rGossip = await worker.fetch(new Request('https://x.test/federation/gossip', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-peer-from': 'sg-edge' },
    body: JSON.stringify({ fromPeer: 'sg-edge', vector: [] })
  }), env);
  assert.equal(rGossip.status, 401, '/federation/gossip must reject spoofed x-peer-from without token');

  const rFwd = await worker.fetch(new Request('https://x.test/federation/forward', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-peer-from': 'sg-edge' },
    body: JSON.stringify({ msgId: 'm1', targetNode: 'cf-official', ciphertext: 'abc' })
  }), env);
  assert.equal(rFwd.status, 401, '/federation/forward must reject missing federation token');
});

/* 3. 运行时实测：PersistentDOStorage 损坏 JSON 时隔离 .corrupt 并从 .bak 恢复，绝不静默清空 */
await check('runtime:node-storage-corrupt-bak-recovery', async () => {
  const { PersistentDOStorage } = await import('../server/node-storage.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-resilience-'));
  try {
    const dbPath = path.join(tmpDir, 'user-1.json');
    const st1 = new PersistentDOStorage(dbPath);
    await st1.put('user:1000001', { code: '1000001', nick: 'alice' });
    st1.flushSync();
    await st1.put('user:1000002', { code: '1000002', nick: 'bob' });
    st1.flushSync();
    assert.ok(fs.existsSync(dbPath + '.bak'), '.bak must be created on subsequent flushSync');

    // 模拟崩溃截断主文件
    fs.writeFileSync(dbPath, '{"user:1000001": {BROKEN', 'utf8');
    const st2 = new PersistentDOStorage(dbPath);
    const recovered = await st2.get('user:1000001');
    assert.equal(recovered && recovered.nick, 'alice', 'must recover primary data from .bak when main JSON is corrupt');
    const corruptFiles = fs.readdirSync(tmpDir).filter(f => f.includes('.corrupt.'));
    assert.ok(corruptFiles.length >= 1, 'corrupt file must be quarantined');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/* 4. 运行时实测：桌面 esc() 与 safeMediaUrl() / safeDownloadUrl() 拦截 XSS 与外链 IP 探针 */
await check('runtime:desktop-xss-and-media-url-gate', () => {
  const appSrc = read('client/renderer/js/app.js');
  const mEsc = appSrc.match(/function esc\(s\)\{[^\n]+\}/);
  const mMedia = appSrc.match(/function safeMediaUrl\(raw\)\{[\s\S]*?\n\}/);
  const mDl = appSrc.match(/function safeDownloadUrl\(raw\)\{[\s\S]*?\n\}/);
  assert.ok(mEsc && mMedia && mDl, 'esc, safeMediaUrl, safeDownloadUrl must exist in desktop app.js');
  const ctx = {};
  vm.runInNewContext(`${mEsc[0]}\n${mMedia[0]}\n${mDl[0]}\nthis.esc=esc;this.safeMediaUrl=safeMediaUrl;this.safeDownloadUrl=safeDownloadUrl;`, ctx);

  const escaped = ctx.esc(`a&b<c>d"e'f`);
  assert.equal(escaped, 'a&amp;b&lt;c&gt;d&quot;e&#39;f', 'esc() must escape all 5 HTML special chars');
  assert.equal(ctx.safeMediaUrl('https://evil.tld/ip-leak.png'), '', 'must block remote https media IP probe');
  assert.equal(ctx.safeMediaUrl('javascript:alert(1)'), '', 'must block javascript: URI');
  assert.equal(ctx.safeMediaUrl('data:text/html;base64,PHNjcmlwdD4='), '', 'must block data:text/html');
  assert.equal(ctx.safeMediaUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(ctx.safeMediaUrl('blob:https://appassets.androidplatform.net/123'), 'blob:https://appassets.androidplatform.net/123');
  assert.equal(ctx.safeDownloadUrl('data:text/html;base64,PHNjcmlwdD4='), '', 'safeDownloadUrl must block data:text/html');
  assert.equal(ctx.safeDownloadUrl('data:application/pdf;base64,JVBERi0='), 'data:application/pdf;base64,JVBERi0=');
});

/* 5. 静态门禁：CSP、Electron 主进程隔离与 Android WebView 导航/文件访问加固 */
await check('static:csp-electron-android-hardening', () => {
  const deskHtml = read('client/renderer/index.html');
  const mobHtml = read('mobile/index.html');
  const mainJs = read('client/main.js');
  const mainJava = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const manifest = read('android/app/src/main/AndroidManifest.xml');

  assert.ok(deskHtml.includes('Content-Security-Policy') && deskHtml.includes("object-src 'none'"), 'desktop index.html needs strict CSP');
  assert.ok(mobHtml.includes('Content-Security-Policy') && mobHtml.includes("object-src 'none'"), 'mobile index.html needs strict CSP');
  assert.ok(mainJs.includes('contextIsolation: true') && mainJs.includes('nodeIntegration: false'), 'Electron isolation required');
  assert.ok(mainJs.includes("'will-navigate'") && mainJs.includes('setWindowOpenHandler'), 'Electron navigation guard required');
  assert.ok(mainJava.includes('setAllowFileAccess(false)'), 'Android WebView must disable file:// access');
  assert.ok(mainJava.includes('shouldOverrideUrlLoading') && mainJava.includes('APP_ASSET_HOST.equals'), 'Android WebView must restrict top-level navigation to APP_ASSET_HOST');
  assert.ok(mainJava.includes('lastReportedOnline') && mainJava.includes('lastReportedTransport'), 'Android NetworkCallback must deduplicate onCapabilitiesChanged');
  assert.ok(manifest.includes('android:allowBackup="false"'), 'Android allowBackup must be false');
});

/* 6. 静态门禁：云端工作区严格禁 P2P + netOnFriendAdd 不得误入 local 工作区 */
await check('static:cloud-workspace-zero-p2p-and-friend-add-isolation', () => {
  const deskApp = read('client/renderer/js/app.js');
  const mobApp = read('mobile/app.js');
  assert.ok(!deskApp.includes('const allow=isLocal||!!f.selfDevice||inLocal'), 'desktop cloud workspace must NOT enable P2P via inLocal');
  assert.ok(!mobApp.includes('const allow=isLocal||!!f.selfDevice||inLocal'), 'mobile cloud workspace must NOT enable P2P via inLocal');
  const fnMatch = deskApp.match(/function netOnFriendAdd\([^)]*\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch && fnMatch[0].includes("targetWs.kind!=='cloud'"), 'desktop netOnFriendAdd must strictly target a cloud workspace');
});

/* 7. 静态门禁：服务端 DoS 防护、可信代理头校验、分片自愈路径与网关 CORS */
await check('static:server-dos-proxy-shard-cors-guards', () => {
  const nodeSrv = read('server/node-server.mjs');
  const nodeStore = read('server/node-storage.mjs');
  const worker = read('server/src/worker.js');
  const relayMux = read('server/src/routes-relay-mux.js');
  const dos = read('server/src/dos.js');
  const gw = read('mobile-gateway/_worker.js');

  assert.ok(nodeSrv.includes('MAX_HTTP_BODY_BYTES') && nodeSrv.includes('413'), 'node-server.mjs must enforce HTTP body byte cap');
  assert.ok(nodeSrv.includes('isTrustedProxy') && nodeSrv.includes('CFW_TRUSTED_PROXIES'), 'node-server.mjs must gate proxy headers behind isTrustedProxy / CFW_TRUSTED_PROXIES (loopback default)');
  assert.ok(nodeSrv.includes('uncaughtException'), 'node-server.mjs must flush storage on uncaughtException');
  assert.ok(nodeStore.includes('MAX_WS_FRAME_BYTES') && nodeStore.includes('1009'), 'node-storage.mjs must enforce WS frame byte cap');
  assert.ok(!worker.includes('/admin/status'), 'worker.js must use /admin/cluster instead of 404 /admin/status');
  assert.ok(worker.includes('timingSafeEqualStr(provided, expected)'), 'worker.js external admin auth must be constant-time');
  assert.ok(dos.includes('timingSafeEqualStr(provided, expected)'), 'dos.js internal admin auth must be constant-time');
  assert.ok(relayMux.includes('opaqueTag') && !relayMux.includes('const cleanTag = String(subjectTag'), 'TURN username must use opaque hashed tag');
  assert.ok(gw.includes('content-type,authorization'), 'mobile-gateway CORS must allow authorization header');
});

/* 8. 静态门禁：客户端数据不丢（原子写 + 永不静默覆盖私钥 + outbox 工作区隔离 + 附件 ACK 顺序） */
await check('static:client-data-integrity-and-outbox-isolation', () => {
  const deskId = read('client/identity.js');
  const deskStore = read('client/appstore.js');
  const deskApp = read('client/renderer/js/app.js');
  const mobApp = read('mobile/app.js');
  const mobNet = read('mobile/net.js');
  const deskNet = read('client/renderer/js/net.js');

  assert.ok(deskId.includes('fsyncSync') && deskId.includes('.corrupt.'), 'desktop identity.js must atomic-write & quarantine corrupt store');
  assert.ok(deskStore.includes('fsyncSync') && deskStore.includes('.corrupt.'), 'desktop appstore.js must atomic-write & quarantine corrupt state');
  assert.ok(!mobApp.includes('}catch(e){mobileVaultDelete(STATE_KEY)}'), 'mobile loadPersisted must NEVER silently wipe STATE_KEY on error');
  assert.ok(mobApp.includes('localStorage.removeItem(key)') && mobApp.includes('CfwNative.vaultSet'), 'mobileVaultWrite must not leave plaintext STATE_KEY in localStorage after vaultSet');
  assert.ok(deskApp.includes('task.wsId&&task.wsId!==curWsId'), 'desktop outbox flush must isolate by wsId');
  assert.ok(mobApp.includes('task.wsId&&task.wsId!==state.activeWsId'), 'mobile outbox flush must isolate by wsId');
  assert.ok(mobNet.includes('nonZero === 0') && mobNet.includes('iterations < 100000 || iterations > 2000000'), 'mobile net.js must reject all-zero X25519 & clamp backup iterations');
  assert.ok(deskNet.includes('_authInFlight'), 'desktop net.js must deduplicate concurrent authenticate()');
  // 确认 waitForAttachmentAck 在分块发送循环之后才开始计时
  const mobAttIdxLoop = mobNet.indexOf('for(let seq=0;seq<totalChunks;seq++)');
  const mobAttIdxAck = mobNet.indexOf('const ack=waitForAttachmentAck(fp,header.fileId,30000)');
  assert.ok(mobAttIdxLoop > 0 && mobAttIdxAck > mobAttIdxLoop, 'mobile attachment ack timer must start AFTER chunk loop');
  const deskAttIdxLoop = deskNet.indexOf('for (let seq = 0; seq < totalChunks; seq++)');
  const deskAttIdxAck = deskNet.indexOf('const ack = waitForAttachmentAck(fp, header.fileId, 30000)');
  assert.ok(deskAttIdxLoop > 0 && deskAttIdxAck > deskAttIdxLoop, 'desktop attachment ack timer must start AFTER chunk loop');
});

const failed = results.filter(r => !r.ok);
console.log(JSON.stringify({
  ok: failed.length === 0,
  total: results.length,
  passed: results.length - failed.length,
  failed: failed.length,
  checks: results
}, null, 2));
if (failed.length) process.exit(1);
