// 建构 136 验证：(1 本地 + n 云端) 同构账户工作区隔离 + 本地文件管理全局可见规则
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const WS = require(path.resolve(import.meta.dirname, '..', 'client', 'renderer', 'js', 'workspaces.js'));

const store = WS.createStore({
  localNick: 'MeLocal',
  servers: [
    { id: 'prod', name: '正式服', url: 'https://chat-for-world-server.leleou209.workers.dev', cloudNick: 'WorkNick', code: '1234567' },
    { id: 'guild', name: '自建服', url: 'https://guild.example.workers.dev', cloudNick: 'GameNick', code: '2345678' }
  ]
});

assert.deepEqual(store.order, ['local', 'cloud:prod', 'cloud:guild']);
assert.equal(WS.getActive(store).id, 'local');

// 1. 每个账户拥有独立的空间、联系人、会话记录，互不串号
store.workspaces.local.space.sign = '本地真身签名';
store.workspaces['cloud:prod'].space.sign = '工作马甲签名';
store.workspaces['cloud:guild'].space.sign = '游戏马甲签名';

store.workspaces['cloud:prod'].friends.push({
  sid: 'u:AA', fp: 'AA:BB:CC:DD:EE:FF:00:11', name: 'BossOnProd', localNick: 'BossReal',
  cloudNick: 'BossOnProd', serverUrl: 'https://chat-for-world-server.leleou209.workers.dev', pub: { x25519: 'pubA' }
});
store.workspaces['cloud:prod'].sessions['u:AA'] = { unread: 2, msgs: [{ who: 'them', text: '云端工作消息' }] };

store.workspaces['cloud:guild'].friends.push({
  sid: 'u:BB', fp: '11:22:33:44:55:66:77:88', name: 'Teammate',
  cloudNick: 'Teammate', serverUrl: 'https://guild.example.workers.dev', pub: { x25519: 'pubB' }
});
store.workspaces['cloud:guild'].sessions['u:BB'] = { unread: 1, msgs: [{ who: 'them', text: '开黑吗' }] };

assert.equal(store.workspaces.local.friends.length, 0, '本地账户不混入云端联系人');
assert.equal(store.workspaces['cloud:prod'].friends.length, 1);
assert.equal(store.workspaces['cloud:guild'].friends.length, 1);
assert.equal(WS.unreadCount(store.workspaces['cloud:prod']), 2);
assert.equal(WS.unreadCount(store.workspaces['cloud:guild']), 1);

// 2. 快速切换工作区：空间、联系人、会话完全独立
WS.switchWorkspace(store, 'cloud:prod');
assert.equal(WS.getActive(store).space.sign, '工作马甲签名');
WS.switchWorkspace(store, 'cloud:guild');
assert.equal(WS.getActive(store).space.sign, '游戏马甲签名');
WS.switchWorkspace(store, 'local');
assert.equal(WS.getActive(store).space.sign, '本地真身签名');

// 3. 「云 → 本」显式升级：复制联系人进本地账户，但云端聊天记录留在原云端账户不污染本地
const promoted = WS.promoteToLocal(store, 'cloud:prod', 'AA:BB:CC:DD:EE:FF:00:11');
assert.equal(promoted.name, 'BossReal');
assert.equal(promoted.localExchanged, true);
assert.equal(store.workspaces.local.friends.length, 1);
assert.equal(store.workspaces.local.sessions['u:AA'].msgs.length, 0, '云端聊天记录不得混入本地直连会话');
assert.equal(store.workspaces['cloud:prod'].sessions['u:AA'].msgs.length, 1, '原云端会话完整保留');

// 4. 文件管理规则：云端账户仅看本账户文件，本地账户看本机所有账户的全部文件
WS.addFileRecord(store, { fileId: 'f1', name: 'local-photo.jpg' }, 'local');
WS.addFileRecord(store, { fileId: 'f2', name: 'work-doc.pdf' }, 'cloud:prod');
WS.addFileRecord(store, { fileId: 'f3', name: 'game-clip.mp4' }, 'cloud:guild');

assert.deepEqual(WS.visibleFiles(store, 'cloud:prod').map(f => f.fileId), ['f2']);
assert.deepEqual(WS.visibleFiles(store, 'cloud:guild').map(f => f.fileId), ['f3']);
assert.deepEqual(WS.visibleFiles(store, 'local').map(f => f.fileId), ['f3', 'f2', 'f1'], '本地账户必须能看到本机全部账户的文件');

console.log(JSON.stringify({
  ok: true,
  workspaces: store.order,
  localVisibleFiles: WS.visibleFiles(store, 'local').length,
  prodVisibleFiles: WS.visibleFiles(store, 'cloud:prod').length,
  guildVisibleFiles: WS.visibleFiles(store, 'cloud:guild').length
}, null, 2));
