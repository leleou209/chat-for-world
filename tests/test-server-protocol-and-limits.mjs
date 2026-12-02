// chat for world · 服务端协议健壮性 / 持久化性能 / 资源配额回归门禁（小P-A Sprint2）
//
// 覆盖：
// 1. Node WS 适配器（server/node-storage.mjs）：continuation 分片重组、未掩码帧 1002 fail-close、
//    分片间 ping 交错、按整条重组消息计 512KB 上限（1009）。
// 2. PersistentDOStorage：.bak 节流（首次立即，之后按时间/次数），不再每次 flush 整库双写。
// 3. memory-do-fallback Blob（server/src/plugin-host.js）：单件上限拒绝、条数/总字节 LRU 淘汰。
// 4. 联邦 userInbox（server/src/federation.js）：14 天 TTL 清理、全局条数上限淘汰、
//    漏传 requireSessionAuth 显式报错（不静默降级匿名）。
// 纯 Node 22+、零外网依赖，可直接 `node scripts/test-server-protocol-and-limits.mjs`。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeSocketWebSocket, PersistentDOStorage } from '../server/node-storage.mjs';
import { createPlatformAdapter } from '../server/src/plugin-host.js';
import {
  handleFederation,
  pruneFederationUserInbox,
  enforceFederationUserInboxCap
} from '../server/src/federation.js';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { signSessionToken } from '../server/src/auth.js';

const DAY = 24 * 60 * 60 * 1000;
const WS_MAX = 512 * 1024;

/* ----------------------------- 夹具 ----------------------------- */

class FakeSocket {
  constructor() {
    this.written = [];
    this.destroyed = false;
    this.listeners = {};
  }
  on(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  write(buf) { this.written.push(Buffer.from(buf)); return true; }
  end() { this.ended = true; }
  destroy() { this.destroyed = true; }
  emit(type, arg) { for (const fn of this.listeners[type] || []) fn(arg); }
}

function maskFrame(opcode, payload, { fin = true, mask = true, maskKey = Buffer.from([1, 2, 3, 4]) } = {}) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = (fin ? 0x80 : 0) | (opcode & 0x0f);
  if (mask) header[1] |= 0x80;
  const body = Buffer.from(payload);
  if (mask) for (let i = 0; i < body.length; i++) body[i] ^= maskKey[i & 3];
  return Buffer.concat([header, ...(mask ? [maskKey] : []), body]);
}

function closeCodeOf(socket) {
  for (let i = socket.written.length - 1; i >= 0; i--) {
    const buf = socket.written[i];
    if (buf.length >= 2 && (buf[0] & 0x0f) === 0x8) return buf.readUInt16BE(2);
  }
  return null;
}

function makeFedEnv(dir) {
  const env = {
    ADMIN_RESET_TOKEN: 'fed-limits-admin',
    SESSION_SECRET: 'fed-limits-session-secret',
    CFW_ENV: 'test',
    CFW_NODE_ID: 'node-a',
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_PLUGINS: ''
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
  return env;
}

async function api(env, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://fed-limits.test${p}`, init), env);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

/* ----------------------------- 用例 ----------------------------- */

let passed = 0;
const failures = [];
async function gate(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`FAIL  ${name}\n      ${err && err.message || err}`);
  }
}

// 1. continuation 分片重组（并验证分多次 chunk 到达也能重组）
await gate('WS continuation 分片重组为一条完整消息', () => {
  const socket = new FakeSocket();
  const ws = new NodeSocketWebSocket(socket);
  const messages = [];
  ws.addEventListener('message', ev => messages.push(ev.data));
  const full = '分片消息HELLO_WORLD_切换网络重连场景';
  const parts = [full.slice(0, 6), full.slice(6, 14), full.slice(14)];
  ws._onData(maskFrame(0x1, Buffer.from(parts[0]), { fin: false }));
  ws._onData(Buffer.concat([
    maskFrame(0x0, Buffer.from(parts[1]), { fin: false }),
    maskFrame(0x0, Buffer.from(parts[2]), { fin: true })
  ]));
  assert.equal(messages.length, 1, '分片应只合成一条消息');
  assert.equal(messages[0], full);
});

