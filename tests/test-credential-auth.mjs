// chat for world · 身份码凭证与双维防暴力冷却门禁（G4-K08，plan.md §14.1 / §14.5）
//
// 为什么必须单独钉死这些性质：
// 1. 保留 CFW 品牌前缀后随机部分仅 8 位 base32 ≈ 40 bit，抗猜测绝不能靠熵，
//    必须靠「校验位当场拦错字」+「IP 与昵称双维度连续失败冷却锁定」+「边缘限流」；
// 2. 新账号注册不再要求传本地密码给服务器（本地密码只管本机与迁移，身份码管设备与服务器握手）；
// 3. 服务端绝不存明文 credentialCode，只存加盐哈希，且不出现在任何管理面响应里。
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import {
  CRED_ALPHABET,
  generateCredentialCode,
  validateCredentialCode,
  AUTH_FAIL_LOCK_THRESHOLD
} from '../server/src/auth.js';
import { parseRouteId } from '../server/src/shard.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const TOKEN = 'k08-gate-admin-token';
const api = apiFor('https://cred.test');
const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

let ipSeq = 10;
function freshIp() { return { 'cf-connecting-ip': `198.51.100.${(ipSeq++ % 230) + 10}` }; }
function internalHeaders() { return { 'x-internal-admin': TOKEN }; }

function buildEnv() {
  const calls = [];
  const env = { ADMIN_RESET_TOKEN: TOKEN, CFW_ENV: 'dev' };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', calls, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', calls, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  return { env, calls };
}

async function joinThreeRanks(env) {
  const admin = env.ADMIN.instantiate('global');
  for (const rank of [1, 2, 7]) {
    const r = await out(await admin.fetch(api('/admin/cluster/join', 'POST', { rank }, internalHeaders())));
    assert.equal(r.status, 200);
  }
}

/* ── C-01 身份码格式、去歧义字符表与校验位拦错字 ────────────────── */
await gate('C-01 12 位 CFW 身份码格式、去歧义字符表；任意单字符错字与相邻换位 100% 被校验位拦下', async () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const { normalized, compact } = generateCredentialCode();
    assert.match(normalized, /^CFW[0-9A-HJKMNP-TV-Z]-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(/[ILOU]/.test(compact), false, `包含易混字符：${normalized}`);
    seen.add(compact);
    const ok = validateCredentialCode(normalized);
    assert.equal(ok.ok, true);
    assert.equal(ok.normalized, normalized);
    // 支持手输小写与空格变体
    assert.equal(validateCredentialCode(normalized.toLowerCase().replace(/-/g, ' ')).normalized, normalized);
  }
  assert.ok(seen.size >= 198, `200 次生成重复过多：${seen.size}`);

  // 单字符错字：改任意 payload 字符必被 checksum 拦下
  const sample = generateCredentialCode().compact;
  for (let pos = 4; pos < sample.length; pos++) {
    const origIdx = CRED_ALPHABET.indexOf(sample[pos]);
    const altChar = CRED_ALPHABET[(origIdx + 1) % 32];
    const mutated = sample.slice(0, pos) + altChar + sample.slice(pos + 1);
    const res = validateCredentialCode(mutated);
    assert.equal(res.ok, false, `第 ${pos} 位单字符错字未被拦下：${mutated}`);
    assert.equal(res.reason, 'checksum');
  }
  // 相邻换位（两个不同字符互换）必被 checksum 拦下
  for (let pos = 4; pos < sample.length - 1; pos++) {
    if (sample[pos] === sample[pos + 1]) continue;
    const swapped = sample.slice(0, pos) + sample[pos + 1] + sample[pos] + sample.slice(pos + 2);
    const res = validateCredentialCode(swapped);
    assert.equal(res.ok, false, `第 ${pos}/${pos + 1} 位相邻换位未被拦下：${swapped}`);
    assert.equal(res.reason, 'checksum');
  }
  assert.equal(validateCredentialCode('XXX7-3K9M-2QX4').reason, 'prefix');
  assert.equal(validateCredentialCode('CFW7-3K9M').reason, 'format');
});

