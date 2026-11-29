#!/usr/bin/env node
// chat for world · 大服联合制评分墙（trust-wall）全协议运行时验收测试
import assert from 'node:assert/strict';
import worker from '../server/src/worker.js';
import { AdminDO } from '../server/src/admin-do.js';
import { signSessionToken } from '../server/src/auth.js';
import {
  BLACKLIST_TTL_MS,
  classifyBlacklistTarget,
  matchBlacklistEntry
} from '../server/src/trust-wall.js';

function makeAdminNs(envRef) {
  const map = new Map();
  const state = {
    id: { name: 'global' },
    storage: {
      async get(k) { return map.get(k); },
      async put(k, v) { if (typeof k === 'object') Object.entries(k).forEach(([a, b]) => map.set(a, b)); else map.set(k, v); },
      async delete(k) { return map.delete(k); },
      async list(opts = {}) {
        const out = new Map();
        for (const [k, v] of map.entries()) {
          if (!opts.prefix || k.startsWith(opts.prefix)) out.set(k, v);
        }
        return out;
      }
    }
  };
  const inst = new AdminDO(state, envRef);
  return { idFromName: name => name, get: () => inst };
}

function makeNodeEnv({ nodeId, cores, unitType = `linux-${cores}core`, modules = 'center,federation,trust-wall', peers = '' }) {
  const env = {
    CFW_ENV: 'production',
    CFW_NODE_ID: nodeId,
    CFW_CORES: String(cores),
    CFW_UNIT_TYPE: unitType,
    CFW_MODULES: modules,
    CFW_PEERS: peers,
    CFW_WARN_THRESHOLD: '2',
    ADMIN_RESET_TOKEN: 'adm-secret-token',
    FEDERATION_TOKEN: 'fed-secret-token',
    SESSION_SECRET: 'sess-secret-token'
  };
  env.ADMIN = makeAdminNs(env);
  return env;
}

/* 1. DNS 分级封锁分类器测试（二级主域整域封锁 vs 三级子域精确封锁防误伤） */
{
  const apex = classifyBlacklistTarget('https://evil-server.com:8443', '198.51.100.7');
  assert.equal(apex.scope, 'domain');
  assert.equal(apex.host, 'evil-server.com');
  assert.equal(apex.ip, '198.51.100.7');
  const blApex = { nodeId: 'bad-1', host: apex.host, scope: apex.scope, ip: apex.ip, expiresAt: Date.now() + BLACKLIST_TTL_MS };
  assert.equal(matchBlacklistEntry(blApex, 'https://evil-server.com'), true);
  assert.equal(matchBlacklistEntry(blApex, 'https://sub.evil-server.com'), true, '二级主域应整域封锁其子域');
  assert.equal(matchBlacklistEntry(blApex, 'https://other.org', '198.51.100.7'), true, '同 IP 换域名也应命中 IP 黑名单');

  const sub3 = classifyBlacklistTarget('https://rogue-node.workers.dev');
  assert.equal(sub3.scope, 'subdomain', '三级域名/公共平台子域必须精确封锁子域');
  const blSub = { nodeId: 'bad-2', host: sub3.host, scope: sub3.scope, ip: '', expiresAt: Date.now() + BLACKLIST_TTL_MS };
  assert.equal(matchBlacklistEntry(blSub, 'https://rogue-node.workers.dev'), true);
  assert.equal(matchBlacklistEntry(blSub, 'https://innocent-node.workers.dev'), false, '绝不可连坐误伤同二级平台下的无辜邻居');

  const sslip = classifyBlacklistTarget('https://bad.47.79.233.99.sslip.io:5076');
  assert.equal(sslip.scope, 'subdomain');
  assert.equal(sslip.ip, '47.79.233.99', '应从 sslip.io 自动提取内嵌 IP');
}
console.log('PASS  [1/5] 二级主域整域封锁 / 三级子域防连坐 / IP 自动提取判定准确');

