// 本地真实集群实验室：直接运行真实的 server/src/worker.js + 6 个 Durable Objects，并托管图形化管理台 /console
// 用法：node scripts/dev/local-cluster-lab.mjs [port=8788]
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

const PORT = Number(process.argv[2] || 8788);
const ADMIN_TOKEN = 'local-lab-admin-token';
const SESSION_SECRET = 'local-lab-session-secret-0123456789abcdef';
const root = path.resolve(import.meta.dirname, '..', '..');
const consoleHtml = fs.readFileSync(path.join(root, 'admin-console', 'index.html'), 'utf8');

const sink = [];
const env = { ADMIN_RESET_TOKEN: ADMIN_TOKEN, SESSION_SECRET, CFW_ENV: 'dev' };
env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', sink, env);
env.ADMIN = namespaceFor(AdminDO, 'ADMIN', sink, env);
env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', sink, env);
env.ALIAS = namespaceFor(AliasDO, 'ALIAS', sink, env);
env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', sink, env);
env.RELAY = namespaceFor(RelayDO, 'RELAY', sink, env);

// 初始化 3 台小服务器（rank 1, 2, 3）并设定演示日配额 40 便于观察 50%/75%/90% 告警
const admin = env.ADMIN.instantiate('global');
for (const rank of [1, 2, 3]) {
  await admin.fetch(new Request('https://do/admin/cluster/join', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_TOKEN },
    body: JSON.stringify({ rank })
  }));
}
await admin.fetch(new Request('https://do/admin/quota', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_TOKEN },
  body: JSON.stringify({ daily: 40 })
}));

let seedSeq = 1;
async function seedUsers(count) {
  const created = [];
  const ranks = new Set();
  for (let i = 0; i < count; i++) {
    const kp = crypto.generateKeyPairSync('x25519');
    const pubX = kp.publicKey.export({ format: 'jwk' }).x;
    const fp = crypto.createHash('sha256').update(Buffer.from(pubX, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
    const deviceId = 'win:' + crypto.randomBytes(6).toString('hex');
    const reg = await worker.fetch(new Request('http://127.0.0.1/registry/identity', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(seedSeq % 200) + 1}` },
      body: JSON.stringify({ fp, pub: { x25519: pubX }, deviceId, platform: 'windows', deviceLabel: 'LabWin' })
    }), env);
    const body = await reg.json();
    if (!reg.ok || !body.ok) {
      if (created.length === 0) throw new Error(body.error || ('HTTP ' + reg.status));
      break;
    }
    const nick = `LabUser-${String(seedSeq).padStart(2, '0')}`;
    await worker.fetch(new Request('http://127.0.0.1/registry/bootstrap', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `198.51.100.${(seedSeq % 200) + 1}` },
      body: JSON.stringify({ code: body.code, nick, vc: '2468' })
    }), env);
    const rank = Number(String(body.code).slice(0, -6));
    ranks.add(rank);
    created.push({ code: body.code, fp, rank, nick });
    seedSeq++;
  }
  return { ok: true, created: created.length, ranks: [...ranks].sort((a, b) => a - b) };
}

const server = http.createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type, authorization, x-admin-token, x-admin-confirm');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/console' || url.pathname === '/console/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(consoleHtml);
    return;
  }
  if (url.pathname === '/lab/seed' && req.method === 'POST') {
    if (req.headers['x-admin-token'] !== ADMIN_TOKEN) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
      return;
    }
    try {
      const count = Math.max(1, Math.min(50, Number(url.searchParams.get('count') || 10)));
      const result = await seedUsers(count);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err.message }));
    }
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
  const workerReq = new Request(url.toString(), {
    method: req.method,
    headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : bodyBuf
  });
  const workerRes = await worker.fetch(workerReq, env);
  res.writeHead(workerRes.status, Object.fromEntries(workerRes.headers.entries()));
  res.end(Buffer.from(await workerRes.arrayBuffer()));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`LOCAL_CLUSTER_LAB_READY http://127.0.0.1:${PORT}/console`);
});
