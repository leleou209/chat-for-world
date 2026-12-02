// chat for world · 统一双底座三层接口化模块宿主（ModContract v1 · Linux Node + Cloudflare Workers）
//
// 架构约束：
// 1. 零 Node.js 内置模块依赖：本文件与 server/src/mods/*.js 必须可直接被 Cloudflare Wrangler 打包；
//    Linux 本地 mods/ 扫描与热重载能力仅由 server/node-server.mjs 经 env.__LINUX_MOD_LOADER 注入。
// 2. 三层模块体系：
//    - Level 0 (核心引擎, locked: true)     ：core-im（禁止停用/卸载，切关恒返 403 core_mod_locked）
//    - Level 1 (系统内核件, protected: true)：cluster-topology / server-cluster / trust-wall（软停用需干跑影响确认且保留快照）
//    - Level 2 (业务扩展件, ModContract v1) ：5 大官方内置件 + Linux 本地 mods/ 热载件 + 跨底座零重部署 Remote Interface Mods
// 3. 信任模型与故障熔断（如实说明，不夸大隔离强度）：
//    - Remote Interface Mod 走 HMAC 签名的 HTTP 代理，不接触宿主进程；
//    - Linux 本地 mods/ 是**管理员显式启用并可信审计的宿主内代码**：运行在宿主进程内，拥有宿主全部权限
//      （可读 process.env、可加载 node:* 模块），仅通过 ModContext（KV/Blob 按 modId 命名空间隔离 + 鉴权/超时）
//      访问平台能力——启用本地 Mod 即视为信任该代码，绝不把它当作沙箱隔离边界；
//    - 每次执行受超时控制（500~15000ms，默认 8000ms）、try/catch 与连续异常熔断保护，单模块崩溃绝不影响核心 IM 与 WebSocket。
import {
  parseNodeConfig,
  hasModule,
  SYSTEM_MOD_IDS,
  getSystemModOverrides,
  setSystemModOverride,
  isSystemModEnabled
} from './modules.js';
import { BUILTIN_MODS, BUILTIN_MOD_LIST } from './mods/index.js';
import { verifyEmailGateTicket, commitEmailGateBinding } from './mods/email-gate.js';
import { buildHalfTierNotice } from './trust-wall.js';

export const CORE_MOD_CATALOG = Object.freeze({
  'core-im': Object.freeze({
    contractVersion: 1,
    id: 'core-im',
    name: '核心通信与底层友邻引擎',
    version: '1.0.0',
    tier: 0,
    source: 'core',
    category: 'core',
    trustLevel: 'green',
    yellowReason: null,
    locked: true,
    protected: true,
    canDisable: false,
    description: 'Registry/Signal/Relay/Mux 端到端加密通信核心 + 底层 1v1 友邻引擎（不可卸载或停用）',
    routes: ['/registry/*', '/signal/*', '/relay/*', '/mux/ws', '/health']
  })
});

export const SYSTEM_MOD_CATALOG = Object.freeze({
  'cluster-topology': Object.freeze({
    contractVersion: 1,
    id: 'cluster-topology',
    name: '多核服务器 · 节点纳管与共用高速路',
    version: '1.0.0',
    tier: 1,
    source: 'system',
    category: 'system',
    trustLevel: 'green',
    yellowReason: null,
    locked: false,
    protected: true,
    canDisable: true,
    description: '可调树图拓扑、节点纳管与跨核共用高速路转发（停用保留拓扑快照，重开即恢复）',
    routes: ['/admin/topology/*', '/cluster/*']
  }),
  'server-cluster': Object.freeze({
    contractVersion: 1,
    id: 'server-cluster',
    name: '服务器集群 · 1v1 友邻与多大核上联路由',
    version: '1.0.0',
    tier: 1,
    source: 'system',
    category: 'system',
    trustLevel: 'green',
    yellowReason: null,
    locked: false,
    protected: true,
    canDisable: true,
    description: '1v1 友邻直连、跨服转发与多大核上联路由（停用保留友邻表快照，重开即恢复）',
    routes: ['/federation/*']
  }),
  'trust-wall': Object.freeze({
    contractVersion: 1,
    id: 'trust-wall',
    name: '大服联合评分墙 (≥10核专属)',
    version: '1.0.0',
    tier: 1,
    source: 'system',
    category: 'system',
    trustLevel: 'green',
    yellowReason: null,
    locked: false,
    protected: true,
    canDisable: true,
    description: '≥10 核大服联合制评分墙、预警降档、高危全网广播与 30 天黑名单（停用保留评分墙快照）',
    routes: ['/trust/*', '/admin/trust/*', '/federation/trust-sync']
  })
});

export const PLUGIN_CATALOG = Object.freeze(
  Object.fromEntries(
    BUILTIN_MOD_LIST.map(m => [
      m.id,
      Object.freeze({
        contractVersion: m.contractVersion,
        id: m.id,
        name: m.name,
        version: m.version,
        tier: m.tier,
        source: m.source,
        category: m.category,
        visibility: m.visibility === 'server-only' ? 'server-only' : 'public',
        trustLevel: m.trustLevel,
        yellowReason: m.yellowReason,
        description: m.description,
        routes: m.routes,
        hasAdminActions: typeof m.adminAction === 'function'
      })
    ])
  )
);

const CUSTOM_MOD_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const EXT_KV_KEY_RE = /^[a-z0-9._-]{1,32}$/i;
const CIRCUIT_BREAKER_THRESHOLD = 5;
const CIRCUIT_BREAKER_COOLDOWN_MS = 15000;

const memPluginStates = new WeakMap(); // env -> Map<ns, obj>
const memBlobFallback = new WeakMap(); // env -> Map<key, { dataB64, meta }>
const modRuntimeStats = new WeakMap(); // env -> Map<modId, stats>
const cfReloadMeta = new WeakMap();    // env -> { lastReloadAt, reloadDurationMs }

// memory-do-fallback（未绑 R2 时的内存 Blob 回退）配额：
// 默认全局 32MB / 单件 4MB / 最多 256 条，可用 env 覆盖；超限按 LRU 淘汰，单件超限直接拒绝。
const MEM_BLOB_DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const MEM_BLOB_DEFAULT_MAX_ITEM_BYTES = 4 * 1024 * 1024;
const MEM_BLOB_DEFAULT_MAX_ITEMS = 256;
const MAX_REMOTE_MOD_RESPONSE_BYTES = 8 * 1024 * 1024;

function readPositiveEnv(raw, fallback) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-cluster-token,x-cfw-invite-code,x-cfw-email-ticket,x-group-token',
      'access-control-expose-headers': 'retry-after'
    }
  });
}

function internalHeaders(env) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'x-internal-admin': String((env && env.ADMIN_RESET_TOKEN) || '')
  };
}

function getMemMap(wm, env) {
  const key = (env && typeof env === 'object') ? env : {};
  let m = wm.get(key);
  if (!m) {
    m = new Map();
    wm.set(key, m);
  }
  return m;
}

function memBlobLimits(env) {
  return {
    maxBytes: readPositiveEnv(env && env.CFW_MEM_BLOB_MAX_BYTES, MEM_BLOB_DEFAULT_MAX_BYTES),
    maxItemBytes: readPositiveEnv(env && env.CFW_MEM_BLOB_MAX_ITEM_BYTES, MEM_BLOB_DEFAULT_MAX_ITEM_BYTES),
    maxItems: readPositiveEnv(env && env.CFW_MEM_BLOB_MAX_ITEMS, MEM_BLOB_DEFAULT_MAX_ITEMS)
  };
}

function memBlobEntryBytes(entry) {
  return Math.max(0, String((entry && entry.dataB64) || '').length);
}

// Map 插入序即 LRU 顺序：命中/更新先删后插，把条目移到末尾（最近使用）。
function memBlobTouch(map, key, entry) {
  map.delete(key);
  map.set(key, entry);
}

function memBlobEnforceLimits(map, limits) {
  while (map.size > limits.maxItems) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  let total = 0;
  for (const entry of map.values()) total += memBlobEntryBytes(entry);
  while (total > limits.maxBytes && map.size) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    total -= memBlobEntryBytes(map.get(oldest));
    map.delete(oldest);
  }
}

function cloneSafe(val) {
  if (val === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return null;
  }
}

function clampTimeoutMs(v, fallback = 8000) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(500, Math.min(15000, Math.floor(n)));
}

function isReservedModId(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key) return true;
  if (CORE_MOD_CATALOG[key]) return true;
  if (SYSTEM_MOD_CATALOG[key]) return true;
  if (Array.isArray(SYSTEM_MOD_IDS) && SYSTEM_MOD_IDS.includes(key)) return true;
  if (PLUGIN_CATALOG[key]) return true;
  return false;
}

