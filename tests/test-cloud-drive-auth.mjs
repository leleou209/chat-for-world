// chat for world · cloud-drive 越权与最小化暴露回归门禁（小P-A Sprint1）
//
// 背景：cloud-drive 的索引（cloud-drive-idx）是全局单键，原实现：
//   - GET /plugins/cloud-drive/list            → 不带 roomId 时返回**全服所有 room** 的文件元数据；
//   - GET /plugins/cloud-drive/download?fileId= → 任意登录用户凭 fileId 即可取件，无房间/上传者校验。
// 现实现（server/src/mods/cloud-drive.js）：
//   - list 不带 roomId → 仅上传者本人记录，且最小化字段（不含 uploaderCode）；
//   - list roomId=default（私聊/个人保留房间）→ 仅上传者本人记录；
//   - list 其他 roomId → 按房间限定范围（服务端无成员表，roomId 即范围）；
//   - download 的 default 房间文件仅上传者可取；显式 roomId 必须与文件所属房间一致。
// 本门禁逐条钉住这些行为，并保留群/会话房间「成员共享」的既有语义（见文件末尾说明）。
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

const ADMIN_TOK = 'cdrive-auth-admin';
const SESS_SECRET = 'cdrive-auth-session-secret';
const tempDirs = [];

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-cdrive-auth-'));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_SECRET,
    CFW_ENV: 'test',
    CFW_NODE_ID: 'cdrive-auth-node',
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_PLUGINS: 'cloud-drive'
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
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
  return env;
}

async function call(env, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://cdrive-auth.test${p}`, init), env);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function uploadBody(roomId, tag) {
  return {
    roomId,
    name: `${tag}.bin`,
    mime: 'application/octet-stream',
    cipherB64: Buffer.from(`CIPHER_${tag}`).toString('base64'),
    iv: `iv-${tag}`,
    sha256: `sha-${tag}`
  };
}

async function run() {
  const env = makeEnv();
  const tokA = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, SESS_SECRET)).token;
  const tokB = (await signSessionToken({ code: '1200002', fp: 'fp-b' }, SESS_SECRET)).token;
  const authA = { authorization: `Bearer ${tokA}` };
  const authB = { authorization: `Bearer ${tokB}` };

  // 0. 未认证一律 401，且云盘路由存在性不外泄给匿名者
  const anon = await call(env, '/plugins/cloud-drive/list');
  assert.equal(anon.status, 401, '匿名 list 必须 401');

  // 1. A 上传一个私聊/个人保留房间（default）文件
  const upPrivate = await call(env, '/plugins/cloud-drive/upload', { method: 'POST', headers: authA, body: uploadBody('default', 'private-a') });
  assert.equal(upPrivate.status, 200);
  const privateFileId = upPrivate.data.file.fileId;

  // 2. B 不带 roomId 列举：不得看到 A 的私有文件，也不得看到全服任何 room 的记录
  const bAll = await call(env, '/plugins/cloud-drive/list', { headers: authB });
  assert.equal(bAll.status, 200);
  assert.deepEqual(bAll.data.files, [], '不带 roomId 的 list 必须只返回上传者本人记录（B 没有上传）');
  assert.ok(!JSON.stringify(bAll.data).includes('uploaderCode'), '最小化列表不得暴露 uploaderCode');

  // 3. B 列举 default 保留房间：同样看不到 A 的私有文件
  const bDefault = await call(env, '/plugins/cloud-drive/list?roomId=default', { headers: authB });
  assert.equal(bDefault.status, 200);
  assert.deepEqual(bDefault.data.files, [], 'default 保留房间仅上传者本人可见');

  // 4. A 列举 default：能看到自己的文件，且字段最小化
  const aDefault = await call(env, '/plugins/cloud-drive/list?roomId=default', { headers: authA });
  assert.equal(aDefault.status, 200);
  assert.equal(aDefault.data.files.length, 1);
  assert.equal(aDefault.data.files[0].fileId, privateFileId);
  assert.ok(!Object.prototype.hasOwnProperty.call(aDefault.data.files[0], 'uploaderCode'), '我的文件列表不应回传 uploaderCode');

  // 5. A 不带 roomId 列举：只回自己的记录
  const aAll = await call(env, '/plugins/cloud-drive/list', { headers: authA });
  assert.equal(aAll.status, 200);
  assert.equal(aAll.data.files.length, 1);
  assert.equal(aAll.data.files[0].fileId, privateFileId);

  // 6. B 下载 A 的私有文件 → 403
  const bDlPrivate = await call(env, `/plugins/cloud-drive/download?fileId=${encodeURIComponent(privateFileId)}`, { headers: authB });
  assert.equal(bDlPrivate.status, 403, '非上传者不得下载 default 私有房间文件');
  assert.equal(bDlPrivate.data.error, 'private_room_forbidden');

  // 7. A 下载自己的私有文件 → 200 且密文原样
  const aDlPrivate = await call(env, `/plugins/cloud-drive/download?fileId=${encodeURIComponent(privateFileId)}`, { headers: authA });
  assert.equal(aDlPrivate.status, 200);
  assert.equal(aDlPrivate.data.cipherB64, Buffer.from('CIPHER_private-a').toString('base64'));

  // 8. 群/会话房间：A 上传 grp-x；B 按房间列举与下载仍可用（既有成员共享语义，不破坏正常群聊云盘）
  const upGroup = await call(env, '/plugins/cloud-drive/upload', { method: 'POST', headers: authA, body: uploadBody('grp-x', 'group-a') });
  assert.equal(upGroup.status, 200);
  const groupFileId = upGroup.data.file.fileId;

  const bListGroup = await call(env, '/plugins/cloud-drive/list?roomId=grp-x', { headers: authB });
  assert.equal(bListGroup.status, 200);
  assert.equal(bListGroup.data.files.length, 1, '群房间成员可按 roomId 列举（服务端无成员表，roomId 即范围）');
  assert.equal(bListGroup.data.files[0].fileId, groupFileId);

  const bDlGroupWrongRoom = await call(env, `/plugins/cloud-drive/download?fileId=${encodeURIComponent(groupFileId)}&roomId=grp-y`, { headers: authB });
  assert.equal(bDlGroupWrongRoom.status, 403, '显式 roomId 与文件所属房间不一致必须 403');
  assert.equal(bDlGroupWrongRoom.data.error, 'room_mismatch');

  const bDlGroup = await call(env, `/plugins/cloud-drive/download?fileId=${encodeURIComponent(groupFileId)}&roomId=grp-x`, { headers: authB });
  assert.equal(bDlGroup.status, 200);
  assert.equal(bDlGroup.data.cipherB64, Buffer.from('CIPHER_group-a').toString('base64'));

  // 9. B 不带 roomId 列举仍然看不到 grp-x 的文件（全服枚举被关闭）
  const bAllAfterGroup = await call(env, '/plugins/cloud-drive/list', { headers: authB });
  assert.equal(bAllAfterGroup.status, 200);
  assert.deepEqual(bAllAfterGroup.data.files, [], '不带 roomId 的 list 不得因存在群文件而泄露');

  for (const dir of tempDirs) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  console.log('汇总：9/9 通过｜覆盖=匿名401, 无roomId仅本人且最小字段, default房间仅上传者, 私有文件越权下载403, 本人下载200, 群房间按roomId列举/下载, 跨房间roomId 403, 全服枚举关闭');
  console.log('PASS');
}

run().catch(err => {
  console.error('FAIL', err && err.stack || err);
  process.exit(1);
});
