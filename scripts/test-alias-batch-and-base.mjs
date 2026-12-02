// chat for world · AliasDO /resolve-batch 批量扇出 + 公共内核（runtime/base.js）回归门禁（小P-A Sprint3A）
//
// 覆盖：
// 1. runtime/base.js：jsonResponse 四个 CORS 预设与原行为逐字节一致、internalHeaders/randomHex/
//    timingSafeEqualStr/fetchWithTimeout 单测。
// 2. AliasDO /resolve-batch：同桶批量解析正确；worker 的 handleFanout 按 aliasShardOf 分桶，
//    每桶只发 1 次批量调用（对比逐目标调用数显著下降）。
// 纯 Node 22+、零外网依赖。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  JSON_CORS,
  jsonResponse,
  internalHeaders,
  fetchWithTimeout,
  randomHex,
  timingSafeEqualStr
} from '../server/src/runtime/base.js';
import { AliasDO } from '../server/src/alias-do.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { aliasShardOf } from '../server/src/shard.js';
import { signSessionToken } from '../server/src/auth.js';
import worker from '../server/src/worker.js';

const ADMIN_TOK = 'alias-batch-admin';
const SESS_SECRET = 'alias-batch-session';
const tempDirs = [];

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-alias-batch-'));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_SECRET,
    CFW_ENV: 'test',
    CFW_NODE_ID: 'alias-batch-node',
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
  return { env, dir };
}

// 只记录 ALIAS 调用，其余原样转发
function recordingAliasNamespace(ns, sink) {
  return {
    idFromName: ns.idFromName,
    instantiate: ns.instantiate,
    get(id) {
      const stub = ns.get(id);
      const name = (id && id.name) || String(id);
      return {
        fetch: async req => {
          const url = new URL(req.url);
          sink.push({ id: name, path: url.pathname });
          return stub.fetch(req);
        }
      };
    }
  };
}

// 内部 AliasDO 调用：整条目录都是内部接缝，必须携带 x-internal-admin。
function aliasPost(inst, sub, body) {
  return inst.fetch(new Request('https://internal/alias' + sub, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_TOK },
    body: JSON.stringify(body)
  }));
}

function legacyCodesInSameBucket(bucket, count) {
  const out = [];
  for (let i = 0; out.length < count && i < 1_000_000; i++) {
    const old = String(i).padStart(6, '0');
    if (String(aliasShardOf(old)) === String(bucket)) out.push(old);
  }
  return out;
}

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

/* ------------------ 1. 公共内核单测 ------------------ */

await gate('jsonResponse 预设与拆分前 CORS 头一致', () => {
  const core = jsonResponse({ ok: true }, 200, 'core');
  assert.equal(core.headers.get('access-control-allow-methods'), JSON_CORS.core.allowMethods);
  assert.equal(core.headers.get('access-control-allow-methods'), 'GET,POST,DELETE,OPTIONS');
  assert.equal(core.headers.get('access-control-allow-headers'), 'content-type,authorization,x-admin-token');
  assert.equal(core.headers.get('access-control-expose-headers'), 'retry-after');

  const plugin = jsonResponse({}, 200, 'plugin');
  assert.equal(plugin.headers.get('access-control-allow-methods'), 'GET,POST,OPTIONS');
  assert.match(plugin.headers.get('access-control-allow-headers'), /x-group-token/);

  const cluster = jsonResponse({}, 200, 'cluster', { 'x-cfw-cluster-path': '1->2' });
  assert.equal(cluster.headers.get('access-control-expose-headers'), 'retry-after,x-cfw-cluster-path');
  assert.equal(cluster.headers.get('x-cfw-cluster-path'), '1->2');

  const fed = jsonResponse({}, 200, 'federation');
  assert.equal(fed.headers.get('access-control-allow-headers'), 'content-type,authorization,x-admin-token,x-peer-from,x-federation-token');
  assert.equal(fed.headers.get('access-control-expose-headers'), null, 'federation 预设原本没有 expose 头');
});

await gate('internalHeaders / randomHex / timingSafeEqualStr 基础语义', () => {
  const h = internalHeaders({ ADMIN_RESET_TOKEN: 'tok' });
  assert.equal(h['x-internal-admin'], 'tok');
  assert.equal(h['content-type'], 'application/json; charset=utf-8');
  assert.deepEqual(internalHeaders({}), { 'content-type': 'application/json; charset=utf-8', 'x-internal-admin': '' });

  assert.match(randomHex(8), /^[0-9a-f]{16}$/);
  assert.equal(randomHex(4).length, 8);

  assert.equal(timingSafeEqualStr('abc', 'abc'), true);
  assert.equal(timingSafeEqualStr('abc', 'abd'), false);
  assert.equal(timingSafeEqualStr('abc', 'abcd'), false);
});

