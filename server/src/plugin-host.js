// chat for world · 统一双底座功能插件宿主（Linux Node + Cloudflare Worker/Pages）
//
// 设计原则：
// 1. 一套插件业务代码，零平台硬耦合，通过 createPlatformAdapter(env) 自动适配：
//    - Linux 底座：本地磁盘 Blob 存储 + coturn HMAC TURN + Ollama/OpenAI-API + PersistentDOStorage
//    - Cloudflare 底座：CF R2 Blob 存储（10GB免费/免出站费）+ CF Calls TURN（1TB免费）+ Workers AI + DO SQLite
// 2. 五大官方核心插件：
//    - quota-guard      (🟢 绿色治理件)：综合额度监控、邀请码门控、配额预警
//    - offline-mailbox  (🟡 黄色降分件)：云端端到端密文离线托管与多端同步（服务端零明文）
//    - cloud-drive      (🟡 黄色降分件)：群文件/大媒体加密分片云盘（Linux 本地盘 ↔ CF R2）
//    - media-relay      (🟢 绿色功能件)：WebRTC TURN 穿透 + 加密语音/视频短时中转即焚
//    - ai-bot           (🟡 黄色边界件)：仅显式 @Bot/私聊触发，严禁全群静默旁听
import { parseNodeConfig, hasModule } from './modules.js';

export const PLUGIN_CATALOG = Object.freeze({
  'quota-guard': {
    id: 'quota-guard',
    name: '额度与注册守护',
    category: 'governance',
    trustLevel: 'green',
    yellowReason: null,
    description: '合并配额水位告警、单服容量保护与可选邀请码准入控制',
    routes: ['/plugins/quota-guard/status', '/plugins/quota-guard/check-invite']
  },
  'offline-mailbox': {
    id: 'offline-mailbox',
    name: '云端密文离线托管',
    category: 'messaging',
    trustLevel: 'yellow',
    yellowReason: '服务端持久化存储端到端密文收件箱（虽无明文，仍落盘元信息）',
    description: '对方离线可投递端到端密文，上线或多端切换按游标拉取同步并支持阅后清理',
    routes: ['/plugins/offline-mailbox/deposit', '/plugins/offline-mailbox/pull', '/plugins/offline-mailbox/stats']
  },
  'cloud-drive': {
    id: 'cloud-drive',
    name: '群文件加密云盘',
    category: 'storage',
    trustLevel: 'yellow',
    yellowReason: '服务端托管加密文件对象，需遵守存储配额与到期自动清理策略',
    description: '支持群聊/私聊加密文件上传、列举与下载（Linux 本地盘 ↔ Cloudflare R2 双适配）',
    routes: ['/plugins/cloud-drive/upload', '/plugins/cloud-drive/list', '/plugins/cloud-drive/download', '/plugins/cloud-drive/delete']
  },
  'media-relay': {
    id: 'media-relay',
    name: '音视频与媒体中转',
    category: 'media',
    trustLevel: 'green',
    yellowReason: null,
    description: '统一签发穿透 TURN 凭证（coturn ↔ CF Calls）并提供语音/视频密文短时中转缓冲',
    routes: ['/plugins/media-relay/ice', '/plugins/media-relay/clip/upload', '/plugins/media-relay/clip/fetch']
  },
  'ai-bot': {
    id: 'ai-bot',
    name: 'AI Bot 助手',
    category: 'assistant',
    trustLevel: 'yellow',
    yellowReason: '显式发给 Bot 或 @Bot 的消息将离开端到端域交由模型处理（严禁全群旁听）',
    description: '支持私聊 Bot 与群聊显式 @Bot 问答/翻译/总结（Ollama/OpenAI ↔ Cloudflare Workers AI）',
    routes: ['/plugins/ai-bot/ask', '/plugins/ai-bot/info']
  }
});

