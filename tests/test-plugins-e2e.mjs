// Build 173 · 双底座功能插件全套自动化验收（Linux Node 底座 + Cloudflare Worker/R2/AI 底座）
// 覆盖 5 大插件 + 评分墙黄色插件自动识别 + 中心点热启停：
// 1. quota-guard      (🟢 额度监控 + 邀请码门控)
// 2. offline-mailbox  (🟡 云端密文离线托管 + 严拒明文 + 多端按游标同步/ack清理 + 跨账号防越权)
// 3. cloud-drive      (🟡 群文件加密云盘：Linux 本地磁盘 ↔ Cloudflare R2 双底座上传/列举/下载/删除)
// 4. media-relay      (🟢 音视频 TURN 穿透凭证 + 加密语音/视频短时中转阅后即焚)
// 5. ai-bot           (🟡 仅显式 @Bot/私聊触发：严禁全群旁听 403 + Linux回退助手 ↔ CF Workers AI 适配)
// 6. trust-wall 联动  (启用黄色插件后 /health 自动上报 yellowPlugins 并触发评分墙审批门禁)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { signSessionToken } from '../server/src/auth.js';
import { detectYellowPlugins } from '../server/src/trust-wall.js';

const ADMIN_TOK = 'plugin-admin-173';
const SESS_SECRET = 'plugin-sess-173';
const tempDirs = [];

function makeBaseEnv({ isLinux = true, cfR2 = null, cfAi = null, plugins = 'quota-guard,offline-mailbox,cloud-drive,media-relay,ai-bot' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cfw-plug-${isLinux ? 'linux' : 'cf'}-`));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_SECRET,
    CFW_ENV: 'test',
    CFW_NODE_ID: isLinux ? 'linux-node-1' : 'cf-worker-1',
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_PLUGINS: plugins,
    TURN_URLS: isLinux ? 'turn:sg.example.com:3478' : '',
    TURN_SECRET: isLinux ? 'coturn-hmac-secret' : '',
    CLOUD_DRIVE_R2: cfR2,
    AI: cfAi
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
  if (isLinux) {
    const blobRoot = path.join(dir, 'blobs');
    fs.mkdirSync(blobRoot, { recursive: true });
    env.__LINUX_BLOB_STORE = {
      async put(key, dataB64, meta) {
        const clean = key.replace(/[^a-zA-Z0-9._/-]/g, '_');
        const p = path.join(blobRoot, clean + '.blob');
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, dataB64, 'utf8');
        fs.writeFileSync(p + '.meta', JSON.stringify(meta || {}), 'utf8');
        return { ok: true, backend: 'linux-disk' };
      },
      async get(key) {
        const clean = key.replace(/[^a-zA-Z0-9._/-]/g, '_');
        const p = path.join(blobRoot, clean + '.blob');
        if (!fs.existsSync(p)) return null;
        return { dataB64: fs.readFileSync(p, 'utf8'), meta: JSON.parse(fs.readFileSync(p + '.meta', 'utf8')) };
      },
      async delete(key) {
        const clean = key.replace(/[^a-zA-Z0-9._/-]/g, '_');
        const p = path.join(blobRoot, clean + '.blob');
        if (fs.existsSync(p)) fs.unlinkSync(p);
        if (fs.existsSync(p + '.meta')) fs.unlinkSync(p + '.meta');
        return true;
      }
    };
  }
  return env;
}

async function call(env, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://plugin.test${p}`, init), env);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

