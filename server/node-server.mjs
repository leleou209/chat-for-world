#!/usr/bin/env node
// chat for world · Linux 独立微服务器运行时（零第三方依赖，直接运行 server/src/worker.js + 6 DO）
//
// 环境变量：
//   PORT=8787  HOST=0.0.0.0  DATA_DIR=./data  CFW_MODS_DIR=./data/mods
//   CFW_NODE_ID=bj-hub  CFW_ROLE=center|worker  CFW_MODULES=center,federation  CFW_UNIT_TYPE=linux-3core
//   CFW_INIT_CORES=3  CFW_ENV=production
//   ADMIN_RESET_TOKEN=<secret>  SESSION_SECRET=<secret>
//   CFW_PEERS=sg-edge=http://1.2.3.4:8787,big-hub=https://hub.example.net#upstream (可选，启动时登记初始直连邻居；#upstream|#peer 指定角色)
//   CFW_TRUSTED_PROXIES=127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8 (反代可信来源；未设置时仅信任环回)
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import worker from './src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from './src/dos.js';
import { AdminDO } from './src/admin-do.js';
import { NickIndexDO } from './src/nick-index-do.js';
import { AliasDO } from './src/alias-do.js';
import { hasModule, nodeCapabilities } from './src/modules.js';
import { runScheduledTrustProbes } from './src/trust-wall.js';
import { persistentNamespaceFor, upgradeHttpToWebSocket } from './node-storage.mjs';
import { createLinuxModLoader } from './node-mod-loader.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = String(process.env.HOST || '0.0.0.0');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'));
const MODS_DIR = path.resolve(process.env.CFW_MODS_DIR || path.join(DATA_DIR, 'mods'));
const INIT_CORES = Math.max(0, Number(process.env.CFW_INIT_CORES || 1));

// 若未显式传入令牌，首次启动自动生成并持久化在 DATA_DIR/secrets.json（绝不写进仓库）
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(MODS_DIR, { recursive: true });
const secretFile = path.join(DATA_DIR, 'secrets.json');
let persistedSecrets = {};
try {
  if (fs.existsSync(secretFile)) persistedSecrets = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
} catch { /* ignore */ }

const ADMIN_RESET_TOKEN = process.env.ADMIN_RESET_TOKEN || persistedSecrets.ADMIN_RESET_TOKEN || crypto.randomBytes(24).toString('hex');
// 仅记录“令牌是否来自自动落盘”这一事实，启动引导日志只指路、绝不打印明文。
const adminTokenFromSecrets = !process.env.ADMIN_RESET_TOKEN && !!persistedSecrets.ADMIN_RESET_TOKEN;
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
  CFW_CORE_MODE: process.env.CFW_CORE_MODE || 'full',
  CFW_ACCESS_MODE: process.env.CFW_ACCESS_MODE || '',
  CFW_ACCESS_KEY: process.env.CFW_ACCESS_KEY || '',
  CFW_SERVER_IDENTITY_KEY: process.env.CFW_SERVER_IDENTITY_KEY || '',
  CFW_PUBLIC_ENDPOINTS: process.env.CFW_PUBLIC_ENDPOINTS || '',
  SCOREBOARD_ANNOUNCE_TOKEN: process.env.SCOREBOARD_ANNOUNCE_TOKEN || '',
  TURN_URLS: process.env.TURN_URLS || persistedSecrets.TURN_URLS || '',
  TURN_SECRET: process.env.TURN_SECRET || persistedSecrets.TURN_SECRET || '',
  TURN_ICE_JSON: process.env.TURN_ICE_JSON || '',
  CF_CALLS_TURN_TOKEN_ID: process.env.CF_CALLS_TURN_TOKEN_ID || '',
  CF_CALLS_TURN_API_TOKEN: process.env.CF_CALLS_TURN_API_TOKEN || '',
  AI_API_URL: process.env.AI_API_URL || '',
  AI_API_KEY: process.env.AI_API_KEY || '',
  AI_MODEL: process.env.AI_MODEL || '',
  EMAIL_WEBHOOK_URL: process.env.EMAIL_WEBHOOK_URL || '',
  EMAIL_WEBHOOK_TOKEN: process.env.EMAIL_WEBHOOK_TOKEN || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  EMAIL_FROM: process.env.EMAIL_FROM || '',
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

// Linux 底座本地 mods/ 高速热刷新加载器（注入给 plugin-host.js，保持 server/src/** 零 Node 依赖）
const modLoader = createLinuxModLoader(MODS_DIR);
env.__LINUX_MOD_LOADER = modLoader;

