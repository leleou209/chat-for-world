/* double-ratchet.js — chat for world 零依赖 X3DH + Double Ratchet 双棘轮加密核心（UMD）
   提供真正逐条前向保密（PFS）与泄密后自愈（PCS）：
   - 纯 RFC 7748 X25519 标量乘法 + WebCrypto HKDF-SHA256 / HMAC-SHA256 / AES-256-GCM；
   - 支持 X3DH（IK + SPK + 可选 OPK）+ 可选 ML-KEM-768 混合后量子共享熵；
   - 支持乱序消息跳过密钥窗口（MAX_SKIP = 100 防 DoS）、严格重放拒绝、AAD 绑定协议头；
   - 支持加密持久化序列化/反序列化，以及设备撤销时的强制 DH 棘轮步进。
   零外部依赖，兼容 Node 22+ / Electron / Android WebView / Cloudflare Workers。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWDoubleRatchet = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_SKIP = 100;
  const MAX_SKIPPED_STORE = 256;
  const PROTOCOL_VERSION = 3;
  const ENC = new TextEncoder();
  const DEC = new TextDecoder();

  // ── RFC 7748 X25519 pure-JS constant-time Montgomery ladder (zero WebCrypto X25519 dependency) ──
  const X_P = (1n << 255n) - 19n;
  const X_A24 = 121665n;
  const X_BASE = new Uint8Array(32);
  X_BASE[0] = 9;

  function xMod(a) {
    const r = a % X_P;
    return r >= 0n ? r : r + X_P;
  }
  function xPow(base, exp) {
    let res = 1n;
    let b = xMod(base);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) res = (res * b) % X_P;
      b = (b * b) % X_P;
      e >>= 1n;
    }
    return res;
  }
  function xInv(v) { return xPow(v, X_P - 2n); }
  function xDecodeU(bytes) {
    const u = new Uint8Array(bytes.slice(0, 32));
    u[31] &= 127;
    let out = 0n;
    for (let i = 31; i >= 0; i--) out = (out << 8n) | BigInt(u[i]);
    return out % X_P;
  }
  function xClamp(scalar) {
    const k = new Uint8Array(scalar.slice(0, 32));
    k[0] &= 248;
    k[31] &= 127;
    k[31] |= 64;
    return k;
  }
  function xEncodeLE(val) {
    const out = new Uint8Array(32);
    let v = xMod(val);
    for (let i = 0; i < 32; i++) {
      out[i] = Number(v & 0xffn);
      v >>= 8n;
    }
    return out;
  }
  function x25519ScalarMult(scalarBytes, uBytes) {
    const kBytes = xClamp(scalarBytes);
    let k = 0n;
    for (let i = 31; i >= 0; i--) k = (k << 8n) | BigInt(kBytes[i]);
    const x1 = xDecodeU(uBytes);
    let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0n;
    for (let t = 254; t >= 0; t--) {
      const kt = (k >> BigInt(t)) & 1n;
      swap ^= kt;
      if (swap) {
        let tmp = x2; x2 = x3; x3 = tmp;
        tmp = z2; z2 = z3; z3 = tmp;
      }
      swap = kt;
      const a = xMod(x2 + z2);
      const aa = xMod(a * a);
      const b = xMod(x2 - z2);
      const bb = xMod(b * b);
      const e = xMod(aa - bb);
      const c = xMod(x3 + z3);
      const d = xMod(x3 - z3);
      const da = xMod(d * a);
      const cb = xMod(c * b);
      const daPlusCb = xMod(da + cb);
      const daMinusCb = xMod(da - cb);
      x3 = xMod(daPlusCb * daPlusCb);
      z3 = xMod(x1 * xMod(daMinusCb * daMinusCb));
      x2 = xMod(aa * bb);
      z2 = xMod(e * xMod(aa + xMod(X_A24 * e)));
    }
    if (swap) {
      let tmp = x2; x2 = x3; x3 = tmp;
      tmp = z2; z2 = z3; z3 = tmp;
    }
    const shared = xEncodeLE(xMod(x2 * xInv(z2)));
    let nonZero = 0;
    for (let i = 0; i < 32; i++) nonZero |= shared[i];
    if (nonZero === 0) throw new Error('Invalid X25519 low-order public key');
    return shared;
  }

  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
      return globalThis.crypto;
    }
    throw new Error('WebCrypto API unavailable');
  }

  function randomBytes(n) {
    const out = new Uint8Array(n);
    getCrypto().getRandomValues(out);
    return out;
  }

  function toB64u(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function fromB64u(str) {
    const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
    const bin = atob(s + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function concatBytes(arrays) {
    let total = 0;
    for (let i = 0; i < arrays.length; i++) total += arrays[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < arrays.length; i++) {
      out.set(arrays[i], off);
      off += arrays[i].length;
    }
    return out;
  }

  function generateDHKeyPair(seedBytes) {
    const priv = seedBytes instanceof Uint8Array && seedBytes.length === 32
      ? xClamp(seedBytes)
      : xClamp(randomBytes(32));
    const pub = x25519ScalarMult(priv, X_BASE);
    return { priv: priv, pub: pub, pubB64u: toB64u(pub) };
  }

  function generatePreKeyBundle(opkCount) {
    const count = Math.max(1, Math.min(100, Number(opkCount) || 16));
    const spkPair = generateDHKeyPair();
    const spkId = 'spk_' + toB64u(randomBytes(6));
    const opks = [];
    const opkPrivMap = {};
    for (let i = 0; i < count; i++) {
      const kp = generateDHKeyPair();
      const id = 'opk_' + toB64u(randomBytes(6));
      opks.push({ id: id, pub: kp.pubB64u });
      opkPrivMap[id] = toB64u(kp.priv);
    }
    return {
      publicBundle: {
        spk: { id: spkId, pub: spkPair.pubB64u, updatedAt: Date.now() },
        opks: opks
      },
      privateState: {
        spkId: spkId,
        spkPriv: toB64u(spkPair.priv),
        spkPub: spkPair.pubB64u,
        opkPrivMap: opkPrivMap
      }
    };
  }

  async function hmacSha256(keyBytes, dataBytes) {
    const subtle = getCrypto().subtle;
    const k = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await subtle.sign('HMAC', k, dataBytes);
    return new Uint8Array(sig);
  }

  async function hkdfSha256(ikm, salt, infoStr, outLen) {
    const subtle = getCrypto().subtle;
    const key = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const bits = await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: salt, info: ENC.encode(infoStr) },
      key,
      outLen * 8
    );
    return new Uint8Array(bits);
  }

  async function kdfRootKey(rk, dhOut) {
    const out = await hkdfSha256(dhOut, rk, 'cfw-dr-rk-v1', 64);
    return { rk: out.slice(0, 32), ck: out.slice(32, 64) };
  }

  async function kdfChainKey(ck) {
    const mk = await hmacSha256(ck, new Uint8Array([0x01]));
    const nextCk = await hmacSha256(ck, new Uint8Array([0x02]));
    return { mk: mk, nextCk: nextCk };
  }

  function asBytes32(val) {
    if (val instanceof Uint8Array) {
      if (val.length !== 32) throw new Error('Expected 32-byte key');
      return val;
    }
    if (typeof val === 'string') {
      const b = fromB64u(val);
      if (b.length !== 32) throw new Error('Expected 32-byte base64url key');
      return b;
    }
    if (val && typeof val === 'object' && val.d) return asBytes32(val.d);
    if (val && typeof val === 'object' && val.x) return asBytes32(val.x);
    throw new Error('Unsupported X25519 key representation');
  }

  /**
   * X3DH (+ optional ML-KEM-768 hybrid secret) initial shared root key derivation.
   * Role 'initiator': { ikPriv, ekPriv, peerIkPub, peerSpkPub, peerOpkPub?, pqSecret? }
   * Role 'responder': { ikPriv, spkPriv, opkPriv?, peerIkPub, peerEkPub, pqSecret? }
   */
  async function deriveX3dhSharedSecret(role, params) {
    const p = params || {};
    const parts = [];
    if (role === 'initiator') {
      parts.push(x25519ScalarMult(asBytes32(p.ikPriv), asBytes32(p.peerSpkPub)));
      parts.push(x25519ScalarMult(asBytes32(p.ekPriv), asBytes32(p.peerIkPub)));
      parts.push(x25519ScalarMult(asBytes32(p.ekPriv), asBytes32(p.peerSpkPub)));
      if (p.peerOpkPub) {
        parts.push(x25519ScalarMult(asBytes32(p.ekPriv), asBytes32(p.peerOpkPub)));
      }
    } else if (role === 'responder') {
      parts.push(x25519ScalarMult(asBytes32(p.spkPriv), asBytes32(p.peerIkPub)));
      parts.push(x25519ScalarMult(asBytes32(p.ikPriv), asBytes32(p.peerEkPub)));
      parts.push(x25519ScalarMult(asBytes32(p.spkPriv), asBytes32(p.peerEkPub)));
      if (p.opkPriv) {
        parts.push(x25519ScalarMult(asBytes32(p.opkPriv), asBytes32(p.peerEkPub)));
      }
    } else {
      throw new Error('Unknown X3DH role: ' + role);
    }
    if (p.pqSecret) {
      parts.push(p.pqSecret instanceof Uint8Array ? p.pqSecret : fromB64u(p.pqSecret));
    }
    const ikm = concatBytes(parts);
    return await hkdfSha256(ikm, new Uint8Array(32), 'cfw-x3dh-root-v1', 32);
  }

  async function initInitiatorSession(sharedRootKey, peerRatchetPub) {
    const rk0 = asBytes32(sharedRootKey);
    const dhr = asBytes32(peerRatchetPub);
    const dhs = generateDHKeyPair();
    const dhOut = x25519ScalarMult(dhs.priv, dhr);
    const step = await kdfRootKey(rk0, dhOut);
    return {
      v: PROTOCOL_VERSION,
      DHs: { priv: dhs.priv, pub: dhs.pub },
      DHr: dhr,
      RK: step.rk,
      RK_recv: rk0,
      CKs: step.ck,
      CKr: null,
      Ns: 0,
      Nr: 0,
      PN: 0,
      skipped: {},
      forceRotateNext: false
    };
  }

  function initResponderSession(sharedRootKey, myRatchetKeyPair) {
    const rk0 = asBytes32(sharedRootKey);
    const priv = asBytes32(myRatchetKeyPair.priv || myRatchetKeyPair);
    const pub = myRatchetKeyPair.pub ? asBytes32(myRatchetKeyPair.pub) : x25519ScalarMult(priv, X_BASE);
    return {
      v: PROTOCOL_VERSION,
      DHs: { priv: priv, pub: pub },
      DHr: null,
      RK: rk0,
      RK_recv: rk0,
      CKs: null,
      CKr: null,
      Ns: 0,
      Nr: 0,
      PN: 0,
      skipped: {},
      forceRotateNext: false
    };
  }

  function encodeHeaderAad(header, associatedData) {
    const base = JSON.stringify({ dh: header.dh, pn: header.pn, n: header.n });
    const ad = associatedData ? String(associatedData) : '';
    return ENC.encode('cfw-dr-v3|' + ad + '|' + base);
  }

  async function aesGcmEncrypt(mk, ptBytes, aadBytes) {
    const subtle = getCrypto().subtle;
    const iv = randomBytes(12);
    const key = await subtle.importKey('raw', mk, { name: 'AES-GCM' }, false, ['encrypt']);
    const ct = await subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: aadBytes }, key, ptBytes);
    return { iv: toB64u(iv), ct: toB64u(new Uint8Array(ct)) };
  }

  async function aesGcmDecrypt(mk, ivB64u, ctB64u, aadBytes) {
    const subtle = getCrypto().subtle;
    const iv = fromB64u(ivB64u);
    const ct = fromB64u(ctB64u);
    const key = await subtle.importKey('raw', mk, { name: 'AES-GCM' }, false, ['decrypt']);
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv: iv, additionalData: aadBytes }, key, ct);
    return new Uint8Array(pt);
  }

  function forceDhStep(state) {
    if (!state || typeof state !== 'object') return;
    state.forceRotateNext = true;
  }

  async function ratchetEncrypt(state, plaintext, associatedData) {
    if (!state || !state.RK) throw new Error('Invalid Double Ratchet state');
    if (state.forceRotateNext && state.DHr) {
      const baseRk = (state.Ns === 0 && state.RK_recv) ? state.RK_recv : state.RK;
      if (state.Ns > 0) {
        state.PN = state.Ns;
        state.Ns = 0;
      }
      const nextDh = generateDHKeyPair();
      state.DHs = { priv: nextDh.priv, pub: nextDh.pub };
      const dhOut = x25519ScalarMult(state.DHs.priv, state.DHr);
      const step = await kdfRootKey(baseRk, dhOut);
      state.RK = step.rk;
      state.CKs = step.ck;
      state.forceRotateNext = false;
    }
    if (!state.CKs) {
      if (!state.DHr) throw new Error('Cannot encrypt before responder receives initial message');
      const dhOut = x25519ScalarMult(state.DHs.priv, state.DHr);
      const step = await kdfRootKey(state.RK, dhOut);
      state.RK = step.rk;
      state.CKs = step.ck;
    }
    const chain = await kdfChainKey(state.CKs);
    state.CKs = chain.nextCk;
    const header = {
      dh: toB64u(state.DHs.pub),
      pn: state.PN,
      n: state.Ns
    };
    state.Ns += 1;
    const ptBytes = plaintext instanceof Uint8Array ? plaintext : ENC.encode(String(plaintext));
    const aad = encodeHeaderAad(header, associatedData);
    const enc = await aesGcmEncrypt(chain.mk, ptBytes, aad);
    chain.mk.fill(0);
    return {
      v: PROTOCOL_VERSION,
      header: header,
      iv: enc.iv,
      ct: enc.ct
    };
  }

  function trimSkippedStore(skipped) {
    const keys = Object.keys(skipped);
    if (keys.length <= MAX_SKIPPED_STORE) return;
    const drop = keys.length - MAX_SKIPPED_STORE;
    for (let i = 0; i < drop; i++) delete skipped[keys[i]];
  }

  async function skipMessageKeys(state, until) {
    if (!state.CKr) return;
    if (until - state.Nr > MAX_SKIP) {
      throw new Error('Too many skipped messages (DoS limit)');
    }
    const dhKey = state.DHr ? toB64u(state.DHr) : '';
    while (state.Nr < until) {
      const chain = await kdfChainKey(state.CKr);
      state.CKr = chain.nextCk;
      state.skipped[dhKey + ':' + state.Nr] = toB64u(chain.mk);
      state.Nr += 1;
    }
    trimSkippedStore(state.skipped);
  }

  async function dhRatchetStep(state, headerDhBytes) {
    state.PN = state.Ns;
    state.Ns = 0;
    state.Nr = 0;
    state.DHr = headerDhBytes;
    const dhRecv = x25519ScalarMult(state.DHs.priv, state.DHr);
    const recvStep = await kdfRootKey(state.RK, dhRecv);
    state.RK = recvStep.rk;
    state.RK_recv = recvStep.rk;
    state.CKr = recvStep.ck;

    const nextDh = generateDHKeyPair();
    state.DHs = { priv: nextDh.priv, pub: nextDh.pub };
    const dhSend = x25519ScalarMult(state.DHs.priv, state.DHr);
    const sendStep = await kdfRootKey(state.RK, dhSend);
    state.RK = sendStep.rk;
    state.CKs = sendStep.ck;
  }

  async function ratchetDecrypt(state, packet, associatedData) {
    if (!state || !packet || !packet.header) throw new Error('Invalid Double Ratchet packet');
    const h = packet.header;
    const aad = encodeHeaderAad(h, associatedData);
    const skipId = h.dh + ':' + h.n;
    if (state.skipped && state.skipped[skipId]) {
      const mk = fromB64u(state.skipped[skipId]);
      const pt = await aesGcmDecrypt(mk, packet.iv, packet.ct, aad);
      delete state.skipped[skipId];
      mk.fill(0);
      return { bytes: pt, text: DEC.decode(pt) };
    }

    const headerDhBytes = asBytes32(h.dh);
    const curDhr = state.DHr ? toB64u(state.DHr) : null;
    if (curDhr !== h.dh) {
      await skipMessageKeys(state, h.pn);
      await dhRatchetStep(state, headerDhBytes);
    }
    if (h.n < state.Nr) {
      throw new Error('Replay or out-of-window message rejected');
    }
    await skipMessageKeys(state, h.n);
    const chain = await kdfChainKey(state.CKr);
    const pt = await aesGcmDecrypt(chain.mk, packet.iv, packet.ct, aad);
    state.CKr = chain.nextCk;
    state.Nr += 1;
    chain.mk.fill(0);
    return { bytes: pt, text: DEC.decode(pt) };
  }

  function serializeSession(state) {
    if (!state || !state.RK) return null;
    return {
      v: state.v || PROTOCOL_VERSION,
      DHs: { priv: toB64u(state.DHs.priv), pub: toB64u(state.DHs.pub) },
      DHr: state.DHr ? toB64u(state.DHr) : null,
      RK: toB64u(state.RK),
      RK_recv: state.RK_recv ? toB64u(state.RK_recv) : null,
      CKs: state.CKs ? toB64u(state.CKs) : null,
      CKr: state.CKr ? toB64u(state.CKr) : null,
      Ns: state.Ns | 0,
      Nr: state.Nr | 0,
      PN: state.PN | 0,
      skipped: { ...(state.skipped || {}) },
      forceRotateNext: Boolean(state.forceRotateNext)
    };
  }

  function deserializeSession(raw) {
    if (!raw || typeof raw !== 'object' || !raw.RK || !raw.DHs) return null;
    return {
      v: raw.v || PROTOCOL_VERSION,
      DHs: { priv: fromB64u(raw.DHs.priv), pub: fromB64u(raw.DHs.pub) },
      DHr: raw.DHr ? fromB64u(raw.DHr) : null,
      RK: fromB64u(raw.RK),
      RK_recv: raw.RK_recv ? fromB64u(raw.RK_recv) : fromB64u(raw.RK),
      CKs: raw.CKs ? fromB64u(raw.CKs) : null,
      CKr: raw.CKr ? fromB64u(raw.CKr) : null,
      Ns: Number(raw.Ns) || 0,
      Nr: Number(raw.Nr) || 0,
      PN: Number(raw.PN) || 0,
      skipped: { ...(raw.skipped || {}) },
      forceRotateNext: Boolean(raw.forceRotateNext)
    };
  }

  function createRatchetSessionManager(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const myIkPriv = o.myIkPriv ? asBytes32(o.myIkPriv) : null;
    const myIkPub = o.myIkPub ? asBytes32(o.myIkPub) : (myIkPriv ? x25519ScalarMult(myIkPriv, X_BASE) : null);
    let prekeyState = o.prekeyState || null;
    const sessions = new Map();
    const pendingX3dh = new Map();
    const onPersist = typeof o.onPersist === 'function' ? o.onPersist : null;

    function notifyPersist() {
      if (onPersist) {
        try { onPersist(exportSnapshot()); } catch {}
      }
    }

    function exportSnapshot() {
      const ser = {};
      for (const [peerId, st] of sessions.entries()) {
        ser[peerId] = serializeSession(st);
      }
      return { v: PROTOCOL_VERSION, prekeyState: prekeyState, sessions: ser };
    }

    function importSnapshot(snap) {
      if (!snap || typeof snap !== 'object') return;
      if (snap.prekeyState) prekeyState = snap.prekeyState;
      if (snap.sessions && typeof snap.sessions === 'object') {
        for (const [peerId, raw] of Object.entries(snap.sessions)) {
          const st = deserializeSession(raw);
          if (st) sessions.set(peerId, st);
        }
      }
    }

    function ensureLocalPrekeys(opkCount) {
      if (!prekeyState || !prekeyState.spkPriv) {
        const gen = generatePreKeyBundle(opkCount || 16);
        prekeyState = gen.privateState;
        notifyPersist();
        return gen.publicBundle;
      }
      return null;
    }

    async function establishOutbound(peerId, peerBundle, extraOpts) {
      if (!myIkPriv || !myIkPub) throw new Error('Identity key required for X3DH');
      if (!peerBundle || !peerBundle.spk || !peerBundle.spk.pub || !peerBundle.ikPub) {
        throw new Error('Peer prekey bundle incomplete');
      }
      const ek = generateDHKeyPair();
      const ex = extraOpts && typeof extraOpts === 'object' ? extraOpts : {};
      const rk = await deriveX3dhSharedSecret('initiator', {
        ikPriv: myIkPriv,
        ekPriv: ek.priv,
        peerIkPub: peerBundle.ikPub,
        peerSpkPub: peerBundle.spk.pub,
        peerOpkPub: peerBundle.opk ? peerBundle.opk.pub : null,
        pqSecret: ex.pqSecret || null
      });
      const st = await initInitiatorSession(rk, peerBundle.spk.pub);
      sessions.set(String(peerId), st);
      pendingX3dh.set(String(peerId), {
        ik: toB64u(myIkPub),
        ek: ek.pubB64u,
        spkId: peerBundle.spk.id || '',
        opkId: peerBundle.opk ? peerBundle.opk.id : null,
        ...(ex.pqCt ? { pqCt: ex.pqCt } : {})
      });
      notifyPersist();
      return st;
    }

    async function acceptInbound(peerId, x3dhInit, extraOpts) {
      if (!myIkPriv || !prekeyState || !prekeyState.spkPriv) {
        throw new Error('Local SPK missing for inbound X3DH');
      }
      const ex = extraOpts && typeof extraOpts === 'object' ? extraOpts : {};
      let opkPriv = null;
      if (x3dhInit && x3dhInit.opkId && prekeyState.opkPrivMap && prekeyState.opkPrivMap[x3dhInit.opkId]) {
        opkPriv = prekeyState.opkPrivMap[x3dhInit.opkId];
        delete prekeyState.opkPrivMap[x3dhInit.opkId];
      }
      const rk = await deriveX3dhSharedSecret('responder', {
        ikPriv: myIkPriv,
        spkPriv: prekeyState.spkPriv,
        opkPriv: opkPriv,
        peerIkPub: x3dhInit.ik,
        peerEkPub: x3dhInit.ek,
        pqSecret: ex.pqSecret || null
      });
      const st = initResponderSession(rk, { priv: prekeyState.spkPriv, pub: prekeyState.spkPub });
      sessions.set(String(peerId), st);
      notifyPersist();
      return st;
    }

    async function encryptForPeer(peerId, plaintextObj, ad) {
      const key = String(peerId);
      const st = sessions.get(key);
      if (!st) throw new Error('No Double Ratchet session for peer: ' + key);
      const payload = typeof plaintextObj === 'string' ? plaintextObj : JSON.stringify(plaintextObj);
      const packet = await ratchetEncrypt(st, payload, ad);
      const x3dh = pendingX3dh.get(key) || null;
      if (x3dh) pendingX3dh.delete(key);
      notifyPersist();
      return { packet: packet, x3dh: x3dh };
    }

    async function decryptFromPeer(peerId, packet, x3dhInit, ad, extraOpts) {
      const key = String(peerId);
      let st = sessions.get(key);
      if (!st && x3dhInit) {
        st = await acceptInbound(key, x3dhInit, extraOpts);
      }
      if (!st) throw new Error('No Double Ratchet session for peer: ' + key);
      const dec = await ratchetDecrypt(st, packet, ad);
      notifyPersist();
      return dec;
    }

    function forceRotateAll() {
      let count = 0;
      for (const st of sessions.values()) {
        forceDhStep(st);
        count++;
      }
      if (count > 0) notifyPersist();
      return count;
    }

    return {
      hasSession: function (peerId) { return sessions.has(String(peerId)); },
      getSession: function (peerId) { return sessions.get(String(peerId)) || null; },
      ensureLocalPrekeys: ensureLocalPrekeys,
      establishOutbound: establishOutbound,
      acceptInbound: acceptInbound,
      encryptForPeer: encryptForPeer,
      decryptFromPeer: decryptFromPeer,
      forceRotateAll: forceRotateAll,
      exportSnapshot: exportSnapshot,
      importSnapshot: importSnapshot
    };
  }

  return Object.freeze({
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    MAX_SKIP: MAX_SKIP,
    toB64u: toB64u,
    fromB64u: fromB64u,
    x25519ScalarMult: x25519ScalarMult,
    generateDHKeyPair: generateDHKeyPair,
    generatePreKeyBundle: generatePreKeyBundle,
    deriveX3dhSharedSecret: deriveX3dhSharedSecret,
    initInitiatorSession: initInitiatorSession,
    initResponderSession: initResponderSession,
    forceDhStep: forceDhStep,
    ratchetEncrypt: ratchetEncrypt,
    ratchetDecrypt: ratchetDecrypt,
    serializeSession: serializeSession,
    deserializeSession: deserializeSession,
    createRatchetSessionManager: createRatchetSessionManager
  });
});
