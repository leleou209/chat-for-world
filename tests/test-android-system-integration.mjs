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
//   9. T5-03-A~D Android 系统分享菜单契约与 VM 沙箱实测
//  10. T5-04-A~D Android 生物识别/凭据应用锁、切后台遮罩与保活不中断门禁
//  11. T5-05-A~D Android 桌面未读角标同步、WindowInsets Type.ime() 高度动画衔接与 VM 沙箱实测
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import worker, { dispatchUnifiedPushWake, validatePushWakeEndpoint } from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { generateEphemeralX25519, deriveSharedKeyBytes, computeAuthProof } from '../server/src/auth.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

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
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');
  requireAll(activity, [
    'public boolean setNotifyPrivacyMode(boolean enabled)',
    'public boolean getNotifyPrivacyMode()',
    'notifyLockscreenPrivate'
  ], 'MainActivity.java');
  requireAll(notifHelper, [
    'PREF_NOTIF_LOCKSCREEN_PRIVATE = "pref_notif_lockscreen_private"',
    '.getBoolean(PREF_NOTIF_LOCKSCREEN_PRIVATE, true)',
    'Notification.VISIBILITY_PRIVATE',
    'Notification.VISIBILITY_PUBLIC',
    '.setPublicVersion(',
    '收到 1 条新加密消息'
  ], 'NotificationBridgeHelper.java');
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
    'public String consumePendingMarkReadIds()',
    'handleMarkReadAction('
  ], 'MainActivity.java');
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');
  requireAll(notifHelper, [
    'NotificationActionReceiver.ACTION_MARK_READ',
    'PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE',
    'Notification.Action.Builder',
    '"标记已读"',
    'handleMarkReadAction(',
    'enqueuePendingMarkRead(',
    'window.__cfwNativeMarkRead'
  ], 'NotificationBridgeHelper.java');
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
    'public String consumePendingQuickReplies()',
    'handleQuickReplyAction('
  ], 'MainActivity.java');
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');
  requireAll(notifHelper, [
    'NotificationActionReceiver.ACTION_QUICK_REPLY',
    'NotificationActionReceiver.KEY_TEXT_REPLY',
    'RemoteInput.Builder',
    '"回复加密消息…"',
    'PendingIntent.FLAG_MUTABLE',
    '.addRemoteInput(remoteInput)',
    'handleQuickReplyAction(',
    'enqueuePendingQuickReplyEncrypted(',
    'wakeMainActivityForPending(',
    'window.__cfwNativeQuickReply'
  ], 'NotificationBridgeHelper.java');
});

/* ── T5-02-B 无明文日志泄露与 4000 字符截断安全门禁 ── */
await gate('T5-02-B 无明文日志泄露与 4000 字符截断安全门禁', async () => {
  const receiver = read('android/app/src/main/java/com/chatforworld/mobile/NotificationActionReceiver.java');
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');

  // 严禁在日志中输出用户输入的回复内容
  assert.ok(!receiver.includes('Log.') || !/Log\.[a-z]\([^)]*(?:replyText|replyStr|clearText)/.test(receiver),
    'NotificationActionReceiver 严禁使用 Log 打印用户回复文本');
  assert.ok(!/Log\.[a-z]\([^)]*(?:replyText|replyStr|clearText)/.test(notifHelper),
    'NotificationBridgeHelper 严禁使用 Log 打印用户回复文本');

  // 4000 字符截断校验
  assert.ok(receiver.includes('4000'), 'NotificationActionReceiver 必须有 4000 字符长度防护');
  assert.ok(notifHelper.includes('4000'), 'NotificationBridgeHelper 必须有 4000 字符长度防护');

  // 显式组件 Intent 防隐式劫持
  assert.ok(
    notifHelper.includes('new Intent(context, NotificationActionReceiver.class)') &&
    notifHelper.includes('replyIntent.setAction(NotificationActionReceiver.ACTION_QUICK_REPLY)'),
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

/* ── T5-03-A AndroidManifest 系统分享 ACTION_SEND / ACTION_SEND_MULTIPLE 声明 ── */
await gate('T5-03-A AndroidManifest 系统分享 ACTION_SEND / ACTION_SEND_MULTIPLE 契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  requireAll(manifest, [
    'android:launchMode="singleTask"',
    'android.intent.action.SEND',
    'android.intent.action.SEND_MULTIPLE',
    'android:mimeType="text/plain"',
    'android:mimeType="image/*"',
    'android:mimeType="*/*"'
  ], 'AndroidManifest.xml');
});

/* ── T5-03-B ShareIntentHelper 分享解析、content:// 强校验与共享目录隔离契约 ── */
await gate('T5-03-B MainActivity content:// 强校验、OOM 限流与零路径泄露契约', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const shareHelper = read('android/app/src/main/java/com/chatforworld/mobile/ShareIntentHelper.java');
  requireAll(activity, [
    'public String consumePendingShare()',
    'public String readSharedFileBase64(String fileRef)',
    'public void clearPendingShareFiles()'
  ], 'MainActivity.java');
  requireAll(shareHelper, [
    'SHARED_IN_DIR_NAME = "shared_in"',
    'MAX_SHARED_FILES = 9',
    'MAX_SHARED_FILE_BYTES',
    'MAX_SHARED_BATCH_BYTES',
    'isAllowedShareContentUri(',
    'ContentResolver.SCHEME_CONTENT',
    'isValidShareRef(',
    'getCanonicalPath()',
    'parseShareIntent(',
    'window.__cfwNativeSharePending'
  ], 'ShareIntentHelper.java');

  // 严禁在日志打印分享文本或文件名
  assert.ok(!/Log\.[a-z]\([^)]*(?:sharedText|rawDisplayName|safeName|fileRef)/.test(shareHelper),
    'ShareIntentHelper 严禁在日志输出系统分享明文或文件路径');
});

/* ── T5-03-C 移动端分享目标选择弹窗与桥接契约 ── */
await gate('T5-03-C 移动端分享目标选择弹窗与桥接契约', async () => {
  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  requireAll(modals, [
    "modal.type === 'share-target'",
    'share-send-target',
    'share-fill-target',
    'submitShareTarget',
    'cancelShareTarget',
    '发送给好友或群聊'
  ], 'ModalsLayer.vue');

  const mobileApp = read('mobile/app.js');
  requireAll(mobileApp, [
    'consumePendingMobileShare',
    'submitPendingShareToTarget',
    'cancelPendingShare',
    'sharedFileMetaToFile',
    'window.__cfwNativeSharePending'
  ], 'mobile/app.js');
});

