#!/usr/bin/env node
// chat for world · Linux 独立微服务器运行时（零第三方依赖，直接运行 server/src/worker.js + 6 DO）
//
// 环境变量：
//   PORT=8787  HOST=0.0.0.0  DATA_DIR=./data
//   CFW_NODE_ID=bj-hub  CFW_ROLE=center|worker  CFW_MODULES=center,federation  CFW_UNIT_TYPE=linux-3core
//   CFW_INIT_CORES=3  CFW_ENV=production
//   ADMIN_RESET_TOKEN=<secret>  SESSION_SECRET=<secret>
//   CFW_PEERS=sg-edge=http://1.2.3.4:8787 (可选，启动时自动登记初始直连邻居)
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import worker from './src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from './src/dos.js';
import { AdminDO } from './src/admin-do.js';
import { NickIndexDO } from './src/nick-index-do.js';
import { AliasDO } from './src/alias-do.js';
import { hasModule, nodeCapabilities } from './src/modules.js';
import { runScheduledTrustProbes } from './src/trust-wall.js';
import { persistentNamespaceFor, upgradeHttpToWebSocket } from './node-storage.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = String(process.env.HOST || '0.0.0.0');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'));
const INIT_CORES = Math.max(0, Number(process.env.CFW_INIT_CORES || 1));

// 若未显式传入令牌，首次启动自动生成并持久化在 DATA_DIR/secrets.json（绝不写进仓库）
fs.mkdirSync(DATA_DIR, { recursive: true });
const secretFile = path.join(DATA_DIR, 'secrets.json');
let persistedSecrets = {};
try {
  if (fs.existsSync(secretFile)) persistedSecrets = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
} catch { /* ignore */ }

const ADMIN_RESET_TOKEN = process.env.ADMIN_RESET_TOKEN || persistedSecrets.ADMIN_RESET_TOKEN || crypto.randomBytes(24).toString('hex');
const SESSION_SECRET = process.env.SESSION_SECRET || persistedSecrets.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!persistedSecrets.ADMIN_RESET_TOKEN || !persistedSecrets.SESSION_SECRET) {
  fs.writeFileSync(secretFile, JSON.stringify({ ADMIN_RESET_TOKEN, SESSION_SECRET }, null, 2), { mode: 0o600 });
}

const env = {
  ADMIN_RESET_TOKEN,
  SESSION_SECRET,
  CFW_ENV: process.env.CFW_ENV || 'production',
  CFW_NODE_ID: process.env.CFW_NODE_ID || 'linux-unit',
  CFW_ROLE: process.env.CFW_ROLE || 'center',
  CFW_MODULES: process.env.CFW_MODULES || (process.env.CFW_ROLE === 'worker' ? '' : 'center,federation'),
  CFW_PLUGINS: process.env.CFW_PLUGINS || '',
  CFW_UNIT_TYPE: process.env.CFW_UNIT_TYPE || (INIT_CORES > 1 ? `linux-${INIT_CORES}core` : 'linux-solo'),
  CFW_CORES: process.env.CFW_CORES || String(INIT_CORES || os.cpus().length || 1),
  CFW_SELF_RANK: process.env.CFW_SELF_RANK || '1',
  CFW_TIER: process.env.CFW_TIER || '',
  CFW_REGION: process.env.CFW_REGION || 'default',
  CFW_PARENT_RANK: process.env.CFW_PARENT_RANK || '',
  CFW_PARENT_URL: process.env.CFW_PARENT_URL || '',
  CLUSTER_INTERNAL_TOKEN: process.env.CLUSTER_INTERNAL_TOKEN || persistedSecrets.CLUSTER_INTERNAL_TOKEN || '',
  CFW_PUBLIC_URL: process.env.CFW_PUBLIC_URL || '',
  CFW_NODE_NAME: process.env.CFW_NODE_NAME || '',
  TURN_URLS: process.env.TURN_URLS || persistedSecrets.TURN_URLS || '',
  TURN_SECRET: process.env.TURN_SECRET || persistedSecrets.TURN_SECRET || '',
  TURN_ICE_JSON: process.env.TURN_ICE_JSON || '',
  CF_CALLS_TURN_TOKEN_ID: process.env.CF_CALLS_TURN_TOKEN_ID || '',
  CF_CALLS_TURN_API_TOKEN: process.env.CF_CALLS_TURN_API_TOKEN || '',
  AI_API_URL: process.env.AI_API_URL || '',
  AI_API_KEY: process.env.AI_API_KEY || '',
  AI_MODEL: process.env.AI_MODEL || '',
  NODE_PLATFORM: 'linux-node',
  NODE_MUX_SUPPORTED: '1'
};

