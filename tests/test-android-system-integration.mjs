#!/usr/bin/env node
// chat for world · Android & 跨平台系统融合回归门禁（T5-01+）
//
// 纯 Node 22+ 原生、零第三方依赖：
//   1. T5-01-A Android 通知栏锁屏隐私摘要开关（VISIBILITY_PRIVATE / setPublicVersion / JSBridge）
//   2. T5-01-B Android 通知栏「标记已读」Action（NotificationActionReceiver / Manifest / 离线待同步队列）
//   3. T5-01-C 移动端设置 UI 开关与桥接消费逻辑契约
//   4. T5-01-D VM 沙箱实测锁屏隐私偏好读写、原生标记已读清零未读与待消费队列回放
//   5. T5-02-A Android 通知栏快捷回复 RemoteInput 与 Action 契约（显式组件 Intent / FLAG_MUTABLE / Keystore 加密待发队列）
//   6. T5-02-B 无明文日志泄露与 4000 字符截断安全门禁
//   7. T5-02-C 移动端 __cfwNativeQuickReply 与 consumePendingMobileQuickReply 契约
//   8. T5-02-D VM 沙箱实测原生快捷回复直发、加密入库与离线回放
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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

function requireAll(src, tokens, label) {
  for (const token of tokens) {
    assert.ok(src.includes(token), `${label} 缺少关键标记 ${token}`);
  }
}

/* ── T5-01-A Android 锁屏通知隐私模式 ── */
await gate('T5-01-A Android 通知栏锁屏隐私摘要与 JSBridge 契约', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'PREF_NOTIF_LOCKSCREEN_PRIVATE = "pref_notif_lockscreen_private"',
    '.getBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, true)',
    'public boolean setNotifyPrivacyMode(boolean enabled)',
    'public boolean getNotifyPrivacyMode()',
    'Notification.VISIBILITY_PRIVATE',
    'Notification.VISIBILITY_PUBLIC',
    '.setPublicVersion(',
    '收到 1 条新加密消息',
    'notifyLockscreenPrivate'
  ], 'MainActivity.java');
});

/* ── T5-01-B Android 通知栏「标记已读」Action & Manifest ── */
await gate('T5-01-B NotificationActionReceiver 与标记已读队列契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:name="\.NotificationActionReceiver"/, 'AndroidManifest 必须注册 .NotificationActionReceiver');
  assert.match(
    manifest,
    /<receiver[\s\S]*?android:name="\.NotificationActionReceiver"[\s\S]*?android:exported="false"/,
    'NotificationActionReceiver 必须显式设置 exported="false" 防止外部伪造广播'
  );

  const receiver = read('android/app/src/main/java/com/chatforworld/mobile/NotificationActionReceiver.java');
  requireAll(receiver, [
    'extends BroadcastReceiver',
    'ACTION_MARK_READ',
    'EXTRA_CHAT_ID',
    'EXTRA_NOTIFY_ID',
    'nm.cancel(',
    'MainActivity.handleMarkReadAction('
  ], 'NotificationActionReceiver.java');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'NotificationActionReceiver.ACTION_MARK_READ',
    'PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE',
    'Notification.Action.Builder',
    '"标记已读"',
    'public String consumePendingMarkReadIds()',
    'handleMarkReadAction(',
    'enqueuePendingMarkRead(',
    'window.__cfwNativeMarkRead'
  ], 'MainActivity.java');
});

/* ── T5-01-C 移动端 UI 开关与桥接契约 ── */
await gate('T5-01-C 移动端设置开关与原生标记已读桥接契约', async () => {
  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  requireAll(modals, [
    'supportsNotifyPrivacyMode',
    'notifyPrivacyModeOn',
    'toggle-notify-privacy-mode',
    'toggleNotifyPrivacyMode',
    'setMobileNotifyPrivacyMode',
    '锁屏通知隐私摘要'
  ], 'ModalsLayer.vue');

  const mobileApp = read('mobile/app.js');
  requireAll(mobileApp, [
    'getMobileNotifyPrivacyMode',
    'setMobileNotifyPrivacyMode',
    'window.__cfwNativeMarkRead',
    'consumePendingMobileMarkRead',
    'consumePendingMarkReadIds'
  ], 'mobile/app.js');
});