/* 2. 10 核准入门槛测试：3 核节点无法挂载 trust-wall，10 核节点正常挂载 */
{
  const smallEnv = makeNodeEnv({ nodeId: 'small-3c', cores: 3 });
  const hSmall = await (await worker.fetch(new Request('https://small.test/health'), smallEnv)).json();
  assert.equal(hSmall.modules.includes('trust-wall'), false, '3 核服务器绝不允许激活 trust-wall');
  assert.ok(hSmall.trustWallRejected, '/health 应显式说明被拒绝原因');
  const rWall = await worker.fetch(new Request('https://small.test/trust/wall'), smallEnv);
  assert.equal(rWall.status, 403, '低于 10 核访问 /trust/wall 必须 403');
}
console.log('PASS  [2/5] >=10 核准入门禁生效（3 核节点自动剥离 trust-wall 并返回 403）');

/* 3. 陌生服（已连集群但未申请核验）+ 主动检索上报 + 普通用户预警只降黄不变红 */
const bigA = makeNodeEnv({
  nodeId: 'big-a',
  cores: 16,
  peers: 'big-b=https://big-b.test,small-unverified=https://tiny.shared.org,rogue-x=https://rogue.evil-domain.com'
});
const bigB = makeNodeEnv({
  nodeId: 'big-b',
  cores: 12,
  peers: 'big-a=https://big-a.test,rogue-x=https://rogue.evil-domain.com'
});

// 拦截全局 fetch，把大服 A <-> 大服 B 及模拟待探网小服路由到本地真实 worker / 响应
const cleanSmallEnv = makeNodeEnv({ nodeId: 'small-clean', cores: 2, modules: 'center,federation' });
const yellowMemEnv = makeNodeEnv({ nodeId: 'small-yellow', cores: 4, modules: 'center,federation,cloud-memory' });
const companionEnv = makeNodeEnv({ nodeId: 'companion-c', cores: 2, modules: 'center,federation' });
const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = typeof url === 'string' ? url : url.url;
  if (u.startsWith('https://big-b.test/')) return worker.fetch(new Request(u, init), bigB);
  if (u.startsWith('https://big-a.test/')) return worker.fetch(new Request(u, init), bigA);
  if (u.startsWith('https://clean-small.test/')) return worker.fetch(new Request(u, init), cleanSmallEnv);
  if (u.startsWith('https://yellow-mem.test/')) return worker.fetch(new Request(u, init), yellowMemEnv);
  if (u.startsWith('https://companion-c.test/')) return worker.fetch(new Request(u, init), companionEnv);
  return origFetch(url, init);
};