function fnv1aHex(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function extModKvBucket(modId) {
  const base = `xm.${modId}`;
  if (base.length <= 48) return base;
  return `xm.${modId.slice(0, 36)}.${fnv1aHex(modId)}`;
}

function sanitizeScopedBlobKey(modId, key) {
  const cleanKey = String(key || '').trim();
  if (
    !cleanKey
    || cleanKey.length > 128
    || cleanKey.startsWith('/')
    || cleanKey.includes('..')
    || cleanKey.includes('\\')
    || cleanKey.includes('\0')
    || !/^[a-z0-9._/-]+$/i.test(cleanKey)
  ) {
    throw new Error('invalid blob key');
  }
  return `extmod/${modId}/${cleanKey}`;
}

function sanitizeCustomRoutes(id, rawRoutes) {
  const prefix = `/plugins/${id}/`;
  if (!Array.isArray(rawRoutes) || !rawRoutes.length) {
    return [`/plugins/${id}/*`];
  }
  const out = [];
  for (const r of rawRoutes) {
    const s = String(r || '').trim();
    if (!s) continue;
    if (s === `/plugins/${id}` || s.startsWith(prefix)) {
      out.push(s.slice(0, 128));
    } else if (s.startsWith('/')) {
      out.push(`/plugins/${id}${s}`.slice(0, 128));
    }
    if (out.length >= 32) break;
  }
  return out.length ? out : [`/plugins/${id}/*`];
}

function validateRemoteEndpoint(rawEndpoint, env) {
  const raw = String(rawEndpoint || '').trim();
  if (!raw) return { ok: false, error: 'endpoint required' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'invalid endpoint URL' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'endpoint must not embed credentials' };
  }
  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const isProd = String((env && env.CFW_ENV) || 'dev').trim().toLowerCase() === 'production';
  if (proto === 'https:') {
    return { ok: true, endpoint: parsed.toString().replace(/\/+$/, '') };
  }
  if (proto === 'http:' && !isProd && (host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]')) {
    return { ok: true, endpoint: parsed.toString().replace(/\/+$/, '') };
  }
  return {
    ok: false,
    error: isProd
      ? 'remote mod endpoint must use https:// in production'
      : 'remote mod endpoint must use https:// (or http://127.0.0.1 / http://localhost outside production)'
  };
}

function getModStats(env, modId) {
  const map = getMemMap(modRuntimeStats, env);
  let st = map.get(modId);
  if (!st) {
    st = {
      errors: 0,
      consecutiveErrors: 0,
      lastError: null,
      lastErrorAt: null,
      circuitOpenUntil: null
    };
    map.set(modId, st);
  }
  return st;
}

function resetModCircuit(env, modId) {
  const map = getMemMap(modRuntimeStats, env);
  const st = map.get(modId);
  if (st) {
    st.consecutiveErrors = 0;
    st.circuitOpenUntil = null;
  }
}

function clearModStats(env, modId) {
  const map = getMemMap(modRuntimeStats, env);
  map.delete(modId);
}

async function runModWithIsolation(env, modId, timeoutMs, fn) {
  const stats = getModStats(env, modId);
  const now = Date.now();
  if (stats.circuitOpenUntil && stats.circuitOpenUntil > now) {
    return json({
      ok: false,
      error: 'mod_circuit_open',
      modId,
      retryAfterMs: stats.circuitOpenUntil - now,
      consecutiveErrors: stats.consecutiveErrors,
      lastError: stats.lastError
    }, 503);
  }
  const effectiveTimeout = clampTimeoutMs(timeoutMs, 8000);
  let timer = null;
  try {
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`mod execution timed out after ${effectiveTimeout}ms`)), effectiveTimeout);
      if (timer && typeof timer.unref === 'function') timer.unref();
    });
    const taskPromise = Promise.resolve().then(fn);
    // 防止超时后异步任务延迟抛错触发 unhandledRejection
    taskPromise.catch(() => {});
    const result = await Promise.race([taskPromise, timeoutPromise]);
    if (!(result instanceof Response)) {
      throw new Error('mod handle() must return a Response');
    }
    stats.consecutiveErrors = 0;
    stats.circuitOpenUntil = null;
    return result;
  } catch (err) {
    const detail = String((err && err.message) || err || 'unknown error').slice(0, 300);
    stats.errors += 1;
    stats.consecutiveErrors += 1;
    stats.lastError = detail;
    stats.lastErrorAt = Date.now();
    if (stats.consecutiveErrors >= CIRCUIT_BREAKER_THRESHOLD) {
      stats.circuitOpenUntil = Date.now() + CIRCUIT_BREAKER_COOLDOWN_MS;
    }
    return json({
      ok: false,
      error: 'mod_runtime_error',
      modId,
      detail
    }, 502);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(message)));
  return Array.from(new Uint8Array(sig), b => b.toString(16).padStart(2, '0')).join('');
}

async function safeRecordAudit(recordAdminAudit, env, request, entry) {
  if (typeof recordAdminAudit !== 'function') return;
  try {
    await recordAdminAudit(env, request, entry);
  } catch { /* non-fatal */ }
}

function getLinuxModLoader(env) {
  if (env && env.__LINUX_MOD_LOADER && typeof env.__LINUX_MOD_LOADER.listMods === 'function') {
    return env.__LINUX_MOD_LOADER;
  }
  return null;
}

async function getRemoteModsStore(adapter) {
  const stored = await adapter.kv.get('remote-mods');
  const mods = (stored && stored.mods && typeof stored.mods === 'object' && !Array.isArray(stored.mods))
    ? stored.mods
    : {};
  return { mods, updatedAt: Number((stored && stored.updatedAt) || 0) };
}

function sanitizeRemoteModRecord(rec, { enabled, config, stats } = {}) {
  return {
    contractVersion: 1,
    id: rec.id,
    name: rec.name,
    version: rec.version || '1.0.0',
    tier: 2,
    source: 'remote-interface',
    category: rec.category || 'remote',
    visibility: 'public',
    trustLevel: rec.trustLevel === 'green' ? 'green' : 'yellow',
    yellowReason: rec.trustLevel === 'green' ? null : (rec.yellowReason || '远程接口扩展模块（请求转发至外部服务端点）'),
    description: rec.description || '',
    routes: Array.isArray(rec.routes) && rec.routes.length ? rec.routes : [`/plugins/${rec.id}/*`],
    locked: false,
    protected: false,
    canDisable: true,
    enabled: typeof enabled === 'boolean' ? enabled : Boolean(rec.enabled),
    endpoint: rec.endpoint,
    hasSecret: Boolean(rec.secret),
    timeoutMs: clampTimeoutMs(rec.timeoutMs, 8000),
    sha256: null,
    loadedAt: rec.updatedAt || rec.createdAt || null,
    createdAt: rec.createdAt || null,
    updatedAt: rec.updatedAt || null,
    errors: stats ? stats.errors : 0,
    consecutiveErrors: stats ? stats.consecutiveErrors : 0,
    lastError: stats ? stats.lastError : null,
    lastErrorAt: stats ? stats.lastErrorAt : null,
    config: config || {}
  };
}

/**
 * 自动探测运行底座并构造统一平台能力适配器（Linux Node vs Cloudflare Worker）。
 */