/* ── T5-01-D VM 沙箱实测偏好同步与原生标记已读逻辑 ── */
await gate('T5-01-D VM 沙箱实测锁屏隐私开关、标记已读与待消费队列回放', async () => {
  const mobileApp = read('mobile/app.js');

  const privStart = mobileApp.indexOf("const NOTIFY_PRIVACY_MODE_KEY='cfw-mobile-notify-privacy-mode';");
  const privEnd = mobileApp.indexOf("const KEEPALIVE_MODE_KEY=", privStart);
  assert.ok(privStart !== -1 && privEnd > privStart, '未定位到 NOTIFY_PRIVACY_MODE_KEY 区块');
  const getFnStart = mobileApp.indexOf('function getMobileNotifyPrivacyMode(){', privEnd);
  const getFnEnd = mobileApp.indexOf('function getMobileKeepAliveMode()', getFnStart);
  assert.ok(getFnStart !== -1 && getFnEnd > getFnStart, '未定位到 getMobileNotifyPrivacyMode 区块');

  const markStart = mobileApp.indexOf('window.__cfwNativeMarkRead=function(rawId){');
  const markEnd = mobileApp.indexOf('window.__cfwNativeLifecycle=function(phase){', markStart);
  assert.ok(markStart !== -1 && markEnd > markStart, '未定位到 __cfwNativeMarkRead 区块');

  const snippet = [
    mobileApp.slice(privStart, privEnd),
    mobileApp.slice(getFnStart, getFnEnd),
    mobileApp.slice(markStart, markEnd)
  ].join('\n');

  const store = new Map();
  let nativePrivacyState = true;
  let pendingQueue = ['chat-offline'];
  const cancelledIds = [];
  const sentReceipts = [];
  let persistCalls = 0;
  let notifyCalls = 0;
  let keepAliveSyncs = 0;

  const sandbox = {
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    window: {
      MobileNet: {},
      CfwNative: {
        getNotifyPrivacyMode: () => nativePrivacyState,
        setNotifyPrivacyMode: v => { nativePrivacyState = !!v; return nativePrivacyState; },
        cancelNotification: id => cancelledIds.push(id),
        consumePendingMarkReadIds: () => {
          const out = JSON.stringify(pendingQueue);
          pendingQueue = [];
          return out;
        }
      }
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    state: {
      authenticated: true,
      activeWsId: 'local',
      friends: [
        { id: 'chat-live', fp: 'FP_LIVE', real: true, group: false },
        { id: 'chat-offline', fp: 'FP_OFFLINE', real: true, group: false }
      ],
      sessions: {
        'chat-live': {
          unread: 2,
          messages: [
            { mid: 'm1', who: 'them', read: false },
            { mid: 'm2', who: 'them', read: false }
          ]
        },
        'chat-offline': {
          unread: 1,
          messages: [
            { mid: 'm3', who: 'them', read: false }
          ]
        }
      }
    },
    ensureMobileWorkspaces: () => ({
      local: { id: 'local', friends: sandbox.state.friends, sessions: sandbox.state.sessions }
    }),
    armBurnMessage: () => false,
    queueMobileReadReceipt: (fp, mids, wsId) => sentReceipts.push({ fp, mids, wsId }),
    persist: () => { persistCalls++; },
    notifyF7: () => { notifyCalls++; },
    syncMobileKeepAliveStatus: () => { keepAliveSyncs++; },
    Array,
    JSON,
    String,
    Number
  };

  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // 默认开启锁屏隐私摘要
  assert.equal(sandbox.getMobileNotifyPrivacyMode(), true);
  assert.equal(sandbox.setMobileNotifyPrivacyMode(false), false);
  assert.equal(nativePrivacyState, false);
  assert.equal(sandbox.getMobileNotifyPrivacyMode(), false);
  assert.equal(sandbox.setMobileNotifyPrivacyMode(true), true);
  assert.equal(nativePrivacyState, true);

  // 直接触发 __cfwNativeMarkRead
  assert.equal(sandbox.window.__cfwNativeMarkRead('chat-live'), true);
  assert.equal(sandbox.state.sessions['chat-live'].unread, 0);
  assert.ok(sandbox.state.sessions['chat-live'].messages.every(m => m.read === true));
  assert.deepEqual(cancelledIds, ['chat-live']);
  assert.deepEqual(sentReceipts[0], { fp: 'FP_LIVE', mids: ['m1', 'm2'], wsId: 'local' });

  // 离线队列回放 consumePendingMobileMarkRead
  sandbox.consumePendingMobileMarkRead();
  assert.equal(sandbox.state.sessions['chat-offline'].unread, 0);
  assert.equal(sandbox.state.sessions['chat-offline'].messages[0].read, true);
  assert.equal(pendingQueue.length, 0);
  assert.ok(persistCalls >= 2 && notifyCalls >= 2 && keepAliveSyncs >= 2);
});

/* ── T5-02-A Android 通知栏快捷回复 RemoteInput 与 Action 契约 ── */
await gate('T5-02-A Android 通知栏快捷回复 RemoteInput 与 Action 契约', async () => {
  const receiver = read('android/app/src/main/java/com/chatforworld/mobile/NotificationActionReceiver.java');
  requireAll(receiver, [
    'ACTION_QUICK_REPLY',
    'KEY_TEXT_REPLY = "cfw_quick_reply_text"',
    'RemoteInput.getResultsFromIntent',
    'MainActivity.handleQuickReplyAction'
  ], 'NotificationActionReceiver.java');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'NotificationActionReceiver.ACTION_QUICK_REPLY',
    'NotificationActionReceiver.KEY_TEXT_REPLY',
    'RemoteInput.Builder',
    '"回复加密消息…"',
    'PendingIntent.FLAG_MUTABLE',
    '.addRemoteInput(remoteInput)',
    'public String consumePendingQuickReplies()',
    'handleQuickReplyAction(',
    'enqueuePendingQuickReplyEncrypted(',
    'wakeMainActivityForPending(',
    'window.__cfwNativeQuickReply'
  ], 'MainActivity.java');
});