/* ── T5-03-D VM 沙箱实测分享文本/多文件加密发送、草稿填入与越权过滤 ── */
await gate('T5-03-D VM 沙箱实测系统分享直发、草稿填入、多文件传输与越权过滤', async () => {
  const mobileApp = read('mobile/app.js');
  const shStart = mobileApp.indexOf('let pendingNativeSharePayload=null;');
  const shEnd = mobileApp.indexOf('window.__cfwNativeStatusChanged=function', shStart);
  assert.ok(shStart !== -1 && shEnd > shStart, '未定位到 T5-03 分享消费区块');

  const snippet = mobileApp.slice(shStart, shEnd);

  let nativePendingShare = JSON.stringify({
    text: 'https://example.com/e2ee-note',
    files: [
      { fileRef: '../etc/passwd', name: 'evil.txt', mime: 'text/plain', size: 12 },
      { fileRef: 'shr_img_1', name: 'photo.jpg', mime: 'image/jpeg', size: 5 },
      { fileRef: 'shr_doc_2', name: 'report.pdf', mime: 'application/pdf', size: 4 }
    ],
    skippedCount: 1,
    ts: Date.now()
  });
  const nativeFileContents = {
    shr_img_1: Buffer.from('IMG_1').toString('base64'),
    shr_doc_2: Buffer.from('PDF2').toString('base64')
  };
  let clearCalls = 0;
  const openedModals = [];
  const openedChats = [];
  const filledDrafts = [];
  const queuedMessages = [];
  const addedFiles = [];
  const uploadedDriveFiles = [];
  const toasts = [];

  const sandbox = {
    Buffer,
    Blob,
    File: typeof File === 'function' ? File : undefined,
    Uint8Array,
    atob: b64 => Buffer.from(b64, 'base64').toString('binary'),
    document: { getElementById: () => null },
    window: {
      __CFW_F7_ACTIVE__: true,
      __cfwF7Modal: (type, payload) => openedModals.push({ type, payload }),
      __cfwSetComposerDraft: (wsId, chatId, text) => filledDrafts.push({ wsId, chatId, text }),
      MobileNet: {},
      CFWEngine: {
        openChatSession: id => {
          openedChats.push(id);
          sandbox.state.chatId = id;
        }
      },
      CfwNative: {
        consumePendingShare: () => {
          const out = nativePendingShare || '';
          nativePendingShare = '';
          return out;
        },
        readSharedFileBase64: ref => {
          const v = nativeFileContents[ref] || '';
          delete nativeFileContents[ref];
          return v;
        },
        clearPendingShareFiles: () => { clearCalls++; }
      }
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    API: 'https://relay.example.com',
    findMobileBlacklistedEntry: () => null,
    friend: id => sandbox.state.friends.find(f => f.id === id),
    normalizeMobileGroup: () => {},
    getGroupMeetingState: () => ({ muted: false, canSend: true }),
    getMobileGP: () => ({}),
    sendSealedGroupMessage: async () => {},
    uploadGroupDriveFile: async (gid, file) => {
      uploadedDriveFiles.push({ gid, name: file.name, type: file.type, size: file.size });
      return { ok: true };
    },
    hasActiveMod: mod => mod === 'cloud-drive',
    addLocalFile: file => {
      addedFiles.push({ chatId: sandbox.state.chatId, name: file.name, type: file.type, size: file.size });
    },
    currentMobileDisplayNick: () => 'Me',
    nowTime: () => '12:05',
    normalizeBurnSec: sec => Number(sec || 0),
    armBurnMessage: () => false,
    queueMobileMessage: (sessionId, fp, msg, payload) => queuedMessages.push({ sessionId, fp, msg, payload }),
    flushMobileOutbox: async () => {},
    persist: () => {},
    renderChat: () => {},
    setPage: () => {},
    closeModal: () => {},
    notifyF7: () => {},
    syncMobileKeepAliveStatus: () => {},
    showToast: (msg, isErr) => toasts.push({ msg, isErr: !!isErr }),
    mobT: k => k,
    state: {
      authenticated: false,
      accountChooserOpen: true,
      activeWsId: 'cloud:relay.example.com',
      chatId: null,
      me: { fp: 'MY_FP', name: 'Me' },
      friends: [
        { id: 'chat-1', fp: 'FP_1', real: true, group: false },
        { id: 'chat-grp', groupId: 'grp-1', group: true, name: '加密群' }
      ],
      sessions: {
        'chat-1': { unread: 0, messages: [] },
        'chat-grp': { unread: 0, messages: [] }
      },
      outbox: []
    },
    Array,
    JSON,
    String,
    Number,
    Date,
    Math,
    Object,
    Set
  };

  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // 1. 未登录或选号器未关时绝不提前消费原生队列
  assert.equal(sandbox.consumePendingMobileShare(), false);
  assert.ok(nativePendingShare.length > 0, '未登录前不应清空原生 pendingShare');

  // 2. 登录并关闭选号器后消费，且越权 fileRef 已被过滤
  sandbox.state.authenticated = true;
  sandbox.state.accountChooserOpen = false;
  assert.equal(sandbox.consumePendingMobileShare(), true);
  assert.equal(nativePendingShare, '');
  assert.equal(openedModals.length, 1);
  assert.equal(openedModals[0].type, 'share-target');
  assert.equal(openedModals[0].payload.share.files.length, 2, '越权路径 ../etc/passwd 必须被过滤');
  assert.deepEqual(Array.from(openedModals[0].payload.share.files, x => x.fileRef), ['shr_img_1', 'shr_doc_2']);

  // 3. 发送文本 + 多文件到 1v1 好友
  const sendRes = await sandbox.submitPendingShareToTarget('chat-1', { mode: 'send' });
  assert.equal(sendRes.ok, true);
  assert.equal(sendRes.sentText, true);
  assert.equal(sendRes.sentFiles, 2);
  assert.deepEqual(Array.from(openedChats), ['chat-1']);
  assert.equal(queuedMessages.length, 1);
  assert.equal(queuedMessages[0].payload.text, 'https://example.com/e2ee-note');
  assert.equal(addedFiles.length, 2);
  assert.equal(addedFiles[0].name, 'photo.jpg');
  assert.equal(addedFiles[0].type, 'image/jpeg');
  assert.equal(addedFiles[1].name, 'report.pdf');
  assert.equal(clearCalls, 1);

  // 4. 纯文本分享支持「填入输入框」草稿模式 + 取消清理临时文件
  nativePendingShare = JSON.stringify({ text: '草稿确认文本', files: [], skippedCount: 0, ts: Date.now() });
  assert.equal(sandbox.consumePendingMobileShare(), true);
  const draftRes = await sandbox.submitPendingShareToTarget('chat-1', { mode: 'draft' });
  assert.equal(draftRes.ok, true);
  assert.equal(draftRes.mode, 'draft');
  assert.equal(filledDrafts.length, 1);
  assert.equal(filledDrafts[0].text, '草稿确认文本');
  assert.equal(queuedMessages.length, 1, 'draft 模式不应自动发出消息');

  // 5. 群聊分享图片走加密云盘 + 取消分享触发 clearPendingShareFiles
  nativePendingShare = JSON.stringify({
    text: '',
    files: [{ fileRef: 'shr_img_grp', name: 'grp.png', mime: 'image/png', size: 3 }],
    skippedCount: 0,
    ts: Date.now()
  });
  nativeFileContents.shr_img_grp = Buffer.from('PNG').toString('base64');
  assert.equal(sandbox.consumePendingMobileShare(), true);
  const grpRes = await sandbox.submitPendingShareToTarget('chat-grp', { mode: 'send' });
  assert.equal(grpRes.ok, true);
  assert.equal(uploadedDriveFiles.length, 1);
  assert.equal(uploadedDriveFiles[0].gid, 'grp-1');
  assert.equal(uploadedDriveFiles[0].name, 'grp.png');

  nativePendingShare = JSON.stringify({ text: 'cancelled', files: [], skippedCount: 0, ts: Date.now() });
  sandbox.consumePendingMobileShare();
  sandbox.cancelPendingShare();
  assert.equal(sandbox.state.pendingShare, null);
  assert.ok(clearCalls >= 3);
});

/* ── T5-04-A AndroidManifest、零重型依赖与 MainActivity 原生应用锁契约 ── */
await gate('T5-04-A AndroidManifest、零重型依赖与 MainActivity 原生应用锁契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android\.permission\.USE_BIOMETRIC/, 'AndroidManifest 必须声明 USE_BIOMETRIC 权限');

  const gradle = read('android/app/build.gradle');
  assert.ok(!gradle.includes('androidx.biometric'), '严禁引入外部 androidx.biometric 重型依赖');
  assert.ok(!/dependencies\s*\{/.test(gradle), 'android/app/build.gradle 应保持零第三方依赖配置');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const lockHelper = read('android/app/src/main/java/com/chatforworld/mobile/AppLockHelper.java');
  requireAll(activity, [
    'public String getAppLockMode()',
    'public boolean setAppLockMode(String mode)',
    'public boolean isAppLockAvailable()',
    'public void lockAppNow()',
    '\\"appLockMode\\"',
    '\\"appLockAvailable\\"',
    'appLockOverlay'
  ], 'MainActivity.java');
  requireAll(lockHelper, [
    'PREF_APP_LOCK_MODE = "pref_app_lock_mode"',
    'DEVICE_CREDENTIAL_REQUEST',
    'BiometricPrompt',
    'BiometricManager',
    'KeyguardManager',
    'createConfirmDeviceCredentialIntent',
    'normalizeAppLockMode(',
    'getAppLockTimeoutMs(',
    'shouldEngageAppLock(',
    'appLockOverlay',
    'showBackgroundShield'
  ], 'AppLockHelper.java');
});

/* ── T5-04-B 应用锁超时判定、切后台防窥遮罩与保活通道不中断门禁 ── */
await gate('T5-04-B 应用锁超时判定、切后台防窥遮罩与保活通道不中断门禁', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const lockHelper = read('android/app/src/main/java/com/chatforworld/mobile/AppLockHelper.java');

  // 超时常量（0 / 1 分钟 / 5 分钟）与单调时钟
  requireAll(lockHelper, [
    'APP_LOCK_1M_MS = 60_000L',
    'APP_LOCK_5M_MS = 300_000L',
    'SystemClock.elapsedRealtime()',
    'overlay.setClickable(true)',
    'overlay.setFocusable(true)',
    'IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS',
    'showBackgroundShield = true'
  ], 'AppLockHelper.java');
  requireAll(activity, [
    'if (appLockHelper.isAppLocked()) {\n            moveTaskToBack(true);\n            return;\n        }'
  ], 'MainActivity.java');

  // 校验 onResume / onPause / onStop 中保活通道不被 appLocked 阻断
  const onResumeStart = activity.indexOf('protected void onResume()');
  const onPauseStart = activity.indexOf('protected void onPause()');
  const onStopStart = activity.indexOf('protected void onStop()');
  const onStopEnd = activity.indexOf('private void cancelPendingNetworkNotify()', onStopStart);
  assert.ok(onResumeStart !== -1 && onPauseStart > onResumeStart && onStopStart > onPauseStart && onStopEnd > onStopStart);

  const onResumeSrc = activity.slice(onResumeStart, onPauseStart);
  const onPauseSrc = activity.slice(onPauseStart, onStopStart);
  const onStopSrc = activity.slice(onStopStart, onStopEnd);

  assert.ok(onResumeSrc.includes('TRANSPORT_MANAGER.ensureConnectedOrHeartbeat(false)'), 'onResume 必须持续驱动原生 WebSocket');
  assert.ok(!/if\s*\(\s*!.*isAppLocked[^)]*\)\s*\{[\s\S]*ensureConnectedOrHeartbeat/.test(onResumeSrc), '严禁在应用锁定时阻断原生保活重连');
  assert.ok(onPauseSrc.includes('TRANSPORT_MANAGER.heartbeatAll()'), 'onPause 必须维持原生心跳');
  assert.ok(onPauseSrc.includes('appLockHelper.handlePause('), 'onPause 必须委派切后台隐私遮罩');
  assert.ok(onStopSrc.includes('KeepAliveService.scheduleBackgroundAlarm(this)'), 'onStop 必须保留后台保活定时唤醒');
  assert.ok(!lockHelper.includes('KeepAliveService.stop') && !lockHelper.includes('TRANSPORT_MANAGER.closeAll'),
    'AppLockHelper 内严禁停止 KeepAliveService 或关闭原生连接');
  assert.ok(!onPauseSrc.includes('KeepAliveService.stop') && !onStopSrc.includes('KeepAliveService.stop'),
    'onPause/onStop 严禁停止 KeepAliveService');
});

