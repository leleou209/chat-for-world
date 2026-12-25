// chat for world · 移动端网络层：X25519/AES-GCM + WebRTC 优先 + Relay 兜底
(function () {
  let ID_KEY = 'cfw-mobile-identity-v1';
  const DEFAULT_API = '';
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
    cloudPeerPubs: {},
    peerAllowP2P: {},
    keys: {},
    chunks: {},
    hooks: {},
    signalWs: null,
    relayWs: null,
    muxMode: false,
    _lastActivityAt: 0,
    serverConns: {},
    started: false,
    paused: false,
    iceServers: [
      { urls: 'stun:stun.chat.bilibili.com:3478' },
      { urls: 'stun:stun.hitv.com:3478' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' }
    ],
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
  NET.fingerprintFromPub = async function (x) {
    if (!x || typeof x !== 'string') throw new Error('缺少有效的 X25519 公钥');
    return fingerprint(x);
  };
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
    _socketEpoch++;
    clearAuthRetryTimers();
    uniqueActiveSockets().forEach(socket => detachSocket(socket, 'stop-server'));
    NET.signalWs = NET.relayWs = null;
    NET.muxMode = false;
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
    const conn = { wsId, api: norm, code: String(code), deviceId: deviceId || NET.me.deviceId || null, sessionToken: null, signalWs: null, relayWs: null, started: true, _resume: null };
    NET.serverConns[wsId] = conn;
    const dev = conn.deviceId ? '&deviceId=' + encodeURIComponent(conn.deviceId) : '';
    const openWs = (kind, attempt = 0) => {
      const slot = kind === 'signal' ? 'signalWs' : 'relayWs';
      const ws = createTransportSocket('cw-' + wsId + '-' + kind, conn.api.replace(/^http/, 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(conn.code) + dev);
      ws.onopen = () => {
        if (!conn.started || conn[slot] !== ws) { detachSocket(ws, 'cw-stale'); return; }
        if (!ws._isNative) {
          clearInterval(ws._cfwPing);
          ws._cfwPing = setInterval(() => {
            if (!conn.started || conn[slot] !== ws) { clearSocketTimers(ws); return; }
            if (ws.readyState === 1) {
              try { ws.send('{"t":"ping"}'); } catch (e) {}
            }
          }, 20000);
        }
      };
      ws.onmessage = ev => {
        try {
          const m = JSON.parse(ev.data);
          if (m && (m.t === 'ping' || (m.from === '__server__' && m.data && m.data.t === 'ping'))) {
            try { if (ws.readyState === 1) ws.send('{"t":"pong"}'); } catch (e2) {}
            return;
          }
          if (m.from !== '__server__') { m._wsId = wsId; m._api = conn.api; route(m); }
        } catch (e) {}
      };
      ws.onclose = () => {
        clearSocketTimers(ws);
        if (!conn.started || NET.serverConns[wsId] !== conn || conn[slot] !== ws) return;
        const delay = Math.min(15000, 1500 * (2 ** Math.min(attempt, 3)));
        ws._cfwRetry = setTimeout(() => {
          if (!conn.started || NET.serverConns[wsId] !== conn || conn[slot] !== ws) return;
          conn[slot] = openWs(kind, attempt + 1);
        }, delay);
      };
      return ws;
    };
    conn._resume = () => {
      if (!conn.started || NET.serverConns[wsId] !== conn) return;
      ['signal', 'relay'].forEach(kind => {
        const slot = kind === 'signal' ? 'signalWs' : 'relayWs';
        const cur = conn[slot];
        if (!cur || cur.readyState === 2 || cur.readyState === 3) {
          if (cur) detachSocket(cur, 'cw-resume');
          conn[slot] = openWs(kind, 0);
        } else if (cur.readyState === 1) {
          try { cur.send('{"t":"ping"}'); } catch (e) {}
          if (kind === 'signal') sendPullPending(cur, 'signal');
        }
      });
    };
    conn.signalWs = openWs('signal', 0);
    conn.relayWs = openWs('relay', 0);
    return conn;
  };
  NET.disconnectCloudWorkspace = function (wsId) {
    const conn = NET.serverConns[wsId];
    if (!conn) return;
    conn.started = false;
    Array.from(new Set([conn.signalWs, conn.relayWs].filter(Boolean))).forEach(ws => detachSocket(ws, 'cw-disconnect'));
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
  function getMlKemLib() {
    return (typeof window !== 'undefined' && window.CFWMLKEM768)
      || (typeof globalThis !== 'undefined' && globalThis.CFWMLKEM768)
      || null;
  }
  function generateMlKemPair() {
    const lib = getMlKemLib();
    if (!lib || typeof lib.keygen !== 'function') return null;
    const kp = lib.keygen();
    return { ek: lib.bytesToB64url(kp.ek), dk: lib.bytesToB64url(kp.dk) };
  }
  NET.ensureIdentity = async function () {
    if (NET.identity) return NET.identity;
    if (!crypto.subtle || !crypto.subtle.generateKey) throw new Error('此设备不支持端到端密钥');
    const saved = readStoredIdentity().value;
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.privateJwk && parsed.publicJwk) {
          const deviceId = parsed.deviceId || newDeviceId();
          let mlkem768 = (parsed.mlkem768 && parsed.mlkem768.ek && parsed.mlkem768.dk) ? parsed.mlkem768 : null;
          let dirty = !parsed.deviceId;
          if (!mlkem768) {
            mlkem768 = generateMlKemPair();
            if (mlkem768) dirty = true;
          }
          const pubObj = { x25519: parsed.publicJwk.x };
          if (mlkem768 && mlkem768.ek) pubObj.mlkem768 = mlkem768.ek;
          NET.identity = { privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, mlkem768, pub: pubObj, fp: parsed.fp || await fingerprint(parsed.publicJwk.x), deviceId };
          if (dirty) persistStoredIdentity(JSON.stringify({ privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, mlkem768, fp: NET.identity.fp, deviceId }));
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
    const mlkem768 = generateMlKemPair();
    const pubObj = { x25519: publicJwk.x };
    if (mlkem768 && mlkem768.ek) pubObj.mlkem768 = mlkem768.ek;
    const id = { privateJwk, publicJwk, mlkem768, pub: pubObj, fp: await fingerprint(publicJwk.x), deviceId: newDeviceId() };
    persistStoredIdentity(JSON.stringify({ privateJwk, publicJwk, mlkem768, fp: id.fp, deviceId: id.deviceId }));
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
    const clear = new TextEncoder().encode(JSON.stringify({ privateJwk: id.privateJwk, publicJwk: id.publicJwk, mlkem768: id.mlkem768 || null, fp: id.fp }));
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
    const mlkem768 = (parsed.mlkem768 && parsed.mlkem768.ek && parsed.mlkem768.dk) ? parsed.mlkem768 : generateMlKemPair();
    const pubObj = { x25519: parsed.publicJwk.x };
    if (mlkem768 && mlkem768.ek) pubObj.mlkem768 = mlkem768.ek;
    NET.identity = { privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, mlkem768, pub: pubObj, fp, deviceId };
    persistStoredIdentity(JSON.stringify({ privateJwk: parsed.privateJwk, publicJwk: parsed.publicJwk, mlkem768, fp, deviceId }));
    return NET.identity;
  };
  // G3-I01：端侧本地密码加密迁移包。
  // v1 与桌面端 client/local-backup.js 逐字节互通；v2 仅在显式包含历史数据时追加本机
  // chats / groups / blockedPeers 字段，PBKDF2(210000, SHA-256) + AES-256-GCM 字节格式不变。
  // v2 历史字段形状与桌面端 client/local-backup.js 对齐：chats 为 {sid: messages[]}，
  // blockedPeers 为 {key: {fp?, cloudNick?, name?, at?}}；同时兼容数组入参。
  function normalizeBackupChats(chats) {
    if (!chats) return {};
    if (Array.isArray(chats)) {
      const out = {};
      chats.forEach(item => { if (item && item.id) out[item.id] = Array.isArray(item.messages) ? item.messages : []; });
      return out;
    }
    return typeof chats === 'object' ? chats : {};
  }
  function normalizeBackupBlocked(blocked) {
    if (!blocked) return {};
    if (Array.isArray(blocked)) {
      const out = {};
      blocked.forEach(item => {
        if (!item) return;
        const key = String(item.fp || item.cloudNick || item.name || '');
        if (key) out[key] = { ...(out[key] || {}), ...item };
      });
      return out;
    }
    return typeof blocked === 'object' ? blocked : {};
  }
  NET.exportLocalBackup = async function (password, extra = {}) {
    if (typeof password !== 'string' || password.length < 8) throw new Error('本地密码至少需要 8 位');
    const id = await NET.ensureIdentity();
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await passwordKey(password, salt, ['encrypt']);
    const chatsPayload = normalizeBackupChats(extra.chats);
    const groupsPayload = Array.isArray(extra.groups) ? extra.groups : [];
    const blockedPayload = normalizeBackupBlocked(extra.blockedPeers);
    const hasHistory = Object.keys(chatsPayload).length > 0 || groupsPayload.length > 0 || Object.keys(blockedPayload).length > 0;
    const includeHistory = extra.includeHistory === true || hasHistory;
    const payload = {
      v: includeHistory ? 2 : 1,
      privateJwk: { kty: 'OKP', crv: 'X25519', x: id.publicJwk.x, d: id.privateJwk.d },
      publicJwk: { kty: 'OKP', crv: 'X25519', x: id.publicJwk.x },
      fp: id.fp,
      localNick: typeof extra.localNick === 'string' ? extra.localNick : '',
      friends: Array.isArray(extra.friends) ? extra.friends : [],
      servers: Array.isArray(extra.servers) ? extra.servers : []
    };
    if (includeHistory) {
      payload.chats = chatsPayload;
      payload.groups = groupsPayload;
      payload.blockedPeers = blockedPayload;
    }
    const clear = new TextEncoder().encode(JSON.stringify(payload));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, clear);
    return {
      format: includeHistory ? 'cfw-local-backup-v2' : 'cfw-local-backup-v1',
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
    if (!obj || (obj.format !== 'cfw-local-backup-v1' && obj.format !== 'cfw-local-backup-v2') || !obj.salt || !obj.iv || !obj.ct) {
      throw new Error('不是有效的 Chat for World 本地迁移包（v1/v2）');
    }
    if (obj.kdf && obj.kdf !== 'PBKDF2-SHA256') throw new Error('不支持的迁移包 KDF 算法');
    if (obj.cipher && obj.cipher !== 'AES-256-GCM') throw new Error('不支持的迁移包加密算法');
    const iterations = Number(obj.iterations);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) {
      throw new Error('迁移包密钥派生迭代次数超出安全范围（100,000–2,000,000）');
    }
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
      version: obj.format === 'cfw-local-backup-v2' ? 2 : 1,
      localNick: typeof parsed.localNick === 'string' ? parsed.localNick : '',
      friends: Array.isArray(parsed.friends) ? parsed.friends : [],
      servers: Array.isArray(parsed.servers) ? parsed.servers : [],
      chats: parsed.chats !== undefined ? parsed.chats : {},
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      blockedPeers: parsed.blockedPeers !== undefined ? parsed.blockedPeers : {}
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
  let _authInFlight = null;
  let _authInFlightKey = '';
  let _socketEpoch = 0;
  let _iceFetchedAt = 0;
  let _iceApi = '';
  let _iceInFlight = null;
  const DEFAULT_ICE_SERVERS = [
    { urls: 'stun:stun.chat.bilibili.com:3478' },
    { urls: 'stun:stun.hitv.com:3478' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' }
  ];
  NET.getRtcConfig = function () {
    const list = Array.isArray(NET.iceServers) && NET.iceServers.length ? NET.iceServers : DEFAULT_ICE_SERVERS;
    return { iceServers: list.map(s => Object.assign({}, s)), iceCandidatePoolSize: 2 };
  };
  NET.refreshIceServers = async function (force = false) {
    if (!NET.api || !NET.me.code) return NET.iceServers;
    const now = Date.now();
    if (!force && _iceApi === NET.api && _iceFetchedAt && now - _iceFetchedAt < 30 * 60 * 1000) return NET.iceServers;
    if (_iceInFlight) return _iceInFlight;
    const reqApi = NET.api;
    const run = (async () => {
      try {
        await ensureAuthReady();
        const doGet = () => timedFetch(reqApi + '/relay/ice', {
          method: 'GET',
          headers: NET.authHeaders()
        }, 8000);
        let resp = await doGet();
        if (resp.status === 401) {
          const tok = await NET.authenticate(true).catch(() => null);
          if (tok) resp = await doGet();
        }
        if (resp.ok) {
          const data = await resp.json().catch(() => null);
          if (data && data.ok && Array.isArray(data.iceServers) && data.iceServers.length && NET.api === reqApi) {
            NET.iceServers = data.iceServers;
            _iceFetchedAt = Date.now();
            _iceApi = reqApi;
          }
        }
      } catch (e) {}
      return NET.iceServers;
    })().finally(() => { if (_iceInFlight === run) _iceInFlight = null; });
    _iceInFlight = run;
    return run;
  };
  NET._watchedCodes = [];
  NET.setApi = base => {
    const next = normalizeApi(base);
    if (next !== NET.api) {
      NET.sessionToken = null;
      NET.sessionExpiresAt = 0;
      _authInFlight = null;
      _authInFlightKey = '';
      _iceFetchedAt = 0;
      _iceApi = '';
      NET.iceServers = DEFAULT_ICE_SERVERS.slice();
    }
    NET.api = next;
  };
  NET.setMe = data => { NET.me = Object.assign({}, NET.me, data || {}); };
  NET.knownOwnDevices = new Set();
  NET.isP2PAllowed = function (fp) {
    if (!fp) return false;
    if (NET.peerAllowP2P[fp] === true) return true;
    const s = String(fp);
    return s.startsWith('self:') && NET.knownOwnDevices.has(s.slice(5));
  };
  NET.clearPeers = function () {
    Object.values(NET.peers).forEach(p => {
      try {
        p && p.connectTimer && clearTimeout(p.connectTimer);
        p && p.disconnectTimer && clearTimeout(p.disconnectTimer);
        p && p.offerRetry && clearTimeout(p.offerRetry);
        p && p.iceTimer && clearTimeout(p.iceTimer);
        p && p.dcPingTimer && typeof clearInterval === 'function' && clearInterval(p.dcPingTimer);
        p && p.pc && p.pc.close();
      } catch (e) {}
    });
    NET.peers = {}; NET.peerCodes = {}; NET.peerDeviceIds = {}; NET.peerPubs = {}; NET.cloudPeerPubs = {}; NET.peerAllowP2P = {}; NET.keys = {};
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
  // 只读云端好友公钥注册表（仅供 E2E 控制帧加解密，严禁开启 allowP2P 或触发 ICE）
  NET.registerCloudPeerPub = function (fp, data) {
    if (!fp || !data) return;
    const prev = (NET.cloudPeerPubs[fp] && typeof NET.cloudPeerPubs[fp] === 'object') ? NET.cloudPeerPubs[fp] : {};
    const nextPub = data.pub || (data.x25519 ? { x25519: data.x25519 } : prev.pub || null);
    const prevX = typeof prev.pub === 'string' ? prev.pub : (prev.pub && prev.pub.x25519);
    const nextX = typeof nextPub === 'string' ? nextPub : (nextPub && nextPub.x25519);
    NET.cloudPeerPubs[fp] = {
      code: data.code || prev.code || null,
      pub: nextPub,
      name: data.name || prev.name || null,
      api: data.api ? normalizeApi(data.api) : (prev.api || null)
    };
    if (prevX !== nextX) delete NET.keys[fp];
  };
  NET.setPeerP2PAllowed = function (fp, allowed) {
    NET.peerAllowP2P[fp] = !!allowed;
    if (!allowed && NET.peers[fp]) {
      teardownMobilePeerPC(fp);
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
  const _nativeHttpPending = new Map();
  let _nativeHttpSeq = 0;
  function hasNativeHttpBridge() {
    try {
      return !!(window.CfwNative && typeof window.CfwNative.httpRequest === 'function');
    } catch (e) {
      return false;
    }
  }
  function canUseNativeHttp(url, opts) {
    if (!hasNativeHttpBridge()) return false;
    const u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) return false;
    const body = opts && opts.body;
    if (body !== undefined && body !== null && typeof body !== 'string') return false;
    return true;
  }
  function normalizeHttpHeadersObj(rawHeaders) {
    const out = {};
    if (!rawHeaders) return out;
    if (typeof Headers === 'function' && rawHeaders instanceof Headers) {
      rawHeaders.forEach((v, k) => { out[String(k)] = String(v); });
      return out;
    }
    if (Array.isArray(rawHeaders)) {
      rawHeaders.forEach(pair => {
        if (Array.isArray(pair) && pair.length >= 2 && pair[0] != null) {
          out[String(pair[0])] = String(pair[1] ?? '');
        }
      });
      return out;
    }
    if (typeof rawHeaders === 'object') {
      Object.entries(rawHeaders).forEach(([k, v]) => {
        if (v !== undefined && v !== null) out[String(k)] = String(v);
      });
    }
    return out;
  }
  window.__cfwNativeHttpDone = function (reqId, resultJson) {
    const id = String(reqId || '');
    const pending = _nativeHttpPending.get(id);
    if (!pending) return;
    _nativeHttpPending.delete(id);
    clearTimeout(pending.timer);
    if (pending.cleanup) pending.cleanup();
    let data = null;
    if (resultJson && typeof resultJson === 'object') {
      data = resultJson;
    } else if (typeof resultJson === 'string') {
      const trimmed = resultJson.trim();
      if (trimmed.startsWith('{')) {
        try { data = JSON.parse(trimmed); } catch (e) {}
      }
      if (!data) {
        try { data = JSON.parse(decodeBase64Utf8(trimmed)); } catch (e) {}
      }
    }
    if (!data || typeof data !== 'object') {
      pending.reject(new Error('Native HTTP invalid response'));
      return;
    }
    const status = Number(data.status) || 0;
    if (data.error && status <= 0) {
      const msg = String(data.error || 'Native HTTP failed');
      const err = new Error(msg);
      if (/timeout|timed out|abort/i.test(msg)) {
        err.code = 'REQUEST_TIMEOUT';
        err.name = 'AbortError';
      }
      pending.reject(err);
      return;
    }
    const ok = typeof data.ok === 'boolean' ? data.ok : (status >= 200 && status < 300);
    const statusText = String(data.statusText || '');
    const lowerHeaders = Object.create(null);
    if (data.headers && typeof data.headers === 'object') {
      Object.entries(data.headers).forEach(([k, v]) => {
        lowerHeaders[String(k).toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v ?? '');
      });
    }
    const bodyText = typeof data.body === 'string'
      ? data.body
      : (typeof data.bodyB64 === 'string' ? decodeBase64Utf8(data.bodyB64) : '');
    pending.resolve({
      ok,
      status,
      statusText,
      headers: {
        get(k) {
          const lk = String(k || '').toLowerCase();
          return Object.prototype.hasOwnProperty.call(lowerHeaders, lk) ? lowerHeaders[lk] : null;
        },
        has(k) {
          return Object.prototype.hasOwnProperty.call(lowerHeaders, String(k || '').toLowerCase());
        },
        entries() { return Object.entries(lowerHeaders); }
      },
      async text() { return bodyText; },
      async json() { return JSON.parse(bodyText); },
      async arrayBuffer() { return new TextEncoder().encode(bodyText).buffer; }
    });
  };
  function nativeHttpFetch(url, opts = {}, timeoutMs = 12000) {
    if (!hasNativeHttpBridge()) {
      return fetch(url, opts);
    }
    const signal = opts && opts.signal;
    if (signal && signal.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    }
    const reqId = 'h-' + (++_nativeHttpSeq) + '-' + Date.now().toString(36);
    const method = String((opts && opts.method) || 'GET').toUpperCase();
    const headersObj = normalizeHttpHeadersObj(opts && opts.headers);
    const bodyStr = (opts && typeof opts.body === 'string') ? opts.body : '';
    const effectiveTimeout = Math.max(1000, Math.min(60000, Number(timeoutMs) || 12000));
    return new Promise((resolve, reject) => {
      let onAbort = null;
      const cleanup = () => {
        if (signal && onAbort) {
          try { signal.removeEventListener('abort', onAbort); } catch (e) {}
        }
      };
      const timer = setTimeout(() => {
        if (!_nativeHttpPending.delete(reqId)) return;
        cleanup();
        const err = new Error('Native HTTP request timeout');
        err.code = 'REQUEST_TIMEOUT';
        err.name = 'AbortError';
        reject(err);
      }, effectiveTimeout + 2500);
      if (signal) {
        onAbort = () => {
          if (!_nativeHttpPending.delete(reqId)) return;
          clearTimeout(timer);
          cleanup();
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }
      _nativeHttpPending.set(reqId, { resolve, reject, timer, cleanup });
      try {
        const accepted = window.CfwNative.httpRequest(
          reqId,
          method,
          String(url),
          JSON.stringify(headersObj),
          bodyStr,
          effectiveTimeout
        );
        if (accepted === false) {
          if (_nativeHttpPending.delete(reqId)) {
            clearTimeout(timer);
            cleanup();
            reject(new Error('Native HTTP request rejected'));
          }
        }
      } catch (err) {
        if (_nativeHttpPending.delete(reqId)) {
          clearTimeout(timer);
          cleanup();
          reject(err);
        }
      }
    });
  }
  NET.nativeFetch = nativeHttpFetch;
  NET.hasNativeHttp = hasNativeHttpBridge;
  async function timedFetch(url, opts = {}, timeoutMs = 12000) {
    if (canUseNativeHttp(url, opts)) {
      return nativeHttpFetch(url, opts, timeoutMs);
    }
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
    if (!NET.api || !NET.me.code) return null;
    if (!force && NET.sessionToken && NET.sessionExpiresAt > Date.now() + 60000) return NET.sessionToken;
    const reqApi = NET.api;
    const reqCode = NET.me.code;
    const reqDevice = NET.me.deviceId || null;
    const key = reqApi + '|' + reqCode + '|' + (reqDevice || '');
    if (_authInFlight && _authInFlightKey === key) return _authInFlight;
    _authInFlightKey = key;
    const run = (async () => {
      const chRes = await timedFetch(reqApi + '/registry/auth/challenge', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: reqCode, deviceId: reqDevice })
      });
      NET.lastAuthStatus = chRes.status;
      const ch = await chRes.json().catch(() => null);
      if (!chRes.ok || !ch || !ch.ok) return null;
      const sharedBytes = await NET.deriveSharedBytes(ch.serverEphemPub);
      const hmacKey = await crypto.subtle.importKey('raw', sharedBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      const msg = `cfw-auth-v1:${ch.challengeId}:${ch.code}:${reqDevice || ''}:${ch.nonce}`;
      const sig = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(msg));
      const proof = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
      const vRes = await timedFetch(reqApi + '/registry/auth/verify', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: ch.code, challengeId: ch.challengeId, deviceId: reqDevice, proof })
      });
      NET.lastAuthStatus = vRes.status;
      const v = await vRes.json().catch(() => null);
      if (!vRes.ok || !v || !v.ok || !v.token) return null;
      if (NET.api !== reqApi || NET.me.code !== reqCode) return null;
      NET.sessionToken = v.token;
      NET.sessionExpiresAt = Number(v.expiresAt) || (Date.now() + 10 * 60 * 60 * 1000);
      syncMobilePqcKey(reqApi, reqCode, v.token).catch(() => null);
      return NET.sessionToken;
    })().finally(() => {
      if (_authInFlight === run) { _authInFlight = null; _authInFlightKey = ''; }
    });
    _authInFlight = run;
    return run;
  };
  const _mobilePqcSynced = new Set();
  async function syncMobilePqcKey(apiBase, code, token) {
    if (!apiBase || !code || !token) return;
    const id = NET.identity || await NET.ensureIdentity().catch(() => null);
    const ek = id && id.pub && typeof id.pub.mlkem768 === 'string' ? id.pub.mlkem768.trim() : '';
    if (!ek || ek.length !== 1579) return;
    const syncKey = apiBase + '|' + code + '|' + ek.slice(0, 24);
    if (_mobilePqcSynced.has(syncKey)) return;
    const res = await timedFetch(apiBase + '/registry/pqc-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ code, mlkem768: ek })
    }).catch(() => null);
    if (res && (res.ok || res.status === 404)) _mobilePqcSynced.add(syncKey);
  }
  NET.uploadPrekeys = async function (code, publicBundle) {
    if (!API || !code || !publicBundle || !publicBundle.spk) return { ok: false, error: 'missing_prekeys' };
    await ensureAuthReady();
    const res = await timedFetch(API + '/registry/prekeys', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify(Object.assign({ code }, publicBundle))
    }).catch(() => null);
    return res ? await res.json().catch(() => ({ ok: false })) : { ok: false, error: 'network_error' };
  };
  NET.fetchPeerPrekeys = async function (peerCode) {
    if (!API || !peerCode) return { ok: false, error: 'missing_code' };
    await ensureAuthReady();
    const res = await timedFetch(API + '/registry/prekeys?code=' + encodeURIComponent(String(peerCode)), {
      method: 'GET',
      headers: NET.authHeaders()
    }).catch(() => null);
    return res ? await res.json().catch(() => ({ ok: false })) : { ok: false, error: 'network_error' };
  };
  async function ensureAuthReady() {
    if (!NET.me.code) return null;
    if (!NET.sessionToken || Date.now() > (Number(NET.sessionExpiresAt) || 0) - 60000) {
      await NET.authenticate(true).catch(() => null);
    }
    return NET.sessionToken;
  }
  function notifyServerState() {
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) {}
  }

  /* ---------- Transport v2: Native Java WebSocket Adapter & /mux/ws Auto-Negotiation ---------- */
  const _nativeSockets = new Map();
  let _nativeSeq = 0;
  function decodeBase64Utf8(b64) {
    if (!b64) return '';
    try {
      const normalized = String(b64).replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      if (typeof TextDecoder === 'function') {
        return new TextDecoder('utf-8').decode(bytes);
      }
      try { return decodeURIComponent(escape(binary)); } catch (e) { return binary; }
    } catch (e) {
      return '';
    }
  }
  window.__cfwNativeWsEvent = function (connId, eventType, payloadB64) {
    const sock = _nativeSockets.get(connId);
    if (!sock) return;
    const text = decodeBase64Utf8(payloadB64);
    if (eventType === 'open') {
      const wasOpen = sock.readyState === 1;
      sock.readyState = 1;
      sock._nativeReconnecting = false;
      if (!wasOpen) {
        try { sock.onopen && sock.onopen({}); } catch (e) {}
      }
      return;
    }
    if (eventType === 'reconnecting') {
      // 原生类 :MSF 层正在自主退避重连，保留 sock 句柄避免 JS 侧并发重复建连
      if (sock.readyState === 3) return;
      sock.readyState = 0;
      sock._nativeReconnecting = true;
      _hasDisconnectedSinceOpen = true;
      notifyServerState();
      return;
    }
    if (eventType === 'message') {
      if (sock.readyState === 3) return;
      try { sock.onmessage && sock.onmessage({ data: text }); } catch (e) {}
      return;
    }
    if (eventType === 'error') {
      try { sock.onerror && sock.onerror({ message: text || 'native-ws-error' }); } catch (e) {}
      return;
    }
    if (eventType === 'close') {
      if (sock._nativeCloseGuard) { clearTimeout(sock._nativeCloseGuard); sock._nativeCloseGuard = null; }
      _nativeSockets.delete(connId);
      if (sock.readyState === 3) return;
      sock.readyState = 3;
      let code = 1006, reason = '';
      if (text) {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object') {
            code = Number(parsed.code) || 1006;
            reason = String(parsed.reason || '');
          } else {
            reason = text;
          }
        } catch (e) {
          reason = text;
        }
      }
      try { sock.onclose && sock.onclose({ code, reason }); } catch (e) {}
    }
  };
  function hasNativeWsBridge() {
    try {
      return !!(window.CfwNative
        && typeof window.CfwNative.wsSupported === 'function'
        && window.CfwNative.wsSupported()
        && typeof window.CfwNative.wsOpen === 'function');
    } catch (e) {
      return false;
    }
  }
  function createTransportSocket(slotKey, url) {
    if (hasNativeWsBridge()) {
      const connId = String(slotKey || 'ws') + '-' + (++_nativeSeq);
      const sock = {
        _isNative: true,
        _connId: connId,
        _nativeCloseGuard: null,
        url,
        readyState: 0,
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        send(data) {
          if (sock.readyState !== 1) throw new Error('Native WebSocket is not open');
          const text = typeof data === 'string' ? data : String(data);
          const ok = window.CfwNative.wsSend(connId, text);
          if (ok === false) throw new Error('Native wsSend failed');
        },
        close(code = 1000, reason = '') {
          if (sock.readyState === 2 || sock.readyState === 3) return;
          sock.readyState = 3;
          const numericCode = Number(code) || 1000;
          const strReason = String(reason || '');
          clearTimeout(sock._nativeCloseGuard);
          sock._nativeCloseGuard = null;
          _nativeSockets.delete(connId);
          try { window.CfwNative.wsClose(connId, numericCode, strReason); } catch (e) {}
          const oncloseCb = sock.onclose;
          if (oncloseCb) {
            setTimeout(() => {
              try { oncloseCb({ code: numericCode, reason: strReason }); } catch (e) {}
            }, 0);
          }
        }
      };
      _nativeSockets.set(connId, sock);
      let opened = false;
      try { opened = !!window.CfwNative.wsOpen(connId, url); } catch (e) { opened = false; }
      if (!opened) {
        _nativeSockets.delete(connId);
        sock.readyState = 3;
        setTimeout(() => {
          try { sock.onerror && sock.onerror({ message: 'wsOpen-failed' }); } catch (e) {}
          try { sock.onclose && sock.onclose({ code: 1006, reason: 'wsOpen-failed' }); } catch (e) {}
        }, 0);
      }
      return sock;
    }
    return new WebSocket(url);
  }

  const _muxSupport = {}; // normalizeApi(api) -> 'yes' | 'no' | undefined
  const _muxHealthCap = {}; // normalizeApi(api) -> true | false | undefined
  const _muxFailCount = {}; // normalizeApi(api) -> consecutive pre-open fail count
  const WS_PING_INTERVAL_MS = 18000;
  const WS_STALE_PROBE_MS = 75000;
  const WS_PROBE_TIMEOUT_MS = 9000;
  const BG_REGISTRY_HEARTBEAT_GAP_MS = 45000;
  let _hasDisconnectedSinceOpen = false;
  let _everOpenedAny = false;
  let _lastHiddenAt = 0;
  let _lastResumeHookAt = 0;
  let _lastResumeCallAt = 0;
  let _lastBgRegistryHbAt = 0;
  function sendPullPending(socket, kind) {
    if (!socket || socket.readyState !== 1) return;
    if (kind !== 'signal' && kind !== 'mux') return;
    const frame = kind === 'mux' ? { _ch: 'signal', t: 'pull-pending' } : { t: 'pull-pending' };
    try { socket.send(JSON.stringify(frame)); } catch (e) {}
  }
  function sendBackgroundRegistryHeartbeat(force = false) {
    if (!NET.started || NET.paused || !NET.api || !NET.me.code || !NET.sessionToken) return;
    const now = Date.now();
    if (!force && now - _lastBgRegistryHbAt < BG_REGISTRY_HEARTBEAT_GAP_MS) return;
    _lastBgRegistryHbAt = now;
    const payload = { code: NET.me.code };
    if (NET.me.deviceId) {
      payload.deviceId = NET.me.deviceId;
      payload.platform = 'android';
      payload.deviceLabel = '我的手机';
    }
    timedFetch(NET.api + '/registry/heartbeat', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify(payload)
    }, 10000).catch(() => {});
  }
  NET.setServerCapabilities = function (api, caps) {
    const key = normalizeApi(api);
    if (!key || !caps || typeof caps !== 'object') return;
    if (caps.muxWs === true) {
      _muxSupport[key] = 'yes';
      _muxHealthCap[key] = true;
      _muxFailCount[key] = 0;
    } else if (caps.muxWs === false) {
      _muxSupport[key] = 'no';
      _muxHealthCap[key] = false;
    }
  };
  function shouldUseMux(api) {
    const key = normalizeApi(api);
    return _muxSupport[key] !== 'no';
  }
  function uniqueActiveSockets() {
    return Array.from(new Set([NET.signalWs, NET.relayWs].filter(Boolean)));
  }
  function activeSocketKinds() {
    if (NET.signalWs && NET.signalWs === NET.relayWs) return ['mux'];
    if (!NET.signalWs && !NET.relayWs && shouldUseMux(NET.api)) return ['mux'];
    return ['signal', 'relay'];
  }
  function getSlotSocket(kind) {
    return kind === 'mux' ? (NET.relayWs || NET.signalWs) : NET[socketSlot(kind)];
  }
  function isCurrentSocket(kind, socket) {
    if (!socket) return false;
    return kind === 'mux' ? (NET.signalWs === socket || NET.relayWs === socket) : NET[socketSlot(kind)] === socket;
  }
  function clearSlotSocket(kind, socket) {
    if (kind === 'mux') {
      if (NET.signalWs === socket) NET.signalWs = null;
      if (NET.relayWs === socket) NET.relayWs = null;
    } else {
      const slot = socketSlot(kind);
      if (NET[slot] === socket) NET[slot] = null;
    }
  }
  function setSlotSocket(kind, socket) {
    if (kind === 'mux') {
      NET.muxMode = true;
      NET.signalWs = socket;
      NET.relayWs = socket;
    } else {
      NET.muxMode = false;
      NET[socketSlot(kind)] = socket;
    }
  }
  function connectAllSockets(attempt = 0, reason = 'connect') {
    if (!NET.api || !NET.me.code) return;
    if (shouldUseMux(NET.api)) {
      NET.muxMode = true;
      connectSocket('mux', attempt, reason);
    } else {
      NET.muxMode = false;
      connectSocket('signal', attempt, reason);
      connectSocket('relay', attempt, reason);
    }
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
    try { socket && socket._cfwProbeTimer && clearTimeout(socket._cfwProbeTimer); } catch (e) {}
    try { socket && socket._nativeCloseGuard && clearTimeout(socket._nativeCloseGuard); } catch (e) {}
  }
  function sendWatchPeers(socket) {
    if (!socket || socket.readyState !== 1) return;
    if (!Array.isArray(NET._watchedCodes) || !NET._watchedCodes.length) return;
    try { socket.send(JSON.stringify({ t: 'watch', codes: NET._watchedCodes })); } catch (e) {}
  }
  NET.watchPeers = function (codes) {
    const list = Array.from(new Set((Array.isArray(codes) ? codes : []).map(c => String(c || '').trim()).filter(Boolean)));
    NET._watchedCodes = list;
    sendWatchPeers(NET.relayWs);
  };
  NET.ackSignal = function (sigIdOrIds, wsOrWsId = null) {
    const ids = (Array.isArray(sigIdOrIds) ? sigIdOrIds : [sigIdOrIds])
      .map(id => String(id || '').trim())
      .filter(Boolean);
    if (!ids.length) return false;
    let sock = null;
    if (wsOrWsId && typeof wsOrWsId === 'object' && typeof wsOrWsId.send === 'function') {
      sock = wsOrWsId;
    } else if (typeof wsOrWsId === 'string' && NET.serverConns[wsOrWsId]) {
      sock = NET.serverConns[wsOrWsId].signalWs;
    } else {
      sock = NET.signalWs;
    }
    if (!sock || sock.readyState !== 1) return false;
    const isMux = sock === NET.signalWs && (NET.muxMode || (NET.signalWs && NET.signalWs === NET.relayWs));
    const frame = isMux ? { _ch: 'signal', t: 'signal-ack', ids } : { t: 'signal-ack', ids };
    try {
      sock.send(JSON.stringify(frame));
      return true;
    } catch (e) {
      return false;
    }
  };
  NET.queryPresence = async function (codes) {
    const list = Array.from(new Set((Array.isArray(codes) ? codes : []).map(c => String(c || '').trim()).filter(Boolean)));
    if (!list.length || !NET.api || !NET.me.code) return { ok: true, online: {} };
    await ensureAuthReady();
    const doPost = () => timedFetch(NET.api + '/relay/presence', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ codes: list })
    }, 10000);
    let response = await doPost();
    if (response.status === 401) {
      const tok = await NET.authenticate(true).catch(() => null);
      if (tok) response = await doPost();
    }
    if (response.status === 404) return { ok: false, unsupported: true };
    if (!response.ok) return { ok: false, status: response.status };
    const data = await response.json().catch(() => null);
    if (!data || !data.ok) return { ok: false, status: response.status };
    return { ok: true, online: data.online || {} };
  };
  NET.resolvePeers = async function (peers) {
    const list = (Array.isArray(peers) ? peers : []).map(p => ({
      fp: String(p && p.fp || '').trim(),
      pubX25519: String(p && p.pubX25519 || '').trim()
    })).filter(p => p.fp && p.pubX25519).slice(0, 50);
    if (!list.length || !NET.api || !NET.me.code) return { ok: true, peers: [] };
    await ensureAuthReady();
    const doPost = () => timedFetch(NET.api + '/registry/resolve-peers', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ peers: list })
    }, 10000);
    let response = await doPost();
    if (response.status === 401) {
      const tok = await NET.authenticate(true).catch(() => null);
      if (tok) response = await doPost();
    }
    if (response.status === 404) return { ok: false, unsupported: true };
    if (!response.ok) return { ok: false, status: response.status };
    const data = await response.json().catch(() => null);
    if (!data || !data.ok) return { ok: false, status: response.status };
    return { ok: true, peers: Array.isArray(data.peers) ? data.peers : [] };
  };
  function handleServerControlMessage(d) {
    if (!d || typeof d !== 'object') return;
    if (d.t === 'pong' || d.t === 'hello') return;
    if (d.t === 'presence' && d.code != null) {
      NET.hooks.onPresence && NET.hooks.onPresence(String(d.code), !!d.online);
      return;
    }
    if (d.t === 'presence-batch' && d.online && typeof d.online === 'object') {
      Object.entries(d.online).forEach(([c, on]) => {
        NET.hooks.onPresence && NET.hooks.onPresence(String(c), !!on);
      });
    }
  }
  function detachSocket(socket, closeReason = '') {
    if (!socket) return;
    clearSocketTimers(socket);
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      if (socket.readyState === 1 || socket.readyState === 0) {
        if (closeReason) socket.close(1000, closeReason);
        else socket.close();
      }
    } catch (e) {}
  }
  function openSocketNow(kind, attempt = 0, reason = 'connect') {
    if (!NET.me.code || !NET.started || NET.paused) return null;
    const reqApiKey = normalizeApi(NET.api);
    if (kind === 'mux') {
      uniqueActiveSockets().forEach(s => detachSocket(s, 'superseded'));
      NET.signalWs = NET.relayWs = null;
    } else {
      const slot = socketSlot(kind);
      const prev = NET[slot];
      if (prev) {
        const wasShared = NET.signalWs === prev && NET.relayWs === prev;
        detachSocket(prev, 'superseded');
        if (wasShared) NET.signalWs = NET.relayWs = null;
        else NET[slot] = null;
      }
    }
    let curAttempt = attempt;
    let socket;
    console.log('[CFW-WS] open', kind, 'attempt=' + attempt, 'reason=' + reason);
    try { socket = createTransportSocket(kind, signalUrl(kind)); } catch (e) { notifyServerState(); return null; }
    socket._cfwOpenedAt = Date.now();
    socket._cfwLastPongAt = Date.now();
    socket._cfwEverOpened = false;
    socket._cfwGotServerFrame = false;
    socket.onmessage = event => {
      const now = Date.now();
      socket._cfwLastPongAt = now;
      NET._lastActivityAt = now;
      if (socket._cfwProbeTimer) {
        clearTimeout(socket._cfwProbeTimer);
        socket._cfwProbeTimer = null;
      }
      try {
        const message = JSON.parse(event.data);
        if (!message) return;
        // 仅在真正收到服务端帧（hello/pong/msg 等）后清零退避计数，彻底阻断 101 -> 立刻 close(1013/1008) 的 250ms 重连风暴
        if (!socket._cfwGotServerFrame) {
          socket._cfwGotServerFrame = true;
          curAttempt = 0;
          if (kind === 'mux') {
            _muxSupport[reqApiKey] = 'yes';
            _muxFailCount[reqApiKey] = 0;
          }
        }
        if (message.from === '__server__') {
          const ctrl = message.data || message;
          if (ctrl && ctrl.t === 'ping') {
            try { if (socket.readyState === 1) socket.send('{"t":"pong"}'); } catch (e2) {}
            return;
          }
          handleServerControlMessage(ctrl);
          return;
        }
        if (!message.from && message.t === 'ping') {
          try { if (socket.readyState === 1) socket.send('{"t":"pong"}'); } catch (e2) {}
          return;
        }
        if (!message.from && (message.t === 'pong' || message.t === 'hello' || message.t === 'presence' || message.t === 'presence-batch')) {
          handleServerControlMessage(message);
          return;
        }
        message._api = NET.api;
        route(message);
      } catch (e) {}
    };
    socket.onopen = () => {
      if (!isCurrentSocket(kind, socket)) {
        detachSocket(socket, 'stale-open');
        return;
      }
      console.log('[CFW-WS] opened', kind, 'native=' + !!socket._isNative);
      socket._cfwEverOpened = true;
      _everOpenedAny = true;
      const now = Date.now();
      socket._cfwLastPongAt = now;
      NET._lastActivityAt = now;
      clearInterval(socket._cfwPing);
      socket._cfwPing = setInterval(() => {
        if (!isCurrentSocket(kind, socket)) {
          clearSocketTimers(socket);
          return;
        }
        // 原生 Java WebSocket 由 NativeWsClient 后台线程维护心跳与断链判定，禁止 WebView JS 冻结恢复后误杀健康连接
        if (socket._isNative) return;
        // 避免后台冻结/时钟抖动恢复后直接误杀健康连接：先发 ping 探活，9 秒无响应才判定断链
        const idleMs = Date.now() - (socket._cfwLastPongAt || 0);
        if (idleMs > WS_STALE_PROBE_MS) {
          if (!socket._cfwProbeTimer) {
            const beforeProbe = socket._cfwLastPongAt || 0;
            try { if (socket.readyState === 1) socket.send('{"t":"ping"}'); } catch (e) { try { socket.close(); } catch (e2) {} return; }
            socket._cfwProbeTimer = setTimeout(() => {
              socket._cfwProbeTimer = null;
              if (!isCurrentSocket(kind, socket) || socket.readyState !== 1) return;
              if ((socket._cfwLastPongAt || 0) <= beforeProbe) {
                console.log('[CFW-WS] ping-stale-close', kind, 'gap=' + (Date.now() - (socket._cfwLastPongAt || 0)));
                try { socket.close(); } catch (e) {}
              }
            }, WS_PROBE_TIMEOUT_MS);
          }
          return;
        }
        try { if (socket.readyState === 1) socket.send('{"t":"ping"}'); } catch (e) {}
      }, WS_PING_INTERVAL_MS);
      if (kind === 'relay' || kind === 'mux') sendWatchPeers(socket);
      if (kind === 'signal' || kind === 'mux') {
        NET.refreshIceServers().catch(() => {});
        const needReset = !!NET._pendingP2PReset;
        NET._pendingP2PReset = false;
        Object.keys(NET.peerCodes).forEach(fp => {
          if (!NET.isP2PAllowed(fp)) return;
          if (needReset) {
            teardownMobilePeerPC(fp);
            signalSend(fp, { t: 'p2p-ready', reset: true }).catch(() => {});
            if (isP2POfferer(fp)) connectPeer(fp, { forceOffer: true });
            return;
          }
          const cur = NET.peers[fp];
          if (cur && cur.dc && cur.dc.readyState === 'open') return;
          connectPeer(fp);
        });
      }
      if ((kind === 'relay' || kind === 'mux') && _hasDisconnectedSinceOpen) {
        _hasDisconnectedSinceOpen = false;
        try { NET.hooks.onReconnect && NET.hooks.onReconnect({ mux: kind === 'mux', api: NET.api }); } catch (e) {}
      }
      notifyServerState();
    };
    socket.onclose = ev => {
      clearSocketTimers(socket);
      const isCurrent = isCurrentSocket(kind, socket);
      const closeCode = ev && ev.code;
      const closeReason = String((ev && ev.reason) || '');
      console.log('[CFW-WS] close', kind, 'code=' + closeCode, 'reason=' + closeReason, 'current=' + isCurrent, 'native=' + !!socket._isNative);
      // 设备被服务端显式撤销（1008 device-revoked）：立刻停止自动重连并通知上层处理
      if (isCurrent && closeCode === 1008 && closeReason === 'device-revoked') {
        NET.started = false;
        _socketEpoch++;
        clearAuthRetryTimers();
        NET.sessionToken = null;
        NET.sessionExpiresAt = 0;
        uniqueActiveSockets().forEach(s => { if (s !== socket) detachSocket(s, 'device-revoked'); });
        clearSlotSocket(kind, socket);
        NET.signalWs = NET.relayWs = null;
        notifyServerState();
        try { NET.hooks.onDeviceRevoked && NET.hooks.onDeviceRevoked({ api: NET.api, code: NET.me.code, deviceId: NET.me.deviceId }); } catch (e) {}
        return;
      }
      // 若 token 过期被拒（1008 unauthorized 或 HTTP 401/403），立刻清 token 重鉴权，绝不误判为不支持 mux
      const isAuthReject = (closeCode === 1008 && (closeReason === 'unauthorized' || closeReason === 'forbidden'))
        || /\b401\b|\b403\b|unauthorized|forbidden/i.test(closeReason);
      const isRateLimited = closeCode === 1013 || /\b429\b|rate.?limit/i.test(closeReason);
      if (isCurrent && isAuthReject && (closeReason === 'unauthorized' || /\b401\b|unauthorized/i.test(closeReason))) {
        NET.sessionToken = null;
        NET.sessionExpiresAt = 0;
      }
      // 严禁单次瞬态 1006 永久降级 /mux/ws：仅当服务端明确返回 mux_ws_unsupported / HTTP 501 / 404，
      // 或 /health 明确声明 muxWs===false 且 /mux/ws 连续 >=3 次握手前失败时，才降级为双 WS
      const isExplicitMuxUnsupported = /mux_ws_unsupported|\b501\b|\b404\b/i.test(closeReason);
      if (isCurrent && NET.started && !NET.paused && kind === 'mux' && !socket._cfwGotServerFrame && !isAuthReject && !isRateLimited && _muxSupport[reqApiKey] !== 'yes') {
        _muxFailCount[reqApiKey] = (_muxFailCount[reqApiKey] || 0) + 1;
        if (isExplicitMuxUnsupported || (_muxHealthCap[reqApiKey] === false && _muxFailCount[reqApiKey] >= 3)) {
          _muxSupport[reqApiKey] = 'no';
          NET.muxMode = false;
          clearSlotSocket('mux', socket);
          console.log('[CFW-WS] mux fallback -> dual signal+relay for', reqApiKey, 'reason=' + closeReason);
          notifyServerState();
          connectSocket('signal', 0, 'mux-fallback');
          connectSocket('relay', 0, 'mux-fallback');
          return;
        }
      }
      notifyServerState();
      if (!NET.started || NET.paused || !isCurrent) return;
      if (socket._cfwEverOpened && (kind === 'mux' || kind === 'relay')) {
        _hasDisconnectedSinceOpen = true;
      }
      const nativeKeepAlive = !!(window.CfwNative && typeof window.CfwNative.isKeepAliveRunning === 'function' && window.CfwNative.isKeepAliveRunning());
      let delay;
      if (closeReason === 'replaced') {
        const raw = Math.min(18000, 6000 * (2 ** Math.min(curAttempt, 2)));
        delay = Math.max(6000, Math.round(raw * (0.85 + Math.random() * 0.3)));
      } else if (curAttempt === 0) {
        delay = Math.round(250 + Math.random() * 130);
      } else {
        const base = (document.visibilityState === 'hidden' && !nativeKeepAlive) ? 2500 : 1500;
        const raw = Math.min(15000, base * (2 ** Math.min(curAttempt - 1, 3)));
        delay = Math.round(raw * (0.75 + Math.random() * 0.5));
      }
      if (isRateLimited) {
        delay = Math.max(delay, 5000);
      }
      socket._cfwRetry = setTimeout(() => {
        if (!NET.started || NET.paused || !isCurrentSocket(kind, socket)) return;
        clearSlotSocket(kind, socket);
        if (kind === 'mux' && !shouldUseMux(NET.api)) {
          connectSocket('signal', curAttempt + 1, 'onclose-' + closeCode);
          connectSocket('relay', curAttempt + 1, 'onclose-' + closeCode);
        } else {
          connectSocket(kind, curAttempt + 1, 'onclose-' + closeCode);
        }
      }, delay);
    };
    socket.onerror = () => {
      console.log('[CFW-WS] error', kind);
      notifyServerState();
      // NativeWsClient 发生错误后会紧接着原子发送 onClose(1006)，不能在 onerror 抢先 wsClose 吞掉 1006 降级码
      if (!socket._isNative) {
        try { socket.close(); } catch (e) {}
      }
    };
    setSlotSocket(kind, socket);
    return socket;
  }
  const _authRetryTimers = { signal: null, relay: null, mux: null };
  function clearAuthRetryTimers() {
    ['signal', 'relay', 'mux'].forEach(k => {
      if (_authRetryTimers[k]) { clearTimeout(_authRetryTimers[k]); _authRetryTimers[k] = null; }
    });
  }
  function scheduleConnectRetry(kind, attempt, epoch) {
    if (_authRetryTimers[kind]) clearTimeout(_authRetryTimers[kind]);
    const delay = attempt === 0 ? Math.round(250 + Math.random() * 130) : Math.min(25000, 1500 * (2 ** Math.min(attempt - 1, 4)));
    _authRetryTimers[kind] = setTimeout(() => {
      _authRetryTimers[kind] = null;
      if (epoch !== _socketEpoch || !NET.started || NET.paused || !NET.me.code) return;
      connectSocket(kind, attempt + 1, 'auth-retry');
    }, delay);
  }
  function connectSocket(kind, attempt = 0, reason = 'connect') {
    if (!NET.me.code || !NET.started || NET.paused) return null;
    const existing = getSlotSocket(kind);
    if (existing && (existing.readyState === 1 || existing.readyState === 0)) {
      return existing;
    }
    if (_authRetryTimers[kind]) { clearTimeout(_authRetryTimers[kind]); _authRetryTimers[kind] = null; }
    if (NET.sessionToken && Date.now() <= (Number(NET.sessionExpiresAt) || 0) - 60000) {
      return openSocketNow(kind, attempt, reason);
    }
    const epoch = _socketEpoch;
    ensureAuthReady().then(tok => {
      if (epoch !== _socketEpoch || !NET.started || NET.paused || !NET.me.code) return;
      if (!tok) {
        notifyServerState();
        scheduleConnectRetry(kind, attempt, epoch);
        return;
      }
      const cur = getSlotSocket(kind);
      if (cur && (cur.readyState === 1 || cur.readyState === 0)) return;
      openSocketNow(kind, attempt, reason + '-auth');
    }).catch(() => {
      if (epoch !== _socketEpoch || !NET.started || NET.paused || !NET.me.code) return;
      notifyServerState();
      scheduleConnectRetry(kind, attempt, epoch);
    });
    return null;
  }
  function forceReconnectSockets(reason = 'force') {
    if (!NET.started || !NET.me.code) return;
    console.log('[CFW-WS] forceReconnect', reason);
    NET.paused = false;
    _socketEpoch++;
    clearAuthRetryTimers();
    _authInFlight = null;
    _authInFlightKey = '';
    if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
    const previous = uniqueActiveSockets();
    NET.signalWs = NET.relayWs = null;
    previous.forEach(socket => detachSocket(socket, 'force-reconnect'));
    notifyServerState();
    connectAllSockets(0, reason);
    NET.refreshIceServers(true).catch(() => {});
  }
  function probeOrReconnectSockets(probeReason = 'probe', options = {}) {
    if (!NET.started || NET.paused || !NET.me.code) return;
    const forcePing = !!(options && options.forcePing);
    activeSocketKinds().forEach(kind => {
      const current = getSlotSocket(kind);
      if (current && current.readyState === 1) {
        const recent = Math.max(current._cfwLastPongAt || 0, current._cfwOpenedAt || 0);
        // 10 秒内刚收到过服务端活动/pong，说明链路完全健康，不必重复探测制造抖动（切网探活除外）
        if (!forcePing && Date.now() - recent < 10000) return;
        const before = current._cfwLastPongAt || 0;
        clearTimeout(current._cfwProbeTimer);
        let sendOk = false;
        try { current.send('{"t":"ping"}'); sendOk = true; } catch (e) {}
        if (!sendOk) {
          if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
          detachSocket(current, probeReason + '-send-fail');
          clearSlotSocket(kind, current);
          connectSocket(kind, 0, probeReason + '-send-fail');
          return;
        }
        current._cfwProbeTimer = setTimeout(() => {
          current._cfwProbeTimer = null;
          if (!NET.started || NET.paused || !isCurrentSocket(kind, current)) return;
          if ((current._cfwLastPongAt || 0) <= before) {
            console.log('[CFW-WS] probe-timeout', kind, 'reason=' + probeReason);
            if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
            detachSocket(current, probeReason + '-timeout');
            if (isCurrentSocket(kind, current)) {
              clearSlotSocket(kind, current);
              connectSocket(kind, 0, probeReason + '-timeout');
            }
          }
        }, 8500);
        return;
      }
      if (current && current.readyState === 0) {
        // 跨境 TLS+鉴权在弱网下可能超过 6s，宽容至 12s 再判定卡死重开
        if (Date.now() - (current._cfwOpenedAt || 0) < 12000) return;
        console.log('[CFW-WS] connecting-timeout', kind);
        detachSocket(current, 'connecting-timeout');
        clearSlotSocket(kind, current);
      }
      if (current && current._cfwRetry) clearTimeout(current._cfwRetry);
      connectSocket(kind, 0, probeReason + '-reconnect');
    });
  }
  function ensureSockets() {
    if (!NET.started || !NET.me.code) return;
    activeSocketKinds().forEach(kind => {
      const current = getSlotSocket(kind);
      if (current && (current.readyState === 1 || current.readyState === 0)) return;
      if (current && current._cfwRetry) clearTimeout(current._cfwRetry);
      connectSocket(kind);
    });
  }
  NET.init = function (data) {
    console.log('[CFW-WS] NET.init code=' + (data && data.code) + ' api=' + NET.api);
    NET.setMe(data);
    if (!NET.api || !NET.me.code) {
      NET.started = false;
      NET.stopServerOnly();
      return;
    }
    NET.started = true;
    NET.paused = false;
    _socketEpoch++;
    _hasDisconnectedSinceOpen = false;
    clearAuthRetryTimers();
    const previous = uniqueActiveSockets();
    NET.signalWs = NET.relayWs = null;
    previous.forEach(socket => detachSocket(socket, 'init'));
    connectAllSockets(0, 'init');
    NET.refreshIceServers().catch(() => {});
    Object.keys(NET.peerCodes).forEach(fp => connectPeer(fp));
  };
  NET.forceReconnect = function () {
    if (!NET.started || !NET.me.code) return;
    forceReconnectSockets();
    Object.keys(NET.peers).forEach(fp => {
      const p = NET.peers[fp];
      if (!p || !p.dc || p.dc.readyState !== 'open') teardownMobilePeerPC(fp);
    });
  };
  NET.resume = function (reason = 'resume') {
    if (!NET.started) return;
    const now = Date.now();
    const kinds = activeSocketKinds();
    const anyDown = kinds.some(kind => {
      const cur = getSlotSocket(kind);
      return !cur || cur.readyState !== 1;
    });
    if (!anyDown && now - _lastResumeCallAt < 400) return;
    _lastResumeCallAt = now;
    NET.paused = false;
    const returningFromBg = _lastHiddenAt > 0 || reason === 'visibility' || reason === 'focus' || reason === 'pageshow' || reason === 'android-resume' || reason === 'resume';
    probeOrReconnectSockets(reason || 'resume', { forcePing: _lastHiddenAt > 0 || reason === 'visibility' || reason === 'android-resume' });
    let allOpen = true;
    kinds.forEach(kind => {
      const cur = getSlotSocket(kind);
      if (cur && cur.readyState === 1) {
        if (kind === 'relay' || kind === 'mux') sendWatchPeers(cur);
        sendPullPending(cur, kind);
      } else {
        allOpen = false;
      }
    });
    sendBackgroundRegistryHeartbeat(false);
    if (allOpen && returningFromBg && now - _lastResumeHookAt >= 4000) {
      _lastResumeHookAt = now;
      _lastHiddenAt = 0;
      try { NET.hooks.onReconnect && NET.hooks.onReconnect({ mux: NET.muxMode, api: NET.api, reason }); } catch (e) {}
    }
    Object.values(NET.serverConns).forEach(conn => {
      if (conn && conn.started && typeof conn._resume === 'function') {
        try { conn._resume(); } catch (e) {}
      }
    });
    Object.keys(NET.peerCodes).forEach(fp => connectPeer(fp));
  };
  NET.backgroundTick = function () {
    if (!NET.started || NET.paused || !NET.me.code) return;
    const now = Date.now();
    if (NET.sessionToken && NET.sessionExpiresAt && now > (Number(NET.sessionExpiresAt) - 180000)) {
      NET.authenticate(true).catch(() => {});
    }
    sendBackgroundRegistryHeartbeat(false);
    activeSocketKinds().forEach(kind => {
      const cur = getSlotSocket(kind);
      if (cur && cur.readyState === 1) {
        // 原生 Java WebSocket 已在 MainActivity.onKeepAliveTick() 中完成后台心跳，禁止 JS 侧误杀
        if (cur._isNative) return;
        const lastActivity = Math.max(cur._cfwLastPongAt || 0, cur._cfwOpenedAt || 0);
        if (lastActivity > 0 && now - lastActivity > WS_STALE_PROBE_MS) {
          if (!cur._cfwProbeTimer) {
            const beforeProbe = cur._cfwLastPongAt || 0;
            try { cur.send('{"t":"ping"}'); } catch (e) {
              if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
              detachSocket(cur, 'bg-send-fail');
              if (isCurrentSocket(kind, cur)) {
                clearSlotSocket(kind, cur);
                connectSocket(kind, 0, 'bg-send-fail');
              }
              return;
            }
            cur._cfwProbeTimer = setTimeout(() => {
              cur._cfwProbeTimer = null;
              if (!NET.started || NET.paused || !isCurrentSocket(kind, cur)) return;
              if ((cur._cfwLastPongAt || 0) <= beforeProbe) {
                console.log('[CFW-WS] bgTick-stale', kind, 'gap=' + (Date.now() - beforeProbe));
                if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
                detachSocket(cur, 'bg-stale');
                if (isCurrentSocket(kind, cur)) {
                  clearSlotSocket(kind, cur);
                  connectSocket(kind, 0, 'bg-stale');
                }
              }
            }, WS_PROBE_TIMEOUT_MS);
          }
          return;
        }
        try { cur.send('{"t":"ping"}'); } catch (e) {
          if (_everOpenedAny) _hasDisconnectedSinceOpen = true;
          detachSocket(cur, 'bg-send-fail');
          if (isCurrentSocket(kind, cur)) {
            clearSlotSocket(kind, cur);
            connectSocket(kind, 0, 'bg-send-fail');
          }
        }
        return;
      }
      if (cur && cur.readyState === 0) {
        // 原生类 :MSF 层已在后台自主重连的句柄交由 Java 侧全权托管，禁止 JS 侧拆毁抢连
        if (cur._isNative && cur._nativeReconnecting) return;
        if (now - (cur._cfwOpenedAt || 0) < 12000) return;
        detachSocket(cur, 'bg-connecting-timeout');
        clearSlotSocket(kind, cur);
      }
      if (cur && cur._cfwRetry) clearTimeout(cur._cfwRetry);
      connectSocket(kind, 0, 'bg-tick');
    });
  };
  NET.onNativeNetworkChanged = function (info) {
    if (!info || typeof info !== 'object') return;
    const prev = NET.network || { online: true, transport: 'unknown' };
    const next = { online: info.online !== false, transport: String(info.transport || 'unknown') };
    const isConcrete = t => !!t && t !== 'browser' && t !== 'unknown' && t !== 'none';
    const transportChanged = next.online && isConcrete(prev.transport) && isConcrete(next.transport) && prev.transport !== next.transport;
    const recoveredOnline = !prev.online && next.online;
    NET.network = next;
    if (next.online && NET.started) {
      const bothAlive = !!(NET.signalWs && NET.signalWs.readyState === 1 && NET.relayWs && NET.relayWs.readyState === 1);
      if (transportChanged || recoveredOnline) {
        const netReason = 'net-' + (transportChanged ? 'transport' : 'recovered');
        console.log('[CFW-WS] netChange', JSON.stringify(prev), '->', JSON.stringify(next), 'transportChanged=' + transportChanged, 'recoveredOnline=' + recoveredOnline, 'bothAlive=' + bothAlive);
        if (bothAlive) {
          // 优先发 ping 探活，仅在探测失败/超时时才重连，避免双 Wi-Fi / 4G-5G 瞬时抖动误杀健康长连接
          probeOrReconnectSockets(netReason, { forcePing: true });
        } else {
          NET._pendingP2PReset = true;
          forceReconnectSockets(netReason);
          Object.keys(NET.peers).forEach(fp => teardownMobilePeerPC(fp));
        }
        if (NET.hooks.onTransportChanged) {
          try { NET.hooks.onTransportChanged(next); } catch (e) {}
        }
      } else if (!bothAlive) {
        NET.resume();
      }
    }
    if (NET.hooks.onNetwork) NET.hooks.onNetwork(NET.network, { transportChanged, recoveredOnline });
  };
  NET.pause = function () {
    if (!NET.started || NET.paused) return;
    NET.paused = true;
    _socketEpoch++;
    clearAuthRetryTimers();
    uniqueActiveSockets().forEach(socket => detachSocket(socket, 'pause'));
    NET.signalWs = NET.relayWs = null;
    Object.values(NET.peers).forEach(peer => {
      try {
        peer.connectTimer && clearTimeout(peer.connectTimer);
        peer.disconnectTimer && clearTimeout(peer.disconnectTimer);
        peer.offerRetry && clearTimeout(peer.offerRetry);
        peer.iceTimer && clearTimeout(peer.iceTimer);
        peer.dcPingTimer && typeof clearInterval === 'function' && clearInterval(peer.dcPingTimer);
        peer.pc && peer.pc.close();
      } catch (e) {}
    });
    NET.peers = {};
  };
  NET.stop = function () {
    NET.started = false;
    NET.paused = false;
    _socketEpoch++;
    clearAuthRetryTimers();
    uniqueActiveSockets().forEach(socket => detachSocket(socket, 'stop'));
    NET.signalWs = NET.relayWs = null;
    NET.muxMode = false;
    Object.values(NET.peers).forEach(peer => {
      try {
        peer.connectTimer && clearTimeout(peer.connectTimer);
        peer.disconnectTimer && clearTimeout(peer.disconnectTimer);
        peer.offerRetry && clearTimeout(peer.offerRetry);
        peer.iceTimer && clearTimeout(peer.iceTimer);
        peer.dcPingTimer && typeof clearInterval === 'function' && clearInterval(peer.dcPingTimer);
        peer.pc && peer.pc.close();
      } catch (e) {}
    });
    NET.peers = {};
    try { NET.hooks.onServerState && NET.hooks.onServerState(); } catch (e) {}
  };
  async function signalSend(fp, data, opts = {}) {
    const to = (opts && opts.code) || NET.peerCodes[fp] || (opts && opts.allowCloudLookup && NET.cloudPeerPubs[fp] && NET.cloudPeerPubs[fp].code) || null;
    if (!to) throw new Error('缺少对方路由号');
    if (!NET.api) throw new Error('尚未配置服务器地址');
    await ensureAuthReady();
    const doPost = () => timedFetch(NET.api + '/signal/send', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[fp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data })
    }, 10000);
    let response = await doPost();
    if (response.status === 401) {
      const tok = await NET.authenticate(true).catch(() => null);
      if (tok) response = await doPost();
    }
    if (!response.ok) throw new Error('信令发送失败（HTTP ' + response.status + '）');
    const result = await response.json().catch(() => null);
    if (result && result.ok === false) throw new Error(result.error || '信令发送被拒绝');
    return {
      ok: result ? result.ok !== false : true,
      delivered: !!(result && result.delivered === true),
      queued: !!(result && result.queued === true),
      status: response.status
    };
  }
  NET.signalSend = signalSend;
  // 可靠 E2E 加密控制通道：经 SignalDO（keepOffline=true + per-device ACK 队列）发送，服务端零明文可见
  NET.sendControl = async function (fp, payload, opts = {}) {
    if (!fp || !payload || typeof payload !== 'object') throw new Error('控制帧参数无效');
    if (!NET.me.code) throw new Error('当前未连接信令通道');
    const targetCode = (opts && (opts.code || opts.toCode)) || NET.peerCodes[fp] || (NET.cloudPeerPubs[fp] && NET.cloudPeerPubs[fp].code) || null;
    if (!targetCode) throw new Error('缺少对方路由号');
    const env = await encryptFor(fp, payload, opts && opts.pub ? opts.pub : null);
    return signalSend(fp, { t: 'ctl', env }, { code: targetCode });
  };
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
    const isSelfSibling = message.from === NET.me.fp && message.fromDeviceId && message.fromDeviceId !== NET.me.deviceId;
    if (isSelfSibling && NET.knownOwnDevices) NET.knownOwnDevices.add(String(message.fromDeviceId));
    const fp = isSelfSibling ? 'self:' + message.fromDeviceId : message.from;
    const data = message.data || {};
    const sigId = message._sigId || (data && data._sigId) || null;
    const meta = { sigId, api: message._api || NET.api, wsId: message._wsId || null, ch: message._ch || null };
    if (data.t === 'friend-add') return NET.hooks.onFriendAdd && NET.hooks.onFriendAdd(fp, data.from, meta);
    if (data.t === 'ctl') return handleSignal(fp, data, meta);
    if (data.t === 'relay') return handleEnvelope(fp, data.env, 'relay');
    if (data.t === 'call-enc') {
      // [P0] 通话信令端到端加密：SDP/ICE 以 callId 为 AAD，经 SignalDO 只传密文
      if (NET.isP2PAllowed(fp)) handleCallEnvelope(fp, data);
      return;
    }
    if (data.t && String(data.t).startsWith('call-')) {
      // 过渡兼容：旧客户端明文 call-* 信令
      if (!NET.isP2PAllowed(fp)) return;
      return NET.hooks.onCallSignal && NET.hooks.onCallSignal(fp, data);
    }
    if (data.t === 'sdp' || data.t === 'sdp-a' || data.t === 'ice' || data.t === 'ice-batch' || data.t === 'p2p-ready') return handleSignal(fp, data, meta);
  }
  NET.canP2PCall = function (fp) {
    return NET.isP2PAllowed(fp);
  };
  NET.sendCallSignal = function (fp, data) {
    if (!NET.canP2PCall(fp)) return Promise.reject(new Error('仅本地信任好友与自有设备支持 P2P 音视频通话'));
    if (!data || typeof data !== 'object' || !data.t) return Promise.reject(new Error('通话信令无效'));
    const callId = data.callId == null ? '' : String(data.callId);
    // X25519+AES-256-GCM 加密，AAD 绑定 callId，服务端无法窥探或替换 DTLS 指纹/ICE 候选
    return encryptFor(fp, data, null, { k: 'call', m: callId }).then(env => signalSend(fp, { t: 'call-enc', callId: callId || null, env }));
  };
  function handleCallEnvelope(fp, data) {
    const envelope = data && data.env;
    const expectCallId = String((data && data.callId) || '');
    if (!expectCallId || expectCallId.length > 128) return;
    if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.ct !== 'string' || envelope.iv.length > 256 || envelope.ct.length > MAX_ENVELOPE_CHARS) return;
    decryptFrom(fp, envelope).then(object => {
      if (!object || typeof object !== 'object') return;
      if (envelope.k !== 'call' || String(object.callId == null ? '' : object.callId) !== expectCallId) return;
      NET.hooks.onCallSignal && NET.hooks.onCallSignal(fp, object);
    }).catch(() => {});
  }
  /* ── [P0] AAD 绑定 + 防重放：唯一真源 shared/e2ee-envelope.js ──
     mobile/index.html 先于 net.js 加载共享模块；未加载时使用等价兜底以保证单文件自测。 */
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

  function extractPeerKeys(fp, explicitPub = null) {
    const isSelfPeer = String(fp || '').startsWith('self:') || (NET.me && NET.me.fp && fp === NET.me.fp);
    const selfPubFallback = isSelfPeer
      ? ((NET.me && NET.me.pub) || (NET.identity && NET.identity.publicJwk && NET.identity.publicJwk.x) || null)
      : null;
    const peer = explicitPub || NET.peerPubs[fp] || NET.cloudPeerPubs[fp] || selfPubFallback;
    if (typeof peer === 'string') return { x25519: peer, mlkem768: null };
    if (!peer || typeof peer !== 'object') return { x25519: null, mlkem768: null };
    const x = peer.x25519 || (peer.pub && (typeof peer.pub === 'string' ? peer.pub : peer.pub.x25519)) || null;
    const pq = peer.mlkem768 || (peer.pub && typeof peer.pub === 'object' ? peer.pub.mlkem768 : null) || null;
    return {
      x25519: typeof x === 'string' && x.trim() ? x.trim() : null,
      mlkem768: typeof pq === 'string' && pq.trim().length === 1579 ? pq.trim() : null
    };
  }
  NET.pqcInfo = { suite: 'X25519+ML-KEM-768', standard: 'FIPS-203' };
  NET.isPeerPqcReady = function (fp, explicitPub = null) {
    if (!fp || String(fp).startsWith('self:')) return false;
    return !!extractPeerKeys(fp, explicitPub).mlkem768;
  };
  async function deriveRawX25519Bytes(peerX) {
    if (!NET.identity) await NET.ensureIdentity().catch(() => null);
    if (!peerX || !NET.identity) throw new Error('缺少对方 X25519 公钥');
    let shared;
    if (await detectX25519Subtle()) {
      const privateKey = await crypto.subtle.importKey('jwk', NET.identity.privateJwk, { name: 'X25519' }, false, ['deriveBits']);
      const publicKey = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: peerX }, { name: 'X25519' }, false, []);
      shared = await crypto.subtle.deriveBits({ name: 'X25519', public: publicKey }, privateKey, 256);
    } else {
      // 老 WebView 兜底：纯 JS 标量乘，输出与 WebCrypto deriveBits 逐字节一致
      shared = xjsScalarMult(b64ToBuf(NET.identity.privateJwk.d), b64ToBuf(peerX));
    }
    // RFC 7748 §6.1：拒绝低阶点产生的全零共享密钥
    const sharedView = shared instanceof Uint8Array ? shared : new Uint8Array(shared);
    let nonZero = 0;
    for (let i = 0; i < sharedView.length; i++) nonZero |= sharedView[i];
    if (nonZero === 0) throw new Error('拒绝不安全的全零 X25519 共享密钥');
    return sharedView;
  }
  async function keyFor(fp, explicitPub = null) {
    if (!explicitPub && NET.keys[fp]) return NET.keys[fp];
    const { x25519: x } = extractPeerKeys(fp, explicitPub);
    const sharedView = await deriveRawX25519Bytes(x);
    const raw = await crypto.subtle.digest('SHA-256', sharedView);
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    if (!explicitPub) NET.keys[fp] = key;
    return key;
  }
  async function encryptFor(fp, object, explicitPub = null, aadCtx = null) {
    const peerKeys = extractPeerKeys(fp, explicitPub);
    const mlkem = getMlKemLib();
    const useHybrid = !String(fp || '').startsWith('self:')
      && !!peerKeys.x25519
      && !!peerKeys.mlkem768
      && !!(mlkem && typeof mlkem.encaps === 'function');
    let key, pqCt = '';
    if (useHybrid) {
      const rawX = await deriveRawX25519Bytes(peerKeys.x25519);
      const { ct, ss } = mlkem.encaps(mlkem.b64urlToBytes(peerKeys.mlkem768));
      const hybridRaw = mlkem.combineHybridSecret(rawX, ss);
      key = await crypto.subtle.importKey('raw', hybridRaw, 'AES-GCM', false, ['encrypt']);
      pqCt = mlkem.bytesToB64url(ct);
    } else {
      key = await keyFor(fp, explicitPub);
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const header = E2E.buildHeader({ fp, meFp: NET.me.fp, obj: object, ctx: aadCtx, pq: pqCt || undefined });
    const params = { name: 'AES-GCM', iv };
    if (header) params.additionalData = E2E.aadBytes(header);
    const data = new TextEncoder().encode(JSON.stringify(object));
    const cipher = await crypto.subtle.encrypt(params, key, data);
    return Object.assign(header || {}, { iv: bufToB64(iv), ct: bufToB64(cipher) });
  }
  async function decryptFrom(fp, envelope) {
    const header = E2E.headerOf(envelope);
    if (header) E2E.verifyHeader(header, { fp, meFp: NET.me.fp });
    let key;
    if (header && header.aad === 2 && header.pq) {
      const mlkem = getMlKemLib();
      if (!mlkem || typeof mlkem.decaps !== 'function') throw new Error('当前环境缺少混合后量子解封装模块');
      if (!NET.identity) await NET.ensureIdentity().catch(() => null);
      if (!NET.identity || !NET.identity.mlkem768 || !NET.identity.mlkem768.dk) {
        throw new Error('本地缺少 ML-KEM-768 解封装私钥');
      }
      const { x25519: x } = extractPeerKeys(fp);
      const rawX = await deriveRawX25519Bytes(x);
      const pqSs = mlkem.decaps(mlkem.b64urlToBytes(NET.identity.mlkem768.dk), mlkem.b64urlToBytes(header.pq));
      const hybridRaw = mlkem.combineHybridSecret(rawX, pqSs);
      key = await crypto.subtle.importKey('raw', hybridRaw, 'AES-GCM', false, ['decrypt']);
    } else {
      key = await keyFor(fp);
    }
    const params = { name: 'AES-GCM', iv: b64ToBuf(envelope.iv) };
    if (header) params.additionalData = E2E.aadBytes(header);
    const plain = await crypto.subtle.decrypt(params, key, b64ToBuf(envelope.ct));
    if (header && !_e2eReplay.note(fp, String(envelope.iv))) {
      const replayError = new Error('E2E 重放包已拒绝');
      replayError.code = 'E2E_REPLAY';
      throw replayError;
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }
  // 回归测试/排障用的最小加密钩子（不暴露私钥派生入口）
  NET._e2e = { encryptFor, decryptFrom, headerOf: E2E.headerOf, aadText: E2E.aadText, lib: E2E_LIB ? 'shared' : 'fallback' };
  const CHUNK_TTL_MS = 2 * 60 * 1000;
  function gcChunks() {
    const now = Date.now();
    Object.keys(NET.chunks).forEach(id => {
      const entry = NET.chunks[id];
      if (!entry || now - (Number(entry.updatedAt) || 0) > CHUNK_TTL_MS) delete NET.chunks[id];
    });
  }
  function handleDecodedObject(fp, object, via) {
    if (!object || typeof object !== 'object') return;
    if (via === 'direct' && NET.peers[fp]) {
      NET.peers[fp].lastDcActivityAt = Date.now();
    }
    if (object.t === 'dc-ping') {
      const p = NET.peers[fp];
      if (via === 'direct' && p && p.dc && p.dc.readyState === 'open') {
        encryptFor(fp, { t: 'dc-pong', ts: object.ts || Date.now() })
          .then(env => {
            if (NET.peers[fp] === p && p.dc && p.dc.readyState === 'open') {
              p.dc.send(JSON.stringify(env));
            }
          })
          .catch(() => {});
      }
      return;
    }
    if (object.t === 'dc-pong') return;
    object._via = via;
    if (object.big && object.big.id) {
      gcChunks();
      const bid = String(object.big.id);
      const total = Number(object.big.total);
      if (!Number.isInteger(total) || total < 1 || total > 5000) return;
      const prev = NET.chunks[bid];
      const parts = new Array(total);
      let got = 0;
      if (prev && prev.pendingParts) {
        Object.entries(prev.pendingParts).forEach(([k, v]) => {
          const idx = Number(k);
          if (Number.isInteger(idx) && idx >= 0 && idx < total) {
            parts[idx] = v;
            got++;
          }
        });
      }
      const isJson = !!object.big.json;
      const field = object.big.field || null;
      if (!isJson && field) object[field] = null;
      const entry = { object, total, field, json: isJson, parts, got, updatedAt: Date.now() };
      NET.chunks[bid] = entry;
      if (entry.got >= entry.total) completeBigChunk(fp, bid, entry, via);
      return;
    }
    if (object.t === 'chunk') {
      gcChunks();
      const bid = String(object.bigId || object.id || '');
      const seq = Number.isInteger(object.seq) ? object.seq : object.i;
      if (!bid || !Number.isInteger(seq) || seq < 0 || seq >= 5000) return;
      let chunk = NET.chunks[bid];
      if (!chunk) {
        chunk = NET.chunks[bid] = { placeholder: true, pendingParts: Object.create(null), updatedAt: Date.now() };
      }
      chunk.updatedAt = Date.now();
      if (chunk.placeholder) {
        chunk.pendingParts[seq] = String(object.part || '');
        return;
      }
      if (seq >= chunk.total) return;
      if (chunk.parts[seq] === undefined) chunk.got++;
      chunk.parts[seq] = String(object.part || '');
      if (chunk.got >= chunk.total) completeBigChunk(fp, bid, chunk, via);
      return;
    }
    if (object.t === 'attachment') { handleAttachmentMeta(fp, object, via); return; }
    if (object.t === 'attachment-chunk') { handleAttachmentChunk(fp, object, via); return; }
    if (object.t === 'attachment-resume') { resolveAttachmentResume(fp, object); return; }
    if (object.t === 'attachment-ack') { resolveAttachmentAck(fp, object); return; }
    dispatch(fp, object);
  }
  function completeBigChunk(fp, bid, chunk, via) {
    delete NET.chunks[bid];
    const joined = chunk.parts.join('');
    if (chunk.json) {
      try {
        const parsed = JSON.parse(joined);
        if (parsed && typeof parsed === 'object') handleDecodedObject(fp, parsed, via);
      } catch (e) {}
      return;
    }
    const complete = chunk.object;
    if (chunk.field) complete[chunk.field] = joined;
    delete complete.big;
    handleDecodedObject(fp, complete, via);
  }
  function handleEnvelope(fp, envelope, via) {
    if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.ct !== 'string' || envelope.iv.length > 256 || envelope.ct.length > MAX_ENVELOPE_CHARS) return;
    decryptFrom(fp, envelope).then(object => {
      handleDecodedObject(fp, object, via);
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
    if (object.t === 'space') return NET.hooks.onSpace && NET.hooks.onSpace(fp, object.space, object);
    if (object.t === 'space-req') return NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp, object);
    if (NET.hooks.onMessage) NET.hooks.onMessage(fp, object);
  }
  function wireDataChannel(fp, channel) {
    const peer = NET.peers[fp] = NET.peers[fp] || {};
    if (peer.dcPingTimer && typeof clearInterval === 'function') {
      clearInterval(peer.dcPingTimer);
      peer.dcPingTimer = null;
    }
    peer.dc = channel;
    channel.onopen = () => {
      clearTimeout(peer.connectTimer);
      peer.connectTimer = null;
      clearTimeout(peer.disconnectTimer);
      peer.disconnectTimer = null;
      const now = Date.now();
      peer.lastDcActivityAt = now;
      peer.lastDcPingSentAt = now;
      peer.status = 'direct';
      NET.hooks.onStatus && NET.hooks.onStatus(fp, 'direct');
      if (typeof setInterval === 'function') {
        if (peer.dcPingTimer && typeof clearInterval === 'function') clearInterval(peer.dcPingTimer);
        // 10s 轻量 E2E DC 保活 + 15s 无活动/无 pong 自动摘除假开半连接通道，立刻回落加密中继
        peer.dcPingTimer = setInterval(() => {
          if (NET.peers[fp] !== peer || peer.dc !== channel || channel.readyState !== 'open') {
            if (peer.dcPingTimer && typeof clearInterval === 'function') clearInterval(peer.dcPingTimer);
            peer.dcPingTimer = null;
            return;
          }
          const tNow = Date.now();
          if (tNow - (peer.lastDcActivityAt || 0) > 35000) {
            teardownMobilePeerPC(fp);
            const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
            NET.hooks.onStatus && NET.hooks.onStatus(fp, relayOpen ? 'relay' : 'offline');
            return;
          }
          if (tNow - (peer.lastDcPingSentAt || 0) >= 12000) {
            peer.lastDcPingSentAt = tNow;
            encryptFor(fp, { t: 'dc-ping', ts: tNow })
              .then(env => {
                if (NET.peers[fp] !== peer || peer.dc !== channel || channel.readyState !== 'open') return;
                try {
                  channel.send(JSON.stringify(env));
                } catch (err) {
                  teardownMobilePeerPC(fp);
                  const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
                  NET.hooks.onStatus && NET.hooks.onStatus(fp, relayOpen ? 'relay' : 'offline');
                }
              })
              .catch(() => {});
          }
        }, 5000);
      }
    };
    channel.onmessage = event => { try { handleEnvelope(fp, JSON.parse(event.data), 'direct'); } catch (e) {} };
    channel.onclose = () => {
      if (peer.dcPingTimer && typeof clearInterval === 'function') {
        clearInterval(peer.dcPingTimer);
        peer.dcPingTimer = null;
      }
      if (NET.peers[fp] === peer) {
        const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
        peer.status = relayOpen ? 'relay' : 'offline';
        NET.hooks.onStatus && NET.hooks.onStatus(fp, peer.status);
      }
    };
  }
  function triggerMobilePeerIceRestart(fp, peer) {
    if (!peer || !peer.pc || !NET.started || NET.paused) return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    if (!isP2POfferer(fp)) {
      sendP2PReadyDebounced(fp);
      return;
    }
    try {
      if (peer.pc.signalingState !== 'stable') return;
      peer.pc.createOffer({ iceRestart: true })
        .then(offer => peer.pc.setLocalDescription(offer))
        .then(() => signalSend(fp, { t: 'sdp', s: peer.pc.localDescription, iceRestart: true }))
        .catch(() => {});
    } catch (e) {}
  }
  function ensurePeerConnection(fp) {
    const old = NET.peers[fp];
    if (old && old.pc && !['closed', 'failed'].includes(old.pc.connectionState)) {
      if (_sigChains[fp]) old._sigChain = _sigChains[fp];
      return old;
    }
    const pc = new RTCPeerConnection(NET.getRtcConfig());
    const peer = NET.peers[fp] = Object.assign(old || {}, { pc, pendingIce: [], status: 'connecting', createdAt: Date.now(), _sigChain: _sigChains[fp] || null });
    clearTimeout(peer.connectTimer);
    peer.connectTimer = setTimeout(() => {
      if (NET.peers[fp] !== peer || peer.pc !== pc) return;
      if (peer.dc && peer.dc.readyState === 'open') return;
      teardownMobilePeerPC(fp);
      const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
      if (relayOpen) NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
    }, 18000);
    pc.onicecandidate = event => { if (event.candidate) queueIceCandidate(fp, event.candidate.toJSON ? event.candidate.toJSON() : event.candidate); };
    pc.ondatachannel = event => wireDataChannel(fp, event.channel);
    const onState = () => {
      if (NET.peers[fp] !== peer || peer.pc !== pc) return;
      const cs = pc.connectionState;
      const ics = pc.iceConnectionState;
      if (cs === 'connected' || ics === 'connected' || ics === 'completed') {
        clearTimeout(peer.disconnectTimer); peer.disconnectTimer = null;
        return;
      }
      if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
        const wasDirect = peer.status === 'direct';
        teardownMobilePeerPC(fp);
        if (wasDirect) {
          const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
          NET.hooks.onStatus && NET.hooks.onStatus(fp, relayOpen ? 'relay' : 'offline');
        }
        return;
      }
      if (cs === 'disconnected' || ics === 'disconnected') {
        if (!peer.disconnectTimer) {
          triggerMobilePeerIceRestart(fp, peer);
          peer.disconnectTimer = setTimeout(() => {
            if (NET.peers[fp] !== peer || peer.pc !== pc) return;
            if (['disconnected', 'failed', 'closed'].includes(pc.connectionState) || ['disconnected', 'failed', 'closed'].includes(pc.iceConnectionState)) {
              const wasDirect = peer.status === 'direct';
              teardownMobilePeerPC(fp);
              if (wasDirect) {
                const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
                NET.hooks.onStatus && NET.hooks.onStatus(fp, relayOpen ? 'relay' : 'offline');
              }
            }
          }, 10000);
        }
      }
    };
    pc.onconnectionstatechange = onState;
    pc.oniceconnectionstatechange = onState;
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'connecting');
    return peer;
  }
  const p2pReadySentAt = {};
  const p2pReadyHandledAt = {};
  function isP2POfferer(fp) {
    const remoteDeviceId = NET.peerDeviceIds[fp];
    if (remoteDeviceId && NET.me.deviceId) return String(NET.me.deviceId) < String(remoteDeviceId);
    return String(NET.me.fp || '') < String(fp || '');
  }
  function sendP2PReadyDebounced(fp) {
    if (!NET.started || NET.paused || !NET.peerCodes[fp]) return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (now - (p2pReadySentAt[fp] || 0) < 1200) return;
    p2pReadySentAt[fp] = now;
    signalSend(fp, { t: 'p2p-ready' }).catch(() => {});
  }
  function teardownMobilePeerPC(fp) {
    const cur = NET.peers[fp];
    if (!cur) return;
    try {
      clearTimeout(cur.connectTimer);
      clearTimeout(cur.disconnectTimer);
      clearTimeout(cur.offerRetry);
      clearTimeout(cur.iceTimer);
      if (cur.dcPingTimer && typeof clearInterval === 'function') clearInterval(cur.dcPingTimer);
      cur.dc && cur.dc.close();
      cur.pc && cur.pc.close();
    } catch (e) {}
    delete NET.peers[fp];
  }
  NET.teardownPeerPC = teardownMobilePeerPC;
  function connectPeer(fp, options = {}) {
    if (!NET.isP2PAllowed(fp)) return;
    if (!NET.started || NET.paused || !NET.peerCodes[fp] || typeof RTCPeerConnection === 'undefined') return;
    if (NET.signalWs && NET.signalWs.readyState !== WebSocket.OPEN) return;
    // Only the deterministic offerer creates the offer; answerer notifies p2p-ready (debounced).
    if (!options.forceOffer && !isP2POfferer(fp)) {
      const cur = NET.peers[fp];
      const freshAnswerer = cur && cur.pc && cur.pc.remoteDescription && (Date.now() - (cur.createdAt || 0) < 4000);
      if (!(cur && cur.dc && cur.dc.readyState === 'open') && !freshAnswerer) {
        sendP2PReadyDebounced(fp);
      }
      return;
    }
    const peer = ensurePeerConnection(fp);
    if (peer.dc && ['open', 'connecting'].includes(peer.dc.readyState)) return;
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
  const _sigChains = {};
  async function processPeerSignal(fp, data) {
    if (!NET.isP2PAllowed(fp)) return;
    if (data.t === 'p2p-ready') {
      const cur = NET.peers[fp];
      if (!data.reset && cur && cur.dc && cur.dc.readyState === 'open') return;
      const now = Date.now();
      if (!data.reset && now - (p2pReadyHandledAt[fp] || 0) < 1000) return;
      p2pReadyHandledAt[fp] = now;
      teardownMobilePeerPC(fp);
      const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
      if (data.reset && relayOpen) NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
      if (isP2POfferer(fp) || !data.reset) connectPeer(fp, { forceOffer: true });
      return;
    }
    let peer = ensurePeerConnection(fp), pc = peer.pc;
    if (data.t === 'ice' || data.t === 'ice-batch') {
      const candidates = data.t === 'ice-batch' && Array.isArray(data.c) ? data.c : [data.c];
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
        else peer.pendingIce.push(candidate);
      }
      return;
    }
    if (data.t === 'sdp') {
      // 幂等去重：重发的同 SDP offer 严禁拆毁正在建立的 PC 或清空 pendingIce，直接重发既有 answer
      if (data.s && data.s.type === 'offer'
        && pc.remoteDescription && pc.remoteDescription.sdp === data.s.sdp
        && pc.localDescription && pc.localDescription.type === 'answer') {
        await signalSend(fp, { t: 'sdp-a', s: pc.localDescription }).catch(() => {});
        return;
      }
      const impolite = isP2POfferer(fp);
      const isIceRestart = !!data.iceRestart && pc.signalingState === 'stable';
      if (pc.signalingState === 'have-local-offer') {
        // 确定性 glare 仲裁：impolite（NET.me.fp < from）忽略对端 offer；polite 就地 rollback 保留 PC 与 pendingIce
        if (impolite) return;
        clearTimeout(peer.offerRetry);
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      } else if (!isIceRestart && pc.signalingState && pc.signalingState !== 'stable') {
        const savedIce = (peer.pendingIce || []).slice();
        teardownMobilePeerPC(fp);
        peer = ensurePeerConnection(fp);
        pc = peer.pc;
        if (savedIce.length) peer.pendingIce.push(...savedIce);
      }
      try {
        await pc.setRemoteDescription(data.s);
      } catch (err) {
        // 对端重建了新 RTCPeerConnection（DTLS 指纹变更等）：仅此时重建 PC 并保留已缓冲的候选
        if (!isIceRestart && pc.remoteDescription) {
          const savedIce = (peer.pendingIce || []).slice();
          teardownMobilePeerPC(fp);
          peer = ensurePeerConnection(fp);
          pc = peer.pc;
          if (savedIce.length) peer.pendingIce.push(...savedIce);
          await pc.setRemoteDescription(data.s);
        } else {
          throw err;
        }
      }
      await Promise.all(peer.pendingIce.splice(0).map(c => pc.addIceCandidate(c).catch(() => {})));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await signalSend(fp, { t: 'sdp-a', s: pc.localDescription });
    } else if (data.t === 'sdp-a') {
      clearTimeout(peer.offerRetry);
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(data.s);
      await Promise.all(peer.pendingIce.splice(0).map(c => pc.addIceCandidate(c).catch(() => {})));
    }
  }
  function handleSignal(fp, data, meta = null) {
    if (!data || typeof data !== 'object') return;
    // E2E 加密控制帧（SignalDO 离线可靠队列）：云端与本地联系人均可收发，严禁借此开启 allowP2P
    if (data.t === 'ctl') {
      const env = data.env;
      if (!env || typeof env.iv !== 'string' || typeof env.ct !== 'string' || env.iv.length > 256 || env.ct.length > MAX_ENVELOPE_CHARS) return;
      const sigId = (meta && meta.sigId) || data._sigId || null;
      const currentApi = (meta && meta.api) || NET.api;
      const wsId = (meta && meta.wsId) || null;
      return decryptFrom(fp, env).then(async obj => {
        if (!obj || typeof obj !== 'object') return;
        obj._via = 'control';
        const ctrlMeta = { viaControl: true, sigId, api: currentApi, wsId };
        if (NET.hooks.onMessage) {
          await Promise.resolve(NET.hooks.onMessage(fp, obj, ctrlMeta));
        }
        if (sigId && !ctrlMeta._acked) {
          ctrlMeta._acked = true;
          NET.ackSignal(sigId, wsId);
        }
      }).catch(err => {
        // 重放包此前已处理：补 ACK 避免 SignalDO 离线队列反复重投
        if (err && err.code === 'E2E_REPLAY' && sigId && !ctrlMeta._acked) {
          ctrlMeta._acked = true;
          NET.ackSignal(sigId, wsId);
        }
      });
    }
    if (!NET.isP2PAllowed(fp)) return;
    const prev = _sigChains[fp] || Promise.resolve();
    const next = prev.then(() => processPeerSignal(fp, data)).catch(() => {});
    _sigChains[fp] = next;
    if (NET.peers[fp]) NET.peers[fp]._sigChain = next;
    return next;
  }
  NET.handleSignal = handleSignal;
  async function sendEnvelope(fp, envelope) {
    const peer = NET.peers[fp];
    const pcHealthy = !peer || !peer.pc || (!['disconnected', 'failed', 'closed'].includes(peer.pc.iceConnectionState) && !['disconnected', 'failed', 'closed'].includes(peer.pc.connectionState));
    if (peer && peer.dc && peer.dc.readyState === 'open' && pcHealthy) {
      try {
        await waitForDataChannelDrain(peer.dc);
        if (NET.peers[fp] === peer && peer.dc && peer.dc.readyState === 'open') {
          peer.dc.send(JSON.stringify(envelope));
          return 'direct';
        }
      } catch (err) {
        // 半开 DataChannel 抛错：立刻拆毁异常 PC 并于同一次调用内无缝回退至加密中继
        teardownMobilePeerPC(fp);
        const relayOpen = !!(NET.relayWs && NET.relayWs.readyState === WebSocket.OPEN);
        NET.hooks.onStatus && NET.hooks.onStatus(fp, relayOpen ? 'relay' : 'offline');
      }
    }
    const to = NET.peerCodes[fp];
    if (!to) throw new Error('路由不可达');
    if (!NET.api) throw new Error('尚未配置服务器地址');
    await ensureAuthReady();
    const doPost = () => timedFetch(NET.api + '/relay/send', {
      method: 'POST',
      headers: Object.assign({ 'content-type': 'application/json' }, NET.authHeaders()),
      body: JSON.stringify({ to, toDeviceId: NET.peerDeviceIds[fp] || null, from: NET.me.fp, fromDeviceId: NET.me.deviceId || null, data: { t: 'relay', env: envelope } })
    }, 10000);
    const retryDelays = [300, 900];
    let response = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        response = await doPost();
        if (response.status === 401) {
          const tok = await NET.authenticate(true).catch(() => null);
          if (tok) response = await doPost();
          break;
        }
        if (response.ok) break;
        const isTransientHttp = response.status === 502 || response.status === 503 || response.status === 504;
        if (isTransientHttp && attempt < retryDelays.length) {
          await new Promise(r => setTimeout(r, retryDelays[attempt]));
          continue;
        }
        break;
      } catch (err) {
        if (attempt < retryDelays.length) {
          await new Promise(r => setTimeout(r, retryDelays[attempt]));
          continue;
        }
        throw err;
      }
    }
    if (!response || !response.ok) throw new Error('中继发送失败（HTTP ' + (response ? response.status : 0) + '）');
    const result = await response.json().catch(() => null);
    if (!result || result.delivered !== true) {
      if (!(NET.peers[fp]?.dc && NET.peers[fp].dc.readyState === 'open')) {
        NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline');
      }
      const error = new Error('对方未在线，消息已保持本地阻塞');
      error.code = 'TARGET_OFFLINE';
      throw error;
    }
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
    return 'relay';
  }
  NET.sendTo = async function (fp, object) {
    const envelope = await encryptFor(fp, object);
    if (envelope.ct.length > 64000) {
      let field = null, len = 0;
      Object.keys(object || {}).forEach(key => { if (typeof object[key] === 'string' && object[key].length > len) { len = object[key].length; field = key; } });
      if (field && len > 32768) {
        const id = 'b' + Date.now() + Math.floor(Math.random() * 1e4), data = object[field], big = { field, id, total: Math.ceil(data.length / 48000) }, marker = { ...object, [field]: null, big };
        await sendEnvelope(fp, await encryptFor(fp, marker));
        for (let i = 0; i < big.total; i++) await sendEnvelope(fp, await encryptFor(fp, { t: 'chunk', bigId: id, id, seq: i, i, part: data.slice(i * 48000, (i + 1) * 48000) }));
        return (NET.peers[fp]?.dc?.readyState === 'open') ? 'direct' : 'relay';
      }
      const rawJson = JSON.stringify(object);
      const id = 'bj' + Date.now() + Math.floor(Math.random() * 1e4);
      const total = Math.ceil(rawJson.length / 48000);
      await sendEnvelope(fp, await encryptFor(fp, { t: 'big-json', big: { id, total, json: true } }));
      for (let i = 0; i < total; i++) {
        await sendEnvelope(fp, await encryptFor(fp, { t: 'chunk', bigId: id, id, seq: i, i, part: rawJson.slice(i * 48000, (i + 1) * 48000) }));
      }
      return (NET.peers[fp]?.dc?.readyState === 'open') ? 'direct' : 'relay';
    }
    return sendEnvelope(fp, envelope);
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
    const tx=NET.attachmentTx[header.fileId]={fileId:header.fileId,fp,totalChunks,sent:0,state:'sending',paused:false,cancelled:false};NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);
    try{await waitAttachmentResume(tx);if(options.announce!==false)await NET.sendTo(fp,header);const remoteResume=await waitForAttachmentResume(fp,header.fileId),received=new Set(remoteResume&&remoteResume.totalChunks===totalChunks?remoteResume.received:[]);for(let seq=0;seq<totalChunks;seq++){await waitAttachmentResume(tx);if(received.has(seq)){tx.sent=seq+1;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);continue}let part;if(isBlob){const buffer=await dataSource.slice(seq*byteChunkSize,Math.min(Number(dataSource.size),(seq+1)*byteChunkSize)).arrayBuffer();part=bufToB64(new Uint8Array(buffer));}else part=raw.slice(seq*chunkSize,(seq+1)*chunkSize);const via=await sendWithRetry(fp,await encryptFor(fp,{t:'attachment-chunk',fileId:header.fileId,seq,totalChunks,part}));tx.sent=seq+1;NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);if(via==='relay'&&seq+1<totalChunks)await new Promise(r=>setTimeout(r,180));}const ack=waitForAttachmentAck(fp,header.fileId,30000);ack.catch(()=>{});await ack;tx.state='complete';NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,tx);return (NET.peers[fp]?.dc?.readyState==='open')?'direct':'relay';}catch(error){cancelAttachmentAck(fp,header.fileId,error);tx.state=error&&error.code==='ATTACHMENT_CANCELLED'?'cancelled':'failed';NET.hooks.onAttachmentProgress&&NET.hooks.onAttachmentProgress(fp,Object.assign({},tx,{error:error.message}));throw error}finally{setTimeout(()=>{if(NET.attachmentTx[header.fileId]===tx)delete NET.attachmentTx[header.fileId]},10*60*1000)};
  };
  function waitForDataChannelDrain(channel){if(!channel||channel.bufferedAmount<=1024*1024)return Promise.resolve();return new Promise(resolve=>{const done=()=>{clearTimeout(timer);channel.removeEventListener('bufferedamountlow',done);resolve()};const timer=setTimeout(done,10000);channel.bufferedAmountLowThreshold=512*1024;channel.addEventListener('bufferedamountlow',done,{once:true})})}
  async function sendWithRetry(fp,envelope){let lastError;for(let attempt=0;attempt<3;attempt++){try{return await sendEnvelope(fp,envelope)}catch(error){lastError=error;if(error&&error.code==='TARGET_OFFLINE')throw error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,250*(2**attempt)))}}throw lastError||new Error('附件分块发送失败')}
  // 页面隐藏时保留已建立的长连接并立即补发一次保活 ping；回到前台时立刻探活/重连、拉取离线队列并刷新好友在线态。
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      NET.resume('visibility');
    } else if (document.visibilityState === 'hidden') {
      _lastHiddenAt = Date.now();
      uniqueActiveSockets().forEach(socket => {
        if (socket && socket.readyState === 1) {
          try { socket.send('{"t":"ping"}'); } catch (e) {}
        }
      });
    }
  });
  window.addEventListener('focus', () => NET.resume('focus'));
  window.addEventListener('pageshow', () => NET.resume('pageshow'));
  window.addEventListener('online', () => {
    if (hasNativeWsBridge()) return;
    NET.onNativeNetworkChanged({ online: true, transport: 'browser' });
  });
  window.addEventListener('offline', () => {
    if (hasNativeWsBridge()) return;
    NET.onNativeNetworkChanged({ online: false, transport: 'browser' });
  });
})();