// Linux 宿主机真实硬件墙遥测（仅存于 node-server.mjs，保持 server/src/** 零 node: 静态依赖以兼容 Wrangler）
let elMonitor = null;
try {
  elMonitor = monitorEventLoopDelay({ resolution: 20 });
  elMonitor.enable();
} catch {
  elMonitor = null;
}

function readTrimmedSysFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return null;
  }
}

function sampleHostMemory() {
  const osTotal = os.totalmem();
  const osFree = os.freemem();
  const processRssMb = Math.round(process.memoryUsage().rss / 1048576);
  if (process.platform === 'linux') {
    const maxV2 = readTrimmedSysFile('/sys/fs/cgroup/memory.max');
    const curV2 = readTrimmedSysFile('/sys/fs/cgroup/memory.current');
    if (maxV2 && maxV2 !== 'max' && curV2) {
      const limit = Number(maxV2);
      const used = Number(curV2);
      if (Number.isFinite(limit) && limit > 0 && limit < osTotal && Number.isFinite(used) && used >= 0) {
        const free = Math.max(0, limit - used);
        return {
          source: 'cgroup',
          totalMb: Math.round(limit / 1048576),
          usedMb: Math.round(used / 1048576),
          freeMb: Math.round(free / 1048576),
          processRssMb,
          ratio: Number((used / limit).toFixed(4))
        };
      }
    }
    const maxV1 = readTrimmedSysFile('/sys/fs/cgroup/memory/memory.limit_in_bytes');
    const curV1 = readTrimmedSysFile('/sys/fs/cgroup/memory/memory.usage_in_bytes');
    if (maxV1 && curV1) {
      const limit = Number(maxV1);
      const used = Number(curV1);
      if (Number.isFinite(limit) && limit > 0 && limit < osTotal && Number.isFinite(used) && used >= 0) {
        const free = Math.max(0, limit - used);
        return {
          source: 'cgroup',
          totalMb: Math.round(limit / 1048576),
          usedMb: Math.round(used / 1048576),
          freeMb: Math.round(free / 1048576),
          processRssMb,
          ratio: Number((used / limit).toFixed(4))
        };
      }
    }
  }
  const usedBytes = Math.max(0, osTotal - osFree);
  return {
    source: 'os',
    totalMb: Math.round(osTotal / 1048576),
    usedMb: Math.round(usedBytes / 1048576),
    freeMb: Math.round(osFree / 1048576),
    processRssMb,
    ratio: osTotal > 0 ? Number((usedBytes / osTotal).toFixed(4)) : 0
  };
}

function sampleLinuxThermalAndPower() {
  if (process.platform !== 'linux') return { tempC: null, energyUj: null };
  let maxTempC = null;
  try {
    const thermalRoot = '/sys/class/thermal';
    if (fs.existsSync(thermalRoot)) {
      for (const name of fs.readdirSync(thermalRoot)) {
        if (!name.startsWith('thermal_zone')) continue;
        const raw = readTrimmedSysFile(path.join(thermalRoot, name, 'temp'));
        if (!raw) continue;
        const val = Number(raw);
        if (!Number.isFinite(val) || val <= 0) continue;
        const c = val > 1000 ? val / 1000 : val;
        if (c > 0 && c < 150 && (maxTempC === null || c > maxTempC)) {
          maxTempC = Number(c.toFixed(1));
        }
      }
    }
  } catch { /* unavailable on VPS/containers */ }
  let energyUj = null;
  try {
    const rawEnergy = readTrimmedSysFile('/sys/class/powercap/intel-rapl:0/energy_uj');
    if (rawEnergy) {
      const n = Number(rawEnergy);
      if (Number.isFinite(n) && n >= 0) energyUj = n;
    }
  } catch { /* unavailable */ }
  return { tempC: maxTempC, energyUj };
}