/* ── T5-04-C 移动端应用锁设置 UI 与桥接契约 ── */
await gate('T5-04-C 移动端应用锁设置 UI 与桥接契约', async () => {
  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  requireAll(modals, [
    'supportsAppLock',
    'appLockMode',
    'appLockOptions',
    'setAppLock',
    'set-app-lock-',
    '生物识别 / 凭据应用锁'
  ], 'ModalsLayer.vue');

  const mobileApp = read('mobile/app.js');
  requireAll(mobileApp, [
    'APP_LOCK_MODE_KEY',
    'normalizeMobileAppLockMode',
    'getMobileAppLockMode',
    'setMobileAppLockMode',
    'isMobileAppLockAvailable'
  ], 'mobile/app.js');
});

/* ── T5-04-D VM 沙箱实测移动端应用锁偏好同步、边界规范化与失败回滚 ── */
await gate('T5-04-D VM 沙箱实测应用锁偏好同步、边界规范化与原生拒绝回滚', async () => {
  const mobileApp = read('mobile/app.js');
  const lockStart = mobileApp.indexOf("const APP_LOCK_MODE_KEY='cfw-mobile-app-lock-mode';");
  const lockEnd = mobileApp.indexOf('function nativeMobileBridge()', lockStart);
  assert.ok(lockStart !== -1 && lockEnd > lockStart, '未定位到 APP_LOCK_MODE_KEY 区块');

  const snippet = mobileApp.slice(lockStart, lockEnd);
  const store = new Map();
  let nativeLockMode = 'off';
  let nativeLockAvailable = true;

  const sandbox = {
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v))
    },
    window: {
      CfwNative: {
        getAppLockMode: () => nativeLockMode,
        setAppLockMode: m => {
          if (m !== 'off' && !nativeLockAvailable) return false;
          nativeLockMode = m;
          return true;
        },
        isAppLockAvailable: () => nativeLockAvailable
      }
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    String
  };

  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  assert.equal(sandbox.getMobileAppLockMode(), 'off');
  assert.equal(sandbox.isMobileAppLockAvailable(), true);
  assert.equal(sandbox.normalizeMobileAppLockMode('IMMEDIATE'), 'immediate');
  assert.equal(sandbox.normalizeMobileAppLockMode('60s'), '1m');
  assert.equal(sandbox.normalizeMobileAppLockMode('300'), '5m');
  assert.equal(sandbox.normalizeMobileAppLockMode('unknown'), 'off');

  assert.equal(sandbox.setMobileAppLockMode('1m'), true);
  assert.equal(nativeLockMode, '1m');
  assert.equal(sandbox.getMobileAppLockMode(), '1m');
  assert.equal(store.get('cfw-mobile-app-lock-mode'), '1m');

  assert.equal(sandbox.setMobileAppLockMode('immediate'), true);
  assert.equal(nativeLockMode, 'immediate');

  // 模拟系统未设置锁屏密码/生物识别时原生拒绝开启：必须回滚 localStorage 与当前状态
  assert.equal(sandbox.setMobileAppLockMode('off'), true);
  nativeLockAvailable = false;
  assert.equal(sandbox.setMobileAppLockMode('5m'), false);
  assert.equal(nativeLockMode, 'off');
  assert.equal(store.get('cfw-mobile-app-lock-mode'), 'off');
  assert.equal(sandbox.isMobileAppLockAvailable(), false);
});

