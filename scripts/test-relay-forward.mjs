// chat for world · 服务器网络多跳中继协议留位门禁（G4-K10，plan.md §14 / appeal.md §3 第 8 条）
//
// 本轮只做协议留位、不实现跨集群转发，但必须用门禁钉死三条底线：
// 1. hopLimit 必须为 1..8 正整数，<=0 或越界立即 400 拒绝，合法请求回传递减后的 nextHopLimit；
// 2. 跨集群转发路径严禁 stash() 或写任何持久化存储（零持久化「烫手山芋」原则）；
// 3. 只有 /relay/forward 开放协议留位，/signal/forward 一律拒绝（SignalDO 带离线暂存语义，不可混用）。
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { RelayDO, SignalDO, RegistryDO, MAX_FORWARD_HOPS } from '../server/src/dos.js';
import { apiFor, out, namespaceFor } from './lib/server-doubles.mjs';

const api = apiFor('https://forward.test');
const gates = [];
async function gate(name, fn) {
  try { await fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

function buildEnv() {
  const calls = [];
  const env = { CFW_ENV: 'dev' };
  env.RELAY = namespaceFor(RelayDO, 'RELAY', calls, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', calls, env);
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', calls, env);
  return { env, calls };
}

/* ── F-01 hopLimit 边界校验 ─────────────────────────────────────── */
await gate('F-01 /relay/forward 拒绝非法或耗尽的 hopLimit（0 / 负数 / 超上限 / 非整数）', async () => {
  const { env } = buildEnv();
  for (const badHop of [0, -1, MAX_FORWARD_HOPS + 1, 1.5, '3', null, undefined]) {
    const res = await out(await worker.fetch(api('/relay/forward', 'POST', {
      nextHop: 'cluster-b.example', hopLimit: badHop, payload: { ct: 'x' }
    }), env));
    assert.equal(res.status, 400, `非法 hopLimit=${JSON.stringify(badHop)} 未返回 400（实际 ${res.status}）`);
  }
  const noNext = await out(await worker.fetch(api('/relay/forward', 'POST', {
    hopLimit: 3, payload: { ct: 'x' }
  }), env));
  assert.equal(noNext.status, 400, '缺少 nextHop 未返回 400');
});

/* ── F-02 合法请求返回 501 + nextHopLimit 递减 + 零持久化 ────────── */
await gate('F-02 合法 /relay/forward 返回 501 留位、nextHopLimit=hopLimit-1 且零存储写入', async () => {
  const { env } = buildEnv();
  const res = await out(await worker.fetch(api('/relay/forward', 'POST', {
    nextHop: 'cluster-b.example', hopLimit: 4, payload: { ct: 'opaque-onion-ciphertext' }
  }), env));
  assert.equal(res.status, 501, `预期 501 协议留位，实际 ${res.status}`);
  assert.equal(res.body.protocol, 'cfw-forward-v1');
  assert.equal(res.body.nextHopLimit, 3, 'hopLimit 未正确递减');
  assert.equal(res.body.persisted, false, '未声明零持久化');

  // 验证 RelayDO 存储中写入条数为 0（绝不调用 stash）
  for (const inst of env.RELAY.instances.values()) {
    assert.equal(inst.state.storage.values.size, 0, '跨集群转发路径写入了持久化存储（违反零持久化原则）');
  }
});

/* ── F-03 超大载荷 413 且 /signal/forward 被拒绝 ────────────────── */
await gate('F-03 超大载荷返回 413；/signal/forward 不开放（SignalDO 带暂存语义）', async () => {
  const { env, calls } = buildEnv();
  const huge = await out(await worker.fetch(api('/relay/forward', 'POST', {
    nextHop: 'cluster-b.example', hopLimit: 2, payload: { ct: 'a'.repeat(130000) }
  }), env));
  assert.equal(huge.status, 413, `超大转发载荷未返回 413（实际 ${huge.status}）`);

  calls.length = 0;
  const sigForward = await out(await worker.fetch(api('/signal/forward', 'POST', {
    nextHop: 'cluster-b.example', hopLimit: 2, payload: { ct: 'x' }
  }), env));
  assert.equal(sigForward.status, 400, '/signal/forward 未被拒绝');
  assert.equal(calls.length, 0, '/signal/forward 触达了 SignalDO');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜覆盖=hopLimit边界(1..${MAX_FORWARD_HOPS}),501协议留位与hopLimit递减,零持久化不stash,超大载荷413,/signal/forward禁用`);
if (failed.length) { console.log('失败项：' + failed.map(item => item.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