export function createPlatformAdapter(env = {}) {
  const isLinux = !!(env && env.__LINUX_BLOB_STORE);
  const platform = isLinux ? 'linux-node' : 'cloudflare-worker';

  const kv = {
    async get(ns) {
      if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
        try {
          const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
          const res = await admin.fetch(new Request(`https://internal/admin/plugin/state?ns=${encodeURIComponent(ns)}`, {
            method: 'GET',
            headers: internalHeaders(env)
          }));
          const data = await res.json().catch(() => null);
          if (res.ok && data && data.ok && data.state) return data.state;
        } catch { /* fallback */ }
      }
      return getMemMap(memPluginStates, env).get(ns) || null;
    },
    async put(ns, state) {
      getMemMap(memPluginStates, env).set(ns, state);
      if (env && env.ADMIN && typeof env.ADMIN.get === 'function' && typeof env.ADMIN.idFromName === 'function') {
        try {
          const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
          await admin.fetch(new Request('https://internal/admin/plugin/state', {
            method: 'POST',
            headers: internalHeaders(env),
            body: JSON.stringify({ ns, state })
          }));
        } catch { /* non-fatal */ }
      }
    }
  };

  let blobBackend = 'memory-do-fallback';
  if (isLinux) blobBackend = 'linux-disk';
  else if (env && env.CLOUD_DRIVE_R2 && typeof env.CLOUD_DRIVE_R2.put === 'function') blobBackend = 'cloudflare-r2';

  const blob = {
    backend: blobBackend,
    async put(key, dataB64, meta = {}) {
      if (isLinux) {
        return await env.__LINUX_BLOB_STORE.put(key, dataB64, meta);
      }
      if (env && env.CLOUD_DRIVE_R2 && typeof env.CLOUD_DRIVE_R2.put === 'function') {
        await env.CLOUD_DRIVE_R2.put(key, dataB64, { customMetadata: { meta: JSON.stringify(meta) } });
        return { ok: true, backend: 'cloudflare-r2' };
      }
      // Cloudflare 无 R2 绑定时的轻量回退（isolate 内存，受显式配额 + LRU 淘汰保护）
      const map = getMemMap(memBlobFallback, env);
      const limits = memBlobLimits(env);
      const entry = { dataB64, meta };
      const itemBytes = memBlobEntryBytes(entry);
      if (itemBytes > limits.maxItemBytes) {
        throw new Error(`memory blob item exceeds ${limits.maxItemBytes} bytes (got ${itemBytes}); bind CLOUD_DRIVE_R2 or raise CFW_MEM_BLOB_MAX_ITEM_BYTES`);
      }
      if (map.has(key)) map.delete(key); // 覆盖写：先移除旧条目，避免 LRU 顺序与字节统计失真
      map.set(key, entry);
      memBlobEnforceLimits(map, limits);
      return { ok: true, backend: 'memory-do-fallback' };
    },
    async get(key) {
      if (isLinux) {
        return await env.__LINUX_BLOB_STORE.get(key);
      }
      if (env && env.CLOUD_DRIVE_R2 && typeof env.CLOUD_DRIVE_R2.get === 'function') {
        const obj = await env.CLOUD_DRIVE_R2.get(key);
        if (!obj) return null;
        const dataB64 = await obj.text();
        let meta = {};
        try { meta = JSON.parse((obj.customMetadata && obj.customMetadata.meta) || '{}'); } catch {}
        return { dataB64, meta };
      }
      const map = getMemMap(memBlobFallback, env);
      const entry = map.get(key);
      if (entry) memBlobTouch(map, key, entry);
      return entry || null;
    },
    async delete(key) {
      if (isLinux) {
        return await env.__LINUX_BLOB_STORE.delete(key);
      }
      if (env && env.CLOUD_DRIVE_R2 && typeof env.CLOUD_DRIVE_R2.delete === 'function') {
        await env.CLOUD_DRIVE_R2.delete(key);
        return true;
      }
      return getMemMap(memBlobFallback, env).delete(key);
    }
  };

  let turnBackend = 'stun-only';
  if (env && env.CF_CALLS_TURN_TOKEN_ID && env.CF_CALLS_TURN_API_TOKEN) turnBackend = 'cloudflare-calls-turn';
  else if (env && env.TURN_URLS && env.TURN_SECRET) turnBackend = 'linux-coturn-hmac';
  else if (env && env.TURN_ICE_JSON) turnBackend = 'static-ice-json';

  let aiBackend = 'builtin-local-assistant';
  if (env && env.AI && typeof env.AI.run === 'function') aiBackend = 'cloudflare-workers-ai';
  else if (env && env.AI_API_URL) aiBackend = 'openai-compatible-http';

  const ai = {
    backend: aiBackend,
    async complete({ prompt, systemPrompt = '', model = '', senderNick = '' }) {
      const cleanPrompt = String(prompt || '').trim();
      const sys = systemPrompt || '你是 chat for world 隐私聊天的显式触发 AI 助手，回答简洁清晰。';
      // 1. Cloudflare Workers AI 原生绑定
      if (env && env.AI && typeof env.AI.run === 'function') {
        const targetModel = model || String(env.AI_MODEL || '@cf/meta/llama-3.1-8b-instruct');
        const out = await env.AI.run(targetModel, {
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: cleanPrompt }
          ]
        });
        const text = String((out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content))) || '').trim();
        return { reply: text || '（AI 暂无返回内容）', provider: 'cloudflare-workers-ai', model: targetModel };
      }
      // 2. Linux Ollama / 第三方 OpenAI-Compatible API
      if (env && env.AI_API_URL) {
        const targetModel = model || String(env.AI_MODEL || 'gpt-4o-mini');
        const headers = { 'content-type': 'application/json' };
        if (env.AI_API_KEY) headers.authorization = `Bearer ${env.AI_API_KEY}`;
        const res = await fetch(String(env.AI_API_URL), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: cleanPrompt }
            ],
            temperature: 0.5
          })
        });
        const data = await res.json().catch(() => null);
        const text = String(
          (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) ||
          (data && data.message && data.message.content) ||
          (data && data.response) || ''
        ).trim();
        if (!res.ok || !text) throw new Error((data && data.error && data.error.message) || `AI API HTTP ${res.status}`);
        return { reply: text, provider: 'openai-compatible-http', model: targetModel };
      }
      // 3. 内置零密钥本地响应器（确保未填外部模型 Key 时仍可端到端验证插件管道与隐私边界）
      const stripped = cleanPrompt.replace(/^@(?:bot|ai|助手)\s*/i, '').trim();
      const lower = stripped.toLowerCase();
      let reply = '';
      if (/^(ping|测试|test|hello|hi|你好)/i.test(stripped)) {
        reply = `你好${senderNick ? ' ' + senderNick : ''}！AI Bot 插件已就绪（底座：${platform}，模式：仅显式 @Bot 触发，绝不旁听全群）。`;
      } else if (lower.includes('时间') || lower.includes('time')) {
        reply = `当前服务器 UTC 时间：${new Date().toISOString()}（底座：${platform}）。`;
      } else if (lower.includes('总结') || lower.includes('摘要')) {
        reply = `已收到摘要请求（${stripped.length} 字）。如需接入完整大模型，可在服务端配置 AI_API_URL / Ollama 或绑定 Cloudflare Workers AI。`;
      } else {
        reply = `[本地轻量助手 · ${platform}] 已收到显式指令：「${stripped.slice(0, 120)}」。当前运行于免密钥本地回退模式，配置 AI_API_URL 或 CF Workers AI 后即可无缝升级为大模型回复。`;
      }
      return { reply, provider: 'builtin-local-assistant', model: 'cfw-echo-v1' };
    }
  };

  return {
    platform,
    kv,
    blob,
    turnBackend,
    ai
  };
}

/**
 * 解析当前节点已启用的 Level 2 模块集合（内置 5 件 + Linux 本地热载件 + Remote Interface Mods）。
 * 安全铁律：新扫描发现的 linux-local 模块默认 enabled: false，必须在 AdminDO overrides 显式置 true 才启用。
 */
export async function getEnabledPluginsState(env) {
  const adapter = createPlatformAdapter(env);
  const [stored, remoteStore] = await Promise.all([
    adapter.kv.get('registry'),
    getRemoteModsStore(adapter)
  ]);
  const overrides = (stored && stored.overrides && typeof stored.overrides === 'object') ? stored.overrides : {};
  const configs = (stored && stored.configs && typeof stored.configs === 'object') ? stored.configs : {};
  const enabled = new Set();

  // 1. 内置 5 件：CFW_PLUGINS 或默认 2 个纯绿件 + CFW_MODULES 合并 + AdminDO overrides
  const rawEnv = String((env && env.CFW_PLUGINS) || '').trim();
  const cfg = parseNodeConfig(env);
  if (rawEnv) {
    for (const item of rawEnv.split(',')) {
      const id = item.trim().toLowerCase();
      if (PLUGIN_CATALOG[id]) enabled.add(id);
    }
  } else {
    for (const defaultId of ['quota-guard', 'media-relay']) {
      if (BUILTIN_MODS[defaultId] && BUILTIN_MODS[defaultId].defaultEnabled !== false) {
        enabled.add(defaultId);
      }
    }
  }
  for (const mod of cfg.modules || []) {
    if (PLUGIN_CATALOG[mod]) enabled.add(mod);
  }
  for (const [id, on] of Object.entries(overrides)) {
    if (!PLUGIN_CATALOG[id]) continue;
    if (on === true) enabled.add(id);
    else if (on === false) enabled.delete(id);
  }

  // 2. Linux 本地 mods/ 热载模块：严格默认关闭，仅当 AdminDO overrides[id] === true 时启用
  const linuxLoader = getLinuxModLoader(env);
  const localMods = linuxLoader ? linuxLoader.listMods() : [];
  for (const lm of localMods) {
    if (overrides[lm.id] === true) enabled.add(lm.id);
  }

  // 3. Remote Interface Mods（Cloudflare + Linux 通用零重部署）：尊重 overrides 与 record.enabled
  const remoteMods = remoteStore.mods || {};
  for (const [id, rec] of Object.entries(remoteMods)) {
    if (!rec || typeof rec !== 'object') continue;
    const isOn = overrides[id] === true || (overrides[id] === undefined && rec.enabled === true);
    if (isOn) enabled.add(id);
  }

  return {
    adapter,
    enabled: [...enabled],
    configs,
    overrides,
    localMods,
    remoteMods
  };
}

export async function getPublicPluginsManifest(env) {
  const [st, sysState] = await Promise.all([
    getEnabledPluginsState(env),
    getSystemModOverrides(env).catch(() => ({ overrides: {}, updatedAt: 0 }))
  ]);
  const { adapter, enabled, localMods, remoteMods } = st;
  const isServerOnlyBuiltin = id => Boolean(PLUGIN_CATALOG[id] && PLUGIN_CATALOG[id].visibility === 'server-only');
  const publicEnabledIds = enabled.filter(id => !isServerOnlyBuiltin(id));
  const enabledSet = new Set(publicEnabledIds);

  // 内置已启用插件（严格排除 server-only 服务端治理件，绝不向外部客户端暴露）
  const builtinItems = publicEnabledIds
    .filter(id => Boolean(PLUGIN_CATALOG[id]))
    .map(id => {
      const meta = PLUGIN_CATALOG[id];
      let backend = adapter.platform;
      if (id === 'cloud-drive') backend = adapter.blob.backend;
      else if (id === 'media-relay') backend = adapter.turnBackend;
      else if (id === 'ai-bot') backend = adapter.ai.backend;
      return { ...meta, enabled: true, backend };
    });

  // 已启用的外部自定义扩展（Linux 本地 + Remote Interface）
  const activeCustomMods = [];
  const customPluginItems = [];

  for (const lm of localMods) {
    if (!enabledSet.has(lm.id)) continue;
    activeCustomMods.push({
      id: lm.id,
      name: lm.name,
      version: lm.version,
      source: 'linux-local',
      trustLevel: lm.trustLevel,
      sha256: lm.sha256 || null,
      routes: lm.routes
    });
    customPluginItems.push({
      contractVersion: lm.contractVersion || 1,
      id: lm.id,
      name: lm.name,
      version: lm.version,
      tier: 2,
      source: 'linux-local',
      category: lm.category || 'custom',
      visibility: 'public',
      trustLevel: lm.trustLevel,
      yellowReason: lm.yellowReason || null,
      description: lm.description || '',
      routes: lm.routes,
      sha256: lm.sha256 || null,
      enabled: true,
      backend: 'linux-local'
    });
  }

  for (const rec of Object.values(remoteMods || {})) {
    if (!rec || !enabledSet.has(rec.id)) continue;
    const trustLevel = rec.trustLevel === 'green' ? 'green' : 'yellow';
    const routes = Array.isArray(rec.routes) && rec.routes.length ? rec.routes : [`/plugins/${rec.id}/*`];
    activeCustomMods.push({
      id: rec.id,
      name: rec.name,
      version: rec.version || '1.0.0',
      source: 'remote-interface',
      trustLevel,
      sha256: null,
      routes
    });
    customPluginItems.push({
      contractVersion: 1,
      id: rec.id,
      name: rec.name,
      version: rec.version || '1.0.0',
      tier: 2,
      source: 'remote-interface',
      category: rec.category || 'remote',
      trustLevel,
      yellowReason: trustLevel === 'yellow' ? (rec.yellowReason || '远程接口扩展模块（请求转发至外部服务端点）') : null,
      description: rec.description || '',
      routes,
      sha256: null,
      enabled: true,
      backend: 'remote-interface'
    });
  }

  const allItems = [...builtinItems, ...customPluginItems];
  const yellowPlugins = allItems.filter(i => i.trustLevel === 'yellow').map(i => i.id);

  const sysOverrides = (sysState && sysState.overrides && typeof sysState.overrides === 'object') ? sysState.overrides : {};
  const sysIds = Array.isArray(SYSTEM_MOD_IDS) && SYSTEM_MOD_IDS.length
    ? SYSTEM_MOD_IDS
    : Object.keys(SYSTEM_MOD_CATALOG);
  const disabledSystemMods = sysIds.filter(id => sysOverrides[id] === false);

  return {
    ok: true,
    platform: adapter.platform,
    adapters: {
      blob: adapter.blob.backend,
      turn: adapter.turnBackend,
      ai: adapter.ai.backend
    },
    enabledIds: publicEnabledIds,
    yellowPlugins,
    halfTierNotice: buildHalfTierNotice(yellowPlugins),
    activeCustomMods,
    disabledSystemMods,
    plugins: allItems
  };
}