/* ── T5-02-B 无明文日志泄露与 4000 字符截断安全门禁 ── */
await gate('T5-02-B 无明文日志泄露与 4000 字符截断安全门禁', async () => {
  const receiver = read('android/app/src/main/java/com/chatforworld/mobile/NotificationActionReceiver.java');
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');

  // 严禁在日志中输出用户输入的回复内容
  assert.ok(!receiver.includes('Log.') || !/Log\.[a-z]\([^)]*(?:replyText|replyStr|clearText)/.test(receiver),
    'NotificationActionReceiver 严禁使用 Log 打印用户回复文本');
  assert.ok(!/Log\.[a-z]\([^)]*(?:replyText|replyStr|clearText)/.test(activity),
    'MainActivity 严禁使用 Log 打印用户回复文本');

  // 4000 字符截断校验
  assert.ok(receiver.includes('4000'), 'NotificationActionReceiver 必须有 4000 字符长度防护');
  assert.ok(activity.includes('4000'), 'MainActivity 必须有 4000 字符长度防护');

  // 显式组件 Intent 防隐式劫持
  assert.ok(
    activity.includes('new Intent(context, NotificationActionReceiver.class)') &&
    activity.includes('replyIntent.setAction(NotificationActionReceiver.ACTION_QUICK_REPLY)'),
    '快捷回复 Intent 必须显式指定 NotificationActionReceiver.class'
  );
});

/* ── T5-02-C 移动端 __cfwNativeQuickReply 与消费队列契约 ── */
await gate('T5-02-C 移动端 __cfwNativeQuickReply 与消费队列契约', async () => {
  const mobileApp = read('mobile/app.js');
  requireAll(mobileApp, [
    'decodeMobileB64Utf8',
    'window.__cfwNativeQuickReply',
    'consumePendingMobileQuickReply',
    'consumePendingQuickReplies'
  ], 'mobile/app.js');
});

