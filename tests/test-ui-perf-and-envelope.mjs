#!/usr/bin/env node
// chat for world · Sprint 2 前端/移动端流畅度 + E2EE 共享信封回归门禁（纯 Node 22，零第三方依赖）
//
// 覆盖：
// 1. shared/e2ee-envelope.js：AAD 构造/校验、时间戳窗口边界、IV 防重放窗口；
// 2. mobile/app.js：persist() 400ms 防抖 + 脏标记 + persistNow() 立即落盘行为；
// 3. server/src/web-app-html.js：阅后即焚 ticker 仅原地更新倒计时、到期才重绘；滚动仅在贴底/主动发送时回底；
// 4. 桌面端：mid+offsetTop 滚动锚点可捕获/恢复、markdown LRU 缓存、群账本补录批处理（单次排序/落盘/渲染）；
// 5. 复跑 node scripts/test-e2ee-hardening.mjs 确认 E2EE 回归全绿。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function assertSameJson(actual, expected, msg) {
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, msg);
}

/* ── 1. shared/e2ee-envelope.js ─────────────────────────── */
const E = require('../shared/e2ee-envelope.js');

await gate('shared/e2ee-envelope：dm/pkt/call AAD 头构造与文本模板', async () => {
  const now = Date.now();
  const dm = E.buildHeader({ fp: 'fp-bob', meFp: 'fp-alice', obj: { id: 'm-1', ts: now } });
  assertSameJson(dm, { aad: 1, k: 'dm', f: 'fp-alice', t: 'fp-bob', m: 'm-1', s: now });
  assert.equal(E.aadText(dm), `cfw-dm-v1:fp-alice:fp-bob:m-1:${now}`);

  const pkt = E.buildHeader({ fp: 'fp-bob', meFp: 'fp-alice', obj: { t: 'typing' } });
  assert.equal(pkt.k, 'pkt');
  assert.equal(pkt.f, 'fp-alice');
  assert.equal(pkt.t, 'fp-bob');
  assert.ok(pkt.n && pkt.n.length > 0);
  assert.ok(E.aadText(pkt).startsWith('cfw-pkt-v1:fp-alice:fp-bob:'));

  const call = E.buildHeader({ fp: 'fp-bob', meFp: 'fp-alice', obj: { t: 'call-offer' }, ctx: { k: 'call', m: 'call-9' } });
  assertSameJson(call, { aad: 1, k: 'call', f: 'fp-alice', t: 'fp-bob', m: 'call-9' });
  assert.equal(E.aadText(call), 'cfw-call-v1:fp-alice:fp-bob:call-9');

  // 自有设备：收发双方共享同一身份指纹
  const self = E.buildHeader({ fp: 'self:dev-b', meFp: 'fp-alice', obj: { id: 'm-2', ts: now } });
  assert.equal(self.f, 'fp-alice');
  assert.equal(self.t, 'fp-alice');
  // 未登录（无身份）退化为 legacy 无 AAD
  assert.equal(E.buildHeader({ fp: 'fp-bob', meFp: '', obj: { t: 'x' } }), null);
  // 历史信封无 aad 字段 → null（legacy 兼容）
  assert.equal(E.headerOf({ iv: 'x', ct: 'y' }), null);
});

await gate('shared/e2ee-envelope：headerOf 字段校验与未知版本拒收', async () => {
  assert.throws(() => E.headerOf({ aad: 99 }), /版本/);
  assert.throws(() => E.headerOf({ aad: 1, k: 'evil', f: 'a', t: 'b' }), /类型/);
  assert.throws(() => E.headerOf({ aad: 1, k: 'dm', f: 'a', t: 'b', m: '', s: 1 }), /会话标识/);
  assert.throws(() => E.headerOf({ aad: 1, k: 'dm', f: 'a', t: 'b', m: 'm1', s: 'NaN' }), /时间戳/);
  const ok = E.headerOf({ aad: 1, k: 'pkt', f: 'a', t: 'b', n: 'n1' });
  assertSameJson(ok, { aad: 1, k: 'pkt', f: 'a', t: 'b', n: 'n1' });
});