// 2. 未掩码客户端帧 → 1002 fail-close
await gate('WS 未掩码客户端帧 1002 拒收', () => {
  const socket = new FakeSocket();
  const ws = new NodeSocketWebSocket(socket);
  ws._onData(maskFrame(0x1, Buffer.from('plain'), { mask: false }));
  assert.equal(ws.readyState, 3, '协议错误后连接必须关闭');
  assert.equal(closeCodeOf(socket), 1002, '未掩码帧必须以 1002 关闭');
});

// 3. 分片期间 ping 交错：控制帧正常处理，分片仍能重组
await gate('WS 分片间 ping 交错不被打断', () => {
  const socket = new FakeSocket();
  const ws = new NodeSocketWebSocket(socket);
  const messages = [];
  let pongs = 0;
  ws.addEventListener('message', ev => messages.push(ev.data));
  ws.addEventListener('pong', () => { pongs++; });
  ws._onData(maskFrame(0x1, Buffer.from('abc'), { fin: false }));
  ws._onData(maskFrame(0x9, Buffer.from('pp'), { fin: true }));
  ws._onData(maskFrame(0x0, Buffer.from('def'), { fin: true }));
  assert.equal(messages.length, 1);
  assert.equal(messages[0], 'abcdef');
  assert.ok(pongs >= 1, 'ping 应触发 pong 事件');
  const pongFrame = socket.written.find(buf => (buf[0] & 0x0f) === 0xA);
  assert.ok(pongFrame, '应回写 RFC6455 pong 帧');
});

// 4. 分片累计超 512KB → 1009（上限按整条消息计，不允许分片绕过）
await gate('WS 分片累计超上限 1009 拒收', () => {
  const socket = new FakeSocket();
  const ws = new NodeSocketWebSocket(socket);
  const first = Buffer.alloc(400 * 1024, 0x61);
  const cont = Buffer.alloc(200 * 1024, 0x62);
  ws._onData(maskFrame(0x2, first, { fin: false }));
  ws._onData(maskFrame(0x0, cont, { fin: true }));
  assert.equal(ws.readyState, 3);
  assert.equal(closeCodeOf(socket), 1009, '整条重组消息超 512KB 必须 1009');
  assert.ok(400 * 1024 + 200 * 1024 > WS_MAX);
});

// 5. .bak 节流：首次立即生成，之后 49 次 flush 不刷新，第 50 次刷新
await gate('PersistentDOStorage .bak 节流（非每次 flush 双写）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-bak-'));
  const file = path.join(dir, 'store.json');
  const storage = new PersistentDOStorage(file);
  const putAndFlush = async v => { await storage.put('k', v); storage.flushSync(); };

  await putAndFlush(1);
  assert.ok(!fs.existsSync(file + '.bak'), '首次落盘时主库还不存在，无可备份');
  await putAndFlush(2);
  const bak = file + '.bak';
  assert.ok(fs.existsSync(bak), '第二次 flush 应首次生成 .bak');

  // 固定 .bak mtime 为 1 小时前，避免同毫秒比较误判（Linux ext4 亚毫秒舍入可能相差 <=1ms）
  const oldTime = new Date(Math.floor((Date.now() - 60 * 60 * 1000) / 1000) * 1000);
  fs.utimesSync(bak, oldTime, oldTime);
  const pinnedMtime = fs.statSync(bak).mtimeMs;
  for (let i = 0; i < 49; i++) await putAndFlush(100 + i);
  assert.ok(Math.abs(fs.statSync(bak).mtimeMs - pinnedMtime) < 2, '49 次 flush 内不得刷新 .bak');
  await putAndFlush(9999);
  assert.ok(fs.statSync(bak).mtimeMs > pinnedMtime + 1000, '第 50 次 flush 应刷新 .bak');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).k, 9999, '主库内容仍需正确落盘');

  // 损坏恢复语义仍在：主库损坏时从 .bak 恢复。
  // 注意 .bak 是「上一次备份时刻」的快照（节流后允许滞后最多 50 次 flush / 5 分钟），
  // 所以这里恢复到的应是第 52 次 flush 写入的 148，而不是最新值 9999——这正是节流换来的写放大收益。
  fs.writeFileSync(file, '{ corrupt json', 'utf8');
  const recovered = new PersistentDOStorage(file);
  assert.equal(recovered.map.get('k'), 148, '.bak 仍必须能恢复最近一次备份的内容');
  fs.rmSync(dir, { recursive: true, force: true });
});

