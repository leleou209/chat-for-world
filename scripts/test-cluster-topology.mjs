// Build 172 多节点实机 HTTP 集群可调图拓扑 & 严格逻辑树优先转发全套验证
// 覆盖：
// 1. 4 个真实独立 HTTP 微服务器（Hub-1 Center + Hub-2 区域骨干 + Leaf-A + Leaf-B）跨进程真实多跳转发；
// 2. 硬铁律验证：Leaf-A(rank 3, parent=1) → Leaf-B(rank 4, parent=2) 即便配置了 weight=1 的直连边，
//    在逻辑树优先模式下也必须严格服从 [3 -> 1 -> 2 -> 4]，绝不抄近道；
// 3. 区域内闭环验证：UK-Leaf-B(4) → UK-Leaf-C(5) 经由 UK-Hub(2) 闭环 [4 -> 2 -> 5]，绝不绕行新加坡(1)；
// 4. 双链路优先级与自动降级：Hub-1 → Hub-2 优先走 internalEndpoint（阿里云内网/BGP），内网断时自动切 publicEndpoint 且不改跳序；
// 5. 纯运作器安全边界：远程 worker 节点 /admin/* 全部 404，/cluster/* 无令牌 401；
// 6. 严格拓扑拒绝：骨干边断开且 strictTopology=true 时明确拒发（503 no-topology-path），绝不私自直连；
// 7. 多核大服双口径：1核 Center 纳管 >=10 核后 /health 与 trust-wall probeTargetServer 正确识别为 >=10 核大服；
// 8. 逻辑树防环：parentRank 成环直接 409 拒绝。
import assert from 'node:assert/strict';
import http from 'node:http';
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
import { probeTargetServer } from '../server/src/trust-wall.js';

const SHARED_ADMIN = 'cluster-admin-secret-172';
const SHARED_CLUSTER = 'cluster-internal-secret-172';
const SHARED_SESSION = 'cluster-session-secret-172';

const serversToClose = [];
const tempDirs = [];

async function startNodeInstance({ nodeId, role, selfRank, tier, region, modules = '', cores = 1 }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cfw-topo-${nodeId}-`));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: SHARED_ADMIN,
    CLUSTER_INTERNAL_TOKEN: SHARED_CLUSTER,
    SESSION_SECRET: SHARED_SESSION,
    CFW_ENV: 'test',
    CFW_NODE_ID: nodeId,
    CFW_ROLE: role,
    CFW_MODULES: modules,
    CFW_CORES: String(cores),
    CFW_SELF_RANK: String(selfRank),
    CFW_TIER: tier,
    CFW_REGION: region,
    CFW_PUBLIC_URL: ''
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO],
    ['ADMIN', AdminDO],
    ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO],
    ['SIGNAL', SignalDO],
    ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }

  let internalHits = 0;
  const makeServer = (tag) => http.createServer(async (req, res) => {
    if (tag === 'internal') internalHits++;
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const bodyBuf = Buffer.concat(chunks);
    const url = `http://127.0.0.1:${req.socket.localPort}${req.url || '/'}`;
    const init = { method: req.method, headers: req.headers };
    if (req.method !== 'GET' && req.method !== 'HEAD' && bodyBuf.length) init.body = bodyBuf;
    const response = await worker.fetch(new Request(url, init), env);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    const ab = await response.arrayBuffer();
    res.end(Buffer.from(ab));
  });

  const pubSrv = makeServer('public');
  const intSrv = makeServer('internal');
  await new Promise(resolve => pubSrv.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => intSrv.listen(0, '127.0.0.1', resolve));
  serversToClose.push(pubSrv, intSrv);

  const pubUrl = `http://127.0.0.1:${pubSrv.address().port}`;
  const intUrl = `http://127.0.0.1:${intSrv.address().port}`;
  env.CFW_PUBLIC_URL = pubUrl;

  return {
    nodeId,
    selfRank,
    env,
    pubUrl,
    intUrl,
    getInternalHits: () => internalHits,
    resetInternalHits: () => { internalHits = 0; }
  };
}

async function reqJson(url, { method = 'GET', headers = {}, body } = {}) {
  const init = {
    method,
    headers: { 'content-type': 'application/json', ...headers }
  };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await fetch(url, init);
  const data = await res.json().catch(() => null);
  return { status: res.status, headers: res.headers, data };
}