env.__LINUX_HOST_METRICS = {
  sample() {
    const memory = sampleHostMemory();
    const cpus = Math.max(1, (os.cpus() || []).length);
    const load1m = Number((os.loadavg()[0] || 0).toFixed(2));
    const loadPerCore = Number((load1m / cpus).toFixed(3));
    let eventLoopLagMs = 0;
    if (elMonitor) {
      try {
        const p95 = elMonitor.percentile(95);
        if (Number.isFinite(p95) && p95 >= 0) {
          eventLoopLagMs = Number((p95 / 1e6).toFixed(2));
        }
        elMonitor.reset();
      } catch {
        eventLoopLagMs = 0;
      }
    }
    const { tempC, energyUj } = sampleLinuxThermalAndPower();
    return {
      platform: 'linux-node',
      memory,
      load: {
        cpus,
        load1m,
        loadPerCore,
        eventLoopLagMs,
        tempC,
        energyUj
      },
      sampledAt: Date.now()
    };
  }
};
// Prometheus /metrics 约定的宿主指标别名（worker.js 只读该别名，保持 server/src/** 零 Node 依赖）
env.__CFW_HOST_HEALTH = env.__LINUX_HOST_METRICS;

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
    let endpoint = raw.slice(idx + 1).trim();
    if (!peerId || !endpoint) continue;
    // 支持 id=endpoint#upstream|#peer：剥离片段并显式传 role，避免 #upstream 被当成 endpoint 一部分而静默登记失败。
    let role = 'peer';
    const hashIdx = endpoint.lastIndexOf('#');
    if (hashIdx >= 0) {
      const tag = endpoint.slice(hashIdx + 1).trim().toLowerCase();
      endpoint = endpoint.slice(0, hashIdx).trim();
      if (tag === 'upstream') role = 'upstream';
      else if (tag === 'peer') role = 'peer';
    }
    if (!peerId || !endpoint) continue;
    await worker.fetch(new Request(`http://127.0.0.1:${PORT}/federation/peers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_RESET_TOKEN },
      body: JSON.stringify({ action: 'upsert', peerId, endpoint, role })
    }), env);
  }
}

// 启动前完成本地 mods/ 目录首次热扫描（单模块语法错误隔离记录，绝不阻断服务启动）
const initialModReport = await modLoader.scanAndReload();

const MAX_HTTP_BODY_BYTES = 512 * 1024;
// ── 受信任代理（CFW_TRUSTED_PROXIES）──────────────────────────
// 逗号分隔：精确 IP 或 IPv4 CIDR（如 127.0.0.1,::1,172.16.0.0/12,10.0.0.0/8）。
// 未设置时保持安全默认：仅信任环回地址；客户端自带 X-Forwarded-For / X-Real-IP 一律不采信，
// 防止攻击者用伪造头把全服共桶限流稀释成“一人一桶”。
const TRUSTED_PROXY_ENTRIES = (() => {
  const raw = String(process.env.CFW_TRUSTED_PROXIES || '').trim();
  if (!raw) return null;
  const out = [];
  for (const item of raw.split(',')) {
    const entry = normalizeProxyEntry(item.trim());
    if (entry) out.push(entry);
  }
  return out.length ? out : null;
})();

function normalizeProxyValue(value) {
  let s = String(value || '').trim().toLowerCase();
  if (s.startsWith('::ffff:')) s = s.slice(7); // IPv4-mapped IPv6 归一化
  return s;
}

function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value * 256) + n;
  }
  return value >>> 0;
}

function normalizeProxyEntry(raw) {
  const clean = normalizeProxyValue(raw);
  if (!clean) return null;
  const slash = clean.indexOf('/');
  if (slash > 0) {
    const base = ipv4ToInt(clean.slice(0, slash));
    const bits = Number(clean.slice(slash + 1));
    if (base === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return { kind: 'cidr', network: (base & mask) >>> 0, mask };
  }
  const v4 = ipv4ToInt(clean);
  if (v4 !== null) return { kind: 'exact4', value: v4 };
  return { kind: 'exact', value: clean };
}

function isTrustedProxy(remoteIp) {
  const remote = normalizeProxyValue(remoteIp);
  // 环回永远受信：本机 Caddy/nginx 反代与 docker 端口映射的直连都在这里。
  if (remote === '127.0.0.1' || remote === '::1') return true;
  if (!TRUSTED_PROXY_ENTRIES) return false;
  const v4 = ipv4ToInt(remote);
  for (const entry of TRUSTED_PROXY_ENTRIES) {
    if (entry.kind === 'cidr') {
      if (v4 !== null && ((v4 & entry.mask) >>> 0) === entry.network) return true;
    } else if (entry.kind === 'exact4') {
      if (v4 === entry.value) return true;
    } else if (entry.value === remote) {
      return true;
    }
  }
  return false;
}

function clientIp(req) {
  const remote = String((req.socket && req.socket.remoteAddress) || '127.0.0.1').trim();
  if (isTrustedProxy(remote)) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) return xff.split(',')[0].trim();
    const realIp = req.headers['x-real-ip'];
    if (typeof realIp === 'string' && realIp.trim()) return realIp.trim();
  }
  return remote;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || ('127.0.0.1:' + PORT)}`);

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

// 延迟提交 WebSocket 桥接：先完成 worker.fetch 鉴权/限流/DO 绑定，再决定发送 HTTP 101 或真实 HTTP 错误码。
// 期间缓存 RouterDO/mux 在 accept 阶段写入的早期帧（hello、离线暂存信令等），在 101 握手后按原序立刻刷出，零丢帧。
class DeferredUpgradeWebSocket {
  constructor() {
    this._real = null;
    this._readyState = 1;
    this._closed = false;
    this._listeners = new Map();
    this._pendingOps = [];
  }
  get readyState() {
    return this._real ? this._real.readyState : this._readyState;
  }
  set readyState(v) {
    this._readyState = v;
    if (this._real) this._real.readyState = v;
  }
  accept() {
    if (this._real && typeof this._real.accept === 'function') this._real.accept();
  }
  addEventListener(type, fn) {
    if (this._real) {
      this._real.addEventListener(type, fn);
      return;
    }
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    if (this._real) {
      this._real.removeEventListener(type, fn);
      return;
    }
    if (this._listeners.has(type)) this._listeners.get(type).delete(fn);
  }
  _emitLocal(type, ev) {
    const set = this._listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(ev); } catch {}
    }
  }
  send(data) {
    if (this._real) {
      this._real.send(data);
      return;
    }
    if (this._readyState !== 1 || this._closed) return;
    this._pendingOps.push({ op: 'send', data });
  }
  ping(data = '') {
    if (this._real) {
      this._real.ping(data);
      return;
    }
    if (this._readyState !== 1 || this._closed) return;
    this._pendingOps.push({ op: 'ping', data });
  }
  close(code = 1000, reason = '') {
    if (this._real) {
      this._real.close(code, reason);
      return;
    }
    if (this._closed || this._readyState >= 2) return;
    this._readyState = 3;
    this._closed = true;
    this._pendingOps.push({ op: 'close', code, reason });
    this._emitLocal('close', { code, reason });
  }
  attachReal(realWs) {
    this._real = realWs;
    for (const [type, set] of this._listeners.entries()) {
      for (const fn of set) realWs.addEventListener(type, fn);
    }
    this._listeners.clear();
    const ops = this._pendingOps.splice(0);
    for (const item of ops) {
      if (item.op === 'send') realWs.send(item.data);
      else if (item.op === 'ping') realWs.ping(item.data);
      else if (item.op === 'close') realWs.close(item.code, item.reason);
    }
  }
  abortLocally(code = 1006, reason = 'upgrade aborted') {
    if (this._real) {
      this._real.close(code, reason);
      return;
    }
    this._pendingOps.length = 0;
    this._readyState = 3;
    if (this._closed) return;
    this._closed = true;
    this._emitLocal('close', { code, reason });
  }
}