/* ── T5-05-A Android 桌面未读角标同步与通知分组汇总契约 ── */
await gate('T5-05-A Android 桌面未读角标同步与通知分组汇总契约', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  const notifHelper = read('android/app/src/main/java/com/chatforworld/mobile/NotificationBridgeHelper.java');
  requireAll(activity, [
    'public boolean setUnreadBadgeCount(int count)',
    'public int getUnreadBadgeCount()',
    '\\"unreadBadgeCount\\"'
  ], 'MainActivity.java');
  requireAll(notifHelper, [
    'CHANNEL_BADGE = "cfw_badge_v1"',
    'MSG_NOTIFY_GROUP = "cfw_msg_group"',
    'PREF_UNREAD_BADGE_COUNT = "pref_unread_badge_count"',
    'MSG_SUMMARY_NOTIFY_ID = 2998',
    'syncUnreadBadgeCount(',
    'syncUnreadBadgeNotifications(',
    'badgeCh.setShowBadge(true)',
    'setGroupSummary(true)',
    'Notification.GROUP_ALERT_CHILDREN',
    '.setNumber(effectiveBadge)'
  ], 'NotificationBridgeHelper.java');

  const keepAlive = read('android/app/src/main/java/com/chatforworld/mobile/KeepAliveService.java');
  requireAll(keepAlive, [
    'public static void setUnreadCount(Context context, int count)',
    'builder.setNumber(currentUnreadCount)'
  ], 'KeepAliveService.java');
});

/* ── T5-05-B Android WindowInsets (Type.ime) 监听与动画帧同步契约 ── */
await gate('T5-05-B Android WindowInsets (Type.ime) 监听与动画帧同步契约', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'installImeInsetsObserver()',
    'dispatchImeInsetsFromDecor(',
    'WindowInsets.Type.ime()',
    'WindowInsets.Type.navigationBars()',
    'WindowInsetsAnimation.Callback',
    'DISPATCH_MODE_CONTINUE_ON_SUBTREE',
    'window.__cfwNativeImeInsets',
    '--cfw-ime-height',
    '--cfw-ime-offset',
    'cfw-ime-open',
    'cfw-ime-animating'
  ], 'MainActivity.java');
});

/* ── T5-05-C 移动端角标同步、--cfw-ime-height CSS 与表情/键盘平滑衔接契约 ── */
await gate('T5-05-C 移动端角标同步与软键盘高度平滑衔接契约', async () => {
  const mobileApp = read('mobile/app.js');
  requireAll(mobileApp, [
    'function syncMobileUnreadBadge(',
    'bridge.setUnreadBadgeCount(',
    'window.__cfwNativeImeInsets=function(',
    '--cfw-ime-height',
    '--cfw-ime-offset',
    '--cfw-ime-last-height',
    'cfw-ime-open',
    'cfw-ime-animating',
    "new CustomEvent('cfw:ime'"
  ], 'mobile/app.js');

  const themeCss = read('mobile-ui/src/styles/theme.css');
  requireAll(themeCss, [
    '--cfw-ime-height: 0px;',
    '--cfw-ime-offset: 0px;',
    'html.cfw-ime-open .cfw-composer',
    'html.cfw-ime-animating .cfw-composer',
    'var(--cfw-ime-offset, 0px)',
    'var(--cfw-ime-height, 0px)',
    'var(--cfw-ime-last-height, 286px)'
  ], 'mobile-ui/src/styles/theme.css');

  const chatPane = read('mobile-ui/src/components/ChatDetailPane.vue');
  requireAll(chatPane, [
    'onComposerTap',
    'onComposerFocus',
    'onImeInsetsChange',
    'armStickBottomForLayout',
    "window.addEventListener('cfw:ime', onImeInsetsChange)"
  ], 'ChatDetailPane.vue');
});

