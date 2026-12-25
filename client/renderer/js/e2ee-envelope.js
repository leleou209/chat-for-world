/* e2ee-envelope.js — chat for world 双端 1v1 E2E 信封唯一真源（零依赖 UMD）
   职责：AAD 明文头构造/校验、收发方与 mid/ts/callId 绑定、时间戳窗口、IV 防重放窗口。
   使用方（桌面 client/renderer/js/net.js、移动 mobile/net.js）只负责密钥派生与 AES-GCM 调用。
   兼容：浏览器/WebView 全局 window.CFWE2EEEnvelope、Node CommonJS module.exports、AMD define。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWE2EEEnvelope = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = 1;
  const VERSION_HYBRID = 2; // X25519 + ML-KEM-768 (FIPS 203) 混合后量子信封
  const VERSION_RATCHET = 3; // X3DH + Double Ratchet (PFS/PCS) 双棘轮信封
  const PQ_MIN_LEN = 1400;
  const PQ_MAX_LEN = 1520;
  // 精确重放缓存：同一信封 iv 在窗口内重复到达即拒收（新 iv 的正常重试不受影响）
  const REPLAY_TTL_MS = 10 * 60 * 1000;
  const REPLAY_MAX = 1024;
  // 离线补投允许最长 30 天；未来时间宽容 15 分钟时钟漂移
  const TS_PAST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
  const TS_FUTURE_SKEW_MS = 15 * 60 * 1000;

  function str(v) { return v == null ? '' : String(v); }
  // 自有设备（self:deviceId）与另一台自己的设备共享同一身份指纹
  function routeFp(fp, meFp) {
    return str(fp).startsWith('self:') ? str(meFp) : str(fp);
  }
  function isFiniteNumber(v) {
    return typeof v === 'number' ? isFinite(v) : (typeof v === 'string' && v.trim() !== '' && isFinite(Number(v)));
  }

  // 构建绑定头：call 信令绑定 callId；消息（带 id+ts）绑定 mid/ts；其余包绑定随机 nonce。
  // 当传入 opts.pq（ML-KEM-768 1088B 密文 base64url）时自动升级为 aad=2 混合后量子信封。
  function buildHeader(opts) {
    const fp = opts && opts.fp;
    const meFp = opts && opts.meFp;
    const obj = opts && opts.obj;
    const ctx = opts && opts.ctx;
    const pq = opts && typeof opts.pq === 'string' && opts.pq.trim() ? opts.pq.trim() : '';
    const from = str(meFp);
    const to = routeFp(fp, meFp);
    if (!from || !to) return null; // 初始化前无身份：退化为 legacy（仅限尚未登录阶段）
    const ver = pq ? VERSION_HYBRID : VERSION;
    let h;
    if (ctx && ctx.k === 'call') {
      h = { aad: ver, k: 'call', f: from, t: to, m: str(ctx.m) };
    } else if (obj && obj.id != null && obj.ts != null && isFiniteNumber(obj.ts)) {
      h = { aad: ver, k: 'dm', f: from, t: to, m: str(obj.id), s: Number(obj.ts) };
    } else {
      h = { aad: ver, k: 'pkt', f: from, t: to, n: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
    }
    if (pq) h.pq = pq;
    return h;
  }

  // 解析并校验信封头字段（无 aad 字段的历史信封返回 null，调用方按 legacy 处理）
  function headerOf(env) {
    if (!env || env.aad == null) return null;
    if (env.aad !== VERSION && env.aad !== VERSION_HYBRID) throw new Error('未知的 E2E AAD 版本');
    const ver = env.aad;
    const k = str(env.k), f = str(env.f), t = str(env.t);
    if (k !== 'pkt' && k !== 'dm' && k !== 'call') throw new Error('E2E AAD 类型无效');
    if (!f || !t || f.length > 256 || t.length > 256) throw new Error('E2E AAD 路由指纹无效');
    const h = { aad: ver, k: k, f: f, t: t };
    if (ver === VERSION_HYBRID) {
      const pq = typeof env.pq === 'string' ? env.pq.trim() : '';
      if (!pq || pq.length < PQ_MIN_LEN || pq.length > PQ_MAX_LEN || !/^[A-Za-z0-9_-]+$/.test(pq)) {
        throw new Error('E2E 混合后量子密文头无效');
      }
      h.pq = pq;
    } else if (env.pq != null) {
      throw new Error('E2E v1 信封不允许携带 pq 字段');
    }
    if (k === 'pkt') {
      h.n = str(env.n);
      if (!h.n || h.n.length > 64) throw new Error('E2E AAD nonce 无效');
    } else {
      h.m = str(env.m);
      if (!h.m || h.m.length > 128) throw new Error('E2E AAD 会话标识无效');
      if (k === 'dm') {
        h.s = Number(env.s);
        if (!isFiniteNumber(env.s) || !isFinite(h.s)) throw new Error('E2E AAD 时间戳无效');
      }
    }
    return h;
  }

  function aadText(h) {
    if (h.aad === VERSION_HYBRID) {
      if (h.k === 'dm') return 'cfw-dm-v2:' + h.f + ':' + h.t + ':' + h.m + ':' + h.s + ':' + h.pq;
      if (h.k === 'call') return 'cfw-call-v2:' + h.f + ':' + h.t + ':' + h.m + ':' + h.pq;
      return 'cfw-pkt-v2:' + h.f + ':' + h.t + ':' + h.n + ':' + h.pq;
    }
    if (h.k === 'dm') return 'cfw-dm-v1:' + h.f + ':' + h.t + ':' + h.m + ':' + h.s;
    if (h.k === 'call') return 'cfw-call-v1:' + h.f + ':' + h.t + ':' + h.m;
    return 'cfw-pkt-v1:' + h.f + ':' + h.t + ':' + h.n;
  }

  function aadBytes(h) {
    return new TextEncoder().encode(aadText(h));
  }

  function timestampError(ts, now) {
    const at = now == null ? Date.now() : Number(now);
    if (!isFinite(Number(ts))) return 'E2E AAD 时间戳无效';
    if (Number(ts) > at + TS_FUTURE_SKEW_MS) return 'E2E 消息时间戳异常（未来时间）';
    if (Number(ts) < at - TS_PAST_WINDOW_MS) return 'E2E 消息时间戳超出防重放窗口';
    return '';
  }

  // 校验收发方绑定 + 时间戳窗口；失败抛错（调用方必须直接拒收）
  function verifyHeader(h, opts) {
    if (!h) return true;
    const fp = opts && opts.fp;
    const meFp = opts && opts.meFp;
    const now = opts && opts.now;
    if (h.f !== routeFp(fp, meFp)) throw new Error('E2E AAD 发送方不匹配（疑似反射攻击）');
    if (h.t !== str(meFp)) throw new Error('E2E AAD 接收方不匹配');
    if (h.k === 'dm') {
      const err = timestampError(h.s, now);
      if (err) throw new Error(err);
    }
    return true;
  }

  // 轻量 IV 防重放缓存：Map 按插入时间清理过期项；重复 iv 返回 false
  function createReplayCache(options) {
    const ttl = options && options.ttl != null ? Number(options.ttl) : REPLAY_TTL_MS;
    const max = options && options.max != null ? Number(options.max) : REPLAY_MAX;
    const seen = new Map();
    // ── SEC3: 60-Digit Deterministic Safety Number, QR Verification & Key-Change Detection ──

  async function computeSafetyNumber(identityA, identityB) {
    const norm = function (id) {
      if (typeof id === 'string') return id.trim();
      if (!id || typeof id !== 'object') return '';
      const fp = str(id.fp).trim().toUpperCase();
      const x = str((id.pub && id.pub.x25519) || id.x25519 || '').trim();
      const pq = str((id.pub && id.pub.mlkem768) || id.mlkem768 || '').trim();
      return fp + '|' + x + '|' + pq;
    };
    const pair = [norm(identityA), norm(identityB)].sort();
    if (!pair[0] || !pair[1]) throw new Error('Both identities required for Safety Number');
    const subtle = typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto subtle unavailable');
    const enc = new TextEncoder();
    const block1 = new Uint8Array(await subtle.digest('SHA-256', enc.encode('cfw-safety-v1:1:' + pair[0] + '::' + pair[1])));
    const block2 = new Uint8Array(await subtle.digest('SHA-256', enc.encode('cfw-safety-v1:2:' + pair[0] + '::' + pair[1])));
    const combined = new Uint8Array(64);
    combined.set(block1, 0);
    combined.set(block2, 32);
    // 12 groups of 5 decimal digits = 60 digits (Signal-compatible readability)
    const groups = [];
    for (let g = 0; g < 12; g++) {
      const off = g * 5;
      let val = 0n;
      for (let b = 0; b < 5; b++) val = (val << 8n) | BigInt(combined[off + b]);
      groups.push(String(val % 100000n).padStart(5, '0'));
    }
    const digits = groups.join('');
    return {
      digits: digits,
      groups: groups,
      formatted: groups.join(' ')
    };
  }

  function buildSafetyQrPayload(safetyNumber, myFp, peerFp) {
    const digits = typeof safetyNumber === 'string' ? safetyNumber.replace(/\D+/g, '') : str(safetyNumber && safetyNumber.digits);
    if (digits.length !== 60) throw new Error('Safety Number must be 60 digits');
    return 'cfw-safety|v1|' + digits + '|' + str(myFp).trim() + '|' + str(peerFp).trim();
  }

  function verifySafetyQrPayload(qrText, expectedSafetyNumber) {
    const raw = str(qrText).trim();
    const m = /^cfw-safety\|v1\|(\d{60})\|([^|]+)\|([^|]+)$/.exec(raw);
    if (!m) return { ok: false, reason: 'invalid_qr_format' };
    const expectedDigits = typeof expectedSafetyNumber === 'string'
      ? expectedSafetyNumber.replace(/\D+/g, '')
      : str(expectedSafetyNumber && expectedSafetyNumber.digits);
    if (m[1] !== expectedDigits) return { ok: false, reason: 'safety_number_mismatch' };
    return { ok: true, digits: m[1], peerA: m[2], peerB: m[3] };
  }

  function detectKeyChangeAlert(prevPub, nextPub) {
    const px = str((prevPub && prevPub.x25519) || (typeof prevPub === 'string' ? prevPub : '')).trim();
    const nx = str((nextPub && nextPub.x25519) || (typeof nextPub === 'string' ? nextPub : '')).trim();
    if (px && nx && px !== nx) return { changed: true, field: 'x25519' };
    const ppq = str(prevPub && prevPub.mlkem768).trim();
    const npq = str(nextPub && nextPub.mlkem768).trim();
    if (ppq && npq && ppq !== npq) return { changed: true, field: 'mlkem768' };
    return { changed: false, field: null };
  }

  return {
      note: function (fp, iv) {
        const key = str(fp) + '|' + str(iv);
        const now = Date.now();
        for (const entry of seen) {
          if (now - entry[1] <= ttl) break;
          seen.delete(entry[0]);
        }
        if (seen.has(key)) return false;
        seen.set(key, now);
        while (seen.size > max) seen.delete(seen.keys().next().value);
        return true;
      },
      clear: function () { seen.clear(); },
      size: function () { return seen.size; }
    };
  }

  function isRatchetEnvelope(env) {
    return Boolean(env && env.aad === VERSION_RATCHET && env.dr && env.dr.header && env.dr.ct);
  }

  function buildRatchetEnvelope(drPacket, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const from = str(o.meFp);
    const to = routeFp(o.fp, o.meFp);
    const env = {
      aad: VERSION_RATCHET,
      k: 'dr',
      f: from,
      t: to,
      dr: drPacket
    };
    if (o.x3dh) env.x3dh = o.x3dh;
    return env;
  }

  // ── SEC3: 60-Digit Deterministic Safety Number, QR Verification & Key-Change Detection ──

  async function computeSafetyNumber(identityA, identityB) {
    const norm = function (id) {
      if (typeof id === 'string') return id.trim();
      if (!id || typeof id !== 'object') return '';
      const fp = str(id.fp).trim().toUpperCase();
      const x = str((id.pub && id.pub.x25519) || id.x25519 || '').trim();
      const pq = str((id.pub && id.pub.mlkem768) || id.mlkem768 || '').trim();
      return fp + '|' + x + '|' + pq;
    };
    const pair = [norm(identityA), norm(identityB)].sort();
    if (!pair[0] || !pair[1]) throw new Error('Both identities required for Safety Number');
    const subtle = typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) throw new Error('WebCrypto subtle unavailable');
    const enc = new TextEncoder();
    const block1 = new Uint8Array(await subtle.digest('SHA-256', enc.encode('cfw-safety-v1:1:' + pair[0] + '::' + pair[1])));
    const block2 = new Uint8Array(await subtle.digest('SHA-256', enc.encode('cfw-safety-v1:2:' + pair[0] + '::' + pair[1])));
    const combined = new Uint8Array(64);
    combined.set(block1, 0);
    combined.set(block2, 32);
    // 12 groups of 5 decimal digits = 60 digits (Signal-compatible readability)
    const groups = [];
    for (let g = 0; g < 12; g++) {
      const off = g * 5;
      let val = 0n;
      for (let b = 0; b < 5; b++) val = (val << 8n) | BigInt(combined[off + b]);
      groups.push(String(val % 100000n).padStart(5, '0'));
    }
    const digits = groups.join('');
    return {
      digits: digits,
      groups: groups,
      formatted: groups.join(' ')
    };
  }

  function buildSafetyQrPayload(safetyNumber, myFp, peerFp) {
    const digits = typeof safetyNumber === 'string' ? safetyNumber.replace(/\D+/g, '') : str(safetyNumber && safetyNumber.digits);
    if (digits.length !== 60) throw new Error('Safety Number must be 60 digits');
    return 'cfw-safety|v1|' + digits + '|' + str(myFp).trim() + '|' + str(peerFp).trim();
  }

  function verifySafetyQrPayload(qrText, expectedSafetyNumber) {
    const raw = str(qrText).trim();
    const m = /^cfw-safety\|v1\|(\d{60})\|([^|]+)\|([^|]+)$/.exec(raw);
    if (!m) return { ok: false, reason: 'invalid_qr_format' };
    const expectedDigits = typeof expectedSafetyNumber === 'string'
      ? expectedSafetyNumber.replace(/\D+/g, '')
      : str(expectedSafetyNumber && expectedSafetyNumber.digits);
    if (m[1] !== expectedDigits) return { ok: false, reason: 'safety_number_mismatch' };
    return { ok: true, digits: m[1], peerA: m[2], peerB: m[3] };
  }

  function detectKeyChangeAlert(prevPub, nextPub) {
    const px = str((prevPub && prevPub.x25519) || (typeof prevPub === 'string' ? prevPub : '')).trim();
    const nx = str((nextPub && nextPub.x25519) || (typeof nextPub === 'string' ? nextPub : '')).trim();
    if (px && nx && px !== nx) return { changed: true, field: 'x25519' };
    const ppq = str(prevPub && prevPub.mlkem768).trim();
    const npq = str(nextPub && nextPub.mlkem768).trim();
    if (ppq && npq && ppq !== npq) return { changed: true, field: 'mlkem768' };
    return { changed: false, field: null };
  }

  return {
    VERSION: VERSION,
    VERSION_HYBRID: VERSION_HYBRID,
    VERSION_RATCHET: VERSION_RATCHET,
    REPLAY_TTL_MS: REPLAY_TTL_MS,
    REPLAY_MAX: REPLAY_MAX,
    TS_PAST_WINDOW_MS: TS_PAST_WINDOW_MS,
    TS_FUTURE_SKEW_MS: TS_FUTURE_SKEW_MS,
    routeFp: routeFp,
    buildHeader: buildHeader,
    headerOf: headerOf,
    aadText: aadText,
    aadBytes: aadBytes,
    timestampError: timestampError,
    verifyHeader: verifyHeader,
    createReplayCache: createReplayCache,
    isRatchetEnvelope: isRatchetEnvelope,
    buildRatchetEnvelope: buildRatchetEnvelope,
    computeSafetyNumber: computeSafetyNumber,
    buildSafetyQrPayload: buildSafetyQrPayload,
    verifySafetyQrPayload: verifySafetyQrPayload,
    detectKeyChangeAlert: detectKeyChangeAlert
  };
});
