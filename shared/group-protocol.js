// chat for world · 双端共享纯 JS 加密群聊与梁山会议多主持账本协议（Web Crypto ONLY）
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWGroupProtocol) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；内置 RFC 7748 纯 JS X25519 兜底以兼容老 WebView。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWGroupProtocol = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==================== 协议常量 ==================== */
  const MAX_ADMINS = 3;
  const DEFAULT_LEDGER_WINDOW = 200;
  const MAX_LEDGER_EVENTS = 500;
  const HOST_SYNC_COOLDOWN_MS = 3000;
  const MAX_SYNC_BATCH = 50;
  const MAX_ANNOUNCEMENT_LENGTH = 300;
  const MAX_WELCOME_LENGTH = 300;
  const MAX_ANNOUNCEMENT_HISTORY = 20;
  const MAX_MENTIONS_PER_MESSAGE = 20;
  const GROUP_MUTE_MODES = Object.freeze(['all', 'mentions_only', 'none']);

  const TEXT_ENC = new TextEncoder();
  const TEXT_DEC = new TextDecoder();

  /* ==================== 基础编解码与密码学工具 ==================== */
  function getCrypto() {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.getRandomValues || !c.subtle) {
      throw new Error('Web Crypto API (crypto.subtle & crypto.getRandomValues) is required');
    }
    return c;
  }

  function randomBytes(len) {
    const out = new Uint8Array(len);
    getCrypto().getRandomValues(out);
    return out;
  }

  function randomHex(byteLen) {
    const bytes = randomBytes(byteLen);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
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

  function bufToB64url(input) {
    return bufToB64(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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

  /* ---------- 纯 JS RFC 7748 X25519 兜底（仅当老 WebView 不支持 WebCrypto X25519 时触发） ---------- */
  const XJS_P = (1n << 255n) - 19n;

  function xjsDecodeU(bytes) {
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i] & 255);
    return v & ((1n << 255n) - 1n);
  }

  function xjsClampScalar(bytes) {
    const k = new Uint8Array(bytes.slice(0, 32));
    k[0] &= 248;
    k[31] &= 127;
    k[31] |= 64;
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(k[i]);
    return v;
  }

  function xjsEncodeLE(value) {
    const out = new Uint8Array(32);
    let v = ((value % XJS_P) + XJS_P) % XJS_P;
    for (let i = 0; i < 32; i++) {
      out[i] = Number(v & 255n);
      v >>= 8n;
    }
    return out;
  }

  function xjsMul(a, b) { return (a * b) % XJS_P; }
  function xjsSub(a, b) { return (a - b + XJS_P) % XJS_P; }

  function xjsInv(v) {
    let r = 1n, b = v % XJS_P, e = XJS_P - 2n;
    while (e > 0n) {
      if (e & 1n) r = (r * b) % XJS_P;
      b = (b * b) % XJS_P;
      e >>= 1n;
    }
    return r;
  }

  function xjsCswap(swap, a, b) {
    const d = (0n - swap) & (a - b);
    return [a - d, b + d];
  }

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
      const A = (x2 + z2) % XJS_P;
      const AA = xjsMul(A, A);
      const B = xjsSub(x2, z2);
      const BB = xjsMul(B, B);
      const E = xjsSub(AA, BB);
      const C = (x3 + z3) % XJS_P;
      const D = xjsSub(x3, z3);
      const DA = xjsMul(D, A);
      const CB = xjsMul(C, B);
      const sum = (DA + CB) % XJS_P;
      const diff = xjsSub(DA, CB);
      x3 = xjsMul(sum, sum);
      z3 = xjsMul(xjsMul(diff, diff), x1);
      x2 = xjsMul(AA, BB);
      z2 = xjsMul(E, (AA + 121665n * E) % XJS_P);
    }
    [x2, x3] = xjsCswap(swap, x2, x3);
    [z2, z3] = xjsCswap(swap, z2, z3);
    return xjsEncodeLE(xjsMul(x2, xjsInv(z2)));
  }

  let _x25519SubtleSupported = null;
  async function supportsWebCryptoX25519() {
    if (_x25519SubtleSupported !== null) return _x25519SubtleSupported;
    const c = getCrypto();
    try {
      const probe = new Uint8Array(32);
      probe[0] = 9;
      await c.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: bufToB64url(probe) }, { name: 'X25519' }, false, []);
      _x25519SubtleSupported = true;
    } catch {
      _x25519SubtleSupported = false;
    }
    return _x25519SubtleSupported;
  }

  function extractX25519Pub(pubLike) {
    if (!pubLike) return '';
    if (typeof pubLike === 'string') return pubLike.trim();
    if (typeof pubLike === 'object') {
      if (typeof pubLike.x25519 === 'string' && pubLike.x25519.trim()) return pubLike.x25519.trim();
      if (typeof pubLike.x === 'string' && pubLike.x.trim()) return pubLike.x.trim();
      if (pubLike.pub) return extractX25519Pub(pubLike.pub);
    }
    return '';
  }

  function isCryptoKey(val) {
    return typeof CryptoKey !== 'undefined' && val instanceof CryptoKey;
  }

  function normalizePrivJwk(myPrivJwk) {
    if (!myPrivJwk || typeof myPrivJwk !== 'object') return null;
    if (isCryptoKey(myPrivJwk)) return myPrivJwk;
    const d = myPrivJwk.d || myPrivJwk.priv || '';
    const x = myPrivJwk.x || myPrivJwk.pub || '';
    if (!d) return null;
    const jwk = { kty: 'OKP', crv: 'X25519', d: String(d) };
    if (x) jwk.x = String(x);
    return jwk;
  }

  function assertNonZeroBytes(bytes) {
    let acc = 0;
    for (let i = 0; i < bytes.length; i++) acc |= bytes[i];
    if (acc === 0) throw new Error('rejected all-zero X25519 shared secret');
  }

  /**
   * 派生与对端 X25519 公钥的 32 字节 AES-256-GCM 包装密钥（SHA-256(ECDH(myPriv, peerPub))）。
   * 同时支持：
   *  1. deriveWrapKey 回调（兼容 Electron Desktop 主进程 IPC `window.cfw.crypto.shared(peerPub)`，直接返回 base64/Uint8Array 的 SHA-256(shared)）；
   *  2. WebCrypto CryptoKey / JWK（现代 Electron / Android WebView / Node 22+）；
   *  3. RFC 7748 纯 JS X25519 兜底（老 Android WebView）。
   */
  async function derivePairwiseWrapKey({ myPrivJwk, peerPubX, deriveWrapKey, cachedPrivKey }) {
    const cleanPeerX = extractX25519Pub(peerPubX);
    if (!cleanPeerX) throw new Error('missing peer X25519 public key');
    const c = getCrypto();

    // 路径 A：调用方提供外部共享密钥派生回调（例如 Desktop `window.cfw.crypto.shared`）
    const providerFn = typeof deriveWrapKey === 'function'
      ? deriveWrapKey
      : (typeof myPrivJwk === 'function' ? myPrivJwk : null);
    if (providerFn) {
      const rawOut = await providerFn(cleanPeerX);
      let keyBytes;
      if (typeof rawOut === 'string') keyBytes = b64ToBuf(rawOut);
      else if (rawOut instanceof Uint8Array) keyBytes = rawOut;
      else if (rawOut instanceof ArrayBuffer) keyBytes = new Uint8Array(rawOut);
      else throw new Error('deriveWrapKey returned unsupported key format');
      if (keyBytes.length !== 32) throw new Error('derived wrap key must be 32 bytes');
      return c.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    }

    const priv = cachedPrivKey || normalizePrivJwk(myPrivJwk);
    if (!priv) throw new Error('missing myPrivJwk (X25519 private key or deriveWrapKey callback)');

    let sharedBytes;
    if (isCryptoKey(priv) || await supportsWebCryptoX25519()) {
      const privKey = isCryptoKey(priv)
        ? priv
        : await c.subtle.importKey('jwk', priv, { name: 'X25519' }, false, ['deriveBits']);
      const pubKey = await c.subtle.importKey(
        'jwk',
        { kty: 'OKP', crv: 'X25519', x: cleanPeerX },
        { name: 'X25519' },
        false,
        []
      );
      const bits = await c.subtle.deriveBits({ name: 'X25519', public: pubKey }, privKey, 256);
      sharedBytes = new Uint8Array(bits);
    } else {
      if (!priv.d) throw new Error('X25519 fallback requires JWK private scalar d');
      sharedBytes = xjsScalarMult(b64ToBuf(priv.d), b64ToBuf(cleanPeerX));
    }

    assertNonZeroBytes(sharedBytes);
    const wrapRaw = await c.subtle.digest('SHA-256', sharedBytes);
    return c.subtle.importKey('raw', wrapRaw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  /* ==================== ID 与随机令牌生成（拒绝采样，绝不用 Math.random） ==================== */
  function generateGroupId() {
    return 'grp_' + randomHex(8);
  }

  function generateEventId() {
    return 'gev_' + Date.now().toString(36) + '_' + randomHex(5);
  }

  function generateGroupVc() {
    // 拒绝采样消除模偏差：floor(2^32 / 1_000_000) * 1_000_000 = 4294000000
    const CEILING = 4294000000;
    const buf = new Uint32Array(1);
    const c = getCrypto();
    for (let i = 0; i < 64; i++) {
      c.getRandomValues(buf);
      if (buf[0] < CEILING) {
        return String(buf[0] % 1000000).padStart(6, '0');
      }
    }
    c.getRandomValues(buf);
    return String(buf[0] % 1000000).padStart(6, '0');
  }

  function generateLedgerToken() {
    return randomHex(24);
  }

  function generateAnnouncementId() {
    return 'ann_' + Date.now().toString(36) + '_' + randomHex(4);
  }

  /* ==================== 群档案结构与角色辅助 ==================== */
  function cleanStr(val, maxLen) {
    const s = String(val == null ? '' : val).trim();
    return typeof maxLen === 'number' ? s.slice(0, maxLen) : s;
  }

  function normalizePub(pub) {
    if (!pub) return null;
    if (typeof pub === 'string') {
      const x = pub.trim();
      return x ? { x25519: x } : null;
    }
    if (typeof pub === 'object') {
      const x = extractX25519Pub(pub);
      if (!x) return null;
      const out = { x25519: x };
      if (typeof pub.ed25519 === 'string' && pub.ed25519.trim()) out.ed25519 = pub.ed25519.trim();
      return out;
    }
    return null;
  }

  function normalizeRosterEntry(entry, fallbackFp, now) {
    if (typeof entry === 'string') {
      const fp = entry.trim();
      if (!fp) return null;
      return { fp, code: '', nick: '', pub: null, joinedAt: now };
    }
    if (!entry || typeof entry !== 'object') return null;
    const fp = cleanStr(entry.fp || fallbackFp, 128);
    if (!fp) return null;
    return {
      fp,
      code: cleanStr(entry.code, 48),
      nick: cleanStr(entry.nick || entry.name, 64),
      pub: normalizePub(entry.pub || entry.x25519),
      joinedAt: Number(entry.joinedAt) > 0 ? Number(entry.joinedAt) : now
    };
  }

  function sanitizeMutedMap(rawMuted, ownerFp, roster) {
    const out = {};
    if (!rawMuted || typeof rawMuted !== 'object' || Array.isArray(rawMuted)) return out;
    const active = roster && typeof roster === 'object' ? roster : {};
    for (const [rawFp, rec] of Object.entries(rawMuted)) {
      const fp = cleanStr(rawFp, 128);
      if (!fp || fp === ownerFp || !Object.prototype.hasOwnProperty.call(active, fp)) continue;
      if (!rec || typeof rec !== 'object') continue;
      const untilNum = Number(rec.until);
      if (untilNum !== 0 && (!Number.isFinite(untilNum) || untilNum < 0)) continue;
      out[fp] = {
        until: untilNum === 0 ? 0 : Math.floor(untilNum),
        by: cleanStr(rec.by, 128),
        at: Number(rec.at) > 0 ? Math.floor(Number(rec.at)) : 0
      };
    }
    return out;
  }

  function normalizeAnnouncementEntry(raw, fallback = {}) {
    if (!raw || typeof raw !== 'object') return null;
    const text = cleanStr(raw.text, MAX_ANNOUNCEMENT_LENGTH);
    if (!text) return null;
    const updatedAtRaw = Number(raw.updatedAt != null ? raw.updatedAt : fallback.updatedAt);
    const updatedAt = Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : Date.now();
    const id = cleanStr(raw.id || fallback.id, 96) || `ann_${updatedAt.toString(36)}`;
    const welcomeText = cleanStr(raw.welcomeText, MAX_WELCOME_LENGTH);
    const out = {
      id,
      text,
      authorCode: cleanStr(raw.authorCode != null ? raw.authorCode : fallback.authorCode, 48),
      authorFp: cleanStr(raw.authorFp != null ? raw.authorFp : fallback.authorFp, 128),
      authorNick: cleanStr(raw.authorNick != null ? raw.authorNick : fallback.authorNick, 64),
      updatedAt,
      pinned: raw.pinned !== false
    };
    if (welcomeText) out.welcomeText = welcomeText;
    return out;
  }

  function sanitizeAnnouncementHistory(rawList) {
    if (!Array.isArray(rawList)) return [];
    const byId = new Map();
    for (const item of rawList) {
      const norm = normalizeAnnouncementEntry(item);
      if (!norm) continue;
      const prev = byId.get(norm.id);
      if (!prev || norm.updatedAt >= prev.updatedAt) {
        byId.set(norm.id, norm);
      }
    }
    const sorted = Array.from(byId.values()).sort((a, b) => {
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return a.id < b.id ? 1 : (a.id > b.id ? -1 : 0);
    });
    return sorted.slice(0, MAX_ANNOUNCEMENT_HISTORY);
  }

  function cloneGroup(group) {
    if (!group || typeof group !== 'object') return null;
    const roster = {};
    if (group.roster && typeof group.roster === 'object') {
      for (const [fp, rec] of Object.entries(group.roster)) {
        if (!rec || typeof rec !== 'object') continue;
        roster[fp] = {
          fp: rec.fp || fp,
          code: rec.code || '',
          nick: rec.nick || '',
          pub: rec.pub ? { ...rec.pub } : null,
          joinedAt: Number(rec.joinedAt) || 0
        };
      }
    }
    const muted = {};
    if (group.muted && typeof group.muted === 'object' && !Array.isArray(group.muted)) {
      for (const [fp, rec] of Object.entries(group.muted)) {
        if (!rec || typeof rec !== 'object') continue;
        const untilNum = Number(rec.until);
        if (untilNum !== 0 && (!Number.isFinite(untilNum) || untilNum < 0)) continue;
        muted[fp] = {
          until: untilNum === 0 ? 0 : Math.floor(untilNum),
          by: cleanStr(rec.by, 128),
          at: Number(rec.at) > 0 ? Math.floor(Number(rec.at)) : 0
        };
      }
    }
    const announcementHistory = sanitizeAnnouncementHistory(group.announcementHistory).map(e => ({ ...e }));
    return {
      ...group,
      admins: Array.isArray(group.admins) ? [...group.admins] : [],
      hosts: Array.isArray(group.hosts) ? [...group.hosts] : [],
      roster,
      muted,
      announcementHistory
    };
  }

  function sanitizeRoleLists(ownerFp, rawAdmins, rawHosts, roster) {
    const active = new Set(Object.keys(roster || {}));
    const admins = [];
    const seenAdmins = new Set();
    for (const raw of (Array.isArray(rawAdmins) ? rawAdmins : [])) {
      const fp = cleanStr(raw, 128);
      if (!fp || fp === ownerFp || !active.has(fp) || seenAdmins.has(fp)) continue;
      if (admins.length >= MAX_ADMINS) break;
      seenAdmins.add(fp);
      admins.push(fp);
    }
    const hosts = [];
    const seenHosts = new Set();
    for (const raw of (Array.isArray(rawHosts) ? rawHosts : [])) {
      const fp = cleanStr(raw, 128);
      if (!fp || fp === ownerFp || seenAdmins.has(fp) || !active.has(fp) || seenHosts.has(fp)) continue;
      seenHosts.add(fp);
      hosts.push(fp);
    }
    return { admins, hosts };
  }

  function createGroupRecord({
    name,
    ownerFp,
    ownerCode = '',
    ownerNick = '群主',
    ownerPub = null,
    announcement = '',
    welcomeText = '',
    vc,
    groupId,
    ledgerMode = 'meeting',
    ledgerToken = ''
  } = {}) {
    const now = Date.now();
    const cleanOwnerFp = cleanStr(ownerFp, 128);
    const cleanOwnerCode = cleanStr(ownerCode, 48);
    const cleanOwnerNick = cleanStr(ownerNick, 64) || '群主';
    const cleanAnn = cleanStr(announcement, MAX_ANNOUNCEMENT_LENGTH);
    const cleanWelcome = cleanStr(welcomeText, MAX_WELCOME_LENGTH);
    const annId = cleanAnn ? generateAnnouncementId() : '';
    const annHistory = cleanAnn
      ? [{
          id: annId,
          text: cleanAnn,
          authorCode: cleanOwnerCode,
          authorFp: cleanOwnerFp,
          authorNick: cleanOwnerNick,
          updatedAt: now,
          pinned: true,
          ...(cleanWelcome ? { welcomeText: cleanWelcome } : {})
        }]
      : [];
    const mode = ledgerMode === 'cloud' ? 'cloud' : 'meeting';
    const token = cleanStr(ledgerToken, 128) || (mode === 'cloud' ? generateLedgerToken() : '');
    const roster = {};
    if (cleanOwnerFp) {
      roster[cleanOwnerFp] = {
        fp: cleanOwnerFp,
        code: cleanOwnerCode,
        nick: cleanOwnerNick,
        pub: normalizePub(ownerPub),
        joinedAt: now
      };
    }
    return {
      groupId: cleanStr(groupId, 64) || generateGroupId(),
      name: cleanStr(name, 32) || '未命名群聊',
      announcement: cleanAnn,
      announcementId: annId,
      announcementAuthorCode: cleanAnn ? cleanOwnerCode : '',
      announcementAuthorFp: cleanAnn ? cleanOwnerFp : '',
      announcementAuthorNick: cleanAnn ? cleanOwnerNick : '',
      announcementUpdatedAt: cleanAnn ? now : 0,
      announcementPinned: Boolean(cleanAnn),
      welcomeText: cleanWelcome,
      announcementHistory: annHistory,
      vc: cleanStr(vc, 16) || generateGroupVc(),
      rev: 1,
      ownerFp: cleanOwnerFp,
      admins: [],
      hosts: [],
      roster,
      muted: {},
      ledgerMode: mode,
      ledgerToken: token,
      cloudSeq: 0,
      disbanded: false,
      updatedAt: now
    };
  }

  /**
   * 原地安全升级旧版按名称索引的群聊对象（如 { name, group: true, members, memberFps, ownerFp, vc }），
   * 不丢弃既有字段，并补齐标准 v1 群聊协议结构。
   */
  function normalizeGroupRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const now = Date.now();
    const roster = {};

    // 1. 保留现有 roster
    if (raw.roster && typeof raw.roster === 'object' && !Array.isArray(raw.roster)) {
      for (const [k, v] of Object.entries(raw.roster)) {
        const entry = normalizeRosterEntry(v, k, now);
        if (entry) roster[entry.fp] = entry;
      }
    }

    // 2. 兼容旧版 members 数组（对象或 fp 字符串）
    if (Array.isArray(raw.members)) {
      for (const m of raw.members) {
        const entry = normalizeRosterEntry(m, '', now);
        if (entry) {
          const prev = roster[entry.fp];
          roster[entry.fp] = prev
            ? {
                fp: entry.fp,
                code: prev.code || entry.code,
                nick: prev.nick || entry.nick,
                pub: prev.pub || entry.pub,
                joinedAt: prev.joinedAt || entry.joinedAt
              }
            : entry;
        }
      }
    }

    // 3. 兼容旧版 memberFps 字符串数组
    if (Array.isArray(raw.memberFps)) {
      for (const mfp of raw.memberFps) {
        const fp = cleanStr(mfp, 128);
        if (fp && !roster[fp]) {
          roster[fp] = { fp, code: '', nick: '', pub: null, joinedAt: now };
        }
      }
    }

    const ownerFp = cleanStr(raw.ownerFp, 128) || Object.keys(roster)[0] || '';
    if (ownerFp && !roster[ownerFp]) {
      roster[ownerFp] = {
        fp: ownerFp,
        code: cleanStr(raw.ownerCode, 48),
        nick: cleanStr(raw.ownerNick, 64) || '群主',
        pub: normalizePub(raw.ownerPub),
        joinedAt: now
      };
    }

    const { admins, hosts } = sanitizeRoleLists(ownerFp, raw.admins, raw.hosts, roster);
    const ledgerMode = raw.ledgerMode === 'cloud' ? 'cloud' : 'meeting';

    raw.groupId = cleanStr(raw.groupId || raw.gid, 64) || generateGroupId();
    raw.name = cleanStr(raw.name, 32) || '未命名群聊';
    raw.announcement = cleanStr(raw.announcement, MAX_ANNOUNCEMENT_LENGTH);
    raw.welcomeText = cleanStr(raw.welcomeText, MAX_WELCOME_LENGTH);
    let annHistory = sanitizeAnnouncementHistory(raw.announcementHistory);
    if (raw.announcement && annHistory.length === 0) {
      const legacyTs = Number(raw.announcementUpdatedAt) > 0
        ? Math.floor(Number(raw.announcementUpdatedAt))
        : (Number(raw.updatedAt) > 0 ? Math.floor(Number(raw.updatedAt)) : now);
      const legacyId = cleanStr(raw.announcementId, 96) || `ann_legacy_${legacyTs}`;
      const ownerRec = ownerFp && roster[ownerFp] ? roster[ownerFp] : null;
      annHistory = [{
        id: legacyId,
        text: raw.announcement,
        authorCode: cleanStr(raw.announcementAuthorCode || (ownerRec && ownerRec.code) || '', 48),
        authorFp: cleanStr(raw.announcementAuthorFp || ownerFp, 128),
        authorNick: cleanStr(raw.announcementAuthorNick || (ownerRec && ownerRec.nick) || '', 64),
        updatedAt: legacyTs,
        pinned: raw.announcementPinned !== false,
        ...(raw.welcomeText ? { welcomeText: raw.welcomeText } : {})
      }];
    }
    const latestAnn = annHistory[0] || null;
    raw.announcementId = raw.announcement
      ? (cleanStr(raw.announcementId, 96) || (latestAnn && latestAnn.id) || '')
      : '';
    raw.announcementAuthorCode = raw.announcement
      ? cleanStr(raw.announcementAuthorCode || (latestAnn && latestAnn.authorCode) || '', 48)
      : '';
    raw.announcementAuthorFp = raw.announcement
      ? cleanStr(raw.announcementAuthorFp || (latestAnn && latestAnn.authorFp) || '', 128)
      : '';
    raw.announcementAuthorNick = raw.announcement
      ? cleanStr(raw.announcementAuthorNick || (latestAnn && latestAnn.authorNick) || '', 64)
      : '';
    raw.announcementUpdatedAt = raw.announcement
      ? (Number(raw.announcementUpdatedAt) > 0 ? Math.floor(Number(raw.announcementUpdatedAt)) : (latestAnn ? latestAnn.updatedAt : 0))
      : 0;
    raw.announcementPinned = Boolean(raw.announcement) && raw.announcementPinned !== false;
    raw.announcementHistory = annHistory;
    raw.vc = cleanStr(raw.vc, 16) || generateGroupVc();
    raw.rev = Number.isInteger(Number(raw.rev)) && Number(raw.rev) >= 1 ? Number(raw.rev) : 1;
    raw.ownerFp = ownerFp;
    raw.admins = admins;
    raw.hosts = hosts;
    raw.roster = roster;
    raw.muted = sanitizeMutedMap(raw.muted, ownerFp, roster);
    raw.ledgerMode = ledgerMode;
    raw.ledgerToken = cleanStr(raw.ledgerToken, 128);
    raw.cloudSeq = Number(raw.cloudSeq) >= 0 ? Number(raw.cloudSeq) : 0;
    raw.disbanded = Boolean(raw.disbanded);
    raw.updatedAt = Number(raw.updatedAt) > 0 ? Number(raw.updatedAt) : now;
    return raw;
  }

  function getMemberRole(group, fp) {
    if (!group || typeof group !== 'object') return null;
    const cleanFp = cleanStr(fp, 128);
    if (!cleanFp) return null;
    if (!group.roster || !Object.prototype.hasOwnProperty.call(group.roster, cleanFp)) return null;
    if (cleanFp === group.ownerFp) return 'owner';
    if (Array.isArray(group.admins) && group.admins.includes(cleanFp)) return 'admin';
    if (Array.isArray(group.hosts) && group.hosts.includes(cleanFp)) return 'host';
    return 'member';
  }

  function isHostRole(group, fp) {
    const role = getMemberRole(group, fp);
    return role === 'owner' || role === 'admin' || role === 'host';
  }

  function canManageGroup(group, fp) {
    const role = getMemberRole(group, fp);
    return role === 'owner' || role === 'admin';
  }

  function listAllHostFps(group) {
    if (!group || typeof group !== 'object' || !group.roster) return [];
    const active = group.roster;
    const seen = new Set();
    const out = [];
    const candidates = [
      group.ownerFp,
      ...(Array.isArray(group.admins) ? group.admins : []),
      ...(Array.isArray(group.hosts) ? group.hosts : [])
    ];
    for (const rawFp of candidates) {
      const fp = cleanStr(rawFp, 128);
      if (!fp || seen.has(fp) || !Object.prototype.hasOwnProperty.call(active, fp)) continue;
      seen.add(fp);
      out.push(fp);
    }
    return out;
  }

  function listRecipientMembers(group, excludeFp = null) {
    if (!group || typeof group !== 'object' || !group.roster) return [];
    const skip = excludeFp ? cleanStr(excludeFp, 128) : '';
    const out = [];
    for (const [fp, rec] of Object.entries(group.roster)) {
      if (!rec || !fp || (skip && fp === skip)) continue;
      out.push({
        fp: rec.fp || fp,
        code: rec.code || '',
        nick: rec.nick || '',
        pub: rec.pub ? { ...rec.pub } : null
      });
    }
    return out;
  }

  /* ==================== 权限守卫与成员/角色变更 ==================== */
  function setGroupAdmin(group, actorFp, targetFp, isAdmin) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (getMemberRole(group, actorFp) !== 'owner') {
      return { ok: false, error: 'owner_only' };
    }
    const tFp = cleanStr(targetFp, 128);
    if (!tFp || !group.roster || !group.roster[tFp]) {
      return { ok: false, error: 'member_not_found' };
    }
    if (tFp === group.ownerFp) {
      return { ok: false, error: 'cannot_modify_owner' };
    }

    const next = cloneGroup(group);
    const wantAdmin = Boolean(isAdmin);
    const exists = next.admins.includes(tFp);

    if (wantAdmin) {
      if (exists) return { ok: true, group: next, changed: false };
      if (next.admins.length >= MAX_ADMINS) {
        return { ok: false, error: 'max_admins_reached', max: MAX_ADMINS };
      }
      next.admins.push(tFp);
      // 升任管理员后从普通主持列表移出（管理员天然具备主持身份）
      next.hosts = next.hosts.filter(f => f !== tFp);
    } else {
      if (!exists) return { ok: true, group: next, changed: false };
      next.admins = next.admins.filter(f => f !== tFp);
    }

    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = Date.now();
    return { ok: true, group: next, changed: true };
  }

  function setGroupHost(group, actorFp, targetFp, isHost) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const aFp = cleanStr(actorFp, 128);
    const tFp = cleanStr(targetFp, 128);
    const wantHost = Boolean(isHost);

    if (!tFp || !group.roster || !group.roster[tFp]) {
      return { ok: false, error: 'member_not_found' };
    }
    const targetRole = getMemberRole(group, tFp);
    if (targetRole === 'owner' || targetRole === 'admin') {
      return { ok: false, error: 'already_privileged_host' };
    }

    const actorRole = getMemberRole(group, aFp);
    const isVoluntaryStepDown = (aFp === tFp && wantHost === false && targetRole === 'host');
    if (!isVoluntaryStepDown && actorRole !== 'owner' && actorRole !== 'admin') {
      return { ok: false, error: 'forbidden' };
    }

    const next = cloneGroup(group);
    const exists = next.hosts.includes(tFp);
    if (wantHost) {
      if (exists) return { ok: true, group: next, changed: false };
      next.hosts.push(tFp);
    } else {
      if (!exists) return { ok: true, group: next, changed: false };
      next.hosts = next.hosts.filter(f => f !== tFp);
    }

    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = Date.now();
    return { ok: true, group: next, changed: true };
  }

  function addGroupMember(group, actorFp, member) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) {
      return { ok: false, error: 'forbidden' };
    }
    const now = Date.now();
    const entry = normalizeRosterEntry(member, '', now);
    if (!entry) return { ok: false, error: 'invalid_member' };

    const next = cloneGroup(group);
    const existed = Boolean(next.roster[entry.fp]);
    const prev = next.roster[entry.fp];
    next.roster[entry.fp] = prev
      ? {
          fp: entry.fp,
          code: entry.code || prev.code,
          nick: entry.nick || prev.nick,
          pub: entry.pub || prev.pub,
          joinedAt: prev.joinedAt || now
        }
      : entry;

    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = now;
    return { ok: true, group: next, added: !existed };
  }

  function removeGroupMember(group, actorFp, targetFp) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const aFp = cleanStr(actorFp, 128);
    const tFp = cleanStr(targetFp, 128);

    const targetRole = getMemberRole(group, tFp);
    if (!targetRole) return { ok: false, error: 'member_not_found' };

    const actorRole = getMemberRole(group, aFp);
    const isSelfLeave = aFp === tFp;

    if (isSelfLeave) {
      if (targetRole === 'owner') {
        return { ok: false, error: 'owner_must_disband' };
      }
    } else if (actorRole === 'owner') {
      // 群主可移除除自己外的任何人
    } else if (actorRole === 'admin') {
      // 管理员只能踢出 host / member，绝不能踢 owner 或其他 admin
      if (targetRole === 'owner' || targetRole === 'admin') {
        return { ok: false, error: 'cannot_remove_privileged' };
      }
    } else {
      return { ok: false, error: 'forbidden' };
    }

    const next = cloneGroup(group);
    delete next.roster[tFp];
    delete next.muted[tFp];
    next.admins = next.admins.filter(f => f !== tFp);
    next.hosts = next.hosts.filter(f => f !== tFp);

    let tokenRotated = false;
    if (next.ledgerMode === 'cloud') {
      next.ledgerToken = generateLedgerToken();
      tokenRotated = true;
    }

    next.senderKeyEpoch = (Number(next.senderKeyEpoch) || 1) + 1;
    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = Date.now();
    return {
      ok: true,
      group: next,
      removedFp: tFp,
      selfLeave: isSelfLeave,
      tokenRotated,
      senderKeyEpoch: next.senderKeyEpoch
    };
  }

  function updateGroupMetaInfo(group, actorFp, patch = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const actorRole = getMemberRole(group, actorFp);
    if (actorRole !== 'owner' && actorRole !== 'admin') {
      return { ok: false, error: 'forbidden' };
    }

    const next = cloneGroup(group);
    let changed = false;

    if (patch && Object.prototype.hasOwnProperty.call(patch, 'name')) {
      const cleanName = String(patch.name == null ? '' : patch.name).trim();
      if (cleanName.length < 1 || cleanName.length > 32) {
        return { ok: false, error: 'invalid_group_name' };
      }
      if (cleanName !== next.name) {
        next.name = cleanName;
        changed = true;
      }
    }

    if (patch && Object.prototype.hasOwnProperty.call(patch, 'welcomeText')) {
      const cleanWelcome = String(patch.welcomeText == null ? '' : patch.welcomeText).trim();
      if (cleanWelcome.length > MAX_WELCOME_LENGTH) {
        return { ok: false, error: 'invalid_welcome_text' };
      }
      if (cleanWelcome !== cleanStr(next.welcomeText, MAX_WELCOME_LENGTH)) {
        next.welcomeText = cleanWelcome;
        changed = true;
      }
    }

    if (patch && Object.prototype.hasOwnProperty.call(patch, 'announcement')) {
      const cleanAnn = String(patch.announcement == null ? '' : patch.announcement).trim();
      if (cleanAnn.length > MAX_ANNOUNCEMENT_LENGTH) {
        return { ok: false, error: 'invalid_announcement' };
      }
      if (cleanAnn !== next.announcement) {
        const aFp = cleanStr(actorFp, 128);
        const actorRec = (next.roster && next.roster[aFp]) || {};
        const annTs = Math.max(Date.now(), (Number(next.announcementUpdatedAt) || 0) + 1);
        const authorCode = cleanStr(actorRec.code || '', 48);
        const authorNick = cleanStr(actorRec.nick || '', 64);
        next.announcement = cleanAnn;
        next.announcementUpdatedAt = annTs;
        next.announcementAuthorFp = aFp;
        next.announcementAuthorCode = authorCode;
        next.announcementAuthorNick = authorNick;
        next.announcementPinned = Boolean(cleanAnn);
        if (cleanAnn) {
          const annId = generateAnnouncementId();
          next.announcementId = annId;
          next.announcementHistory = sanitizeAnnouncementHistory([
            {
              id: annId,
              text: cleanAnn,
              authorCode,
              authorFp: aFp,
              authorNick,
              updatedAt: annTs,
              pinned: true,
              ...(next.welcomeText ? { welcomeText: next.welcomeText } : {})
            },
            ...(Array.isArray(next.announcementHistory) ? next.announcementHistory : [])
          ]);
        } else {
          next.announcementId = '';
        }
        changed = true;
      }
    }

    if (patch && Object.prototype.hasOwnProperty.call(patch, 'ledgerMode')) {
      if (actorRole !== 'owner') return { ok: false, error: 'owner_only' };
      const mode = patch.ledgerMode === 'cloud' ? 'cloud' : 'meeting';
      if (mode !== next.ledgerMode) {
        next.ledgerMode = mode;
        if (mode === 'cloud' && !next.ledgerToken) {
          next.ledgerToken = generateLedgerToken();
        }
        changed = true;
      }
    }

    if (patch && Object.prototype.hasOwnProperty.call(patch, 'ledgerToken')) {
      if (actorRole !== 'owner') return { ok: false, error: 'owner_only' };
      const tok = cleanStr(patch.ledgerToken, 128);
      if (tok !== next.ledgerToken) {
        next.ledgerToken = tok;
        changed = true;
      }
    }

    if (changed) {
      next.rev = Number(next.rev || 1) + 1;
      next.updatedAt = Date.now();
    }
    return { ok: true, group: next, changed };
  }

  function disbandGroup(group, actorFp) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (getMemberRole(group, actorFp) !== 'owner') {
      return { ok: false, error: 'owner_only' };
    }
    const next = cloneGroup(group);
    next.disbanded = true;
    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = Date.now();
    return { ok: true, group: next, disbanded: true };
  }

  function isMemberMuted(group, fp, now = Date.now()) {
    if (!group || typeof group !== 'object') {
      return { muted: false, until: null, remainingSec: 0 };
    }
    const cleanFp = cleanStr(fp, 128);
    if (!cleanFp || cleanFp === group.ownerFp) {
      return { muted: false, until: null, remainingSec: 0 };
    }
    const map = group.muted;
    if (!map || typeof map !== 'object' || !Object.prototype.hasOwnProperty.call(map, cleanFp)) {
      return { muted: false, until: null, remainingSec: 0 };
    }
    const rec = map[cleanFp];
    if (!rec || typeof rec !== 'object') {
      return { muted: false, until: null, remainingSec: 0 };
    }
    const until = Number(rec.until);
    if (until === 0) {
      return { muted: true, until: 0, remainingSec: 0 };
    }
    if (!Number.isFinite(until) || until < 0) {
      return { muted: false, until: null, remainingSec: 0 };
    }
    const cur = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (cur >= until) {
      return { muted: false, until: null, remainingSec: 0 };
    }
    return {
      muted: true,
      until,
      remainingSec: Math.max(1, Math.ceil((until - cur) / 1000))
    };
  }

  function setGroupMute(group, actorFp, targetFp, durationSec = 0) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const aFp = cleanStr(actorFp, 128);
    const tFp = cleanStr(targetFp, 128);

    const targetRole = getMemberRole(group, tFp);
    if (!targetRole) return { ok: false, error: 'member_not_found' };

    const actorRole = getMemberRole(group, aFp);
    if (actorRole === 'owner') {
      if (tFp === aFp || targetRole === 'owner') {
        return { ok: false, error: 'cannot_mute_owner' };
      }
    } else if (actorRole === 'admin') {
      if (targetRole === 'owner' || targetRole === 'admin') {
        return { ok: false, error: 'cannot_mute_privileged' };
      }
    } else {
      return { ok: false, error: 'forbidden' };
    }

    const now = Date.now();
    const next = cloneGroup(group);

    // 解除禁言：durationSec 为 null / false / 负数
    if (durationSec === null || durationSec === false || (typeof durationSec === 'number' && durationSec < 0)) {
      delete next.muted[tFp];
      next.rev = Number(next.rev || 1) + 1;
      next.updatedAt = now;
      return { ok: true, group: next, muted: false, until: null };
    }

    const sec = Number(durationSec);
    if (!Number.isFinite(sec) || sec < 0) {
      return { ok: false, error: 'invalid_duration' };
    }

    const until = sec === 0 ? 0 : (now + Math.round(sec * 1000));
    next.muted[tFp] = { until, by: aFp, at: now };
    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = now;
    return { ok: true, group: next, muted: true, until };
  }

  function sameMuteEntry(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return Number(a.until) === Number(b.until) && cleanStr(a.by, 128) === cleanStr(b.by, 128);
  }

  function createGroupAnnouncementEvent(group, actorFp, {
    text = '',
    welcomeText,
    pinned = true,
    id,
    updatedAt,
    authorCode,
    authorNick
  } = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const aFp = cleanStr(actorFp, 128);
    if (!canManageGroup(group, aFp)) {
      return { ok: false, error: 'forbidden' };
    }
    const rawText = String(text == null ? '' : text).trim();
    if (rawText.length > MAX_ANNOUNCEMENT_LENGTH) {
      return { ok: false, error: 'invalid_announcement' };
    }
    const hasWelcome = welcomeText !== undefined;
    const rawWelcome = hasWelcome ? String(welcomeText == null ? '' : welcomeText).trim() : '';
    if (hasWelcome && rawWelcome.length > MAX_WELCOME_LENGTH) {
      return { ok: false, error: 'invalid_welcome_text' };
    }

    const next = cloneGroup(group);
    const actorRec = (next.roster && next.roster[aFp]) || {};
    const cleanCode = cleanStr(authorCode !== undefined ? authorCode : actorRec.code, 48);
    const cleanNick = cleanStr(authorNick !== undefined ? authorNick : actorRec.nick, 64);
    const ts = Number(updatedAt) > 0
      ? Math.floor(Number(updatedAt))
      : Math.max(Date.now(), (Number(next.announcementUpdatedAt) || 0) + 1);
    const annId = cleanStr(id, 96) || generateAnnouncementId();
    const isPinned = Boolean(rawText) && (pinned !== false);

    const event = {
      t: 'group-announcement',
      gid: next.groupId,
      id: annId,
      text: rawText,
      authorCode: cleanCode,
      authorFp: aFp,
      authorNick: cleanNick,
      updatedAt: ts,
      pinned: isPinned
    };
    if (hasWelcome) {
      event.welcomeText = rawWelcome;
      next.welcomeText = rawWelcome;
    }

    next.announcement = rawText;
    next.announcementId = rawText ? annId : '';
    next.announcementAuthorCode = cleanCode;
    next.announcementAuthorFp = aFp;
    next.announcementAuthorNick = cleanNick;
    next.announcementUpdatedAt = ts;
    next.announcementPinned = isPinned;

    let entry = null;
    if (rawText) {
      entry = {
        id: annId,
        text: rawText,
        authorCode: cleanCode,
        authorFp: aFp,
        authorNick: cleanNick,
        updatedAt: ts,
        pinned: isPinned,
        ...(next.welcomeText ? { welcomeText: next.welcomeText } : {})
      };
      next.announcementHistory = sanitizeAnnouncementHistory([
        entry,
        ...(Array.isArray(next.announcementHistory) ? next.announcementHistory : [])
      ]);
    }

    next.rev = Number(next.rev || 1) + 1;
    next.updatedAt = Math.max(Date.now(), ts);
    return { ok: true, group: next, event, announcement: entry };
  }

  function applyGroupAnnouncement(localGroup, eventPayload, senderFp) {
    if (!localGroup || typeof localGroup !== 'object' || !eventPayload || typeof eventPayload !== 'object') {
      return { applied: false, reason: 'invalid_announcement_event' };
    }
    if (localGroup.disbanded) {
      return { applied: false, reason: 'group_disbanded' };
    }
    if (eventPayload.t && eventPayload.t !== 'group-announcement') {
      return { applied: false, reason: 'invalid_event_type' };
    }
    if (eventPayload.gid && String(eventPayload.gid) !== String(localGroup.groupId)) {
      return { applied: false, reason: 'group_id_mismatch' };
    }
    const sFp = cleanStr(senderFp, 128);
    if (!canManageGroup(localGroup, sFp)) {
      return { applied: false, reason: 'unauthorized_sender' };
    }
    if (eventPayload.authorFp && cleanStr(eventPayload.authorFp, 128) !== sFp) {
      return { applied: false, reason: 'author_mismatch' };
    }
    const annId = cleanStr(eventPayload.id, 96);
    if (!annId) {
      return { applied: false, reason: 'invalid_announcement_id' };
    }
    const evUpdatedAt = Number(eventPayload.updatedAt);
    if (!Number.isFinite(evUpdatedAt) || evUpdatedAt <= 0) {
      return { applied: false, reason: 'invalid_updated_at' };
    }
    const rawText = String(eventPayload.text == null ? '' : eventPayload.text).trim();
    if (rawText.length > MAX_ANNOUNCEMENT_LENGTH) {
      return { applied: false, reason: 'invalid_announcement' };
    }
    const hasWelcome = Object.prototype.hasOwnProperty.call(eventPayload, 'welcomeText');
    const rawWelcome = hasWelcome ? String(eventPayload.welcomeText == null ? '' : eventPayload.welcomeText).trim() : '';
    if (hasWelcome && rawWelcome.length > MAX_WELCOME_LENGTH) {
      return { applied: false, reason: 'invalid_welcome_text' };
    }

    const curUpdatedAt = Number(localGroup.announcementUpdatedAt) || 0;
    const evTs = Math.floor(evUpdatedAt);
    if (evTs < curUpdatedAt) {
      return { applied: false, reason: 'stale_announcement' };
    }
    if (annId === cleanStr(localGroup.announcementId, 96) && evTs <= curUpdatedAt) {
      return { applied: false, reason: 'duplicate_announcement' };
    }

    const next = cloneGroup(localGroup);
    const senderRec = (next.roster && next.roster[sFp]) || {};
    const cleanCode = cleanStr(eventPayload.authorCode || senderRec.code || '', 48);
    const cleanNick = cleanStr(eventPayload.authorNick || senderRec.nick || '', 64);
    const isPinned = Boolean(rawText) && (eventPayload.pinned !== false);

    next.announcement = rawText;
    next.announcementId = rawText ? annId : '';
    next.announcementAuthorCode = cleanCode;
    next.announcementAuthorFp = sFp;
    next.announcementAuthorNick = cleanNick;
    next.announcementUpdatedAt = evTs;
    next.announcementPinned = isPinned;
    if (hasWelcome) {
      next.welcomeText = rawWelcome;
    }

    let entry = null;
    if (rawText) {
      entry = {
        id: annId,
        text: rawText,
        authorCode: cleanCode,
        authorFp: sFp,
        authorNick: cleanNick,
        updatedAt: evTs,
        pinned: isPinned,
        ...(next.welcomeText ? { welcomeText: next.welcomeText } : {})
      };
      next.announcementHistory = sanitizeAnnouncementHistory([
        entry,
        ...(Array.isArray(next.announcementHistory) ? next.announcementHistory : [])
      ]);
    }
    next.updatedAt = Math.max(Number(next.updatedAt) || 0, evTs);

    return {
      applied: true,
      group: next,
      announcement: entry,
      isNewAnnouncement: Boolean(rawText && annId !== cleanStr(localGroup.announcementId, 96))
    };
  }

  function buildMetaSnapshot(group) {
    if (!group || typeof group !== 'object') throw new Error('invalid group');
    const copy = cloneGroup(group);
    return {
      t: 'g-meta',
      gid: copy.groupId,
      rev: Number(copy.rev || 1),
      name: copy.name,
      announcement: copy.announcement || '',
      announcementId: copy.announcementId || '',
      announcementAuthorCode: copy.announcementAuthorCode || '',
      announcementAuthorFp: copy.announcementAuthorFp || '',
      announcementAuthorNick: copy.announcementAuthorNick || '',
      announcementUpdatedAt: Number(copy.announcementUpdatedAt) || 0,
      announcementPinned: Boolean(copy.announcement) && copy.announcementPinned !== false,
      welcomeText: copy.welcomeText || '',
      announcementHistory: sanitizeAnnouncementHistory(copy.announcementHistory),
      ownerFp: copy.ownerFp,
      admins: copy.admins,
      hosts: copy.hosts,
      roster: copy.roster,
      muted: copy.muted,
      ledgerMode: copy.ledgerMode === 'cloud' ? 'cloud' : 'meeting',
      ledgerToken: copy.ledgerToken || '',
      disbanded: Boolean(copy.disbanded),
      updatedAt: Number(copy.updatedAt) || Date.now()
    };
  }

  function sameSortedList(a, b) {
    const sa = [...new Set(a || [])].sort();
    const sb = [...new Set(b || [])].sort();
    if (sa.length !== sb.length) return false;
    for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) return false;
    return true;
  }

  function applyGroupMeta(localGroup, metaPayload, senderFp, myFp = '') {
    if (!metaPayload || typeof metaPayload !== 'object' || !metaPayload.gid) {
      return { applied: false, reason: 'invalid_meta' };
    }
    const sFp = cleanStr(senderFp, 128);
    const mFp = cleanStr(myFp, 128);
    const incomingRev = Number(metaPayload.rev || 0);
    if (!Number.isFinite(incomingRev) || incomingRev < 1) {
      return { applied: false, reason: 'invalid_rev' };
    }

    // 校验 incoming admins 数量上限（绝不接受超限快照）
    const rawIncomingAdmins = Array.isArray(metaPayload.admins)
      ? [...new Set(metaPayload.admins.map(f => cleanStr(f, 128)).filter(f => f && f !== metaPayload.ownerFp))]
      : [];
    if (rawIncomingAdmins.length > MAX_ADMINS) {
      return { applied: false, reason: 'max_admins_exceeded' };
    }

    // 规范化传入 roster
    const now = Date.now();
    const incomingRoster = {};
    if (metaPayload.roster && typeof metaPayload.roster === 'object' && !Array.isArray(metaPayload.roster)) {
      for (const [k, v] of Object.entries(metaPayload.roster)) {
        const entry = normalizeRosterEntry(v, k, now);
        if (entry) incomingRoster[entry.fp] = entry;
      }
    }

    // 首次拉群自举场景：本地尚无此群档案
    if (!localGroup) {
      const ownerFp = cleanStr(metaPayload.ownerFp, 128);
      if (!ownerFp || !incomingRoster[ownerFp]) {
        return { applied: false, reason: 'invalid_owner' };
      }
      if (sFp !== ownerFp && !rawIncomingAdmins.includes(sFp)) {
        return { applied: false, reason: 'unauthorized_sender' };
      }
      const { admins, hosts } = sanitizeRoleLists(ownerFp, rawIncomingAdmins, metaPayload.hosts, incomingRoster);
      const bootstrapMuted = sanitizeMutedMap(metaPayload.muted, ownerFp, incomingRoster);
      if (sFp !== ownerFp) {
        // 管理员发送的自举快照中，绝不允许包含对其他管理员的禁言（仅群主可禁言管理员）
        for (const admFp of admins) {
          delete bootstrapMuted[admFp];
        }
      }
      const bootstrapAnn = cleanStr(metaPayload.announcement, MAX_ANNOUNCEMENT_LENGTH);
      const bootstrapWelcome = cleanStr(metaPayload.welcomeText, MAX_WELCOME_LENGTH);
      const bootstrapAnnTs = Number(metaPayload.announcementUpdatedAt) > 0
        ? Math.floor(Number(metaPayload.announcementUpdatedAt))
        : (Number(metaPayload.updatedAt) || now);
      const bootstrapAnnId = bootstrapAnn
        ? (cleanStr(metaPayload.announcementId, 96) || `ann_meta_${incomingRev}_${bootstrapAnnTs}`)
        : '';
      let bootstrapHistory = sanitizeAnnouncementHistory(metaPayload.announcementHistory);
      if (bootstrapAnn && bootstrapHistory.length === 0) {
        const sRec = incomingRoster[sFp] || {};
        bootstrapHistory = [{
          id: bootstrapAnnId,
          text: bootstrapAnn,
          authorCode: cleanStr(metaPayload.announcementAuthorCode || sRec.code || '', 48),
          authorFp: cleanStr(metaPayload.announcementAuthorFp || sFp, 128),
          authorNick: cleanStr(metaPayload.announcementAuthorNick || sRec.nick || '', 64),
          updatedAt: bootstrapAnnTs,
          pinned: metaPayload.announcementPinned !== false,
          ...(bootstrapWelcome ? { welcomeText: bootstrapWelcome } : {})
        }];
      }
      const nextGroup = {
        groupId: cleanStr(metaPayload.gid, 64),
        name: cleanStr(metaPayload.name, 32) || '未命名群聊',
        announcement: bootstrapAnn,
        announcementId: bootstrapAnnId,
        announcementAuthorCode: bootstrapAnn ? cleanStr(metaPayload.announcementAuthorCode || '', 48) : '',
        announcementAuthorFp: bootstrapAnn ? cleanStr(metaPayload.announcementAuthorFp || sFp, 128) : '',
        announcementAuthorNick: bootstrapAnn ? cleanStr(metaPayload.announcementAuthorNick || '', 64) : '',
        announcementUpdatedAt: bootstrapAnn ? bootstrapAnnTs : 0,
        announcementPinned: Boolean(bootstrapAnn) && metaPayload.announcementPinned !== false,
        welcomeText: bootstrapWelcome,
        announcementHistory: bootstrapHistory,
        vc: cleanStr(metaPayload.vc, 16) || generateGroupVc(),
        rev: incomingRev,
        ownerFp,
        admins,
        hosts,
        roster: incomingRoster,
        muted: bootstrapMuted,
        ledgerMode: metaPayload.ledgerMode === 'cloud' ? 'cloud' : 'meeting',
        ledgerToken: cleanStr(metaPayload.ledgerToken, 128),
        cloudSeq: 0,
        disbanded: Boolean(metaPayload.disbanded),
        updatedAt: Number(metaPayload.updatedAt) || now
      };
      const nextRole = getMemberRole(nextGroup, mFp);
      return {
        applied: true,
        group: nextGroup,
        kickedSelf: Boolean(mFp && !nextGroup.roster[mFp]),
        disbanded: Boolean(nextGroup.disbanded),
        becameHost: isHostRole(nextGroup, mFp),
        roleChanged: nextRole !== null,
        prevRole: null,
        nextRole
      };
    }

    if (String(metaPayload.gid) !== String(localGroup.groupId)) {
      return { applied: false, reason: 'group_id_mismatch' };
    }
    if (incomingRev <= Number(localGroup.rev || 0)) {
      return { applied: false, reason: 'stale_rev' };
    }

    // 严格基于本地可信状态验证发送者权限（严禁采信来帧自称的管理员身份）
    const senderRole = getMemberRole(localGroup, sFp);
    if (senderRole !== 'owner' && senderRole !== 'admin') {
      return { applied: false, reason: 'unauthorized_sender' };
    }

    const incomingOwnerFp = cleanStr(metaPayload.ownerFp, 128);
    const incomingDisbanded = Boolean(metaPayload.disbanded);
    const incomingLedgerMode = metaPayload.ledgerMode === 'cloud' ? 'cloud' : 'meeting';
    const incomingLedgerToken = cleanStr(metaPayload.ledgerToken, 128);

    if (senderRole !== 'owner') {
      // 仅群主可变更：ownerFp / admins / disbanded / ledgerToken / ledgerMode
      if (incomingOwnerFp !== localGroup.ownerFp) {
        return { applied: false, reason: 'owner_only_field' };
      }
      if (incomingDisbanded !== Boolean(localGroup.disbanded)) {
        return { applied: false, reason: 'owner_only_field' };
      }
      if (!sameSortedList(rawIncomingAdmins, localGroup.admins)) {
        return { applied: false, reason: 'owner_only_field' };
      }
      if (incomingLedgerToken !== cleanStr(localGroup.ledgerToken, 128)) {
        return { applied: false, reason: 'owner_only_field' };
      }
      if (incomingLedgerMode !== (localGroup.ledgerMode === 'cloud' ? 'cloud' : 'meeting')) {
        return { applied: false, reason: 'owner_only_field' };
      }
      // 管理员不能把群主或其他管理员从名册移除
      if (!incomingRoster[localGroup.ownerFp]) {
        return { applied: false, reason: 'cannot_remove_privileged' };
      }
      for (const admFp of (localGroup.admins || [])) {
        if (admFp !== sFp && !incomingRoster[admFp]) {
          return { applied: false, reason: 'cannot_remove_privileged' };
        }
      }
      // 管理员不能禁言群主，也不能变更任何管理员（含自己）的禁言状态
      if (Object.prototype.hasOwnProperty.call(metaPayload, 'muted')) {
        const rawIncomingMuted = (metaPayload.muted && typeof metaPayload.muted === 'object' && !Array.isArray(metaPayload.muted))
          ? metaPayload.muted
          : {};
        if (Object.prototype.hasOwnProperty.call(rawIncomingMuted, localGroup.ownerFp) && rawIncomingMuted[localGroup.ownerFp]) {
          return { applied: false, reason: 'cannot_mute_privileged' };
        }
        const localMutedMap = (localGroup.muted && typeof localGroup.muted === 'object') ? localGroup.muted : {};
        for (const admFp of (localGroup.admins || [])) {
          const prevMute = localMutedMap[admFp] || null;
          const nextMute = Object.prototype.hasOwnProperty.call(rawIncomingMuted, admFp) ? (rawIncomingMuted[admFp] || null) : null;
          if (!sameMuteEntry(prevMute, nextMute)) {
            return { applied: false, reason: 'cannot_mute_privileged' };
          }
        }
      }
    }

    const wasHost = isHostRole(localGroup, mFp);
    const prevRole = getMemberRole(localGroup, mFp);

    const { admins, hosts } = sanitizeRoleLists(incomingOwnerFp, rawIncomingAdmins, metaPayload.hosts, incomingRoster);
    const effectiveOwnerFp = incomingOwnerFp || localGroup.ownerFp;
    const hasIncomingMuted = Object.prototype.hasOwnProperty.call(metaPayload, 'muted');
    const nextMuted = sanitizeMutedMap(
      hasIncomingMuted ? metaPayload.muted : localGroup.muted,
      effectiveOwnerFp,
      incomingRoster
    );
    const incomingAnn = cleanStr(metaPayload.announcement, MAX_ANNOUNCEMENT_LENGTH);
    const incomingWelcome = Object.prototype.hasOwnProperty.call(metaPayload, 'welcomeText')
      ? cleanStr(metaPayload.welcomeText, MAX_WELCOME_LENGTH)
      : cleanStr(localGroup.welcomeText, MAX_WELCOME_LENGTH);
    const annChanged = incomingAnn !== cleanStr(localGroup.announcement, MAX_ANNOUNCEMENT_LENGTH);
    const incomingAnnTs = Number(metaPayload.announcementUpdatedAt) > 0
      ? Math.floor(Number(metaPayload.announcementUpdatedAt))
      : (annChanged ? (Number(metaPayload.updatedAt) || now) : (Number(localGroup.announcementUpdatedAt) || 0));
    const incomingAnnId = incomingAnn
      ? (cleanStr(metaPayload.announcementId, 96) || (annChanged ? `ann_meta_${incomingRev}_${incomingAnnTs}` : cleanStr(localGroup.announcementId, 96)) || `ann_meta_${incomingRev}_${incomingAnnTs}`)
      : '';
    const senderRec = incomingRoster[sFp] || (localGroup.roster && localGroup.roster[sFp]) || {};
    const incomingAnnCode = incomingAnn
      ? cleanStr(metaPayload.announcementAuthorCode || (annChanged ? senderRec.code : localGroup.announcementAuthorCode) || '', 48)
      : '';
    const incomingAnnFp = incomingAnn
      ? cleanStr(metaPayload.announcementAuthorFp || (annChanged ? sFp : localGroup.announcementAuthorFp) || sFp, 128)
      : '';
    const incomingAnnNick = incomingAnn
      ? cleanStr(metaPayload.announcementAuthorNick || (annChanged ? senderRec.nick : localGroup.announcementAuthorNick) || '', 64)
      : '';
    let mergedHistory = sanitizeAnnouncementHistory([
      ...(Array.isArray(metaPayload.announcementHistory) ? metaPayload.announcementHistory : []),
      ...(Array.isArray(localGroup.announcementHistory) ? localGroup.announcementHistory : [])
    ]);
    if (incomingAnn && !mergedHistory.some(h => h.id === incomingAnnId)) {
      mergedHistory = sanitizeAnnouncementHistory([
        {
          id: incomingAnnId,
          text: incomingAnn,
          authorCode: incomingAnnCode,
          authorFp: incomingAnnFp,
          authorNick: incomingAnnNick,
          updatedAt: incomingAnnTs,
          pinned: metaPayload.announcementPinned !== false,
          ...(incomingWelcome ? { welcomeText: incomingWelcome } : {})
        },
        ...mergedHistory
      ]);
    }
    const nextGroup = {
      ...cloneGroup(localGroup),
      groupId: localGroup.groupId,
      rev: incomingRev,
      name: cleanStr(metaPayload.name, 32) || localGroup.name,
      announcement: incomingAnn,
      announcementId: incomingAnnId,
      announcementAuthorCode: incomingAnnCode,
      announcementAuthorFp: incomingAnnFp,
      announcementAuthorNick: incomingAnnNick,
      announcementUpdatedAt: incomingAnn ? incomingAnnTs : 0,
      announcementPinned: Boolean(incomingAnn) && metaPayload.announcementPinned !== false,
      welcomeText: incomingWelcome,
      announcementHistory: mergedHistory,
      ownerFp: effectiveOwnerFp,
      admins,
      hosts,
      roster: incomingRoster,
      muted: nextMuted,
      ledgerMode: incomingLedgerMode,
      ledgerToken: incomingLedgerToken,
      disbanded: incomingDisbanded,
      updatedAt: Number(metaPayload.updatedAt) || now
    };

    const nowHost = isHostRole(nextGroup, mFp);
    const nextRole = getMemberRole(nextGroup, mFp);

    return {
      applied: true,
      group: nextGroup,
      kickedSelf: Boolean(mFp && !nextGroup.roster[mFp]),
      disbanded: Boolean(nextGroup.disbanded),
      becameHost: !wasHost && nowHost,
      roleChanged: prevRole !== nextRole,
      prevRole,
      nextRole
    };
  }

  /* ==================== PGP 风格单密文多信封群加密 ==================== */
  async function sealGroupPayload({
    groupId,
    authorFp,
    myPrivJwk,
    deriveWrapKey,
    recipients = [],
    plaintextObj,
    kind = 'msg',
    mid,
    ts
  } = {}) {
    const c = getCrypto();
    const cleanGid = cleanStr(groupId, 64);
    const cleanAuthor = cleanStr(authorFp, 128);
    if (!cleanGid || !cleanAuthor) {
      throw new Error('groupId and authorFp are required');
    }

    const eventMid = cleanStr(mid, 96) || generateEventId();
    const eventTs = Number(ts) > 0 ? Number(ts) : Date.now();
    const eventKind = cleanStr(kind, 32) || 'msg';

    // 1. 生成一次性 32B 会话内容密钥 msgKey + 12B 正文 IV，仅加密正文一次
    const rawMsgKey = randomBytes(32);
    const bodyIv = randomBytes(12);
    const bodyAesKey = await c.subtle.importKey('raw', rawMsgKey, { name: 'AES-GCM' }, false, ['encrypt']);
    const bodyAad = TEXT_ENC.encode(`cfw-grp-body:${cleanGid}:${cleanAuthor}:${eventMid}`);
    const plaintextBytes = TEXT_ENC.encode(JSON.stringify(plaintextObj === undefined ? null : plaintextObj));
    const bodyCipherBuf = await c.subtle.encrypt(
      { name: 'AES-GCM', iv: bodyIv, additionalData: bodyAad },
      bodyAesKey,
      plaintextBytes
    );

    // 预导入本地私钥一次（避免 N 个成员重复 importKey）
    let cachedPrivKey = null;
    if (typeof deriveWrapKey !== 'function' && typeof myPrivJwk !== 'function') {
      const normPriv = normalizePrivJwk(myPrivJwk);
      if (!normPriv) throw new Error('missing myPrivJwk or deriveWrapKey');
      if (isCryptoKey(normPriv)) {
        cachedPrivKey = normPriv;
      } else if (await supportsWebCryptoX25519()) {
        cachedPrivKey = await c.subtle.importKey('jwk', normPriv, { name: 'X25519' }, false, ['deriveBits']);
      } else {
        cachedPrivKey = normPriv;
      }
    }

    // 2. 为每个去重且持有有效 X25519 公钥的成员独立包裹 32B msgKey
    const heads = {};
    const seenFps = new Set();
    for (const r of (Array.isArray(recipients) ? recipients : [])) {
      if (!r || typeof r !== 'object') continue;
      const fp = cleanStr(r.fp, 128);
      const peerPubX = extractX25519Pub(r.pub || r.x25519);
      if (!fp || !peerPubX || seenFps.has(fp)) continue;
      seenFps.add(fp);

      const wrapKey = await derivePairwiseWrapKey({
        myPrivJwk,
        peerPubX,
        deriveWrapKey,
        cachedPrivKey
      });
      const headIv = randomBytes(12);
      const headAad = TEXT_ENC.encode(`cfw-grp-head:${cleanGid}:${cleanAuthor}:${fp}:${eventMid}`);
      const wrappedBuf = await c.subtle.encrypt(
        { name: 'AES-GCM', iv: headIv, additionalData: headAad },
        wrapKey,
        rawMsgKey
      );
      heads[fp] = {
        k: bufToB64(wrappedBuf),
        iv: bufToB64(headIv)
      };
    }

    return {
      v: 1,
      gid: cleanGid,
      mid: eventMid,
      authorFp: cleanAuthor,
      ts: eventTs,
      kind: eventKind,
      cipher: bufToB64(bodyCipherBuf),
      iv: bufToB64(bodyIv),
      heads
    };
  }

  async function openGroupPayload({
    envelope,
    myFp,
    myPrivJwk,
    deriveWrapKey,
    authorPub
  } = {}) {
    const cleanMyFp = cleanStr(myFp, 128);
    if (!envelope || typeof envelope !== 'object' || envelope.v !== 1) {
      return { ok: false, reason: 'invalid-envelope' };
    }
    if (!envelope.heads || typeof envelope.heads !== 'object' || !cleanMyFp || !envelope.heads[cleanMyFp]) {
      return { ok: false, reason: 'not-a-recipient' };
    }

    const head = envelope.heads[cleanMyFp];
    if (!head || !head.k || !head.iv || !envelope.cipher || !envelope.iv) {
      return { ok: false, reason: 'malformed-envelope' };
    }

    const cleanAuthorPub = extractX25519Pub(authorPub);
    if (!cleanAuthorPub) {
      return { ok: false, reason: 'missing-author-pub' };
    }

    const c = getCrypto();
    let rawMsgKeyBuf;
    try {
      const wrapKey = await derivePairwiseWrapKey({
        myPrivJwk,
        peerPubX: cleanAuthorPub,
        deriveWrapKey
      });
      const headAad = TEXT_ENC.encode(`cfw-grp-head:${envelope.gid}:${envelope.authorFp}:${cleanMyFp}:${envelope.mid}`);
      rawMsgKeyBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBuf(head.iv), additionalData: headAad },
        wrapKey,
        b64ToBuf(head.k)
      );
    } catch {
      return { ok: false, reason: 'auth-failed' };
    }

    try {
      const bodyAesKey = await c.subtle.importKey('raw', rawMsgKeyBuf, { name: 'AES-GCM' }, false, ['decrypt']);
      const bodyAad = TEXT_ENC.encode(`cfw-grp-body:${envelope.gid}:${envelope.authorFp}:${envelope.mid}`);
      const plainBuf = await c.subtle.decrypt(
        { name: 'AES-GCM', iv: b64ToBuf(envelope.iv), additionalData: bodyAad },
        bodyAesKey,
        b64ToBuf(envelope.cipher)
      );
      const payload = JSON.parse(TEXT_DEC.decode(plainBuf));
      return { ok: true, payload };
    } catch {
      return { ok: false, reason: 'auth-failed' };
    }
  }

  /* ==================== 梁山会议状态与多主持账本收敛 ==================== */
  function isFpOnline(onlineFps, fp) {
    if (!onlineFps || !fp) return false;
    if (onlineFps instanceof Set) return onlineFps.has(fp);
    if (Array.isArray(onlineFps)) return onlineFps.includes(fp);
    if (typeof onlineFps === 'object') return Boolean(onlineFps[fp]);
    return false;
  }

  function computeMeetingState(group, {
    onlineFps = new Set(),
    cloudLedgerAvailable = false,
    myFp = '',
    selfOnline = true,
    now = Date.now()
  } = {}) {
    const emptyMute = { muted: false, until: null, remainingSec: 0 };
    if (!group || typeof group !== 'object' || group.disbanded) {
      return {
        active: false,
        mode: 'disbanded',
        canSend: false,
        muted: false,
        muteInfo: emptyMute,
        onlineHosts: [],
        label: '群聊已解散'
      };
    }

    const cleanMyFp = cleanStr(myFp, 128);
    const muteInfo = cleanMyFp ? isMemberMuted(group, cleanMyFp, now) : emptyMute;
    const isMuted = Boolean(muteInfo.muted);

    const allHosts = listAllHostFps(group);
    const onlineHosts = allHosts.filter(fp => {
      if (fp === cleanMyFp && selfOnline !== false) return true;
      return isFpOnline(onlineFps, fp);
    });

    let state;
    if (cloudLedgerAvailable && group.ledgerMode === 'cloud' && group.ledgerToken) {
      state = {
        active: true,
        mode: 'cloud',
        canSend: true,
        onlineHosts,
        label: '云端账本常驻 · 24h 在线'
      };
    } else if (onlineHosts.length > 0) {
      state = {
        active: true,
        mode: 'meeting',
        canSend: true,
        onlineHosts,
        label: `开会中 · ${onlineHosts.length} 位主持在线`
      };
    } else {
      state = {
        active: false,
        mode: 'quiet',
        canSend: false,
        onlineHosts: [],
        label: '休会肃静 · 等待主持人上线'
      };
    }

    if (isMuted) {
      state.canSend = false;
      state.muted = true;
      state.muteInfo = muteInfo;
      state.label = `${state.label} · 🔇 你已被禁言`;
    } else {
      state.muted = false;
      state.muteInfo = muteInfo;
    }

    return state;
  }

  function compareEvents(a, b) {
    const ta = Number(a && a.ts) || 0;
    const tb = Number(b && b.ts) || 0;
    if (ta !== tb) return ta - tb;
    const ma = String((a && a.mid) || '');
    const mb = String((b && b.mid) || '');
    return ma < mb ? -1 : (ma > mb ? 1 : 0);
  }

  function buildLedgerDigest(events, windowSize = DEFAULT_LEDGER_WINDOW) {
    const limit = Math.max(1, Number(windowSize) || DEFAULT_LEDGER_WINDOW);
    const valid = (Array.isArray(events) ? events : []).filter(e => e && typeof e === 'object' && e.mid);
    const sorted = [...valid].sort(compareEvents);
    const slice = sorted.length > limit ? sorted.slice(sorted.length - limit) : sorted;
    return {
      count: slice.length,
      latestTs: slice.length ? (Number(slice[slice.length - 1].ts) || 0) : 0,
      mids: slice.map(e => String(e.mid))
    };
  }

  function computeMissingMids(myEvents, remoteMids) {
    const have = new Set();
    for (const e of (Array.isArray(myEvents) ? myEvents : [])) {
      if (e && e.mid) have.add(String(e.mid));
    }
    const missing = [];
    const seen = new Set();
    for (const rawMid of (Array.isArray(remoteMids) ? remoteMids : [])) {
      const mid = String(rawMid || '').trim();
      if (!mid || have.has(mid) || seen.has(mid)) continue;
      seen.add(mid);
      missing.push(mid);
    }
    return missing;
  }

  function selectEventsByMids(myEvents, mids, maxBatch = MAX_SYNC_BATCH) {
    const cap = Math.max(1, Number(maxBatch) || MAX_SYNC_BATCH);
    const byMid = new Map();
    for (const e of (Array.isArray(myEvents) ? myEvents : [])) {
      if (e && e.mid) byMid.set(String(e.mid), e);
    }
    const out = [];
    const seen = new Set();
    for (const rawMid of (Array.isArray(mids) ? mids : [])) {
      if (out.length >= cap) break;
      const mid = String(rawMid || '').trim();
      if (!mid || seen.has(mid)) continue;
      const ev = byMid.get(mid);
      if (ev) {
        seen.add(mid);
        out.push(ev);
      }
    }
    return out;
  }

  function mergeLedgerEvents(existingEvents, incomingEvents, windowSize = MAX_LEDGER_EVENTS) {
    const cap = Math.max(1, Number(windowSize) || MAX_LEDGER_EVENTS);
    const map = new Map();
    const existingMids = new Set();

    for (const ev of (Array.isArray(existingEvents) ? existingEvents : [])) {
      if (!ev || typeof ev !== 'object' || !ev.mid) continue;
      const mid = String(ev.mid);
      if (!map.has(mid)) {
        map.set(mid, ev);
        existingMids.add(mid);
      }
    }

    const addedEvents = [];
    for (const ev of (Array.isArray(incomingEvents) ? incomingEvents : [])) {
      if (!ev || typeof ev !== 'object' || !ev.mid) continue;
      const mid = String(ev.mid);
      if (!map.has(mid)) {
        map.set(mid, ev);
        addedEvents.push(ev);
      }
    }

    const allSorted = Array.from(map.values()).sort(compareEvents);
    const merged = allSorted.length > cap ? allSorted.slice(allSorted.length - cap) : allSorted;

    const recalledSet = new Set();
    for (const ev of merged) {
      if (ev && ev.kind === 'recall') {
        const target = cleanStr(ev.targetMid || ev.recalledMid || (ev.meta && ev.meta.targetMid), 96);
        if (target) recalledSet.add(target);
      }
    }

    return {
      merged,
      addedEvents: addedEvents.sort(compareEvents),
      addedCount: addedEvents.length,
      recalledMids: Array.from(recalledSet)
    };
  }

  function createHostSyncScheduler(cooldownMs = HOST_SYNC_COOLDOWN_MS) {
    const cd = Math.max(0, Number(cooldownMs) || HOST_SYNC_COOLDOWN_MS);
    const lastMap = new Map();

    function keyOf(groupId, peerFp) {
      return `${String(groupId || '')}::${String(peerFp || '')}`;
    }

    return {
      canSync(groupId, peerFp, now = Date.now()) {
        const k = keyOf(groupId, peerFp);
        if (!lastMap.has(k)) return true;
        return (now - lastMap.get(k)) >= cd;
      },
      markSynced(groupId, peerFp, now = Date.now()) {
        const k = keyOf(groupId, peerFp);
        lastMap.set(k, now);
        return now;
      },
      reset(groupId) {
        if (groupId == null || groupId === '') {
          lastMap.clear();
          return;
        }
        const prefix = `${String(groupId)}::`;
        for (const k of Array.from(lastMap.keys())) {
          if (k.startsWith(prefix)) lastMap.delete(k);
        }
      }
    };
  }

  /* ==================== 群内 @成员 / @所有人 提及协议 ==================== */
  function escapeMentionRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function canMentionAll(group, actorFp) {
    return Boolean(group && actorFp && canManageGroup(group, actorFp));
  }

  function hasAllMentionToken(text) {
    if (typeof text !== 'string' || !text.includes('@')) return false;
    return /(?:^|[\s(\[（【,;，。])@(?:所有人|all|everyone)(?=$|[\s)\]）】.,!?;:，。！？；：])/i.test(text);
  }

  function normalizeMentions(rawMentions, { group = null, authorFp = '' } = {}) {
    if (!rawMentions || typeof rawMentions !== 'object' || Array.isArray(rawMentions)) return null;
    const cleanAuthor = cleanStr(authorFp, 128);
    const allowAll = !group || !cleanAuthor ? Boolean(rawMentions.all) : canMentionAll(group, cleanAuthor);
    const all = Boolean(rawMentions.all === true && allowAll);
    const codes = [];
    const seenCodes = new Set();
    if (Array.isArray(rawMentions.codes)) {
      for (const raw of rawMentions.codes) {
        if (codes.length >= MAX_MENTIONS_PER_MESSAGE) break;
        const c = cleanStr(raw, 48);
        if (!c || seenCodes.has(c)) continue;
        seenCodes.add(c);
        codes.push(c);
      }
    }
    const fps = [];
    const seenFps = new Set();
    if (Array.isArray(rawMentions.fps)) {
      for (const raw of rawMentions.fps) {
        if (fps.length >= MAX_MENTIONS_PER_MESSAGE) break;
        const fp = cleanStr(raw, 128);
        if (!fp || seenFps.has(fp)) continue;
        seenFps.add(fp);
        fps.push(fp);
      }
    }
    if (!all && !codes.length && !fps.length) return null;
    const out = {};
    if (all) out.all = true;
    if (codes.length) out.codes = codes;
    if (fps.length) out.fps = fps;
    return out;
  }

  function extractGroupMentions(group, text, authorFp = '') {
    if (!group || typeof group !== 'object' || typeof text !== 'string' || !text.includes('@')) {
      return null;
    }
    const cleanAuthor = cleanStr(authorFp, 128);
    const all = Boolean(hasAllMentionToken(text) && (!cleanAuthor || canMentionAll(group, cleanAuthor)));
    const roster = group.roster && typeof group.roster === 'object' ? Object.values(group.roster) : [];
    const sorted = roster
      .filter(rec => rec && rec.fp && (!cleanAuthor || rec.fp !== cleanAuthor))
      .map(rec => ({
        fp: cleanStr(rec.fp, 128),
        code: cleanStr(rec.code, 48),
        nick: cleanStr(rec.nick, 64)
      }))
      .sort((a, b) => (b.nick.length - a.nick.length) || (b.code.length - a.code.length));

    const codes = [];
    const seenCodes = new Set();
    const codelessFps = [];
    const seenFps = new Set();

    for (const rec of sorted) {
      if (codes.length + codelessFps.length >= MAX_MENTIONS_PER_MESSAGE) break;
      let matched = false;
      if (rec.nick) {
        const reNick = new RegExp(`(?:^|[\\s(\\[（【,;，。])@${escapeMentionRegExp(rec.nick)}(?=$|[\\s)\\]）】.,!?;:，。！？；：])`, 'i');
        if (reNick.test(text)) matched = true;
      }
      if (!matched && rec.code) {
        const reCode = new RegExp(`(?:^|[\\s(\\[（【,;，。])@${escapeMentionRegExp(rec.code)}(?=$|[\\s)\\]）】.,!?;:，。！？；：])`, 'i');
        if (reCode.test(text)) matched = true;
      }
      if (!matched) continue;
      if (rec.code) {
        if (!seenCodes.has(rec.code)) {
          seenCodes.add(rec.code);
          codes.push(rec.code);
        }
      } else if (rec.fp && !seenFps.has(rec.fp)) {
        seenFps.add(rec.fp);
        codelessFps.push(rec.fp);
      }
    }

    if (!all && !codes.length && !codelessFps.length) return null;
    const out = {};
    if (all) out.all = true;
    if (codes.length) out.codes = codes;
    if (codelessFps.length) out.fps = codelessFps;
    return out;
  }

  function isMessageMentioningMe(group, payloadOrMsg, { myCode = '', myFp = '', myNick = '', authorFp = '' } = {}) {
    if (!payloadOrMsg || typeof payloadOrMsg !== 'object') return false;
    if (payloadOrMsg.recall || payloadOrMsg.burned) return false;
    const cleanMyFp = cleanStr(myFp, 128);
    const cleanMyCode = cleanStr(myCode, 48);
    const cleanMyNick = cleanStr(myNick, 64);
    const senderFp = cleanStr(authorFp || payloadOrMsg.authorFp, 128);
    if (senderFp && cleanMyFp && senderFp === cleanMyFp) return false;

    const rawMentions = payloadOrMsg.mentions;
    if (rawMentions && typeof rawMentions === 'object' && !Array.isArray(rawMentions)) {
      if (rawMentions.all === true) {
        if (!group || !senderFp || canMentionAll(group, senderFp)) return true;
      }
      if (cleanMyCode && Array.isArray(rawMentions.codes) && rawMentions.codes.some(c => cleanStr(c, 48) === cleanMyCode)) {
        return true;
      }
      if (cleanMyFp && Array.isArray(rawMentions.fps) && rawMentions.fps.some(f => cleanStr(f, 128) === cleanMyFp)) {
        return true;
      }
      return false;
    }

    const text = typeof payloadOrMsg.text === 'string' ? payloadOrMsg.text : '';
    if (!text || !text.includes('@')) return false;
    if (hasAllMentionToken(text) && (!group || !senderFp || canMentionAll(group, senderFp))) {
      return true;
    }
    if (cleanMyNick) {
      const reNick = new RegExp(`(?:^|[\\s(\\[（【,;，。])@${escapeMentionRegExp(cleanMyNick)}(?=$|[\\s)\\]）】.,!?;:，。！？；：])`, 'i');
      if (reNick.test(text)) return true;
    }
    if (cleanMyCode) {
      const reCode = new RegExp(`(?:^|[\\s(\\[（【,;，。])@${escapeMentionRegExp(cleanMyCode)}(?=$|[\\s)\\]）】.,!?;:，。！？；：])`, 'i');
      if (reCode.test(text)) return true;
    }
    return false;
  }

  function listMentionCandidates(group, { myFp = '', query = '', includeAll = true } = {}) {
    if (!group || typeof group !== 'object') return [];
    const q = String(query || '').trim().toLowerCase();
    const cleanMyFp = cleanStr(myFp, 128);
    const out = [];
    if (includeAll && canMentionAll(group, cleanMyFp)) {
      if (!q || '所有人'.includes(q) || 'all'.includes(q) || 'everyone'.includes(q)) {
        out.push({
          key: '__all__',
          isAll: true,
          fp: '',
          code: '',
          nick: '所有人',
          role: 'all',
          insert: '@所有人 ',
          label: '@所有人'
        });
      }
    }
    const roleRank = { owner: 0, admin: 1, host: 2, member: 3 };
    const members = Object.values(group.roster || {})
      .filter(rec => rec && rec.fp && rec.fp !== cleanMyFp)
      .map(rec => {
        const nick = cleanStr(rec.nick, 64) || rec.fp.slice(0, 8);
        const code = cleanStr(rec.code, 48);
        const role = getMemberRole(group, rec.fp);
        return {
          key: rec.fp,
          isAll: false,
          fp: rec.fp,
          code,
          nick,
          role,
          insert: `@${nick} `,
          label: `@${nick}`
        };
      })
      .filter(item => {
        if (!q) return true;
        return item.nick.toLowerCase().includes(q)
          || (item.code && item.code.toLowerCase().includes(q))
          || item.fp.toLowerCase().includes(q);
      })
      .sort((a, b) => (roleRank[a.role] ?? 3) - (roleRank[b.role] ?? 3) || a.nick.localeCompare(b.nick));
    out.push(...members);
    return out;
  }

  /* ==================== 群免打扰模式与 @我 穿透通知路由 (T3-03) ==================== */
  /**
   * Normalize local group notification mute mode ('all' | 'mentions_only' | 'none').
   * Legacy records with boolean `muted: true` upgrade cleanly to `'mentions_only'`.
   */
  function normalizeGroupMuteMode(modeOrRecord, legacyMuted = false) {
    let rawMode = modeOrRecord;
    let legacy = Boolean(legacyMuted);
    if (modeOrRecord && typeof modeOrRecord === 'object') {
      rawMode = modeOrRecord.muteMode;
      legacy = Boolean(modeOrRecord.muted);
    }
    if (rawMode === 'all' || rawMode === 'mentions_only' || rawMode === 'none') {
      return rawMode;
    }
    return legacy ? 'mentions_only' : 'all';
  }

  function isGroupNotificationsMuted(groupOrMode, legacyMuted = false) {
    return normalizeGroupMuteMode(groupOrMode, legacyMuted) !== 'all';
  }

  /**
   * Resolve whether an incoming group message should trigger notifications, ringtone,
   * vibration, and taskbar/badge flash across the 3x3 (muteMode x mentionType) matrix.
   */
  function resolveGroupNotificationPolicy(groupOrMode, opts = {}) {
    const muteMode = normalizeGroupMuteMode(groupOrMode, Boolean(opts && opts.legacyMuted));
    const isMuted = muteMode !== 'all';
    const isMe = Boolean(opts && opts.isMe);
    const isLedgerSync = Boolean(opts && opts.isLedgerSync);
    const hasMention = Boolean(opts && (opts.mentionMe || opts.mentionAll));

    if (isMe) {
      return {
        muteMode,
        isMuted,
        hasMention,
        shouldNotify: false,
        shouldRing: false,
        shouldVibrate: false,
        shouldFlash: false,
        penetrated: false,
        reason: 'self'
      };
    }
    if (isLedgerSync) {
      return {
        muteMode,
        isMuted,
        hasMention,
        shouldNotify: false,
        shouldRing: false,
        shouldVibrate: false,
        shouldFlash: false,
        penetrated: false,
        reason: 'ledger_sync'
      };
    }
    if (muteMode === 'all') {
      return {
        muteMode,
        isMuted: false,
        hasMention,
        shouldNotify: true,
        shouldRing: true,
        shouldVibrate: true,
        shouldFlash: true,
        penetrated: false,
        reason: 'all'
      };
    }
    if (muteMode === 'mentions_only') {
      if (hasMention) {
        return {
          muteMode,
          isMuted: true,
          hasMention: true,
          shouldNotify: true,
          shouldRing: true,
          shouldVibrate: true,
          shouldFlash: true,
          penetrated: true,
          reason: 'mention_penetrated'
        };
      }
      return {
        muteMode,
        isMuted: true,
        hasMention: false,
        shouldNotify: false,
        shouldRing: false,
        shouldVibrate: false,
        shouldFlash: false,
        penetrated: false,
        reason: 'muted_normal'
      };
    }
    return {
      muteMode: 'none',
      isMuted: true,
      hasMention,
      shouldNotify: false,
      shouldRing: false,
      shouldVibrate: false,
      shouldFlash: false,
      penetrated: false,
      reason: 'muted_none'
    };
  }

  /**
   * Count unread messages that should contribute to OS/tab/tray alert badges.
   * Muted chats do not inflate alert badges except for unread @mentions when in 'mentions_only'.
   */
  function countAlertableSessionUnread(friendOrGroup, session) {
    const unread = Number(session && session.unread) || 0;
    if (unread <= 0) return 0;
    if (!friendOrGroup || typeof friendOrGroup !== 'object') return unread;
    if (!friendOrGroup.group) {
      return friendOrGroup.muted ? 0 : unread;
    }
    const mode = normalizeGroupMuteMode(friendOrGroup);
    if (mode === 'all') return unread;
    if (mode === 'none') return 0;
    const list = Array.isArray(session.messages)
      ? session.messages
      : (Array.isArray(session.msgs) ? session.msgs : []);
    let mentionCnt = 0;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (m && !m.recall && !m.burned && m.mentionMe && (m.mentionUnread || !m.read)) {
        mentionCnt++;
      }
    }
    return Math.min(unread, mentionCnt);
  }

  // ── F4: Group Governance (MuteAll / SlowMode / Join Approval / Scoped Invite Tokens) & Shared Assets ──

  const MAX_SLOW_MODE_SEC = 3600;
  const MAX_JOIN_REQUESTS = 100;
  const MAX_INVITE_TOKENS = 40;

  function setGroupMuteAll(group, actorFp, muteAll) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const next = cloneGroup(group);
    next.muteAll = Boolean(muteAll);
    next.updatedAt = Date.now();
    return { ok: true, group: next };
  }

  function setGroupSlowMode(group, actorFp, slowModeSec) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const sec = Math.max(0, Math.min(MAX_SLOW_MODE_SEC, Math.floor(Number(slowModeSec) || 0)));
    const next = cloneGroup(group);
    next.slowModeSec = sec;
    next.updatedAt = Date.now();
    return { ok: true, group: next, slowModeSec: sec };
  }

  function checkMemberSpeakAllowed(group, memberFp, opts = {}) {
    if (!group || typeof group !== 'object') return { allowed: false, reason: 'invalid_group' };
    if (group.disbanded) return { allowed: false, reason: 'group_disbanded' };
    const fp = cleanStr(memberFp, 128);
    const role = getMemberRole(group, fp);
    if (!role) return { allowed: false, reason: 'not_a_member' };
    const now = Number(opts.now) || Date.now();
    const isPriv = role === 'owner' || role === 'admin';
    if (!isPriv) {
      if (group.muteAll) {
        return { allowed: false, reason: 'mute_all' };
      }
      const muteInfo = isMemberMuted(group, fp, now);
      if (muteInfo && (muteInfo === true || muteInfo.muted)) {
        return { allowed: false, reason: 'member_muted', muteInfo };
      }
      const slow = Math.max(0, Math.min(MAX_SLOW_MODE_SEC, Math.floor(Number(group.slowModeSec) || 0)));
      if (slow > 0 && Number.isFinite(Number(opts.lastSpeakAt)) && Number(opts.lastSpeakAt) > 0) {
        const elapsedMs = now - Number(opts.lastSpeakAt);
        if (elapsedMs < slow * 1000) {
          return {
            allowed: false,
            reason: 'slow_mode',
            retryAfterSec: Math.max(1, Math.ceil((slow * 1000 - elapsedMs) / 1000))
          };
        }
      }
    }
    return { allowed: true, role };
  }

  function setGroupJoinApproval(group, actorFp, enabled) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const next = cloneGroup(group);
    next.joinApproval = Boolean(enabled);
    next.updatedAt = Date.now();
    return { ok: true, group: next };
  }

  function submitGroupJoinRequest(group, applicant, opts = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const now = Number(opts.now) || Date.now();
    const entry = normalizeRosterEntry(applicant, '', now);
    if (!entry) return { ok: false, error: 'invalid_applicant' };
    if (getMemberRole(group, entry.fp)) return { ok: false, error: 'already_member' };
    const next = cloneGroup(group);
    const list = Array.isArray(next.joinRequests) ? next.joinRequests.slice() : [];
    const note = cleanStr(applicant && applicant.note, 160);
    const reqObj = {
      fp: entry.fp,
      code: entry.code || '',
      nick: entry.nick || '',
      pub: entry.pub || null,
      note,
      requestedAt: now
    };
    const idx = list.findIndex(r => r && r.fp === entry.fp);
    if (idx >= 0) list[idx] = reqObj;
    else list.push(reqObj);
    next.joinRequests = list.slice(-MAX_JOIN_REQUESTS);
    next.updatedAt = now;
    return { ok: true, group: next, request: reqObj };
  }

  function reviewGroupJoinRequest(group, actorFp, targetFp, approve, opts = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const fp = cleanStr(targetFp, 128);
    const list = Array.isArray(group.joinRequests) ? group.joinRequests : [];
    const req = list.find(r => r && r.fp === fp);
    if (!req) return { ok: false, error: 'request_not_found' };
    let next = cloneGroup(group);
    next.joinRequests = list.filter(r => r && r.fp !== fp);
    if (approve) {
      const added = addGroupMember(next, actorFp, req);
      if (!added.ok) return added;
      next = added.group;
    }
    next.updatedAt = Number(opts.now) || Date.now();
    return { ok: true, group: next, approved: Boolean(approve), targetFp: fp };
  }

  function createGroupInviteToken(group, actorFp, opts = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const now = Number(opts.now) || Date.now();
    const maxUses = Math.max(0, Math.min(10000, Math.floor(Number(opts.maxUses) || 0)));
    const expiresInSec = Math.max(0, Math.min(365 * 86400, Math.floor(Number(opts.expiresInSec) || 0)));
    const token = 'ginv_' + randomHex(12);
    const record = {
      token,
      label: cleanStr(opts.label, 64),
      createdBy: cleanStr(actorFp, 128),
      createdAt: now,
      expiresAt: expiresInSec > 0 ? now + expiresInSec * 1000 : 0,
      maxUses,
      usedCount: 0,
      revoked: false
    };
    const next = cloneGroup(group);
    const tokens = Array.isArray(next.inviteTokens) ? next.inviteTokens.slice() : [];
    tokens.push(record);
    next.inviteTokens = tokens.slice(-MAX_INVITE_TOKENS);
    next.updatedAt = now;
    return { ok: true, group: next, invite: record };
  }

  function revokeGroupInviteToken(group, actorFp, token, opts = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const tok = cleanStr(token, 128);
    const next = cloneGroup(group);
    const tokens = Array.isArray(next.inviteTokens) ? next.inviteTokens.map(t => ({ ...t })) : [];
    const hit = tokens.find(t => t && t.token === tok);
    if (!hit) return { ok: false, error: 'token_not_found' };
    hit.revoked = true;
    hit.revokedAt = Number(opts.now) || Date.now();
    next.inviteTokens = tokens;
    next.updatedAt = hit.revokedAt;
    return { ok: true, group: next };
  }

  function redeemGroupInviteToken(group, token, applicant, opts = {}) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    const now = Number(opts.now) || Date.now();
    const tok = cleanStr(token, 128);
    const next = cloneGroup(group);
    const tokens = Array.isArray(next.inviteTokens) ? next.inviteTokens.map(t => ({ ...t })) : [];
    const hit = tokens.find(t => t && t.token === tok);
    if (!hit) return { ok: false, error: 'token_not_found' };
    if (hit.revoked) return { ok: false, error: 'token_revoked' };
    if (hit.expiresAt > 0 && now > hit.expiresAt) return { ok: false, error: 'token_expired' };
    if (hit.maxUses > 0 && hit.usedCount >= hit.maxUses) return { ok: false, error: 'token_exhausted' };
    hit.usedCount += 1;
    next.inviteTokens = tokens;
    if (next.joinApproval) {
      const queued = submitGroupJoinRequest(next, applicant, { now });
      if (!queued.ok) return queued;
      return { ok: true, status: 'pending_approval', group: queued.group, request: queued.request };
    }
    const added = addGroupMember(next, next.ownerFp, applicant);
    if (!added.ok) return added;
    return { ok: true, status: 'joined', group: added.group };
  }

  function collectGroupSharedAssets(messages, opts = {}) {
    const list = Array.isArray(messages) ? messages : [];
    const kind = cleanStr(opts.kind || 'all', 16).toLowerCase() || 'all';
    const sender = cleanStr(opts.sender || '', 64).toLowerCase();
    const q = cleanStr(opts.query || '', 120).toLowerCase();
    const gallery = [];
    const files = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== 'object' || m.burned || m.recall) continue;
      const from = String(m.from || (m.who === 'me' ? 'me' : 'them'));
      if (sender && !from.toLowerCase().includes(sender)) continue;
      const isImg = Boolean(m.img || (m.attachment && (m.attachment.kind === 'img' || m.attachment.kind === 'video')));
      const isFile = Boolean(m.file || m.driveFile || m.driveShare || (m.attachment && m.attachment.kind === 'file'));
      const name = String(
        (m.file && m.file.name) ||
        (m.driveFile && m.driveFile.name) ||
        (m.driveShare && m.driveShare.name) ||
        (m.attachment && m.attachment.name) ||
        ''
      );
      if (q && !name.toLowerCase().includes(q) && !String(m.text || '').toLowerCase().includes(q)) continue;
      if (isImg) {
        gallery.push({
          mid: m.mid || String(i),
          index: i,
          from,
          ts: Number(m.ts) || 0,
          kind: (m.attachment && m.attachment.kind === 'video') ? 'video' : 'image',
          src: m.img || m.fileData || null,
          name: name || 'media'
        });
      }
      if (isFile) {
        files.push({
          mid: m.mid || String(i),
          index: i,
          from,
          ts: Number(m.ts) || 0,
          name: name || 'file',
          size: (m.file && m.file.size) || (m.attachment && m.attachment.size) || '',
          isDrive: Boolean(m.driveFile || m.driveShare)
        });
      }
    }
    if (kind === 'gallery') return { gallery, files: [], total: gallery.length };
    if (kind === 'files') return { gallery: [], files, total: files.length };
    return { gallery, files, total: gallery.length + files.length };
  }

  // ── SEC2: Group Sender Keys Forward-Ratchet & Epoch Rotation (T3-07) ──

  const MAX_SENDER_KEY_SKIP = 100;

  async function senderKeyStep(ckBytes) {
    const subtle = getCrypto().subtle;
    const key = await subtle.importKey('raw', ckBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mk = new Uint8Array(await subtle.sign('HMAC', key, new Uint8Array([0x01])));
    const nextCk = new Uint8Array(await subtle.sign('HMAC', key, new Uint8Array([0x02])));
    return { mk, nextCk };
  }

  function initSenderKeyState(groupId, senderFp, epoch = 1) {
    const ck = randomBytes(32);
    return {
      groupId: cleanStr(groupId, 64),
      senderFp: cleanStr(senderFp, 128),
      epoch: Math.max(1, Math.floor(Number(epoch) || 1)),
      iteration: 0,
      ckB64u: bufToB64url(ck),
      skipped: {}
    };
  }

  function exportSenderKeyDistribution(state) {
    return {
      groupId: state.groupId,
      senderFp: state.senderFp,
      epoch: state.epoch,
      iteration: state.iteration,
      ckB64u: state.ckB64u
    };
  }

  function importSenderKeyDistribution(dist) {
    if (!dist || !dist.groupId || !dist.senderFp || !dist.ckB64u) {
      throw new Error('Invalid Sender Key distribution');
    }
    return {
      groupId: cleanStr(dist.groupId, 64),
      senderFp: cleanStr(dist.senderFp, 128),
      epoch: Math.max(1, Math.floor(Number(dist.epoch) || 1)),
      iteration: Math.max(0, Math.floor(Number(dist.iteration) || 0)),
      ckB64u: String(dist.ckB64u),
      skipped: {}
    };
  }

  function rotateGroupSenderEpoch(group, actorFp) {
    if (!group || typeof group !== 'object') return { ok: false, error: 'invalid_group' };
    if (group.disbanded) return { ok: false, error: 'group_disbanded' };
    if (!canManageGroup(group, actorFp)) return { ok: false, error: 'forbidden' };
    const next = cloneGroup(group);
    next.senderKeyEpoch = (Number(next.senderKeyEpoch) || 1) + 1;
    next.updatedAt = Date.now();
    return { ok: true, group: next, senderKeyEpoch: next.senderKeyEpoch };
  }

  async function ratchetSenderKeyEncrypt(state, plaintextObj) {
    if (!state || !state.ckB64u) throw new Error('Invalid Sender Key state');
    const ck = b64ToBuf(state.ckB64u);
    const { mk, nextCk } = await senderKeyStep(ck);
    const iter = state.iteration;
    state.ckB64u = bufToB64url(nextCk);
    state.iteration = iter + 1;
    const iv = randomBytes(12);
    const aad = new TextEncoder().encode(`cfw-sk-v1|${state.groupId}|${state.senderFp}|${state.epoch}|${iter}`);
    const pt = new TextEncoder().encode(typeof plaintextObj === 'string' ? plaintextObj : JSON.stringify(plaintextObj));
    const subtle = getCrypto().subtle;
    const aesKey = await subtle.importKey('raw', mk, { name: 'AES-GCM' }, false, ['encrypt']);
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, pt));
    mk.fill(0);
    return {
      v: 1,
      alg: 'CFW-SENDER-KEY-AES256GCM',
      groupId: state.groupId,
      senderFp: state.senderFp,
      epoch: state.epoch,
      iteration: iter,
      iv: bufToB64url(iv),
      ct: bufToB64url(ct)
    };
  }

  async function ratchetSenderKeyDecrypt(state, packet) {
    if (!state || !packet || packet.alg !== 'CFW-SENDER-KEY-AES256GCM') {
      throw new Error('Invalid Sender Key packet');
    }
    if (packet.groupId !== state.groupId || packet.senderFp !== state.senderFp) {
      throw new Error('Sender Key identity mismatch');
    }
    if (Number(packet.epoch) !== Number(state.epoch)) {
      throw new Error(`Sender Key epoch mismatch (expected ${state.epoch}, got ${packet.epoch})`);
    }
    const iter = Number(packet.iteration);
    if (!Number.isInteger(iter) || iter < 0) throw new Error('Invalid Sender Key iteration');
    const aad = new TextEncoder().encode(`cfw-sk-v1|${state.groupId}|${state.senderFp}|${state.epoch}|${iter}`);
    const subtle = getCrypto().subtle;
    const iv = b64ToBuf(packet.iv);
    const ct = b64ToBuf(packet.ct);

    let mk = null;
    if (state.skipped && state.skipped[iter]) {
      mk = b64ToBuf(state.skipped[iter]);
      delete state.skipped[iter];
    } else {
      if (iter < state.iteration) {
        throw new Error('Sender Key replay rejected');
      }
      if (iter - state.iteration > MAX_SENDER_KEY_SKIP) {
        throw new Error('Sender Key skip limit exceeded');
      }
      let ck = b64ToBuf(state.ckB64u);
      while (state.iteration < iter) {
        const stepped = await senderKeyStep(ck);
        state.skipped[state.iteration] = bufToB64url(stepped.mk);
        ck = stepped.nextCk;
        state.iteration += 1;
      }
      const cur = await senderKeyStep(ck);
      mk = cur.mk;
      state.ckB64u = bufToB64url(cur.nextCk);
      state.iteration += 1;
    }

    const aesKey = await subtle.importKey('raw', mk, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, aesKey, ct));
    mk.fill(0);
    const text = new TextDecoder().decode(pt);
    try { return { ok: true, payload: JSON.parse(text), text }; } catch { return { ok: true, payload: text, text }; }
  }

  return Object.freeze({
    // Constants
    MAX_ADMINS,
    DEFAULT_LEDGER_WINDOW,
    MAX_LEDGER_EVENTS,
    HOST_SYNC_COOLDOWN_MS,
    MAX_SYNC_BATCH,
    MAX_ANNOUNCEMENT_LENGTH,
    MAX_WELCOME_LENGTH,
    MAX_ANNOUNCEMENT_HISTORY,
    MAX_MENTIONS_PER_MESSAGE,
    GROUP_MUTE_MODES,

    // Generators
    generateGroupId,
    generateEventId,
    generateGroupVc,
    generateLedgerToken,
    generateAnnouncementId,

    // Record & Role Helpers
    createGroupRecord,
    normalizeGroupRecord,
    getMemberRole,
    isHostRole,
    canManageGroup,
    listAllHostFps,
    listRecipientMembers,

    // Role & Membership Mutations
    setGroupAdmin,
    setGroupHost,
    addGroupMember,
    removeGroupMember,
    isMemberMuted,
    setGroupMute,
    updateGroupMetaInfo,
    createGroupAnnouncementEvent,
    applyGroupAnnouncement,
    disbandGroup,
    buildMetaSnapshot,
    applyGroupMeta,

    // PGP-style Group Crypto
    sealGroupPayload,
    openGroupPayload,

    // Meeting State & Multi-Host Ledger Sync
    computeMeetingState,
    buildLedgerDigest,
    computeMissingMids,
    selectEventsByMids,
    mergeLedgerEvents,
    createHostSyncScheduler,

    // Group @Mentions Protocol (T3-02)
    canMentionAll,
    normalizeMentions,
    extractGroupMentions,
    isMessageMentioningMe,
    listMentionCandidates,

    // Group Mute Mode & @Me Penetration Policy (T3-03)
    normalizeGroupMuteMode,
    isGroupNotificationsMuted,
    resolveGroupNotificationPolicy,
    countAlertableSessionUnread,

    // F4: Group Governance (MuteAll / SlowMode / Join Approval / Scoped Invite Tokens) & Shared Assets
    MAX_SLOW_MODE_SEC,
    MAX_JOIN_REQUESTS,
    MAX_INVITE_TOKENS,
    setGroupMuteAll,
    setGroupSlowMode,
    checkMemberSpeakAllowed,
    setGroupJoinApproval,
    submitGroupJoinRequest,
    reviewGroupJoinRequest,
    createGroupInviteToken,
    revokeGroupInviteToken,
    redeemGroupInviteToken,
    collectGroupSharedAssets,

    // SEC2: Group Sender Keys Forward-Ratchet & Epoch Rotation (T3-07)
    initSenderKeyState,
    exportSenderKeyDistribution,
    importSenderKeyDistribution,
    rotateGroupSenderEpoch,
    ratchetSenderKeyEncrypt,
    ratchetSenderKeyDecrypt
  });
});