async function runPluginSuite(label, env, expectedBlobBackend, expectedAiProvider) {
  console.log(`\n--- Testing Platform Adapter: ${label} ---`);
  const tokA = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, SESS_SECRET)).token;
  const tokB = (await signSessionToken({ code: '1200002', fp: 'fp-b' }, SESS_SECRET)).token;
  const authA = { authorization: `Bearer ${tokA}` };
  const authB = { authorization: `Bearer ${tokB}` };
  const adminH = { 'x-admin-token': ADMIN_TOK };

  // 0. Manifest + /health yellow plugin exposure
  const mf = await call(env, '/plugins/manifest');
  assert.equal(mf.status, 200);
  assert.equal(mf.data.adapters.blob, expectedBlobBackend);
  assert.deepEqual(mf.data.yellowPlugins.sort(), ['ai-bot', 'cloud-drive', 'offline-mailbox']);
  const h = await call(env, '/health');
  assert.equal(h.status, 200);
  const detectedYellow = detectYellowPlugins(h.data.modules);
  assert.ok(detectedYellow.includes('offline-mailbox') && detectedYellow.includes('cloud-drive') && detectedYellow.includes('ai-bot'));
  console.log(`  [PASS] Manifest & /health expose adapters (${expectedBlobBackend}) & yellowPlugins`);

  // 1. quota-guard: status + invite gate toggle
  const q1 = await call(env, '/plugins/quota-guard/status');
  assert.equal(q1.status, 200);
  assert.equal(q1.data.inviteOnly, false);
  await call(env, '/admin/plugins/toggle', {
    method: 'POST', headers: adminH,
    body: { id: 'quota-guard', enabled: true, config: { inviteOnly: true, inviteCodes: ['VIP-2026'] } }
  });
  const badInv = await call(env, '/plugins/quota-guard/check-invite', { method: 'POST', body: { inviteCode: 'WRONG' } });
  assert.equal(badInv.status, 403);
  const okInv = await call(env, '/plugins/quota-guard/check-invite', { method: 'POST', body: { inviteCode: 'VIP-2026' } });
  assert.equal(okInv.status, 200);
  assert.equal(okInv.data.valid, true);
  console.log('  [PASS] 1. quota-guard status & invite-code gate');

  // 2. offline-mailbox: reject plaintext, store ciphertext, prevent cross-account pull, pull & ack purge
  const plainReject = await call(env, '/plugins/offline-mailbox/deposit', {
    method: 'POST', headers: authA, body: { toCode: '1200002', cipher: 'abc', plaintext: 'leak!' }
  });
  assert.equal(plainReject.status, 400, 'offline-mailbox must forbid plaintext field');
  const dep = await call(env, '/plugins/offline-mailbox/deposit', {
    method: 'POST', headers: authA, body: { toCode: '1200002', cipher: 'AESGCM_CIPHER_123', iv: 'iv01', msgId: 'm1' }
  });
  assert.equal(dep.status, 200);
  assert.equal(dep.data.zeroPlaintext, true);
  const crossPull = await call(env, '/plugins/offline-mailbox/pull?code=1200002', { headers: authA });
  assert.equal(crossPull.status, 403, 'User A cannot pull User B mailbox');
  const pullB = await call(env, '/plugins/offline-mailbox/pull?code=1200002', { headers: authB });
  assert.equal(pullB.status, 200);
  assert.equal(pullB.data.items.length, 1);
  assert.equal(pullB.data.items[0].cipher, 'AESGCM_CIPHER_123');
  const ackB = await call(env, `/plugins/offline-mailbox/pull?code=1200002&ack=${dep.data.seq}`, { headers: authB });
  assert.equal(ackB.data.remaining, 0);
  console.log('  [PASS] 2. offline-mailbox zero-plaintext enforcement, isolation & cursor ack sync');

  // 3. cloud-drive: encrypted upload -> list -> download -> unauthorized delete 403 -> owner delete 200
  const payloadB64 = Buffer.from('ENCRYPTED_GROUP_PDF_BYTES_173').toString('base64');
  const up = await call(env, '/plugins/cloud-drive/upload', {
    method: 'POST', headers: authA,
    body: { roomId: 'grp-001', name: 'plan.pdf.enc', mime: 'application/pdf', cipherB64: payloadB64, iv: 'iv-pdf', sha256: 'deadbeef' }
  });
  assert.equal(up.status, 200);
  assert.equal(up.data.backend, expectedBlobBackend);
  const fileId = up.data.file.fileId;
  const lst = await call(env, '/plugins/cloud-drive/list?roomId=grp-001', { headers: authB });
  assert.equal(lst.status, 200);
  assert.equal(lst.data.files.length, 1);
  const dl = await call(env, `/plugins/cloud-drive/download?fileId=${encodeURIComponent(fileId)}`, { headers: authB });
  assert.equal(dl.status, 200);
  assert.equal(dl.data.cipherB64, payloadB64);
  const delOther = await call(env, '/plugins/cloud-drive/delete', { method: 'POST', headers: authB, body: { fileId } });
  assert.equal(delOther.status, 403);
  const delOwner = await call(env, '/plugins/cloud-drive/delete', { method: 'POST', headers: authA, body: { fileId } });
  assert.equal(delOwner.status, 200);
  console.log(`  [PASS] 3. cloud-drive full lifecycle on ${expectedBlobBackend}`);

  // 4. media-relay: TURN ICE broker + encrypted burn-on-fetch voice/video clip relay
  const ice = await call(env, '/plugins/media-relay/ice', { headers: authA });
  assert.equal(ice.status, 200);
  assert.ok(Array.isArray(ice.data.iceServers) && ice.data.iceServers.length >= 1);
  const clipB64 = Buffer.from('OPUS_E2E_VOICE_CLIP').toString('base64');
  const cup = await call(env, '/plugins/media-relay/clip/upload', {
    method: 'POST', headers: authA,
    body: { kind: 'audio', toCode: '1200002', cipherB64: clipB64, durationMs: 3200, burnOnFetch: true }
  });
  assert.equal(cup.status, 200);
  const cfetch1 = await call(env, `/plugins/media-relay/clip/fetch?clipId=${encodeURIComponent(cup.data.clipId)}`, { headers: authB });
  assert.equal(cfetch1.status, 200);
  assert.equal(cfetch1.data.cipherB64, clipB64);
  assert.equal(cfetch1.data.burned, true);
  const cfetch2 = await call(env, `/plugins/media-relay/clip/fetch?clipId=${encodeURIComponent(cup.data.clipId)}`, { headers: authB });
  assert.equal(cfetch2.status, 404, 'burnOnFetch media clip must be purged after first fetch');
  console.log('  [PASS] 4. media-relay ICE credentials & burn-on-fetch encrypted voice/video clip');

  // 5. ai-bot: forbid passive group listening, allow explicit @Bot trigger, verify adapter provider
  const passive = await call(env, '/plugins/ai-bot/ask', {
    method: 'POST', headers: authA,
    body: { mode: 'group', explicitTrigger: true, prompt: '普通群聊不艾特机器人' }
  });
  assert.equal(passive.status, 403, 'passive group message without @Bot must be blocked');
  const askOk = await call(env, '/plugins/ai-bot/ask', {
    method: 'POST', headers: authA,
    body: { mode: 'group', explicitTrigger: true, prompt: '@bot 你好，测试隐私边界', senderNick: 'ber' }
  });
  assert.equal(askOk.status, 200);
  assert.equal(askOk.data.provider, expectedAiProvider);
  assert.equal(askOk.data.privacyBoundary, 'explicit-trigger-only');
  assert.ok(askOk.data.reply.length > 0);
  console.log(`  [PASS] 5. ai-bot explicit @Bot privacy gate & reply via ${expectedAiProvider}`);

  // 6. Hot-toggle plugin off -> immediately 403
  await call(env, '/admin/plugins/toggle', { method: 'POST', headers: adminH, body: { id: 'ai-bot', enabled: false } });
  const disabledAsk = await call(env, '/plugins/ai-bot/ask', {
    method: 'POST', headers: authA, body: { mode: 'dm-bot', explicitTrigger: true, prompt: 'ping' }
  });
  assert.equal(disabledAsk.status, 403, 'disabled plugin must return 403');
  console.log('  [PASS] 6. Center hot-toggle disables plugin immediately');
}