// 6. memory-do-fallback：单件超限拒绝 + 条数/总字节 LRU 淘汰
await gate('memory-do-fallback 单件上限拒绝', async () => {
  const env = { CFW_ENV: 'test', CFW_MEM_BLOB_MAX_BYTES: 100, CFW_MEM_BLOB_MAX_ITEM_BYTES: 40, CFW_MEM_BLOB_MAX_ITEMS: 4 };
  const blob = createPlatformAdapter(env).blob;
  assert.equal(blob.backend, 'memory-do-fallback');
  await assert.rejects(blob.put('big', 'x'.repeat(41)), /exceeds/, '超单件上限必须明确拒绝');
});

await gate('memory-do-fallback 条数上限 + LRU 命中刷新', async () => {
  const env = { CFW_ENV: 'test', CFW_MEM_BLOB_MAX_BYTES: 1000, CFW_MEM_BLOB_MAX_ITEM_BYTES: 40, CFW_MEM_BLOB_MAX_ITEMS: 4 };
  const blob = createPlatformAdapter(env).blob;
  await blob.put('a', 'a'.repeat(20), {});
  await blob.put('b', 'b'.repeat(20), {});
  await blob.put('c', 'c'.repeat(20), {});
  assert.ok(await blob.get('a'), '命中应返回条目');
  await blob.put('d', 'd'.repeat(20), {});
  await blob.put('e', 'e'.repeat(20), {}); // 第 5 条 → 淘汰最久未用的 b
  assert.equal(await blob.get('b'), null, 'LRU 应淘汰最久未使用项');
  assert.ok(await blob.get('a'), '最近命中的 a 不应被淘汰');
  assert.ok(await blob.get('e'));
});

await gate('memory-do-fallback 总字节配额淘汰最旧', async () => {
  const env = { CFW_ENV: 'test', CFW_MEM_BLOB_MAX_BYTES: 50, CFW_MEM_BLOB_MAX_ITEM_BYTES: 40, CFW_MEM_BLOB_MAX_ITEMS: 10 };
  const blob = createPlatformAdapter(env).blob;
  await blob.put('a', 'a'.repeat(20), {});
  await blob.put('b', 'b'.repeat(20), {});
  await blob.put('c', 'c'.repeat(20), {}); // 60 > 50 → 淘汰最旧 a
  assert.equal(await blob.get('a'), null, '超总配额应淘汰最旧条目');
  assert.ok(await blob.get('c'), '新写入条目应保留');
});

// 7. 联邦 userInbox：TTL 清理 + 全局上限淘汰（纯函数级）
await gate('联邦 userInbox 14 天 TTL 清理', () => {
  const now = Date.now();
  const st = {
    userInbox: new Map([
      ['c1', [{ receivedAt: now - 15 * DAY, ciphertext: 'old' }, { receivedAt: now - 1 * DAY, ciphertext: 'new' }]],
      ['c2', [{ receivedAt: now - 20 * DAY, ciphertext: 'old2' }]]
    ])
  };
  const removed = pruneFederationUserInbox(st, now);
  assert.equal(removed, 2);
  assert.equal(st.userInbox.get('c1').length, 1);
  assert.equal(st.userInbox.get('c1')[0].ciphertext, 'new');
  assert.equal(st.userInbox.get('c2'), undefined, '清空后的收件人应删除');
});