await gate('fetchWithTimeout 超时中止', async () => {
  const server = http.createServer((req, res) => {
    setTimeout(() => { res.writeHead(200); res.end('late'); }, 200);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await assert.rejects(fetchWithTimeout(`http://127.0.0.1:${port}/slow`, {}, 50), /AbortError|aborted|This operation was aborted|abort/i);
  } finally {
    server.close();
  }
});

/* ------------------ 2. /resolve-batch 行为 ------------------ */

await gate('AliasDO /resolve-batch 返回批量结果（含未找到与跨桶拒绝）', async () => {
  const { env } = makeEnv();
  const codes = legacyCodesInSameBucket('7', 3);
  assert.equal(codes.length, 3);
  const inst = env.ALIAS.get(env.ALIAS.idFromName('alias-7'));
  for (const old of codes.slice(0, 2)) {
    assert.equal((await aliasPost(inst, '/claim', { old, routeId: '1100001' })).status, 200);
    assert.equal((await aliasPost(inst, '/commit', { old, routeId: '1100001' })).status, 200);
  }
  // 不属于本桶的条目：单独构造一个，并混入批次验证「只影响该条目」
  const foreign = (() => {
    for (let i = 0; i < 100000; i++) {
      const old = String(i).padStart(6, '0');
      if (String(aliasShardOf(old)) !== '7') return old;
    }
    return null;
  })();
  assert.ok(foreign);
  const res = await aliasPost(inst, '/resolve-batch', {
    targets: [...codes, foreign]
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 4);
  assert.equal(body.resolved[codes[0]].found, true);
  assert.equal(body.resolved[codes[0]].routeId, '1100001');
  assert.equal(body.resolved[codes[2]].found, false);
  assert.equal(body.resolved[foreign].ok, false, '跨桶条目应被拒但不影响同批其他条目');
});

/* ------------------ 3. handleFanout 按桶合并调用 ------------------ */

await gate('handleFanout 20 个同桶旧码只发 1 次 /resolve-batch', async () => {
  const { env } = makeEnv();
  const bucket = aliasShardOf('000001') || '0';
  const codes = legacyCodesInSameBucket(bucket, 20);
  assert.equal(codes.length, 20, '夹具必须找到 20 个同桶旧码');

  const inst = env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket));
  for (const old of codes) {
    assert.equal((await aliasPost(inst, '/claim', { old, routeId: '1100001' })).status, 200);
    assert.equal((await aliasPost(inst, '/commit', { old, routeId: '1100001' })).status, 200);
  }

  const aliasCalls = [];
  env.ALIAS = recordingAliasNamespace(env.ALIAS, aliasCalls);

  const token = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, SESS_SECRET)).token;
  const fan = await worker.fetch(new Request('https://batch.test/relay/fanout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ from: '1100001', targets: codes, data: { t: 'ping' } })
  }), env);
  const body = await fan.json();
  assert.equal(fan.status, 200, JSON.stringify(body));
  assert.equal(body.totalTargets, 20);
  assert.equal(body.results.length, 20);
  const batchCalls = aliasCalls.filter(c => c.path.endsWith('/resolve-batch'));
  assert.equal(batchCalls.length, 1, `同桶 20 个目标应只发 1 次批量调用，实际 ${JSON.stringify(aliasCalls)}`);
  assert.equal(aliasCalls.filter(c => c.path.endsWith('/resolve')).length, 0, '不应再走逐目标 /resolve');
});

await gate('handleFanout 多桶目标按桶分组，每桶一次批量调用', async () => {
  const { env } = makeEnv();
  const bucketA = String(aliasShardOf('000010'));
  const bucketB = (() => {
    for (let i = 20; i < 100000; i++) {
      const old = String(i).padStart(6, '0');
      if (String(aliasShardOf(old)) !== bucketA) return String(aliasShardOf(old));
    }
    return null;
  })();
  assert.ok(bucketB, '夹具需要第二个桶');
  const codesA = legacyCodesInSameBucket(bucketA, 5);
  const codesB = legacyCodesInSameBucket(bucketB, 4);
  const all = [...codesA, ...codesB, '1100001']; // 混入一个非旧码

  for (const [b, codes] of [[bucketA, codesA], [bucketB, codesB]]) {
    const inst = env.ALIAS.get(env.ALIAS.idFromName('alias-' + b));
    for (const old of codes) {
      assert.equal((await aliasPost(inst, '/claim', { old, routeId: '1100001' })).status, 200);
      assert.equal((await aliasPost(inst, '/commit', { old, routeId: '1100001' })).status, 200);
    }
  }

  const aliasCalls = [];
  env.ALIAS = recordingAliasNamespace(env.ALIAS, aliasCalls);

  const token = (await signSessionToken({ code: '1100001', fp: 'fp-a' }, SESS_SECRET)).token;
  const fan = await worker.fetch(new Request('https://batch.test/relay/fanout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ from: '1100001', targets: all, data: { t: 'ping' } })
  }), env);
  const body = await fan.json();
  assert.equal(fan.status, 200, JSON.stringify(body));
  assert.equal(body.results.length, all.length);
  const batchCalls = aliasCalls.filter(c => c.path.endsWith('/resolve-batch'));
  assert.equal(batchCalls.length, 2, `两个桶应各 1 次批量调用，实际 ${JSON.stringify(aliasCalls)}`);
  const bucketsHit = new Set(batchCalls.map(c => c.id));
  assert.equal(bucketsHit.size, 2);
  assert.equal(aliasCalls.filter(c => c.path.endsWith('/resolve')).length, 0);
});

for (const dir of tempDirs) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

console.log('');
if (failures.length) {
  console.error(`汇总：${passed}/${passed + failures.length} 通过`);
  for (const f of failures) console.error(`失败项：${f.name}\n${f.err && f.err.stack || f.err}`);
  process.exit(1);
}
console.log(`汇总：${passed}/${passed} 通过｜覆盖=base 预设/内部头/随机hex/常量时间比较/超时fetch, /resolve-batch 正确性, fanout 同桶合并与多桶分组`);
console.log('PASS');
