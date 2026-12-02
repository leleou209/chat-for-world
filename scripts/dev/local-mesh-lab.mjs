// 本地去中心化「服务器集群」实验室：
// 1 个 6 核集群服务器 + 2 个 3 核集群服务器 + 5 个单核微服务器 = 8 个自治单元（合计 17 个微服务器核）
// 另附 1 个纯运作器探针节点（CFW_ROLE=worker，port 8809）验证零管理入口隔离。
// 用法：node scripts/dev/local-mesh-lab.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import worker from '../../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../../server/src/dos.js';
import { AdminDO } from '../../server/src/admin-do.js';
import { NickIndexDO } from '../../server/src/nick-index-do.js';
import { AliasDO } from '../../server/src/alias-do.js';
import { namespaceFor } from '../../tests/lib/server-doubles.mjs';
import { hasModule } from '../../server/src/modules.js';

const ADMIN_TOKEN = 'mesh-lab-admin-token';
const SESSION_SECRET = 'mesh-lab-session-secret-0123456789abcdef';
const root = path.resolve(import.meta.dirname, '..', '..');
const unitHtml = fs.readFileSync(path.join(root, 'scripts', 'dev', 'unit.html'), 'utf8');

const UNITS = [
  { id: 'cluster-6',  port: 8801, cores: 6, role: 'center', modules: 'center,federation', label: '6核集群服务器' },
  { id: 'cluster-3a', port: 8802, cores: 3, role: 'center', modules: 'center,federation', label: '3核集群服务器 A' },
  { id: 'cluster-3b', port: 8803, cores: 3, role: 'center', modules: 'center,federation', label: '3核集群服务器 B' },
  { id: 'solo-1',     port: 8804, cores: 1, role: 'center', modules: 'center,federation', label: '单核微服 1' },
  { id: 'solo-2',     port: 8805, cores: 1, role: 'center', modules: 'center,federation', label: '单核微服 2' },
  { id: 'solo-3',     port: 8806, cores: 1, role: 'center', modules: 'center,federation', label: '单核微服 3' },
  { id: 'solo-4',     port: 8807, cores: 1, role: 'center', modules: 'center,federation', label: '单核微服 4' },
  { id: 'solo-5',     port: 8808, cores: 1, role: 'center', modules: 'center,federation', label: '单核微服 5' },
  // 额外起 1 个纯运作器节点（不加入联邦，验证 CFW_ROLE=worker 彻底屏蔽 /admin/* 与 /console）
  { id: 'pure-worker', port: 8809, cores: 0, role: 'worker', modules: '', label: '纯运作器探针（无管理入口）' }
];

// 稀疏去中心化邻居交接关系（无任何全局上帝中心；每个单元只知道自己的直连邻居）
const EDGES = [
  ['cluster-6', 'cluster-3a'],
  ['cluster-6', 'cluster-3b'],
  ['cluster-6', 'solo-1'],
  ['cluster-3a', 'solo-2'],
  ['cluster-3a', 'solo-3'],
  ['cluster-3b', 'solo-4'],
  ['solo-1', 'solo-2'],
  ['solo-2', 'solo-5'],
  ['solo-3', 'solo-4'],
  ['solo-4', 'solo-5']
];

const byId = new Map(UNITS.map(u => [u.id, u]));
const runtime = new Map();