/* ── T5-02-D VM 沙箱实测原生快捷回复直发、加密入库与离线回放 ── */
await gate('T5-02-D VM 沙箱实测原生快捷回复直发、加密入库与离线回放', async () => {
  const mobileApp = read('mobile/app.js');

  const qrStart = mobileApp.indexOf('function decodeMobileB64Utf8(b64){');
  const qrEnd = mobileApp.indexOf('window.__cfwNativeLifecycle=function(phase){', qrStart);
  assert.ok(qrStart !== -1 && qrEnd > qrStart, '未定位到 __cfwNativeQuickReply 区块');

  const snippet = mobileApp.slice(qrStart, qrEnd);

  const queuedMessages = [];
  const queuedOutbox = [];
  const cancelledIds = [];
  let pendingReplies = [
    { chatId: 'chat-offline', textB64: Buffer.from('离线回复测试').toString('base64'), ts: Date.now() }
  ];

  const sandbox = {
    Buffer,
    atob: b64 => Buffer.from(b64, 'base64').toString('binary'),
    btoa: str => Buffer.from(str, 'binary').toString('base64'),
    TextDecoder: class {
      decode(bytes) { return Buffer.from(bytes).toString('utf8'); }
    },
    Uint8Array,
    window: {
      MobileNet: {},
      CfwNative: {
        cancelNotification: id => cancelledIds.push(id),
        consumePendingQuickReplies: () => {
          const out = JSON.stringify(pendingReplies);
          pendingReplies = [];
          return out;
        }
      }
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    friend: id => sandbox.state.friends.find(f => f.id === id),
    currentMobileDisplayNick: () => 'Me',
    nowTime: () => '12:00',
    normalizeBurnSec: sec => Number(sec || 0),
    armBurnMessage: () => false,
    queueMobileMessage: (sessionId, fp, msg, payload) => queuedMessages.push({ sessionId, fp, msg, payload }),
    flushMobileOutbox: async () => {},
    persist: () => {},
    notifyF7: () => {},
    syncMobileKeepAliveStatus: () => {},
    state: {
      authenticated: true,
      activeWsId: 'local',
      me: { fp: 'MY_FP', name: 'Me' },
      friends: [
        { id: 'chat-live', fp: 'FP_LIVE', real: true, group: false },
        { id: 'chat-offline', fp: 'FP_OFFLINE', real: true, group: false }
      ],
      sessions: {
        'chat-live': {
          unread: 0,
          messages: []
        },
        'chat-offline': {
          unread: 0,
          messages: []
        }
      },
      outbox: queuedOutbox
    },
    Array,
    JSON,
    String,
    Number,
    Date,
    Math
  };

  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // 1. 直发快捷回复（在线场景）
  const liveText = '你好，世界！快捷回复直发测试';
  const liveB64 = Buffer.from(liveText, 'utf8').toString('base64');
  const res = sandbox.window.__cfwNativeQuickReply('chat-live', liveB64);
  assert.equal(res, true, '__cfwNativeQuickReply 应该成功返回 true');

  const liveMsgs = sandbox.state.sessions['chat-live'].messages;
  assert.equal(liveMsgs.length, 1);
  assert.equal(liveMsgs[0].who, 'me');
  assert.equal(liveMsgs[0].text, liveText);
  assert.equal(sandbox.state.sessions['chat-live'].last, liveText);
  assert.equal(queuedMessages.length, 1);
  assert.equal(queuedMessages[0].sessionId, 'chat-live');
  assert.equal(queuedMessages[0].payload.text, liveText);
  assert.deepEqual(cancelledIds, ['chat-live']);

  // 2. 离线待发缓冲回放（模拟 WebView 重启或切回前台）
  sandbox.consumePendingMobileQuickReply();
  const offlineMsgs = sandbox.state.sessions['chat-offline'].messages;
  assert.equal(offlineMsgs.length, 1);
  assert.equal(offlineMsgs[0].who, 'me');
  assert.equal(offlineMsgs[0].text, '离线回复测试');
  assert.equal(queuedMessages.length, 2);
  assert.equal(queuedMessages[1].sessionId, 'chat-offline');
  assert.equal(queuedMessages[1].payload.text, '离线回复测试');
  assert.equal(pendingReplies.length, 0);
});

const failed = gates.filter(g => !g.ok);
console.log(`\nandroid-system-integration: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
