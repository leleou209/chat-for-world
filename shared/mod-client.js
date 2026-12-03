// chat for world · 双端共享统一 Mod 客户端适配层（Manifest / 准入门控 / 核心盲扇出 / 6 大用户侧 Mod）
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWModClient) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；文件与媒体中转全部在客户端本地做 Web Crypto AES-256-GCM 加密。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWModClient = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MANIFEST_CACHE_TTL_MS = 60 * 1000;
  const manifestCache = new Map(); // normalizedApiBase -> { ts, manifest, hasHealth }

  /* ==================== 基础工具 ==================== */
  function getCrypto() {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.getRandomValues || !c.subtle) {
      throw new Error('Web Crypto API (crypto.subtle & crypto.getRandomValues) is required');
    }
    return c;
  }

  function normalizeApiBase(apiBase) {
    let u = String(apiBase || '').trim().replace(/\/+$/, '');
    if (u.startsWith('wss://')) u = 'https://' + u.slice(6);
    if (u.startsWith('ws://')) u = 'http://' + u.slice(5);
    return u;
  }

  function resolveFetch(fetchImpl) {
    const fn = fetchImpl || (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
    if (typeof fn !== 'function') throw new Error('fetch implementation is required');
    return fn;
  }

  function bufToB64(input) {
    const bytes = input instanceof Uint8Array
      ? input
      : (input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    const CHUNK = 0x8000;
    let bin = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      bin += String.fromCharCode.apply(null, sub);
    }
    return btoa(bin);
  }

  function b64ToBuf(str) {
    const normalized = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    if (!normalized) return new Uint8Array(0);
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function toUint8Array(data) {
    if (data instanceof Uint8Array) return data;
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    throw new Error('expected ArrayBuffer or Uint8Array');
  }

  async function sha256HexBytes(bytes) {
    const digest = await getCrypto().subtle.digest('SHA-256', bytes);
    const arr = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < arr.length; i++) hex += arr[i].toString(16).padStart(2, '0');
    return hex;
  }

  function authHeaders(sessionToken, extra = {}) {
    const headers = { ...extra };
    const tok = String(sessionToken || '').trim();
    if (tok) headers.authorization = 'Bearer ' + tok;
    return headers;
  }

  async function requestJson(fetchImpl, url, { method = 'GET', headers = {}, body, timeoutMs = 8000, signal } = {}) {
    const fn = resolveFetch(fetchImpl);
    const reqHeaders = { ...headers };
    let serializedBody;
    if (body !== undefined) {
      if (!reqHeaders['content-type'] && !reqHeaders['Content-Type']) {
        reqHeaders['content-type'] = 'application/json';
      }
      serializedBody = typeof body === 'string' ? body : JSON.stringify(body);
    }
    // 默认 8s 超时（调用方可用 timeoutMs / signal 覆盖），避免黑洞网络把 UI 永久挂起。
    const ctrl = signal ? null : (typeof AbortController !== 'undefined' ? new AbortController() : null);
    const budget = Math.max(100, Number(timeoutMs) || 8000);
    let timer = null;
    // 即使调用方注入的 fetchImpl 不理会 signal，也用竞速硬上限保证不无限挂起。
    const timeoutPromise = ctrl ? new Promise((_, reject) => {
      timer = setTimeout(() => { try { ctrl.abort(); } catch (_) {} reject(new Error('request_timeout')); }, budget);
    }) : null;
    const useSignal = signal || (ctrl ? ctrl.signal : null);
    const init = {
      method,
      headers: reqHeaders,
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      ...(useSignal ? { signal: useSignal } : {})
    };
    try {
      const fetchPromise = fn(url, init);
      const res = timeoutPromise ? await Promise.race([fetchPromise, timeoutPromise]) : await fetchPromise;
      const data = await res.json().catch(() => null);
      return {
        ok: Boolean(res.ok && (!data || data.ok !== false)),
        httpOk: Boolean(res.ok),
        status: res.status,
        data
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function normalizeHalfTierNotice(rawNotice, yellowPlugins, plugins) {
    if (rawNotice && typeof rawNotice === 'object') return rawNotice;
    if (typeof rawNotice === 'string' && rawNotice.trim()) {
      return {
        hasYellowMods: Array.isArray(yellowPlugins) && yellowPlugins.length > 0,
        tierDelta: Array.isArray(yellowPlugins) && yellowPlugins.length > 0 ? -0.5 : 0,
        yellowPlugins: Array.isArray(yellowPlugins) ? [...yellowPlugins] : [],
        message: rawNotice.trim()
      };
    }
    const yellowIds = Array.isArray(yellowPlugins) ? [...yellowPlugins] : [];
    if (!yellowIds.length) {
      return {
        hasYellowMods: false,
        tierDelta: 0,
        yellowPlugins: [],
        items: [],
        message: ''
      };
    }
    const pluginMap = new Map((Array.isArray(plugins) ? plugins : []).map(p => [p && p.id, p]));
    const items = yellowIds.map(id => {
      const p = pluginMap.get(id);
      return {
        id,
        name: (p && p.name) || id,
        reason: (p && p.yellowReason) || '启用了黄色数据扩展模块'
      };
    });
    return {
      hasYellowMods: true,
      tierDelta: -0.5,
      yellowPlugins: yellowIds,
      items,
      message: `该服务器启用了 ${yellowIds.length} 项黄色数据扩展（${yellowIds.join('、')}），大服联合评分墙将触发半档提示。`
    };
  }

  /* ==================== 1. Manifest 与能力探测 ==================== */
  function clearManifestCache(apiBase) {
    if (!apiBase) {
      manifestCache.clear();
      return;
    }
    manifestCache.delete(normalizeApiBase(apiBase));
  }

  async function fetchManifest(apiBase, { fetchImpl, force = false, includeHealth = false } = {}) {
    const base = normalizeApiBase(apiBase);
    if (!base) {
      return {
        ok: false,
        error: 'apiBase required',
        platform: 'unknown',
        adapters: {},
        enabledIds: [],
        yellowPlugins: [],
        halfTierNotice: normalizeHalfTierNotice(null, [], []),
        plugins: [],
        capabilities: {}
      };
    }

    const now = Date.now();
    const cached = manifestCache.get(base);
    if (!force && cached && (now - cached.ts) < MANIFEST_CACHE_TTL_MS && (!includeHealth || cached.hasHealth)) {
      return cached.manifest;
    }

    const reqs = [requestJson(fetchImpl, `${base}/plugins/manifest`, { method: 'GET' })];
    if (includeHealth) {
      reqs.push(requestJson(fetchImpl, `${base}/health`, { method: 'GET' }).catch(() => ({ ok: false, data: null })));
    }
    const [mfRes, healthRes] = await Promise.all(reqs);

    if (!mfRes.httpOk || !mfRes.data) {
      const fallback = {
        ok: false,
        status: mfRes.status,
        error: (mfRes.data && mfRes.data.error) || `HTTP ${mfRes.status}`,
        platform: (healthRes && healthRes.data && healthRes.data.platform) || 'unknown',
        adapters: {},
        enabledIds: [],
        yellowPlugins: [],
        halfTierNotice: normalizeHalfTierNotice(null, [], []),
        plugins: [],
        capabilities: (healthRes && healthRes.data && healthRes.data.capabilities) || {},
        ...(healthRes && healthRes.data ? { health: healthRes.data } : {})
      };
      return fallback;
    }

    const raw = mfRes.data;
    const enabledIds = Array.isArray(raw.enabledIds) ? [...raw.enabledIds] : [];
    const yellowPlugins = Array.isArray(raw.yellowPlugins) ? [...raw.yellowPlugins] : [];
    const plugins = Array.isArray(raw.plugins) ? raw.plugins : [];
    const adapters = (raw.adapters && typeof raw.adapters === 'object') ? { ...raw.adapters } : {};
    const healthData = (healthRes && healthRes.ok && healthRes.data) ? healthRes.data : null;
    const rawCaps = (healthData && healthData.capabilities && typeof healthData.capabilities === 'object')
      ? { ...healthData.capabilities }
      : {};

    const enabledSet = new Set(enabledIds);
    const capabilities = {
      ...rawCaps,
      platform: raw.platform || (healthData && healthData.platform) || 'unknown',
      adapters,
      offlineMailbox: enabledSet.has('offline-mailbox'),
      cloudDrive: enabledSet.has('cloud-drive'),
      aiBot: enabledSet.has('ai-bot'),
      mediaRelay: enabledSet.has('media-relay'),
      quotaGuard: enabledSet.has('quota-guard'),
      emailGate: enabledSet.has('email-gate')
    };

    const manifest = {
      ok: true,
      platform: raw.platform || 'unknown',
      adapters,
      enabledIds,
      yellowPlugins,
      halfTierNotice: normalizeHalfTierNotice(raw.halfTierNotice || (healthData && healthData.halfTierNotice), yellowPlugins, plugins),
      activeCustomMods: Array.isArray(raw.activeCustomMods) ? raw.activeCustomMods : [],
      disabledSystemMods: Array.isArray(raw.disabledSystemMods) ? raw.disabledSystemMods : [],
      plugins,
      capabilities,
      ...(healthData ? { health: healthData } : {})
    };

    manifestCache.set(base, {
      ts: now,
      manifest,
      hasHealth: Boolean(includeHealth && healthData)
    });
    return manifest;
  }

  function hasMod(manifest, id) {
    if (!manifest || !id) return false;
    const cleanId = String(id).trim();
    if (Array.isArray(manifest.enabledIds) && manifest.enabledIds.includes(cleanId)) return true;
    if (Array.isArray(manifest.plugins)) {
      return manifest.plugins.some(p => p && p.id === cleanId && p.enabled !== false);
    }
    return false;
  }

  function getMod(manifest, id) {
    if (!manifest || !id || !Array.isArray(manifest.plugins)) return null;
    const cleanId = String(id).trim();
    return manifest.plugins.find(p => p && p.id === cleanId) || null;
  }

  function getHalfTierNotice(manifest) {
    if (!manifest) return normalizeHalfTierNotice(null, [], []);
    return manifest.halfTierNotice || normalizeHalfTierNotice(null, manifest.yellowPlugins, manifest.plugins);
  }

  /* ==================== 2. 注册准入门控（核心加密门 + 空核挂件 + quota-guard + email-gate） ==================== */
  function normalizeAccessPub(pub) {
    if (!pub) return '';
    if (typeof pub === 'string') return pub.trim();
    if (typeof pub === 'object') {
      const x = String(pub.x25519 || pub.pub || '').trim();
      const e = String(pub.ed25519 || '').trim();
      return x && e ? (x + ':' + e) : (x || e || '');
    }
    return String(pub).trim();
  }

  async function computeAccessChallengeProof(accessKey, nonce, pub) {
    const enc = new TextEncoder();
    const key = await getCrypto().subtle.importKey(
      'raw',
      enc.encode(String(accessKey || '')),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const payload = 'cfw-access-v1\n' + String(nonce || '') + '\n' + normalizeAccessPub(pub);
    const sig = await getCrypto().subtle.sign('HMAC', key, enc.encode(payload));
    const bytes = new Uint8Array(sig);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  async function fetchAccessChallenge(apiBase, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/access/challenge`, { method: 'GET' });
    return { ok: res.ok && Boolean(res.data && res.data.nonce), status: res.status, ...(res.data || {}) };
  }

  async function buildEncryptedAccessPayload(apiBase, pub, secretOrTicket, { fetchImpl } = {}) {
    const clean = String(secretOrTicket || '').trim();
    if (!clean) return { ok: true, mode: 'none', payload: {} };
    if (clean.startsWith('cfwt1.')) {
      return { ok: true, mode: 'ticket', payload: { accessTicket: clean } };
    }
    const ch = await fetchAccessChallenge(apiBase, { fetchImpl });
    if (!ch || !ch.ok || !ch.nonce) {
      return { ok: false, mode: 'challenge', error: (ch && ch.error) || 'access_challenge_failed', payload: {} };
    }
    const proof = await computeAccessChallengeProof(clean, ch.nonce, pub);
    return { ok: true, mode: 'challenge', payload: { accessChallenge: { nonce: ch.nonce, proof } } };
  }

  async function fetchScoreboard(apiBase, { fetchImpl, timeoutMs } = {}) {
    const base = normalizeApiBase(apiBase);
    if (!base) return { ok: false, coreMode: 'full', servers: [], error: 'apiBase required' };
    let res = null;
    try {
      res = await requestJson(fetchImpl, `${base}/scoreboard`, { method: 'GET', timeoutMs });
    } catch (_) {
      res = null;
    }
    if (!res || !res.ok) {
      try {
        res = await requestJson(fetchImpl, `${base}/trust-wall/scoreboard`, { method: 'GET', timeoutMs });
      } catch (_) {
        if (!res) res = null;
      }
    }
    const data = (res && res.data && typeof res.data === 'object') ? res.data : {};
    return {
      ok: Boolean(res && res.ok && data.ok !== false),
      status: res ? res.status : 0,
      coreMode: data.coreMode === 'shell' ? 'shell' : 'full',
      scoreboardEnabled: Boolean(data.scoreboardEnabled !== false && res && res.ok),
      serverName: String(data.serverName || data.name || '').trim(),
      servers: Array.isArray(data.servers) ? data.servers : [],
      ...(data.error ? { error: data.error } : {})
    };
  }

  async function inspectRegistrationRequirements(apiBase, { fetchImpl, force = false } = {}) {
    const base = normalizeApiBase(apiBase);
    const manifest = await fetchManifest(base, { fetchImpl, force, includeHealth: true });
    const health = (manifest && manifest.health && typeof manifest.health === 'object') ? manifest.health : null;
    const coreMode = (health && health.coreMode === 'shell') ? 'shell' : 'full';
    const accessMode = (health && health.accessMode === 'encrypted') ? 'encrypted' : 'open';
    const encryptedGate = Boolean((health && health.encryptedGate) || accessMode === 'encrypted');
    const scoreboardEnabled = Boolean(
      (health && health.scoreboardEnabled)
      || (health && health.capabilities && health.capabilities.scoreboard)
      || coreMode === 'shell'
    );
    const serverName = String((health && (health.name || health.nodeName)) || '').trim();

    let inviteOnly = false;
    let quotaGuard = null;
    let emailGate = null;

    const tasks = [];
    if (coreMode !== 'shell' && hasMod(manifest, 'quota-guard')) {
      tasks.push(
        requestJson(fetchImpl, `${base}/plugins/quota-guard/status`, { method: 'GET' })
          .then(r => {
            if (r.ok && r.data) {
              quotaGuard = r.data;
              inviteOnly = Boolean(r.data.inviteOnly);
            }
          })
          .catch(() => {})
      );
    }
    if (coreMode !== 'shell' && hasMod(manifest, 'email-gate')) {
      tasks.push(
        requestJson(fetchImpl, `${base}/plugins/email-gate/policy`, { method: 'GET' })
          .then(r => {
            if (r.ok && r.data) {
              emailGate = {
                enabled: r.data.enabled !== false,
                mode: String(r.data.mode || 'allowlist'),
                hashOnly: r.data.hashOnly !== false,
                allowedDomains: Array.isArray(r.data.allowedDomains) ? r.data.allowedDomains : [],
                maxAccountsPerEmail: Number(r.data.maxAccountsPerEmail || 1),
                requiresOtp: Boolean(r.data.requiresOtp),
                requiresAllowlist: Boolean(r.data.requiresAllowlist)
              };
            }
          })
          .catch(() => {})
      );
    }
    await Promise.all(tasks);

    return {
      ok: manifest.ok || Boolean(health && health.ok),
      coreMode,
      accessMode,
      encryptedGate,
      scoreboardEnabled,
      serverName,
      health,
      inviteOnly,
      quotaGuard,
      emailGate,
      halfTierNotice: getHalfTierNotice(manifest),
      manifest
    };
  }

  async function checkInviteCode(apiBase, inviteCode, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/quota-guard/check-invite`, {
      method: 'POST',
      body: { inviteCode: String(inviteCode || '').trim() }
    });
    return { ok: res.ok && Boolean(res.data && res.data.valid), status: res.status, ...(res.data || {}) };
  }

  async function checkEmailAllowlist(apiBase, email, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/email-gate/check-allowlist`, {
      method: 'POST',
      body: { email: String(email || '').trim() }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function requestEmailOtp(apiBase, email, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/email-gate/request-otp`, {
      method: 'POST',
      body: { email: String(email || '').trim() }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function verifyEmailOtp(apiBase, email, otp, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/email-gate/verify-otp`, {
      method: 'POST',
      body: { email: String(email || '').trim(), otp: String(otp || '').trim() }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  /* ==================== 3. 核心无状态盲扇出（带老服回退） ==================== */
  async function sendFanout(apiBase, kind, {
    sessionToken,
    from,
    fromDeviceId,
    targets = [],
    data,
    perTargetData,
    fetchImpl
  } = {}) {
    const base = normalizeApiBase(apiBase);
    const channel = kind === 'signal' ? 'signal' : 'relay';
    const rawTargets = Array.isArray(targets) ? targets : [];

    // 支持 targets 为 string[] 或 { to, data? }[]
    const targetCodes = [];
    const mergedPerTarget = perTargetData && typeof perTargetData === 'object' ? { ...perTargetData } : {};
    let hasPerTarget = Boolean(perTargetData && typeof perTargetData === 'object' && Object.keys(perTargetData).length > 0);
    const seen = new Set();

    for (const item of rawTargets) {
      if (typeof item === 'string') {
        const code = item.trim();
        if (code && !seen.has(code)) {
          seen.add(code);
          targetCodes.push(code);
        }
      } else if (item && typeof item === 'object' && item.to) {
        const code = String(item.to).trim();
        if (code && !seen.has(code)) {
          seen.add(code);
          targetCodes.push(code);
        }
        if (code && item.data !== undefined) {
          mergedPerTarget[code] = item.data;
          hasPerTarget = true;
        }
      }
    }

    if (!targetCodes.length) {
      return { ok: true, fallback: false, total: 0, delivered: 0, failed: 0, results: [] };
    }

    const fanoutBody = {
      ...(from ? { from } : {}),
      ...(fromDeviceId ? { fromDeviceId } : {}),
      targets: targetCodes,
      ...(data !== undefined ? { data } : {}),
      ...(hasPerTarget ? { perTargetData: mergedPerTarget } : {})
    };

    const res = await requestJson(fetchImpl, `${base}/${channel}/fanout`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: fanoutBody
    });

    const errText = String((res.data && res.data.error) || '');
    const needsFallback = res.status === 404 || (res.status === 400 && /unknown\s+(?:relay|signal)?\s*endpoint/i.test(errText));

    if (!needsFallback) {
      const results = Array.isArray(res.data && res.data.results) ? res.data.results : [];
      return {
        ok: res.ok,
        status: res.status,
        fallback: false,
        ...(res.data || {}),
        results
      };
    }

    // 兼容旧版服务器：并行回退到 POST /${channel}/send
    const results = await Promise.all(targetCodes.map(async to => {
      const payloadData = (hasPerTarget && Object.prototype.hasOwnProperty.call(mergedPerTarget, to))
        ? mergedPerTarget[to]
        : data;
      try {
        const single = await requestJson(fetchImpl, `${base}/${channel}/send`, {
          method: 'POST',
          headers: authHeaders(sessionToken),
          body: {
            to,
            ...(from ? { from } : {}),
            ...(fromDeviceId ? { fromDeviceId } : {}),
            data: payloadData
          }
        });
        const d = single.data || {};
        return {
          to,
          resolvedTo: to,
          ok: single.ok,
          status: single.status,
          delivered: Boolean(d.delivered),
          queued: Boolean(d.queued || d.pendingCount > 0 || (d.stashed && !d.delivered)),
          ...(single.ok ? {} : { error: d.error || `HTTP ${single.status}` })
        };
      } catch (err) {
        return {
          to,
          resolvedTo: to,
          ok: false,
          status: 0,
          delivered: false,
          queued: false,
          error: String((err && err.message) || err)
        };
      }
    }));

    const okCount = results.filter(r => r.ok).length;
    const deliveredCount = results.filter(r => r.delivered).length;
    const queuedCount = results.filter(r => r.queued).length;
    const failedCount = results.length - okCount;

    return {
      ok: okCount > 0,
      status: 200,
      fallback: true,
      total: results.length,
      delivered: deliveredCount,
      queued: queuedCount,
      failed: failedCount,
      results
    };
  }

  /* ==================== 4. 离线邮箱 & 群云端密文账本（offline-mailbox） ==================== */
  async function depositOffline(apiBase, sessionToken, body, { fetchImpl } = {}) {
    if (!body || typeof body !== 'object') {
      return { ok: false, status: 400, error: 'body required' };
    }
    if (body.plaintext !== undefined || body.text !== undefined) {
      return { ok: false, status: 400, error: 'offline-mailbox accepts ciphertext only (plaintext forbidden)' };
    }
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/deposit`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function pullOffline(apiBase, sessionToken, { code, after = 0, ack = 0 } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const qs = new URLSearchParams();
    if (code) qs.set('code', String(code).trim());
    if (Number(after) > 0) qs.set('after', String(Number(after)));
    if (Number(ack) > 0) qs.set('ack', String(Number(ack)));
    const qStr = qs.toString();
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/pull${qStr ? '?' + qStr : ''}`, {
      method: 'GET',
      headers: authHeaders(sessionToken)
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function groupLedgerInit(apiBase, sessionToken, { groupId, ledgerToken, ttlHours } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const cleanToken = String(ledgerToken || '').trim();
    const body = {
      groupId: String(groupId || '').trim(),
      ledgerToken: cleanToken,
      ...(ttlHours !== undefined ? { ttlHours: Number(ttlHours) } : {})
    };
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/group/init`, {
      method: 'POST',
      headers: authHeaders(sessionToken, cleanToken ? { 'x-group-token': cleanToken } : {}),
      body
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function groupLedgerAppend(apiBase, sessionToken, ledgerToken, eventPayload, { fetchImpl } = {}) {
    if (!eventPayload || typeof eventPayload !== 'object') {
      return { ok: false, status: 400, error: 'eventPayload required' };
    }
    if (eventPayload.plaintext !== undefined || eventPayload.text !== undefined) {
      return { ok: false, status: 400, error: 'offline-mailbox group ledger accepts ciphertext only (plaintext forbidden)' };
    }
    const base = normalizeApiBase(apiBase);
    const cleanToken = String(ledgerToken || '').trim();
    const body = {
      groupId: String(eventPayload.groupId || eventPayload.gid || '').trim(),
      eventId: String(eventPayload.eventId || eventPayload.mid || '').trim(),
      authorFp: String(eventPayload.authorFp || '').trim(),
      ts: Number(eventPayload.ts) || Date.now(),
      kind: String(eventPayload.kind || 'msg').trim(),
      cipher: String(eventPayload.cipher || '').trim(),
      iv: String(eventPayload.iv || '').trim(),
      ...(eventPayload.heads && typeof eventPayload.heads === 'object' ? { heads: eventPayload.heads } : {})
    };
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/group/append`, {
      method: 'POST',
      headers: authHeaders(sessionToken, cleanToken ? { 'x-group-token': cleanToken } : {}),
      body
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function groupLedgerPull(apiBase, sessionToken, ledgerToken, { groupId, after = 0, limit = 100 } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const cleanToken = String(ledgerToken || '').trim();
    const qs = new URLSearchParams();
    qs.set('groupId', String(groupId || '').trim());
    if (Number(after) > 0) qs.set('after', String(Number(after)));
    if (Number(limit) > 0) qs.set('limit', String(Number(limit)));
    // 严格通过请求头 x-group-token 传递账本令牌，绝不放进 URL Query
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/group/pull?${qs.toString()}`, {
      method: 'GET',
      headers: authHeaders(sessionToken, cleanToken ? { 'x-group-token': cleanToken } : {})
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function groupLedgerRotateToken(apiBase, sessionToken, { groupId, oldToken, newToken } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const cleanOld = String(oldToken || '').trim();
    const cleanNew = String(newToken || '').trim();
    const res = await requestJson(fetchImpl, `${base}/plugins/offline-mailbox/group/rotate-token`, {
      method: 'POST',
      headers: authHeaders(sessionToken, cleanOld ? { 'x-group-token': cleanOld } : {}),
      body: {
        groupId: String(groupId || '').trim(),
        oldToken: cleanOld,
        newToken: cleanNew
      }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  /* ==================== 5. 群文件加密云盘（cloud-drive · 端侧 AES-256-GCM） ==================== */
  async function encryptFileBytes(arrayBuffer, keyBytes) {
    const c = getCrypto();
    const plain = toUint8Array(arrayBuffer);

    let rawKey;
    if (keyBytes) {
      rawKey = typeof keyBytes === 'string' ? b64ToBuf(keyBytes) : toUint8Array(keyBytes);
      if (rawKey.length !== 32) throw new Error('AES-256-GCM key must be 32 bytes');
    } else {
      rawKey = new Uint8Array(32);
      c.getRandomValues(rawKey);
    }

    const iv = new Uint8Array(12);
    c.getRandomValues(iv);

    const aesKey = await c.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
    const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain);
    const cipherBytes = new Uint8Array(cipherBuf);
    const sha256 = await sha256HexBytes(cipherBytes);

    return {
      cipherB64: bufToB64(cipherBytes),
      ivB64: bufToB64(iv),
      keyB64: bufToB64(rawKey),
      sha256,
      plainBytesLength: plain.byteLength,
      cipherBytesLength: cipherBytes.byteLength
    };
  }

  async function decryptFileBytes(cipherB64, ivB64, keyB64) {
    const c = getCrypto();
    const rawKey = typeof keyB64 === 'string' ? b64ToBuf(keyB64) : toUint8Array(keyB64);
    if (rawKey.length !== 32) throw new Error('AES-256-GCM key must be 32 bytes');
    const iv = typeof ivB64 === 'string' ? b64ToBuf(ivB64) : toUint8Array(ivB64);
    const cipherBytes = typeof cipherB64 === 'string' ? b64ToBuf(cipherB64) : toUint8Array(cipherB64);
    const aesKey = await c.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
    const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipherBytes);
    return new Uint8Array(plainBuf);
  }

  async function uploadEncryptedDriveFile(apiBase, sessionToken, {
    roomId = 'default',
    name = 'encrypted.bin',
    mime = 'application/octet-stream',
    arrayBuffer,
    keyB64
  } = {}, { fetchImpl } = {}) {
    const enc = await encryptFileBytes(arrayBuffer, keyB64);
    const base = normalizeApiBase(apiBase);
    // 密钥 keyB64 绝不发送给服务器！仅上传密文、IV 与密文摘要
    const res = await requestJson(fetchImpl, `${base}/plugins/cloud-drive/upload`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: {
        roomId: String(roomId || 'default').trim(),
        name: String(name || 'encrypted.bin').trim(),
        mime: String(mime || 'application/octet-stream').trim(),
        cipherB64: enc.cipherB64,
        iv: enc.ivB64,
        sha256: enc.sha256
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, ...(res.data || {}) };
    }
    return {
      ok: true,
      status: res.status,
      file: (res.data && res.data.file) || null,
      backend: (res.data && res.data.backend) || null,
      keyB64: enc.keyB64,
      ivB64: enc.ivB64,
      sha256: enc.sha256
    };
  }

  async function listDriveFiles(apiBase, sessionToken, roomId = '', { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const q = roomId ? `?roomId=${encodeURIComponent(String(roomId).trim())}` : '';
    const res = await requestJson(fetchImpl, `${base}/plugins/cloud-drive/list${q}`, {
      method: 'GET',
      headers: authHeaders(sessionToken)
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function downloadEncryptedDriveFile(apiBase, sessionToken, { fileId, keyB64, ivB64 } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/cloud-drive/download?fileId=${encodeURIComponent(String(fileId || '').trim())}`, {
      method: 'GET',
      headers: authHeaders(sessionToken)
    });
    if (!res.ok || !res.data || !res.data.cipherB64) {
      return { ok: false, status: res.status, ...(res.data || {}) };
    }
    const useIv = ivB64 || (res.data.file && res.data.file.iv) || '';
    const bytes = await decryptFileBytes(res.data.cipherB64, useIv, keyB64);
    return {
      ok: true,
      status: res.status,
      bytes,
      file: res.data.file || null,
      backend: res.data.backend || null
    };
  }

  async function deleteDriveFile(apiBase, sessionToken, fileId, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/cloud-drive/delete`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: { fileId: String(fileId || '').trim() }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  /* ==================== 6. AI Bot 助手（ai-bot · 仅显式触发） ==================== */
  async function getBotInfo(apiBase, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/ai-bot/info`, { method: 'GET' });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function askBot(apiBase, sessionToken, {
    mode = 'dm-bot',
    prompt,
    senderNick = '',
    model = ''
  } = {}, { fetchImpl } = {}) {
    const cleanMode = String(mode || 'dm-bot').trim().toLowerCase();
    const cleanPrompt = String(prompt || '').trim();
    if (!cleanPrompt) {
      return { ok: false, status: 400, error: 'prompt required' };
    }
    // 隐私红线端侧前置校验：群聊必须显式以 @bot / @ai / @助手 开头
    if (cleanMode === 'group' && !/^@(?:bot|ai|助手)\b/i.test(cleanPrompt)) {
      return {
        ok: false,
        status: 403,
        error: 'passive-group-listening-forbidden',
        reason: '群聊仅允许显式 @bot / @ai / @助手 触发，禁止旁听普通端到端群消息'
      };
    }
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/ai-bot/ask`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: {
        mode: cleanMode,
        prompt: cleanPrompt,
        explicitTrigger: true,
        ...(senderNick ? { senderNick: String(senderNick) } : {}),
        ...(model ? { model: String(model) } : {})
      }
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  /* ==================== 7. 音视频与阅后即焚媒体中转（media-relay） ==================== */
  async function fetchMediaIce(apiBase, sessionToken, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/media-relay/ice`, {
      method: 'GET',
      headers: authHeaders(sessionToken)
    });
    return { ok: res.ok, status: res.status, ...(res.data || {}) };
  }

  async function uploadBurnMediaClip(apiBase, sessionToken, {
    kind = 'audio',
    toCode = '',
    arrayBuffer,
    durationMs = 0,
    burnOnFetch = true,
    ttlSec
  } = {}, { fetchImpl } = {}) {
    const enc = await encryptFileBytes(arrayBuffer);
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/media-relay/clip/upload`, {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: {
        kind: kind === 'video' ? 'video' : 'audio',
        toCode: String(toCode || '').trim(),
        cipherB64: enc.cipherB64,
        iv: enc.ivB64,
        durationMs: Number(durationMs || 0),
        burnOnFetch: burnOnFetch !== false,
        ...(ttlSec !== undefined ? { ttlSec: Number(ttlSec) } : {})
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, ...(res.data || {}) };
    }
    return {
      ok: true,
      status: res.status,
      clipId: res.data && res.data.clipId,
      keyB64: enc.keyB64,
      ivB64: enc.ivB64,
      burnOnFetch: Boolean(res.data && res.data.burnOnFetch !== false),
      expiresAt: res.data && res.data.expiresAt,
      backend: res.data && res.data.backend
    };
  }

  async function fetchBurnMediaClip(apiBase, sessionToken, { clipId, keyB64, ivB64 } = {}, { fetchImpl } = {}) {
    const base = normalizeApiBase(apiBase);
    const res = await requestJson(fetchImpl, `${base}/plugins/media-relay/clip/fetch?clipId=${encodeURIComponent(String(clipId || '').trim())}`, {
      method: 'GET',
      headers: authHeaders(sessionToken)
    });
    if (!res.ok || !res.data || !res.data.cipherB64) {
      return { ok: false, status: res.status, ...(res.data || {}) };
    }
    const useIv = ivB64 || (res.data.clip && res.data.clip.iv) || '';
    const bytes = await decryptFileBytes(res.data.cipherB64, useIv, keyB64);
    return {
      ok: true,
      status: res.status,
      bytes,
      clip: res.data.clip || null,
      burned: Boolean(res.data.burned)
    };
  }

  return Object.freeze({
    // Manifest & Capability Helpers
    MANIFEST_CACHE_TTL_MS,
    fetchManifest,
    clearManifestCache,
    hasMod,
    getMod,
    getHalfTierNotice,

    // Registration Gates & Shell/Encrypted Core
    inspectRegistrationRequirements,
    computeAccessChallengeProof,
    fetchAccessChallenge,
    buildEncryptedAccessPayload,
    fetchScoreboard,
    checkInviteCode,
    checkEmailAllowlist,
    requestEmailOtp,
    verifyEmailOtp,

    // Core Blind Fan-out
    sendFanout,

    // Offline Mailbox (1v1 + Cloud Group Ledger)
    depositOffline,
    pullOffline,
    groupLedgerInit,
    groupLedgerAppend,
    groupLedgerPull,
    groupLedgerRotateToken,

    // Cloud Drive (Client-side AES-256-GCM)
    encryptFileBytes,
    decryptFileBytes,
    uploadEncryptedDriveFile,
    listDriveFiles,
    downloadEncryptedDriveFile,
    deleteDriveFile,

    // AI Bot
    getBotInfo,
    askBot,

    // Media Relay
    fetchMediaIce,
    uploadBurnMediaClip,
    fetchBurnMediaClip
  });
});
