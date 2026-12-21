#!/usr/bin/env node
// chat for world · E2 (T2-02 + T2-03) 草稿持久化与多设备同登自同步 E2E 回归门禁（纯 Node 22，零第三方依赖）
//
// 覆盖：
// 1. shared/multi-sync.js：草稿规范化（文本 + replyDraft + draftAt）、清空、列表预览与按最新时间（消息/草稿）排序权重；
// 2. shared/multi-sync.js：self-read-sync / self-sent-echo 构造（重媒体二进制剥离防超 64KB）、跨端跨工作区定位、防回环与幂等去重；
// 3. 桌面端与移动端源码/构建产物接线检查（multi-sync.js 引入、250ms 节流持久化、F7 f7-ui.js 草稿与排序、/app 零存储）；
// 4. mobile/app.js VM 沙箱端到端实测：草稿节流落盘与重启恢复、发送清空、self-sent-echo 实时回显与防重、self-read-sync 跨端消红点与清通知；
// 5. client/renderer/js/app.js VM 沙箱端到端实测：跨工作区 self-read-sync / self-sent-echo、非 self: 伪造拒收、桌面草稿持久化与排序。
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

const MultiSync = require('../shared/multi-sync.js');

/* ── 1. shared/multi-sync.js 草稿规范化、replyDraft 与排序权重 ── */
await gate('shared/multi-sync：草稿文本 + replyDraft + draftAt 持久化与列表排序权重', async () => {
  const s1 = { unread: 0, lastTs: 1000, messages: [] };
  const s2 = { unread: 0, lastTs: 2000, messages: [] };

  // 空白草稿不落盘
  assert.equal(MultiSync.applySessionDraft(s1, '   \n  ', null, 3000), false);
  assert.equal(s1.draft, undefined);
  assert.equal(s1.draftAt, undefined);

  // 非空草稿 + 引用回复落盘
  const changed = MultiSync.applySessionDraft(
    s1,
    '  明天十点\n开会确认  ',
    { id: 'm-88', nick: 'Alice', preview: '原始消息预览' },
    3500
  );
  assert.equal(changed, true);
  assert.equal(s1.draftAt, 3500);
  assert.deepEqual(s1.replyDraft, { id: 'm-88', nick: 'Alice', preview: '原始消息预览' });

  const preview = MultiSync.getSessionDraftPreview(s1);
  assert.equal(preview.hasDraft, true);
  assert.equal(preview.singleLine, '明天十点 开会确认');
  assert.equal(MultiSync.effectiveSessionSortTs(s1), 3500);
  assert.ok(MultiSync.effectiveSessionSortTs(s1) > MultiSync.effectiveSessionSortTs(s2), '更新的草稿应提升会话排序权重');

  // 仅有 replyDraft 也保留草稿时间戳
  assert.equal(MultiSync.applySessionDraft(s1, '', { id: 'm-88', nick: 'Alice', preview: '原始消息预览' }, 3600), true);
  assert.equal(s1.draft, undefined);
  assert.equal(MultiSync.effectiveSessionSortTs(s1), 3600);

  // 发送后彻底清除草稿与引用
  assert.equal(MultiSync.clearSessionDraft(s1), true);
  assert.equal(s1.draft, undefined);
  assert.equal(s1.replyDraft, undefined);
  assert.equal(s1.draftAt, undefined);
  assert.equal(MultiSync.effectiveSessionSortTs(s1), 1000);
});