function writeHttpUpgradeError(socket, status, headersObj = {}, bodyText = '') {
  if (!socket || socket.destroyed) return;
  const code = Number(status) || 500;
  const reason = http.STATUS_CODES[code] || 'Error';
  const bodyBuf = Buffer.from(String(bodyText || ''), 'utf8');
  const lines = [`HTTP/1.1 ${code} ${reason}`];
  const hasContentType = Object.keys(headersObj).some(k => k.toLowerCase() === 'content-type');
  if (!hasContentType) lines.push('Content-Type: application/json; charset=utf-8');
  for (const [k, v] of Object.entries(headersObj)) {
    if (v === undefined || v === null) continue;
    const lk = k.toLowerCase();
    if (lk === 'connection' || lk === 'content-length' || lk === 'transfer-encoding') continue;
    lines.push(`${k}: ${String(v).replace(/[\r\n]+/g, ' ')}`);
  }
  lines.push(`Content-Length: ${bodyBuf.length}`);
  lines.push('Connection: close');
  lines.push('', '');
  try {
    socket.write(Buffer.concat([Buffer.from(lines.join('\r\n'), 'utf8'), bodyBuf]));
    socket.end();
  } catch { /* ignore */ }
  const t = setTimeout(() => {
    try { if (!socket.destroyed) socket.destroy(); } catch {}
  }, 500);
  if (t.unref) t.unref();
}