/* ── T5-05-D VM 沙箱实测未读角标去重同步与 IME CSS 变量状态机 ── */
await gate('T5-05-D VM 沙箱实测未读角标去重同步与 IME CSS 变量状态机', async () => {
  const mobileApp = read('mobile/app.js');

  const badgeStart = mobileApp.indexOf('function totalMobileUnreadCount(){');
  const badgeEnd = mobileApp.indexOf('function getMobileBootstrappedAccounts(){', badgeStart);
  assert.ok(badgeStart !== -1 && badgeEnd > badgeStart, '未定位到 totalMobileUnreadCount / syncMobileUnreadBadge 区块');

  const imeStart = mobileApp.indexOf('let _lastImeInsetsState={height:0,offset:0,visible:false,animating:false};');
  const imeEnd = mobileApp.indexOf('(function initMobileVisualViewportImeFallback()', imeStart);
  assert.ok(imeStart !== -1 && imeEnd > imeStart, '未定位到 __cfwNativeImeInsets 区块');

  const snippet = [
    mobileApp.slice(badgeStart, badgeEnd),
    mobileApp.slice(imeStart, imeEnd)
  ].join('\n');

  const badgeCalls = [];
  const cssVars = new Map();
  const classSet = new Set();
  const dispatchedEvents = [];
  const workspaces = {
    local: { id: 'local', sessions: { c1: { unread: 2 }, c2: { unread: 1 } } },
    'cloud:relay.example.com': { id: 'cloud:relay.example.com', sessions: { c3: { unread: 4 } } }
  };

  function CustomEventPolyfill(type, init) {
    this.type = type;
    this.detail = init && init.detail ? init.detail : null;
  }

  const sandbox = {
    state: { authenticated: true, sessions: workspaces.local.sessions },
    ensureMobileWorkspaces: () => workspaces,
    window: {
      CfwNative: {
        setUnreadBadgeCount: n => { badgeCalls.push(n); return true; }
      },
      dispatchEvent: ev => dispatchedEvents.push(ev)
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    document: {
      documentElement: {
        style: {
          setProperty: (k, v) => cssVars.set(k, v)
        },
        classList: {
          toggle: (cls, force) => {
            if (force) classSet.add(cls);
            else classSet.delete(cls);
          }
        }
      }
    },
    CustomEvent: CustomEventPolyfill,
    Object,
    Number,
    Math
  };

  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // 1. 跨工作区未读总数聚合与去重同步
  assert.equal(sandbox.syncMobileUnreadBadge(), 7);
  assert.deepEqual(Array.from(badgeCalls), [7]);
  assert.equal(sandbox.syncMobileUnreadBadge(), 7, '相同未读数不应重复跨 JNI 调用');
  assert.deepEqual(Array.from(badgeCalls), [7]);

  workspaces.local.sessions.c1.unread = 0;
  assert.equal(sandbox.syncMobileUnreadBadge(), 5);
  assert.deepEqual(Array.from(badgeCalls), [7, 5]);

  sandbox.state.authenticated = false;
  assert.equal(sandbox.syncMobileUnreadBadge(), 0, '退出登录必须立即清零桌面角标');
  assert.deepEqual(Array.from(badgeCalls), [7, 5, 0]);

  // 2. IME WindowInsets CSS 变量同步与边界裁剪
  sandbox.window.__cfwNativeImeInsets(296, 12, true, true);
  assert.equal(cssVars.get('--cfw-ime-height'), '296px');
  assert.equal(cssVars.get('--cfw-ime-offset'), '12px');
  assert.equal(cssVars.get('--cfw-ime-last-height'), '296px');
  assert.equal(classSet.has('cfw-ime-open'), true);
  assert.equal(classSet.has('cfw-ime-animating'), true);
  assert.equal(dispatchedEvents.length, 1);
  assert.equal(dispatchedEvents[0].type, 'cfw:ime');
  assert.equal(dispatchedEvents[0].detail.height, 296);

  // 3. 键盘收起保留 --cfw-ime-last-height 供表情面板等高衔接
  sandbox.window.__cfwNativeImeInsets(0, 0, false, false);
  assert.equal(cssVars.get('--cfw-ime-height'), '0px');
  assert.equal(cssVars.get('--cfw-ime-offset'), '0px');
  assert.equal(cssVars.get('--cfw-ime-last-height'), '296px');
  assert.equal(classSet.has('cfw-ime-open'), false);
  assert.equal(classSet.has('cfw-ime-animating'), false);

  // 4. 负值与超大异常值裁剪保护
  sandbox.window.__cfwNativeImeInsets(-40, 9999, false, false);
  assert.equal(cssVars.get('--cfw-ime-height'), '0px');
  assert.equal(cssVars.get('--cfw-ime-offset'), '1200px');
  sandbox.window.__cfwNativeImeInsets(5000, 0, true, false);
  assert.equal(cssVars.get('--cfw-ime-height'), '1200px');
  assert.equal(cssVars.get('--cfw-ime-last-height'), '420px');
});

/* ── T5-08-A Android UnifiedPushReceiver, Manifest & JSBridge 契约 ── */
await gate('T5-08-A Android UnifiedPushReceiver、Manifest 与 JSBridge 契约', async () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /<queries>[\s\S]*?org\.unifiedpush\.android\.distributor\.REGISTER[\s\S]*?<\/queries>/, 'Manifest 必须声明 <queries> 以便 Android 11+ 发现分发器');
  assert.match(manifest, /<receiver[\s\S]*?android:name="\.UnifiedPushReceiver"[\s\S]*?android:exported="true"/, 'Manifest 必须注册 exported="true" 的 UnifiedPushReceiver');
  for (const act of [
    'org.unifiedpush.android.connector.MESSAGE',
    'org.unifiedpush.android.connector.NEW_ENDPOINT',
    'org.unifiedpush.android.connector.REGISTRATION_FAILED',
    'org.unifiedpush.android.connector.UNREGISTERED'
  ]) {
    assert.ok(manifest.includes(act), `Manifest UnifiedPushReceiver 缺少 action: ${act}`);
  }

  const receiver = read('android/app/src/main/java/com/chatforworld/mobile/UnifiedPushReceiver.java');
  requireAll(receiver, [
    'extends BroadcastReceiver',
    'PREF_ENABLED = "pref_unified_push_enabled"',
    'getBoolean(PREF_ENABLED, false)',
    'ACTION_DISTRIBUTOR_REGISTER',
    'ACTION_DISTRIBUTOR_UNREGISTER',
    'isValidHttpsEndpoint',
    'KeepAliveService.start(',
    'MainActivity.getTransportManager().ensureConnectedOrHeartbeat(true)',
    'MainActivity.onUnifiedPushWake()',
    'MainActivity.onUnifiedPushEndpointUpdated('
  ], 'UnifiedPushReceiver.java');

  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'public String getUnifiedPushStatusJson()',
    'public boolean setUnifiedPushEnabled(boolean enabled, String distributorPkg)',
    'public String getUnifiedPushEndpoint()',
    'window.__cfwNativeUnifiedPushEndpoint',
    'window.__cfwNativeUnifiedPushWake',
    'unifiedPushEnabled'
  ], 'MainActivity.java');
});