async function generateCfCallsTurn(env, ttlSec = 3600) {
  const tokenId = String((env && env.CF_CALLS_TURN_TOKEN_ID) || '').trim();
  const apiToken = String((env && env.CF_CALLS_TURN_API_TOKEN) || '').trim();
  if (!tokenId || !apiToken) return null;
  const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(tokenId)}/credentials/generate`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiToken}`
    },
    body: JSON.stringify({ ttl: Math.max(300, Math.min(86400, Number(ttlSec) || 3600)) })
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || !data.iceServers) return null;
  return Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers];
}

async function readAdminJsonState(env, adminPath) {
  if (!env || !env.ADMIN || typeof env.ADMIN.get !== 'function' || typeof env.ADMIN.idFromName !== 'function') {
    return null;
  }
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const res = await admin.fetch(new Request(`https://internal${adminPath}`, {
      method: 'GET',
      headers: internalHeaders(env)
    }));
    const data = await res.json().catch(() => null);
    return (res.ok && data && data.ok) ? data.state : null;
  } catch {
    return null;
  }
}

async function defaultComputeSystemModImpact(env, modId) {
  if (modId === 'cluster-topology') {
    const topo = await readAdminJsonState(env, '/admin/topology/state');
    const nodeCount = topo && topo.nodes ? Object.keys(topo.nodes).length : 0;
    const linkCount = topo && Array.isArray(topo.links) ? topo.links.length : 0;
    return {
      severity: nodeCount > 0 ? 'high' : 'medium',
      warnings: [
        '停用后将暂停 /admin/topology/* 拓扑编排与 /cluster/* 跨核共用高速路转发。',
        '所有节点拓扑与链路配置快照仍安全保留在 AdminDO，重新启用即可原样恢复。'
      ],
      metrics: { managedNodes: nodeCount, links: linkCount },
      preservesSnapshot: true
    };
  }
  if (modId === 'server-cluster') {
    const fed = await readAdminJsonState(env, '/admin/federation/state');
    const peerCount = fed && fed.peers ? Object.keys(fed.peers).length : 0;
    return {
      severity: peerCount > 0 ? 'high' : 'medium',
      warnings: [
        '停用后将暂停 /federation/* 1v1 友邻路由与多大核上联转发。',
        '所有已登记友邻表与路由快照仍安全保留在 AdminDO，重新启用即可原样恢复。'
      ],
      metrics: { peers: peerCount },
      preservesSnapshot: true
    };
  }
  if (modId === 'trust-wall') {
    const trust = await readAdminJsonState(env, '/admin/trust/state');
    const serverCount = trust && trust.servers ? Object.keys(trust.servers).length : 0;
    const blacklistCount = trust && trust.blacklist ? Object.keys(trust.blacklist).length : 0;
    return {
      severity: 'high',
      warnings: [
        '停用后将暂停 /trust/*、/admin/trust/* 评分墙接口及定时健康探测任务。',
        '所有服务器评级、高危黑名单与审计快照仍保留在 AdminDO，重新启用即可恢复。'
      ],
      metrics: { trackedServers: serverCount, blacklistEntries: blacklistCount },
      preservesSnapshot: true
    };
  }
  return {
    severity: 'medium',
    warnings: ['停用该系统级内核模块会暂停对应系统路由，数据快照将被完整保留。'],
    metrics: {},
    preservesSnapshot: true
  };
}

async function resolveSystemModImpact(env, modId, computeSystemModImpact) {
  let raw = null;
  if (typeof computeSystemModImpact === 'function') {
    try {
      raw = await computeSystemModImpact(modId, env);
    } catch {
      raw = null;
    }
  }
  if (!raw || typeof raw !== 'object') {
    raw = await defaultComputeSystemModImpact(env, modId);
  }
  return {
    ...raw,
    ok: true,
    id: modId,
    tier: 1,
    protected: true,
    canDisable: true,
    severity: String(raw.severity || 'high'),
    warnings: Array.isArray(raw.warnings) ? raw.warnings : [],
    metrics: (raw.metrics && typeof raw.metrics === 'object') ? raw.metrics : {},
    preservesSnapshot: raw.preservesSnapshot !== false
  };
}

async function buildAdminModsSnapshot(env) {
  const [st, sysState] = await Promise.all([
    getEnabledPluginsState(env),
    getSystemModOverrides(env).catch(() => ({ overrides: {}, updatedAt: 0 }))
  ]);
  const { adapter, enabled, configs, localMods, remoteMods } = st;
  const enabledSet = new Set(enabled);
  const sysOverrides = (sysState && sysState.overrides && typeof sysState.overrides === 'object') ? sysState.overrides : {};

  // Level 0 Core
  const coreMods = Object.values(CORE_MOD_CATALOG).map(meta => ({
    ...meta,
    enabled: true,
    sha256: null,
    loadedAt: null,
    errors: 0,
    consecutiveErrors: 0,
    lastError: null,
    lastErrorAt: null,
    config: {}
  }));

  // Level 1 System
  const sysIds = Array.isArray(SYSTEM_MOD_IDS) && SYSTEM_MOD_IDS.length
    ? SYSTEM_MOD_IDS
    : Object.keys(SYSTEM_MOD_CATALOG);
  const systemMods = await Promise.all(sysIds.map(async id => {
    const meta = SYSTEM_MOD_CATALOG[id] || {
      contractVersion: 1,
      id,
      name: id,
      version: '1.0.0',
      tier: 1,
      source: 'system',
      category: 'system',
      trustLevel: 'green',
      yellowReason: null,
      locked: false,
      protected: true,
      canDisable: true,
      description: '',
      routes: []
    };
    const isOn = await isSystemModEnabled(env, id).catch(() => false);
    return {
      ...meta,
      enabled: Boolean(isOn),
      override: typeof sysOverrides[id] === 'boolean' ? sysOverrides[id] : null,
      sha256: null,
      loadedAt: null,
      errors: 0,
      consecutiveErrors: 0,
      lastError: null,
      lastErrorAt: null,
      config: {}
    };
  }));

  // Level 2 Business: builtin + linux-local + remote-interface
  const businessMods = [];
  for (const meta of Object.values(PLUGIN_CATALOG)) {
    const stats = getModStats(env, meta.id);
    let backend = adapter.platform;
    if (meta.id === 'cloud-drive') backend = adapter.blob.backend;
    else if (meta.id === 'media-relay') backend = adapter.turnBackend;
    else if (meta.id === 'ai-bot') backend = adapter.ai.backend;
    businessMods.push({
      ...meta,
      locked: false,
      protected: false,
      canDisable: true,
      enabled: enabledSet.has(meta.id),
      backend,
      sha256: null,
      loadedAt: null,
      errors: stats.errors,
      consecutiveErrors: stats.consecutiveErrors,
      lastError: stats.lastError,
      lastErrorAt: stats.lastErrorAt,
      config: configs[meta.id] || {}
    });
  }

  for (const lm of localMods) {
    const stats = getModStats(env, lm.id);
    businessMods.push({
      contractVersion: lm.contractVersion || 1,
      id: lm.id,
      name: lm.name,
      version: lm.version,
      tier: 2,
      source: 'linux-local',
      category: lm.category || 'custom',
      visibility: 'public',
      trustLevel: lm.trustLevel,
      yellowReason: lm.yellowReason || null,
      description: lm.description || '',
      routes: lm.routes,
      locked: false,
      protected: false,
      canDisable: true,
      enabled: enabledSet.has(lm.id),
      timeoutMs: clampTimeoutMs(lm.timeoutMs, 8000),
      sha256: lm.sha256 || null,
      loadedAt: lm.loadedAt || null,
      errors: stats.errors,
      consecutiveErrors: stats.consecutiveErrors,
      lastError: stats.lastError,
      lastErrorAt: stats.lastErrorAt,
      config: configs[lm.id] || {}
    });
  }

  for (const rec of Object.values(remoteMods || {})) {
    if (!rec || !rec.id) continue;
    const stats = getModStats(env, rec.id);
    businessMods.push(sanitizeRemoteModRecord(rec, {
      enabled: enabledSet.has(rec.id),
      config: configs[rec.id] || {},
      stats
    }));
  }

  const linuxLoader = getLinuxModLoader(env);
  let loaderInfo;
  if (linuxLoader && typeof linuxLoader.getStatus === 'function') {
    const ls = linuxLoader.getStatus();
    loaderInfo = {
      supportsLocalReload: true,
      modsDir: ls.modsDir || linuxLoader.modsDir || null,
      lastReloadAt: ls.lastReloadAt || null,
      reloadDurationMs: Number(ls.reloadDurationMs || 0),
      errors: Array.isArray(ls.errors) ? ls.errors : []
    };
  } else {
    const meta = (env && typeof env === 'object' ? cfReloadMeta.get(env) : null) || { lastReloadAt: null, reloadDurationMs: 0 };
    loaderInfo = {
      supportsLocalReload: false,
      modsDir: null,
      lastReloadAt: meta.lastReloadAt,
      reloadDurationMs: meta.reloadDurationMs,
      errors: []
    };
  }

  return {
    ok: true,
    platform: adapter.platform,
    adapters: {
      blob: adapter.blob.backend,
      turn: adapter.turnBackend,
      ai: adapter.ai.backend
    },
    loader: loaderInfo,
    tiers: {
      core: coreMods,
      system: systemMods,
      business: businessMods
    },
    mods: [...coreMods, ...systemMods, ...businessMods]
  };
}