async function startUnit(spec) {
  const sink = [];
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOKEN,
    SESSION_SECRET,
    CFW_ENV: 'dev',
    CFW_NODE_ID: spec.id,
    CFW_ROLE: spec.role,
    CFW_MODULES: spec.modules,
    CFW_UNIT_TYPE: spec.cores > 1 ? `${spec.cores}核集群` : (spec.cores === 1 ? '单核微服' : '纯运作器')
  };
  env.REGISTRY = namespaceFor(RegistryDO, `REG_${spec.id}`, sink, env);
  env.ADMIN = namespaceFor(AdminDO, `ADM_${spec.id}`, sink, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, `NICK_${spec.id}`, sink, env);
  env.ALIAS = namespaceFor(AliasDO, `ALIAS_${spec.id}`, sink, env);
  env.SIGNAL = namespaceFor(SignalDO, `SIG_${spec.id}`, sink, env);
  env.RELAY = namespaceFor(RelayDO, `REL_${spec.id}`, sink, env);

  if (spec.cores > 0 && hasModule(env, 'center')) {
    const admin = env.ADMIN.instantiate('global');
    for (let r = 1; r <= spec.cores; r++) {
      await admin.fetch(new Request('https://do/admin/cluster/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_TOKEN },
        body: JSON.stringify({ rank: r })
      }));
    }
  }

  let seedSeq = 1;
  async function seedUsers(count) {
    const created = [];
    const dist = {};
    for (let i = 0; i < count; i++) {
      const kp = crypto.generateKeyPairSync('x25519');
      const pubX = kp.publicKey.export({ format: 'jwk' }).x;
      const fp = crypto.createHash('sha256').update(Buffer.from(pubX, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
      const deviceId = 'win:' + crypto.randomBytes(6).toString('hex');
      const reg = await worker.fetch(new Request(`http://127.0.0.1:${spec.port}/registry/identity`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(seedSeq % 200) + 1}` },
        body: JSON.stringify({ fp, pub: { x25519: pubX }, deviceId, platform: 'windows', deviceLabel: 'MeshLab' })
      }), env);
      const body = await reg.json();
      if (!reg.ok || !body.ok) break;
      const rank = Number(String(body.code).slice(0, -6));
      dist[rank] = (dist[rank] || 0) + 1;
      created.push({ code: body.code, rank });
      seedSeq++;
    }
    return { ok: true, created: created.length, dist };
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type, authorization, x-admin-token, x-admin-confirm, x-peer-from');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    const url = new URL(req.url, `http://127.0.0.1:${spec.port}`);
    if (url.pathname === '/console' || url.pathname === '/console/') {
      if (!hasModule(env, 'center')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'console disabled on pure worker node' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(unitHtml);
      return;
    }

    if (url.pathname === '/lab/seed' && req.method === 'POST') {
      if (!hasModule(env, 'center')) { res.writeHead(404); res.end(); return; }
      if (req.headers['x-admin-token'] !== ADMIN_TOKEN) { res.writeHead(401); res.end(); return; }
      const count = Math.max(1, Math.min(80, Number(url.searchParams.get('count') || 10)));
      const result = await seedUsers(count);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
      return;
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyBuf = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
    }
    if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', '127.0.0.1');
    const workerRes = await worker.fetch(new Request(url.toString(), {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : bodyBuf
    }), env);
    res.writeHead(workerRes.status, Object.fromEntries(workerRes.headers.entries()));
    res.end(Buffer.from(await workerRes.arrayBuffer()));
  });

  await new Promise(resolve => server.listen(spec.port, '127.0.0.1', resolve));
  runtime.set(spec.id, { spec, env, server });
}

for (const spec of UNITS) {
  await startUnit(spec);
}

// 互相登记直连邻居交接表（双向只登记直连邻居，任何节点都不存在全网表）
for (const [a, b] of EDGES) {
  const ua = byId.get(a);
  const ub = byId.get(b);
  await fetch(`http://127.0.0.1:${ua.port}/federation/peers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
    body: JSON.stringify({ action: 'upsert', peerId: ub.id, endpoint: `http://127.0.0.1:${ub.port}`, label: ub.label })
  });
  await fetch(`http://127.0.0.1:${ub.port}/federation/peers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
    body: JSON.stringify({ action: 'upsert', peerId: ua.id, endpoint: `http://127.0.0.1:${ua.port}`, label: ua.label })
  });
}

// 运行 4 轮去中心化邻居距离矢量交换（Gossip），让 8 个单元自然收敛出各自的最短跳数路由表
async function convergeMesh(rounds = 4) {
  const activeUnits = UNITS.filter(u => u.role === 'center');
  for (let i = 0; i < rounds; i++) {
    await Promise.all(activeUnits.map(u =>
      fetch(`http://127.0.0.1:${u.port}/federation/sync-routes`, {
        method: 'POST',
        headers: { 'x-admin-token': ADMIN_TOKEN }
      }).catch(() => null)
    ));
  }
}
await convergeMesh(4);

// 本地实验入口页（端口 8800，仅为本地跳转快捷目录，并非集群管理中心）
const indexServer = http.createServer(async (req, res) => {
  if (req.url === '/lab/converge' && req.method === 'POST') {
    await convergeMesh(4);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, convergedRounds: 4 }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  const rows = UNITS.map(u => {
    const link = u.role === 'center'
      ? `<a href="http://127.0.0.1:${u.port}/console" target="_blank">打开本单元管理台 :${u.port}</a>`
      : `<span style="color:#64748b;">纯运作器（/console 与 /admin/* 返回 404）</span>`;
    return `<tr><td><strong>${u.id}</strong></td><td>${u.label}</td><td>${u.cores} 核</td><td>${u.modules || '无外挂'}</td><td>${link}</td></tr>`;
  }).join('');
  res.end(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>CFW 8 单元去中心化实验网入口</title>
  <style>body{font-family:-apple-system,Segoe UI,PingFang SC,sans-serif;max-width:920px;margin:28px auto;padding:0 16px;color:#1e293b;background:#f8fafc;}
  table{width:100%;border-collapse:collapse;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e2e8f0;}
  th,td{padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:left;font-size:14px;}th{background:#f1f5f9;color:#475569;}
  a{color:#2563eb;text-decoration:none;font-weight:600;}</style></head><body>
  <h2>CFW 本地实验网：1×6核 + 2×3核 + 5×单核（共 8 单元 / 17 核）</h2>
  <p style="color:#475569;font-size:13px;">本页仅为本地端口快捷入口，不是管理中心。点进任意单元后，该单元只能管理自己的内部分片，且只知道与自己直连的邻居。</p>
  <table><thead><tr><th>单元 ID</th><th>类型</th><th>核数</th><th>外挂块</th><th>本地管理台</th></tr></thead><tbody>${rows}</tbody></table>
  </body></html>`);
});
await new Promise(resolve => indexServer.listen(8800, '127.0.0.1', resolve));

console.log('LOCAL_MESH_LAB_READY http://127.0.0.1:8800/ (8 units on 8801-8808 + pure-worker on 8809)');