// Linux 底座本地磁盘加密 Blob 适配器（注入给 plugin-host.js，保持 worker.js 零 Node 静态依赖以兼容 Cloudflare）
const BLOB_DIR = path.join(DATA_DIR, 'plugin-blobs');
fs.mkdirSync(BLOB_DIR, { recursive: true });
function safeBlobPaths(key) {
  const clean = String(key || '').replace(/[^a-zA-Z0-9._/-]/g, '_').replace(/\.\.+/g, '_');
  const dataPath = path.join(BLOB_DIR, clean + '.blob');
  const metaPath = path.join(BLOB_DIR, clean + '.meta.json');
  return { dataPath, metaPath };
}
env.__LINUX_BLOB_STORE = {
  async put(key, dataB64, meta = {}) {
    const { dataPath, metaPath } = safeBlobPaths(key);
    fs.mkdirSync(path.dirname(dataPath), { recursive: true });
    fs.writeFileSync(dataPath, String(dataB64 || ''), { encoding: 'utf8', mode: 0o600 });
    fs.writeFileSync(metaPath, JSON.stringify(meta || {}), { encoding: 'utf8', mode: 0o600 });
    return { ok: true, backend: 'linux-disk' };
  },
  async get(key) {
    const { dataPath, metaPath } = safeBlobPaths(key);
    if (!fs.existsSync(dataPath)) return null;
    const dataB64 = fs.readFileSync(dataPath, 'utf8');
    let meta = {};
    try { if (fs.existsSync(metaPath)) meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch {}
    return { dataB64, meta };
  },
  async delete(key) {
    const { dataPath, metaPath } = safeBlobPaths(key);
    let removed = false;
    try { if (fs.existsSync(dataPath)) { fs.unlinkSync(dataPath); removed = true; } } catch {}
    try { if (fs.existsSync(metaPath)) { fs.unlinkSync(metaPath); removed = true; } } catch {}
    return removed;
  }
};

const namespaces = [
  ['REGISTRY', RegistryDO],
  ['ADMIN', AdminDO],
  ['NICKINDEX', NickIndexDO],
  ['ALIAS', AliasDO],
  ['SIGNAL', SignalDO],
  ['RELAY', RelayDO]
];
for (const [name, Cls] of namespaces) {
  env[name] = persistentNamespaceFor(Cls, name, DATA_DIR, env);
}

// 兼容 Cloudflare Workers 全局 WebSocketPair 与 status:101 Response（标准 Node Response 限制 status ∈ [200,599]）
// 使用 AsyncLocalStorage 隔离每次异步升级上下文，防止并发升级（如同时连 /signal/ws 与 /relay/ws）互相覆盖套接字。
const upgradeStorage = new AsyncLocalStorage();
// 供 worker.js /mux/ws 在单物理套接字上分别为 SignalDO / RelayDO 注入独立虚拟 WebSocket 上下文
env.__runWithWebSocket = (ws, fn) => upgradeStorage.run({ ws, consumed: false }, fn);
globalThis.WebSocketPair = class NodeWebSocketPair {
  constructor() {
    const store = upgradeStorage.getStore();
    if (!store || !store.ws || store.consumed) {
      throw new Error('WebSocketPair created outside active upgrade context');
    }
    store.consumed = true;
    this[0] = store.ws; // client side placeholder
    this[1] = store.ws; // server side consumed by RouterDO
  }
};
const NativeResponse = globalThis.Response;
globalThis.Response = class CompatResponse extends NativeResponse {
  constructor(body, init) {
    if (init && init.status === 101) {
      super(null, { status: 200 });
      this._wsStatus = 101;
      this.webSocket = init.webSocket || null;
      return;
    }
    super(body, init);
  }
  get status() {
    return this._wsStatus || super.status;
  }
};

// 首次启动且为 center 角色时，若成员表为空则按 CFW_INIT_CORES 初始化分片
if (hasModule(env, 'center') && INIT_CORES > 0) {
  const admin = env.ADMIN.instantiate('global');
  const curRes = await admin.fetch(new Request('https://do/admin/cluster', {
    method: 'GET',
    headers: { 'x-internal-admin': ADMIN_RESET_TOKEN }
  }));
  const cur = await curRes.json().catch(() => null);
  if (cur && cur.ok && Array.isArray(cur.servers) && cur.servers.length === 0) {
    for (let r = 1; r <= INIT_CORES; r++) {
      await admin.fetch(new Request('https://do/admin/cluster/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_RESET_TOKEN },
        body: JSON.stringify({ rank: r })
      }));
    }
  }
}