const memPluginStates = new WeakMap(); // env -> Map<ns, obj>
const memBlobFallback = new WeakMap(); // env -> Map<key, { dataB64, meta }>

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-cluster-token',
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
  let m = wm.get(env);
  if (!m) {
    m = new Map();
    wm.set(env, m);
  }
  return m;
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
      // Cloudflare 无 R2 绑定时的轻量回退（存于 KV/DO 内存，受小配额保护）
      const map = getMemMap(memBlobFallback, env);
      map.set(key, { dataB64, meta });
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
      return getMemMap(memBlobFallback, env).get(key) || null;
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
 * 解析当前节点已启用的插件集合（合并环境变量 CFW_PLUGINS / CFW_MODULES 与 AdminDO 热切换配置）。
 */
export async function getEnabledPluginsState(env) {
  const adapter = createPlatformAdapter(env);
  const stored = (await adapter.kv.get('registry')) || { overrides: {}, configs: {} };
  const enabled = new Set();

  // 从环境变量读取默认启用插件（CFW_PLUGINS="quota-guard,offline-mailbox,cloud-drive,media-relay,ai-bot"）
  const rawEnv = String((env && env.CFW_PLUGINS) || '').trim();
  const cfg = parseNodeConfig(env);
  if (rawEnv) {
    for (const item of rawEnv.split(',')) {
      const id = item.trim().toLowerCase();
      if (PLUGIN_CATALOG[id]) enabled.add(id);
    }
  } else {
    // 默认开启两个纯绿色零隐私降分基础件（quota-guard + media-relay），黄色持久化/AI 件按需显式开启
    enabled.add('quota-guard');
    enabled.add('media-relay');
  }
  for (const mod of cfg.modules || []) {
    if (PLUGIN_CATALOG[mod]) enabled.add(mod);
  }
  // 合并中心点热启停覆盖
  const overrides = (stored && stored.overrides && typeof stored.overrides === 'object') ? stored.overrides : {};
  for (const [id, on] of Object.entries(overrides)) {
    if (!PLUGIN_CATALOG[id]) continue;
    if (on === true) enabled.add(id);
    else if (on === false) enabled.delete(id);
  }
  return {
    adapter,
    enabled: [...enabled],
    configs: (stored && stored.configs && typeof stored.configs === 'object') ? stored.configs : {},
    overrides
  };
}

export async function getPublicPluginsManifest(env) {
  const st = await getEnabledPluginsState(env);
  const { adapter, enabled } = st;
  const items = enabled.map(id => {
    const meta = PLUGIN_CATALOG[id];
    let backend = adapter.platform;
    if (id === 'cloud-drive') backend = adapter.blob.backend;
    else if (id === 'media-relay') backend = adapter.turnBackend;
    else if (id === 'ai-bot') backend = adapter.ai.backend;
    return { ...meta, enabled: true, backend };
  });
  return {
    ok: true,
    platform: adapter.platform,
    adapters: {
      blob: adapter.blob.backend,
      turn: adapter.turnBackend,
      ai: adapter.ai.backend
    },
    enabledIds: enabled,
    yellowPlugins: items.filter(i => i.trustLevel === 'yellow').map(i => i.id),
    plugins: items
  };
}