/* ── C-02 无密码注册即签发身份码，服务端绝不存明文 ──────────────── */
await gate('C-02 新账号无需传密码即可注册并拿到 12 位身份码；服务端仅存加盐哈希不存明文', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  const id = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp: 'fp-cred-only',
    pub: { x25519: 'pub-cred-only' },
    deviceId: 'win:cred-dev-0001',
    platform: 'windows',
    deviceLabel: '我的电脑'
  }, freshIp()), env));
  assert.equal(id.status, 200, JSON.stringify(id.body));
  assert.ok(validateCredentialCode(id.body.credentialCode).ok, `未返回合法身份码：${JSON.stringify(id.body)}`);

  const rank = parseRouteId(id.body.code).server;
  const stored = await env.REGISTRY.instantiate(`user-${rank}`).state.storage.get('user:' + id.body.code);
  assert.ok(stored.credSalt && stored.credHash, '未落盘加盐哈希');
  assert.equal(stored.credentialCode, undefined, '明文身份码被写进了存储');
  assert.equal(JSON.stringify(stored).includes(id.body.credentialCode.replace(/-/g, '')), false, '存储中出现明文身份码');
  assert.equal(stored.passwordHash, undefined, '无密码注册不应产生 passwordHash');
});

/* ── C-03 新设备凭「云端昵称 + 12 位身份码」登录；错字零 DO 调用 ── */
await gate('C-03 错字在边缘 400 且零 DO 调用；正确身份码登录并登记第二台设备', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const id = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp: 'fp-cred-login', pub: { x25519: 'pub-cred-login' },
    deviceId: 'win:cred-win-0001', platform: 'windows', deviceLabel: '主电脑'
  }, freshIp()), env));
  const cred = id.body.credentialCode;
  const boot = await out(await worker.fetch(api('/registry/bootstrap', 'POST', {
    code: id.body.code, nick: '身份码鲸', vc: '1234'
  }, freshIp()), env));
  assert.equal(boot.status, 200);

  // 故意改坏最后一位 → 边缘 400 且零 DO 调用
  const badChar = CRED_ALPHABET[(CRED_ALPHABET.indexOf(cred.at(-1)) + 1) % 32];
  const typo = cred.slice(0, -1) + badChar;
  calls.length = 0;
  const typoRes = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '身份码鲸', credentialCode: typo
  }, freshIp()), env));
  assert.equal(typoRes.status, 400, `错字未被边缘 400 拦下：${JSON.stringify(typoRes.body)}`);
  assert.equal(calls.length, 0, '错字身份码仍然触达了 DO');

  // 另一个合法但非本人的身份码 → 403
  const otherCred = generateCredentialCode().normalized;
  const wrongRes = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '身份码鲸', credentialCode: otherCred
  }, freshIp()), env));
  assert.equal(wrongRes.status, 403);

  // 正确身份码（小写 + 空格变体）→ 200 并登记第二台设备
  const ok = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '身份码鲸',
    credentialCode: cred.toLowerCase().replace(/-/g, ' '),
    deviceId: 'android:cred-and-0001', platform: 'android', deviceLabel: '新手机'
  }, freshIp()), env));
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.code, id.body.code);
  assert.equal(ok.body.authMethod, 'credentialCode');
  assert.equal(ok.body.devices.length, 2);
});

