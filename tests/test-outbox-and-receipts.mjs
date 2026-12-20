#!/usr/bin/env node
// chat for world · E1 (T2-01) 弱网持久化发件箱（Outbox）与消息四态回执 E2E 回归门禁（纯 Node 22，零第三方依赖）
//
// 覆盖：
// 1. shared/outbox-queue.js：四态状态机（sending -> failed -> sent -> delivered -> read）与单调防回退；
// 2. 持久化 Outbox 清洗、冷启动状态对齐（sending/blocked -> failed）、FIFO 队列顺序、指数退避与按 mid 幂等去重；
// 3. 隐私开关：sendReadReceipts=false 时抑制 read 回执但保留 delivered 端到端签收；
// 4. 桌面端与移动端源码/构建产物接线 + VM 沙箱实时断网入队、重启恢复、一键重发与重连回放。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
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
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 6).join('\n      ')}`);
  }
}

const Outbox = require('../shared/outbox-queue.js');

/* ── 1. shared/outbox-queue.js 四态回执与单调性 ── */
await gate('shared/outbox-queue：四态流转（sending → failed → sent → delivered → read）与单调防回退', async () => {
  const m = { who: 'me', mid: 'm-1', text: 'hello', receipt: 'sending' };
  assert.equal(Outbox.normalizeReceiptState(m), 'sending');
  assert.equal(Outbox.getReceiptMeta(m, 'zh-CN').icon, 'clock');

  const task = { id: 'msg:m-1', kind: 'message', fp: 'fp-bob', mid: 'm-1', attempts: 0, nextAt: 0 };
  Outbox.markTaskFailed(task, m, 'TARGET_OFFLINE', 10000);
  assert.equal(m.receipt, 'failed');
  assert.equal(task.attempts, 1);
  assert.equal(task.nextAt, 13000);
  assert.equal(Outbox.getReceiptMeta(m, 'zh-CN').clickable, true);
  assert.equal(Outbox.getReceiptMeta(m, 'en').icon, 'alert');

  // 手动重试：failed -> sending -> sent
  Outbox.markTaskSending(task, m);
  assert.equal(m.receipt, 'sending');
  assert.equal(task._inFlight, true);

  Outbox.markTaskSent(task, m, 20000);
  assert.equal(m.receipt, 'sent');
  assert.equal(task._awaitingAck, true);
  assert.equal(Outbox.getReceiptMeta(m, 'zh-CN').icon, 'check');

  // 对端解密签收：sent -> delivered
  const dRes = Outbox.applyIncomingReceipt([m], 'delivered', ['m-1']);
  assert.equal(dRes.changed, true);
  assert.equal(m.receipt, 'delivered');
  assert.equal(Outbox.getReceiptMeta(m, 'zh-CN').icon, 'checks');

  // 对端已读：delivered -> read
  const rRes = Outbox.applyIncomingReceipt([m], 'read', ['m-1']);
  assert.equal(rRes.changed, true);
  assert.equal(m.read, true);
  assert.equal(m.receipt, 'read');
  assert.equal(Outbox.getReceiptMeta(m, 'zh-CN').icon, 'checks-read');

  // 单调性：已 read 的消息绝不被滞后到达的 delivered 或 failed 覆盖
  const lateDelivered = Outbox.applyIncomingReceipt([m], 'delivered', ['m-1']);
  assert.equal(lateDelivered.changed, false);
  assert.equal(m.receipt, 'read');
  Outbox.markTaskFailed(task, m, 'late error', 30000);
  assert.equal(m.receipt, 'read');

  // 兼容旧版 'blocked' 与无 receipt 历史消息
  assert.equal(Outbox.normalizeReceiptState({ who: 'me', receipt: 'blocked' }), 'failed');
  assert.equal(Outbox.normalizeReceiptState({ who: 'me', receipt: 'blocked' }, { inFlight: true }), 'sending');
  assert.equal(Outbox.normalizeReceiptState({ who: 'me' }), 'delivered');
});

/* ── 2. Outbox 持久化清洗、冷启动恢复与 FIFO 队列顺序 ── */
await gate('shared/outbox-queue：持久化清洗、冷启动对齐（sending/blocked → failed）与 FIFO 重放', async () => {
  const dirty = [
    null,
    { id: 'bad-msg', kind: 'message', fp: 'fp-1' }, // 缺 mid/payload
    { id: 'msg:m1', kind: 'message', wsId: 'local', sessionId: 'u:fp-1', fp: 'fp-1', mid: 'm1', payload: { t: 'msg', id: 'm1', text: 'first' }, attempts: 3, nextAt: 9999999999999, _awaitingAck: true, createdAt: 100 },
    { id: 'msg:m1', kind: 'message', wsId: 'local', sessionId: 'u:fp-1', fp: 'fp-1', mid: 'm1', payload: { t: 'msg', id: 'm1', text: 'dup' } }, // 重复 id 必须去重
    { id: 'msg:m2', kind: 'message', wsId: 'local', sessionId: 'u:fp-1', fp: 'fp-1', mid: 'm2', payload: { t: 'msg', id: 'm2', text: 'second' }, attempts: 0, nextAt: 0, createdAt: 200 },
    { id: 'ctl:fp-1:read', kind: 'control', wsId: 'ws-cloud', fp: 'fp-1', api: 'https://srv-a.example', payload: { t: 'read', mids: ['x1'] } }
  ];
  const clean = Outbox.sanitizePersistedOutbox(dirty);
  assert.equal(clean.length, 3);
  assert.equal(clean[0]._awaitingAck, undefined, '冷启动应剥离瞬态 _awaitingAck');

  const msgs = {
    m1: { who: 'me', mid: 'm1', receipt: 'sending' },
    m2: { who: 'me', mid: 'm2', receipt: 'blocked' }
  };
  const updated = Outbox.reconcileRestoredOutbox(clean, t => msgs[t.mid] || null);
  assert.equal(updated, 2);
  assert.equal(msgs.m1.receipt, 'failed');
  assert.equal(msgs.m2.receipt, 'failed');
  assert.equal(clean[0].nextAt, 0, '冷启动后 nextAt 归零以便重连后立即按序回放');

  const flushableLocal = Outbox.selectFlushableTasks(clean, { fp: 'fp-1', wsId: 'local', isCloudWs: false, now: 1000 });
  assert.deepEqual(flushableLocal.map(t => t.mid), ['m1', 'm2'], '必须严格保持 FIFO 原始发送顺序');

  const mergedCtl = Outbox.mergeReadReceiptTask(clean, { fp: 'fp-1', mids: ['x1', 'x2', 'x3'], wsId: 'ws-cloud' });
  assert.deepEqual(mergedCtl.payload.mids, ['x1', 'x2', 'x3'], 'read 回执任务应按 fp+wsId 合并去重');
});

/* ── 3. 接收端按 mid 幂等去重缓存 & 已读回执开关 ── */
await gate('shared/outbox-queue：接收端 mid 有界幂等去重 & 已读回执隐私开关', async () => {
  const seen = Outbox.createSeenMidCache({ maxPerPeer: 32 });
  assert.equal(seen.checkAndNote('fp-alice', 'm-1'), true);
  assert.equal(seen.checkAndNote('fp-alice', 'm-1'), false, '同对端同 mid 重放必须拦截');
  assert.equal(seen.checkAndNote('fp-bob', 'm-1'), true, '不同对端同 mid 互不影响');
  for (let i = 0; i < 40; i++) seen.note('fp-alice', 'cap-' + i);
  assert.equal(seen.has('fp-alice', 'm-1'), false, '超出环形容量上限后应安全淘汰最旧条目');

  assert.equal(Outbox.shouldSendReadReceipt(undefined), true);
  assert.equal(Outbox.shouldSendReadReceipt({ sendReadReceipts: true }), true);
  assert.equal(Outbox.shouldSendReadReceipt({ sendReadReceipts: false }), false);
});

/* ── 4. 桌面端与移动端源码/构建产物四态 UI 与开关契约 ── */
await gate('桌面端与移动端 UI/源码：四态图标、气泡旁红叹号重发按钮与已读回执开关接线完整', async () => {
  const deskHtml = read('client/renderer/index.html');
  assert.ok(deskHtml.includes('<symbol id="i-alert"'), '桌面端 index.html 必须声明 #i-alert 图标');
  assert.ok(deskHtml.includes('js/outbox-queue.js'), '桌面端 index.html 必须引入 js/outbox-queue.js');
  assert.ok(deskHtml.includes('id="readReceiptToggle"'), '桌面端设置页必须包含 readReceiptToggle 开关');

  const deskApp = read('client/renderer/js/app.js');
  for (const token of ['rcptStateOf', 'retryDesktopMessage', 'msg-fail-retry', 'getDesktopSendReadReceiptsPref', 'toggleDesktopReadReceipts', 'flushAllOutbox({force:true})']) {
    assert.ok(deskApp.includes(token), `client/renderer/js/app.js 缺少 ${token}`);
  }

  const mobHtml = read('mobile/index.html');
  assert.ok(mobHtml.includes('outbox-queue.js'), '移动端 index.html 必须引入 outbox-queue.js');

  const mobPane = read('mobile-ui/src/components/ChatDetailPane.vue');
  for (const token of ['cfw-msg-fail-btn', 'retryMessage', 'cfw-rcpt-delivered', 'cfw-rcpt-read', 'cfw-rcpt-sent']) {
    assert.ok(mobPane.includes(token), `ChatDetailPane.vue 缺少 ${token}`);
  }
  const mobModals = read('mobile-ui/src/components/ModalsLayer.vue');
  assert.ok(mobModals.includes('data-action="toggle-read-receipts"'), 'ModalsLayer.vue 缺少 toggle-read-receipts 开关');

  const f7Ui = read('mobile/ui/f7-ui.js');
  assert.ok(f7Ui.includes('cfw-msg-fail-btn') && f7Ui.includes('toggle-read-receipts'), '构建产物 mobile/ui/f7-ui.js 未包含最新 E1 UI 变更，请运行 npm run build:mobile');
});

/* ── 5. 移动端 VM 沙箱端到端闭环：断网入队 → 重启恢复(failed) → 重连按序补发(sent) → 回执(delivered/read) & 隐私开关 ── */
await gate('mobile/app.js VM 沙箱实测：断网发件箱持久化 → 冷启动失败态 → 手动重试 & 重连按序回放 → 四态回执', async () => {
  const src = read('mobile/app.js');
  const prefsStart = src.indexOf('const NOTIFY_PREFS_KEY=');
  const prefsEnd = src.indexOf('function getAndroidSystemStatus()', prefsStart);
  const sliceStart = src.indexOf('const mobileSeenMids=');
  const sliceEnd = src.indexOf('// 服务端把旧号换成了集群码', sliceStart);
  assert.ok(prefsStart >= 0 && prefsEnd > prefsStart, '无法定位 mobile/app.js notifyPrefs 代码段');
  assert.ok(sliceStart >= 0 && sliceEnd > sliceStart, '无法定位 mobile/app.js outbox 代码段');
  const outboxBlock = src.slice(prefsStart, prefsEnd) + '\n' + src.slice(sliceStart, sliceEnd);

  const sentPayloads = [];
  let failSend = true;
  let persistCount = 0;
  let chatRenders = 0;

  const timers = [];
  const state = {
    activeWsId: 'local',
    chatId: 'u:fp-bob',
    page: 'chat',
    me: { fp: 'fp-alice', code: '123456', name: 'Alice' },
    friends: [{ id: 'u:fp-bob', fp: 'fp-bob', real: true, online: false, name: 'Bob' }],
    sessions: {
      'u:fp-bob': {
        unread: 0,
        messages: [
          { who: 'me', mid: 'm-old-1', text: 'msg-1', receipt: 'sending' },
          { who: 'me', mid: 'm-old-2', text: 'msg-2', receipt: 'blocked' }
        ]
      }
    },
    workspaces: { local: { id: 'local', kind: 'local', friends: [], sessions: {} } },
    files: [],
    outbox: []
  };

  const storage = new Map();
  const sandbox = {
    window: {
      CFWOutbox: Outbox,
      MobileNet: {
        network: { online: false },
        sendTo: async (fp, payload) => {
          if (failSend) {
            const err = new Error('对方未在线');
            err.code = 'TARGET_OFFLINE';
            throw err;
          }
          sentPayloads.push({ fp, payload });
          return 'relay';
        },
        sendControl: async (fp, payload) => {
          if (failSend) throw new Error('offline');
          sentPayloads.push({ fp, payload, control: true });
          return { ok: true };
        }
      }
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    state,
    API: 'https://srv.example',
    persist: () => { persistCount++; },
    renderChat: () => { chatRenders++; },
    renderFiles: () => {},
    notifyF7: () => {},
    showToast: () => {},
    syncMobileUnreadBadge: () => {},
    mobileFriendByFp: (fp) => state.friends.find(f => f.fp === fp) || null,
    healMobileStalePeerRoutes: async () => false,
    formatNetworkError: (e) => String(e && e.message || e),
    armBurnMessage: () => {},
    readMobileAttachment: async () => null,
    setTimeout: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; },
    clearTimeout: () => {},
    Date,
    Math,
    Array,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
    JSON,
    Promise,
    Error
  };
  sandbox.window.window = sandbox.window;
  sandbox.MobileNet = sandbox.window.MobileNet;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(outboxBlock + '\nthis.__api = { getMobileNotifyPrefs, setMobileNotifyPref, queueMobileMessage, queueMobileReadReceipt, flushMobileOutbox, flushAllMobileOutbox, mobileReceiptStateOf, mobileReceipt, mobileSeenMids };', sandbox);
  const api = sandbox.__api;

  // 1) 模拟冷启动从硬盘恢复两条中断任务（m-old-1 sending, m-old-2 blocked）
  const restored = Outbox.sanitizePersistedOutbox([
    { id: 'msg:m-old-1', kind: 'message', wsId: 'local', sessionId: 'u:fp-bob', fp: 'fp-bob', mid: 'm-old-1', payload: { t: 'msg', id: 'm-old-1', text: 'msg-1' }, attempts: 1, nextAt: Date.now() + 60000, _awaitingAck: true, createdAt: 10 },
    { id: 'msg:m-old-2', kind: 'message', wsId: 'local', sessionId: 'u:fp-bob', fp: 'fp-bob', mid: 'm-old-2', payload: { t: 'msg', id: 'm-old-2', text: 'msg-2' }, attempts: 0, nextAt: 0, createdAt: 20 }
  ]);
  Outbox.reconcileRestoredOutbox(restored, t => state.sessions[t.sessionId]?.messages?.find(m => m.mid === t.mid));
  state.outbox = restored;
  assert.equal(state.sessions['u:fp-bob'].messages[0].receipt, 'failed');
  assert.equal(state.sessions['u:fp-bob'].messages[1].receipt, 'failed');

  // 2) 断网状态下尝试 flush：应保持 failed 状态且退避保留在 outbox
  await api.flushMobileOutbox('fp-bob', false, { force: true });
  assert.equal(sentPayloads.length, 0);
  assert.equal(state.sessions['u:fp-bob'].messages[0].receipt, 'failed');
  assert.equal(state.outbox.length, 2);
  assert.ok(persistCount >= 1 && chatRenders >= 1);

  // 3) 恢复在线并强制回放：必须按 FIFO 顺序先发 m-old-1 再发 m-old-2，且状态升为 sent（单勾）
  failSend = false;
  sandbox.window.MobileNet.network.online = true;
  api.flushAllMobileOutbox({ force: true });
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(JSON.parse(JSON.stringify(sentPayloads.map(p => p.payload.id))), ['m-old-1', 'm-old-2'], '重连回放必须按原始 FIFO 顺序发送');
  assert.equal(state.sessions['u:fp-bob'].messages[0].receipt, 'sent');
  assert.equal(state.sessions['u:fp-bob'].messages[1].receipt, 'sent');
  assert.equal(state.outbox.length, 2, '在收到对端 delivered 前任务保留 _awaitingAck=true 防止杀进程丢确认');

  // 4) 收到对端 delivered / read 后推进状态并从 outbox 移除
  const deliveredRes = Outbox.applyIncomingReceipt(state.sessions['u:fp-bob'].messages, 'delivered', ['m-old-1']);
  assert.equal(deliveredRes.changed, true);
  assert.equal(state.sessions['u:fp-bob'].messages[0].receipt, 'delivered');
  const readRes = Outbox.applyIncomingReceipt(state.sessions['u:fp-bob'].messages, 'read', ['m-old-1', 'm-old-2']);
  assert.equal(readRes.changed, true);
  assert.equal(state.sessions['u:fp-bob'].messages[0].receipt, 'read');
  assert.equal(state.sessions['u:fp-bob'].messages[1].receipt, 'read');

  // 5) 验证 sendReadReceipts=false 隐私开关阻止发送 read 回执
  sentPayloads.length = 0;
  state.outbox = [];
  api.setMobileNotifyPref('sendReadReceipts', false);
  api.queueMobileReadReceipt('fp-bob', ['peer-m1'], 'local');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sentPayloads.length, 0, '关闭发送已读回执后不应发送 read 控制包');
  api.setMobileNotifyPref('sendReadReceipts', true);
  api.queueMobileReadReceipt('fp-bob', ['peer-m2'], 'local');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sentPayloads[0].payload)), { t: 'read', mids: ['peer-m2'] });
});

/* ── 6. 桌面端 VM 沙箱实测：四态 rcpt() 渲染与已读回执开关 ── */
await gate('client/renderer/js/app.js VM 沙箱实测：四态 rcpt() HTML 渲染与 sendReadReceiptReliable 开关', async () => {
  const deskSrc = read('client/renderer/js/app.js');
  const rcptStart = deskSrc.indexOf('const desktopSeenMids=');
  const rcptEnd = deskSrc.indexOf('let __modalBackdropDown=null;', rcptStart);
  assert.ok(rcptStart >= 0 && rcptEnd > rcptStart, '无法定位 desktop rcpt() 代码段');

  const prefStart = deskSrc.indexOf('function getDesktopSendReadReceiptsPref()');
  const prefEnd = deskSrc.indexOf('/* 本地恢复密码校验器', prefStart);
  assert.ok(prefStart >= 0 && prefEnd > prefStart, '无法定位 desktop readReceiptsPref 代码段');

  const ctlStart = deskSrc.indexOf('function sendReadReceiptReliable(');
  const ctlEnd = deskSrc.indexOf('function outboxTaskId(', ctlStart);
  assert.ok(ctlStart >= 0 && ctlEnd > ctlStart, '无法定位 desktop sendReadReceiptReliable 代码段');

  const sentCtl = [];
  const store = new Map();
  const deskSandbox = {
    window: { CFWOutbox: Outbox, NET: { sendControl: async (fp, payload) => { sentCtl.push({ fp, payload }); return { ok: true }; } } },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    $: () => null,
    esc: (s) => String(s ?? ''),
    toast: () => {},
    outbox: [],
    Array,
    Set,
    String,
    Object,
    Promise
  };
  deskSandbox.window.window = deskSandbox.window;
  deskSandbox.NET = deskSandbox.window.NET;
  const code = deskSrc.slice(rcptStart, rcptEnd) + '\n' + deskSrc.slice(prefStart, prefEnd) + '\n' + deskSrc.slice(ctlStart, ctlEnd);
  vm.runInNewContext(code + '\nthis.__desk = { rcptStateOf, rcpt, getDesktopSendReadReceiptsPref, toggleDesktopReadReceipts, sendReadReceiptReliable };', deskSandbox);
  const dApi = deskSandbox.__desk;

  assert.ok(dApi.rcpt({ who: 'me', mid: 'd1', receipt: 'sending' }).includes('#i-clock'));
  assert.ok(dApi.rcpt({ who: 'me', mid: 'd2', receipt: 'failed' }).includes('#i-alert'));
  assert.ok(dApi.rcpt({ who: 'me', mid: 'd3', receipt: 'sent' }).includes('#i-check'));
  assert.ok(dApi.rcpt({ who: 'me', mid: 'd4', receipt: 'delivered' }).includes('#i-checks'));
  assert.ok(dApi.rcpt({ who: 'me', mid: 'd5', receipt: 'read', read: true }).includes('receipt read'));

  assert.equal(dApi.getDesktopSendReadReceiptsPref(), true);
  dApi.toggleDesktopReadReceipts();
  assert.equal(dApi.getDesktopSendReadReceiptsPref(), false);
  dApi.sendReadReceiptReliable('fp-peer', ['m-100']);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(sentCtl.length, 0, '关闭桌面端已读回执后不应发出 read 包');
  dApi.toggleDesktopReadReceipts();
  dApi.sendReadReceiptReliable('fp-peer', ['m-101']);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(sentCtl.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sentCtl[0].payload)), { t: 'read', mids: ['m-101'] });
});

const failed = gates.filter(g => !g.ok);
console.log(`\nSummary: ${gates.length - failed.length}/${gates.length} passed | ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