// 真实 WebSocket 升级（/signal/ws、/relay/ws 与 /mux/ws）
server.on('upgrade', (req, socket, head) => {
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
    writeHttpUpgradeError(socket, 404, {}, JSON.stringify({ ok: false, error: 'not found' }));
    return;
  }
  if (!req.headers['sec-websocket-key']) {
    writeHttpUpgradeError(socket, 400, {}, JSON.stringify({ ok: false, error: 'missing sec-websocket-key' }));
    return;
  }
  // 暂停可读侧，待异步鉴权、限流与 DO 绑定全部完成后再发送 101 并恢复读侧，避免误发 101 引发重连风暴或丢失首包
  try { socket.pause(); } catch {}
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : String(v));
  }
  headers.delete('x-cfw-internal-mux');
  headers.set('upgrade', 'websocket');
  headers.set('cf-connecting-ip', clientIp(req));

  const ws = new DeferredUpgradeWebSocket();
  let preUpgradeClosed = false;
  const onPreClose = () => {
    preUpgradeClosed = true;
    ws.abortLocally(1006, 'client closed before upgrade');
  };
  socket.once('close', onPreClose);

  const store = { ws, consumed: false };
  upgradeStorage.run(store, async () => {
    try {
      const resp = await worker.fetch(new Request(url.toString(), { method: 'GET', headers }), env);
      socket.removeListener('close', onPreClose);
      if (preUpgradeClosed || socket.destroyed) {
        ws.abortLocally(1006, 'client closed before upgrade');
        return;
      }
      if (resp && resp.status === 101 && store.consumed) {
        const realWs = upgradeHttpToWebSocket(req, socket);
        if (!realWs) {
          ws.abortLocally(1011, 'upgrade failed');
          return;
        }
        socket.on('end', () => {
          try { if (!socket.destroyed) socket.destroy(); } catch {}
        });
        ws.attachReal(realWs);
        if (head && head.length > 0 && typeof realWs._onData === 'function') {
          realWs._onData(head);
        }
        try { socket.resume(); } catch {}
        return;
      }
      ws.abortLocally(1008, 'rejected');
      const status = (resp && resp.status) || 500;
      // 400/401/403 鉴权与身份参数拒收：保持协议 1008 close 语义以便浏览器/WebView 客户端精确识别 unauthorized/forbidden 并立刻清 token 重鉴权（且不发送 hello，避免触发退避清零）；
      // 429/501/503/5xx 等限流与服务不可用拒收：严禁写入 HTTP 101，直接回真实 HTTP 错误码，彻底阻断 101 -> onopen -> 250ms 重连风暴。
      if (status === 400 || status === 401 || status === 403) {
        let reason = status === 401 ? 'unauthorized'
          : (status === 403 ? 'forbidden' : 'rejected');
        if (status === 403 && resp) {
          const parsedErr = await resp.json().catch(() => null);
          if (parsedErr && parsedErr.error === 'device_revoked') reason = 'device-revoked';
        }
        const realWs = upgradeHttpToWebSocket(req, socket);
        if (realWs) {
          realWs.close(1008, reason);
        }
        return;
      }
      const bodyText = resp ? await resp.text().catch(() => '') : JSON.stringify({ ok: false, error: 'rejected' });
      const errHeaders = {};
      if (resp && resp.headers) {
        const ct = resp.headers.get('content-type');
        const ra = resp.headers.get('retry-after');
        if (ct) errHeaders['Content-Type'] = ct;
        if (ra) errHeaders['Retry-After'] = ra;
      }
      writeHttpUpgradeError(socket, status, errHeaders, bodyText);
    } catch {
      socket.removeListener('close', onPreClose);
      ws.abortLocally(1011, 'internal error');
      writeHttpUpgradeError(socket, 500, {}, JSON.stringify({ ok: false, error: 'internal error' }));
    }
  });
});

server.requestTimeout = 15000;
server.headersTimeout = 10000;

function shutdown(exitCode = 0) {
  try { if (elMonitor) elMonitor.disable(); } catch { /* ignore */ }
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
  // 脱敏引导：只指出令牌落盘位置，绝不打印明文密钥。
  if (adminTokenFromSecrets) {
    console.log('[cfw] Initial admin token stored at ' + secretFile
      + ' (never logged in plaintext; Docker: docker compose exec cfw-server cat /data/secrets.json)');
  }
  console.log('CFW_LINUX_SERVER_READY', JSON.stringify({
    listen: `http://${HOST}:${PORT}`,
    dataDir: DATA_DIR,
    modsDir: MODS_DIR,
    loadedLocalMods: initialModReport.loadedCount,
    ...nodeCapabilities(env)
  }));
  if (hasModule(env, 'center')) {
    const scheduledTimer = setInterval(() => {
      worker.scheduled({ cron: '*/5 * * * *' }, env, null).catch(() => {});
    }, 5 * 60 * 1000);
    scheduledTimer.unref();
  } else if (hasModule(env, 'trust-wall')) {
    const probeTimer = setInterval(() => {
      runScheduledTrustProbes(env).catch(() => {});
    }, 5 * 60 * 1000);
    probeTimer.unref();
  }
});