/* ── C-04 双维度（IP + 昵称）连续失败冷却锁定 ──────────────────── */
await gate('C-04 IP 与昵称双维度连续失败 5 次触发 429 冷却锁定且零 DO 调用；成功不重置 IP 计数', async () => {
  const { env, calls } = buildEnv();
  await joinThreeRanks(env);
  const u1 = await out(await worker.fetch(api('/registry/identity', 'POST', { fp: 'fp-lock-1', pub: { x25519: 'p1' } }, freshIp()), env));
  await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: u1.body.code, nick: '冷却鲸甲' }, freshIp()), env));
  const u2 = await out(await worker.fetch(api('/registry/identity', 'POST', { fp: 'fp-lock-2', pub: { x25519: 'p2' } }, freshIp()), env));
  await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: u2.body.code, nick: '冷却鲸乙' }, freshIp()), env));

  // 维度一（按昵称）：不同 IP 围攻同一个昵称 5 次 → 第 6 次即使换新 IP 也直接 429 且零 DO 调用
  for (let i = 0; i < AUTH_FAIL_LOCK_THRESHOLD; i++) {
    const r = await out(await worker.fetch(api('/registry/login', 'POST', {
      nick: '冷却鲸甲', credentialCode: generateCredentialCode().normalized
    }, freshIp()), env));
    assert.equal(r.status, 403, `第 ${i + 1} 次应为 403，实际 ${r.status}`);
  }
  calls.length = 0;
  const nickLocked = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '冷却鲸甲', credentialCode: u1.body.credentialCode
  }, freshIp()), env));
  assert.equal(nickLocked.status, 429, '昵称维度连续失败 5 次后未进入冷却锁定');
  assert.equal(calls.length, 0, '昵称冷却期间仍然触达了 DO');

  // 维度二（按 IP）：同一攻击 IP 对另一个昵称连错 4 次 → 先用正确身份码登一次小号 → 再错 1 次仍凑满 5 次锁 IP
  const attackerIp = { 'cf-connecting-ip': '203.0.113.200' };
  for (let i = 0; i < AUTH_FAIL_LOCK_THRESHOLD - 1; i++) {
    const r = await out(await worker.fetch(api('/registry/login', 'POST', {
      nick: '冷却鲸乙', credentialCode: generateCredentialCode().normalized
    }, attackerIp), env));
    assert.equal(r.status, 403);
  }
  // 登录成功清昵称计数，但不清 IP 计数
  const ownOk = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '冷却鲸乙', credentialCode: u2.body.credentialCode
  }, attackerIp), env));
  assert.equal(ownOk.status, 200);
  // 再错 1 次，IP 累计满 5 次进入锁定
  const fifth = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '冷却鲸乙', credentialCode: generateCredentialCode().normalized
  }, attackerIp), env));
  assert.equal(fifth.status, 403);

  calls.length = 0;
  const ipLocked = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '冷却鲸乙', credentialCode: u2.body.credentialCode
  }, attackerIp), env));
  assert.equal(ipLocked.status, 429, 'IP 维度在中间成功一次后被攻击者清零，未触发冷却');
  assert.equal(calls.length, 0, 'IP 冷却期间仍然触达了 DO');
});

/* ── C-05 存量老密码账号登录后自动补发 12 位身份码 ──────────────── */
await gate('C-05 存量旧密码账号登录后自动补发身份码，此后可凭身份码无密码登录', async () => {
  const { env } = buildEnv();
  await joinThreeRanks(env);
  // 模拟一个只有 passwordHash、没有 credHash 的老账号
  const oldId = await out(await worker.fetch(api('/registry/identity', 'POST', {
    fp: 'fp-old-pw', pub: { x25519: 'pub-old-pw' },
    password: 'old-password-123', recovery: { salt: 's', iv: 'i', ct: 'c' }
  }, freshIp()), env));
  await out(await worker.fetch(api('/registry/bootstrap', 'POST', { code: oldId.body.code, nick: '老密鲸' }, freshIp()), env));
  const rank = parseRouteId(oldId.body.code).server;
  const store = env.REGISTRY.instantiate(`user-${rank}`).state.storage;
  const rec = await store.get('user:' + oldId.body.code);
  delete rec.credSalt;
  delete rec.credHash;
  await store.put('user:' + oldId.body.code, rec);

  const upgraded = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '老密鲸', password: 'old-password-123'
  }, freshIp()), env));
  assert.equal(upgraded.status, 200, JSON.stringify(upgraded.body));
  assert.ok(validateCredentialCode(upgraded.body.credentialCode).ok, '老账号登录后未自动补发身份码');

  // 随后直接凭新身份码登录（不再传 password）
  const next = await out(await worker.fetch(api('/registry/login', 'POST', {
    nick: '老密鲸', credentialCode: upgraded.body.credentialCode
  }, freshIp()), env));
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(next.body.authMethod, 'credentialCode');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=3 个 rank（1/2/7）`
  + `｜覆盖=12位CFW校验位防单错字与相邻换位,无密码注册签发且只存哈希,错字边缘400零DO,`
  + `身份码登录登记设备,IP+昵称双维失败冷却且成功不清IP计数,老密码账号平滑补发身份码`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