try {
  // Adapter A: Linux Node (disk blob store + coturn HMAC + local assistant)
  const linuxEnv = makeBaseEnv({ isLinux: true });
  await runPluginSuite('Linux Node Adapter', linuxEnv, 'linux-disk', 'builtin-local-assistant');

  // Adapter B: Cloudflare Worker (mock R2 Bucket + mock Workers AI binding)
  const r2Store = new Map();
  const mockR2 = {
    async put(k, v, opts) { r2Store.set(k, { v, customMetadata: opts && opts.customMetadata }); },
    async get(k) { const it = r2Store.get(k); return it ? { text: async () => it.v, customMetadata: it.customMetadata } : null; },
    async delete(k) { r2Store.delete(k); }
  };
  const mockCfAi = {
    async run(model, input) {
      return { response: `[CF Workers AI · ${model}] 收到显式提问：${input.messages[1].content}` };
    }
  };
  const cfEnv = makeBaseEnv({ isLinux: false, cfR2: mockR2, cfAi: mockCfAi });
  await runPluginSuite('Cloudflare Worker + R2 + Workers AI Adapter', cfEnv, 'cloudflare-r2', 'cloudflare-workers-ai');

  console.log('\n=== ALL DUAL-ADAPTER PLUGIN E2E TESTS PASSED (LINUX + CLOUDFLARE) ===');
} finally {
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
}