await gate('联邦 userInbox 全局条数上限淘汰最旧', () => {
  const st = { userInbox: new Map() };
  for (let i = 0; i < 10; i++) st.userInbox.set('c' + i, [{ receivedAt: i, ciphertext: 'x' + i }]);
  const removed = enforceFederationUserInboxCap(st, 4);
  assert.equal(removed, 6);
  let total = 0;
  const tsList = [];
  for (const list of st.userInbox.values()) {
    total += list.length;
    for (const item of list) tsList.push(item.receivedAt);
  }
  assert.equal(total, 4);
  assert.deepEqual(tsList.sort((a, b) => a - b), [6, 7, 8, 9], '应保留最新的 4 条');
});

// 8. handleFederation 漏传 requireSessionAuth → 显式 500，不静默匿名
await gate('handleFederation 漏传 requireSessionAuth 显式报错', async () => {
  const res = await handleFederation(new Request('https://x/federation/routes'), {}, {});
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.match(body.error, /session auth dependency/);
});

// 9. 端到端：跨服信封 14 天未拉取后不会复活（Date 前进 15 天再投递并拉取）
await gate('联邦 userInbox TTL 端到端（跨服投递 → 过期清理）', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-fed-limits-'));
  const env = makeFedEnv(dir);
  const token = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, env.SESSION_SECRET)).token;
  const auth = { authorization: `Bearer ${token}` };
  const realNow = Date.now;
  try {
    const send = (cipher, msgId) => api(env, '/federation/send', {
      method: 'POST', headers: auth,
      body: { targetNode: 'node-a', targetCode: '1100001', fromCode: '1100001', fromFp: 'fp-a', ciphertext: cipher, msgId }
    });
    const first = await send('CIPHER_1', 'msg-ttl-1');
    assert.equal(first.status, 200, `首条跨服投递应成功：${JSON.stringify(first.data)}`);
    const pull1 = await api(env, '/federation/user-inbox?code=1100001', { headers: auth });
    assert.equal(pull1.status, 200);
    assert.equal(pull1.data.items.length, 1);

    // 时间前进 15 天：Session Token 也需按新时间重签（原 Token 12h 已过期）
    Date.now = () => realNow() + 15 * DAY;
    const token2 = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, env.SESSION_SECRET, Date.now())).token;
    const auth2 = { authorization: `Bearer ${token2}` };
    const second = await api(env, '/federation/send', {
      method: 'POST', headers: auth2,
      body: { targetNode: 'node-a', targetCode: '1100001', fromCode: '1100001', fromFp: 'fp-a', ciphertext: 'CIPHER_2', msgId: 'msg-ttl-2' }
    });
    assert.equal(second.status, 200, `第二条跨服投递应成功：${JSON.stringify(second.data)}`);
    const pull2 = await api(env, '/federation/user-inbox?code=1100001', { headers: auth2 });
    assert.equal(pull2.status, 200);
    assert.equal(pull2.data.items.length, 1, '14 天前的旧信封必须已过期清理');
    assert.equal(pull2.data.items[0].ciphertext, 'CIPHER_2');
  } finally {
    Date.now = realNow;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/* ----------------------------- 汇总 ----------------------------- */

console.log('');
if (failures.length) {
  console.error(`汇总：${passed}/${passed + failures.length} 通过`);
  for (const f of failures) console.error(`失败项：${f.name}\n${f.err && f.err.stack || f.err}`);
  process.exit(1);
}
console.log(`汇总：${passed}/${passed} 通过｜覆盖=WS分片重组/未掩码1002/ping交错/分片累计上限, .bak节流与损坏恢复, memory-blob单件/条数/字节LRU, 联邦userInbox TTL与全局上限/漏传鉴权报错`);
console.log('PASS');