/* ── T5-08-B 移动端 UnifiedPush UI 与 VM 沙箱实测 ── */
await gate('T5-08-B 移动端 UnifiedPush UI 开关与 VM 沙箱实测', async () => {
  const modals = read('mobile-ui/src/components/ModalsLayer.vue');
  requireAll(modals, [
    'supportsUnifiedPush',
    'unifiedPushStatus',
    'toggle-unified-push',
    'toggleUnifiedPush',
    '默认关闭',
    '{"t":"wake"}'
  ], 'ModalsLayer.vue');

  const mobileApp = read('mobile/app.js');
  const startFn = mobileApp.indexOf('let _lastUnifiedPushSyncedSig=\'\';');
  const endFn = mobileApp.indexOf('function nativeMobileBridge(){', startFn);
  assert.ok(startFn !== -1 && endFn > startFn, '未定位到 mobile/app.js UnifiedPush 区块');
  const hookStart = mobileApp.indexOf('window.__cfwNativeUnifiedPushEndpoint=function(');
  const hookEnd = mobileApp.indexOf('let _lastImeInsetsState=', hookStart);
  assert.ok(hookStart !== -1 && hookEnd > hookStart, '未定位到 mobile/app.js UnifiedPush 回调区块');

  const snippet = [
    mobileApp.slice(startFn, endFn),
    mobileApp.slice(hookStart, hookEnd)
  ].join('\n');

  let nativeEnabled = false;
  let nativeEndpoint = '';
  const posted = [];
  let bgTicks = 0;
  let pulls = 0;
  let keepAliveSyncs = 0;
  const f7Events = [];

  const sandbox = {
    API: 'https://relay.example.com',
    state: { authenticated: true, activeWsId: 'cloud:relay.example.com', me: { code: '1000001', deviceId: 'android:up-dev-01' } },
    window: {
      CfwNative: {
        getUnifiedPushStatusJson: () => JSON.stringify({
          supported: true,
          enabled: nativeEnabled,
          distributor: 'io.heckel.ntfy',
          distributors: [{ pkg: 'io.heckel.ntfy', label: 'ntfy' }],
          endpoint: nativeEndpoint,
          hasEndpoint: !!(nativeEnabled && nativeEndpoint),
          error: '',
          hasToken: nativeEnabled
        }),
        setUnifiedPushEnabled: (enabled, pkg) => {
          nativeEnabled = !!enabled;
          if (!nativeEnabled) nativeEndpoint = '';
          return true;
        }
      },
      MobileNet: { backgroundTick: () => { bgTicks++; } },
      MobilePlugins: { pullOfflineMailbox: async () => { pulls++; } }
    },
    nativeMobileBridge: () => sandbox.window.CfwNative,
    notifyF7: ev => f7Events.push(ev),
    syncAllActiveGroupLedgers: async () => {},
    syncMobileKeepAliveStatus: () => { keepAliveSyncs++; },
    mobFetch: async (url, opts) => {
      posted.push({ url, body: JSON.parse(opts.body) });
      return { ok: true, status: 200, json: async () => ({ ok: true, enabled: !!JSON.parse(opts.body).endpoint }) };
    },
    Promise,
    JSON,
    String,
    Array,
    Boolean,
    Object
  };
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox);

  // 1. 默认关闭
  assert.equal(sandbox.getMobileUnifiedPushStatus().enabled, false);
  // 2. 开启并收到 NEW_ENDPOINT -> 自动向服务端登记
  assert.equal(sandbox.setMobileUnifiedPushEnabled(true, 'io.heckel.ntfy'), true);
  nativeEndpoint = 'https://ntfy.sh/up_test_token_123';
  sandbox.window.__cfwNativeUnifiedPushEndpoint(nativeEndpoint);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, 'https://relay.example.com/registry/push-wake');
  assert.deepEqual(posted[0].body, { code: '1000001', deviceId: 'android:up-dev-01', endpoint: 'https://ntfy.sh/up_test_token_123' });

  // 3. 收到原生唤醒信号 -> 拉起保活与拉取离线信箱
  sandbox.window.__cfwNativeUnifiedPushWake();
  assert.equal(bgTicks, 1);
  assert.equal(pulls, 1);
  assert.equal(keepAliveSyncs, 1);

  // 4. 关闭 -> 同步清空服务端 endpoint
  assert.equal(sandbox.setMobileUnifiedPushEnabled(false, ''), true);
  await new Promise(r => setTimeout(r, 10));
  assert.equal(posted.length, 2);
  assert.equal(posted[1].body.endpoint, '');
});