try {
  // 3a. 查看初始评分墙：已共网未核验的小服标为 unverified（陌生）
  const wall0 = await (await worker.fetch(new Request('https://big-a.test/trust/wall'), bigA)).json();
  const tiny = wall0.servers.find(s => s.nodeId === 'small-unverified');
  assert.ok(tiny && tiny.status === 'unverified' && tiny.verifiedStructure === false, '未核验共网小服应为 unverified 陌生状态');

  // 3b. 用户搜索/加入陌生服时主动上报 sighting
  const sRes = await (await worker.fetch(new Request('https://big-a.test/trust/sighting', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ nodeId: 'small-unverified', endpoint: 'https://tiny.shared.org', action: 'join' })
  }), bigA)).json();
  assert.equal(sRes.ok, true);
  assert.equal(sRes.sightingCount, 1);

  // 3c. 普通用户预警：2 位独立用户预警触发降档 warning（黄），绝不直接变红 high-risk
  const tok1 = await signSessionToken({ code: '1000001', fp: 'FP-USER-1', deviceId: 'dev1' }, bigA.SESSION_SECRET);
  const tok2 = await signSessionToken({ code: '1000002', fp: 'FP-USER-2', deviceId: 'dev2' }, bigA.SESSION_SECRET);
  const rep1 = await (await worker.fetch(new Request('https://big-a.test/trust/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok1.token },
    body: JSON.stringify({ targetNodeId: 'small-unverified', reason: '响应异常慢' })
  }), bigA)).json();
  assert.equal(rep1.status, 'unverified', '单个用户预警尚未达阈值不应立刻降档');
  const rep2 = await (await worker.fetch(new Request('https://big-a.test/trust/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok2.token },
    body: JSON.stringify({ targetNodeId: 'small-unverified', reason: '频繁断开' })
  }), bigA)).json();
  assert.equal(rep2.status, 'warning', '达到独立用户阈值应降档为 warning');
  assert.notEqual(rep2.status, 'high-risk', '普通用户预警绝不可直接签发 high-risk');
  console.log('PASS  [3/5] 陌生服维持共网 + 主动检索上报 + 普通用户预警仅降黄不变红');

  /* 4. 大服 A 签发高危 -> 驱逐出集群 + 30天黑名单 + 全网广播至大服 B 同步标红驱逐 */
  const hrRes = await (await worker.fetch(new Request('https://big-a.test/admin/trust/high-risk', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm-secret-token' },
    body: JSON.stringify({
      targetNodeId: 'rogue-x',
      endpoint: 'https://rogue.evil-domain.com',
      ip: '203.0.113.88',
      reason: '探测发现 MITM 公钥篡改'
    })
  }), bigA)).json();
  assert.equal(hrRes.ok, true);
  assert.equal(hrRes.expelled, true, '犯规服务器必须被立即驱逐出本集群');
  assert.equal(hrRes.blacklistEntry.scope, 'subdomain');
  assert.equal(hrRes.blacklistEntry.ip, '203.0.113.88');
  assert.ok(hrRes.blacklistEntry.expiresAt - hrRes.blacklistEntry.createdAt === BLACKLIST_TTL_MS, '黑名单 TTL 必须精确为 30 天');

  // 确认已被驱逐的高危服在 /federation/send 上直接被 403 阻断
  const blockedSend = await worker.fetch(new Request('https://big-a.test/federation/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok1.token },
    body: JSON.stringify({ targetNode: 'rogue-x', targetCode: '1000099', ciphertext: 'abc' })
  }), bigA);
  assert.equal(blockedSend.status, 403, '已被驱逐的高危服务器必须被禁止转发');

  // 确认大服 B 已经通过全网广播同步标红 + 30天黑名单生效
  const wallB1 = await (await worker.fetch(new Request('https://big-b.test/trust/wall'), bigB)).json();
  const rogueOnB = wallB1.servers.find(s => s.nodeId === 'rogue-x');
  assert.equal(rogueOnB.status, 'high-risk', '大服 A 变红必须全网通报同步到大服 B');
  assert.equal(wallB1.blacklist.some(b => b.nodeId === 'rogue-x' && b.ip === '203.0.113.88'), true);
  console.log('PASS  [4/5] 高危确认即刻驱逐集群 + 30天 IP/DNS 黑名单 + 全网大服秒同步标红');

  /* 5. 不对称转绿铁律：大服 A 独立复核转绿，大服 B 必须仍然保持高危红牌，直到大服 B 自己独立复核 */
  const greenA = await (await worker.fetch(new Request('https://big-a.test/admin/trust/verify-green', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm-secret-token' },
    body: JSON.stringify({ targetNodeId: 'rogue-x', note: '大服 A 已核验整改' })
  }), bigA)).json();
  assert.equal(greenA.ok, true);
  assert.equal(greenA.status, 'verified');

  const wallB2 = await (await worker.fetch(new Request('https://big-b.test/trust/wall'), bigB)).json();
  const rogueOnB2 = wallB2.servers.find(s => s.nodeId === 'rogue-x');
  assert.equal(rogueOnB2.status, 'high-risk', '铁律：大服 A 转绿绝不得自动传染把大服 B 洗绿！');
  assert.deepEqual(rogueOnB2.greenBy, ['big-a'], '大服 B 应展示队友复核进度 (big-a)');

  // 大服 B 亲自独立复核转绿后，大服 B 才转绿
  const greenB = await (await worker.fetch(new Request('https://big-b.test/admin/trust/verify-green', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm-secret-token' },
    body: JSON.stringify({ targetNodeId: 'rogue-x', note: '大服 B 独立复核通过' })
  }), bigB)).json();
  assert.equal(greenB.ok, true);
  assert.equal(greenB.status, 'verified');
  assert.ok(greenB.greenBy.includes('big-a') && greenB.greenBy.includes('big-b'));
  console.log('PASS  [5/8] 不对称传播铁律验证通过：变红全网通报，转绿必须各大服逐个独立亲证');

  /* 6. 入网即激发探网：纯合规零留存自动连接入网；含云端记忆黄色降分插件拦入待大服审批 */
  const applyClean = await (await worker.fetch(new Request('https://big-a.test/trust/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://clean-small.test', nodeId: 'small-clean', name: '合规小服' })
  }), bigA)).json();
  assert.equal(applyClean.ok, true);
  assert.equal(applyClean.autoConnected, true, '纯合规零留存插件小服探网通过后应自动连接入网');
  assert.equal(applyClean.server.status, 'newborn');
  assert.equal(applyClean.sponsoredBy, 'big-a');

  const applyYellowRes = await worker.fetch(new Request('https://big-a.test/trust/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint: 'https://yellow-mem.test', nodeId: 'small-yellow', name: '带云端记忆服' })
  }), bigA);
  assert.equal(applyYellowRes.status, 202);
  const applyYellow = await applyYellowRes.json();
  assert.equal(applyYellow.autoConnected, false, '含 cloud-memory 黄色降分插件绝不可免审自动连入');
  assert.equal(applyYellow.requiresAdminApproval, true);
  assert.equal(applyYellow.server.status, 'warning');
  assert.ok(applyYellow.server.yellowPlugins.includes('cloud-memory'));

  // 大服管理员审批后放行连接
  const approveYellow = await (await worker.fetch(new Request('https://big-a.test/admin/trust/approve-join', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'adm-secret-token' },
    body: JSON.stringify({ targetNodeId: 'small-yellow' })
  }), bigA)).json();
  assert.equal(approveYellow.ok, true);
  assert.equal(approveYellow.approved, true);
  console.log('PASS  [6/8] 入网主动探网分流通过：纯合规服自动连网，含黄色降分插件需稳定性考察与大服管理员审批');

  /* 7. 小服接同伴触发大服新生探测，大服作为担保人 */
  const introRes = await (await worker.fetch(new Request('https://big-a.test/trust/peer-introduce', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-federation-token': 'fed-secret-token', 'x-peer-from': 'small-clean' },
    body: JSON.stringify({ introducedBy: 'small-clean', nodeId: 'companion-c', endpoint: 'https://companion-c.test', name: '同伴小服C' })
  }), bigA)).json();
  assert.equal(introRes.ok, true);
  assert.equal(introRes.sponsoredBy, 'big-a', '担保大服应为 big-a');
  assert.equal(introRes.introducedBy, 'small-clean');
  assert.equal(introRes.server.status, 'newborn');
  console.log('PASS  [7/8] 小服接同伴自动触发新生探测并由大服担任担保人');

  /* 8. 跨大网公开摘要限 2 跳同步（绝不扩散私有/陌生服）+ Cron 定时巡检 */
  const pubSync = await (await worker.fetch(new Request('https://big-b.test/federation/trust-sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-federation-token': 'fed-secret-token', 'x-peer-from': 'big-a' },
    body: JSON.stringify({
      action: 'public-summary',
      hops: 2,
      servers: [
        { nodeId: 'companion-c', name: '同伴小服C', endpoint: 'https://companion-c.test', cores: 2, status: 'newborn', isPublic: true, sponsoredBy: 'big-a' },
        { nodeId: 'priv-secret', name: '私有熟人服', endpoint: 'https://priv.local', cores: 2, status: 'verified', isPublic: false },
        { nodeId: 'stranger-z', name: '陌生小服Z', endpoint: 'https://stranger.test', cores: 1, status: 'unverified', isPublic: true }
      ]
    })
  }), bigB)).json();
  assert.equal(pubSync.ok, true);
  assert.equal(pubSync.accepted, 1, '跨大网仅同步公开已核验/新生摘要，必须过滤私有服与陌生未核验服');

  const dropHop3 = await (await worker.fetch(new Request('https://big-b.test/federation/trust-sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-federation-token': 'fed-secret-token', 'x-peer-from': 'big-a' },
    body: JSON.stringify({ action: 'public-summary', hops: 3, servers: [] })
  }), bigB)).json();
  assert.equal(dropHop3.ignored, true, '超过 2 跳的公开摘要同步必须停止扩散');

  await worker.scheduled({}, bigA);
  console.log('PASS  [8/8] 跨大网公开摘要限 2 跳隔离与 Cron 分层定时巡检全部通过');
  console.log('ALL_TRUST_WALL_CHECKS_PASSED');
} finally {
  globalThis.fetch = origFetch;
}