/* ── 2. shared/multi-sync.js self-read-sync & self-sent-echo 构造、跨平台定位与幂等去重 ── */
await gate('shared/multi-sync：self-read-sync / self-sent-echo 构造、重媒体剥离与跨平台目标解析', async () => {
  const hugeDataUrl = 'data:image/png;base64,' + 'A'.repeat(120000);
  const echo = MultiSync.buildSelfSentEchoPayload({
    wsKind: 'cloud',
    serverUrl: 'https://Chat.Example.com/',
    chatId: 'u:fp-bob',
    peerFp: 'fp-bob',
    isGroup: false,
    msgId: 'm-echo-1',
    ts: 5000,
    originDeviceId: 'win-1',
    payload: {
      id: 'm-echo-1',
      kind: 'img',
      text: '[图片]',
      img: hugeDataUrl,
      fileData: hugeDataUrl,
      audio: hugeDataUrl,
      file: { name: 'photo.png', size: '1.2 MB' },
      attachment: {
        fileId: 'att-1',
        kind: 'img',
        name: 'photo.png',
        mime: 'image/png',
        size: 12345,
        thumbnail: 'data:image/jpeg;base64,tiny'
      }
    }
  });
  assert.equal(echo.t, 'self-sent-echo');
  assert.equal(echo.serverUrl, 'https://chat.example.com');
  assert.equal(echo.payload.img, undefined, '绝不能将原始大二进制写入 64KB ctl 控制通道');
  assert.equal(echo.payload.fileData, undefined);
  assert.equal(echo.payload.audio, undefined);
  assert.ok(JSON.stringify(echo).length < 4096);
  assert.equal(echo.payload.attachment.fileId, 'att-1');
  assert.equal(echo.payload.attachment.thumbnail, 'data:image/jpeg;base64,tiny');

  // 跨平台会话定位：桌面 chatId=u:fp-bob -> 移动 id=remote-bob
  const mobFriends = [
    { id: 'remote-bob', fp: 'fp-bob', real: true, name: 'Bob' },
    { id: 'grp_99', groupId: 'grp_99', fp: 'grp_99', group: true, name: '测试群' }
  ];
  const mobSessions = {
    'remote-bob': {
      unread: 2,
      lastTs: 4000,
      messages: [
        { who: 'them', mid: 'm-1', text: 'hi 1', ts: 3000, read: false },
        { who: 'them', mid: 'm-2', text: 'hi 2', ts: 4000, read: false, mentionUnread: true },
        { who: 'them', mid: 'm-3', text: 'newer', ts: 6000, read: false }
      ]
    },
    grp_99: { unread: 0, lastTs: 1000, messages: [] }
  };

  const hit1v1 = MultiSync.resolveSessionTarget(mobFriends, mobSessions, echo, f => f.id);
  assert.equal(hit1v1.sessionId, 'remote-bob');

  const dedup = MultiSync.createSelfEchoDedupCache({ maxEntries: 64 });
  const ins1 = MultiSync.applySelfSentEcho(mobSessions['remote-bob'], echo, {
    messagesKey: 'messages',
    timeText: '12:00',
    myFp: 'fp-alice',
    seenCache: dedup
  });
  assert.equal(ins1.inserted, true);
  assert.equal(ins1.message.who, 'me');
  assert.equal(ins1.message.receipt, 'sent');
  assert.equal(ins1.message.syncedEcho, true);
  assert.equal(mobSessions['remote-bob'].unread, 2, '自发回显不得篡改未读数');

  // 重放同 msgId 必须幂等拦截
  const insDup = MultiSync.applySelfSentEcho(mobSessions['remote-bob'], echo, {
    messagesKey: 'messages',
    timeText: '12:00',
    myFp: 'fp-alice',
    seenCache: dedup
  });
  assert.equal(insDup.inserted, false);

  // self-read-sync 仅消除 <= lastReadTs 的未读与 mentionUnread，保留更新的消息 m-3
  const readPayload = MultiSync.buildSelfReadSyncPayload({
    wsKind: 'cloud',
    serverUrl: 'https://chat.example.com',
    chatId: 'u:fp-bob',
    peerFp: 'fp-bob',
    isGroup: false,
    lastReadMsgId: 'm-2',
    lastReadTs: 4000,
    readMids: ['m-1', 'm-2'],
    originDeviceId: 'win-1'
  });
  const readRes = MultiSync.applySelfReadSync(mobSessions['remote-bob'], readPayload, { messagesKey: 'messages' });
  assert.equal(readRes.changed, true);
  assert.equal(readRes.clearedCount, 2);
  assert.equal(readRes.remainingUnread, 1);
  assert.equal(mobSessions['remote-bob'].unread, 1);
  assert.equal(mobSessions['remote-bob'].messages.find(m => m.mid === 'm-2').mentionUnread, false);
  assert.equal(mobSessions['remote-bob'].messages.find(m => m.mid === 'm-3').read, false);

  // 群聊跨端前缀匹配：桌面 g:grp_99 -> 移动 grp_99
  const grpEcho = MultiSync.buildSelfSentEchoPayload({
    wsKind: 'cloud',
    serverUrl: 'https://chat.example.com',
    chatId: 'g:grp_99',
    peerFp: 'grp_99',
    isGroup: true,
    msgId: 'gm-1',
    ts: 7000,
    payload: { id: 'gm-1', text: '群里好', from: 'Alice', ts: 7000 }
  });
  const hitGrp = MultiSync.resolveSessionTarget(mobFriends, mobSessions, grpEcho, f => f.id);
  assert.equal(hitGrp.sessionId, 'grp_99');
});

