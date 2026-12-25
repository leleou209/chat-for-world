/* net.js — chat for world 网络层（B7 信令 / B8 WebRTC / B9 E2E 加密 / B10 中继兜底）
   依赖：window.cfw.crypto.shared(peerPub) 由主进程 ECDH 派生对称密钥；
   app.js 通过 NET.hooks 注入回调，NET.registerPeer 登记好友的 code/pub。 */
(function () {
  let API = '';
  const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.chat.bilibili.com:3478' },
    { urls: 'stun:stun.hitv.com:3478' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];
  let _iceFetchedAt = 0;
  let _iceApi = '';
  let _iceInFlight = null;

  const NET = {
    api: API,
    me: { code: null, fp: null, nick: null, deviceId: null },
    sessionToken: null,
    sessionExpiresAt: 0,
    signalWs: null, relayWs: null,
    muxMode: false,
    serverConns: {}, // wsId -> { wsId, api, code, deviceId, sessionToken, sessionExpiresAt, signalWs, relayWs, started }
    peers: {},      // fp -> {pc, dc, status}（本地直连层，独立于任何云端服务器连接）
    peerCodes: {},  // fp -> 对方路由号（路由用）
    peerDeviceIds: {}, // fp -> 设备级路由目标（自有设备会话使用）
    peerPubs: {},   // fp -> 对方 X25519 公钥（ECDH 用）
    cloudPeerPubs: {}, // fp -> { code, pub, name }（只读：查看本地工作区时解密云端控制帧用，绝不开启 allowP2P）
    peerNames: {},  // fp -> 昵称
    peerAllowP2P: {}, // fp -> boolean（仅本地账户信任好友与自有设备允许 P2P；云端联系人禁 P2P 防暴露 IP）
    keys: {},       // fp -> CryptoKey
    hooks: {},      // onFriendAdd / onMessage / onStatus / onSpace / onDeviceRevoked
    started: false
  };
  window.NET = NET;

  function normalizeApi(base) {
    let u = String(base || '').trim().replace(/\/+$/, '');
    if (u.startsWith('wss://')) u = 'https://' + u.slice(6);
    if (u.startsWith('ws://')) u = 'http://' + u.slice(5);
    return u || '';
  }
  NET.setApi = function (base) {
    const next = normalizeApi(base);
    NET.api = next;
    if (next !== API) {
      API = next;
      NET.sessionToken = null;
      NET.sessionExpiresAt = 0;
      _iceFetchedAt = 0;
      _iceApi = '';
      NET.iceServers = DEFAULT_ICE_SERVERS.slice();
    }
  };

  NET.authHeaders = function () {
    return NET.sessionToken ? { authorization: 'Bearer ' + NET.sessionToken } : {};
  };

  async function computeAuthProofHex(sharedB64, { challengeId, code, deviceId, nonce }) {
    const raw = b64ToBuf(sharedB64);
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const msg = `cfw-auth-v1:${challengeId}:${code}:${deviceId || ''}:${nonce}`;
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
    return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function timedFetch(url, opts = {}, timeoutMs = 12000) {
    if (typeof AbortController !== 'function') return fetch(url, opts);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try { return await fetch(url, { ...opts, signal: controller.signal }); }
    finally { clearTimeout(timer); }
  }
  function notifyServerState() {
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) { }
  }

  async function ensureValidToken() {
    if (!NET.sessionToken || Date.now() > (NET.sessionExpiresAt || 0) - 60000) {
      await NET.authenticate(true).catch(() => null);
    }
  }

  let _authInFlight = null;
  let _authInFlightKey = '';
  NET.authenticate = async function (force = false) {
    NET.lastAuthStatus = 0;
    if (!API || !NET.me.code || !(window.cfw && window.cfw.crypto && window.cfw.crypto.shared)) return null;
    if (!force && NET.sessionToken && NET.sessionExpiresAt > Date.now() + 60000) return NET.sessionToken;
    const targetApi = API;
    const targetCode = NET.me.code;
    const key = targetApi + '|' + targetCode + '|' + (NET.me.deviceId || '');
    if (_authInFlight && _authInFlightKey === key) return _authInFlight;
    _authInFlightKey = key;
    const run = (async () => {
      const chRes = await timedFetch(targetApi + '/registry/auth/challenge', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: targetCode, deviceId: NET.me.deviceId || null })
      });
      NET.lastAuthStatus = chRes.status;
      const ch = await chRes.json().catch(() => null);
      if (!chRes.ok || !ch || !ch.ok) return null;
      const sharedB64 = await window.cfw.crypto.shared(ch.serverEphemPub);
      const proof = await computeAuthProofHex(sharedB64, {
        challengeId: ch.challengeId, code: ch.code, deviceId: NET.me.deviceId || '', nonce: ch.nonce
      });
      const vRes = await timedFetch(targetApi + '/registry/auth/verify', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: ch.code, challengeId: ch.challengeId, deviceId: NET.me.deviceId || null, proof })
      });
      NET.lastAuthStatus = vRes.status;
      const v = await vRes.json().catch(() => null);
      if (!vRes.ok || !v || !v.ok || !v.token) return null;
      if (API !== targetApi || NET.me.code !== targetCode) return null;
      NET.sessionToken = v.token;
      NET.sessionExpiresAt = Number(v.expiresAt) || (Date.now() + 10 * 60 * 60 * 1000);
      syncPqcKeyToServer(targetApi, targetCode, v.token).catch(() => null);
      return NET.sessionToken;
    })().finally(() => { if (_authInFlight === run) { _authInFlight = null; _authInFlightKey = ''; } });
    _authInFlight = run;
    return run;
  };
  const _pqcSyncedKeys = new Set();
  async function syncPqcKeyToServer(apiBase, code, token) {
    if (!apiBase || !code || !token || !(window.cfw && window.cfw.identity && window.cfw.identity.get)) return;
    const info = await window.cfw.identity.get().catch(() => null);
    const ek = info && info.pub && typeof info.pub.mlkem768 === 'string' ? info.pub.mlkem768.trim() : '';
    if (!ek || ek.length !== 1579) return;
    const syncKey = apiBase + '|' + code + '|' + ek.slice(0, 24);
    if (_pqcSyncedKeys.has(syncKey)) return;
    const res = await fetch(apiBase + '/registry/pqc-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ code, mlkem768: ek })
    }).catch(() => null);
    if (res && (res.ok || res.status === 404)) _pqcSyncedKeys.add(syncKey);
  }
  NET.uploadPrekeys = async function (code, publicBundle) {
    if (!API || !code || !publicBundle || !publicBundle.spk) return { ok: false, error: 'missing_prekeys' };
    await ensureValidToken();
    const res = await fetch(API + '/registry/prekeys', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify(Object.assign({ code }, publicBundle))
    }).catch(() => null);
    return res ? await res.json().catch(() => ({ ok: false })) : { ok: false, error: 'network_error' };
  };
  NET.fetchPeerPrekeys = async function (peerCode) {
    if (!API || !peerCode) return { ok: false, error: 'missing_code' };
    await ensureValidToken();
    const res = await fetch(API + '/registry/prekeys?code=' + encodeURIComponent(String(peerCode)), {
      method: 'GET',
      headers: NET.authHeaders()
    }).catch(() => null);
    return res ? await res.json().catch(() => ({ ok: false })) : { ok: false, error: 'network_error' };
  };

  /* ---------- WS（B7 信令 + B10 中继共用连接管理） ---------- */
  NET._watchedCodes = [];
  NET.watchPeers = function (codes) {
    const list = Array.from(new Set((Array.isArray(codes) ? codes : []).map(c => String(c || '').trim()).filter(Boolean)));
    NET._watchedCodes = list;
    if (NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN) {
      try { NET.relayWs.send(JSON.stringify({ t: 'watch', codes: list })); } catch (e) { }
    }
  };
  NET.queryPresence = async function (codes) {
    const list = Array.from(new Set((Array.isArray(codes) ? codes : []).map(c => String(c || '').trim()).filter(Boolean)));
    if (!API || !list.length) return { ok: true, online: {} };
    await ensureValidToken();
    const doPost = () => timedFetch(API + '/relay/presence', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ codes: list })
    }, 10000);
    let r = await doPost();
    if (r.status === 401) {
      await NET.authenticate(true).catch(() => null);
      r = await doPost();
    }
    if (r.status === 404) return { ok: false, unsupported: true, status: 404 };
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.ok === false) return { ok: false, status: r.status, error: (d && d.error) || ('HTTP ' + r.status) };
    return { ok: true, online: (d.online && typeof d.online === 'object') ? d.online : {} };
  };
  NET.resolvePeers = async function (peers) {
    const list = (Array.isArray(peers) ? peers : []).map(p => ({
      fp: String(p && p.fp || '').trim(),
      pubX25519: String(p && p.pubX25519 || '').trim()
    })).filter(p => p.fp && p.pubX25519).slice(0, 50);
    if (!API || !list.length) return { ok: true, peers: [] };
    await ensureValidToken();
    const doPost = () => timedFetch(API + '/registry/resolve-peers', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ peers: list })
    }, 10000);
    let r = await doPost();
    if (r.status === 401) {
      await NET.authenticate(true).catch(() => null);
      r = await doPost();
    }
    if (r.status === 404) return { ok: false, unsupported: true, status: 404 };
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || d.ok === false) return { ok: false, status: r.status };
    return { ok: true, peers: Array.isArray(d.peers) ? d.peers : [] };
  };
  const _muxSupport = {}; // normalizeApi(api) -> 'yes' | 'no' | undefined
  const WS_PING_INTERVAL_MS = 18000;
  const WS_STALE_PROBE_MS = 75000;
  const WS_PROBE_TIMEOUT_MS = 9000;
  const WS_CONNECTING_TIMEOUT_MS = 12000;
  let _hasDisconnectedSinceOpen = false;
  let _everOpenedAny = false;
  let _lastHiddenAt = 0;
  let _lastResumeHookAt = 0;
  let _lastResumeCallAt = 0;
  NET.setServerCapabilities = function (api, caps) {
    const key = normalizeApi(api);
    if (!key || !caps || typeof caps !== 'object') return;
    if (caps.muxWs === true) _muxSupport[key] = 'yes';
    else if (caps.muxWs === false) _muxSupport[key] = 'no';
  };
  function shouldUseMux(api) {
    const key = normalizeApi(api);
    return _muxSupport[key] !== 'no';
  }
  function uniqueActiveSockets() {
    return Array.from(new Set([NET.signalWs, NET.relayWs].filter(Boolean)));
  }
  function isCurrentSocket(kind, ws) {
    if (!ws) return false;
    return kind === 'mux' ? (NET.signalWs === ws || NET.relayWs === ws) : NET[kind === 'signal' ? 'signalWs' : 'relayWs'] === ws;
  }
  function assignSlotSocket(kind, ws) {
    if (kind === 'mux') {
      NET.muxMode = true;
      NET.signalWs = ws;
      NET.relayWs = ws;
    } else {
      NET.muxMode = false;
      NET[kind === 'signal' ? 'signalWs' : 'relayWs'] = ws;
    }
  }
  function clearWsTimers(ws) {
    try { ws && ws._cfwRetry && clearTimeout(ws._cfwRetry); } catch (e) { }
    try { ws && ws._cfwPing && clearInterval(ws._cfwPing); } catch (e) { }
    try { ws && ws._cfwProbeTimer && clearTimeout(ws._cfwProbeTimer); } catch (e) { }
    try { ws && ws._cfwResumeWatchdog && clearTimeout(ws._cfwResumeWatchdog); } catch (e) { }
    if (ws) {
      ws._cfwRetry = null;
      ws._cfwPing = null;
      ws._cfwProbeTimer = null;
      ws._cfwResumeWatchdog = null;
    }
  }
  function detachWs(ws) {
    if (!ws) return;
    clearWsTimers(ws);
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try { ws.close(); } catch (e) { }
  }
  function sendPullPending(ws, kind) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (kind !== 'signal' && kind !== 'mux') return;
    const frame = kind === 'mux' ? { _ch: 'signal', t: 'pull-pending' } : { t: 'pull-pending' };
    try { ws.send(JSON.stringify(frame)); } catch (e) { }
  }
  function wsConnect(kind, ondata, attempt = 0) {
    if (!API) return null;
    let curAttempt = attempt;
    const reqApiKey = normalizeApi(API);
    const deviceQuery = NET.me.deviceId ? '&deviceId=' + encodeURIComponent(NET.me.deviceId) : '';
    const tokenQuery = NET.sessionToken ? '&token=' + encodeURIComponent(NET.sessionToken) : '';
    const url = API.replace(/^http/, 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(NET.me.code) + deviceQuery + tokenQuery;
    const ws = new WebSocket(url);
    ws._openedAt = Date.now();
    ws._lastPongAt = Date.now();
    ws._everOpened = false;
    ws.onmessage = e => {
      ws._lastPongAt = Date.now();
      if (ws._cfwProbeTimer) {
        clearTimeout(ws._cfwProbeTimer);
        ws._cfwProbeTimer = null;
      }
      if (ws._cfwResumeWatchdog) {
        clearTimeout(ws._cfwResumeWatchdog);
        ws._cfwResumeWatchdog = null;
      }
      try {
        const m = JSON.parse(e.data);
        if (m && m.t === 'ping') {
          try { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"pong"}'); } catch (e2) { }
          return;
        }
        if (m && (m.t === 'pong' || m.t === 'hello')) return;
        if (m && m.from === '__server__') {
          const d = m.data || {};
          if (d.t === 'ping') {
            try { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"pong"}'); } catch (e2) { }
            return;
          }
          if (d.t === 'pong' || d.t === 'hello') return;
          if (d.t === 'presence' && d.code != null) {
            NET.hooks.onPresence && NET.hooks.onPresence(String(d.code), !!d.online);
            return;
          }
          if (d.t === 'presence-batch' && d.online && typeof d.online === 'object') {
            Object.entries(d.online).forEach(([c, on]) => {
              NET.hooks.onPresence && NET.hooks.onPresence(String(c), !!on);
            });
            return;
          }
          return;
        }
        route(m, { ws, api: reqApiKey });
      } catch (err) { }
    };
    ws.onopen = () => {
      if (!isCurrentSocket(kind, ws)) {
        detachWs(ws);
        return;
      }
      ws._everOpened = true;
      _everOpenedAny = true;
      if (kind === 'mux') _muxSupport[reqApiKey] = 'yes';
      curAttempt = 0;
      ws._lastPongAt = Date.now();
      clearInterval(ws._cfwPing);
      ws._cfwPing = setInterval(() => {
        if (!isCurrentSocket(kind, ws)) {
          clearWsTimers(ws);
          return;
        }
        if (ws.readyState !== WebSocket.OPEN) return;
        const idleMs = Date.now() - (ws._lastPongAt || 0);
        // 避免后台休眠/时钟抖动后直接误杀健康连接：先发 ping 探活，9 秒无响应才判定断链
        if (idleMs > WS_STALE_PROBE_MS) {
          if (!ws._cfwProbeTimer) {
            const beforeProbe = ws._lastPongAt || 0;
            try { ws.send('{"t":"ping"}'); } catch (e) { try { ws.close(); } catch (e2) { } return; }
            ws._cfwProbeTimer = setTimeout(() => {
              ws._cfwProbeTimer = null;
              if (!isCurrentSocket(kind, ws) || ws.readyState !== WebSocket.OPEN) return;
              if ((ws._lastPongAt || 0) <= beforeProbe) {
                try { ws.close(); } catch (e) { }
              }
            }, WS_PROBE_TIMEOUT_MS);
          }
          return;
        }
        try { ws.send('{"t":"ping"}'); } catch (e) { try { ws.close(); } catch (e2) { } }
      }, WS_PING_INTERVAL_MS);
      if ((kind === 'relay' || kind === 'mux') && Array.isArray(NET._watchedCodes) && NET._watchedCodes.length) {
        try { ws.send(JSON.stringify({ t: 'watch', codes: NET._watchedCodes })); } catch (e) { }
      }
      if (kind === 'signal' || kind === 'mux') {
        NET.refreshIceServers().catch(() => {});
        Object.keys(NET.peerCodes).forEach(fp => {
          if (!NET.isP2PAllowed(fp)) return;
          const cur = NET.peers[fp];
          if (cur && cur.dc && cur.dc.readyState === 'open') return;
          NET.connectPeer(fp);
        });
      }
      if ((kind === 'relay' || kind === 'mux') && _hasDisconnectedSinceOpen) {
        _hasDisconnectedSinceOpen = false;
        _lastResumeHookAt = Date.now();
        try { NET.hooks.onReconnect && NET.hooks.onReconnect({ mux: kind === 'mux', api: API }); } catch (e) { }
      }
      notifyServerState();
    };
    ws.onclose = (ev) => {
      clearWsTimers(ws);
      const isCurrent = isCurrentSocket(kind, ws);
      const closeCode = ev && ev.code;
      const closeReason = String((ev && ev.reason) || '');
      if (isCurrent && closeCode === 1008 && closeReason === 'device-revoked') {
        NET.started = false;
        NET.stopServerOnly();
        try { NET.hooks.onDeviceRevoked && NET.hooks.onDeviceRevoked({ api: reqApiKey, code: NET.me.code, deviceId: NET.me.deviceId }); } catch (e) { }
        return;
      }
      const isAuthReject = closeCode === 1008 && (closeReason === 'unauthorized' || closeReason === 'forbidden');
      if (isCurrent && isAuthReject && closeReason === 'unauthorized') {
        NET.sessionToken = null;
        NET.sessionExpiresAt = 0;
      }
      if (isCurrent && NET.started && kind === 'mux' && !ws._everOpened && !isAuthReject && _muxSupport[reqApiKey] !== 'yes' && (closeCode === 1006 || closeCode === 1008 || closeCode === 1002)) {
        _muxSupport[reqApiKey] = 'no';
        NET.muxMode = false;
        NET.signalWs = NET.relayWs = null;
        notifyServerState();
        NET.signalWs = wsConnect('signal', ondata, 0);
        NET.relayWs = wsConnect('relay', ondata, 0);
        return;
      }
      notifyServerState();
      if (!NET.started || !isCurrent) return;
      if (ws._everOpened && (kind === 'mux' || kind === 'relay')) {
        _hasDisconnectedSinceOpen = true;
      }
      let delay;
      if (closeReason === 'replaced') {
        const raw = Math.min(18000, 6000 * (2 ** Math.min(curAttempt, 2)));
        delay = Math.max(6000, Math.round(raw * (0.85 + Math.random() * 0.3)));
      } else if (curAttempt === 0) {
        delay = Math.round(250 + Math.random() * 130);
      } else {
        const base = document.visibilityState === 'hidden' ? 2500 : 1500;
        const raw = Math.min(15000, base * (2 ** Math.min(curAttempt - 1, 3)));
        delay = Math.round(raw * (0.75 + Math.random() * 0.5));
      }
      ws._cfwRetry = setTimeout(async () => {
        if (!NET.started || !isCurrentSocket(kind, ws)) return;
        await ensureValidToken();
        if (!NET.started || !isCurrentSocket(kind, ws)) return;
        if (kind === 'mux' && !shouldUseMux(API)) {
          NET.muxMode = false;
          NET.signalWs = wsConnect('signal', ondata, curAttempt + 1);
          NET.relayWs = wsConnect('relay', ondata, curAttempt + 1);
        } else {
          const nextWs = wsConnect(kind, ondata, curAttempt + 1);
          assignSlotSocket(kind, nextWs);
        }
      }, delay);
    };
    ws.onerror = () => { notifyServerState(); try { ws.close(); } catch (e) { } };
    return ws;
  }

  NET.init = function ({ code, fp, deviceId }) {
    NET.me = Object.assign({}, NET.me, { code, fp, deviceId: deviceId || NET.me.deviceId || null });
    if (!API || !code) {
      NET.started = false;
      NET.stopServerOnly();
      return;
    }
    NET.started = true;
    _hasDisconnectedSinceOpen = false;
    const previous = uniqueActiveSockets();
    NET.signalWs = NET.relayWs = null;
    previous.forEach(ws => detachWs(ws));
    ensureValidToken().finally(() => {
      if (!NET.started || NET.me.code !== code) return;
      if (shouldUseMux(API)) {
        const s = wsConnect('mux', route);
        assignSlotSocket('mux', s);
      } else {
        NET.muxMode = false;
        NET.signalWs = wsConnect('signal', route);
        NET.relayWs = wsConnect('relay', route);
      }
    });
  };
  NET.resume = function (reason = 'resume') {
    if (!NET.started || !NET.me.code || !API) return;
    const now = Date.now();
    const kinds = (NET.signalWs && NET.signalWs === NET.relayWs) || (!NET.signalWs && !NET.relayWs && shouldUseMux(API))
      ? ['mux']
      : ['signal', 'relay'];
    const anyDown = kinds.some(kind => {
      const ws = kind === 'mux' ? (NET.relayWs || NET.signalWs) : NET[kind === 'signal' ? 'signalWs' : 'relayWs'];
      return !ws || ws.readyState !== WebSocket.OPEN;
    });
    // 窗口 show + focus + visibilitychange 常在 300ms 内连续触发：全连接健康时轻量防抖，断链时立刻重连
    if (!anyDown && now - _lastResumeCallAt < 400) return;
    _lastResumeCallAt = now;
    const reconnectKind = async (kind, expectedWs) => {
      if (expectedWs) clearWsTimers(expectedWs);
      await ensureValidToken();
      if (!NET.started) return;
      if (expectedWs ? !isCurrentSocket(kind, expectedWs) : (kind === 'mux' ? (NET.signalWs || NET.relayWs) : NET[kind === 'signal' ? 'signalWs' : 'relayWs'])) return;
      if (expectedWs) detachWs(expectedWs);
      if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
      if (kind === 'mux' && !shouldUseMux(API)) {
        NET.muxMode = false;
        NET.signalWs = wsConnect('signal', route, 0);
        NET.relayWs = wsConnect('relay', route, 0);
      } else {
        const nextWs = wsConnect(kind, route, 0);
        assignSlotSocket(kind, nextWs);
      }
    };
    let allOpen = true;
    kinds.forEach(kind => {
      const ws = kind === 'mux' ? (NET.relayWs || NET.signalWs) : NET[kind === 'signal' ? 'signalWs' : 'relayWs'];
      if (!ws || [WebSocket.CLOSED, WebSocket.CLOSING].includes(ws.readyState)) {
        allOpen = false;
        reconnectKind(kind, ws);
      } else if (ws.readyState === WebSocket.CONNECTING) {
        allOpen = false;
        if (now - (ws._openedAt || 0) >= WS_CONNECTING_TIMEOUT_MS) {
          reconnectKind(kind, ws);
        }
      } else if (ws.readyState === WebSocket.OPEN) {
        const beforePong = ws._lastPongAt || 0;
        try { ws.send('{"t":"ping"}'); } catch (e) { allOpen = false; try { ws.close(); } catch (e2) { } reconnectKind(kind, ws); return; }
        if ((kind === 'relay' || kind === 'mux') && Array.isArray(NET._watchedCodes) && NET._watchedCodes.length) {
          try { ws.send(JSON.stringify({ t: 'watch', codes: NET._watchedCodes })); } catch (e) { }
        }
        sendPullPending(ws, kind);
        clearTimeout(ws._cfwResumeWatchdog);
        ws._cfwResumeWatchdog = setTimeout(() => {
          ws._cfwResumeWatchdog = null;
          if (!NET.started || !isCurrentSocket(kind, ws)) return;
          if ((ws._lastPongAt || 0) <= beforePong) {
            try { ws.close(); } catch (e) { }
            if (isCurrentSocket(kind, ws)) reconnectKind(kind, ws);
          }
        }, 8500);
      }
    });
    // 窗口从隐藏/休眠切回时即便 WS 未断开，也主动刷新好友在线态与本地待发/离线队列
    const returningFromBg = _lastHiddenAt > 0 || reason === 'power-resume' || reason === 'screen-unlock' || reason === 'tray-show' || reason === 'window-show' || reason === 'online';
    if (allOpen && returningFromBg && now - _lastResumeHookAt >= 4000) {
      _lastResumeHookAt = now;
      _lastHiddenAt = 0;
      try { NET.hooks.onReconnect && NET.hooks.onReconnect({ mux: NET.muxMode, api: API, reason }); } catch (e) { }
    }
    // 同步恢复后台挂起的次级云端工作区连接
    Object.values(NET.serverConns).forEach(conn => {
      if (conn && conn.started && typeof conn._resume === 'function') {
        try { conn._resume(); } catch (e) { }
      }
    });
    Object.keys(NET.peerCodes).forEach(fp => {
      if (NET.isP2PAllowed(fp)) NET.connectPeer(fp);
    });
  };
  NET.stopServerOnly = function () {
    uniqueActiveSockets().forEach(ws => detachWs(ws));
    NET.signalWs = NET.relayWs = null;
    NET.muxMode = false;
    NET.sessionToken = null;
    NET.sessionExpiresAt = 0;
    notifyServerState();
  };
  NET.switchServerTransport = function ({ api, code, fp, deviceId }) {
    // 切换云端服务器时仅重建云端 WS，绝不关闭已建立的本地 P2P 直连（NET.peers）
    NET.stopServerOnly();
    if (api) NET.setApi(api);
    if (code) NET.init({ code, fp: fp || NET.me.fp, deviceId: deviceId || NET.me.deviceId });
  };
  NET.connectCloudWorkspace = function (wsId, { api, code, deviceId } = {}) {
    if (!wsId || !api || !code) return null;
    NET.disconnectCloudWorkspace(wsId);
    const norm = normalizeApi(api);
    const conn = {
      wsId, api: norm, code: String(code), deviceId: deviceId || NET.me.deviceId || null,
      sessionToken: null, sessionExpiresAt: 0, signalWs: null, relayWs: null, started: true,
      _resume: null
    };
    NET.serverConns[wsId] = conn;
    const authenticateConn = async () => {
      if (window.cfw && window.cfw.crypto && window.cfw.crypto.shared) {
        try {
          const chRes = await timedFetch(conn.api + '/registry/auth/challenge', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ code: conn.code, deviceId: conn.deviceId })
          }, 10000);
          const ch = await chRes.json().catch(() => null);
          if (chRes.ok && ch && ch.ok) {
            const sharedB64 = await window.cfw.crypto.shared(ch.serverEphemPub);
            const proof = await computeAuthProofHex(sharedB64, { challengeId: ch.challengeId, code: ch.code, deviceId: conn.deviceId, nonce: ch.nonce });
            const vRes = await timedFetch(conn.api + '/registry/auth/verify', {
              method: 'POST', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ code: ch.code, challengeId: ch.challengeId, deviceId: conn.deviceId, proof })
            }, 10000);
            const v = await vRes.json().catch(() => null);
            if (vRes.ok && v && v.ok && v.token) {
              conn.sessionToken = v.token;
              conn.sessionExpiresAt = Number(v.expiresAt) || (Date.now() + 10 * 60 * 60 * 1000);
            }
          }
        } catch (e) { }
      }
    };
    const openWs = (kind, attempt = 0) => {
      const slot = kind === 'signal' ? 'signalWs' : 'relayWs';
      const dev = conn.deviceId ? '&deviceId=' + encodeURIComponent(conn.deviceId) : '';
      const tok = conn.sessionToken ? '&token=' + encodeURIComponent(conn.sessionToken) : '';
      const ws = new WebSocket(conn.api.replace(/^http/, 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(conn.code) + dev + tok);
      ws._lastPongAt = Date.now();
      ws.onopen = () => {
        if (!conn.started || conn[slot] !== ws) { detachWs(ws); return; }
        ws._lastPongAt = Date.now();
        clearInterval(ws._cfwPing);
        ws._cfwPing = setInterval(() => {
          if (!conn.started || conn[slot] !== ws) { clearWsTimers(ws); return; }
          if (ws.readyState !== WebSocket.OPEN) return;
          try { ws.send('{"t":"ping"}'); } catch (e) { try { ws.close(); } catch (e2) { } }
        }, 20000);
      };
      ws.onmessage = e => {
        ws._lastPongAt = Date.now();
        try {
          const m = JSON.parse(e.data);
          if (m && (m.t === 'ping' || (m.from === '__server__' && m.data && m.data.t === 'ping'))) {
            try { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"pong"}'); } catch (e2) { }
            return;
          }
          if (m.from === '__server__') return;
          m._wsId = wsId;
          route(m, { ws, api: conn.api });
        } catch (err) { }
      };
      ws.onclose = () => {
        clearWsTimers(ws);
        if (!conn.started || NET.serverConns[wsId] !== conn || conn[slot] !== ws) return;
        const delay = Math.min(15000, 1500 * (2 ** Math.min(attempt, 3)));
        ws._cfwRetry = setTimeout(async () => {
          if (!conn.started || NET.serverConns[wsId] !== conn || conn[slot] !== ws) return;
          if (!conn.sessionToken || Date.now() > (conn.sessionExpiresAt || 0) - 60000) await authenticateConn();
          if (!conn.started || NET.serverConns[wsId] !== conn || conn[slot] !== ws) return;
          conn[slot] = openWs(kind, attempt + 1);
        }, delay);
      };
      ws.onerror = () => { try { ws.close(); } catch (e) { } };
      return ws;
    };
    conn._resume = () => {
      if (!conn.started || NET.serverConns[wsId] !== conn) return;
      ['signal', 'relay'].forEach(kind => {
        const slot = kind === 'signal' ? 'signalWs' : 'relayWs';
        const cur = conn[slot];
        if (!cur || cur.readyState === WebSocket.CLOSED || cur.readyState === WebSocket.CLOSING) {
          if (cur) detachWs(cur);
          conn[slot] = openWs(kind, 0);
        } else if (cur.readyState === WebSocket.OPEN) {
          try { cur.send('{"t":"ping"}'); } catch (e) { }
          if (kind === 'signal') sendPullPending(cur, 'signal');
        }
      });
    };
    authenticateConn().then(() => {
      if (!conn.started || NET.serverConns[wsId] !== conn) return;
      conn.signalWs = openWs('signal', 0);
      conn.relayWs = openWs('relay', 0);
    });
    return conn;
  };
  NET.disconnectCloudWorkspace = function (wsId) {
    const conn = NET.serverConns[wsId];
    if (!conn) return;
    conn.started = false;
    Array.from(new Set([conn.signalWs, conn.relayWs].filter(Boolean))).forEach(ws => detachWs(ws));
    delete NET.serverConns[wsId];
  };
  NET.listCloudConnections = function () {
    return Object.values(NET.serverConns).map(c => ({
      wsId: c.wsId, api: c.api, code: c.code,
      authenticated: !!c.sessionToken,
      signalOpen: !!(c.signalWs && c.signalWs.readyState === 1),
      relayOpen: !!(c.relayWs && c.relayWs.readyState === 1)
    }));
  };
  NET.stop = function () {
    NET.started = false;
    NET.stopServerOnly();
    Object.keys(NET.serverConns).forEach(wsId => NET.disconnectCloudWorkspace(wsId));
    Object.keys(NET.peers).forEach(fp => teardownPeerPC(fp, false));
    NET.peers = {};
  };

  NET.knownOwnDevices = new Set();
  NET.isP2PAllowed = function (fp) {
    if (!fp) return false;
    if (NET.peerAllowP2P[fp] === true) return true;
    const s = String(fp);
    return s.startsWith('self:') && NET.knownOwnDevices.has(s.slice(5));
  };
  NET.clearPeers = function () {
    Object.keys(NET.peers).forEach(fp => teardownPeerPC(fp, false));
    NET.peers = {}; NET.peerCodes = {}; NET.peerDeviceIds = {}; NET.peerPubs = {}; NET.cloudPeerPubs = {}; NET.peerAllowP2P = {}; NET.keys = {};
    NET.knownOwnDevices.clear();
  };
  NET.registerCloudPeerPub = function (fp, { code, pub, name } = {}) {
    if (!fp) return;
    const cur = NET.cloudPeerPubs[fp] || {};
    const nextPub = pub || cur.pub || null;
    const prevKey = typeof cur.pub === 'string' ? cur.pub : (cur.pub && cur.pub.x25519);
    const nextKey = typeof nextPub === 'string' ? nextPub : (nextPub && nextPub.x25519);
    NET.cloudPeerPubs[fp] = {
      code: code || cur.code || null,
      pub: nextPub,
      name: name || cur.name || null
    };
    // 隐私硬边界：云端公钥只读表绝不触碰 NET.peerAllowP2P！
    if (prevKey && nextKey && prevKey !== nextKey) {
      delete NET.keys[fp];
    }
  };
  NET.registerPeer = function (fp, { code, pub, name, deviceId, allowP2P }) {
    if (code) NET.peerCodes[fp] = code;
    if (deviceId) NET.peerDeviceIds[fp] = deviceId;
    if (pub) NET.peerPubs[fp] = pub;
    if (name) NET.peerNames[fp] = name;
    if (String(fp || '').startsWith('self:')) {
      NET.knownOwnDevices.add(String(fp).slice(5));
      if (allowP2P === undefined) NET.peerAllowP2P[fp] = true;
    }
    if (typeof allowP2P === 'boolean') NET.peerAllowP2P[fp] = allowP2P;
    delete NET.keys[fp]; // 公钥变更时重派生
  };
  NET.setPeerP2PAllowed = function (fp, allowed) {
    NET.peerAllowP2P[fp] = !!allowed;
    if (!allowed && NET.peers[fp]) {
      teardownPeerPC(fp, false);
      NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
    }
  };

  NET.ackSignal = function (sigId, wsOverride) {
    const ids = Array.isArray(sigId)
      ? sigId.map(x => String(x || '').trim()).filter(Boolean)
      : (sigId ? [String(sigId).trim()].filter(Boolean) : []);
    if (!ids.length) return false;
    const ws = wsOverride || NET.signalWs || (NET.muxMode ? NET.relayWs : null);
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    const isMux = !!(NET.muxMode && ws === NET.signalWs && ws === NET.relayWs);
    const frame = isMux ? { _ch: 'signal', t: 'signal-ack', ids } : { t: 'signal-ack', ids };
    try {
      ws.send(JSON.stringify(frame));
      return true;
    } catch (e) {
      return false;
    }
  };

  async function signalSend(toFp, data, opts = {}) {
    const to = (opts && opts.toCode) || NET.peerCodes[toFp] || (NET.cloudPeerPubs[toFp] && NET.cloudPeerPubs[toFp].code);
    if (!to) throw new Error('缺少对方路由号（路由不可达）');
    const targetApi = (opts && opts.api) ? normalizeApi(opts.api) : API;
    if (!targetApi) throw new Error('尚未配置服务器地址');
    await ensureValidToken();
    const doPost = () => timedFetch(targetApi + '/signal/send', {
      method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[toFp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data })
    }, 10000);
    let r = await doPost();
    if (r.status === 401) {
      await NET.authenticate(true).catch(() => null);
      r = await doPost();
    }
    if (!r.ok) throw new Error('信令发送失败（HTTP ' + r.status + '）');
    const result = await r.json().catch(() => null);
    return {
      ok: !!(result && result.ok !== false),
      delivered: !!(result && result.delivered === true),
      status: r.status
    };
  }
  NET.signalSend = signalSend;

  // 可靠加密控制信道：经 X25519/AES-GCM 端到端加密后走 SignalDO (keepOffline=true)，服务端零明文、离线可暂存送达
  NET.sendControl = async function (fp, payload, opts = {}) {
    const normOpts = Object.assign({}, opts || {}, { toCode: (opts && (opts.toCode || opts.code)) || undefined });
    const env = await encryptFor(fp, payload, normOpts.pub);
    return signalSend(fp, { t: 'ctl', env }, normOpts);
  };

  // ICE 候选通常会在一次握手中产生多条；合并成一个信令请求，避免候选风暴占用 Worker 配额。
  function queueIceCandidate(fp, candidate) {
    const p = NET.peers[fp] || (NET.peers[fp] = {});
    (p.iceQueue || (p.iceQueue = [])).push(candidate);
    if (p.iceTimer) return;
    p.iceTimer = setTimeout(() => {
      p.iceTimer = null;
      if (!NET.started) return;
      const batch = (p.iceQueue || []).splice(0);
      if (batch.length) signalSend(fp, { t: 'ice-batch', c: batch }).catch(() => { });
    }, 120);
  }

  /* ---------- 分发 ---------- */
  function routePeerKey(from, fromDeviceId) {
    if (from === NET.me.fp && fromDeviceId && fromDeviceId !== NET.me.deviceId) {
      if (NET.knownOwnDevices) NET.knownOwnDevices.add(String(fromDeviceId));
      return 'self:' + fromDeviceId;
    }
    return from;
  }
  function route(m, meta = {}) {
    if (!m || typeof m !== 'object') return;
    const fp = routePeerKey(m.from, m.fromDeviceId), d = m.data || {};
    const sigId = m._sigId || d._sigId || null;
    const frameApi = (meta && meta.api) || API;
    const frameWs = (meta && meta.ws) || null;
    if (d.t === 'friend-add') {
      if (NET.hooks.onFriendAdd) {
        Promise.resolve(NET.hooks.onFriendAdd(fp, d.from, { sigId, api: frameApi, ws: frameWs })).catch(() => { });
      }
      return;
    }
    if (d.t === 'ctl') { handleSignal(fp, d, { sigId, api: frameApi, ws: frameWs }); return; }
    if (d.t === 'relay') { handleEnvelope(fp, d.env, 'relay'); return; }
    if (d.t === 'call-enc') {
      // [P0] 通话信令端到端加密：服务端只见密文，无法窥探/篡改 SDP 与 ICE
      if (NET.isP2PAllowed(fp)) handleCallEnvelope(fp, d);
      return;
    }
    if (d.t && String(d.t).startsWith('call-')) {
      // 过渡兼容：旧客户端仍以明文 call-* 信令（新客户端一律走 call-enc）
      if (!NET.isP2PAllowed(fp)) return;
      NET.hooks.onCallSignal && NET.hooks.onCallSignal(fp, d);
      return;
    }
    if (d.t === 'sdp' || d.t === 'sdp-a' || d.t === 'ice' || d.t === 'ice-batch' || d.t === 'p2p-ready') {
      handleSignal(fp, d, { sigId, api: frameApi, ws: frameWs });
      return;
    }
    if (d.t === 'space') { NET.hooks.onSpace && NET.hooks.onSpace(fp, d.space); return; }
    if (d.t === 'space-req') { NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp); return; }
    if (d.t === 'msg' || d.t === 'read' || d.t === 'delivered' || d.t === 'typing') { handleEnvelope(fp, d, 'direct'); return; }
  }
  NET.canP2PCall = function (fp) {
    return NET.isP2PAllowed(fp);
  };
  NET.sendCallSignal = function (fp, data) {
    if (!NET.canP2PCall(fp)) return Promise.reject(new Error('仅本地信任好友与自有设备支持 P2P 音视频通话'));
    if (!data || typeof data !== 'object' || !data.t) return Promise.reject(new Error('通话信令无效'));
    const callId = data.callId == null ? '' : String(data.callId);
    // SDP/ICE 全程走 X25519+AES-256-GCM，AAD 绑定 callId，防服务端窥探或替换 DTLS 指纹/候选
    return encryptFor(fp, data, null, { k: 'call', m: callId }).then(env => signalSend(fp, { t: 'call-enc', callId: callId || null, env }));
  };
  function handleCallEnvelope(fp, d) {
    const env = d && d.env;
    const expectCallId = String((d && d.callId) || '');
    if (!expectCallId || expectCallId.length > 128) return;
    if (!env || typeof env.iv !== 'string' || typeof env.ct !== 'string' || env.iv.length > 256 || env.ct.length > MAX_ENVELOPE_CHARS) return;
    decryptFrom(fp, env).then(obj => {
      if (!obj || typeof obj !== 'object') return;
      if (env.k !== 'call' || String(obj.callId == null ? '' : obj.callId) !== expectCallId) {
        console.warn('[net] call signal dropped: callId mismatch', fp && String(fp).slice(0, 8));
        return;
      }
      NET.hooks.onCallSignal && NET.hooks.onCallSignal(fp, obj);
    }).catch(err => console.warn('[net] call signal dropped: decrypt', fp && String(fp).slice(0, 8), err && err.message));
  }

  /* ---------- E2E 加密（B9） ---------- */
  function b64ToBuf(b) { const s = b.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function bufToB64(u) { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }

  /* ── [P0] AAD 绑定 + 防重放 ───────────────────────────────
     密文信封明文携带 { aad:1, k:'dm'|'pkt'|'call', f, t, m?, s?, n? }（仅路由指纹/会话标识，绝无正文）。
     收发双方用同一模板重建 AAD 交给 AES-GCM：服务器无法反射、搬移、篡改收发方或 mid/ts。
     历史客户端信封无 aad 字段 → 按 legacy 无 AAD 解密（过渡兼容，全网升级后可收紧强制）。 */
  // AAD/时间戳/防重放唯一真源：shared/e2ee-envelope.js（index.html 先于 net.js 加载）。
  // 历史回归沙箱未加载共享脚本时使用下方等价兜底，保证 net.js 单文件仍可独立自测。
  const E2E_LIB = (typeof window !== 'undefined' && window.CFWE2EEEnvelope) || null;
  function createE2eFallback() {
    const VERSION = 1;
    const REPLAY_TTL_MS = 10 * 60 * 1000;
    const REPLAY_MAX = 1024;
    const TS_PAST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
    const TS_FUTURE_SKEW_MS = 15 * 60 * 1000;
    const routeFp = (fp, meFp) => String(fp || '').startsWith('self:') ? String(meFp || '') : String(fp || '');
    return {
      VERSION,
      REPLAY_TTL_MS,
      REPLAY_MAX,
      TS_PAST_WINDOW_MS,
      TS_FUTURE_SKEW_MS,
      routeFp,
      buildHeader({ fp, meFp, obj, ctx } = {}) {
        const from = String(meFp || ''), to = routeFp(fp, meFp);
        if (!from || !to) return null;
        if (ctx && ctx.k === 'call') return { aad: VERSION, k: 'call', f: from, t: to, m: String(ctx.m == null ? '' : ctx.m) };
        if (obj && obj.id != null && obj.ts != null && Number.isFinite(Number(obj.ts))) return { aad: VERSION, k: 'dm', f: from, t: to, m: String(obj.id), s: Number(obj.ts) };
        return { aad: VERSION, k: 'pkt', f: from, t: to, n: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
      },
      headerOf(env) {
        if (!env || env.aad == null) return null;
        if (env.aad !== VERSION) throw new Error('未知的 E2E AAD 版本');
        const k = String(env.k || ''), f = String(env.f || ''), t = String(env.t || '');
        if (!['pkt', 'dm', 'call'].includes(k)) throw new Error('E2E AAD 类型无效');
        if (!f || !t || f.length > 256 || t.length > 256) throw new Error('E2E AAD 路由指纹无效');
        const h = { aad: VERSION, k, f, t };
        if (k === 'pkt') {
          h.n = String(env.n || '');
          if (!h.n || h.n.length > 64) throw new Error('E2E AAD nonce 无效');
        } else {
          h.m = String(env.m || '');
          if (!h.m || h.m.length > 128) throw new Error('E2E AAD 会话标识无效');
          if (k === 'dm') {
            h.s = Number(env.s);
            if (!Number.isFinite(h.s)) throw new Error('E2E AAD 时间戳无效');
          }
        }
        return h;
      },
      aadText(h) {
        if (h.k === 'dm') return 'cfw-dm-v1:' + h.f + ':' + h.t + ':' + h.m + ':' + h.s;
        if (h.k === 'call') return 'cfw-call-v1:' + h.f + ':' + h.t + ':' + h.m;
        return 'cfw-pkt-v1:' + h.f + ':' + h.t + ':' + h.n;
      },
      aadBytes(h) { return new TextEncoder().encode(this.aadText(h)); },
      verifyHeader(h, { fp, meFp, now } = {}) {
        if (!h) return true;
        if (h.f !== routeFp(fp, meFp)) throw new Error('E2E AAD 发送方不匹配（疑似反射攻击）');
        if (h.t !== String(meFp || '')) throw new Error('E2E AAD 接收方不匹配');
        if (h.k === 'dm') {
          const at = now == null ? Date.now() : Number(now);
          if (h.s > at + TS_FUTURE_SKEW_MS) throw new Error('E2E 消息时间戳异常（未来时间）');
          if (h.s < at - TS_PAST_WINDOW_MS) throw new Error('E2E 消息时间戳超出防重放窗口');
        }
        return true;
      },
      createReplayCache() {
        const seen = new Map();
        return {
          note(fp, iv) {
            const key = String(fp || '') + '|' + String(iv || ''), now = Date.now();
            for (const [k, at] of seen) {
              if (now - at <= REPLAY_TTL_MS) break;
              seen.delete(k);
            }
            if (seen.has(key)) return false;
            seen.set(key, now);
            while (seen.size > REPLAY_MAX) seen.delete(seen.keys().next().value);
            return true;
          },
          clear() { seen.clear(); }
        };
      }
    };
  }
  const E2E = E2E_LIB || createE2eFallback();
  const _e2eReplay = E2E.createReplayCache();

  function extractPeerKeys(fp, explicitPub) {
    const isSelfPeer = String(fp || '').startsWith('self:') || (NET.me && NET.me.fp && fp === NET.me.fp);
    const selfPubFallback = isSelfPeer ? ((NET.me && NET.me.pub) || (typeof window !== 'undefined' && window.__myPub) || null) : null;
    const registered = explicitPub || NET.peerPubs[fp] || (NET.cloudPeerPubs[fp] && NET.cloudPeerPubs[fp].pub) || selfPubFallback;
    if (typeof registered === 'string') return { x25519: registered, mlkem768: null };
    if (!registered || typeof registered !== 'object') return { x25519: null, mlkem768: null };
    const x = registered.x25519 || (registered.pub && (typeof registered.pub === 'string' ? registered.pub : registered.pub.x25519)) || null;
    const pq = registered.mlkem768 || (registered.pub && typeof registered.pub === 'object' ? registered.pub.mlkem768 : null) || null;
    return {
      x25519: typeof x === 'string' && x.trim() ? x.trim() : null,
      mlkem768: typeof pq === 'string' && pq.trim().length === 1579 ? pq.trim() : null
    };
  }
  NET.pqcInfo = { suite: 'X25519+ML-KEM-768', standard: 'FIPS-203' };
  NET.isPeerPqcReady = function (fp, explicitPub) {
    if (!fp || String(fp).startsWith('self:')) return false;
    return !!extractPeerKeys(fp, explicitPub).mlkem768;
  };
  async function keyFor(fp, explicitPub) {
    if (!explicitPub && NET.keys[fp]) return NET.keys[fp];
    const { x25519: pub } = extractPeerKeys(fp, explicitPub);
    if (!pub) throw new Error('缺少对方 X25519 公钥');
    const raw = await window.cfw.crypto.shared(pub); // 主进程 ECDH+SHA256 → 32B
    const k = await crypto.subtle.importKey('raw', b64ToBuf(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (!explicitPub) NET.keys[fp] = k;
    return k;
  }
  async function encryptFor(fp, obj, explicitPub, aadCtx) {
    const peerKeys = extractPeerKeys(fp, explicitPub);
    const useHybrid = !String(fp || '').startsWith('self:')
      && !!peerKeys.x25519
      && !!peerKeys.mlkem768
      && !!(window.cfw && window.cfw.crypto && typeof window.cfw.crypto.sharedHybridEncaps === 'function');
    let k, pqCt = '';
    if (useHybrid) {
      const hybrid = await window.cfw.crypto.sharedHybridEncaps(peerKeys.x25519, peerKeys.mlkem768);
      k = await crypto.subtle.importKey('raw', b64ToBuf(hybrid.keyB64), 'AES-GCM', false, ['encrypt']);
      pqCt = hybrid.pqCtB64url;
    } else {
      k = await keyFor(fp, explicitPub);
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const header = E2E.buildHeader({ fp, meFp: NET.me.fp, obj, ctx: aadCtx, pq: pqCt || undefined });
    const params = { name: 'AES-GCM', iv };
    if (header) params.additionalData = E2E.aadBytes(header);
    const ct = await crypto.subtle.encrypt(params, k, new TextEncoder().encode(JSON.stringify(obj)));
    return Object.assign(header || {}, { iv: bufToB64(iv), ct: bufToB64(new Uint8Array(ct)) });
  }
  async function decryptFrom(fp, env) {
    const header = E2E.headerOf(env);
    if (header) E2E.verifyHeader(header, { fp, meFp: NET.me.fp });
    let k;
    if (header && header.aad === 2 && header.pq) {
      const { x25519: pub } = extractPeerKeys(fp);
      if (!pub) throw new Error('缺少对方 X25519 公钥');
      if (!(window.cfw && window.cfw.crypto && typeof window.cfw.crypto.sharedHybridDecaps === 'function')) {
        throw new Error('当前环境缺少混合后量子解封装能力');
      }
      const keyB64 = await window.cfw.crypto.sharedHybridDecaps(pub, header.pq);
      k = await crypto.subtle.importKey('raw', b64ToBuf(keyB64), 'AES-GCM', false, ['decrypt']);
    } else {
      k = await keyFor(fp);
    }
    const params = { name: 'AES-GCM', iv: b64ToBuf(env.iv) };
    if (header) params.additionalData = E2E.aadBytes(header);
    const pt = await crypto.subtle.decrypt(params, k, b64ToBuf(env.ct));
    if (header && !_e2eReplay.note(fp, String(env.iv))) {
      const replayError = new Error('E2E 重放包已拒绝');
      replayError.code = 'E2E_REPLAY';
      throw replayError;
    }
    return JSON.parse(new TextDecoder().decode(pt));
  }
  // 回归测试/排障用的最小加密钩子（不暴露任何私钥派生入口）
  NET._e2e = { encryptFor, decryptFrom, headerOf: E2E.headerOf, aadText: E2E.aadText, lib: E2E_LIB ? 'shared' : 'fallback' };

  /* ---------- WebRTC 直连（B8） ---------- */
  NET.iceServers = DEFAULT_ICE_SERVERS.slice();
  NET.getRtcConfig = function () {
    const list = Array.isArray(NET.iceServers) && NET.iceServers.length ? NET.iceServers : DEFAULT_ICE_SERVERS;
    return { iceServers: list.map(s => Object.assign({}, s)), iceCandidatePoolSize: 2 };
  };
  NET.refreshIceServers = async function (force = false) {
    if (!API || !NET.me.code) return NET.iceServers;
    const now = Date.now();
    if (!force && _iceApi === API && _iceFetchedAt && now - _iceFetchedAt < 30 * 60 * 1000) return NET.iceServers;
    if (_iceInFlight) return _iceInFlight;
    const reqApi = API;
    const run = (async () => {
      try {
        await ensureValidToken();
        const doGet = () => timedFetch(reqApi + '/relay/ice', {
          method: 'GET',
          headers: NET.authHeaders()
        }, 8000);
        let r = await doGet();
        if (r.status === 401) {
          await NET.authenticate(true).catch(() => null);
          r = await doGet();
        }
        if (r.ok) {
          const d = await r.json().catch(() => null);
          if (d && d.ok && Array.isArray(d.iceServers) && d.iceServers.length && API === reqApi) {
            NET.iceServers = d.iceServers;
            _iceFetchedAt = Date.now();
            _iceApi = reqApi;
          }
        }
      } catch (e) { }
      return NET.iceServers;
    })().finally(() => { if (_iceInFlight === run) _iceInFlight = null; });
    _iceInFlight = run;
    return run;
  };

  function clearDcPing(p) {
    if (!p || !p.dcPingTimer) return;
    clearTimeout(p.dcPingTimer);
    p.dcPingTimer = null;
  }
  function teardownPeerPC(fp, emitOffline = false) {
    const p = NET.peers[fp];
    if (!p) return;
    clearTimeout(p.offerRetry);
    clearTimeout(p.iceTimer);
    clearTimeout(p.connectTimer);
    clearTimeout(p.disconnectTimer);
    clearDcPing(p);
    try { p.dc && p.dc.close(); } catch (e) { }
    try { p.pc && p.pc.close(); } catch (e) { }
    delete NET.peers[fp];
    if (emitOffline) {
      const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
      if (relayOpen) NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
      else NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline');
    }
  }
  NET.teardownPeerPC = teardownPeerPC;

  function wireDC(fp, dc) {
    const p = (NET.peers[fp] = NET.peers[fp] || {});
    clearDcPing(p);
    p.dc = dc;
    p._dcLastActivityAt = Date.now();
    p._dcLastPingSentAt = Date.now();
    const scheduleDcPing = () => {
      clearDcPing(p);
      p.dcPingTimer = setTimeout(() => {
        p.dcPingTimer = null;
        if (NET.peers[fp] !== p || p.dc !== dc || dc.readyState !== 'open') return;
        const now = Date.now();
        if (now - (p._dcLastActivityAt || 0) > 35000) {
          console.warn('[net] stale DC silence >35s, tearing down', fp && String(fp).slice(0, 8));
          teardownPeerPC(fp, true);
          return;
        }
        if (now - (p._dcLastPingSentAt || 0) >= 12000) {
          p._dcLastPingSentAt = now;
          encryptFor(fp, { t: 'dc-ping', ts: now })
            .then(env => {
              if (NET.peers[fp] !== p || p.dc !== dc || dc.readyState !== 'open') return;
              try {
                dc.send(JSON.stringify(env));
              } catch (err) {
                teardownPeerPC(fp, true);
              }
            })
            .catch(() => { });
        }
        scheduleDcPing();
      }, 5000);
    };
    dc.onopen = () => {
      if (NET.peers[fp] !== p || p.dc !== dc) return;
      clearTimeout(p.connectTimer); p.connectTimer = null;
      clearTimeout(p.disconnectTimer); p.disconnectTimer = null;
      p.status = 'direct';
      p._dcLastActivityAt = Date.now();
      p._dcLastPingSentAt = Date.now();
      scheduleDcPing();
      NET.hooks.onStatus && NET.hooks.onStatus(fp, 'direct');
    };
    dc.onmessage = e => {
      p._dcLastActivityAt = Date.now();
      try {
        const parsed = JSON.parse(e.data);
        if (parsed && parsed.t === 'dc-ping') {
          try { if (dc.readyState === 'open') dc.send(JSON.stringify({ t: 'dc-pong', ts: parsed.ts || Date.now() })); } catch (err) { }
          return;
        }
        if (parsed && parsed.t === 'dc-pong') return;
        handleEnvelope(fp, parsed, 'direct');
      } catch (err) { }
    };
    dc.onclose = () => {
      clearDcPing(p);
      if (NET.peers[fp] === p) {
        const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
        p.status = relayOpen ? 'relay' : 'offline';
        NET.hooks.onStatus && NET.hooks.onStatus(fp, p.status);
      }
    };
  }
  function triggerPeerIceRestart(fp, p) {
    if (!p || !p.pc || !NET.started) return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    if (!isP2POfferer(fp)) {
      sendP2PReadyDebounced(fp);
      return;
    }
    try {
      if (p.pc.signalingState !== 'stable') return;
      p.pc.createOffer({ iceRestart: true })
        .then(o => p.pc.setLocalDescription(o))
        .then(() => signalSend(fp, { t: 'sdp', s: p.pc.localDescription, iceRestart: true }))
        .catch(() => { });
    } catch (e) { }
  }
  function ensurePC(fp) {
    let p = NET.peers[fp];
    if (p && p.pc && !['closed', 'failed'].includes(p.pc.connectionState)) return p;
    const pc = new RTCPeerConnection(NET.getRtcConfig());
    pc.onicecandidate = e => { if (e.candidate) queueIceCandidate(fp, e.candidate.toJSON ? e.candidate.toJSON() : e.candidate); };
    pc.ondatachannel = e => wireDC(fp, e.channel);
    p = NET.peers[fp] = NET.peers[fp] || {};
    p.pc = pc; p.pendingIce = []; p.status = 'connecting'; p.createdAt = Date.now();
    clearTimeout(p.connectTimer);
    p.connectTimer = setTimeout(() => {
      if (NET.peers[fp] !== p || p.pc !== pc) return;
      if (!p.dc || p.dc.readyState !== 'open') teardownPeerPC(fp, true);
    }, 18000);
    const onState = () => {
      if (NET.peers[fp] !== p || p.pc !== pc) return;
      const cs = pc.connectionState;
      const ics = pc.iceConnectionState;
      if (cs === 'connected' || ics === 'connected' || ics === 'completed') {
        clearTimeout(p.disconnectTimer); p.disconnectTimer = null;
        return;
      }
      if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
        teardownPeerPC(fp, true);
        return;
      }
      if (cs === 'disconnected' || ics === 'disconnected') {
        if (!p.disconnectTimer) {
          triggerPeerIceRestart(fp, p);
          p.disconnectTimer = setTimeout(() => {
            if (NET.peers[fp] !== p || p.pc !== pc) return;
            if (['disconnected', 'failed', 'closed'].includes(pc.connectionState) || ['disconnected', 'failed', 'closed'].includes(pc.iceConnectionState)) {
              teardownPeerPC(fp, true);
            }
          }, 10000);
        }
      }
    };
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'connecting');
    return p;
  }
  const p2pReadySentAt = {};
  const p2pReadyHandledAt = {};
  function isP2POfferer(fp) {
    const remoteDeviceId = NET.peerDeviceIds[fp];
    if (remoteDeviceId && NET.me.deviceId) return String(NET.me.deviceId) < String(remoteDeviceId);
    return String(NET.me.fp || '') < String(fp || '');
  }
  function sendP2PReadyDebounced(fp) {
    if (!NET.started || !NET.peerCodes[fp]) return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (now - (p2pReadySentAt[fp] || 0) < 1200) return;
    p2pReadySentAt[fp] = now;
    signalSend(fp, { t: 'p2p-ready' }).catch(() => { });
  }
  NET.connectPeer = function (fp, opts = {}) {
    // 隐私硬边界（2026-11-27 裁决）：仅已升入本地账户的信任好友与已登记自有设备允许建立 P2P 直连；
    // 云端账户联系人及未登记伪造 self: 严格禁 P2P（不创建 RTCPeerConnection、不收集 ICE），只走服务器加密中继防暴露真实 IP。
    if (!NET.isP2PAllowed(fp)) {
      return;
    }
    if (!NET.started || !NET.peerCodes[fp]) return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    // 与移动端保持确定性的单向发起规则，避免双方同时 createOffer 造成 glare；
    // 应答侧不主动发 offer，而是防抖通知对端 p2p-ready 请发起侧建链。
    if (!opts || !opts.forceOffer) {
      if (!isP2POfferer(fp)) {
        const cur = NET.peers[fp];
        const freshAnswerer = cur && cur.pc && cur.pc.remoteDescription && (Date.now() - (cur.createdAt || 0) < 4000);
        if (!(cur && cur.dc && cur.dc.readyState === 'open') && !freshAnswerer) {
          sendP2PReadyDebounced(fp);
        }
        return;
      }
    }
    const p = ensurePC(fp);
    if (p.dc && (p.dc.readyState === 'open' || p.dc.readyState === 'connecting')) return;
    const dc = p.pc.createDataChannel('cfw', { ordered: true });
    wireDC(fp, dc);
    p.pc.createOffer().then(o => p.pc.setLocalDescription(o))
      .then(() => {
        const offer = { t: 'sdp', s: p.pc.localDescription };
        p.offer = offer;
        return signalSend(fp, offer).then(() => {
          clearTimeout(p.offerRetry);
          p.offerRetry = setTimeout(() => {
            if (NET.started && p.pc.signalingState === 'have-local-offer' && !p.pc.remoteDescription) signalSend(fp, offer).catch(() => { });
          }, 3500);
        });
      })
      .catch(err => NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline', err));
  };
  const _sigChains = {};
  const _ctlChains = {};
  function enqueueSignal(fp, task) {
    const prev = _sigChains[fp] || Promise.resolve();
    const next = prev.then(task, task);
    const tail = next.then(() => undefined, () => undefined);
    _sigChains[fp] = tail;
    if (NET.peers[fp]) NET.peers[fp]._sigChain = tail;
    return next;
  }
  function enqueueCtl(fp, task) {
    const prev = _ctlChains[fp] || Promise.resolve();
    const next = prev.then(task, task);
    _ctlChains[fp] = next.then(() => undefined, () => undefined);
    return next;
  }
  function handleSignal(fp, d, meta = {}) {
    if (!d || typeof d !== 'object') return;
    // 加密控制帧（ctl）：云端/本地工作区均可收发，严格先于 P2P 硬闸门处理，绝不创建 RTCPeerConnection
    if (d.t === 'ctl') {
      enqueueCtl(fp, async () => {
        const env = d.env;
        const sigId = (meta && meta.sigId) || null;
        const frameWs = (meta && meta.ws) || null;
        const frameApi = (meta && meta.api) || API;
        if (!env || typeof env.iv !== 'string' || typeof env.ct !== 'string' || env.iv.length > 256 || env.ct.length > MAX_ENVELOPE_CHARS) {
          if (sigId) NET.ackSignal(sigId, frameWs);
          return;
        }
        let obj = null;
        try {
          obj = await decryptFrom(fp, env);
        } catch (err) {
          console.warn('[net] ctl decrypt failed', fp && String(fp).slice(0, 8), err && err.message);
          // 重放包已处理过：补发 ACK，避免 SignalDO 离线队列因丢 ACK 无限重投
          if (err && err.code === 'E2E_REPLAY' && sigId) NET.ackSignal(sigId, frameWs);
          return;
        }
        if (!obj || typeof obj !== 'object') {
          if (sigId) NET.ackSignal(sigId, frameWs);
          return;
        }
        obj._via = 'ctl';
        const ctx = { viaControl: true, sigId, api: frameApi, ws: frameWs, _acked: false };
        if (NET.hooks.onMessage) {
          await Promise.resolve(NET.hooks.onMessage(fp, obj, ctx));
        }
        if (sigId && !ctx._acked) {
          NET.ackSignal(sigId, frameWs);
        }
      });
      return;
    }
    // 以下均为 WebRTC / P2P 握手信令：严格执行本地 P2P 隐私硬闸门
    if (!NET.isP2PAllowed(fp)) return;
    enqueueSignal(fp, async () => {
      if (!NET.isP2PAllowed(fp)) return;
      if (d.t === 'p2p-ready') {
        const cur = NET.peers[fp];
        if (!d.reset && cur && cur.dc && cur.dc.readyState === 'open') return;
        const now = Date.now();
        if (!d.reset && now - (p2pReadyHandledAt[fp] || 0) < 1000) return;
        p2pReadyHandledAt[fp] = now;
        teardownPeerPC(fp, !!d.reset);
        if (isP2POfferer(fp) || !d.reset) NET.connectPeer(fp, { forceOffer: true });
        return;
      }
      let p = ensurePC(fp);
      p._sigChain = _sigChains[fp];
      if (d.t === 'sdp') {
        if (!d.s || !d.s.sdp) return;
        // 去重保护：对端重发相同 offer（如 3.5s offerRetry）且本地已有 answer 时，直接重发 answer，绝不拆毁 pc 或清空 pendingIce
        if (p.pc.remoteDescription && p.pc.remoteDescription.sdp === d.s.sdp && p.pc.localDescription && p.pc.localDescription.type === 'answer') {
          await signalSend(fp, { t: 'sdp-a', s: p.pc.localDescription }).catch(() => { });
          return;
        }
        const polite = !isP2POfferer(fp);
        const isIceRestart = !!d.iceRestart && p.pc.signalingState === 'stable';
        if (p.pc.signalingState === 'have-local-offer') {
          if (!polite) return; // impolite（NET.me.fp < from）保留己方 offer，忽略冲突入站 offer
          clearTimeout(p.offerRetry);
          try {
            await p.pc.setLocalDescription({ type: 'rollback' });
          } catch (rbErr) {
            const savedIce = (p.pendingIce || []).slice();
            teardownPeerPC(fp, false);
            p = ensurePC(fp);
            p._sigChain = _sigChains[fp];
            p.pendingIce = savedIce;
          }
        } else if (!isIceRestart && p.pc.signalingState && p.pc.signalingState !== 'stable') {
          try {
            await p.pc.setLocalDescription({ type: 'rollback' });
          } catch (rbErr) {
            const savedIce = (p.pendingIce || []).slice();
            teardownPeerPC(fp, false);
            p = ensurePC(fp);
            p._sigChain = _sigChains[fp];
            p.pendingIce = savedIce;
          }
        }
        try {
          if (NET.peers[fp] !== p || !p.pc || p.pc.signalingState === 'closed') return;
          try {
            await p.pc.setRemoteDescription(new RTCSessionDescription(d.s));
          } catch (srdErr) {
            const savedIce = (p.pendingIce || []).slice();
            teardownPeerPC(fp, false);
            p = ensurePC(fp);
            p._sigChain = _sigChains[fp];
            p.pendingIce = savedIce;
            await p.pc.setRemoteDescription(new RTCSessionDescription(d.s));
          }
          if (NET.peers[fp] !== p || !p.pc || p.pc.signalingState === 'closed') return;
          await flushIce(p);
          const a = await p.pc.createAnswer();
          if (NET.peers[fp] !== p || !p.pc || p.pc.signalingState === 'closed') return;
          await p.pc.setLocalDescription(a);
          await signalSend(fp, { t: 'sdp-a', s: p.pc.localDescription });
        } catch (err) { }
      } else if (d.t === 'sdp-a') {
        clearTimeout(p.offerRetry);
        if (!d.s || p.pc.signalingState !== 'have-local-offer') return;
        try {
          await p.pc.setRemoteDescription(new RTCSessionDescription(d.s));
          await flushIce(p);
        } catch (err) { }
      } else if (d.t === 'ice' || d.t === 'ice-batch') {
        const candidates = d.t === 'ice-batch' && Array.isArray(d.c) ? d.c : [d.c];
        for (const candidate of candidates.filter(Boolean)) {
          if (p.pc.remoteDescription) await p.pc.addIceCandidate(candidate).catch(() => { });
          else (p.pendingIce || (p.pendingIce = [])).push(candidate);
        }
      }
    });
  }
  function flushIce(p) {
    const queued = (p.pendingIce || (p.pendingIce = [])).splice(0);
    return Promise.all(queued.map(c => p.pc.addIceCandidate(c).catch(() => { })));
  }

  /* ---------- 消息收发（直连优先，中继兜底 B10；超 48KB 自动分块 B14） ---------- */
  NET.chunks = {}; // bigId -> {obj, parts, total}
  NET.attachmentRx = {}; // senderFp|fileId -> {meta, parts|nativeApi, got}
  NET.attachmentTx = {}; // fileId -> {totalChunks, sent, state}
  NET.attachmentAckWaiters = {}; // senderFp|fileId -> {resolve, reject, timer}
  NET.attachmentResumeWaiters = {}; // senderFp|fileId -> {resolve, timer}
  NET.attachmentResumeCache = {}; // metadata may arrive before sendAttachment() starts
  const ATTACHMENT_CHUNK_SIZE = 48000;
  const ATTACHMENT_MAX_CHUNKS = 100000;
  // 仅是接收端内存保护，不是产品层文件大小上限；超过后要求后续流式接收实现。
  const ATTACHMENT_MAX_BUFFER_CHARS = 256 * 1024 * 1024;
  const ATTACHMENT_RX_TIMEOUT = 5 * 60 * 1000;
  const MAX_ENVELOPE_CHARS = 200000;
  const ATTACHMENT_FILE_ID_RE = /^f:[A-Za-z0-9._:-]{8,160}$/;
  const ATTACHMENT_SHA256_RE = /^[0-9a-f]{64}$/i;
  const ATTACHMENT_MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/;
  const ATTACHMENT_THUMBNAIL_RE = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]*={0,2}$/i;
  function validateAttachmentThumbnail(thumbnail) {
    if (thumbnail == null) return null;
    if (typeof thumbnail !== 'object') return '附件缩略图无效';
    if (thumbnail.mime != null && (!/^image\/(?:jpeg|png)$/i.test(String(thumbnail.mime)) || String(thumbnail.mime).length > 32)) return '附件缩略图 MIME 无效';
    if (thumbnail.size != null && (!Number.isSafeInteger(thumbnail.size) || thumbnail.size < 0 || thumbnail.size > 200000)) return '附件缩略图大小无效';
    if (thumbnail.sha256 != null && !ATTACHMENT_SHA256_RE.test(String(thumbnail.sha256))) return '附件缩略图 SHA-256 无效';
    if (thumbnail.dataUrl != null && (typeof thumbnail.dataUrl !== 'string' || thumbnail.dataUrl.length > 180000 || !ATTACHMENT_THUMBNAIL_RE.test(thumbnail.dataUrl))) return '附件缩略图数据无效';
    if (thumbnail.thumbDataUrl != null && (typeof thumbnail.thumbDataUrl !== 'string' || thumbnail.thumbDataUrl.length > 180000 || !ATTACHMENT_THUMBNAIL_RE.test(thumbnail.thumbDataUrl))) return '附件缩略图占位数据无效';
    if (thumbnail.width != null && (!Number.isSafeInteger(thumbnail.width) || thumbnail.width < 1 || thumbnail.width > 16384)) return '附件缩略图宽度无效';
    if (thumbnail.height != null && (!Number.isSafeInteger(thumbnail.height) || thumbnail.height < 1 || thumbnail.height > 16384)) return '附件缩略图高度无效';
    if (thumbnail.tiny != null && typeof thumbnail.tiny !== 'boolean') return '附件缩略图标记无效';
    return null;
  }
  function validateAttachmentMeta(meta) {
    if (!meta || typeof meta !== 'object') return '附件元数据无效';
    if (!ATTACHMENT_FILE_ID_RE.test(String(meta.fileId || ''))) return '附件 fileId 无效';
    if (!['img', 'video', 'file'].includes(String(meta.kind || ''))) return '附件类型无效';
    if (typeof meta.name !== 'string' || !meta.name.trim() || meta.name.length > 255) return '附件名称无效';
    const mime = typeof meta.mime === 'string' ? String(meta.mime).toLowerCase().split(';')[0].trim() : '';
    if (typeof meta.mime !== 'string' || meta.mime.length < 1 || meta.mime.length > 127 || (!ATTACHMENT_MIME_RE.test(mime) && !(meta.kind === 'img' && mime === 'image/*'))) return '附件 MIME 无效';
    if (!Number.isSafeInteger(meta.size) || meta.size < 0) return '附件大小无效';
    if (!Number.isInteger(meta.totalChunks) || meta.totalChunks < 1 || meta.totalChunks > ATTACHMENT_MAX_CHUNKS) return '附件分块数量无效';
    if (!Number.isInteger(meta.chunkSize) || meta.chunkSize < 1 || meta.chunkSize > 65536) return '附件分块大小无效';
    if (meta.sha256 != null && !ATTACHMENT_SHA256_RE.test(String(meta.sha256))) return '附件 SHA-256 无效';
    if (meta.createdAt != null && (!Number.isSafeInteger(meta.createdAt) || meta.createdAt < 0)) return '附件时间无效';
    const thumbnailError = validateAttachmentThumbnail(meta.thumbnail);
    if (thumbnailError) return thumbnailError;
    return null;
  }
  function validateAttachmentChunk(chunk, meta) {
    if (!chunk || typeof chunk !== 'object') return '附件分块无效';
    if (!ATTACHMENT_FILE_ID_RE.test(String(chunk.fileId || ''))) return '附件分块 fileId 无效';
    if (!Number.isInteger(chunk.seq) || !Number.isInteger(chunk.totalChunks) || chunk.totalChunks < 1 || chunk.totalChunks > ATTACHMENT_MAX_CHUNKS || chunk.seq < 0 || chunk.seq >= chunk.totalChunks) return '附件分块序号无效';
    if (meta && Number.isInteger(meta.totalChunks) && chunk.totalChunks !== meta.totalChunks) return '附件分块数量不一致';
    if (typeof chunk.part !== 'string' || chunk.part.length > 65536 || chunk.part.length % 4 === 1 || !/^[A-Za-z0-9+/=_-]*$/.test(chunk.part) || !/^(?:[A-Za-z0-9+/_-]{4})*(?:[A-Za-z0-9+/_-]{2}={0,2}|[A-Za-z0-9+/_-]{3}=?)?$/.test(chunk.part)) return '附件分块编码无效';
    if (meta && Number.isInteger(meta.chunkSize) && chunk.part.length > Math.min(65536, meta.chunkSize)) return '附件分块大小超出声明';
    return null;
  }
  NET.validateAttachmentMeta = validateAttachmentMeta;
  NET.validateAttachmentChunk = validateAttachmentChunk;
  function attachmentKey(fp, fileId) { return String(fp) + '|' + String(fileId); }
  function normalizeAttachmentResume(object) {
    if (!object || typeof object !== 'object' || typeof object.fileId !== 'string' || !ATTACHMENT_FILE_ID_RE.test(object.fileId) || !Array.isArray(object.received)) return null;
    const total = Number(object.totalChunks);
    if (!Number.isInteger(total) || total < 1 || total > ATTACHMENT_MAX_CHUNKS) return null;
    const received = [...new Set(object.received.filter(seq => Number.isInteger(seq) && seq >= 0 && seq < total))].sort((a, b) => a - b);
    return { fileId: object.fileId, totalChunks: total, received };
  }
  function waitForAttachmentResume(fp, fileId, timeout = 2500) {
    const key = attachmentKey(fp, fileId), cached = NET.attachmentResumeCache[key];
    if (cached) { delete NET.attachmentResumeCache[key]; return Promise.resolve(cached); }
    const previous = NET.attachmentResumeWaiters[key];
    if (previous) { clearTimeout(previous.timer); previous.resolve(null); }
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (NET.attachmentResumeWaiters[key]?.timer === timer) delete NET.attachmentResumeWaiters[key];
        resolve(null);
      }, timeout);
      NET.attachmentResumeWaiters[key] = { resolve, timer };
    });
  }
  function resolveAttachmentResume(fp, object) {
    const resume = normalizeAttachmentResume(object);
    if (!resume) return;
    const key = attachmentKey(fp, resume.fileId), waiter = NET.attachmentResumeWaiters[key];
    if (waiter) { clearTimeout(waiter.timer); delete NET.attachmentResumeWaiters[key]; waiter.resolve(resume); return; }
    NET.attachmentResumeCache[key] = resume;
    setTimeout(() => { if (NET.attachmentResumeCache[key] === resume) delete NET.attachmentResumeCache[key]; }, ATTACHMENT_RX_TIMEOUT);
  }
  function receivedAttachmentSeqs(state) {
    const total = Number(state?.meta?.totalChunks);
    if (!Number.isInteger(total) || total < 1) return [];
    return Object.keys(state.received || {}).map(Number).filter(seq => Number.isInteger(seq) && seq >= 0 && seq < total).sort((a, b) => a - b);
  }
  function announceAttachmentResume(fp, state) {
    const meta = state?.meta;
    if (!meta?.fileId) return Promise.resolve();
    const send = () => NET.sendTo(fp, { t: 'attachment-resume', fileId: meta.fileId, totalChunks: meta.totalChunks, received: receivedAttachmentSeqs(state) }).catch(() => {});
    const chain = state.nativeApi && state.writeChain;
    return chain && typeof chain.then === 'function' ? chain.then(send, send) : send();
  }
  function waitForAttachmentAck(fp, fileId, timeout = 30000) {
    const key = attachmentKey(fp, fileId);
    const previous = NET.attachmentAckWaiters[key];
    if (previous) { clearTimeout(previous.timer); previous.reject(new Error('附件确认被新的传输任务替换')); }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (NET.attachmentAckWaiters[key] && NET.attachmentAckWaiters[key].timer === timer) delete NET.attachmentAckWaiters[key];
        const error = new Error('等待对端附件确认超时'); error.code = 'ATTACHMENT_ACK_TIMEOUT'; reject(error);
      }, timeout);
      NET.attachmentAckWaiters[key] = { resolve, reject, timer };
    });
  }
  function cancelAttachmentAck(fp, fileId, error) {
    const key = attachmentKey(fp, fileId), waiter = NET.attachmentAckWaiters[key];
    if (!waiter) return;
    clearTimeout(waiter.timer); delete NET.attachmentAckWaiters[key];
    waiter.reject(error || new Error('附件确认已取消'));
  }
  function attachmentControlError(message = '附件传输已取消', code = 'ATTACHMENT_CANCELLED') {
    const error = new Error(message); error.code = code; return error;
  }
  function waitAttachmentResume(tx) {
    if (tx.cancelled) return Promise.reject(attachmentControlError());
    if (!tx.paused) return Promise.resolve();
    if (!tx.resumePromise) {
      tx.resumePromise = new Promise((resolve, reject) => { tx.resumeResolve = resolve; tx.resumeReject = reject; });
    }
    return tx.resumePromise;
  }
  NET.pauseAttachment = function (fileId) {
    const tx = NET.attachmentTx[String(fileId || '')];
    if (!tx || tx.state === 'complete' || tx.state === 'failed' || tx.cancelled) return false;
    tx.paused = true; tx.state = 'paused';
    NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(tx.fp, tx);
    return true;
  };
  NET.resumeAttachment = function (fileId) {
    const tx = NET.attachmentTx[String(fileId || '')];
    if (!tx || tx.state !== 'paused' || tx.cancelled) return false;
    tx.paused = false; tx.state = 'sending';
    if (tx.resumeResolve) tx.resumeResolve();
    tx.resumePromise = tx.resumeResolve = tx.resumeReject = null;
    NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(tx.fp, tx);
    return true;
  };
  NET.cancelAttachment = function (fileId) {
    const tx = NET.attachmentTx[String(fileId || '')];
    if (!tx || tx.state === 'complete' || tx.cancelled) return false;
    tx.cancelled = true; tx.paused = false; tx.state = 'cancelled';
    const error = attachmentControlError();
    cancelAttachmentAck(tx.fp, tx.fileId, error);
    if (tx.resumeReject) tx.resumeReject(error);
    tx.resumePromise = tx.resumeResolve = tx.resumeReject = null;
    NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(tx.fp, Object.assign({}, tx, { error: error.message }));
    return true;
  };
  function resolveAttachmentAck(fp, obj) {
    if (!obj || !obj.fileId) return;
    const key = attachmentKey(fp, obj.fileId), waiter = NET.attachmentAckWaiters[key];
    if (!waiter) return;
    clearTimeout(waiter.timer); delete NET.attachmentAckWaiters[key];
    if (obj.state === 'complete') waiter.resolve(obj);
    else { const error = new Error(obj.error || '对端附件未完成'); error.code = 'ATTACHMENT_REMOTE_FAILED'; waiter.reject(error); }
  }
  function attachmentState(fp, fileId, meta) {
    const key = attachmentKey(fp, fileId);
    const current = NET.attachmentRx[key] || { meta: null, parts: [], received: Object.create(null), got: 0, timer: null, writeChain: Promise.resolve() };
    if (meta) current.meta = Object.assign({}, current.meta || {}, meta);
    clearTimeout(current.timer);
    current.timer = setTimeout(() => {
      if (NET.attachmentRx[key] !== current || current.finishing) return;
      delete NET.attachmentRx[key];
      NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId, error: '附件接收超时' });
    }, ATTACHMENT_RX_TIMEOUT);
    NET.attachmentRx[key] = current;
    return current;
  }
  function nativeAttachmentStore() {
    const api = globalThis.window && window.cfw && window.cfw.attachments;
    return api && typeof api.receiveBegin === 'function' && typeof api.receiveChunk === 'function' && typeof api.receiveFinish === 'function' ? api : null;
  }
  function prepareNativeAttachment(state) {
    const api = nativeAttachmentStore(), meta = state && state.meta;
    if (!api || state.nativeStarted || !meta || !Number.isFinite(Number(meta.size))) return;
    state.nativeStarted = true;
    state.nativeApi = api;
    state.writeChain = state.writeChain.then(() => api.receiveBegin(meta)).then(result => {
      if (!result || !result.ok) throw new Error(result && result.error || '附件接收任务初始化失败');
      for (const seq of Array.isArray(result.received) ? result.received : []) if (Number.isInteger(Number(seq)) && Number(seq) >= 0) state.received[Number(seq)] = true;
      const pending = [];
      for (let seq = 0; seq < state.parts.length; seq++) {
        if (state.parts[seq] !== undefined && !state.received[seq]) {
          state.received[seq] = true;
          pending.push({ fileId: meta.fileId, seq, totalChunks: meta.totalChunks, part: state.parts[seq] });
        }
      }
      state.parts = [];
      return pending.reduce((chain, chunk) => chain.then(() => api.receiveChunk(chunk).then(saved => {
        if (!saved || !saved.ok) throw new Error(saved && saved.error || '附件分块落盘失败');
      })), Promise.resolve());
    }).then(() => {
      state.got = Object.keys(state.received).length;
    }).catch(error => { state.nativeError = error; });
  }
  NET.noteAttachmentMeta = function (fp, meta) {
    if (meta && meta.fileId) attachmentState(fp, meta.fileId, meta);
  };
  async function hashAttachmentRaw(raw) {
    if (!globalThis.crypto || !crypto.subtle) return null;
    const binary = atob(String(raw || '').replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  function safeAttachmentMime(value, kind) {
    const mime = String(value || '').toLowerCase().split(';')[0].trim();
    if (kind === 'img') return /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(mime) ? mime : 'image/png';
    if (/^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript)$/.test(mime)) return 'application/octet-stream';
    return /^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/.test(mime) ? mime : 'application/octet-stream';
  }
  async function finishAttachment(fp, state, via) {
    const meta = state.meta;
    if (state.finishing || !meta || !Number.isInteger(meta.totalChunks) || state.got < meta.totalChunks) return;
    state.finishing = true;
    let actual = null, dataUrl = null;
    const safeMeta = Object.assign({}, meta, { mime: safeAttachmentMime(meta.mime, meta.kind) });
    try {
      if (state.nativeApi) {
        await state.writeChain;
        if (state.nativeError) throw state.nativeError;
        const saved = await state.nativeApi.receiveFinish(meta.fileId);
        if (!saved || !saved.ok) throw new Error(saved && saved.error || '附件接收未完成');
        Object.assign(safeMeta, saved, { mime: safeAttachmentMime(saved.mime || meta.mime, meta.kind) });
        actual = String(saved.sha256 || '').toLowerCase() || null;
        const loaded = await state.nativeApi.readDataUrl(meta.fileId);
        if (!loaded || !loaded.ok || typeof loaded.dataUrl !== 'string') throw new Error(loaded && loaded.error || '附件缓存读取失败');
        dataUrl = loaded.dataUrl;
      } else {
        const raw = state.parts.join('');
        const normalized = String(raw || '').replace(/-/g, '+').replace(/_/g, '/');
        const padding = normalized.endsWith('==') ? 2 : (normalized.endsWith('=') ? 1 : 0);
        const byteLength = Math.max(0, Math.floor(normalized.length * 3 / 4) - padding);
        if (Number.isFinite(Number(meta.size)) && Number(meta.size) >= 0 && byteLength !== Number(meta.size)) throw new Error('附件大小校验失败');
        actual = await hashAttachmentRaw(raw);
        dataUrl = 'data:' + safeMeta.mime + ';base64,' + raw;
      }
      if (meta.sha256 && actual && String(meta.sha256).toLowerCase() !== actual) throw new Error('附件校验失败');
    } catch (e) {
      clearTimeout(state.timer);
      delete NET.attachmentRx[attachmentKey(fp, meta.fileId)];
      if (state.nativeApi && typeof state.nativeApi.receiveAbort === 'function') state.nativeApi.receiveAbort(meta.fileId).catch(() => {});
      NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: meta.fileId, error: e && e.message || '附件校验失败' });
      return;
    }
    clearTimeout(state.timer);
    delete NET.attachmentRx[attachmentKey(fp, safeMeta.fileId)];
    try {
      const result = NET.hooks.onAttachment && NET.hooks.onAttachment(fp, Object.assign({}, safeMeta, { dataUrl, _via: via }));
      if (result && typeof result.then === 'function') await result;
      await NET.sendTo(fp, { t: 'attachment-ack', fileId: safeMeta.fileId, state: 'complete', sha256: actual || safeMeta.sha256 || null });
    } catch (error) {
      NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: safeMeta.fileId, error: error && error.message || '附件落盘或确认失败' });
    }
  }
  function handleAttachmentMeta(fp, obj, via) {
    const validationError = validateAttachmentMeta(obj);
    if (validationError) { NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: obj && obj.fileId || null, error: validationError }); return; }
    const existing = NET.attachmentRx[attachmentKey(fp, obj.fileId)];
    if (existing && existing.meta && existing.meta.totalChunks !== obj.totalChunks) { NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: obj.fileId, error: '附件分块数量不一致' }); return; }
    const state = attachmentState(fp, obj.fileId, obj);
    prepareNativeAttachment(state);
    NET.hooks.onAttachmentMeta && NET.hooks.onAttachmentMeta(fp, obj);
    announceAttachmentResume(fp, state);
    finishAttachment(fp, state, via);
    if (state.nativeApi) state.writeChain.then(() => finishAttachment(fp, state, via)).catch(() => {});
  }
  function handleAttachmentChunk(fp, obj, via) {
    const validationError = validateAttachmentChunk(obj, NET.attachmentRx[attachmentKey(fp, obj.fileId)] && NET.attachmentRx[attachmentKey(fp, obj.fileId)].meta);
    if (validationError) { NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: obj && obj.fileId || null, error: validationError }); return; }
    const state = attachmentState(fp, obj.fileId, { fileId: obj.fileId, totalChunks: obj.totalChunks });
    if (state.meta && Number.isInteger(state.meta.totalChunks) && state.meta.totalChunks !== obj.totalChunks) return;
    if (state.nativeApi) {
      if (state.received[obj.seq]) return finishAttachment(fp, state, via);
      state.received[obj.seq] = true;
      state.got++;
      state.writeChain = state.writeChain.then(() => {
        if (state.nativeError) return null;
        return state.nativeApi.receiveChunk(obj).then(result => {
          if (!result || !result.ok) throw new Error(result && result.error || '附件分块落盘失败');
        });
      }).catch(error => { state.nativeError = error; });
    } else if (state.parts[obj.seq] === undefined) {
      state.bufferedChars = Number(state.bufferedChars || 0) + obj.part.length;
      if (state.bufferedChars > ATTACHMENT_MAX_BUFFER_CHARS) {
        clearTimeout(state.timer); delete NET.attachmentRx[attachmentKey(fp, obj.fileId)];
        NET.hooks.onAttachmentError && NET.hooks.onAttachmentError(fp, { fileId: obj.fileId, error: '附件接收达到内存保护阈值，请稍后使用流式传输' });
        return;
      }
      state.parts[obj.seq] = obj.part; state.got++;
    }
    finishAttachment(fp, state, via);
  }
  const BIG_CHUNK_TTL_MS = 2 * 60 * 1000;
  function gcChunks() {
    const now = Date.now();
    for (const id of Object.keys(NET.chunks)) {
      const c = NET.chunks[id];
      if (c && now - (c.createdAt || 0) > BIG_CHUNK_TTL_MS) delete NET.chunks[id];
    }
  }
  function tryFinishBigChunk(fp, id, via) {
    const c = NET.chunks[id];
    if (!c || !c.headerReady || !Number.isInteger(c.total) || c.got < c.total) return;
    delete NET.chunks[id];
    const joined = [];
    for (let idx = 0; idx < c.total; idx++) joined.push(c.parts[idx] || '');
    const full = joined.join('');
    if (c.json) {
      try {
        const parsed = JSON.parse(full);
        if (parsed && typeof parsed === 'object') {
          parsed._via = via;
          handleDecryptedObject(fp, parsed, via);
        }
      } catch (err) {
        console.warn('[net] big-json reassemble parse failed', err && err.message);
      }
      return;
    }
    const done = c.obj;
    if (done && c.field) {
      done[c.field] = full;
      delete done.big;
      dispatchObject(fp, done);
    }
  }
  function handleDecryptedObject(fp, obj, via) {
    if (!obj || typeof obj !== 'object') return;
    if (via === 'direct' && NET.peers[fp]) {
      NET.peers[fp]._dcLastActivityAt = Date.now();
    }
    if (obj.t === 'dc-ping') {
      const p = NET.peers[fp];
      if (via === 'direct' && p && p.dc && p.dc.readyState === 'open') {
        encryptFor(fp, { t: 'dc-pong', ts: obj.ts || Date.now() })
          .then(env => {
            if (NET.peers[fp] === p && p.dc && p.dc.readyState === 'open') {
              p.dc.send(JSON.stringify(env));
            }
          })
          .catch(() => { });
      }
      return;
    }
    if (obj.t === 'dc-pong') return;
    obj._via = via;
    if (obj.big && obj.big.id) { // 大字段/整包 JSON 首包：登记或补全分块收集器
      gcChunks();
      const cid = String(obj.big.id);
      const total = Number(obj.big.total);
      if (!Number.isInteger(total) || total < 1 || total > 2000) return;
      let c = NET.chunks[cid];
      if (!c) c = NET.chunks[cid] = { headerReady: false, obj: null, field: null, json: false, total, parts: Object.create(null), got: 0, createdAt: Date.now() };
      c.headerReady = true;
      c.total = total;
      c.json = !!obj.big.json || obj.t === 'big-json';
      c.field = obj.big.field || null;
      c.obj = obj;
      if (!c.json && c.field) obj[c.field] = null;
      tryFinishBigChunk(fp, cid, via);
      return;
    }
    if (obj.t === 'chunk') {
      gcChunks();
      const cid = String(obj.bigId || obj.id || '');
      const seq = Number.isInteger(obj.seq) ? obj.seq : Number(obj.i);
      if (!cid || !Number.isInteger(seq) || seq < 0 || seq > 2000) return;
      let c = NET.chunks[cid];
      if (!c) c = NET.chunks[cid] = { headerReady: false, obj: null, field: null, json: false, total: 0, parts: Object.create(null), got: 0, createdAt: Date.now() };
      if (c.parts[seq] === undefined) c.got++;
      c.parts[seq] = obj.part;
      tryFinishBigChunk(fp, cid, via);
      return;
    }
    if (obj.t === 'attachment') { handleAttachmentMeta(fp, obj, via); return; }
    if (obj.t === 'attachment-chunk') { handleAttachmentChunk(fp, obj, via); return; }
    if (obj.t === 'attachment-resume') { resolveAttachmentResume(fp, obj); return; }
    if (obj.t === 'attachment-ack') { resolveAttachmentAck(fp, obj); return; }
    dispatchObject(fp, obj);
  }
  function handleEnvelope(fp, env, via) {
    if (!env || typeof env.iv !== 'string' || typeof env.ct !== 'string' || env.iv.length > 256 || env.ct.length > MAX_ENVELOPE_CHARS) { console.warn('[net] envelope dropped: malformed', via, fp && String(fp).slice(0, 8)); return; }
    decryptFrom(fp, env).then(obj => {
      handleDecryptedObject(fp, obj, via);
    }).catch(err => { console.warn('[net] envelope dropped: decrypt', via, fp && String(fp).slice(0, 8), err && err.message); /* 解密失败：key 不符或损坏，丢弃 */ });
  }
  function dispatchObject(fp, obj) {
    if (obj.t === 'space') { NET.hooks.onSpace && NET.hooks.onSpace(fp, obj.space); return; }
    if (obj.t === 'space-req') { NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp); return; }
    NET.hooks.onMessage && NET.hooks.onMessage(fp, obj);
  }
  NET.sendTo = async function (fp, obj) {
    let env = await encryptFor(fp, obj);
    if (env.ct.length > 64000) { // 超限：挑最大的顶层字符串字段分块（B14）；若为嵌套对象（如 space），整包 JSON 分块
      let field = null, len = 0;
      for (const k in obj) if (typeof obj[k] === 'string' && obj[k].length > len) { len = obj[k].length; field = k; }
      const id = 'b' + Date.now() + Math.floor(Math.random() * 1e4);
      if (field && len >= 32000) {
        const data = obj[field];
        const big = { field, id, total: Math.ceil(data.length / 48000) };
        obj = Object.assign({}, obj); obj[field] = null; obj.big = big; obj.id = obj.id || id;
        await sendRaw(fp, await encryptFor(fp, obj));
        for (let i = 0; i < big.total; i++) {
          await sendRaw(fp, await encryptFor(fp, { t: 'chunk', bigId: id, id, seq: i, i, part: data.slice(i * 48000, (i + 1) * 48000) }));
        }
        return viaOf(fp);
      } else {
        const rawJson = JSON.stringify(obj);
        const total = Math.ceil(rawJson.length / 48000);
        await sendRaw(fp, await encryptFor(fp, { t: 'big-json', big: { id, total, json: true } }));
        for (let i = 0; i < total; i++) {
          await sendRaw(fp, await encryptFor(fp, { t: 'chunk', id, bigId: id, i, seq: i, part: rawJson.slice(i * 48000, (i + 1) * 48000) }));
        }
        return viaOf(fp);
      }
    }
    await sendRaw(fp, env);
    return viaOf(fp);
  };
  NET.sendAttachment = async function (fp, meta, dataSource, options = {}) {
    const chunkSize = ATTACHMENT_CHUNK_SIZE;
    const byteChunkSize = Math.floor(chunkSize * 3 / 4);
    const isBlob = dataSource && typeof dataSource.slice === 'function' && typeof dataSource.arrayBuffer === 'function' && Number.isFinite(Number(dataSource.size));
    let raw = '', totalChunks = 0;
    if (isBlob) {
      const sourceSize = Number(dataSource.size);
      if (Number.isFinite(Number(meta && meta.size)) && Number(meta.size) !== sourceSize) throw new Error('附件缓存大小与元数据不一致');
      totalChunks = Math.max(1, Math.ceil(sourceSize / byteChunkSize));
    } else {
      const value = String(dataSource || '');
      const comma = value.indexOf(',');
      if (comma < 0) throw new Error('附件数据格式无效');
      raw = value.slice(comma + 1);
      totalChunks = Math.max(1, Math.ceil(raw.length / chunkSize));
    }
    if (totalChunks > ATTACHMENT_MAX_CHUNKS) throw new Error('附件分块数量超出协议范围');
    const header = Object.assign({}, meta || {}, { t: 'attachment', totalChunks, chunkSize });
    const tx = NET.attachmentTx[header.fileId] = { fileId: header.fileId, fp, totalChunks, sent: 0, state: 'sending', paused: false, cancelled: false };
    NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(fp, tx);
    try {
      await waitAttachmentResume(tx);
      if (options.announce !== false) await NET.sendTo(fp, header);
      const remoteResume = await waitForAttachmentResume(fp, header.fileId);
      const received = new Set(remoteResume && remoteResume.totalChunks === totalChunks ? remoteResume.received : []);
      for (let seq = 0; seq < totalChunks; seq++) {
        await waitAttachmentResume(tx);
        if (received.has(seq)) {
          tx.sent = seq + 1;
          NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(fp, tx);
          continue;
        }
        let part;
        if (isBlob) {
          const buffer = await dataSource.slice(seq * byteChunkSize, Math.min(Number(dataSource.size), (seq + 1) * byteChunkSize)).arrayBuffer();
          part = bufToB64(new Uint8Array(buffer));
        } else {
          part = raw.slice(seq * chunkSize, (seq + 1) * chunkSize);
        }
        const envelope = await encryptFor(fp, { t: 'attachment-chunk', fileId: header.fileId, seq, totalChunks, part });
        await sendWithRetry(fp, envelope);
        tx.sent = seq + 1;
        NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(fp, tx);
        if (viaOf(fp) === 'relay' && seq + 1 < totalChunks) await new Promise(r => setTimeout(r, 180));
      }
      const ack = waitForAttachmentAck(fp, header.fileId, 30000);
      ack.catch(() => {});
      await ack;
      tx.state = 'complete';
      NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(fp, tx);
      return viaOf(fp);
    } catch (error) {
      cancelAttachmentAck(fp, header.fileId, error);
      tx.state = error && error.code === 'ATTACHMENT_CANCELLED' ? 'cancelled' : 'failed';
      NET.hooks.onAttachmentProgress && NET.hooks.onAttachmentProgress(fp, Object.assign({}, tx, { error: error.message }));
      throw error;
    } finally {
      setTimeout(() => { if (NET.attachmentTx[header.fileId] === tx) delete NET.attachmentTx[header.fileId]; }, 10 * 60 * 1000);
    }
  };
  function waitForDataChannelDrain(dc) {
    if (!dc || dc.bufferedAmount <= 1024 * 1024) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); dc.removeEventListener('bufferedamountlow', done); resolve(); };
      const timer = setTimeout(done, 10000);
      dc.bufferedAmountLowThreshold = 512 * 1024;
      dc.addEventListener('bufferedamountlow', done, { once: true });
    });
  }
  async function sendWithRetry(fp, envelope) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { await sendRaw(fp, envelope); return; } catch (error) {
        lastError = error;
        if (error && error.code === 'TARGET_OFFLINE') throw error;
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 250 * (2 ** attempt)));
      }
    }
    throw lastError || new Error('附件分块发送失败');
  }
  function isDirectHealthy(p) {
    if (!p || !p.dc || p.dc.readyState !== 'open') return false;
    if (p.pc && (['disconnected', 'failed', 'closed'].includes(p.pc.iceConnectionState) || ['disconnected', 'failed', 'closed'].includes(p.pc.connectionState))) return false;
    return true;
  }
  async function sendRaw(fp, env) {
    const p = NET.peers[fp];
    if (isDirectHealthy(p)) {
      try {
        await waitForDataChannelDrain(p.dc);
        if (!isDirectHealthy(p)) throw new Error('DataChannel 已失效');
        p.dc.send(JSON.stringify(env));
        return;
      } catch (dcErr) {
        console.warn('[net] DC send failed, tearing down and falling back to relay', fp && String(fp).slice(0, 8), dcErr && dcErr.message);
        teardownPeerPC(fp, false);
      }
    }
    const to = NET.peerCodes[fp];
    if (!to) throw new Error('路由不可达');
    if (!API) throw new Error('尚未配置服务器地址');
    await ensureValidToken();
    const doPost = () => timedFetch(API + '/relay/send', {
      method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[fp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data: { t: 'relay', env } })
    }, 10000);
    let r = await doPost();
    if (r.status === 401) {
      await NET.authenticate(true).catch(() => null);
      r = await doPost();
    }
    if (!r.ok) throw new Error('中继发送失败（HTTP ' + r.status + '）');
    const result = await r.json().catch(() => null);
    if (!result || result.delivered !== true) {
      const curPeer = NET.peers[fp];
      if (!isDirectHealthy(curPeer)) {
        NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline');
      }
      const error = new Error('对方未在线，消息已保持本地阻塞');
      error.code = 'TARGET_OFFLINE';
      throw error;
    }
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
  }
  function viaOf(fp) { return isDirectHealthy(NET.peers[fp]) ? 'direct' : 'relay'; }
  NET.notifyAdd = async function (toNick, vc, fromNick) {
    const explicitNick = (typeof fromNick === 'object' && fromNick !== null)
      ? (fromNick.fromNick || fromNick.nick || null)
      : (typeof fromNick === 'string' && fromNick.trim() ? fromNick.trim() : null);
    const body = JSON.stringify({
      fromFp: NET.me.fp,
      fromCode: NET.me.code,
      fromNick: explicitNick || (NET.me && NET.me.nick) || null,
      fromPub: NET.me.pub,
      toNick: String(toNick || '').trim(),
      vc: vc != null ? String(vc) : ''
    });
    try {
      if (!API) return { ok: false, delivered: false, status: 0, error: '尚未配置服务器地址' };
      await ensureValidToken();
      const doPost = () => timedFetch(API + '/signal/notify-add', {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
        body
      }, 10000);
      let r = await doPost();
      if (r.status === 401) {
        await NET.authenticate(true).catch(() => null);
        r = await doPost();
      }
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || !d.ok) {
        return {
          ok: false,
          delivered: false,
          status: r.status,
          error: (d && d.error) || ('HTTP ' + r.status)
        };
      }
      return {
        ok: true,
        delivered: d.delivered === true,
        status: r.status,
        error: null
      };
    } catch (err) {
      return {
        ok: false,
        delivered: false,
        status: 0,
        error: String((err && err.message) || err || 'notify failed')
      };
    }
  };
  NET.setMe = function ({ code, fp, nick, pub, deviceId }) {
    if (code !== undefined) NET.me.code = code;
    if (fp) NET.me.fp = fp;
    if (nick !== undefined) {
      NET.me.nick = nick || null;
      if (nick) NET.peerNames['__me__'] = nick;
    }
    if (pub) NET.me.pub = pub;
    if (deviceId) NET.me.deviceId = deviceId;
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      NET.resume('visibility');
    } else if (document.visibilityState === 'hidden') {
      _lastHiddenAt = Date.now();
      // 切入后台/隐藏窗口瞬间补发一次保活 ping，刷新服务端 lastSeen
      uniqueActiveSockets().forEach(ws => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try { ws.send('{"t":"ping"}'); } catch (e) { }
        }
      });
    }
  });
  window.addEventListener('focus', () => NET.resume('focus'));
  window.addEventListener('online', () => NET.resume('online'));
})();