await gate('shared/e2ee-envelope：发送方/接收方绑定与时间戳窗口边界', async () => {
  const now = Date.now();
  const h = { aad: 1, k: 'dm', f: 'fp-alice', t: 'fp-bob', m: 'm-1', s: now };
  assert.equal(E.verifyHeader(h, { fp: 'fp-alice', meFp: 'fp-bob', now }), true);
  assert.throws(() => E.verifyHeader({ ...h, f: 'fp-eve' }, { fp: 'fp-alice', meFp: 'fp-bob', now }), /发送方/);
  assert.throws(() => E.verifyHeader({ ...h, t: 'fp-eve' }, { fp: 'fp-alice', meFp: 'fp-bob', now }), /接收方/);

  // 边界：恰好贴边通过，越界 1ms 拒绝
  assert.equal(E.verifyHeader({ ...h, s: now + E.TS_FUTURE_SKEW_MS }, { fp: 'fp-alice', meFp: 'fp-bob', now }), true);
  assert.throws(() => E.verifyHeader({ ...h, s: now + E.TS_FUTURE_SKEW_MS + 1 }, { fp: 'fp-alice', meFp: 'fp-bob', now }), /未来/);
  assert.equal(E.verifyHeader({ ...h, s: now - E.TS_PAST_WINDOW_MS }, { fp: 'fp-alice', meFp: 'fp-bob', now }), true);
  assert.throws(() => E.verifyHeader({ ...h, s: now - E.TS_PAST_WINDOW_MS - 1 }, { fp: 'fp-alice', meFp: 'fp-bob', now }), /防重放窗口/);
  // call 包不受消息时间戳窗口约束
  assert.equal(E.verifyHeader({ aad: 1, k: 'call', f: 'fp-alice', t: 'fp-bob', m: 'c1' }, { fp: 'fp-alice', meFp: 'fp-bob', now }), true);
});

await gate('shared/e2ee-envelope：IV 防重放窗口（同 iv 拒收、异端/新 iv 放行、TTL 过期回收）', async () => {
  const cache = E.createReplayCache({ ttl: 30, max: 8 });
  assert.equal(cache.note('fp-a', 'iv-1'), true);
  assert.equal(cache.note('fp-a', 'iv-1'), false, '同一 fp 的同一 iv 必须拒收');
  assert.equal(cache.note('fp-b', 'iv-1'), true, '不同对端的相同 iv 互不影响');
  assert.equal(cache.note('fp-a', 'iv-2'), true);
  for (let i = 0; i < 12; i++) cache.note('fp-a', 'iv-cap-' + i);
  assert.ok(cache.size() <= 8, '缓存必须有上限');
  await sleep(60);
  assert.equal(cache.note('fp-a', 'iv-1'), true, 'TTL 过期后允许再次出现');
  cache.clear();
  assert.equal(cache.size(), 0);
});

/* ── 2. mobile/app.js persist 防抖 ──────────────────────── */
function extract(src, startMarker, endMarker) {
  const s = src.indexOf(startMarker);
  const e = src.indexOf(endMarker, s);
  assert.ok(s >= 0 && e > s, `缺少源码片段：${startMarker}`);
  return src.slice(s, e);
}

await gate('mobile/app.js：persist() 400ms 防抖 + 脏标记，persistNow() 立即落盘', async () => {
  const src = read('mobile/app.js');
  const block = extract(src, '// 写盘节流：高频路径只标脏', 'async function hydrateMobileAttachments');
  assert.ok(/MOBILE_PERSIST_DEBOUNCE_MS\s*=\s*400/.test(block), '防抖窗口必须为 400ms');
  assert.ok(/_persistDirty/.test(block), '必须有脏标记');
  assert.ok(/function persistNow\s*\(/.test(block), '必须提供 persistNow()');

  const writes = [];
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    state: { sessions: {}, friends: [], files: [], folders: [], outbox: [], driveKeys: {}, me: {}, servers: [] },
    activeAccountId: 'default',
    STATE_KEY: 'cfw-mobile-state-v1',
    FP_KEY: 'cfw-mobile-fp-v1',
    ACCOUNTS_KEY: 'cfw-mobile-accounts-v1',
    mobileVaultDelete() {},
    snapshotMobileActiveWorkspace() {},
    stripHeavyMedia(v) { return v; },
    mobileVaultWrite(_k, v) { writes.push(v); },
    readAccountRegistry() { return { accounts: [{ id: 'default' }] }; },
    saveAccountRegistry() {},
    JSON,
    Object,
    Array
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);

  ctx.persist();
  ctx.persist();
  ctx.persist();
  await sleep(120);
  assert.equal(writes.length, 0, '400ms 内的连续 persist() 不得同步写盘');
  await sleep(420);
  assert.equal(writes.length, 1, '防抖窗口结束后只落盘一次');

  ctx.persist();
  ctx.persistNow();
  assert.equal(writes.length, 2, 'persistNow() 必须立即落盘');
  await sleep(450);
  assert.equal(writes.length, 2, 'persistNow() 后不得再补一次延迟写盘');
});