// 启动时按 CFW_PEERS=id=http://host:port,... 登记初始直连邻居
if (hasModule(env, 'federation') && process.env.CFW_PEERS) {
  for (const raw of String(process.env.CFW_PEERS).split(',')) {
    const idx = raw.indexOf('=');
    if (idx <= 0) continue;
    const peerId = raw.slice(0, idx).trim();
    const endpoint = raw.slice(idx + 1).trim();
    if (!peerId || !endpoint) continue;
    await worker.fetch(new Request(`http://127.0.0.1:${PORT}/federation/peers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_RESET_TOKEN },
      body: JSON.stringify({ action: 'upsert', peerId, endpoint })
    }), env);
  }
}

// 读取静态管理台（若存在）
const consolePath = path.resolve(import.meta.dirname, '..', 'admin-console', 'unit.html');
const fallbackConsolePath = path.resolve(import.meta.dirname, 'console.html');
let consoleHtml = null;
if (fs.existsSync(consolePath)) consoleHtml = fs.readFileSync(consolePath, 'utf8');
else if (fs.existsSync(fallbackConsolePath)) consoleHtml = fs.readFileSync(fallbackConsolePath, 'utf8');

const MAX_HTTP_BODY_BYTES = 512 * 1024;
const TRUSTED_PROXY_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function clientIp(req) {
  const remote = String((req.socket && req.socket.remoteAddress) || '127.0.0.1').trim();
  if (TRUSTED_PROXY_IPS.has(remote)) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  }
  return remote;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || ('127.0.0.1:' + PORT)}`);

  if (url.pathname === '/console' || url.pathname === '/console/') {
    if (!hasModule(env, 'center') || !consoleHtml) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'console not enabled on this node' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(consoleHtml);
    return;
  }

  const chunks = [];
  let totalBytes = 0;
  try {
    for await (const c of req) {
      totalBytes += c.length;
      if (totalBytes > MAX_HTTP_BODY_BYTES) {
        res.writeHead(413, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'request body too large' }));
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(c);
    }
  } catch {
    return;
  }
  const bodyBuf = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  }
  headers.set('cf-connecting-ip', clientIp(req));

  try {
    const workerRes = await worker.fetch(new Request(url.toString(), {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : bodyBuf
    }), env);
    res.writeHead(workerRes.status, Object.fromEntries(workerRes.headers.entries()));
    res.end(Buffer.from(await workerRes.arrayBuffer()));
  } catch (err) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
  }
});

// 真实 WebSocket 升级（/signal/ws、/relay/ws 与 /mux/ws）
server.on('upgrade', (req, socket) => {
  socket.on('error', () => { /* 隔离对端异常断开，防止未捕获错误崩溃进程 */ });
  // http.Server 升级套接字默认 allowHalfOpen=true；关闭半开并在对端 FIN 时立刻释放，
  // 防止客户端无 WS Close 帧断开（移动切网/代理中断/socket.destroy）留下 90s 幽灵连接。
  socket.allowHalfOpen = false;
  const url = new URL(req.url, `http://${req.headers.host || ('127.0.0.1:' + PORT)}`);
  if (
    !url.pathname.startsWith('/signal/ws')
    && !url.pathname.startsWith('/relay/ws')
    && !url.pathname.startsWith('/mux/ws')
  ) {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  const ws = upgradeHttpToWebSocket(req, socket);
  if (!ws) return;
  socket.on('end', () => {
    try { if (!socket.destroyed) socket.destroy(); } catch {}
  });
  // 暂停可读侧，待异步鉴权与 DO 绑定完成后再恢复，避免回环/极速客户端在 onopen 立刻发帧时丢失首包
  try { socket.pause(); } catch {}
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  }
  headers.delete('x-cfw-internal-mux');
  headers.set('upgrade', 'websocket');
  headers.set('cf-connecting-ip', clientIp(req));
  const store = { ws, consumed: false };
  upgradeStorage.run(store, async () => {
    try {
      const resp = await worker.fetch(new Request(url.toString(), { method: 'GET', headers }), env);
      if (resp.status !== 101 || !store.consumed) {
        const closeCode = resp.status === 429 || resp.status === 503
          ? 1013
          : (resp.status >= 500 ? 1011 : 1008);
        const reason = resp.status === 401 ? 'unauthorized'
          : (resp.status === 403 ? 'forbidden'
          : (resp.status === 429 ? 'rate limited' : 'rejected'));
        ws.close(closeCode, reason);
      } else {
        try { socket.resume(); } catch {}
      }
    } catch {
      ws.close(1011, 'internal error');
    }
  });
});

server.requestTimeout = 15000;
server.headersTimeout = 10000;

function shutdown(exitCode = 0) {
  for (const [name] of namespaces) {
    try { env[name].flushAll(); } catch { /* ignore */ }
  }
  server.close(() => process.exit(exitCode));
  setTimeout(() => process.exit(exitCode), 2000).unref();
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('uncaughtException', err => {
  console.error('[cfw-server] uncaughtException:', err && err.stack || err);
  shutdown(1);
});

server.listen(PORT, HOST, () => {
  console.log('CFW_LINUX_SERVER_READY', JSON.stringify({
    listen: `http://${HOST}:${PORT}`,
    dataDir: DATA_DIR,
    ...nodeCapabilities(env)
  }));
  if (hasModule(env, 'trust-wall')) {
    const probeTimer = setInterval(() => {
      runScheduledTrustProbes(env).catch(() => {});
    }, 5 * 60 * 1000);
    probeTimer.unref();
  }
});