async function generateCfCallsTurn(env, ttlSec = 3600) {
  const tokenId = String(env.CF_CALLS_TURN_TOKEN_ID || '').trim();
  const apiToken = String(env.CF_CALLS_TURN_API_TOKEN || '').trim();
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

/**
 * 统一插件路由处理器（/plugins/* 与 /admin/plugins*）。
 */
export async function handlePlugins(request, env, { requireSessionAuth, requireExternalAdmin, recordAdminAudit, handleRelayIce }) {
  const url = new URL(request.url);
  const path = url.pathname;

  // 1. 公开只读插件清单（客户端与评分墙可查明该服搭载了哪些绿/黄功能件及适配底座）
  if (path === '/plugins/manifest' && request.method === 'GET') {
    return json(await getPublicPluginsManifest(env), 200);
  }

  // 2. Center 管理面：查看 / 热开关 / 配置插件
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
    const id = String(body && body.id || '').trim().toLowerCase();
    if (!PLUGIN_CATALOG[id]) return json({ ok: false, error: `unknown plugin id: ${id}` }, 400);
    const st = await getEnabledPluginsState(env);
    const nextOverrides = { ...st.overrides };
    const nextConfigs = { ...st.configs };
    if (typeof body.enabled === 'boolean') nextOverrides[id] = body.enabled;
    if (body.config && typeof body.config === 'object') {
      nextConfigs[id] = { ...(nextConfigs[id] || {}), ...body.config };
    }
    await st.adapter.kv.put('registry', { overrides: nextOverrides, configs: nextConfigs, updatedAt: Date.now() });
    await recordAdminAudit(env, request, { action: `plugin.toggle.${id}`, status: 200, ok: true });
    return json({ ok: true, id, enabled: (await getEnabledPluginsState(env)).enabled.includes(id), config: nextConfigs[id] || {} }, 200);
  }

  // 解析具体插件调用 /plugins/<pluginId>/...
  const segs = path.split('/').filter(Boolean); // ['plugins', pluginId, ...]
  if (segs[0] !== 'plugins' || !segs[1]) {
    return json({ ok: false, error: 'unknown plugin route' }, 404);
  }
  const pluginId = segs[1].toLowerCase();
  const sub = '/' + segs.slice(2).join('/');
  if (!PLUGIN_CATALOG[pluginId]) {
    return json({ ok: false, error: `unknown plugin: ${pluginId}` }, 404);
  }
  const st = await getEnabledPluginsState(env);
  if (!st.enabled.includes(pluginId)) {
    return json({ ok: false, error: `plugin ${pluginId} is disabled on this node`, pluginId }, 403);
  }
  const { adapter } = st;
  const pluginCfg = st.configs[pluginId] || {};

  /* ── 插件 1：quota-guard（🟢 额度与注册守护） ─────────────────────────── */
  if (pluginId === 'quota-guard') {
    if (sub === '/status' && request.method === 'GET') {
      const inviteCodes = Array.isArray(pluginCfg.inviteCodes) ? pluginCfg.inviteCodes : [];
      return json({
        ok: true,
        pluginId,
        platform: adapter.platform,
        inviteOnly: !!pluginCfg.inviteOnly,
        activeInviteCount: inviteCodes.length,
        maxStorageMb: Number(pluginCfg.maxStorageMb || (adapter.platform === 'linux-node' ? 2048 : 256)),
        dailyRequestBudget: Number(pluginCfg.dailyRequestBudget || (adapter.platform === 'cloudflare-worker' ? 100000 : 1000000))
      }, 200);
    }
    if (sub === '/check-invite' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const code = String(body && body.inviteCode || '').trim();
      if (!pluginCfg.inviteOnly) return json({ ok: true, valid: true, inviteOnly: false }, 200);
      const validCodes = Array.isArray(pluginCfg.inviteCodes) ? pluginCfg.inviteCodes : [];
      const valid = !!code && validCodes.includes(code);
      return json({ ok: true, valid, inviteOnly: true }, valid ? 200 : 403);
    }
    return json({ ok: false, error: 'unknown quota-guard route' }, 404);
  }

  /* ── 插件 2：offline-mailbox（🟡 云端密文离线托管与多端同步） ─────────── */
  if (pluginId === 'offline-mailbox') {
    const auth = await requireSessionAuth(request, env);
    if (auth.error) return auth.error;
    const ttlMs = Math.max(60 * 1000, Number(pluginCfg.ttlHours || 168) * 3600 * 1000);
    const maxPerUser = Math.max(10, Math.min(2000, Number(pluginCfg.maxPerUser || 300)));

    if (sub === '/deposit' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const toCode = String(body && body.toCode || '').trim();
      const cipher = String(body && body.cipher || '').trim();
      const iv = String(body && body.iv || '').trim();
      if (!toCode || !cipher) return json({ ok: false, error: 'toCode and encrypted cipher required' }, 400);
      // 严禁落明文：拒绝携带 plaintext / text 字段的误用请求
      if (body.plaintext !== undefined || body.text !== undefined) {
        return json({ ok: false, error: 'offline-mailbox accepts ciphertext only (plaintext forbidden)' }, 400);
      }
      if (cipher.length > 131072) return json({ ok: false, error: 'cipher payload exceeds 128KB mailbox limit' }, 413);
      const box = (await adapter.kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      const list = (box.boxes[toCode] || []).filter(item => item && item.expiresAt > now);
      box.seq = Number(box.seq || 0) + 1;
      const entry = {
        seq: box.seq,
        msgId: String(body.msgId || `mb-${box.seq}`).slice(0, 64),
        fromCode: String((auth.session && auth.session.code) || body.fromCode || '').slice(0, 24),
        fromFp: String((auth.session && auth.session.fp) || body.fromFp || '').slice(0, 80),
        cipher,
        iv: iv.slice(0, 64),
        ts: Number(body.ts) || now,
        expiresAt: now + ttlMs
      };
      list.push(entry);
      while (list.length > maxPerUser) list.shift();
      box.boxes[toCode] = list;
      await adapter.kv.put('offline-mailbox', box);
      return json({ ok: true, seq: entry.seq, queued: list.length, expiresAt: entry.expiresAt, zeroPlaintext: true }, 200);
    }

    if (sub === '/pull' && request.method === 'GET') {
      const targetCode = String(url.searchParams.get('code') || (auth.session && auth.session.code) || '').trim();
      if (!targetCode) return json({ ok: false, error: 'code required' }, 400);
      if (auth.session && auth.session.code && auth.session.code !== targetCode) {
        return json({ ok: false, error: 'cannot pull another account mailbox' }, 403);
      }
      const after = Number(url.searchParams.get('after') || 0);
      const ackSeq = Number(url.searchParams.get('ack') || 0);
      const box = (await adapter.kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      let list = (box.boxes[targetCode] || []).filter(item => item && item.expiresAt > now);
      let changed = list.length !== (box.boxes[targetCode] || []).length;
      if (ackSeq > 0) {
        const beforeLen = list.length;
        list = list.filter(item => item.seq > ackSeq);
        if (list.length !== beforeLen) changed = true;
      }
      if (changed) {
        box.boxes[targetCode] = list;
        await adapter.kv.put('offline-mailbox', box);
      }
      const items = list.filter(item => item.seq > after);
      return json({ ok: true, code: targetCode, items, remaining: list.length, latestSeq: list.length ? list[list.length - 1].seq : after }, 200);
    }

    if (sub === '/stats' && request.method === 'GET') {
      const box = (await adapter.kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      let totalQueued = 0;
      for (const arr of Object.values(box.boxes || {})) {
        totalQueued += (arr || []).filter(i => i && i.expiresAt > now).length;
      }
      return json({ ok: true, platform: adapter.platform, activeMailboxes: Object.keys(box.boxes || {}).length, totalQueued }, 200);
    }
    return json({ ok: false, error: 'unknown offline-mailbox route' }, 404);
  }

  /* ── 插件 3：cloud-drive（🟡 群文件/大媒体加密云盘 · Linux盘 ↔ CF R2） ── */
  if (pluginId === 'cloud-drive') {
    const auth = await requireSessionAuth(request, env);
    if (auth.error) return auth.error;
    const maxBytes = Number(pluginCfg.maxFileBytes || (adapter.blob.backend === 'memory-do-fallback' ? 2 * 1024 * 1024 : 25 * 1024 * 1024));
    const ttlMs = Math.max(3600 * 1000, Number(pluginCfg.ttlHours || 336) * 3600 * 1000);

    if (sub === '/upload' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const roomId = String(body && body.roomId || 'default').trim().slice(0, 64);
      const cipherB64 = String(body && body.cipherB64 || '').trim();
      const name = String(body && body.name || 'encrypted.bin').trim().slice(0, 128);
      const mime = String(body && body.mime || 'application/octet-stream').trim().slice(0, 64);
      const sha256 = String(body && body.sha256 || '').trim().slice(0, 64);
      if (!cipherB64) return json({ ok: false, error: 'cipherB64 required' }, 400);
      const approxBytes = Math.floor(cipherB64.length * 0.75);
      if (approxBytes > maxBytes) {
        return json({ ok: false, error: `file exceeds cloud-drive limit (${maxBytes} bytes)` }, 413);
      }
      const fileId = `drv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const now = Date.now();
      const meta = {
        fileId,
        roomId,
        name,
        mime,
        sha256,
        size: approxBytes,
        iv: String(body.iv || '').slice(0, 64),
        uploaderCode: String((auth.session && auth.session.code) || body.uploaderCode || '').slice(0, 24),
        backend: adapter.blob.backend,
        createdAt: now,
        expiresAt: now + ttlMs
      };
      await adapter.blob.put(`cloud-drive/${fileId}`, cipherB64, meta);
      const idx = (await adapter.kv.get('cloud-drive-idx')) || { files: {} };
      idx.files[fileId] = meta;
      await adapter.kv.put('cloud-drive-idx', idx);
      return json({ ok: true, file: meta, backend: adapter.blob.backend }, 200);
    }

    if (sub === '/list' && request.method === 'GET') {
      const roomId = String(url.searchParams.get('roomId') || '').trim();
      const idx = (await adapter.kv.get('cloud-drive-idx')) || { files: {} };
      const now = Date.now();
      const list = Object.values(idx.files || {})
        .filter(f => f && f.expiresAt > now && (!roomId || f.roomId === roomId))
        .sort((a, b) => b.createdAt - a.createdAt);
      return json({ ok: true, backend: adapter.blob.backend, files: list }, 200);
    }

    if (sub === '/download' && request.method === 'GET') {
      const fileId = String(url.searchParams.get('fileId') || '').trim();
      if (!fileId) return json({ ok: false, error: 'fileId required' }, 400);
      const idx = (await adapter.kv.get('cloud-drive-idx')) || { files: {} };
      const meta = idx.files && idx.files[fileId];
      if (!meta || meta.expiresAt <= Date.now()) return json({ ok: false, error: 'file not found or expired' }, 404);
      const blobRes = await adapter.blob.get(`cloud-drive/${fileId}`);
      if (!blobRes) return json({ ok: false, error: 'blob payload missing' }, 404);
      return json({ ok: true, file: meta, cipherB64: blobRes.dataB64, backend: adapter.blob.backend }, 200);
    }

    if (sub === '/delete' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const fileId = String(body && body.fileId || '').trim();
      if (!fileId) return json({ ok: false, error: 'fileId required' }, 400);
      const idx = (await adapter.kv.get('cloud-drive-idx')) || { files: {} };
      const meta = idx.files && idx.files[fileId];
      if (!meta) return json({ ok: false, error: 'file not found' }, 404);
      if (auth.session && auth.session.code && meta.uploaderCode && meta.uploaderCode !== auth.session.code) {
        return json({ ok: false, error: 'only uploader can delete this cloud-drive file' }, 403);
      }
      await adapter.blob.delete(`cloud-drive/${fileId}`);
      delete idx.files[fileId];
      await adapter.kv.put('cloud-drive-idx', idx);
      return json({ ok: true, deleted: fileId }, 200);
    }
    return json({ ok: false, error: 'unknown cloud-drive route' }, 404);
  }

  /* ── 插件 4：media-relay（🟢 音视频 TURN 穿透 + 短时语音/视频中转） ───── */
  if (pluginId === 'media-relay') {
    const auth = await requireSessionAuth(request, env);
    if (auth.error) return auth.error;

    if (sub === '/ice' && request.method === 'GET') {
      // 若配置了 Cloudflare Calls TURN，优先签发 1TB/月 免费全球 TURN
      if (adapter.turnBackend === 'cloudflare-calls-turn') {
        const cfIce = await generateCfCallsTurn(env, 3600).catch(() => null);
        if (cfIce && cfIce.length) {
          return json({ ok: true, backend: 'cloudflare-calls-turn', hasTurn: true, ttlSec: 3600, iceServers: cfIce }, 200);
        }
      }
      // 复用核心 /relay/ice（Linux coturn HMAC / STUN 列表）
      const baseRes = await handleRelayIce(request, env);
      const data = await baseRes.json().catch(() => ({ ok: false }));
      return json({ ...data, backend: adapter.turnBackend }, baseRes.status);
    }

    if (sub === '/clip/upload' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const kind = ['audio', 'video'].includes(String(body && body.kind)) ? body.kind : 'audio';
      const cipherB64 = String(body && body.cipherB64 || '').trim();
      const toCode = String(body && body.toCode || '').trim();
      if (!cipherB64) return json({ ok: false, error: 'cipherB64 required' }, 400);
      const clipId = `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const burnOnFetch = body.burnOnFetch !== false;
      const ttlMs = Math.min(24 * 3600 * 1000, Math.max(60 * 1000, Number(body.ttlSec || 1800) * 1000));
      const meta = {
        clipId,
        kind,
        toCode,
        fromCode: String((auth.session && auth.session.code) || '').slice(0, 24),
        iv: String(body.iv || '').slice(0, 64),
        durationMs: Number(body.durationMs || 0),
        burnOnFetch,
        expiresAt: Date.now() + ttlMs
      };
      await adapter.blob.put(`media-relay/${clipId}`, cipherB64, meta);
      return json({ ok: true, clipId, backend: adapter.blob.backend, burnOnFetch, expiresAt: meta.expiresAt }, 200);
    }

    if (sub === '/clip/fetch' && request.method === 'GET') {
      const clipId = String(url.searchParams.get('clipId') || '').trim();
      if (!clipId) return json({ ok: false, error: 'clipId required' }, 400);
      const obj = await adapter.blob.get(`media-relay/${clipId}`);
      if (!obj || (obj.meta && obj.meta.expiresAt && obj.meta.expiresAt <= Date.now())) {
        if (obj) await adapter.blob.delete(`media-relay/${clipId}`).catch(() => {});
        return json({ ok: false, error: 'media clip not found or expired' }, 404);
      }
      if (obj.meta && obj.meta.burnOnFetch) {
        await adapter.blob.delete(`media-relay/${clipId}`).catch(() => {});
      }
      return json({ ok: true, clip: obj.meta || { clipId }, cipherB64: obj.dataB64, burned: !!(obj.meta && obj.meta.burnOnFetch) }, 200);
    }
    return json({ ok: false, error: 'unknown media-relay route' }, 404);
  }

  /* ── 插件 5：ai-bot（🟡 仅显式 @Bot/私聊触发的隐私边界 AI 助手） ─────── */
  if (pluginId === 'ai-bot') {
    if (sub === '/info' && request.method === 'GET') {
      return json({
        ok: true,
        pluginId,
        botName: String(pluginCfg.botName || '泡泡鲸助手'),
        provider: adapter.ai.backend,
        privacyRule: 'explicit-trigger-only',
        passiveGroupListening: false
      }, 200);
    }
    if (sub === '/ask' && request.method === 'POST') {
      const auth = await requireSessionAuth(request, env);
      if (auth.error) return auth.error;
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const mode = String(body && body.mode || 'dm-bot').trim().toLowerCase();
      const prompt = String(body && body.prompt || '').trim();
      const explicitTrigger = body && body.explicitTrigger === true;
      if (!prompt) return json({ ok: false, error: 'prompt required' }, 400);
      if (prompt.length > 8000) return json({ ok: false, error: 'prompt too long' }, 413);
      // 隐私红线硬守卫：群聊场景必须同时声明 explicitTrigger=true 且显式 @bot / @ai / @助手 触发
      if (mode === 'group' && (!explicitTrigger || !/^@(?:bot|ai|助手)\b/i.test(prompt))) {
        return json({
          ok: false,
          error: 'passive-group-listening-forbidden',
          reason: '群聊仅允许显式 @Bot 触发，禁止静默旁听普通端到端群消息'
        }, 403);
      }
      if (!explicitTrigger) {
        return json({ ok: false, error: 'explicitTrigger=true required to leave E2E boundary' }, 403);
      }
      try {
        const res = await adapter.ai.complete({
          prompt,
          systemPrompt: String(pluginCfg.systemPrompt || ''),
          model: String(body.model || pluginCfg.model || ''),
          senderNick: String(body.senderNick || '')
        });
        return json({
          ok: true,
          botName: String(pluginCfg.botName || '泡泡鲸助手'),
          reply: res.reply,
          provider: res.provider,
          model: res.model,
          privacyBoundary: 'explicit-trigger-only'
        }, 200);
      } catch (err) {
        return json({ ok: false, error: 'ai provider error', detail: String(err && err.message || err) }, 502);
      }
    }
    return json({ ok: false, error: 'unknown ai-bot route' }, 404);
  }

  return json({ ok: false, error: 'unhandled plugin route' }, 404);
}