/* ── 3. 双端源码、构建产物与 /app 零存储门禁接线检查 ── */
await gate('桌面端与移动端源码/构建产物：multi-sync.js 接线、草稿持久化与排序排序就绪', async () => {
  const deskHtml = read('client/renderer/index.html');
  assert.ok(deskHtml.includes('js/multi-sync.js'), '桌面端 index.html 必须引入 js/multi-sync.js');

  const deskApp = read('client/renderer/js/app.js');
  for (const tok of ['scheduleDesktopDraftPersist', 'emitDesktopSelfReadSync', 'emitDesktopSelfSentEcho', 'handleDesktopSelfSyncFrame', 'effectiveSessionSortTs']) {
    assert.ok(deskApp.includes(tok), `client/renderer/js/app.js 缺少 ${tok}`);
  }

  const mobHtml = read('mobile/index.html');
  assert.ok(mobHtml.includes('multi-sync.js'), '移动端 index.html 必须引入 multi-sync.js');

  const mobApp = read('mobile/app.js');
  for (const tok of ['saveMobileSessionDraft', 'clearMobileSessionDraft', 'emitMobileSelfReadSync', 'emitMobileSelfSentEcho', 'handleMobileSelfSyncFrame']) {
    assert.ok(mobApp.includes(tok), `mobile/app.js 缺少 ${tok}`);
  }

  const mobPane = read('mobile-ui/src/components/ChatDetailPane.vue');
  assert.ok(mobPane.includes('saveSessionDraft') && mobPane.includes('loadDraftFor'), 'ChatDetailPane.vue 缺少持久化草稿接线');

  const mobList = read('mobile-ui/src/components/ChatSessionList.vue');
  assert.ok(mobList.includes('effectiveSessionSortTs') && mobList.includes('cfw-row-draft'), 'ChatSessionList.vue 缺少草稿排序与红字标签');

  const f7Ui = read('mobile/ui/f7-ui.js');
  assert.ok(f7Ui.includes('saveSessionDraft') && f7Ui.includes('effectiveSessionSortTs'), 'mobile/ui/f7-ui.js 构建产物未同步 E2 变更');

  const webAppHtml = read('server/src/web-app-html.js');
  assert.equal(/\b(document\.cookie|localStorage|indexedDB)\b/.test(webAppHtml), false, '/app WebApp 严禁使用浏览器持久化存储');
});