await gate('mobile/app.js：关键退出/切服/密钥路径调用 persistNow()', async () => {
  const src = read('mobile/app.js');
  assert.ok(/window\.addEventListener\('pagehide'.*persistNow\(\)/.test(src), 'pagehide 必须立即落盘');
  assert.ok(/document\.visibilityState\s*!==\s*'visible'\)\{try\{persistNow\(\)/.test(src), '退到后台必须立即落盘');
  for (const fn of ['applyMobileRouteChange', 'switchMobileWorkspace', 'switchMobileAccount', 'createMobileAccount', 'importMobileLocalBackup']) {
    const i = src.indexOf('function ' + fn + '(') >= 0 ? src.indexOf('function ' + fn + '(') : src.indexOf('async function ' + fn + '(');
    assert.ok(i > 0, `缺少 ${fn}`);
    const body = src.slice(i, i + 6000);
    assert.ok(body.includes('persistNow()'), `${fn} 必须立即落盘`);
  }
});

/* ── 3. /app 阅后即焚与滚动 ─────────────────────────────── */
const webSrc = read('server/src/web-app-html.js');

await gate('/app：burn ticker 仅原地更新 data-exp，到期才重绘', async () => {
  assert.ok(/data-exp="' \+ Number\(m\.expiresAt\)/.test(webSrc), '倒计时节点必须带 data-exp');
  assert.ok(!/activeAffected/.test(webSrc), '旧的无条件 activeAffected 重绘逻辑必须移除');

  const loopSrc = extract(webSrc, 'function startBurnLoop()', '/* ── Rendering');
  let intervalFn = null;
  let renderCalls = 0;
  let saves = 0;
  const nodes = [];
  const now = Date.now();
  const ctx = {
    console,
    Date,
    Number,
    Math,
    burnTickTimer: null,
    setInterval(fn) { intervalFn = fn; return 1; },
    clearInterval() {},
    document: { querySelectorAll(sel) { assert.match(sel, /#msgList \.burn-pill\[data-exp\]/); return nodes; } },
    state: { activeChatId: 'chat-a', messages: { 'chat-a': [{ text: 'secret', burned: false, expiresAt: now + 5000 }] } },
    saveEphemeral() { saves++; },
    renderMessages() { renderCalls++; }
  };
  vm.createContext(ctx);
  vm.runInContext(loopSrc, ctx);
  ctx.startBurnLoop();
  assert.equal(typeof intervalFn, 'function', 'ticker 必须注册 interval');
  intervalFn();
  assert.equal(renderCalls, 0, '倒计时变化不得整表重绘');
  assert.equal(saves, 0, '未到期不得反复落盘');

  nodes.push({ getAttribute(sel) { assert.equal(sel, 'data-exp'); return String(now + 5000); }, textContent: '🔥 5s' });
  intervalFn();
  assert.equal(renderCalls, 0, '倒计时仅原地更新文本');
  assert.match(nodes[0].textContent, /🔥 \d+s/);

  ctx.state.messages['chat-a'][0].expiresAt = now - 1;
  intervalFn();
  assert.equal(ctx.state.messages['chat-a'][0].burned, true, '到期消息必须被标记焚毁');
  assert.equal(saves, 1, '到期只落盘一次');
  assert.equal(renderCalls, 1, '只有真正到期删除才重绘一次');
});

await gate('/app：renderMessages 仅在贴底 / forceBottom 时自动滚底', async () => {
  const fnSrc = extract(webSrc, '  function renderMessages(opts) {', '  /* ── Panic Wipe');
  const box = { innerHTML: '', scrollTop: 100, scrollHeight: 1000, clientHeight: 100 };
  const ctx = {
    console, Date, Number, Math, JSON, Array, Object,
    $: (id) => { assert.equal(id, 'msgList'); return box; },
    state: { activeChatId: 'chat-a', messages: { 'chat-a': [{ id: 'm1', who: 'them', text: 'hello', ts: 1, burned: false, expiresAt: 0 }] } },
    t: (k) => k,
    esc: (v) => String(v),
    fmtTime: () => '',
    AI_BOT_ID: '__bot__'
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);
  ctx.renderMessages();
  assert.equal(box.scrollTop, 100, '用户上翻历史时不得强滚底');
  box.scrollTop = 900; // 贴底
  ctx.renderMessages();
  assert.equal(box.scrollTop, 1000, '原本贴底时新消息应保持贴底');
  box.scrollTop = 100;
  ctx.renderMessages({ forceBottom: true });
  assert.equal(box.scrollTop, 1000, '发送新消息必须强制回底');
});

/* ── 4. 桌面端滚动锚点 / markdown 缓存 / 群补录批处理 ───── */
const deskSrc = read('client/renderer/js/app.js');

await gate('桌面端：mid+offsetTop 滚动锚点捕获与恢复', async () => {
  const block = extract(deskSrc, 'function captureMessagesScrollAnchor(box)', '// markdown 渲染 LRU');
  const rows = [
    { dataset: { mid: 'm1' }, offsetTop: 0, getBoundingClientRect() { return { top: 0, bottom: 50 }; } },
    { dataset: { mid: 'm2' }, offsetTop: 100, getBoundingClientRect() { return { top: 100, bottom: 150 }; } }
  ];
  const ctx = {
    console, Number, String, Math,
    box: { scrollTop: 60, getBoundingClientRect() { return { top: 60 }; }, querySelectorAll() { return rows; } }
  };
  vm.createContext(ctx);
  vm.runInContext(block, ctx);
  const anchor = ctx.captureMessagesScrollAnchor(ctx.box);
  assert.deepEqual(JSON.parse(JSON.stringify(anchor)), { mid: 'm2', offsetTop: 100 });
  rows[1].offsetTop = 160;
  assert.equal(ctx.restoreMessagesScrollAnchor(ctx.box, anchor), true);
  assert.equal(ctx.box.scrollTop, 60, '恢复后首条可见消息相对偏移保持一致');
  assert.equal(ctx.restoreMessagesScrollAnchor(ctx.box, { mid: 'missing', offsetTop: 0 }), false);
  assert.ok(/captureMessagesScrollAnchor\(box\)/.test(deskSrc) && /restoreMessagesScrollAnchor\(box,scrollAnchor\)/.test(deskSrc), 'renderMessages 必须使用锚点恢复');
  assert.ok(/function renderMarkdownCached\(m\b/.test(deskSrc) && /_mdRenderCache/.test(deskSrc), 'markdown 必须走 mid+text LRU 缓存');
});

await gate('shared/chat-media-perf：10,000 条消息分页切片性能基准与 200 条窗口上限', async () => {
  const P = require('../shared/chat-media-perf.js');
  const tenK = Array.from({ length: 10000 }, (_, i) => ({ mid: `perf-${i}`, who: i % 2 ? 'them' : 'me', text: `row-${i}`, ts: 1700000000000 + i * 500 }));
  const t0 = performance.now();
  let win = P.createWindowState(tenK.length);
  assert.equal(win.endIdx - win.startIdx, 50, '首屏默认 50 条');
  for (let round = 0; round < 10; round++) {
    win = P.shiftWindowOlder(win, tenK.length);
    const slice = P.sliceWindowEntries(tenK, win);
    assert.ok(slice.entries.length <= 200, '滑动窗口 DOM 数不得超过 200');
  }
  const elapsed = performance.now() - t0;
  assert.ok(elapsed < 50, `10,000 条消息 10 轮分页切片耗时应 < 50ms（实际 ${elapsed.toFixed(2)}ms）`);
});

await gate('桌面端：群账本补录整批去重/单次排序/单次落盘/单帧渲染', async () => {
  assert.ok(/function ingestSealedGroupEnvelopeBatch\(g,envelopes/.test(deskSrc), '缺少批处理函数');
  assert.ok(/deferCommit/.test(deskSrc), '单条 ingest 必须支持 deferCommit');
  const batch = extract(deskSrc, '// 群账本补录批处理', 'async function syncGroupLedger');
  assert.equal((batch.match(/\.sort\(/g) || []).length, 1, '批处理只允许一次合并排序');
  assert.equal((batch.match(/persistState\(\)/g) || []).length, 1, '批处理只允许一次 persistState()');
  assert.equal((batch.match(/renderMessages\(/g) || []).length, 1, '批处理只允许单帧渲染');
  assert.ok(/ingestSealedGroupEnvelopeBatch\(g,batch,/.test(deskSrc), '云端账本拉取必须走批处理');
  assert.ok(/ingestSealedGroupEnvelopeBatch\(g,obj\.events,/.test(deskSrc), '主持人补丁必须走批处理');
});

await gate('桌面/移动 net.js：加载共享脚本后走 shared 真源（不再依赖本地兜底）', async () => {
  function loadNet(relPath, globalName) {
    const win = {};
    const sandbox = {
      window: win,
      document: { visibilityState: 'visible', hidden: false, addEventListener() {}, removeEventListener() {} },
      navigator: { onLine: true },
      WebSocket: class { static OPEN = 1; static CLOSED = 3; },
      RTCPeerConnection: class { close() {} },
      RTCSessionDescription: class { constructor(init) { Object.assign(this, init || {}); } },
      AbortController,
      crypto: globalThis.crypto,
      atob, btoa, TextEncoder, TextDecoder, URL,
      setTimeout, clearTimeout, setInterval, clearInterval, console,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })
    };
    win.addEventListener = () => {};
    win.removeEventListener = () => {};
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(read('shared/e2ee-envelope.js'), sandbox, { filename: 'shared/e2ee-envelope.js' });
    // 浏览器里 globalThis === window；vm 沙箱中显式对齐，验证 net.js 的 window 优先路径
    const sharedApi = win.CFWE2EEEnvelope || sandbox.CFWE2EEEnvelope;
    assert.ok(sharedApi, 'shared UMD 必须挂载全局');
    win.CFWE2EEEnvelope = sharedApi;
    vm.runInContext(read(relPath), sandbox, { filename: relPath });
    const NET = win[globalName];
    assert.ok(NET && NET._e2e, `${relPath} 未导出 ${globalName}._e2e`);
    return NET;
  }
  for (const [label, relPath, globalName] of [
    ['Desktop', 'client/renderer/js/net.js', 'NET'],
    ['Mobile', 'mobile/net.js', 'MobileNet']
  ]) {
    const NET = loadNet(relPath, globalName);
    assert.equal(NET._e2e.lib, 'shared', `${label} 必须优先使用 shared/e2ee-envelope.js`);
    NET.me.fp = 'fp-alice';
    const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const key = await globalThis.crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    NET.keys['fp-bob'] = key;
    NET.keys['fp-alice'] = key;
    const payload = { t: 'msg', id: 'm-shared-1', text: 'shared-src', ts: Date.now() };
    const env = await NET._e2e.encryptFor('fp-bob', payload);
    assert.equal(env.aad, 1);
    assert.equal(env.k, 'dm');
    assert.equal(env.f, 'fp-alice');
    assert.equal(env.t, 'fp-bob');
    assert.equal(env.m, payload.id);
    NET.me.fp = 'fp-bob'; // 切换为接收方视角：期望 from=fp-alice、to=me.fp
    assert.deepEqual(JSON.parse(JSON.stringify(await NET._e2e.decryptFrom('fp-alice', env))), payload);
  }
});

/* ── 5. 复跑既有 E2EE 回归 ──────────────────────────────── */
await gate('复跑 tests/test-e2ee-hardening.mjs（22 项 E2EE 回归）', async () => {
  const out = execFileSync(process.execPath, [path.join(ROOT, 'tests/test-e2ee-hardening.mjs')], {
    cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  });
  assert.match(out, /Summary: 22\/22 gates passed/, '既有 E2EE 回归必须 22/22 全绿');
});

const failed = gates.filter(g => !g.ok);
console.log('');
console.log(`Summary: ${gates.length - failed.length}/${gates.length} gates passed`);
if (failed.length) {
  for (const f of failed) console.log(`  FAILED: ${f.name} — ${f.error || ''}`);
  process.exit(1);
}
console.log('PASS  [UI 流畅度 + E2EE 共享信封] 防抖/窗口化/锚点/批处理/倒计时/无 AAD 回归 全部通过');
