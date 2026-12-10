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

/* ── T5-03-B MainActivity 分享解析、content:// 强校验与共享目录隔离契约 ── */
await gate('T5-03-B MainActivity content:// 强校验、OOM 限流与零路径泄露契约', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');
  requireAll(activity, [
    'SHARED_IN_DIR_NAME = "shared_in"',
    'MAX_SHARED_FILES = 9',
    'MAX_SHARED_FILE_BYTES',
    'MAX_SHARED_BATCH_BYTES',
    'isAllowedShareContentUri(',
    'ContentResolver.SCHEME_CONTENT',
    'isValidShareRef(',
    'getCanonicalPath()',
    'parseShareIntent(',
    'public String consumePendingShare()',
    'public String readSharedFileBase64(String fileRef)',
    'public void clearPendingShareFiles()',
    'window.__cfwNativeSharePending'
  ], 'MainActivity.java');

  // 严禁在日志打印分享文本或文件名
  assert.ok(!/Log\.[a-z]\([^)]*(?:sharedText|rawDisplayName|safeName|fileRef)/.test(activity),
    'MainActivity 严禁在日志输出系统分享明文或文件路径');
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
  requireAll(activity, [
    'PREF_APP_LOCK_MODE = "pref_app_lock_mode"',
    'DEVICE_CREDENTIAL_REQUEST',
    'BiometricPrompt',
    'BiometricManager',
    'KeyguardManager',
    'createConfirmDeviceCredentialIntent',
    'normalizeAppLockMode(',
    'getAppLockTimeoutMs(',
    'shouldEngageAppLock(',
    'public String getAppLockMode()',
    'public boolean setAppLockMode(String mode)',
    'public boolean isAppLockAvailable()',
    'public void lockAppNow()',
    '\\"appLockMode\\"',
    '\\"appLockAvailable\\"',
    'appLockOverlay',
    'showBackgroundShield'
  ], 'MainActivity.java');
});

/* ── T5-04-B 应用锁超时判定、切后台防窥遮罩与保活通道不中断门禁 ── */
await gate('T5-04-B 应用锁超时判定、切后台防窥遮罩与保活通道不中断门禁', async () => {
  const activity = read('android/app/src/main/java/com/chatforworld/mobile/MainActivity.java');

  // 超时常量（0 / 1 分钟 / 5 分钟）与单调时钟
  requireAll(activity, [
    'APP_LOCK_1M_MS = 60_000L',
    'APP_LOCK_5M_MS = 300_000L',
    'SystemClock.elapsedRealtime()',
    'overlay.setClickable(true)',
    'overlay.setFocusable(true)',
    'IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS',
    'if (appLocked) {\n            moveTaskToBack(true);\n            return;\n        }'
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
  assert.ok(!/if\s*\(\s*!appLocked[^)]*\)\s*\{[\s\S]*ensureConnectedOrHeartbeat/.test(onResumeSrc), '严禁在应用锁定时阻断原生保活重连');
  assert.ok(onPauseSrc.includes('TRANSPORT_MANAGER.heartbeatAll()'), 'onPause 必须维持原生心跳');
  assert.ok(onPauseSrc.includes('showBackgroundShield = true'), 'onPause 必须立即叠加切后台隐私遮罩');
  assert.ok(onStopSrc.includes('KeepAliveService.scheduleBackgroundAlarm(this)'), 'onStop 必须保留后台保活定时唤醒');
  const lockMethodsStart = activity.indexOf('private void setAppLockedState(');
  const lockMethodsEnd = activity.indexOf('private static boolean isCfwDeepLink(', lockMethodsStart);
  assert.ok(lockMethodsStart !== -1 && lockMethodsEnd > lockMethodsStart);
  const lockMethodsSrc = activity.slice(lockMethodsStart, lockMethodsEnd);
  assert.ok(!lockMethodsSrc.includes('KeepAliveService.stop') && !lockMethodsSrc.includes('TRANSPORT_MANAGER.closeAll'),
    '应用锁方法块内严禁停止 KeepAliveService 或关闭原生连接');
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
  requireAll(activity, [
    'CHANNEL_BADGE = "cfw_badge_v1"',
    'MSG_NOTIFY_GROUP = "cfw_msg_group"',
    'PREF_UNREAD_BADGE_COUNT = "pref_unread_badge_count"',
    'MSG_SUMMARY_NOTIFY_ID = 2998',
    'public boolean setUnreadBadgeCount(int count)',
    'public int getUnreadBadgeCount()',
    'syncUnreadBadgeCount(',
    'syncUnreadBadgeNotifications(',
    'badgeCh.setShowBadge(true)',
    'setGroupSummary(true)',
    'Notification.GROUP_ALERT_CHILDREN',
    '.setNumber(effectiveBadge)',
    '\\"unreadBadgeCount\\"'
  ], 'MainActivity.java');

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

const failed = gates.filter(g => !g.ok);
console.log(`\nandroid-system-integration: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