/* ── T5-08-C 服务端 /registry/push-wake 鉴权与严格 SSRF 拦截 ── */
await gate('T5-08-C 服务端 /registry/push-wake 鉴权、设备槽位隔离与 SSRF 拦截', async () => {
  const SESSION_SECRET = 'up-test-session-secret-32bytes-ok';
  const ADMIN_TOKEN = 'up-test-admin-token';
  const api = apiFor('https://up.test');
  const calls = [];
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOKEN,
    SESSION_SECRET,
    CFW_ENV: 'dev',
    CFW_PLUGINS: 'offline-mailbox'
  };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);

  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const fp = 'AA:BB:CC:DD:EE:FF:00:11';
  const devA = 'android:up-device-aaa111';
  const devB = 'android:up-device-bbb222';

  const regRes = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp,
    pub: { x25519: pubJwk.x },
    deviceId: devA,
    platform: 'android',
    deviceLabel: 'Phone A'
  }, { 'cf-connecting-ip': '198.51.100.11' }), env));
  assert.equal(regRes.body.ok, true);
  const code = regRes.body.code;

  // 注册第二台设备 devB
  await worker.fetch(api('/registry/identity', 'POST', {
    code, fp, deviceId: devB, platform: 'android', deviceLabel: 'Phone B'
  }, { 'cf-connecting-ip': '198.51.100.12' }), env);

  // 未登录拒绝 401
  const unauth = await out(await worker.fetch(api('/registry/push-wake', 'POST', {
    code, deviceId: devA, endpoint: 'https://ntfy.sh/test-topic'
  }, { 'cf-connecting-ip': '198.51.100.13' }), env));
  assert.equal(unauth.status, 401);

  // 外部探测 /registry/push-wake-targets 必须 404
  const probeTargets = await worker.fetch(api(`/registry/push-wake-targets?code=${encodeURIComponent(code)}`, 'GET', undefined, {
    'cf-connecting-ip': '198.51.100.14'
  }), env);
  assert.equal(probeTargets.status, 404);

  // 签发 devA 的 session token
  const ch = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', {
    code, deviceId: devA
  }, { 'cf-connecting-ip': '198.51.100.15' }), env));
  const shared = await deriveSharedKeyBytes(kp.privateKey.export({ format: 'jwk' }), ch.body.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.body.challengeId, code, deviceId: devA, nonce: ch.body.nonce
  });
  const ver = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code, challengeId: ch.body.challengeId, deviceId: devA, proof
  }, { 'cf-connecting-ip': '198.51.100.16' }), env));
  assert.equal(ver.status, 200);
  const tokenA = ver.body.token;

  // devA 不能篡改 devB 的唤醒端点
  const crossDev = await out(await worker.fetch(api('/registry/push-wake', 'POST', {
    code, deviceId: devB, endpoint: 'https://ntfy.sh/test-topic'
  }, { authorization: `Bearer ${tokenA}`, 'cf-connecting-ip': '198.51.100.17' }), env));
  assert.equal(crossDev.status, 403);

  // SSRF 与非 HTTPS 拦截矩阵
  const badUrls = [
    'http://ntfy.sh/insecure',
    'https://127.0.0.1/wake',
    'https://10.0.0.1/wake',
    'https://172.16.0.5/wake',
    'https://192.168.1.10/wake',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.64.0.1/wake',
    'https://[::1]/wake',
    'https://[::ffff:127.0.0.1]/wake',
    'https://[fc00::1]/wake',
    'https://[fe80::1]/wake',
    'https://localhost/wake',
    'https://redis.internal/wake',
    'https://127.0.0.1.nip.io/wake',
    'https://user:pass@ntfy.sh/wake'
  ];
  for (const bad of badUrls) {
    const check = validatePushWakeEndpoint(bad);
    assert.equal(check.ok, false, `validatePushWakeEndpoint 必须拦截: ${bad}`);
    const res = await out(await worker.fetch(api('/registry/push-wake', 'POST', {
      code, deviceId: devA, endpoint: bad
    }, { authorization: `Bearer ${tokenA}`, 'cf-connecting-ip': '198.51.100.18' }), env));
    assert.equal(res.status, 400, `POST /registry/push-wake 必须拒绝: ${bad}`);
  }

  // 合法公网 HTTPS endpoint 登记成功，且 /registry/devices 不外泄原始 URL
  const goodRes = await out(await worker.fetch(api('/registry/push-wake', 'POST', {
    code, deviceId: devA, endpoint: 'https://ntfy.sh/cfw_wake_secret_abc'
  }, { authorization: `Bearer ${tokenA}`, 'cf-connecting-ip': '198.51.100.19' }), env));
  assert.equal(goodRes.status, 200);
  assert.equal(goodRes.body.enabled, true);

  const devs = await out(await worker.fetch(api(`/registry/devices?code=${encodeURIComponent(code)}`, 'GET', undefined, {
    authorization: `Bearer ${tokenA}`, 'cf-connecting-ip': '198.51.100.20'
  }), env));
  assert.equal(devs.status, 200);
  const devARec = devs.body.devices.find(d => d.id === devA);
  assert.equal(devARec.pushWakeEnabled, true);
  assert.equal(JSON.stringify(devs.body).includes('cfw_wake_secret_abc'), false, 'devices 响应绝不可泄露唤醒能力 URL');
});