/* ── 4. mobile/app.js VM 沙箱实测：草稿节流保存/恢复/清空 + self-sent-echo + self-read-sync ── */
await gate('mobile/app.js VM 沙箱实测：草稿落盘恢复与多端自同步消红点/回显防回环', async () => {
  const mobSrc = read('mobile/app.js');
  const start = mobSrc.indexOf('/* ===== E2：草稿节流持久化');
  const end = mobSrc.indexOf('async function onMobileMessage(', start);
  assert.ok(start >= 0 && end > start, '无法定位 mobile/app.js E2 代码块');
  const e2Block = mobSrc.slice(start, end);

  const sentCtl = [];
  const canceledNotifications = [];
  let persistCalls = 0;
  let badgeSyncCalls = 0;
  let f7Notifies = 0;

  const state = {
    activeWsId: 'local',
    chatId: 'remote-bob',
    page: 'chat',
    me: { fp: 'fp-alice', code: '654321', pub: { x25519: 'pub-alice' }, deviceId: 'and-1', name: 'Alice' },
    friends: [
      { id: 'remote-bob', fp: 'fp-bob', real: true, name: 'Bob' },
      { id: 'self:win-1', fp: 'self:win-1', selfDevice: true, real: true, deviceId: 'win-1', name: '我的电脑' }
    ],
    sessions: {
      'remote-bob': {
        unread: 2,
        last: 'hi',
        lastTs: 2000,
        messages: [
          { who: 'them', mid: 'm-in-1', text: 'msg 1', ts: 1000, read: false },
          { who: 'them', mid: 'm-in-2', text: 'msg 2', ts: 2000, read: false, mentionUnread: true }
        ]
      }
    },
    workspaces: {
      local: { id: 'local', kind: 'local', friends: [], sessions: {} },
      'cloud:https://srv.example': {
        id: 'cloud:https://srv.example',
        kind: 'cloud',
        serverUrl: 'https://srv.example',
        code: '654321',
        friends: [{ id: 'grp_cloud', groupId: 'grp_cloud', fp: 'grp_cloud', group: true, name: '云端群' }],
        sessions: {
          grp_cloud: {
            unread: 3,
            last: 'old',
            lastTs: 1500,
            messages: [
              { who: 'them', mid: 'gm-1', text: 'g1', ts: 1200, read: false },
              { who: 'them', mid: 'gm-2', text: 'g2', ts: 1500, read: false, mentionUnread: true }
            ]
          }
        }
      }
    },
    outbox: []
  };
  state.workspaces.local.friends = state.friends;
  state.workspaces.local.sessions = state.sessions;

  const timers = [];
  const sandbox = {
    window: {
      CFWMultiSync: MultiSync,
      MobileNet: {
        api: 'https://srv.example',
        knownOwnDevices: new Set(['win-1']),
        peers: {},
        sendControl: async (fp, payload) => { sentCtl.push({ fp, payload }); return { ok: true }; }
      },
      CfwNative: {
        cancelNotification: (id) => canceledNotifications.push(id)
      },
      __CFW_F7_ACTIVE__: true
    },
    state,
    API: 'https://srv.example',
    ensureMobileWorkspaces: () => state.workspaces,
    sendMobileControlReliable: (fp, payload, opts) => { sentCtl.push({ fp, payload, opts }); return Promise.resolve(true); },
    persist: () => { persistCalls++; },
    render: () => {},
    renderChat: () => {},
    notifyF7: () => { f7Notifies++; },
    syncMobileUnreadBadge: () => { badgeSyncCalls++; },
    nowTime: () => '12:00',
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
    Promise
  };
  sandbox.window.window = sandbox.window;
  sandbox.MobileNet = sandbox.window.MobileNet;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(e2Block + '\nthis.__mob = { saveMobileSessionDraft, clearMobileSessionDraft, getMobileSessionDraft, emitMobileSelfReadSync, emitMobileSelfSentEcho, handleMobileSelfSyncFrame };', sandbox);
  const api = sandbox.__mob;

  // 1) 草稿保存 + 250ms 节流持久化 + 重启读取 + 发送清空
  const changed = api.saveMobileSessionDraft('remote-bob', '草稿内容', { id: 'm-in-2', nick: 'Bob', preview: 'msg 2' });
  assert.equal(changed, true);
  assert.equal(timers[0].ms, 250);
  timers[0].fn();
  assert.equal(persistCalls, 1);
  const restored = api.getMobileSessionDraft('remote-bob');
  assert.equal(restored.draft, '草稿内容');
  assert.equal(restored.replyDraft.id, 'm-in-2');
  api.clearMobileSessionDraft('remote-bob');
  assert.equal(api.getMobileSessionDraft('remote-bob').draft, '');

  // 2) 非 self: 伪造帧必须被静默拦截
  assert.equal(api.handleMobileSelfSyncFrame('fp-bob', {
    t: 'self-read-sync',
    wsKind: 'local',
    peerFp: 'fp-bob',
    lastReadTs: 9999
  }), false);
  assert.equal(state.sessions['remote-bob'].unread, 2);

  // 3) 接收跨工作区 self-sent-echo（来自电脑端 win-1 发到云端群 grp_cloud）
  const cloudSess = state.workspaces['cloud:https://srv.example'].sessions.grp_cloud;
  const echoed = api.handleMobileSelfSyncFrame('self:win-1', {
    t: 'self-sent-echo',
    wsKind: 'cloud',
    serverUrl: 'https://srv.example',
    chatId: 'g:grp_cloud',
    peerFp: 'grp_cloud',
    isGroup: true,
    msgId: 'gm-pc-1',
    ts: 3000,
    originDeviceId: 'win-1',
    payload: { id: 'gm-pc-1', kind: 'text', text: '电脑发出的消息', from: 'Alice', ts: 3000 }
  });
  assert.equal(echoed, true);
  assert.equal(cloudSess.messages.some(m => m.mid === 'gm-pc-1' && m.who === 'me' && m.receipt === 'sent'), true);
  assert.equal(cloudSess.unread, 3, '自发回显不应改变未读计数');
  // 重复回显幂等去重 + 绝不向自己回传 self-sent-echo
  assert.equal(api.handleMobileSelfSyncFrame('self:win-1', {
    t: 'self-sent-echo',
    wsKind: 'cloud',
    serverUrl: 'https://srv.example',
    chatId: 'g:grp_cloud',
    peerFp: 'grp_cloud',
    isGroup: true,
    msgId: 'gm-pc-1',
    ts: 3000,
    originDeviceId: 'win-1',
    payload: { id: 'gm-pc-1', kind: 'text', text: '电脑发出的消息', from: 'Alice', ts: 3000 }
  }), false);
  assert.equal(sentCtl.length, 0);

  // 4) 接收 self-read-sync 消除未读红点与通知栏
  const cleared = api.handleMobileSelfSyncFrame('self:win-1', {
    t: 'self-read-sync',
    wsKind: 'cloud',
    serverUrl: 'https://srv.example',
    chatId: 'g:grp_cloud',
    peerFp: 'grp_cloud',
    isGroup: true,
    lastReadMsgId: 'gm-2',
    lastReadTs: 1500,
    readMids: ['gm-1', 'gm-2'],
    originDeviceId: 'win-1'
  });
  assert.equal(cleared, true);
  assert.equal(cloudSess.unread, 0);
  assert.equal(cloudSess.messages[1].mentionUnread, false);
  assert.ok(canceledNotifications.includes('grp_cloud'));
  assert.ok(badgeSyncCalls >= 1);
  assert.equal(sentCtl.length, 0, '接收端消红点后绝不回环重发 self-read-sync');

  // 5) 本地主动发送 self-read-sync / self-sent-echo 构造完整
  assert.equal(api.emitMobileSelfReadSync(state.workspaces.local, state.friends[0], state.sessions['remote-bob'], ['m-in-1']), true);
  assert.equal(sentCtl[0].fp, 'self:sync');
  assert.equal(sentCtl[0].payload.t, 'self-read-sync');
  assert.equal(sentCtl[0].payload.peerFp, 'fp-bob');
});