/**
 * 构造面向外部 Linux 本地模块的强隔离 ModContext：
 * - 绝不暴露原始 env、ADMIN_RESET_TOKEN、SESSION_SECRET、CLUSTER_INTERNAL_TOKEN 或任何 DO Stub；
 * - kv 严格限定于 extmod:${modId}:${cleanKey}（键名校验 /^[a-z0-9._-]{1,32}$/i）；
 * - blob 严格限定于 extmod/${modId}/${cleanKey}（拒收 `..` 与前导 `/`）；
 * - requireSessionAuth 仅返回 { ok, session: { code, fp, deviceId }, error }。
 */
function createSandboxedModContext({ modId, request, subPath, url, adapter, config, requireSessionAuth, env }) {
  const bucketNs = extModKvBucket(modId);

  const scopedKv = Object.freeze({
    async get(key) {
      const cleanKey = String(key || '').trim();
      if (!EXT_KV_KEY_RE.test(cleanKey)) {
        throw new Error('invalid kv key: must match /^[a-z0-9._-]{1,32}$/i');
      }
      const scopedKey = `extmod:${modId}:${cleanKey}`;
      const bucket = (await adapter.kv.get(bucketNs)) || { entries: {} };
      const entries = (bucket && bucket.entries && typeof bucket.entries === 'object') ? bucket.entries : {};
      if (!Object.prototype.hasOwnProperty.call(entries, scopedKey)) return null;
      return cloneSafe(entries[scopedKey]);
    },
    async put(key, val) {
      const cleanKey = String(key || '').trim();
      if (!EXT_KV_KEY_RE.test(cleanKey)) {
        throw new Error('invalid kv key: must match /^[a-z0-9._-]{1,32}$/i');
      }
      const scopedKey = `extmod:${modId}:${cleanKey}`;
      const bucket = (await adapter.kv.get(bucketNs)) || { entries: {} };
      const entries = (bucket && bucket.entries && typeof bucket.entries === 'object') ? { ...bucket.entries } : {};
      entries[scopedKey] = cloneSafe(val);
      await adapter.kv.put(bucketNs, { entries, updatedAt: Date.now() });
      return { ok: true, key: cleanKey };
    },
    async delete(key) {
      const cleanKey = String(key || '').trim();
      if (!EXT_KV_KEY_RE.test(cleanKey)) {
        throw new Error('invalid kv key: must match /^[a-z0-9._-]{1,32}$/i');
      }
      const scopedKey = `extmod:${modId}:${cleanKey}`;
      const bucket = (await adapter.kv.get(bucketNs)) || { entries: {} };
      const entries = (bucket && bucket.entries && typeof bucket.entries === 'object') ? { ...bucket.entries } : {};
      const existed = Object.prototype.hasOwnProperty.call(entries, scopedKey);
      if (existed) {
        delete entries[scopedKey];
        await adapter.kv.put(bucketNs, { entries, updatedAt: Date.now() });
      }
      return existed;
    }
  });

  const scopedBlob = Object.freeze({
    backend: adapter.blob.backend,
    async put(key, dataB64, meta = {}) {
      const scopedKey = sanitizeScopedBlobKey(modId, key);
      return await adapter.blob.put(scopedKey, String(dataB64 || ''), cloneSafe(meta) || {});
    },
    async get(key) {
      const scopedKey = sanitizeScopedBlobKey(modId, key);
      return await adapter.blob.get(scopedKey);
    },
    async delete(key) {
      const scopedKey = sanitizeScopedBlobKey(modId, key);
      return await adapter.blob.delete(scopedKey);
    }
  });

  return Object.freeze({
    modId,
    subPath,
    method: request.method,
    url: new URL(url.toString()),
    platform: adapter.platform,
    config: cloneSafe(config || {}) || {},
    kv: scopedKv,
    blob: scopedBlob,
    async requireSessionAuth(opts) {
      if (typeof requireSessionAuth !== 'function') {
        return { ok: false, session: null, error: json({ ok: false, error: 'session auth unavailable' }, 503) };
      }
      const cleanOpts = (opts && typeof opts === 'object')
        ? { expectCode: opts.expectCode ?? null, expectSender: opts.expectSender ?? null }
        : undefined;
      const res = await requireSessionAuth(request, env, cleanOpts);
      if (res && res.error) {
        return { ok: false, session: null, error: res.error };
      }
      const s = res && res.session;
      return {
        ok: true,
        session: s ? {
          code: s.code ?? null,
          fp: s.fp ?? null,
          deviceId: s.deviceId ?? null
        } : null,
        error: null
      };
    },
    json: (data, status = 200) => json(data, status)
  });
}

/**
 * 读取上游响应并施加字节上限：默认 8MB（可用 env.CFW_REMOTE_MOD_MAX_BYTES 覆盖），
 * 超限立即 cancel 并抛错，避免远程 Mod 用超大响应把宿主内存打爆。
 */
