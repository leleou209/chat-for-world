// Chat for World · 一服一码（Ed25519 身份验真）与多入口 / 死入口状态机（零依赖 UMD）
// 统一桌面端、移动端与 Node 测试，通过 `npm run sync` 同步到 client/renderer/js/ 与 mobile/。
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWServerIdentity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const IDENTITY_SIGN_DOMAIN = 'cfw-server-identity-v1\n';
  const DEFAULT_COOLDOWN_MS = 3 * 60 * 1000;
  const DEFAULT_MAX_SKEW_MS = 10 * 60 * 1000;
  const MAX_ENDPOINTS_PER_SERVER = 8;

  function normalizeEndpointUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
      const u = new URL(s);
      const isLocal = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) return '';
      return u.origin;
    } catch (_) {
      return '';
    }
  }

  function extractHost(raw) {
    try {
      return new URL(String(raw || '').trim()).host.toLowerCase();
    } catch (_) {
      return '';
    }
  }

  function isValidServerPubKey(pub) {
    const s = String(pub || '').trim();
    // Base64url 32-byte Ed25519 public key (43 chars)
    return /^[A-Za-z0-9_-]{42,44}={0,2}$/.test(s);
  }

  function randomNonceHex(byteLen = 16) {
    const bytes = new Uint8Array(byteLen);
    if (root && root.crypto && typeof root.crypto.getRandomValues === 'function') {
      root.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < byteLen; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  function canonicalProveBytes({ serverPubKey, nonce, timestamp, host }) {
    const line = [
      IDENTITY_SIGN_DOMAIN + String(serverPubKey || '').trim(),
      String(nonce || '').trim(),
      String(Number(timestamp) || 0),
      String(host || '').trim().toLowerCase()
    ].join('\n');
    return new TextEncoder().encode(line);
  }

  async function computeServerFp(serverPubKey) {
    const clean = String(serverPubKey || '').trim();
    if (!clean) return '';
    const c = root && root.crypto ? root.crypto : null;
    if (!c || !c.subtle) return `CFW-${clean.slice(0, 4).toUpperCase()}-${clean.slice(4, 8).toUpperCase()}`;
    const digest = await c.subtle.digest('SHA-256', new TextEncoder().encode(`cfw-srv-fp:${clean}`));
    const hex = Array.from(new Uint8Array(digest)).slice(0, 6).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');
    return `CFW-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  }

  function getUpdaterVerifier(customVerifier) {
    if (typeof customVerifier === 'function') return customVerifier;
    const upd = (root && root.CFWUpdater)
      ? root.CFWUpdater
      : (typeof require === 'function' ? (() => { try { return require('./updater.js'); } catch (_) { return null; } })() : null);
    if (upd && typeof upd.verifyEd25519Payload === 'function') {
      return (pubX, sigB64, msgBytes) => upd.verifyEd25519Payload(pubX, sigB64, msgBytes);
    }
    return null;
  }

  /**
   * 校验服务端 `/identity/prove` 返回的 Ed25519 挑战证明。
   */
  async function verifyServerIdentityProof(proof, opts = {}) {
    if (!proof || typeof proof !== 'object') {
      return { ok: false, verified: false, reason: 'invalid_proof' };
    }
    const serverPubKey = String(proof.serverPubKey || '').trim();
    const signature = String(proof.signature || '').trim();
    const nonce = String(proof.nonce || '').trim();
    const timestamp = Number(proof.timestamp || 0);
    const host = String(proof.host || '').trim().toLowerCase();

    if (!isValidServerPubKey(serverPubKey)) {
      return { ok: false, verified: false, reason: 'invalid_server_pub_key' };
    }
    if (!signature) {
      return { ok: false, verified: false, reason: 'missing_signature' };
    }
    if (opts.expectedNonce && nonce !== String(opts.expectedNonce).trim()) {
      return { ok: false, verified: false, reason: 'nonce_mismatch' };
    }
    const maxSkewMs = Number(opts.maxSkewMs || DEFAULT_MAX_SKEW_MS);
    const now = Number(opts.now || Date.now());
    if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > maxSkewMs) {
      return { ok: false, verified: false, reason: 'timestamp_out_of_range' };
    }
    if (opts.expectedHost) {
      const expHost = String(opts.expectedHost).trim().toLowerCase();
      if (host && host !== expHost) {
        return { ok: false, verified: false, reason: 'host_mismatch', host, expectedHost: expHost };
      }
    }
    if (opts.expectedPubKey && serverPubKey !== String(opts.expectedPubKey).trim()) {
      return {
        ok: false,
        verified: false,
        mismatch: true,
        reason: 'server_identity_mismatch',
        serverPubKey,
        expectedPubKey: String(opts.expectedPubKey).trim()
      };
    }

    const verifier = getUpdaterVerifier(opts.verifyEd25519Payload);
    if (!verifier) {
      return { ok: false, verified: false, reason: 'verifier_unavailable' };
    }

    const msgBytes = canonicalProveBytes({ serverPubKey, nonce, timestamp, host });
    const sigRes = await verifier(serverPubKey, signature, msgBytes);
    if (!sigRes || !sigRes.verified) {
      return {
        ok: false,
        verified: false,
        mismatch: true,
        reason: (sigRes && sigRes.reason) || 'signature_mismatch'
      };
    }
    const serverFp = String(proof.serverFp || '').trim() || await computeServerFp(serverPubKey);
    return {
      ok: true,
      verified: true,
      reason: sigRes.reason || 'ok',
      serverPubKey,
      serverFp,
      host,
      nodeId: String(proof.nodeId || '').trim(),
      coreMode: proof.coreMode === 'shell' ? 'shell' : 'full',
      accessMode: proof.accessMode === 'encrypted' ? 'encrypted' : 'open',
      encryptedGate: Boolean(proof.encryptedGate || proof.accessMode === 'encrypted'),
      endpoints: Array.isArray(proof.endpoints)
        ? proof.endpoints.map(normalizeEndpointUrl).filter(Boolean)
        : []
    };
  }

  /**
   * 主动向目标入口发起一次性随机数挑战，完成真身 Ed25519 验签。
   */
  async function probeServerIdentity(rawUrl, opts = {}) {
    const origin = normalizeEndpointUrl(rawUrl);
    if (!origin) return { ok: false, verified: false, reason: 'invalid_url' };
    const nonce = randomNonceHex(16);
    const timeoutMs = Math.max(1500, Math.min(20000, Number(opts.timeoutMs || 6500)));
    const fetchFn = typeof opts.fetchFn === 'function' ? opts.fetchFn : (typeof fetch === 'function' ? fetch : null);
    if (!fetchFn) return { ok: false, verified: false, reason: 'fetch_unavailable' };

    const target = `${origin}/identity/prove?nonce=${encodeURIComponent(nonce)}`;
    let res;
    try {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => { try { controller.abort(); } catch (_) {} }, timeoutMs) : null;
      try {
        res = await fetchFn(target, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: controller ? controller.signal : undefined
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (e) {
      return { ok: false, verified: false, unreachable: true, reason: 'network_error', error: String(e && e.message || e) };
    }

    if (res.status === 404) {
      return { ok: false, verified: false, legacyNoIdentity: true, reason: 'identity_endpoint_unsupported', status: 404 };
    }
    if (!res.ok) {
      return { ok: false, verified: false, unreachable: res.status >= 500, reason: `http_${res.status}`, status: res.status };
    }
    let data = null;
    try { data = await res.json(); } catch (_) {
      return { ok: false, verified: false, reason: 'invalid_json' };
    }
    const verified = await verifyServerIdentityProof(data, {
      expectedPubKey: opts.expectedPubKey || '',
      expectedNonce: nonce,
      expectedHost: extractHost(origin),
      verifyEd25519Payload: opts.verifyEd25519Payload
    });
    return { ...verified, url: origin };
  }

  /* ==================== 本地工作区多入口 & 死入口状态机 ==================== */

  function normalizeWorkspaceEndpoints(ws) {
    const list = [];
    const seen = new Set();
    const push = (u) => {
      const clean = normalizeEndpointUrl(u);
      if (!clean) return;
      const k = clean.toLowerCase();
      if (seen.has(k)) return;
      seen.add(k);
      list.push(clean);
    };
    if (ws && ws.url) push(ws.url);
    if (ws && Array.isArray(ws.endpoints)) {
      for (const item of ws.endpoints) {
        push(typeof item === 'string' ? item : (item && item.url));
      }
    }
    const rawStates = (ws && ws.endpointStates && typeof ws.endpointStates === 'object') ? ws.endpointStates : {};
    const states = {};
    for (const ep of list) {
      const prev = rawStates[ep] || rawStates[ep.toLowerCase()] || {};
      states[ep] = {
        status: ['online', 'cooldown', 'dead', 'mismatch', 'unknown'].includes(prev.status) ? prev.status : 'unknown',
        failCount: Math.max(0, Number(prev.failCount) || 0),
        lastOkAt: Number(prev.lastOkAt) || null,
        lastFailAt: Number(prev.lastFailAt) || null,
        lastError: String(prev.lastError || '').slice(0, 180)
      };
    }
    return { endpoints: list.slice(0, MAX_ENDPOINTS_PER_SERVER), endpointStates: states };
  }

  function findWorkspaceByServerPubKey(workspaces, serverPubKey) {
    const clean = String(serverPubKey || '').trim();
    if (!clean || !Array.isArray(workspaces)) return null;
    return workspaces.find(w => w && w.kind === 'cloud' && String(w.serverPubKey || '').trim() === clean) || null;
  }

  function mergeEndpointIntoWorkspace(ws, newUrl, opts = {}) {
    if (!ws || typeof ws !== 'object') return { ok: false, reason: 'invalid_workspace' };
    const cleanUrl = normalizeEndpointUrl(newUrl);
    if (!cleanUrl) return { ok: false, reason: 'invalid_url' };
    const verifiedPubKey = String(opts.verifiedPubKey || '').trim();
    const existingPub = String(ws.serverPubKey || '').trim();
    if (existingPub && verifiedPubKey && existingPub !== verifiedPubKey) {
      return { ok: false, mismatch: true, reason: 'server_identity_mismatch', expectedPubKey: existingPub, actualPubKey: verifiedPubKey };
    }

    const norm = normalizeWorkspaceEndpoints(ws);
    const exists = norm.endpoints.some(u => u.toLowerCase() === cleanUrl.toLowerCase());
    if (!exists) {
      if (opts.makeActive) norm.endpoints.unshift(cleanUrl);
      else norm.endpoints.push(cleanUrl);
    } else if (opts.makeActive) {
      norm.endpoints = [cleanUrl, ...norm.endpoints.filter(u => u.toLowerCase() !== cleanUrl.toLowerCase())];
    }
    norm.endpoints = norm.endpoints.slice(0, MAX_ENDPOINTS_PER_SERVER);

    const now = Number(opts.now || Date.now());
    norm.endpointStates[cleanUrl] = {
      status: opts.markOnline === false ? (norm.endpointStates[cleanUrl]?.status || 'unknown') : 'online',
      failCount: 0,
      lastOkAt: opts.markOnline === false ? (norm.endpointStates[cleanUrl]?.lastOkAt || null) : now,
      lastFailAt: norm.endpointStates[cleanUrl]?.lastFailAt || null,
      lastError: ''
    };

    ws.endpoints = norm.endpoints;
    ws.endpointStates = norm.endpointStates;
    if (opts.makeActive !== false) ws.url = cleanUrl;
    if (verifiedPubKey) ws.serverPubKey = verifiedPubKey;
    if (opts.verifiedFp) ws.serverFp = String(opts.verifiedFp).trim();
    return { ok: true, added: !exists, activeUrl: ws.url, endpoints: ws.endpoints.slice() };
  }

  function recordEndpointHealth(ws, targetUrl, opts = {}) {
    if (!ws || typeof ws !== 'object') return null;
    const cleanUrl = normalizeEndpointUrl(targetUrl || ws.url);
    if (!cleanUrl) return null;
    const norm = normalizeWorkspaceEndpoints(ws);
    if (!norm.endpoints.some(u => u.toLowerCase() === cleanUrl.toLowerCase())) {
      norm.endpoints.push(cleanUrl);
      norm.endpointStates[cleanUrl] = { status: 'unknown', failCount: 0, lastOkAt: null, lastFailAt: null, lastError: '' };
    }
    const now = Number(opts.now || Date.now());
    const cur = norm.endpointStates[cleanUrl] || { status: 'unknown', failCount: 0, lastOkAt: null, lastFailAt: null, lastError: '' };
    if (opts.mismatch) {
      cur.status = 'mismatch';
      cur.failCount = (cur.failCount || 0) + 1;
      cur.lastFailAt = now;
      cur.lastError = String(opts.error || 'server_identity_mismatch').slice(0, 180);
    } else if (opts.ok) {
      cur.status = 'online';
      cur.failCount = 0;
      cur.lastOkAt = now;
      cur.lastError = '';
    } else {
      cur.failCount = (cur.failCount || 0) + 1;
      cur.lastFailAt = now;
      cur.lastError = String(opts.error || 'unreachable').slice(0, 180);
      cur.status = cur.failCount >= 3 ? 'dead' : 'cooldown';
    }
    norm.endpointStates[cleanUrl] = cur;
    ws.endpoints = norm.endpoints.slice(0, MAX_ENDPOINTS_PER_SERVER);
    ws.endpointStates = norm.endpointStates;
    return cur;
  }

  function pickNextFallbackEndpoint(ws, failedUrl, opts = {}) {
    if (!ws || typeof ws !== 'object') return '';
    const norm = normalizeWorkspaceEndpoints(ws);
    const failedClean = normalizeEndpointUrl(failedUrl || ws.url).toLowerCase();
    const now = Number(opts.now || Date.now());
    const cooldownMs = Number(opts.cooldownMs || DEFAULT_COOLDOWN_MS);
    const candidates = norm.endpoints.filter(u => {
      if (u.toLowerCase() === failedClean) return false;
      const st = norm.endpointStates[u];
      if (st && st.status === 'mismatch') return false;
      return true;
    });
    if (!candidates.length) return '';
    // 优先级：1) online/unknown 且未冷却；2) 冷却已过期的；3) 最后兜底非 mismatch 的候选
    const fresh = candidates.filter(u => {
      const st = norm.endpointStates[u];
      if (!st || st.status === 'online' || st.status === 'unknown') return true;
      return !st.lastFailAt || (now - st.lastFailAt) >= cooldownMs;
    });
    const pool = fresh.length ? fresh : candidates;
    pool.sort((a, b) => {
      const sa = norm.endpointStates[a] || {};
      const sb = norm.endpointStates[b] || {};
      const score = (s) => (s.status === 'online' ? 0 : s.status === 'unknown' ? 1 : s.status === 'cooldown' ? 2 : 3);
      const d = score(sa) - score(sb);
      if (d !== 0) return d;
      return (sa.failCount || 0) - (sb.failCount || 0);
    });
    return pool[0] || '';
  }

  function removeEndpointFromWorkspace(ws, urlToRemove) {
    if (!ws || typeof ws !== 'object') return { ok: false, reason: 'invalid_workspace' };
    const target = normalizeEndpointUrl(urlToRemove);
    if (!target) return { ok: false, reason: 'invalid_url' };
    const norm = normalizeWorkspaceEndpoints(ws);
    const remaining = norm.endpoints.filter(u => u.toLowerCase() !== target.toLowerCase());
    if (!remaining.length) {
      return { ok: false, reason: 'cannot_remove_last_endpoint' };
    }
    delete norm.endpointStates[target];
    ws.endpoints = remaining;
    ws.endpointStates = norm.endpointStates;
    if (normalizeEndpointUrl(ws.url).toLowerCase() === target.toLowerCase()) {
      const best = pickNextFallbackEndpoint({ ...ws, url: '' }, '') || remaining[0];
      ws.url = best;
    }
    return { ok: true, activeUrl: ws.url, endpoints: ws.endpoints.slice() };
  }

  function pruneDeadEndpointsFromWorkspace(ws) {
    if (!ws || typeof ws !== 'object') return { ok: true, removed: 0, endpoints: [] };
    const norm = normalizeWorkspaceEndpoints(ws);
    const keep = norm.endpoints.filter(u => {
      const st = norm.endpointStates[u];
      return !st || (st.status !== 'dead' && st.status !== 'mismatch');
    });
    if (!keep.length) {
      // 至少保留当前活跃入口，避免删光
      return { ok: true, removed: 0, endpoints: norm.endpoints.slice(), keptMinimum: true };
    }
    const removed = norm.endpoints.length - keep.length;
    for (const u of norm.endpoints) {
      if (!keep.includes(u)) delete norm.endpointStates[u];
    }
    ws.endpoints = keep;
    ws.endpointStates = norm.endpointStates;
    if (!keep.some(u => u.toLowerCase() === normalizeEndpointUrl(ws.url).toLowerCase())) {
      ws.url = keep[0];
    }
    return { ok: true, removed, activeUrl: ws.url, endpoints: keep.slice() };
  }

  return Object.freeze({
    IDENTITY_SIGN_DOMAIN,
    DEFAULT_COOLDOWN_MS,
    MAX_ENDPOINTS_PER_SERVER,
    normalizeEndpointUrl,
    extractHost,
    isValidServerPubKey,
    randomNonceHex,
    canonicalProveBytes,
    computeServerFp,
    verifyServerIdentityProof,
    probeServerIdentity,
    normalizeWorkspaceEndpoints,
    findWorkspaceByServerPubKey,
    mergeEndpointIntoWorkspace,
    recordEndpointHealth,
    pickNextFallbackEndpoint,
    removeEndpointFromWorkspace,
    pruneDeadEndpointsFromWorkspace
  });
});
