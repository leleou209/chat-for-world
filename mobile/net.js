// chat for world · 移动端网络层：X25519/AES-GCM + WebRTC 优先 + Relay 兜底
(function () {
  let ID_KEY = 'cfw-mobile-identity-v1';
  const DEFAULT_API = 'https://chat-for-world-server.leleou209.workers.dev';
  const NET = {
    api: DEFAULT_API,
    me: { code: null, fp: null, pub: null, nick: null },
    sessionToken: null,
    sessionExpiresAt: 0,
    identity: null,
    peers: {},
    peerCodes: {},
    peerDeviceIds: {},
    peerPubs: {},
    peerAllowP2P: {},
    keys: {},
    chunks: {},
    hooks: {},
    signalWs: null,
    relayWs: null,
    serverConns: {},
    started: false,
    paused: false,
    network: { online: typeof navigator === 'undefined' ? true : navigator.onLine, transport: 'browser' }
  };
  window.MobileNet = NET;

  const b64ToBuf = value => {
    const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
    const binary = atob(padded);
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  };
  const bufToB64 = value => {
    let out = '';
    new Uint8Array(value).forEach(c => { out += String.fromCharCode(c); });
    return btoa(out);
  };
  const bufToB64url = value => bufToB64(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  /* X25519-JS-BEGIN 纯 JS X25519（RFC 7748）兜底：老 WebView（如华为 Chromium 88）的 WebCrypto 不支持 X25519 算法名。
     仅依赖 BigInt/Uint8Array，输出与 WebCrypto X25519 deriveBits 逐字节一致，保证与桌面端互通。 */
  const XJS_P = (1n << 255n) - 19n;
  function xjsDecodeU(bytes) {
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i] & 255);
    return v & ((1n << 255n) - 1n); // RFC 7748：解码 u 时掩码最高位
  }
  function xjsClampScalar(bytes) {
    const k = new Uint8Array(bytes.slice(0, 32));
    k[0] &= 248; k[31] &= 127; k[31] |= 64; // RFC 7748 clamp
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(k[i]);
    return v;
  }
  function xjsEncodeLE(value) {
    const out = new Uint8Array(32);
    let v = ((value % XJS_P) + XJS_P) % XJS_P;
    for (let i = 0; i < 32; i++) { out[i] = Number(v & 255n); v >>= 8n; }
    return out;
  }
  function xjsMul(a, b) { return a * b % XJS_P; }
  function xjsSub(a, b) { return (a - b + XJS_P) % XJS_P; }
  function xjsInv(v) {
    let r = 1n, b = v % XJS_P, e = XJS_P - 2n; // 费马小定理求乘法逆元
    while (e > 0n) { if (e & 1n) r = r * b % XJS_P; b = b * b % XJS_P; e >>= 1n; }
    return r;
  }
  function xjsCswap(swap, a, b) { const d = (0n - swap) & (a - b); return [a - d, b + d]; }
  function xjsScalarMult(scalarBytes, uBytes) {
    const k = xjsClampScalar(scalarBytes);
    const x1 = xjsDecodeU(uBytes) % XJS_P;
    let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0n;
    for (let t = 254; t >= 0; t--) {
      const kt = (k >> BigInt(t)) & 1n;
      swap ^= kt;
      [x2, x3] = xjsCswap(swap, x2, x3);
      [z2, z3] = xjsCswap(swap, z2, z3);
      swap = kt;
      const A = (x2 + z2) % XJS_P, AA = xjsMul(A, A);
      const B = xjsSub(x2, z2), BB = xjsMul(B, B);
      const E = xjsSub(AA, BB);
      const C = (x3 + z3) % XJS_P, D = xjsSub(x3, z3);
      const DA = xjsMul(D, A), CB = xjsMul(C, B);
      const sum = (DA + CB) % XJS_P, diff = xjsSub(DA, CB);
      x3 = xjsMul(sum, sum);
      z3 = xjsMul(xjsMul(diff, diff), x1);
      x2 = xjsMul(AA, BB);
      z2 = xjsMul(E, (AA + 121665n * E) % XJS_P);
    }
    [x2, x3] = xjsCswap(swap, x2, x3);
    [z2, z3] = xjsCswap(swap, z2, z3);
    return xjsEncodeLE(xjsMul(x2, xjsInv(z2)));
  }
  /* X25519-JS-END */
  let x25519SubtleCache = null;
  function detectX25519Subtle() {
    if (x25519SubtleCache !== null) return Promise.resolve(x25519SubtleCache);
    const probe = new Uint8Array(32); probe[0] = 9;
    x25519SubtleCache = (async () => {
      try {
        await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: bufToB64url(probe) }, { name: 'X25519' }, false, []);
        await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
        return true;
      } catch (e) { return false; }
    })();
    return x25519SubtleCache;
  }
  async function fingerprint(x) {
    const digest = await crypto.subtle.digest('SHA-256', b64ToBuf(x));
    return [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  }
  function newDeviceId() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return 'android:' + [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function nativeIdentityBridge() {
    try {
      return window.CfwNative && typeof window.CfwNative.loadSecret === 'function'
        && typeof window.CfwNative.saveSecret === 'function'
        ? window.CfwNative : null;
    } catch (e) { return null; }
  }
  function readStoredIdentity() {
    const bridge = nativeIdentityBridge();
    if (bridge) {
      try {
        const nativeValue = bridge.loadSecret(ID_KEY);
        if (nativeValue) return { value: nativeValue, bridge };
        const legacy = localStorage.getItem(ID_KEY);
        if (legacy) {
          try {
            if (bridge.saveSecret(ID_KEY, legacy)) localStorage.removeItem(ID_KEY);
          } catch (e) {}
          return { value: legacy, bridge };
        }
        return { value: null, bridge };
      } catch (e) {
        return { value: localStorage.getItem(ID_KEY), bridge };
      }
    }
    return { value: localStorage.getItem(ID_KEY), bridge: null };
  }
  function persistStoredIdentity(value) {
    const bridge = nativeIdentityBridge();
    if (bridge) {
      try {
        if (bridge.saveSecret(ID_KEY, value)) {
          localStorage.removeItem(ID_KEY);
          return true;
        }
      } catch (e) {}
    }
    localStorage.setItem(ID_KEY, value);
    return false;
  }
  function clearStoredIdentity() {
    const bridge = nativeIdentityBridge();
    if (bridge && typeof bridge.removeSecret === 'function') {
      try { bridge.removeSecret(ID_KEY); } catch (e) {}
    }
    localStorage.removeItem(ID_KEY);
  }
  NET.stopServerOnly = function () {
    [NET.signalWs, NET.relayWs].forEach(socket => {
      try { socket && socket._cfwRetry && clearTimeout(socket._cfwRetry); socket && socket._cfwPing && clearInterval(socket._cfwPing); socket && socket.close(); } catch (e) {}
    });
    NET.signalWs = NET.relayWs = null;
    NET.sessionToken = null;
    NET.sessionExpiresAt = 0;
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) {}
  };
  NET.switchServerTransport = function ({ api, code, fp, deviceId }) {
    NET.stopServerOnly();
    if (api) NET.setApi(api);
    if (code) NET.init({ code, fp: fp || NET.me.fp, deviceId: deviceId || NET.me.deviceId });
  };
  NET.connectCloudWorkspace = function (wsId, { api, code, deviceId } = {}) {
    if (!wsId || !api || !code) return null;
    NET.disconnectCloudWorkspace(wsId);
    const norm = normalizeApi(api);
    const conn = { wsId, api: norm, code: String(code), deviceId: deviceId || NET.me.deviceId || null, sessionToken: null, signalWs: null, relayWs: null, started: true };
    NET.serverConns[wsId] = conn;
    const dev = conn.deviceId ? '&deviceId=' + encodeURIComponent(conn.deviceId) : '';
    const openWs = (kind) => {
      const ws = new WebSocket(conn.api.replace(/^http/, 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(conn.code) + dev);
      ws.onmessage = ev => { try { const m = JSON.parse(ev.data); if (m.from !== '__server__') { m._wsId = wsId; route(m); } } catch (e) {} };
      return ws;
    };
    conn.signalWs = openWs('signal');
    conn.relayWs = openWs('relay');
    return conn;
  };
  NET.disconnectCloudWorkspace = function (wsId) {
    const conn = NET.serverConns[wsId];
    if (!conn) return;
    conn.started = false;
    [conn.signalWs, conn.relayWs].forEach(ws => { try { ws && ws.close(); } catch (e) {} });
    delete NET.serverConns[wsId];
  };
  NET.setAccountScope = function (scopeId) {
    const clean = String(scopeId || 'default').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'default';
    ID_KEY = clean === 'default' ? 'cfw-mobile-identity-v1' : ('cfw-mobile-identity-v1.' + clean);
    NET.identity = null;
    NET.sessionToken = null;
    NET.sessionExpiresAt = 0;
    return ID_KEY;
  };
  NET.clearIdentityStorage = function () {
    clearStoredIdentity();
    NET.identity = null;
  };
  NET.ensureIdentity = async function () {
    if (NET.identity) return NET.identity;
    if (!crypto.subtle || !crypto.subtle.generateKey) throw new Error('此设备不支持端到端密钥');
    const saved = readStoredIdentity().value;
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.privateJwk && parsed.publicJwk) {
          const deviceId = parsed.deviceId || newDeviceId();
          NET.identity = { privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, pub: { x25519: parsed.publicJwk.x }, fp: parsed.fp || await fingerprint(parsed.publicJwk.x), deviceId };
          if (!parsed.deviceId) persistStoredIdentity(JSON.stringify({ privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, fp: NET.identity.fp, deviceId }));
          return NET.identity;
        }
      } catch (e) { clearStoredIdentity(); }
    }
    let publicJwk, privateJwk;
    if (await detectX25519Subtle()) {
      const pair = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    } else {
      // 老 WebView 兜底：纯 JS 生成 X25519 密钥对，JWK 格式与 WebCrypto exportKey 一致
      const priv = crypto.getRandomValues(new Uint8Array(32));
      priv[0] &= 248; priv[31] &= 127; priv[31] |= 64; // RFC 7748 clamp，与 WebCrypto 私钥表示一致
      const base = new Uint8Array(32); base[0] = 9;
      const pub = xjsScalarMult(priv, base);
      publicJwk = { kty: 'OKP', crv: 'X25519', x: bufToB64url(pub) };
      privateJwk = { kty: 'OKP', crv: 'X25519', x: bufToB64url(pub), d: bufToB64url(priv) };
    }
    const id = { privateJwk, publicJwk, pub: { x25519: publicJwk.x }, fp: await fingerprint(publicJwk.x), deviceId: newDeviceId() };
    persistStoredIdentity(JSON.stringify({ privateJwk, publicJwk, fp: id.fp, deviceId: id.deviceId }));
    NET.identity = id;
    return id;
  };
  async function passwordKey(password, salt, usages) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, material, 256);
    return crypto.subtle.importKey('raw', bits, 'AES-GCM', false, usages);
  }
  NET.createRecovery = async function (password) {
    if (typeof password !== 'string' || password.length < 8) throw new Error('登录密码至少需要 8 位');
    const id = await NET.ensureIdentity(), salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await passwordKey(password, salt, ['encrypt']);
    const clear = new TextEncoder().encode(JSON.stringify({ privateJwk: id.privateJwk, publicJwk: id.publicJwk, fp: id.fp }));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, clear);
    return { salt: bufToB64(salt), iv: bufToB64(iv), ct: bufToB64(cipher) };
  };
  NET.restoreRecovery = async function (recovery, password, expectedFp) {
    if (!recovery || !recovery.salt || !recovery.iv || !recovery.ct) throw new Error('账号没有可用的恢复资料');
    if (typeof password !== 'string' || password.length < 8) throw new Error('登录密码至少需要 8 位');
    const salt = b64ToBuf(recovery.salt), key = await passwordKey(password, salt, ['decrypt']);
    let parsed;
    try {
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(recovery.iv) }, key, b64ToBuf(recovery.ct));
      parsed = JSON.parse(new TextDecoder().decode(clear));
    } catch (e) { throw new Error('密码不正确或恢复资料已损坏'); }
    if (!parsed.publicJwk || !parsed.privateJwk || parsed.publicJwk.crv !== 'X25519') throw new Error('恢复资料无效');
    const fp = await fingerprint(parsed.publicJwk.x);
    if (expectedFp && fp !== expectedFp) throw new Error('身份指纹不一致，已拒绝恢复');
    const deviceId = NET.identity?.deviceId || newDeviceId();
    NET.identity = { privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, pub: { x25519: parsed.publicJwk.x }, fp, deviceId };
    persistStoredIdentity(JSON.stringify({ privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, fp, deviceId }));
    return NET.identity;
  };
  // G3-I01：端侧本地密码加密迁移包（cfw-local-backup-v1，与桌面端 client/local-backup.js 逐字节互通）
  NET.exportLocalBackup = async function (password, extra = {}) {
    if (typeof password !== 'string' || password.length < 8) throw new Error('本地密码至少需要 8 位');
    const id = await NET.ensureIdentity();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await passwordKey(password, salt, ['encrypt']);
    const payload = {
      v: 1,
      privateJwk: { kty: 'OKP', crv: 'X25519', x: id.publicJwk.x, d: id.privateJwk.d },
      publicJwk: { kty: 'OKP', crv: 'X25519', x: id.publicJwk.x },
      fp: id.fp,
      localNick: typeof extra.localNick === 'string' ? extra.localNick : '',
      friends: Array.isArray(extra.friends) ? extra.friends : [],
      servers: Array.isArray(extra.servers) ? extra.servers : []
    };
    const clear = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, clear);
    return {
      format: 'cfw-local-backup-v1',
      kdf: 'PBKDF2-SHA256',
      iterations: 210000,
      cipher: 'AES-256-GCM',
      exportedAt: new Date().toISOString(),
      fp: id.fp,
      salt: bufToB64(salt),
      iv: bufToB64(iv),
      ct: bufToB64(cipher)
    };
  };
  NET.importLocalBackup = async function (backup, password) {
    if (typeof password !== 'string' || password.length < 8) throw new Error('本地密码至少需要 8 位');
    const obj = typeof backup === 'string' ? JSON.parse(backup) : backup;
    if (!obj || obj.format !== 'cfw-local-backup-v1' || !obj.salt || !obj.iv || !obj.ct) {
      throw new Error('不是有效的 chat for world 本地迁移包（cfw-local-backup-v1）');
    }
    const iterations = Number(obj.iterations) || 210000;
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: b64ToBuf(obj.salt), iterations, hash: 'SHA-256' }, material, 256);
    const key = await crypto.subtle.importKey('raw', bits, 'AES-GCM', false, ['decrypt']);
    let parsed;
    try {
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(obj.iv) }, key, b64ToBuf(obj.ct));
      parsed = JSON.parse(new TextDecoder().decode(clear));
    } catch (e) { throw new Error('本地密码不正确或迁移包已被篡改'); }
    if (!parsed || !parsed.publicJwk || !parsed.privateJwk || parsed.publicJwk.crv !== 'X25519' || !parsed.publicJwk.x || !parsed.privateJwk.d) {
      throw new Error('迁移包内缺少有效的 X25519 密钥对');
    }
    const fp = await fingerprint(parsed.publicJwk.x);
    if ((obj.fp && obj.fp !== fp) || (parsed.fp && parsed.fp !== fp)) {
      throw new Error('迁移包身份指纹校验失败，已拒绝导入');
    }
    const deviceId = NET.identity?.deviceId || newDeviceId();
    NET.identity = {
      privateJwk: { kty: 'OKP', crv: 'X25519', x: parsed.publicJwk.x, d: parsed.privateJwk.d },
      publicJwk: { kty: 'OKP', crv: 'X25519', x: parsed.publicJwk.x },
      pub: { x25519: parsed.publicJwk.x },
      fp,
      deviceId
    };
    persistStoredIdentity(JSON.stringify({ privateJwk: NET.identity.privateJwk, publicJwk: NET.identity.publicJwk, fp, deviceId }));
    return {
      identity: NET.identity,
      localNick: typeof parsed.localNick === 'string' ? parsed.localNick : '',
      friends: Array.isArray(parsed.friends) ? parsed.friends : [],
      servers: Array.isArray(parsed.servers) ? parsed.servers : []
    };
  };
  NET.getDeviceInfo = async function () {
    const identity = await NET.ensureIdentity();
    return { deviceId: identity.deviceId, platform: 'android', deviceLabel: '我的手机' };
  };
  function normalizeApi(base) {
    let value = String(base || '').trim().replace(/\/+$/, '');
    if (value.startsWith('wss://')) value = 'https://' + value.slice(6);
    if (value.startsWith('ws://')) value = 'http://' + value.slice(5);
    return value || DEFAULT_API;
  }
  NET.setApi = base => { NET.api = normalizeApi(base); };
  NET.setMe = data => { NET.me = Object.assign({}, NET.me, data || {}); };
  NET.knownOwnDevices = new Set();
  NET.isP2PAllowed = function (fp) {
    if (!fp) return false;
    if (NET.peerAllowP2P[fp] === true) return true;
    const s = String(fp);
    return s.startsWith('self:') && NET.knownOwnDevices.has(s.slice(5));
  };
  NET.clearPeers = function () {
    Object.values(NET.peers).forEach(p => { try { p && p.pc && p.pc.close(); } catch (e) {} });
    NET.peers = {}; NET.peerCodes = {}; NET.peerDeviceIds = {}; NET.peerPubs = {}; NET.peerAllowP2P = {}; NET.keys = {};
    NET.knownOwnDevices.clear();
  };
  NET.registerPeer = function (fp, data) {
    if (!fp) return;
    if (data && data.code) NET.peerCodes[fp] = data.code;
    if (data && data.deviceId) NET.peerDeviceIds[fp] = data.deviceId;
    if (data && data.pub) NET.peerPubs[fp] = data.pub;
    if (String(fp).startsWith('self:')) {
      NET.knownOwnDevices.add(String(fp).slice(5));
      if (!data || data.allowP2P === undefined) NET.peerAllowP2P[fp] = true;
    }
    if (data && typeof data.allowP2P === 'boolean') NET.peerAllowP2P[fp] = data.allowP2P;
    delete NET.keys[fp];
  };
  NET.setPeerP2PAllowed = function (fp, allowed) {
    NET.peerAllowP2P[fp] = !!allowed;
    if (!allowed && NET.peers[fp]) {
      try { NET.peers[fp].pc && NET.peers[fp].pc.close(); } catch (e) {}
      delete NET.peers[fp];
      NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
    }
  };
  NET.authHeaders = function () {
    return NET.sessionToken ? { authorization: 'Bearer ' + NET.sessionToken } : {};
  };
  NET.deriveSharedBytes = async function (peerPubX) {
    const id = await NET.ensureIdentity();
    let shared;
    if (await detectX25519Subtle()) {
      const privateKey = await crypto.subtle.importKey('jwk', id.privateJwk, { name: 'X25519' }, false, ['deriveBits']);
      const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: String(peerPubX) }, { name: 'X25519' }, false, []);
      shared = await crypto.subtle.deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256);
    } else {
      shared = xjsScalarMult(b64ToBuf(id.privateJwk.d), b64ToBuf(peerPubX)).buffer;
    }
    return new Uint8Array(await crypto.subtle.digest('SHA-256', shared));
  };
  async function timedFetch(url, opts = {}, timeoutMs = 12000) {
    if (typeof AbortController !== 'function') return fetch(url, opts);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...opts, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  NET.authenticate = async function (force = false) {
    NET.lastAuthStatus = 0;
    if (!NET.me.code) return null;
    if (!force && NET.sessionToken && NET.sessionExpiresAt > Date.now() + 60000) return NET.sessionToken;
    const chRes = await timedFetch(NET.api + '/registry/auth/challenge', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: NET.me.code, deviceId: NET.me.deviceId || null })
    });
    NET.lastAuthStatus = chRes.status;
    const ch = await chRes.json().catch(() => null);
    if (!chRes.ok || !ch || !ch.ok) return null;
    const sharedBytes = await NET.deriveSharedBytes(ch.serverEphemPub);
    const hmacKey = await crypto.subtle.importKey('raw', sharedBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const msg = `cfw-auth-v1:${ch.challengeId}:${ch.code}:${NET.me.deviceId || ''}:${ch.nonce}`;
    const sig = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(msg));
    const proof = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
    const vRes = await timedFetch(NET.api + '/registry/auth/verify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: ch.code, challengeId: ch.challengeId, deviceId: NET.me.deviceId || null, proof })
    });
    NET.lastAuthStatus = vRes.status;
    const v = await vRes.json().catch(() => null);
    if (!vRes.ok || !v || !v.ok || !v.token) return null;
    NET.sessionToken = v.token;
    NET.sessionExpiresAt = Number(v.expiresAt) || (Date.now() + 10 * 60 * 60 * 1000);
    return NET.sessionToken;
  };
  function notifyServerState() {
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) {}
  }
  function signalUrl(kind) {
    const device = NET.me.deviceId ? '&deviceId=' + encodeURIComponent(NET.me.deviceId) : '';
    const token = NET.sessionToken ? '&token=' + encodeURIComponent(NET.sessionToken) : '';
    return NET.api.replace(/^http/, 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(NET.me.code) + device + token;
  }
  function socketSlot(kind) { return kind === 'signal' ? 'signalWs' : 'relayWs'; }
  function clearSocketTimers(socket) {
    try { socket && socket._cfwRetry && clearTimeout(socket._cfwRetry); } catch (e) {}
    try { socket && socket._cfwPing && clearInterval(socket._cfwPing); } catch (e) {}
  }
  function connectSocket(kind, attempt = 0) {
    if (!NET.me.code || !NET.started || NET.paused) return null;
    let curAttempt = attempt;
    let socket;
    try { socket = new WebSocket(signalUrl(kind)); } catch (e) { notifyServerState(); return null; }
    socket.onmessage = event => { try { const message = JSON.parse(event.data); if (message.from !== '__server__') route(message); } catch (e) {} };
    socket.onopen = () => {
      curAttempt = 0;
      clearInterval(socket._cfwPing);
      socket._cfwPing = setInterval(() => {
        try { if (socket.readyState === WebSocket.OPEN) socket.send('{"t":"ping"}'); } catch (e) {}
      }, 30000);
      notifyServerState();
    };
    socket.onclose = () => {
      clearSocketTimers(socket);
      notifyServerState();
      if (!NET.started || NET.paused || document.visibilityState === 'hidden') return;
      const slot = socketSlot(kind);
      const delay = Math.min(30000, 2000 * (2 ** Math.min(curAttempt, 4)));
      socket._cfwRetry = setTimeout(() => {
        if (!NET.started || NET[slot] !== socket) return;
        NET[slot] = connectSocket(kind, curAttempt + 1);
      }, delay);
    };
    socket.onerror = () => { notifyServerState(); try { socket.close(); } catch (e) {} };
    return socket;
  }
  function ensureSockets() {
    if (!NET.started || !NET.me.code) return;
    ['signal', 'relay'].forEach(kind => {
      const slot = socketSlot(kind), current = NET[slot];
      if (current && [WebSocket.OPEN, WebSocket.CONNECTING].includes(current.readyState)) return;
      if (current && current._cfwRetry) clearTimeout(current._cfwRetry);
      NET[slot] = connectSocket(kind);
    });
  }
  NET.init = function (data) {
    NET.setMe(data);
    NET.started = true;
    NET.paused = false;
    const previous = [NET.signalWs, NET.relayWs];
    NET.signalWs = NET.relayWs = null;
    previous.forEach(socket => { clearSocketTimers(socket); try { socket && socket.close(); } catch (e) {} });
    NET.signalWs = connectSocket('signal');
    NET.relayWs = connectSocket('relay');
    Object.keys(NET.peerCodes).forEach(fp => connectPeer(fp));
  };
  NET.resume = function () {
    if (!NET.started) return;
    NET.paused = false;
    ensureSockets();
    Object.keys(NET.peerCodes).forEach(fp => connectPeer(fp));
  };
  NET.onNativeNetworkChanged = function (info) {
    if (!info || typeof info !== 'object') return;
    NET.network = { online: info.online !== false, transport: String(info.transport || 'unknown') };
    if (NET.network.online) NET.resume();
    if (NET.hooks.onNetwork) NET.hooks.onNetwork(NET.network);
  };
  NET.pause = function () {
    if (!NET.started || NET.paused) return;
    NET.paused = true;
    [NET.signalWs, NET.relayWs].forEach(socket => { try { socket?._cfwRetry && clearTimeout(socket._cfwRetry); socket && socket.close(); } catch (e) {} });
    NET.signalWs = NET.relayWs = null;
    Object.values(NET.peers).forEach(peer => {
      try { peer.offerRetry && clearTimeout(peer.offerRetry); peer.iceTimer && clearTimeout(peer.iceTimer); peer.pc && peer.pc.close(); } catch (e) {}
    });
    NET.peers = {};
  };
  NET.stop = function () {
    NET.started = false;
    NET.paused = false;
    [NET.signalWs, NET.relayWs].forEach(socket => { try { socket?._cfwRetry && clearTimeout(socket._cfwRetry); socket && socket.close(); } catch (e) {} });
    NET.signalWs = NET.relayWs = null;
    Object.values(NET.peers).forEach(peer => { try { peer.pc && peer.pc.close(); } catch (e) {} });
    NET.peers = {};
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) {}
  };
  async function signalSend(fp, data) {
    const to = NET.peerCodes[fp];
    if (!to) throw new Error('缺少对方路由号');
    const response = await fetch(NET.api + '/signal/send', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()), body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[fp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data }) });
    if (!response.ok) throw new Error('信令发送失败（HTTP ' + response.status + '）');
  }
  // ICE 候选通常会在一次握手中产生多条；合并成一个信令请求，避免候选风暴占用 Worker 配额。
  function queueIceCandidate(fp, candidate) {
    const peer = NET.peers[fp] || (NET.peers[fp] = {});
    (peer.iceQueue || (peer.iceQueue = [])).push(candidate);
    if (peer.iceTimer) return;
    peer.iceTimer = setTimeout(() => {
      peer.iceTimer = null;
      if (!NET.started || NET.paused) return;
      const batch = (peer.iceQueue || []).splice(0);
      if (batch.length) signalSend(fp, { t: 'ice-batch', c: batch }).catch(() => {});
    }, 120);
  }
  function route(message) {
    const fp = message.from === NET.me.fp && message.fromDeviceId && message.fromDeviceId !== NET.me.deviceId ? 'self:' + message.fromDeviceId : message.from;
    const data = message.data || {};
    if (data.t === 'friend-add') return NET.hooks.onFriendAdd && NET.hooks.onFriendAdd(fp, data.from);
    if (data.t === 'relay') return handleEnvelope(fp, data.env, 'relay');
    if (data.t && String(data.t).startsWith('call-')) {
      if (!NET.isP2PAllowed(fp)) return;
      return NET.hooks.onCallSignal && NET.hooks.onCallSignal(fp, data);
    }
    if (data.t === 'sdp' || data.t === 'sdp-a' || data.t === 'ice' || data.t === 'ice-batch') return handleSignal(fp, data);
  }
  NET.canP2PCall = function (fp) {
    return NET.isP2PAllowed(fp);
  };
  NET.sendCallSignal = function (fp, data) {
    if (!NET.canP2PCall(fp)) return Promise.reject(new Error('仅本地信任好友与自有设备支持 P2P 音视频通话'));
    return signalSend(fp, data);
  };
  async function keyFor(fp) {
    if (NET.keys[fp]) return NET.keys[fp];
    const peer = NET.peerPubs[fp];
    const x = typeof peer === 'string' ? peer : peer && peer.x25519;
    if (!x || !NET.identity) throw new Error('缺少对方 X25519 公钥');
    let shared;
    if (await detectX25519Subtle()) {
      const privateKey = await crypto.subtle.importKey('jwk', NET.identity.privateJwk, { name: 'X25519' }, false, ['deriveBits']);
      const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x }, { name: 'X25519' }, false, []);
      shared = await crypto.subtle.deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256);
    } else {
      // 老 WebView 兜底：纯 JS 标量乘，输出与 WebCrypto deriveBits 逐字节一致
      shared = xjsScalarMult(b64ToBuf(NET.identity.privateJwk.d), b64ToBuf(x));
    }
    const raw = await crypto.subtle.digest('SHA-256', shared);
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    NET.keys[fp] = key;
    return key;
  }
  async function encryptFor(fp, object) {
    const key = await keyFor(fp), iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify(object));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return { iv: bufToB64(iv), ct: bufToB64(cipher) };
  }
  async function decryptFrom(fp, envelope) {
    const key = await keyFor(fp);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(envelope.iv) }, key, b64ToBuf(envelope.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  function handleEnvelope(fp, envelope, via) {
    if(!envelope||typeof envelope.iv!=='string'||typeof envelope.ct!=='string'||envelope.iv.length>256||envelope.ct.length>MAX_ENVELOPE_CHARS)return;
    decryptFrom(fp, envelope).then(object => {
      object._via=via;
      if(object.big){
        NET.chunks[object.big.id]={object,total:object.big.total,field:object.big.field,parts:new Array(object.big.total),got:0};
        object[object.big.field]=null;
        return;
      }
      if(object.t==='chunk'){
        const chunk=NET.chunks[object.bigId];
        if(!chunk||!Number.isInteger(object.seq)||object.seq<0||object.seq>=chunk.total)return;
        if(chunk.parts[object.seq]===undefined)chunk.got++;
        chunk.parts[object.seq]=String(object.part||'');
        if(chunk.got>=chunk.total){
          const complete=chunk.object;delete NET.chunks[object.bigId];
          complete[chunk.field]=chunk.parts.join('');delete complete.big;dispatch(fp,complete);
        }
        return;
      }
      if(object.t==='attachment') { handleAttachmentMeta(fp, object, via); return; }
      if(object.t==='attachment-chunk') { handleAttachmentChunk(fp, object, via); return; }
      if(object.t==='attachment-resume') { resolveAttachmentResume(fp, object); return; }
      if(object.t==='attachment-ack') { resolveAttachmentAck(fp, object); return; }
      dispatch(fp,object);
    }).catch(() => {});
  }
  NET.attachmentRx = {}; // senderFp|fileId -> {meta, parts, received, got, store}
  NET.attachmentTx = {};
  NET.attachmentAckWaiters = {};
  NET.attachmentResumeWaiters = {};
  NET.attachmentResumeCache = {};
  const ATTACHMENT_CHUNK_SIZE = 48000, ATTACHMENT_MAX_CHUNKS = 100000, ATTACHMENT_RX_TIMEOUT = 5 * 60 * 1000, MAX_ENVELOPE_CHARS = 200000;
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
  // 仅是无持久化回退路径的接收端内存保护，不是产品层文件大小上限。
  const ATTACHMENT_MAX_BUFFER_CHARS = 128 * 1024 * 1024;
  function attachmentKey(fp, fileId) { return String(fp)+'|'+String(fileId); }
  function normalizeAttachmentResume(object){
    if(!object||typeof object!=='object'||typeof object.fileId!=='string'||!ATTACHMENT_FILE_ID_RE.test(object.fileId)||!Array.isArray(object.received))return null;
    const total=Number(object.totalChunks);if(!Number.isInteger(total)||total<1||total>ATTACHMENT_MAX_CHUNKS)return null;
    const received=[...new Set(object.received.filter(seq=>Number.isInteger(seq)&&seq>=0&&seq<total))].sort((a,b)=>a-b);
    return {fileId:object.fileId,totalChunks:total,received};
  }
  function waitForAttachmentResume(fp,fileId,timeout=2500){
    const key=attachmentKey(fp,fileId),cached=NET.attachmentResumeCache[key];
    if(cached){delete NET.attachmentResumeCache[key];return Promise.resolve(cached)}
    const previous=NET.attachmentResumeWaiters[key];if(previous){clearTimeout(previous.timer);previous.resolve(null)}
    return new Promise(resolve=>{const timer=setTimeout(()=>{if(NET.attachmentResumeWaiters[key]?.timer===timer)delete NET.attachmentResumeWaiters[key];resolve(null)},timeout);NET.attachmentResumeWaiters[key]={resolve,timer}});
  }
  function resolveAttachmentResume(fp,object){
    const resume=normalizeAttachmentResume(object);if(!resume)return;
    const key=attachmentKey(fp,resume.fileId),waiter=NET.attachmentResumeWaiters[key];
    if(waiter){clearTimeout(waiter.timer);delete NET.attachmentResumeWaiters[key];waiter.resolve(resume);return}
    NET.attachmentResumeCache[key]=resume;setTimeout(()=>{if(NET.attachmentResumeCache[key]===resume)delete NET.attachmentResumeCache[key]},ATTACHMENT_RX_TIMEOUT);
  }
  function receivedAttachmentSeqs(state){
    const total=Number(state?.meta?.totalChunks);if(!Number.isInteger(total)||total<1)return [];
    return Object.keys(state.received||{}).map(Number).filter(seq=>Number.isInteger(seq)&&seq>=0&&seq<total).sort((a,b)=>a-b);
  }
  function announceAttachmentResume(fp,state){
    const meta=state?.meta;if(!meta?.fileId)return Promise.resolve();
    const send=()=>NET.sendTo(fp,{t:'attachment-resume',fileId:meta.fileId,totalChunks:meta.totalChunks,received:receivedAttachmentSeqs(state)}).catch(()=>{});
    const chain=state.store&&state.storeChain;
    return chain&&typeof chain.then==='function'?chain.then(send,send):send();
  }
  function attachmentStore() {
    const store=NET.attachmentStore||globalThis.MobileAttachmentStore;
    return store&&typeof store.begin==='function'&&typeof store.writeChunk==='function'&&typeof store.finish==='function' ? store : null;
  }
  function activateAttachmentStore(state) {
    const store=attachmentStore();
    if(!store||!state.meta||!Number.isFinite(Number(state.meta.size))||state.store===store||state.storeError)return;
    state.store=store;
    const pending=state.parts.map((part,seq)=>part===undefined?null:{seq,part}).filter(Boolean);
    state.parts=[];state.bufferedChars=0;
    state.storeChain=state.storeChain.then(()=>store.begin(state.meta)).then(result=>{
      const received=new Set(Array.isArray(result&&result.received)?result.received.filter(Number.isInteger):[]);
      pending.forEach(item=>received.add(item.seq));
      state.received=Object.create(null);received.forEach(seq=>{state.received[seq]=true});state.got=received.size;
      return pending.reduce((chain,item)=>chain.then(()=>store.writeChunk({...state.meta,seq:item.seq,part:item.part})),Promise.resolve());
    }).catch(error=>{state.storeError=error});
  }
  async function abortAttachmentStore(state) {
    if(!state||!state.store||typeof state.store.abort!=='function'||!state.meta?.fileId)return;
    try{await state.store.abort(state.meta.fileId)}catch(e){}
  }
  function waitForAttachmentAck(fp,fileId,timeout=30000){
    const key=attachmentKey(fp,fileId),previous=NET.attachmentAckWaiters[key];
    if(previous){clearTimeout(previous.timer);previous.reject(new Error('附件确认被新的传输任务替换'))}
    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{if(NET.attachmentAckWaiters[key]?.timer===timer)delete NET.attachmentAckWaiters[key];const error=new Error('等待对端附件确认超时');error.code='ATTACHMENT_ACK_TIMEOUT';reject(error)},timeout);NET.attachmentAckWaiters[key]={resolve,reject,timer}});
  }
  function cancelAttachmentAck(fp,fileId,error){const key=attachmentKey(fp,fileId),waiter=NET.attachmentAckWaiters[key];if(!waiter)return;clearTimeout(waiter.timer);delete NET.attachmentAckWaiters[key];waiter.reject(error||new Error('附件确认已取消'))}
  function resolveAttachmentAck(fp,object){if(!object||!object.fileId)return;const key=attachmentKey(fp,object.fileId),waiter=NET.attachmentAckWaiters[key];if(!waiter)return;clearTimeout(waiter.timer);delete NET.attachmentAckWaiters[key];if(object.state==='complete')waiter.resolve(object);else{const error=new Error(object.error||'对端附件未完成');error.code='ATTACHMENT_REMOTE_FAILED';waiter.reject(error)}}
  function attachmentControlError(message='附件传输已取消',code='ATTACHMENT_CANCELLED'){const error=new Error(message);error.code=code;return error}
  function waitAttachmentResume(tx){if(tx.cancelled)return Promise.reject(attachmentControlError());if(!tx.paused)return Promise.resolve();if(!tx.resumePromise)tx.resumePromise=new Promise((resolve,reject)=>{tx.resumeResolve=resolve;tx.resumeReject=reject});return tx.resumePromise}
  NET.pauseAttachment=function(fileId){const tx=NET.attachmentTx[String(fileId||'')];if(!tx||tx.state==='complete'||tx.state==='failed'||tx.cancelled)return false;tx.paused=true;tx.state='paused';NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(tx.fp,tx);return true};
  NET.resumeAttachment=function(fileId){const tx=NET.attachmentTx[String(fileId||'')];if(!tx||tx.state!=='paused'||tx.cancelled)return false;tx.paused=false;tx.state='sending';if(tx.resumeResolve)tx.resumeResolve();tx.resumePromise=tx.resumeResolve=tx.resumeReject=null;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(tx.fp,tx);return true};
  NET.cancelAttachment=function(fileId){const tx=NET.attachmentTx[String(fileId||'')];if(!tx||tx.state==='complete'||tx.cancelled)return false;tx.cancelled=true;tx.paused=false;tx.state='cancelled';const error=attachmentControlError();cancelAttachmentAck(tx.fp,tx.fileId,error);if(tx.resumeReject)tx.resumeReject(error);tx.resumePromise=tx.resumeResolve=tx.resumeReject=null;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(tx.fp,{...tx,error:error.message});return true};
  function attachmentState(fp, fileId, meta) {
    const key=attachmentKey(fp,fileId), state=NET.attachmentRx[key]||{meta:null,parts:[],received:Object.create(null),got:0,timer:null,store:null,storeChain:Promise.resolve()};
    if(meta) state.meta=Object.assign({},state.meta||{},meta);
    activateAttachmentStore(state);
    clearTimeout(state.timer);
    state.timer=setTimeout(()=>{if(NET.attachmentRx[key]!==state||state.finishing)return;delete NET.attachmentRx[key];abortAttachmentStore(state);NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId,error:'附件接收超时'});},ATTACHMENT_RX_TIMEOUT);
    NET.attachmentRx[key]=state;
    return state;
  }
  NET.noteAttachmentMeta=function(fp,meta){if(meta&&meta.fileId)attachmentState(fp,meta.fileId,meta)};
  async function hashAttachmentRaw(raw){
    if(!globalThis.crypto||!crypto.subtle)return null;
    const binary=atob(String(raw||'').replace(/-/g,'+').replace(/_/g,'/')),bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return [...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  }
  function safeAttachmentMime(value,kind){
    const mime=String(value||'').toLowerCase().split(';')[0].trim();
    if(kind==='img')return /^image\/(png|jpeg|gif|webp|bmp|avif)$/.test(mime)?mime:'image/png';
    if(/^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript)$/.test(mime))return 'application/octet-stream';
    return /^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/.test(mime)?mime:'application/octet-stream';
  }
  async function finishAttachment(fp,state,via) {
    const meta=state.meta;
    if(state.finishing||!meta||!Number.isInteger(meta.totalChunks)||state.got<meta.totalChunks)return;
    state.finishing=true;
    const safeMeta={...meta,mime:safeAttachmentMime(meta.mime,meta.kind)};
    let raw='',dataUrl='';
    let actual=null;
    try{
      if(state.store){await state.storeChain;if(state.storeError)throw state.storeError;const stored=await state.store.finish(safeMeta);if(!stored||typeof stored.dataUrl!=='string')throw new Error('移动附件缓存未完成');dataUrl=stored.dataUrl;const comma=dataUrl.indexOf(',');if(comma<0)throw new Error('附件数据格式无效');raw=dataUrl.slice(comma+1)}
      else {raw=state.parts.join('');dataUrl='data:'+safeMeta.mime+';base64,'+raw}
      const normalized=String(raw||'').replace(/-/g,'+').replace(/_/g,'/'),padding=normalized.endsWith('==')?2:(normalized.endsWith('=')?1:0),byteLength=Math.max(0,Math.floor(normalized.length*3/4)-padding);if(Number.isFinite(Number(meta.size))&&Number(meta.size)>=0&&byteLength!==Number(meta.size))throw new Error('附件大小校验失败');actual=await hashAttachmentRaw(raw);if(meta.sha256&&actual&&String(meta.sha256).toLowerCase()!==actual)throw new Error('附件校验失败');
    }catch(e){clearTimeout(state.timer);delete NET.attachmentRx[attachmentKey(fp,meta.fileId)];await abortAttachmentStore(state);NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:meta.fileId,error:e&&e.message||'附件校验失败'});return}
    clearTimeout(state.timer);
    delete NET.attachmentRx[attachmentKey(fp,safeMeta.fileId)];
    try{const result=NET.hooks.onAttachment&&NET.hooks.onAttachment(fp,Object.assign({},safeMeta,{dataUrl,_via:via}));if(result&&typeof result.then==='function')await result;await NET.sendTo(fp,{t:'attachment-ack',fileId:safeMeta.fileId,state:'complete',sha256:actual||safeMeta.sha256||null})}catch(error){NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:safeMeta.fileId,error:error&&error.message||'附件落盘或确认失败'})}
  }
  function handleAttachmentMeta(fp,object,via) {
    const validationError=validateAttachmentMeta(object);
    if(validationError){NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:object&&object.fileId||null,error:validationError});return}
    const existing=NET.attachmentRx[attachmentKey(fp,object.fileId)];
    if(existing&&existing.meta&&existing.meta.totalChunks!==object.totalChunks){NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:object.fileId,error:'附件分块数量不一致'});return}
    const state=attachmentState(fp,object.fileId,object);
    if(NET.hooks.onAttachmentMeta)NET.hooks.onAttachmentMeta(fp,object);
    announceAttachmentResume(fp,state);
    finishAttachment(fp,state,via);
    if(state.store)state.storeChain.then(()=>finishAttachment(fp,state,via)).catch(()=>{});
  }
  function handleAttachmentChunk(fp,object,via) {
    const validationError=validateAttachmentChunk(object,NET.attachmentRx[attachmentKey(fp,object.fileId)]&&NET.attachmentRx[attachmentKey(fp,object.fileId)].meta);
    if(validationError){NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:object&&object.fileId||null,error:validationError});return}
    const state=attachmentState(fp,object.fileId,{fileId:object.fileId,totalChunks:object.totalChunks});
    if(state.meta&&Number.isInteger(state.meta.totalChunks)&&state.meta.totalChunks!==object.totalChunks)return;
    if(!state.received[object.seq]){state.received[object.seq]=true;state.got++;if(state.store){state.storeChain=state.storeChain.then(()=>state.store.writeChunk({...state.meta,totalChunks:object.totalChunks,seq:object.seq,part:object.part}))}else{state.bufferedChars=Number(state.bufferedChars||0)+object.part.length;if(state.bufferedChars>ATTACHMENT_MAX_BUFFER_CHARS){clearTimeout(state.timer);delete NET.attachmentRx[attachmentKey(fp,object.fileId)];abortAttachmentStore(state);NET.hooks.onAttachmentError&&NET.hooks.onAttachmentError(fp,{fileId:object.fileId,error:'附件接收达到内存保护阈值，当前设备无法持久化接收缓存'});return}state.parts[object.seq]=object.part;}}
    finishAttachment(fp,state,via);
  }
  function dispatch(fp, object) {
    if (object.t === 'space') return NET.hooks.onSpace && NET.hooks.onSpace(fp, object.space);
    if (object.t === 'space-req') return NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp);
    if (NET.hooks.onMessage) NET.hooks.onMessage(fp, object);
  }
  function wireDataChannel(fp, channel) {
    const peer = NET.peers[fp] = NET.peers[fp] || {};
    peer.dc = channel;
    channel.onopen = () => { peer.status = 'direct'; NET.hooks.onStatus && NET.hooks.onStatus(fp, 'direct'); };
    channel.onmessage = event => { try { handleEnvelope(fp, JSON.parse(event.data), 'direct'); } catch (e) {} };
    channel.onclose = () => { if (NET.peers[fp]) { NET.peers[fp].status = 'offline'; NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline'); } };
  }
  function ensurePeerConnection(fp) {
    const old = NET.peers[fp];
    if (old && old.pc && !['closed', 'failed'].includes(old.pc.connectionState)) return old;
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }] });
    const peer = NET.peers[fp] = Object.assign(old || {}, { pc, pendingIce: [], status: 'connecting' });
    pc.onicecandidate = event => { if (event.candidate) queueIceCandidate(fp, event.candidate.toJSON ? event.candidate.toJSON() : event.candidate); };
    pc.ondatachannel = event => wireDataChannel(fp, event.channel);
    pc.onconnectionstatechange = () => { if (['failed', 'disconnected'].includes(pc.connectionState) && peer.status === 'direct') { peer.status = 'offline'; NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline'); } };
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'connecting');
    return peer;
  }
  function connectPeer(fp) {
    if (!NET.isP2PAllowed(fp)) {
      NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
      return;
    }
    if (!NET.started || NET.paused || !NET.peerCodes[fp] || typeof RTCPeerConnection === 'undefined') return;
    const peer = ensurePeerConnection(fp);
    if (peer.dc && ['open', 'connecting'].includes(peer.dc.readyState)) return;
    // Only one side creates the offer; this prevents glare when both apps open a chat together.
    const remoteDeviceId = NET.peerDeviceIds[fp];
    if (remoteDeviceId && NET.me.deviceId) {
      if (String(NET.me.deviceId) > String(remoteDeviceId)) return;
    } else if (String(NET.me.fp) > String(fp)) return;
    const channel = peer.pc.createDataChannel('cfw', { ordered: true });
    wireDataChannel(fp, channel);
    peer.pc.createOffer().then(offer => peer.pc.setLocalDescription(offer)).then(() => {
      const offer = { t: 'sdp', s: peer.pc.localDescription };
      // 首次上线时对端的 WS 可能仍在升级；接口幂等，等待 answer 期间重发一次 offer，
      // 避免静默丢包后永久停留在 connecting。
      peer.offer = offer;
      signalSend(fp, offer).catch(() => {});
      clearTimeout(peer.offerRetry);
      peer.offerRetry = setTimeout(() => {
        if (NET.started && peer.pc.signalingState === 'have-local-offer' && !peer.pc.remoteDescription) signalSend(fp, offer).catch(() => {});
      }, 3500);
    }).catch(() => {});
  }
  NET.connectPeer = connectPeer;
  function handleSignal(fp, data) {
    if (!NET.isP2PAllowed(fp)) return;
    const peer = ensurePeerConnection(fp), pc = peer.pc;
    if (data.t === 'ice' || data.t === 'ice-batch') {
      const candidates = data.t === 'ice-batch' && Array.isArray(data.c) ? data.c : [data.c];
      candidates.filter(Boolean).forEach(candidate => {
        if (pc.remoteDescription) pc.addIceCandidate(candidate).catch(() => {}); else peer.pendingIce.push(candidate);
      });
      return;
    }
    if (data.t === 'sdp') {
      pc.setRemoteDescription(data.s).then(() => Promise.all(peer.pendingIce.splice(0).map(c => pc.addIceCandidate(c).catch(() => {})))).then(() => pc.createAnswer()).then(answer => pc.setLocalDescription(answer)).then(() => signalSend(fp, { t: 'sdp-a', s: pc.localDescription })).catch(() => {});
    } else if (data.t === 'sdp-a') {
      clearTimeout(peer.offerRetry);
      pc.setRemoteDescription(data.s).then(() => Promise.all(peer.pendingIce.splice(0).map(c => pc.addIceCandidate(c).catch(() => {})))).catch(() => {});
    }
  }
  async function sendEnvelope(fp,envelope){
    const peer=NET.peers[fp];
    if(peer&&peer.dc&&peer.dc.readyState==='open'){await waitForDataChannelDrain(peer.dc);peer.dc.send(JSON.stringify(envelope));return 'direct';}
    const to = NET.peerCodes[fp];
    if (!to) throw new Error('路由不可达');
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
    let response;
    try{response = await fetch(NET.api + '/relay/send', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()), body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[fp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data: { t: 'relay', env: envelope } }),signal:controller.signal });}finally{clearTimeout(timer)}
    if (!response.ok) throw new Error('中继发送失败（HTTP ' + response.status + '）');
    const result=await response.json().catch(()=>null);
    if(!result||result.delivered!==true){const error=new Error('对方未在线，消息已保持本地阻塞');error.code='TARGET_OFFLINE';throw error}
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
    return 'relay';
  }
  NET.sendTo = async function (fp, object) {
    const envelope=await encryptFor(fp,object);
    if(envelope.ct.length>64000){
      let field=null,len=0;
      Object.keys(object||{}).forEach(key=>{if(typeof object[key]==='string'&&object[key].length>len){len=object[key].length;field=key;}});
      if(field){
        const id='b'+Date.now()+Math.floor(Math.random()*1e4),data=object[field],big={field,id,total:Math.ceil(data.length/48000)},marker={...object,[field]:null,big};
        await sendEnvelope(fp,await encryptFor(fp,marker));
        for(let i=0;i<big.total;i++)await sendEnvelope(fp,await encryptFor(fp,{t:'chunk',bigId:id,seq:i,part:data.slice(i*48000,(i+1)*48000)}));
        return (NET.peers[fp]?.dc?.readyState==='open')?'direct':'relay';
      }
    }
    return sendEnvelope(fp,envelope);
  };
  NET.sendAttachment = async function (fp,meta,dataSource,options={}) {
    const chunkSize=ATTACHMENT_CHUNK_SIZE,byteChunkSize=Math.floor(chunkSize*3/4),isBlob=dataSource&&typeof dataSource.slice==='function'&&typeof dataSource.arrayBuffer==='function'&&Number.isFinite(Number(dataSource.size));
    let raw='',totalChunks=0;
    if(isBlob){
      const sourceSize=Number(dataSource.size);
      if(Number.isFinite(Number(meta&&meta.size))&&Number(meta.size)!==sourceSize)throw new Error('附件缓存大小与元数据不一致');
      totalChunks=Math.max(1,Math.ceil(sourceSize/byteChunkSize));
    }else{
      const value=String(dataSource||''),comma=value.indexOf(',');
      if(comma<0)throw new Error('附件数据格式无效');
      raw=value.slice(comma+1);totalChunks=Math.max(1,Math.ceil(raw.length/chunkSize));
    }
    if(totalChunks>ATTACHMENT_MAX_CHUNKS)throw new Error('附件分块数量超出协议范围');
    const header=Object.assign({},meta||{},{t:'attachment',totalChunks,chunkSize});
    const tx=NET.attachmentTx[header.fileId]={fileId:header.fileId,fp,totalChunks,sent:0,state:'sending',paused:false,cancelled:false},ack=waitForAttachmentAck(fp,header.fileId);ack.catch(()=>{});NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);
    try{await waitAttachmentResume(tx);if(options.announce!==false)await NET.sendTo(fp,header);const remoteResume=await waitForAttachmentResume(fp,header.fileId),received=new Set(remoteResume&&remoteResume.totalChunks===totalChunks?remoteResume.received:[]);for(let seq=0;seq<totalChunks;seq++){await waitAttachmentResume(tx);if(received.has(seq)){tx.sent=seq+1;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);continue}let part;if(isBlob){const buffer=await dataSource.slice(seq*byteChunkSize,Math.min(Number(dataSource.size),(seq+1)*byteChunkSize)).arrayBuffer();part=bufToB64(new Uint8Array(buffer));}else part=raw.slice(seq*chunkSize,(seq+1)*chunkSize);await sendWithRetry(fp,await encryptFor(fp,{t:'attachment-chunk',fileId:header.fileId,seq,totalChunks,part}));tx.sent=seq+1;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);}await ack;tx.state='complete';NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);return (NET.peers[fp]?.dc?.readyState==='open')?'direct':'relay';}catch(error){cancelAttachmentAck(fp,header.fileId,error);tx.state=error&&error.code==='ATTACHMENT_CANCELLED'?'cancelled':'failed';NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,Object.assign({},tx,{error:error.message}));throw error}finally{setTimeout(()=>{if(NET.attachmentTx[header.fileId]===tx)delete NET.attachmentTx[header.fileId]},10*60*1000)};
  };
  function waitForDataChannelDrain(channel){if(!channel||channel.bufferedAmount<=1024*1024)return Promise.resolve();return new Promise(resolve=>{const done=()=>{clearTimeout(timer);channel.removeEventListener('bufferedamountlow',done);resolve()};const timer=setTimeout(done,10000);channel.bufferedAmountLowThreshold=512*1024;channel.addEventListener('bufferedamountlow',done,{once:true})})}
  async function sendWithRetry(fp,envelope){let lastError;for(let attempt=0;attempt<3;attempt++){try{await sendEnvelope(fp,envelope);return}catch(error){lastError=error;if(error&&error.code==='TARGET_OFFLINE')throw error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,250*(2**attempt)))}}throw lastError||new Error('附件分块发送失败')}
  // 页面隐藏时保留已建立的长连接以免无推送机制的试用端漏消息；仅在回到前台时补建失败槽位。
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') NET.resume(); });
  window.addEventListener('online', () => NET.onNativeNetworkChanged({ online: true, transport: 'browser' }));
  window.addEventListener('offline', () => NET.onNativeNetworkChanged({ online: false, transport: 'browser' }));
})();