async function readResponseBytesWithCap(response, maxBytes) {
  if (!response || !response.body || typeof response.body.getReader !== 'function') {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) throw new Error(`remote mod response exceeds ${maxBytes} bytes`);
    return new Uint8Array(buf);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          try { await reader.cancel(); } catch { /* ignore */ }
          throw new Error(`remote mod response exceeds ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * 代理调用 Remote Interface Mod：
 * - 签发 Web Crypto HMAC-SHA256 请求头（X-CFW-Mod-Id / X-CFW-Mod-Timestamp / X-CFW-Mod-Signature）；
 * - 仅在调用方持有有效 Session Token 时附加可信身份头 X-CFW-User-Code / X-CFW-User-Fp，绝不透传原始令牌；
 * - 8s 超时 + 故障隔离（超时、网络异常、上游 5xx 或响应超 8MB 均隔离返回 502）。
 */
async function invokeRemoteMod(request, env, rec, subPath, url, requireSessionAuth) {
  const method = String(request.method || 'GET').toUpperCase();
  const hasBody = !['GET', 'HEAD'].includes(method);
  const rawBody = hasBody ? await request.text() : '';

  const forwardUrl = new URL(url.toString());
  forwardUrl.searchParams.delete('token');
  const searchStr = forwardUrl.search;
  const cleanSub = subPath.startsWith('/') ? subPath : '/' + subPath;
  const targetUrl = `${rec.endpoint}${cleanSub}${searchStr}`;

  const timestamp = String(Date.now());
  const outHeaders = new Headers();
  outHeaders.set('X-CFW-Mod-Id', rec.id);
  outHeaders.set('X-CFW-Mod-Timestamp', timestamp);

  if (rec.secret) {
    const signingInput = `${timestamp}.${method}.${cleanSub}${searchStr}.${rawBody}`;
    const sig = await hmacSha256Hex(rec.secret, signingInput);
    outHeaders.set('X-CFW-Mod-Signature', sig);
  }

  const incomingCt = request.headers.get('content-type');
  if (incomingCt) outHeaders.set('content-type', incomingCt);
  else if (hasBody) outHeaders.set('content-type', 'application/json; charset=utf-8');

  // 仅在调用方出示有效签名的 Session Token 时透传可信用户标识
  if (typeof requireSessionAuth === 'function') {
    const auth = await requireSessionAuth(request, env).catch(() => null);
    if (auth && !auth.error && !auth.skipped && auth.session) {
      if (auth.session.code) outHeaders.set('X-CFW-User-Code', String(auth.session.code));
      if (auth.session.fp) outHeaders.set('X-CFW-User-Fp', String(auth.session.fp));
    }
  }

  const timeoutMs = clampTimeoutMs(rec.timeoutMs, 8000);
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
  if (abortTimer && typeof abortTimer.unref === 'function') abortTimer.unref();

  try {
    const upstream = await fetch(targetUrl, {
      method,
      headers: outHeaders,
      body: hasBody ? rawBody : undefined,
      signal: controller.signal
    });
    if (upstream.status >= 500) {
      throw new Error(`remote mod upstream HTTP ${upstream.status}`);
    }
    const maxBytes = readPositiveEnv(env && env.CFW_REMOTE_MOD_MAX_BYTES, MAX_REMOTE_MOD_RESPONSE_BYTES);
    const respBuf = await readResponseBytesWithCap(upstream, maxBytes);
    const respHeaders = new Headers({
      'content-type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-cluster-token',
      'access-control-expose-headers': 'retry-after'
    });
    return new Response(respBuf, { status: upstream.status, headers: respHeaders });
  } finally {
    clearTimeout(abortTimer);
  }
}

function sampleHostMetrics(env) {
  if (env && env.__LINUX_HOST_METRICS && typeof env.__LINUX_HOST_METRICS.sample === 'function') {
    try {
      return env.__LINUX_HOST_METRICS.sample();
    } catch {
      return null;
    }
  }
  return null;
}

function createEmailSender(env, pluginCfg = {}) {
  return async ({ to, subject, text, otp }) => {
    // 1. 测试注入钩子（零外网依赖）
    if (env && typeof env.__EMAIL_SEND_HOOK === 'function') {
      return await env.__EMAIL_SEND_HOOK({ to, subject, text, otp });
    }
    // 2. 自定义 Webhook（优先模块配置 webhookUrl，回落 env.EMAIL_WEBHOOK_URL）
    const webhookUrl = String((pluginCfg && pluginCfg.webhookUrl) || (env && env.EMAIL_WEBHOOK_URL) || '').trim();
    if (webhookUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      if (timer && typeof timer.unref === 'function') timer.unref();
      try {
        const headers = { 'content-type': 'application/json; charset=utf-8' };
        if (env && env.EMAIL_WEBHOOK_TOKEN) {
          headers.authorization = `Bearer ${String(env.EMAIL_WEBHOOK_TOKEN).trim()}`;
        }
        const res = await fetch(webhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ to, subject, text, otp }),
          signal: controller.signal
        });
        if (!res.ok) throw new Error(`email webhook HTTP ${res.status}`);
        return { ok: true, provider: 'webhook' };
      } finally {
        clearTimeout(timer);
      }
    }
    // 3. Resend API（标准 HTTPS 邮件通道，兼容 Cloudflare Workers 与 Linux）
    const resendKey = String((env && env.RESEND_API_KEY) || '').trim();
    if (resendKey) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      if (timer && typeof timer.unref === 'function') timer.unref();
      try {
        const from = String((pluginCfg && pluginCfg.emailFrom) || (env && env.EMAIL_FROM) || 'noreply@chatforworld.local').trim();
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            'content-type': 'application/json; charset=utf-8',
            authorization: `Bearer ${resendKey}`
          },
          body: JSON.stringify({ from, to: [to], subject, text }),
          signal: controller.signal
        });
        if (!res.ok) throw new Error(`resend API HTTP ${res.status}`);
        return { ok: true, provider: 'resend' };
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error('email delivery provider is not configured (set EMAIL_WEBHOOK_URL, webhookUrl, or RESEND_API_KEY)');
  };
}

function resolveBuiltinEnabledSet(env, storedRegistry) {
  const overrides = (storedRegistry && storedRegistry.overrides && typeof storedRegistry.overrides === 'object')
    ? storedRegistry.overrides
    : {};
  const configs = (storedRegistry && storedRegistry.configs && typeof storedRegistry.configs === 'object')
    ? storedRegistry.configs
    : {};
  const enabled = new Set();
  const rawEnv = String((env && env.CFW_PLUGINS) || '').trim();
  const cfg = parseNodeConfig(env);
  if (rawEnv) {
    for (const item of rawEnv.split(',')) {
      const id = item.trim().toLowerCase();
      if (PLUGIN_CATALOG[id]) enabled.add(id);
    }
  } else {
    for (const defaultId of ['quota-guard', 'media-relay']) {
      if (BUILTIN_MODS[defaultId] && BUILTIN_MODS[defaultId].defaultEnabled !== false) {
        enabled.add(defaultId);
      }
    }
  }
  for (const mod of cfg.modules || []) {
    if (PLUGIN_CATALOG[mod]) enabled.add(mod);
  }
  for (const [id, on] of Object.entries(overrides)) {
    if (!PLUGIN_CATALOG[id]) continue;
    if (on === true) enabled.add(id);
    else if (on === false) enabled.delete(id);
  }
  return { enabled, configs, overrides };
}

/**
 * 新账号铸造前的统一准入门控钩子（供 worker.js identityNewAccount 调用）：
 * 1. quota-guard（若启用且 inviteOnly === true）→ 强制校验 inviteCode / x-cfw-invite-code；
 * 2. email-gate（若启用）→ 强制校验单次 emailTicket / x-cfw-email-ticket 或纯白名单模式下的 email。
 */
export async function evaluateRegistrationGates(env, request, body = {}) {
  const adapter = createPlatformAdapter(env);
  const stored = await adapter.kv.get('registry');
  const { enabled, configs } = resolveBuiltinEnabledSet(env, stored);

  if (enabled.has('quota-guard')) {
    const qCfg = configs['quota-guard'] || {};
    if (qCfg.inviteOnly === true) {
      const validCodes = Array.isArray(qCfg.inviteCodes) ? qCfg.inviteCodes : [];
      const inviteCode = String(
        (body && body.inviteCode)
        || (request && request.headers && request.headers.get('x-cfw-invite-code'))
        || ''
      ).trim();
      if (!inviteCode || !validCodes.includes(inviteCode)) {
        return {
          ok: false,
          status: 403,
          body: {
            ok: false,
            error: 'invite_code_required',
            inviteOnly: true
          }
        };
      }
    }
  }

  let emailGateCommit = null;
  if (enabled.has('email-gate')) {
    const eCfg = configs['email-gate'] || {};
    const emailTicket = String(
      (body && body.emailTicket)
      || (request && request.headers && request.headers.get('x-cfw-email-ticket'))
      || ''
    ).trim();
    const email = String((body && body.email) || '').trim();
    const gateRes = await verifyEmailGateTicket(
      { kv: adapter.kv, config: eCfg, envMode: String((env && env.CFW_ENV) || 'dev') },
      { emailTicket, email }
    );
    if (!gateRes.ok) {
      return {
        ok: false,
        status: gateRes.status || 403,
        body: gateRes.body || { ok: false, error: 'email_verification_required' }
      };
    }
    emailGateCommit = {
      emailHash: gateRes.emailHash,
      ticketId: gateRes.ticketId || null,
      preview: gateRes.preview || '',
      config: eCfg
    };
  }

  return { ok: true, emailGateCommit };
}

/**
 * 在 RegistryDO 确认新账号创建成功（200 且 !existed）后原子消费单次邮箱票据并登记绑定关系。
 */
export async function finalizeRegistrationGates(env, gateContext, createdCode) {
  if (!gateContext || !gateContext.emailGateCommit || !createdCode) return { ok: true };
  try {
    const adapter = createPlatformAdapter(env);
    const { emailHash, ticketId, preview, config } = gateContext.emailGateCommit;
    await commitEmailGateBinding(
      { kv: adapter.kv, config: config || {}, envMode: String((env && env.CFW_ENV) || 'dev') },
      { emailHash, ticketId, preview, code: String(createdCode) }
    );
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

/**
 * 定时自动化治理任务（Cloudflare Cron Trigger 与 Linux Center 5 分钟定时器共用）：
 * - 若 auto-scaler 已启用，执行一次扩容水位与宿主机墙判定；
 * - 若 account-reaper 已启用且 config.autoSweep === true，执行一次自动分层死号清理。
 * 单项异常严格隔离，绝不互相拖垮。
 */
export async function runScheduledModJobs(env, deps = {}) {
  if (!hasModule(env, 'center')) return { ok: true, skipped: true, reason: 'not_center' };
  const st = await getEnabledPluginsState(env);
  const hostMetrics = sampleHostMetrics(env);
  const envMode = String((env && env.CFW_ENV) || 'dev');
  const results = {};

  if (st.enabled.includes('auto-scaler') && BUILTIN_MODS['auto-scaler']) {
    try {
      const cfg = st.configs['auto-scaler'] || {};
      const resp = await BUILTIN_MODS['auto-scaler'].adminAction('tick', {}, {
        modId: 'auto-scaler',
        kv: st.adapter.kv,
        config: cfg,
        enabled: true,
        platform: st.adapter.platform,
        envMode,
        hostMetrics,
        adminOps: deps.adminOps || null,
        json
      });
      results.autoScaler = await resp.json().catch(() => ({ ok: resp.ok }));
    } catch (err) {
      results.autoScaler = { ok: false, error: String((err && err.message) || err) };
    }
  }

  if (st.enabled.includes('account-reaper') && BUILTIN_MODS['account-reaper']) {
    const cfg = st.configs['account-reaper'] || {};
    if (cfg.autoSweep === true) {
      try {
        const resp = await BUILTIN_MODS['account-reaper'].adminAction('reap', { confirm: true }, {
          modId: 'account-reaper',
          kv: st.adapter.kv,
          config: cfg,
          enabled: true,
          platform: st.adapter.platform,
          envMode,
          hostMetrics,
          adminOps: deps.adminOps || null,
          json
        });
        results.accountReaper = await resp.json().catch(() => ({ ok: resp.ok }));
      } catch (err) {
        results.accountReaper = { ok: false, error: String((err && err.message) || err) };
      }
    }
  }

  return { ok: true, results };
}

/**
 * 统一模块路由处理器（/plugins/*、/admin/plugins* 与 /admin/mods*）。
 */
export async function handlePlugins(request, env, deps = {}) {
  const {
    requireSessionAuth,
    requireExternalAdmin,
    recordAdminAudit,
    handleRelayIce,
    computeSystemModImpact,
    adminOps
  } = deps;
  const url = new URL(request.url);
  const path = url.pathname;

  // 1. 公开只读插件清单（客户端与评分墙可查明该服搭载了哪些绿/黄功能件、自定义模块及软停用系统件）
  if (path === '/plugins/manifest' && request.method === 'GET') {
    return json(await getPublicPluginsManifest(env), 200);
  }

  // 2. 兼容原 Center 管理面：/admin/plugins 与 /admin/plugins/toggle
  if (path === '/admin/plugins' && request.method === 'GET') {
    if (!hasModule(env, 'center')) return json({ ok: false, error: 'unknown route' }, 404);
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    const st = await getEnabledPluginsState(env);
    const all = Object.values(PLUGIN_CATALOG).map(meta => ({
      ...meta,
      enabled: st.enabled.includes(meta.id),
      config: st.configs[meta.id] || {}
    }));
    return json({
      ok: true,
      platform: st.adapter.platform,
      adapters: { blob: st.adapter.blob.backend, turn: st.adapter.turnBackend, ai: st.adapter.ai.backend },
      plugins: all
    }, 200);
  }

  if (path === '/admin/plugins/toggle' && request.method === 'POST') {
    if (!hasModule(env, 'center')) return json({ ok: false, error: 'unknown route' }, 404);
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;
    let body = null;
    try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
    const id = String((body && body.id) || '').trim().toLowerCase();
    const st = await getEnabledPluginsState(env);
    const isLocal = st.localMods.some(m => m.id === id);
    const isRemote = Boolean(st.remoteMods && st.remoteMods[id]);
    if (!PLUGIN_CATALOG[id] && !isLocal && !isRemote) {
      return json({ ok: false, error: `unknown plugin id: ${id}` }, 400);
    }
    const nextOverrides = { ...st.overrides };
    const nextConfigs = { ...st.configs };
    if (typeof body.enabled === 'boolean') nextOverrides[id] = body.enabled;
    if (body.config && typeof body.config === 'object') {
      nextConfigs[id] = { ...(nextConfigs[id] || {}), ...body.config };
    }
    await st.adapter.kv.put('registry', { overrides: nextOverrides, configs: nextConfigs, updatedAt: Date.now() });
    if (isRemote && typeof body.enabled === 'boolean') {
      const nextRemote = { ...st.remoteMods, [id]: { ...st.remoteMods[id], enabled: body.enabled, updatedAt: Date.now() } };
      await st.adapter.kv.put('remote-mods', { mods: nextRemote, updatedAt: Date.now() });
    }
    if (body.enabled === true) resetModCircuit(env, id);
    await safeRecordAudit(recordAdminAudit, env, request, { action: `plugin.toggle.${id}`, status: 200, ok: true });
    return json({ ok: true, id, enabled: (await getEnabledPluginsState(env)).enabled.includes(id), config: nextConfigs[id] || {} }, 200);
  }

  // 3. 三层统一模块管理面：/admin/mods*（仅 center 节点 + 管理员令牌）
  if (path === '/admin/mods' || path.startsWith('/admin/mods/')) {
    if (!hasModule(env, 'center')) return json({ ok: false, error: 'unknown route' }, 404);
    const denied = requireExternalAdmin(request, env);
    if (denied) return denied;

    if (path === '/admin/mods' && request.method === 'GET') {
      return json(await buildAdminModsSnapshot(env), 200);
    }

    if (path === '/admin/mods/impact' && (request.method === 'GET' || request.method === 'POST')) {
      let id = '';
      if (request.method === 'GET') {
        id = String(url.searchParams.get('id') || '').trim().toLowerCase();
      } else {
        let body = null;
        try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
        id = String((body && body.id) || '').trim().toLowerCase();
      }
      if (!id) return json({ ok: false, error: 'mod id required' }, 400);
      if (CORE_MOD_CATALOG[id]) {
        return json({
          ok: true,
          id,
          tier: 0,
          locked: true,
          protected: true,
          canDisable: false,
          severity: 'blocked',
          warnings: ['Level 0 核心引擎禁止卸载或停用'],
          metrics: {},
          preservesSnapshot: true
        }, 200);
      }
      if (SYSTEM_MOD_CATALOG[id]) {
        const impact = await resolveSystemModImpact(env, id, computeSystemModImpact);
        return json(impact, 200);
      }
      const st = await getEnabledPluginsState(env);
      const existsL2 = Boolean(PLUGIN_CATALOG[id]) || st.localMods.some(m => m.id === id) || Boolean(st.remoteMods && st.remoteMods[id]);
      if (!existsL2) return json({ ok: false, error: `unknown mod id: ${id}` }, 404);
      const isServerOnly = Boolean(PLUGIN_CATALOG[id] && PLUGIN_CATALOG[id].visibility === 'server-only');
      return json({
        ok: true,
        id,
        tier: 2,
        protected: false,
        canDisable: true,
        severity: 'low',
        warnings: [
          isServerOnly
            ? `停用服务端治理模块 ${id} 仅暂停其后台管理动作与定时任务，不影响核心 IM 通信与在线 WebSocket。`
            : `停用 Level 2 扩展模块 ${id} 仅暂停 /plugins/${id}/* 接口，不影响核心 IM 通信与在线 WebSocket。`
        ],
        metrics: {},
        preservesSnapshot: true
      }, 200);
    }

    if (path === '/admin/mods/action' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const id = String((body && body.id) || '').trim().toLowerCase();
      const action = String((body && body.action) || '').trim().toLowerCase();
      const payload = (body && body.payload && typeof body.payload === 'object') ? body.payload : {};
      if (!id || !action) return json({ ok: false, error: 'id and action required' }, 400);
      const mod = BUILTIN_MODS[id];
      if (!mod || typeof mod.adminAction !== 'function') {
        return json({ ok: false, error: `mod '${id}' does not support admin actions` }, 404);
      }
      const st = await getEnabledPluginsState(env);
      const modCfg = st.configs[id] || {};
      const actionCtx = {
        modId: id,
        kv: st.adapter.kv,
        config: modCfg,
        enabled: st.enabled.includes(id),
        platform: st.adapter.platform,
        envMode: String((env && env.CFW_ENV) || 'dev'),
        hostMetrics: sampleHostMetrics(env),
        adminOps: adminOps || null,
        hasEnvEmailProvider: Boolean(
          (env && typeof env.__EMAIL_SEND_HOOK === 'function')
          || (env && env.EMAIL_WEBHOOK_URL)
          || (env && env.RESEND_API_KEY)
        ),
        sendEmail: createEmailSender(env, modCfg),
        json
      };
      const resp = await runModWithIsolation(env, id, mod.timeoutMs || 12000, () => mod.adminAction(action, payload, actionCtx));
      await safeRecordAudit(recordAdminAudit, env, request, {
        action: `mod.action.${id}.${action}`.slice(0, 64),
        status: resp.status,
        ok: resp.status >= 200 && resp.status < 300
      });
      return resp;
    }

    if (path === '/admin/mods/toggle' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const id = String((body && body.id) || '').trim().toLowerCase();
      if (!id) return json({ ok: false, error: 'mod id required' }, 400);

      // Level 0 核心锁死
      if (CORE_MOD_CATALOG[id]) {
        return json({
          ok: false,
          error: 'core_mod_locked',
          id,
          tier: 0,
          reason: 'Level 0 核心引擎禁止卸载或停用'
        }, 403);
      }

      // Level 1 系统级内核件（软停用必须显式 confirm: true，否则 409 返回干跑影响评估）
      if (SYSTEM_MOD_CATALOG[id]) {
        if (typeof body.enabled !== 'boolean') {
          return json({ ok: false, error: 'enabled boolean required for system mod' }, 400);
        }
        if (body.enabled === false && body.confirm !== true) {
          const impact = await resolveSystemModImpact(env, id, computeSystemModImpact);
          return json({
            ok: false,
            error: 'confirmation_required',
            requiresConfirm: true,
            id,
            tier: 1,
            impact
          }, 409);
        }
        const saved = await setSystemModOverride(env, id, body.enabled);
        const nowEnabled = await isSystemModEnabled(env, id);
        await safeRecordAudit(recordAdminAudit, env, request, { action: `mod.toggle.${id}`, status: 200, ok: true });
        return json({
          ok: true,
          id,
          tier: 1,
          enabled: Boolean(nowEnabled),
          override: body.enabled,
          preservesSnapshot: true,
          updatedAt: (saved && saved.updatedAt) || Date.now()
        }, 200);
      }

      // Level 2 业务件（内置 / Linux 本地 / Remote Interface）
      const st = await getEnabledPluginsState(env);
      const localRec = st.localMods.find(m => m.id === id) || null;
      const remoteRec = (st.remoteMods && st.remoteMods[id]) || null;
      const source = PLUGIN_CATALOG[id] ? 'builtin' : (localRec ? 'linux-local' : (remoteRec ? 'remote-interface' : null));
      if (!source) {
        return json({ ok: false, error: `unknown mod id: ${id}` }, 404);
      }
      const nextOverrides = { ...st.overrides };
      const nextConfigs = { ...st.configs };
      if (typeof body.enabled === 'boolean') nextOverrides[id] = body.enabled;
      if (body.config && typeof body.config === 'object') {
        nextConfigs[id] = { ...(nextConfigs[id] || {}), ...body.config };
      }
      await st.adapter.kv.put('registry', { overrides: nextOverrides, configs: nextConfigs, updatedAt: Date.now() });
      if (source === 'remote-interface' && typeof body.enabled === 'boolean') {
        const nextRemote = { ...st.remoteMods, [id]: { ...remoteRec, enabled: body.enabled, updatedAt: Date.now() } };
        await st.adapter.kv.put('remote-mods', { mods: nextRemote, updatedAt: Date.now() });
      }
      if (body.enabled === true) resetModCircuit(env, id);
      await safeRecordAudit(recordAdminAudit, env, request, { action: `mod.toggle.${id}`, status: 200, ok: true });
      const after = await getEnabledPluginsState(env);
      return json({
        ok: true,
        id,
        tier: 2,
        source,
        enabled: after.enabled.includes(id),
        config: nextConfigs[id] || {}
      }, 200);
    }

    if (path === '/admin/mods/reload' && request.method === 'POST') {
      const linuxLoader = getLinuxModLoader(env);
      if (linuxLoader && typeof linuxLoader.scanAndReload === 'function') {
        const report = await linuxLoader.scanAndReload();
        for (const id of [...(report.added || []), ...(report.updated || [])]) {
          resetModCircuit(env, id);
        }
        for (const id of (report.removed || [])) {
          clearModStats(env, id);
        }
        const snapshot = await buildAdminModsSnapshot(env);
        await safeRecordAudit(recordAdminAudit, env, request, { action: 'mod.reload.linux', status: 200, ok: true });
        return json({
          ok: true,
          mode: 'linux-local-hot-reload',
          scanned: report.scanned,
          loadedCount: report.loadedCount,
          added: report.added || [],
          updated: report.updated || [],
          removed: report.removed || [],
          unchanged: report.unchanged || [],
          errors: report.errors || [],
          durationMs: report.durationMs || 0,
          lastReloadAt: report.lastReloadAt || Date.now(),
          mods: snapshot.mods
        }, 200);
      }

      const t0 = Date.now();
      const snapshot = await buildAdminModsSnapshot(env);
      const now = Date.now();
      const durationMs = Math.max(0, now - t0);
      if (env && typeof env === 'object') {
        cfReloadMeta.set(env, { lastReloadAt: now, reloadDurationMs: durationMs });
      }
      await safeRecordAudit(recordAdminAudit, env, request, { action: 'mod.reload.cf', status: 200, ok: true });
      return json({
        ok: true,
        mode: 'cloudflare-state-refresh',
        scanned: snapshot.tiers.business.length,
        added: [],
        updated: [],
        removed: [],
        errors: [],
        durationMs,
        lastReloadAt: now,
        mods: snapshot.mods
      }, 200);
    }

    if (path === '/admin/mods/remote' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const action = String((body && body.action) || '').trim().toLowerCase();
      const id = String((body && body.id) || '').trim().toLowerCase();
      if (!CUSTOM_MOD_ID_RE.test(id)) {
        return json({ ok: false, error: `invalid remote mod id: ${id}` }, 400);
      }
      if (isReservedModId(id)) {
        return json({ ok: false, error: `mod id '${id}' is reserved` }, 400);
      }
      const st = await getEnabledPluginsState(env);
      const nextRemote = { ...(st.remoteMods || {}) };
      const nextOverrides = { ...st.overrides };
      const nextConfigs = { ...st.configs };

      if (action === 'remove') {
        const existed = Object.prototype.hasOwnProperty.call(nextRemote, id);
        delete nextRemote[id];
        delete nextOverrides[id];
        await st.adapter.kv.put('remote-mods', { mods: nextRemote, updatedAt: Date.now() });
        await st.adapter.kv.put('registry', { overrides: nextOverrides, configs: nextConfigs, updatedAt: Date.now() });
        clearModStats(env, id);
        await safeRecordAudit(recordAdminAudit, env, request, { action: `mod.remote.remove.${id}`, status: 200, ok: true });
        return json({ ok: true, action: 'remove', id, removed: existed }, 200);
      }

      if (action === 'upsert') {
        const linuxLoader = getLinuxModLoader(env);
        if (linuxLoader && linuxLoader.getMod(id)) {
          return json({ ok: false, error: `mod id '${id}' collides with a loaded linux-local mod` }, 409);
        }
        const prev = nextRemote[id] || null;
        const epCheck = validateRemoteEndpoint(body.endpoint !== undefined ? body.endpoint : (prev && prev.endpoint), env);
        if (!epCheck.ok) {
          return json({ ok: false, error: epCheck.error }, 400);
        }
        const now = Date.now();
        const trustLevel = body.trustLevel === 'green'
          ? 'green'
          : (body.trustLevel === 'yellow' ? 'yellow' : ((prev && prev.trustLevel) || 'yellow'));
        const enabled = typeof body.enabled === 'boolean' ? body.enabled : Boolean(prev && prev.enabled);
        const record = {
          id,
          name: String(body.name || (prev && prev.name) || id).trim().slice(0, 80),
          version: String(body.version || (prev && prev.version) || '1.0.0').trim().slice(0, 32),
          category: String(body.category || (prev && prev.category) || 'remote').trim().slice(0, 40),
          description: String(body.description !== undefined ? body.description : ((prev && prev.description) || '')).trim().slice(0, 300),
          endpoint: epCheck.endpoint,
          secret: body.secret !== undefined ? String(body.secret || '') : String((prev && prev.secret) || ''),
          trustLevel,
          yellowReason: trustLevel === 'yellow'
            ? String(body.yellowReason || (prev && prev.yellowReason) || '远程接口扩展模块（请求转发至外部服务端点）').trim().slice(0, 200)
            : null,
          routes: sanitizeCustomRoutes(id, body.routes !== undefined ? body.routes : (prev && prev.routes)),
          enabled,
          timeoutMs: clampTimeoutMs(body.timeoutMs !== undefined ? body.timeoutMs : (prev && prev.timeoutMs), 8000),
          createdAt: (prev && prev.createdAt) || now,
          updatedAt: now
        };
        nextRemote[id] = record;
        nextOverrides[id] = enabled;
        await st.adapter.kv.put('remote-mods', { mods: nextRemote, updatedAt: now });
        await st.adapter.kv.put('registry', { overrides: nextOverrides, configs: nextConfigs, updatedAt: now });
        resetModCircuit(env, id);
        await safeRecordAudit(recordAdminAudit, env, request, { action: `mod.remote.upsert.${id}`, status: 200, ok: true });
        return json({
          ok: true,
          action: 'upsert',
          mod: sanitizeRemoteModRecord(record, { enabled, config: nextConfigs[id] || {}, stats: getModStats(env, id) })
        }, 200);
      }

      return json({ ok: false, error: 'action must be upsert or remove' }, 400);
    }

    return json({ ok: false, error: 'unknown admin mods route' }, 404);
  }

  // 4. 业务模块分发 /plugins/<modId>/...
  const segs = path.split('/').filter(Boolean); // ['plugins', pluginId, ...]
  if (segs[0] !== 'plugins' || !segs[1]) {
    return json({ ok: false, error: 'unknown plugin route' }, 404);
  }
  const pluginId = segs[1].toLowerCase();
  const sub = '/' + segs.slice(2).join('/');
  const st = await getEnabledPluginsState(env);
  const { adapter } = st;
  const pluginCfg = st.configs[pluginId] || {};

  // 4a. 官方内置 Level 2 模块
  const builtinMod = BUILTIN_MODS[pluginId];
  if (builtinMod) {
    // 严格隔离 server-only 服务端治理模块：绝不向公共 /plugins/* 路由暴露存在性
    if (builtinMod.visibility === 'server-only') {
      return json({ ok: false, error: 'unknown plugin route' }, 404);
    }
    if (!st.enabled.includes(pluginId)) {
      return json({ ok: false, error: `plugin ${pluginId} is disabled on this node`, pluginId }, 403);
    }
    const ctx = {
      modId: pluginId,
      subPath: sub,
      method: request.method,
      url,
      platform: adapter.platform,
      envMode: String((env && env.CFW_ENV) || 'dev'),
      config: pluginCfg,
      kv: adapter.kv,
      blob: adapter.blob,
      ai: adapter.ai,
      turnBackend: adapter.turnBackend,
      sendEmail: createEmailSender(env, pluginCfg),
      requireSessionAuth: opts => requireSessionAuth(request, env, opts),
      handleRelayIce: () => handleRelayIce(request, env),
      generateCfCallsTurn: ttlSec => generateCfCallsTurn(env, ttlSec),
      json
    };
    return await runModWithIsolation(env, pluginId, builtinMod.timeoutMs || 8000, () => builtinMod.handle(request, ctx));
  }

  // 4b. Linux 本地热载 Level 2 模块（严格沙箱上下文 + 故障熔断隔离）
  const linuxLoader = getLinuxModLoader(env);
  const localMod = linuxLoader ? linuxLoader.getMod(pluginId) : null;
  if (localMod) {
    if (!st.enabled.includes(pluginId)) {
      return json({ ok: false, error: `plugin ${pluginId} is disabled on this node`, pluginId }, 403);
    }
    const sandboxCtx = createSandboxedModContext({
      modId: pluginId,
      request,
      subPath: sub,
      url,
      adapter,
      config: pluginCfg,
      requireSessionAuth,
      env
    });
    return await runModWithIsolation(env, pluginId, localMod.timeoutMs, () => localMod.handle(request, sandboxCtx));
  }

  // 4c. Remote Interface Mod（Cloudflare + Linux 通用零重部署 HTTP 签名代理）
  const remoteMod = st.remoteMods && st.remoteMods[pluginId];
  if (remoteMod) {
    if (!st.enabled.includes(pluginId)) {
      return json({ ok: false, error: `plugin ${pluginId} is disabled on this node`, pluginId }, 403);
    }
    return await runModWithIsolation(
      env,
      pluginId,
      remoteMod.timeoutMs,
      () => invokeRemoteMod(request, env, remoteMod, sub, url, requireSessionAuth)
    );
  }

  return json({ ok: false, error: `unknown plugin: ${pluginId}` }, 404);
}