/* ── T5-08-D UnifiedPush 离线零明文唤醒、15s 频控与跨端路径 ── */
await gate('T5-08-D UnifiedPush 离线唤醒载荷零明文({"t":"wake"})、redirect:manual 与 15s 频控', async () => {
  const SESSION_SECRET = 'up-dispatch-secret-32bytes-ok-1';
  const ADMIN_TOKEN = 'up-dispatch-admin-token';
  const api = apiFor('https://up-dispatch.test');
  const calls = [];
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOKEN,
    SESSION_SECRET,
    CFW_ENV: 'dev',
    CFW_PLUGINS: 'offline-mailbox'
  };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);

  const kpBob = crypto.generateKeyPairSync('x25519');
  const fpBob = '11:22:33:44:55:66:77:88';
  const devBob = 'android:bob-phone-001';
  const regBob = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp: fpBob,
    pub: { x25519: kpBob.publicKey.export({ format: 'jwk' }).x },
    deviceId: devBob,
    platform: 'android'
  }, { 'cf-connecting-ip': '198.51.100.31' }), env));
  const bobCode = regBob.body.code;

  const chBob = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', {
    code: bobCode, deviceId: devBob
  }, { 'cf-connecting-ip': '198.51.100.32' }), env));
  const sharedBob = await deriveSharedKeyBytes(kpBob.privateKey.export({ format: 'jwk' }), chBob.body.serverEphemPub);
  const proofBob = await computeAuthProof(sharedBob, {
    challengeId: chBob.body.challengeId, code: bobCode, deviceId: devBob, nonce: chBob.body.nonce
  });
  const verBob = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code: bobCode, challengeId: chBob.body.challengeId, deviceId: devBob, proof: proofBob
  }, { 'cf-connecting-ip': '198.51.100.33' }), env));
  const bobToken = verBob.body.token;

  const setWake = await out(await worker.fetch(api('/registry/push-wake', 'POST', {
    code: bobCode, deviceId: devBob, endpoint: 'https://push.sunup.example/up/bob-topic-xyz'
  }, { authorization: `Bearer ${bobToken}`, 'cf-connecting-ip': '198.51.100.34' }), env));
  assert.equal(setWake.status, 200);

  // 1. 单元测试 dispatchUnifiedPushWake：严格 {"t":"wake"}、redirect:'manual' 与 15s 频控
  const sentReqs = [];
  const rateMap = new Map();
  const fakeFetch = async (url, init) => {
    sentReqs.push({ url, init });
    return { ok: true, status: 200 };
  };

  const t0 = 1_700_000_000_000;
  const r1 = await dispatchUnifiedPushWake(env, { targetCode: bobCode, fetchImpl: fakeFetch, rateMap, now: t0 });
  assert.equal(r1.sent, 1);
  assert.equal(sentReqs.length, 1);
  assert.equal(sentReqs[0].url, 'https://push.sunup.example/up/bob-topic-xyz');
  assert.equal(sentReqs[0].init.method, 'POST');
  assert.equal(sentReqs[0].init.redirect, 'manual', '必须禁用 HTTP 重定向防止 SSRF 跳转绕过');
  assert.equal(sentReqs[0].init.body, '{"t":"wake"}', '唤醒载荷必须严格仅含 {"t":"wake"}，零明文与零元数据');

  // 5 秒后再次唤醒 -> 必须被 15 秒频控拦截
  const r2 = await dispatchUnifiedPushWake(env, { targetCode: bobCode, fetchImpl: fakeFetch, rateMap, now: t0 + 5000 });
  assert.equal(r2.sent, 0);
  assert.equal(r2.rateLimited, 1);
  assert.equal(sentReqs.length, 1);

  // 15 秒后 -> 允许再次唤醒
  const r3 = await dispatchUnifiedPushWake(env, { targetCode: bobCode, fetchImpl: fakeFetch, rateMap, now: t0 + 15001 });
  assert.equal(r3.sent, 1);
  assert.equal(sentReqs.length, 2);

  // 2. 端到端通过 worker.fetch 发送离线信令 (/signal/send) 与暂存密文 (/plugins/offline-mailbox/deposit)
  const kpAlice = crypto.generateKeyPairSync('x25519');
  const fpAlice = '22:33:44:55:66:77:88:99';
  const devAlice = 'android:alice-phone-001';
  const regAlice = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp: fpAlice,
    pub: { x25519: kpAlice.publicKey.export({ format: 'jwk' }).x },
    deviceId: devAlice,
    platform: 'android'
  }, { 'cf-connecting-ip': '198.51.100.35' }), env));
  const aliceCode = regAlice.body.code;
  const chAlice = await out(await worker.fetch(api('/registry/auth/challenge', 'POST', {
    code: aliceCode, deviceId: devAlice
  }, { 'cf-connecting-ip': '198.51.100.36' }), env));
  const sharedAlice = await deriveSharedKeyBytes(kpAlice.privateKey.export({ format: 'jwk' }), chAlice.body.serverEphemPub);
  const proofAlice = await computeAuthProof(sharedAlice, {
    challengeId: chAlice.body.challengeId, code: aliceCode, deviceId: devAlice, nonce: chAlice.body.nonce
  });
  const verAlice = await out(await worker.fetch(api('/registry/auth/verify', 'POST', {
    code: aliceCode, challengeId: chAlice.body.challengeId, deviceId: devAlice, proof: proofAlice
  }, { 'cf-connecting-ip': '198.51.100.37' }), env));
  const aliceToken = verAlice.body.token;

  const origFetch = globalThis.fetch;
  const liveWakeCalls = [];
  const bgPromises = [];
  const ctx = { waitUntil: p => bgPromises.push(p) };
  globalThis.fetch = async (url, init) => {
    liveWakeCalls.push({ url: String(url), body: init && init.body, redirect: init && init.redirect });
    return new Response('ok', { status: 200 });
  };
  try {
    // 临时信号 typing 绝不触发唤醒
    await worker.fetch(api('/signal/send', 'POST', {
      to: bobCode, from: fpAlice, fromDeviceId: devAlice, data: { t: 'typing' }
    }, { authorization: `Bearer ${aliceToken}`, 'cf-connecting-ip': '198.51.100.38' }), env, ctx);
    await Promise.all(bgPromises.splice(0));
    assert.equal(liveWakeCalls.length, 0, 'typing 临时信令不得触发 UnifiedPush 唤醒');

    // 离线可靠加密控制帧进入 SignalDO 暂存盒 -> 触发 1 次 {"t":"wake"}
    const sigRes = await out(await worker.fetch(api('/signal/send', 'POST', {
      to: bobCode, from: fpAlice, fromDeviceId: devAlice, data: { t: 'ctl', env: { ct: 'SECRET_CIPHERTEXT' } }
    }, { authorization: `Bearer ${aliceToken}`, 'cf-connecting-ip': '198.51.100.39' }), env, ctx));
    assert.equal(sigRes.status, 200);
    assert.equal(sigRes.body.delivered, false);
    assert.equal(sigRes.body.stashed, true);
    await Promise.all(bgPromises.splice(0));
    assert.equal(liveWakeCalls.length, 1);
    assert.equal(liveWakeCalls[0].url, 'https://push.sunup.example/up/bob-topic-xyz');
    assert.equal(liveWakeCalls[0].body, '{"t":"wake"}');
    assert.equal(liveWakeCalls[0].redirect, 'manual');

    // 紧接着通过 offline-mailbox 投递密文 -> 受 15 秒频控保护不重复发唤醒风暴
    const mbRes = await out(await worker.fetch(api('/plugins/offline-mailbox/deposit', 'POST', {
      toCode: bobCode, cipher: 'ENCRYPTED_BLOB_ONLY', iv: '123456'
    }, { authorization: `Bearer ${aliceToken}`, 'cf-connecting-ip': '198.51.100.40' }), env, ctx));
    assert.equal(mbRes.status, 200);
    await Promise.all(bgPromises.splice(0));
    assert.equal(liveWakeCalls.length, 1, '15 秒窗口内不得因连发/跨通道重复推送唤醒风暴');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 清空 endpoint 后不再发送任何唤醒请求
  await worker.fetch(api('/registry/push-wake', 'POST', {
    code: bobCode, deviceId: devBob, endpoint: ''
  }, { authorization: `Bearer ${bobToken}`, 'cf-connecting-ip': '198.51.100.41' }), env);
  const rAfterClear = await dispatchUnifiedPushWake(env, {
    targetCode: bobCode, fetchImpl: fakeFetch, rateMap: new Map(), now: t0 + 60000
  });
  assert.equal(rAfterClear.sent, 0);
});

const failed = gates.filter(g => !g.ok);
console.log(`\nandroid-system-integration: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