async function main() {
  console.log('=== Build 172: Cluster Topology & Strict Logical Tree Routing Tests ===');

  // 1. 启动 4 个真实独立 HTTP 节点：SG-Root(1) + UK-Hub(2) + Leaf-A(3, parent=1) + Leaf-B(4, parent=2)
  const sgRoot = await startNodeInstance({ nodeId: 'sg-root', role: 'center', selfRank: 1, tier: 'root', region: 'sg', modules: 'center,federation', cores: 2 });
  const ukHub = await startNodeInstance({ nodeId: 'uk-hub', role: 'worker', selfRank: 2, tier: 'hub', region: 'uk' });
  const leafA = await startNodeInstance({ nodeId: 'leaf-a', role: 'worker', selfRank: 3, tier: 'leaf', region: 'edge-near' });
  const leafB = await startNodeInstance({ nodeId: 'leaf-b', role: 'worker', selfRank: 4, tier: 'leaf', region: 'edge-near' });

  const adminHeaders = { 'x-admin-token': SHARED_ADMIN };

  // 验证纯运作器（worker）管理面严格 404，内部集群接口无令牌严格 401
  const wAdmin = await reqJson(`${ukHub.pubUrl}/admin/topology`, { headers: adminHeaders });
  assert.equal(wAdmin.status, 404, 'pure worker must 404 /admin/topology');
  const wUnauth = await reqJson(`${ukHub.pubUrl}/cluster/ping`);
  assert.equal(wUnauth.status, 401, 'unauthenticated /cluster/ping must 401');
  console.log('  [PASS] 1. Pure worker /admin/* 404 & /cluster/* 401 security boundary');

  // 2. 在 Center 上登记 4 个核与树形拓扑
  for (const node of [
    { rank: 1, nodeId: 'sg-root', label: '新加坡主干', kind: 'local', tier: 'root', region: 'sg', parentRank: null, publicEndpoint: sgRoot.pubUrl, internalEndpoint: sgRoot.intUrl },
    { rank: 2, nodeId: 'uk-hub', label: '英国骨干核', kind: 'remote', tier: 'hub', region: 'uk', parentRank: null, publicEndpoint: ukHub.pubUrl, internalEndpoint: ukHub.intUrl },
    { rank: 3, nodeId: 'leaf-a', label: '相邻小核A', kind: 'remote', tier: 'leaf', region: 'edge-near', parentRank: 1, publicEndpoint: leafA.pubUrl },
    { rank: 4, nodeId: 'leaf-b', label: '相邻小核B', kind: 'remote', tier: 'leaf', region: 'edge-near', parentRank: 2, publicEndpoint: leafB.pubUrl }
  ]) {
    const r = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, { method: 'POST', headers: adminHeaders, body: node });
    assert.equal(r.status, 200, `upsert node ${node.rank} failed: ${JSON.stringify(r.data)}`);
  }

  // 配置骨干高速边 SG-Root(1) ↔ UK-Hub(2)
  const e1 = await reqJson(`${sgRoot.pubUrl}/admin/topology/edge`, {
    method: 'POST', headers: adminHeaders,
    body: { from: 1, to: 2, kind: 'vpc-internal', weight: 10, bidirectional: true }
  });
  assert.equal(e1.status, 200);

  // 故意再加一条极低权重（w=1）的 Leaf-A(3) ↔ Leaf-B(4) 近邻直连边，检验严格树服从！
  const eShortcut = await reqJson(`${sgRoot.pubUrl}/admin/topology/edge`, {
    method: 'POST', headers: adminHeaders,
    body: { from: 3, to: 4, kind: 'direct-public', weight: 1, bidirectional: true }
  });
  assert.equal(eShortcut.status, 200);

  // 3. 验证防环保护：禁止把 rank 1 的 parentRank 设成它的子叶 rank 3
  const cycleRes = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, {
    method: 'POST', headers: adminHeaders,
    body: { rank: 1, parentRank: 3 }
  });
  assert.equal(cycleRes.status, 409, 'logical tree cycle must be rejected with 409');
  console.log('  [PASS] 2. Logical tree cycle detection (409)');

  // 4. 算路预演：即便 3↔4 存在 w=1 的近邻直连边，树优先模式下必须严格走 [3, 1, 2, 4]！
  const prev34 = await reqJson(`${sgRoot.pubUrl}/admin/topology/route-preview`, {
    method: 'POST', headers: adminHeaders,
    body: { fromRank: 3, toRank: 4 }
  });
  assert.equal(prev34.status, 200);
  assert.deepEqual(prev34.data.path, [3, 1, 2, 4], 'Leaf-A -> Leaf-B MUST obey tree via Hub-1 & Hub-2!');
  assert.equal(prev34.data.enforcedBy, 'strict-logical-tree');
  console.log('  [PASS] 3. Strict logical tree precedence overrides leaf shortcut ([3 -> 1 -> 2 -> 4])');

  // 5. 探活远程核并把路由表同步下发到全部远程子核
  const probe = await reqJson(`${sgRoot.pubUrl}/admin/topology/probe`, { method: 'POST', headers: adminHeaders, body: {} });
  assert.equal(probe.status, 200);
  assert.equal(probe.data.probed, 3);
  for (const item of probe.data.results) {
    assert.equal(item.ok, true, `remote core ${item.rank} probe must succeed`);
    assert.equal(item.synced, true, `remote core ${item.rank} topology sync must succeed`);
  }
  const ukProbe = probe.data.results.find(r => r.rank === 2);
  assert.equal(ukProbe.activeChannel, 'internal', 'UK-Hub probe should prefer internalEndpoint first');
  console.log('  [PASS] 4. Center probed all 3 remote cores (internalEndpoint preferred) & pushed routing tables');

  // 6. 真实端到端消息跨 4 个独立 HTTP 进程投递：用户在 Leaf-A (3100001) 发给 Leaf-B (4200002)
  ukHub.resetInternalHits();
  const tokARes = await signSessionToken({ code: '3100001', fp: 'fp-user-a' }, SHARED_SESSION);
  const tokA = typeof tokARes === 'string' ? tokARes : tokARes.token;
  const sendRes = await reqJson(`${leafA.pubUrl}/relay/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokA}` },
    body: {
      from: '3100001',
      to: '4200002',
      data: { msgId: 'msg-tree-172', cipher: 'e2e-ciphertext-payload' }
    }
  });
  assert.equal(sendRes.status, 200, `real cross-core relay send failed: ${JSON.stringify(sendRes.data)}`);
  assert.equal(sendRes.data.ok, true);
  assert.equal(sendRes.data.clusterDelivered, true);
  assert.equal(sendRes.data.deliveredAtRank, 4);
  assert.deepEqual(sendRes.data.clusterPath, [3, 1, 2, 4], 'REAL HTTP delivery MUST traverse [3 -> 1 -> 2 -> 4]');
  assert.ok(ukHub.getInternalHits() >= 1, 'Hub-1 -> Hub-2 hop MUST use internalEndpoint (VPC/BGP fast channel)');
  console.log('  [PASS] 5. Real 4-process HTTP /relay/send traversed [3 -> 1 -> 2 -> 4] via internal VPC channel!');

  // 7. 英国区域本地闭环：新增 Leaf-C (rank 5, parentRank=2 under UK-Hub)，验证 4 -> 5 只走 [4, 2, 5] 不碰新加坡(1)
  const addC = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, {
    method: 'POST', headers: adminHeaders,
    body: { rank: 5, nodeId: 'uk-leaf-c', label: '英国子叶C', kind: 'remote', tier: 'leaf', region: 'uk', parentRank: 2, publicEndpoint: 'http://127.0.0.1:59995' }
  });
  assert.equal(addC.status, 200);
  const prev45 = await reqJson(`${sgRoot.pubUrl}/admin/topology/route-preview`, {
    method: 'POST', headers: adminHeaders,
    body: { fromRank: 4, toRank: 5 }
  });
  assert.equal(prev45.status, 200);
  assert.deepEqual(prev45.data.path, [4, 2, 5], 'UK leaves must stay inside UK via UK-Hub, never detouring to SG');
  console.log('  [PASS] 6. Regional UK express loop [4 -> 2 -> 5] completely bypasses Singapore Root');

  // 8. 双链路自动降级：把 UK-Hub 的 internalEndpoint 改成不可达端口，验证仍按 [3, 1, 2, 4] 走 publicEndpoint 成功送达！
  const breakInt = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, {
    method: 'POST', headers: adminHeaders,
    body: { rank: 2, internalEndpoint: 'http://127.0.0.1:1' }
  });
  assert.equal(breakInt.status, 200);
  await reqJson(`${sgRoot.pubUrl}/admin/topology/probe`, { method: 'POST', headers: adminHeaders, body: {} });
  const sendFallback = await reqJson(`${leafA.pubUrl}/relay/send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokA}` },
    body: { from: '3100001', to: '4200002', data: { msgId: 'msg-fallback-172', cipher: 'e2e-fallback' } }
  });
  assert.equal(sendFallback.status, 200, `public fallback hop failed: ${JSON.stringify(sendFallback.data)}`);
  assert.deepEqual(sendFallback.data.clusterPath, [3, 1, 2, 4]);
  const hub2Hop = sendFallback.data.trace.find(t => t.rank === 2);
  assert.equal(hub2Hop.viaChannel, 'public', 'when internalEndpoint fails, hop must seamlessly fallback to publicEndpoint');
  console.log('  [PASS] 7. Internal-link failure automatically falls back to publicEndpoint while keeping [3 -> 1 -> 2 -> 4]');

  // 9. 严格拓扑拒绝：删除骨干边 1↔2，Leaf-A(3) → Leaf-B(4) 必须被拒绝（绝不私自走 w=1 的叶核直连边！）
  const rmEdge = await reqJson(`${sgRoot.pubUrl}/admin/topology/edge/remove`, {
    method: 'POST', headers: adminHeaders, body: { from: 1, to: 2 }
  });
  assert.equal(rmEdge.status, 200);
  const blockedPrev = await reqJson(`${sgRoot.pubUrl}/admin/topology/route-preview`, {
    method: 'POST', headers: adminHeaders, body: { fromRank: 3, toRank: 4 }
  });
  assert.equal(blockedPrev.status, 404);
  assert.equal(blockedPrev.data.error, 'no-topology-path');
  console.log('  [PASS] 8. Strict topology blocks unauthorized leaf shortcut when backbone is cut');

  // 10. 多核大服双口径核验：死远程核（#5 探活失败）绝不计入有效核数；补足 10 个健康核后，/health 与 trust-wall 探网自动识别为 >=10 核大服！
  for (let r = 6; r <= 10; r++) {
    const add = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, {
      method: 'POST', headers: adminHeaders,
      body: { rank: r, nodeId: `leaf-${r}`, kind: 'local', tier: 'leaf', region: 'sg', parentRank: 1 }
    });
    assert.equal(add.status, 200);
  }
  const healthBefore = await reqJson(`${sgRoot.pubUrl}/health`);
  assert.equal(healthBefore.status, 200);
  assert.equal(healthBefore.data.effectiveCores, 9, 'unhealthy dead remote core #5 must NOT count toward 10-core qualification');
  assert.equal(healthBefore.data.topology.bigNodeEligible, false);

  const add11 = await reqJson(`${sgRoot.pubUrl}/admin/topology/node`, {
    method: 'POST', headers: adminHeaders,
    body: { rank: 11, nodeId: 'leaf-11', kind: 'local', tier: 'leaf', region: 'sg', parentRank: 1 }
  });
  assert.equal(add11.status, 200);

  const health = await reqJson(`${sgRoot.pubUrl}/health`);
  assert.equal(health.status, 200);
  assert.equal(health.data.effectiveCores, 10);
  assert.equal(health.data.topology.bigNodeEligible, true);
  assert.equal(health.data.topology.qualificationBasis, 'horizontal-cluster-cores');

  const twProbe = await probeTargetServer(sgRoot.pubUrl, 'sg-root');
  assert.equal(twProbe.ok, true);
  assert.equal(twProbe.cores, 10, 'Trust Wall probeTargetServer must recognize >=10 effective horizontal cluster cores');
  console.log('  [PASS] 9. Dual-definition >=10-core qualification rejects dead fake core & recognizes 10 healthy cores');

  console.log('=== ALL 9 CLUSTER TOPOLOGY & STRICT TREE TESTS PASSED ===');
}

try {
  await main();
} finally {
  for (const s of serversToClose) {
    await new Promise(resolve => s.close(resolve));
  }
  for (const d of tempDirs) {
    fs.rmSync(d, { recursive: true, force: true });
  }
}