/* ── 5. client/renderer/js/app.js VM 沙箱实测：桌面端跨端自同步与防伪造 ── */
await gate('client/renderer/js/app.js VM 沙箱实测：桌面端跨工作区 self-read-sync 与 self-sent-echo', async () => {
  const deskSrc = read('client/renderer/js/app.js');
  const start = deskSrc.indexOf('/* ===== E2：多设备同登状态同步');
  const end = deskSrc.indexOf('async function netOnMessage(', start);
  assert.ok(start >= 0 && end > start, '无法定位 desktop app.js E2 代码块');
  const e2Block = deskSrc.slice(start, end);

  const sentCtl = [];
  let persistCalls = 0;
  let badgeCalls = 0;
  let sessRenders = 0;
  let msgRenders = 0;
  let railRenders = 0;

  const friends = [{ sid: 'u:fp-bob', fp: 'fp-bob', real: true, name: 'Bob' }];
  const sessions = {
    'u:fp-bob': {
      unread: 2,
      lastT: 2000,
      msgs: [
        { who: 'them', mid: 'd-1', text: 'hey 1', ts: 1000, read: false },
        { who: 'them', mid: 'd-2', text: 'hey 2', ts: 2000, read: false }
      ]
    }
  };
  const wsStore = {
    activeId: 'cloud:https://srv.example',
    workspaces: {
      local: { id: 'local', kind: 'local', friends: [], sessions: {} },
      'cloud:https://srv.example': { id: 'cloud:https://srv.example', kind: 'cloud', serverUrl: 'https://srv.example', friends, sessions }
    }
  };

  const deskSandbox = {
    window: {
      CFWMultiSync: MultiSync,
      NET: {
        knownOwnDevices: new Set(['and-1']),
        peers: {},
        sendControl: async (fp, payload) => { sentCtl.push({ fp, payload }); return { ok: true }; }
      }
    },
    me: { fp: 'fp-alice', code: '654321', pub: { x25519: 'pub-alice' }, deviceId: 'win-1' },
    API: 'https://srv.example',
    friends,
    sessions,
    current: 'u:fp-bob',
    outbox: [],
    ensureWsStore: () => wsStore,
    friendId: (f) => f && (f.sid || (f.group ? 'g:' + (f.groupId || f.fp) : 'u:' + f.fp)),
    isDemoFriend: (f) => !!(f && f.demo),
    enqueueControlOutbox: () => {},
    persistState: () => { persistCalls++; },
    renderSessions: () => { sessRenders++; },
    renderWorkspaceRail: () => { railRenders++; },
    renderBadge: () => { badgeCalls++; },
    renderMessages: () => { msgRenders++; },
    pushDesktopUnreadBadge: () => {},
    updateDesktopMentionJumpBtn: () => {},
    now: () => '12:01',
    Date,
    Array,
    Object,
    Set,
    String,
    Number,
    Boolean,
    JSON,
    Promise
  };
  deskSandbox.window.window = deskSandbox.window;
  deskSandbox.NET = deskSandbox.window.NET;
  deskSandbox.globalThis = deskSandbox;

  vm.runInNewContext(e2Block + '\nthis.__desk = { emitDesktopSelfReadSync, emitDesktopSelfSentEcho, handleDesktopSelfSyncFrame };', deskSandbox);
  const api = deskSandbox.__desk;

  // 1) 手机端发消息回显到桌面
  assert.equal(api.handleDesktopSelfSyncFrame('self:and-1', {
    t: 'self-sent-echo',
    wsKind: 'cloud',
    serverUrl: 'https://srv.example',
    chatId: 'remote-bob',
    peerFp: 'fp-bob',
    isGroup: false,
    msgId: 'm-mob-99',
    ts: 2500,
    originDeviceId: 'and-1',
    payload: { id: 'm-mob-99', kind: 'text', text: '手机发的回显', ts: 2500 }
  }, { api: 'https://srv.example' }), true);
  assert.equal(sessions['u:fp-bob'].msgs.some(m => m.mid === 'm-mob-99' && m.who === 'me' && m.receipt === 'sent'), true);
  assert.ok(msgRenders >= 1 && sessRenders >= 1);

  // 2) 手机端已读消桌面红点
  assert.equal(api.handleDesktopSelfSyncFrame('self:and-1', {
    t: 'self-read-sync',
    wsKind: 'cloud',
    serverUrl: 'https://srv.example',
    chatId: 'remote-bob',
    peerFp: 'fp-bob',
    isGroup: false,
    lastReadMsgId: 'd-2',
    lastReadTs: 2000,
    readMids: ['d-1', 'd-2'],
    originDeviceId: 'and-1'
  }, { api: 'https://srv.example' }), true);
  assert.equal(sessions['u:fp-bob'].unread, 0);
  assert.ok(badgeCalls >= 1 && railRenders >= 1 && persistCalls >= 2);
  assert.equal(sentCtl.length, 0, '不得产生已读同步回环');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nSummary: ${gates.length - failed.length}/${gates.length} passed | ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
