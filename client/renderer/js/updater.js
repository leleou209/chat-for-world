// chat for world · 双端共享版本解析、Ed25519 签名清单校验与双源更新客户端
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWUpdater) & Node 22+ (CJS/ESM)
// 零第三方依赖、零 Node.js 内置模块依赖；严格遵循隐私优先（纯本地绝不静默联网）与防供应链投毒（Ed25519 + SHA-256）。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWUpdater = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIGN_DOMAIN = 'cfw-release-v1\n';
  const MANIFEST_SCHEMA = 'cfw-release-manifest/v1';

  /* ==================== 0.000 四位版本规则解析与比较 ==================== */

  function isNonNegInt(n) {
    return typeof n === 'number' && Number.isInteger(n) && n >= 0;
  }

  /**
   * 规范化版本输入：支持
   *  - 外部 3 位格式：`0.20` / `v0.20` / `1.05` -> { gen, feature, patch, internal: 0 }
   *  - 内部 4 位格式：`0.200` / `0.203` -> { gen, feature, patch, internal }
   *  - 内部扩展迭代格式：`0.20.12` -> { gen: 0, feature: 2, patch: 0, internal: 12 }
   *  - 兼容旧 SemVer：`0.1.0` -> { gen: 0, feature: 1, patch: 0, internal: 0 }；`0.1.180` -> { gen: 0, feature: 1, patch: 8, internal: 0 }
   *  - 对象：{ gen, feature, patch, internal }
   */
  function parseVersion(input) {
    if (input && typeof input === 'object') {
      const gen = Number(input.gen ?? 0);
      const feature = Number(input.feature ?? 0);
      const patch = Number(input.patch ?? 0);
      const internal = Number(input.internal ?? 0);
      if ([gen, feature, patch, internal].every(isNonNegInt) && feature <= 9 && patch <= 9) {
        return { gen, feature, patch, internal };
      }
      if (typeof input.version === 'string') return parseVersion(input.version);
      if (typeof input.external === 'string') return parseVersion(input.external);
      return null;
    }

    const raw = String(input == null ? '' : input).trim().replace(/^v/i, '').replace(/-(?:debug|beta|rc\d*).*$/i, '');
    if (!raw) return null;

    // 1) 标准 0.00（外部 3 位）或 0.000（内部 4 位）
    let m = /^(\d+)\.(\d)(\d)$/.exec(raw);
    if (m) {
      return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]), internal: 0 };
    }
    m = /^(\d+)\.(\d)(\d)(\d+)$/.exec(raw);
    if (m) {
      return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]), internal: Number(m[4]) };
    }

    // 2) 扩展内部迭代 `0.20.12`（中间两位恰好 2 位数字）
    m = /^(\d+)\.(\d)(\d)\.(\d+)$/.exec(raw);
    if (m) {
      return { gen: Number(m[1]), feature: Number(m[2]), patch: Number(m[3]), internal: Number(m[4]) };
    }

    // 3) 兼容四段修复号 `G.F.P.I`（如 `0.3.6.1` -> gen=0, feature=3, patch=6, internal=1）
    m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(raw);
    if (m) {
      return {
        gen: Number(m[1]),
        feature: Math.min(9, Number(m[2])),
        patch: Math.min(9, Number(m[3])),
        internal: Number(m[4])
      };
    }

    // 4) 兼容旧 SemVer `G.F.P`（如 `0.1.0` / `0.2.1` / `0.1.180`）
    m = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw);
    if (m) {
      const gen = Number(m[1]);
      const feature = Math.min(9, Number(m[2]));
      const rawP = Number(m[3]);
      // 旧版 0.1.180 视作 0.18（早于 0.20）
      const patch = rawP >= 100 ? Math.min(9, Math.floor((rawP % 100) / 10)) : Math.min(9, rawP);
      const internal = rawP >= 100 ? (rawP % 10) : 0;
      return { gen, feature, patch, internal };
    }

    return null;
  }

  function formatExternalVersion(v) {
    const p = parseVersion(v);
    if (!p) return '0.00';
    return `${p.gen}.${p.feature}${p.patch}`;
  }

  function formatInternalVersion(v) {
    const p = parseVersion(v);
    if (!p) return '0.000';
    if (p.internal <= 9) return `${p.gen}.${p.feature}${p.patch}${p.internal}`;
    return `${p.gen}.${p.feature}${p.patch}.${p.internal}`;
  }

  function formatSemver(v) {
    const p = parseVersion(v);
    if (!p) return '0.0.0';
    return `${p.gen}.${p.feature}.${p.patch}`;
  }

  function computeVersionCode(v) {
    const p = parseVersion(v);
    if (!p) return 0;
    return p.gen * 10000 + p.feature * 1000 + p.patch * 100 + p.internal;
  }

  /**
   * 比较外部版本号（仅比较前 3 位：gen / feature / patch，忽略第 4 位内部迭代号）。
   * 返回 -1 (a < b) | 0 (a == b) | 1 (a > b)。
   */
  function compareExternalVersions(a, b) {
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return 0;
    if (pa.gen !== pb.gen) return pa.gen < pb.gen ? -1 : 1;
    if (pa.feature !== pb.feature) return pa.feature < pb.feature ? -1 : 1;
    if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
    return 0;
  }

  /**
   * 比较完整内部版本号（含第 4 位内部迭代号）。
   */
  function compareInternalVersions(a, b) {
    const ext = compareExternalVersions(a, b);
    if (ext !== 0) return ext;
    const pa = parseVersion(a);
    const pb = parseVersion(b);
    if (!pa || !pb) return 0;
    if (pa.internal !== pb.internal) return pa.internal < pb.internal ? -1 : 1;
    return 0;
  }

  /**
   * 判断客户端是否满足服务端最低版本与协议版本要求。
   */
  function checkCompatibility(localInfo, serverHealth) {
    const localVer = formatExternalVersion(localInfo && (localInfo.external || localInfo.version || localInfo));
    const localProto = Number(localInfo && localInfo.protocol) || 1;
    const minClient = serverHealth && serverHealth.minClientVersion ? formatExternalVersion(serverHealth.minClientVersion) : '';
    const serverProto = Number(serverHealth && (serverHealth.protocolVersion || serverHealth.protocol)) || 0;
    const serverVer = serverHealth && (serverHealth.serverVersion || serverHealth.version)
      ? formatExternalVersion(serverHealth.serverVersion || serverHealth.version)
      : '';

    const belowMinClient = Boolean(minClient && compareExternalVersions(localVer, minClient) < 0);
    const protocolMismatch = Boolean(serverProto > 0 && serverProto > localProto);
    const serverNewer = Boolean(serverVer && compareExternalVersions(localVer, serverVer) < 0);

    return {
      compatible: !belowMinClient && !protocolMismatch,
      belowMinClient,
      protocolMismatch,
      serverNewer,
      localVersion: localVer,
      serverVersion: serverVer,
      minClientVersion: minClient,
      localProtocol: localProto,
      serverProtocol: serverProto
    };
  }

  /* ==================== 规范化签名载荷与 Ed25519 验签 ==================== */

  function canonicalizeValue(val) {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.map(canonicalizeValue);
    const out = {};
    const keys = Object.keys(val).sort();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (val[k] !== undefined) out[k] = canonicalizeValue(val[k]);
    }
    return out;
  }

  /**
   * 构造供 Ed25519 签名/验签的确定性规范字符串（不含 signature / keyId）。
   */
  function canonicalManifestBytes(manifest) {
    if (!manifest || typeof manifest !== 'object') {
      throw new Error('invalid_manifest');
    }
    const body = {
      schema: manifest.schema || MANIFEST_SCHEMA,
      version: formatExternalVersion(manifest.version),
      semver: manifest.semver || formatSemver(manifest.version),
      protocol: Number(manifest.protocol) || 1,
      minClientVersion: manifest.minClientVersion ? formatExternalVersion(manifest.minClientVersion) : '0.10',
      channel: String(manifest.channel || 'stable'),
      publishedAt: String(manifest.publishedAt || ''),
      notes: manifest.notes || { 'zh-CN': '', en: '' },
      assets: manifest.assets || {}
    };
    const json = JSON.stringify(canonicalizeValue(body));
    return new TextEncoder().encode(SIGN_DOMAIN + json);
  }

  function b64ToBytes(b64) {
    const s = String(b64 || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const pad = s.length % 4 === 0 ? s : s + '='.repeat(4 - (s.length % 4));
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(pad, 'base64'));
    }
    const bin = atob(pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  const EMBEDDED_MANIFEST_RE = /<!--\s*CFW-SIGNED-MANIFEST-V1:([A-Za-z0-9+/=_-]+)\s*-->/;

  function encodeEmbeddedManifestTag(manifest) {
    const jsonBytes = new TextEncoder().encode(JSON.stringify(manifest));
    return `<!-- CFW-SIGNED-MANIFEST-V1:${bytesToB64(jsonBytes)} -->`;
  }

  function extractEmbeddedManifestFromText(text) {
    const m = EMBEDDED_MANIFEST_RE.exec(String(text || ''));
    if (!m || !m[1]) return null;
    try {
      const raw = new TextDecoder().decode(b64ToBytes(m[1]));
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  async function sha256Hex(data) {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.subtle) throw new Error('webcrypto_unavailable');
    const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
    const digest = await c.subtle.digest('SHA-256', buf);
    return bytesToHex(new Uint8Array(digest));
  }

  /* ── 纯 JS BigInt RFC 8032 Ed25519 验签兜底（零依赖，老 Android WebView 可用） ──
   * SHA-512 仍走 crypto.subtle.digest（Android 5+/Chrome 37+ 100% 覆盖）。
   * 单次验签目标 <5ms；严格拒绝 S >= L 与不在曲线上的点。 */
  const ED_P = (1n << 255n) - 19n;
  const ED_L = (1n << 252n) + 27742317777372353535851937790883648493n;

  function edMod(a) {
    const p = ED_P;
    a %= p;
    return a < 0n ? a + p : a;
  }
  function edPow(a, e) {
    let r = 1n;
    let b = edMod(a);
    let x = e;
    while (x > 0n) {
      if (x & 1n) r = edMod(r * b);
      b = edMod(b * b);
      x >>= 1n;
    }
    return r;
  }
  const ED_D = edMod(-121665n * edPow(121666n, ED_P - 2n));
  const ED_SQRT_M1 = edPow(2n, (ED_P - 1n) / 4n);

  function edRecoverX(y, sign) {
    const y2 = edMod(y * y);
    const rhs = edMod((y2 - 1n) * edPow(edMod(ED_D * y2 + 1n), ED_P - 2n));
    let x = edPow(rhs, (ED_P + 3n) / 8n);
    if (edMod(x * x) !== rhs) x = edMod(x * ED_SQRT_M1);
    if (edMod(x * x) !== rhs) return null;
    if ((x & 1n) !== (sign ? 1n : 0n)) x = edMod(-x);
    return x;
  }

  const ED_BY = edMod(4n * edPow(5n, ED_P - 2n));
  const ED_BX = edRecoverX(ED_BY, 0n);
  const ED_BASE = [ED_BX, ED_BY, 1n, edMod(ED_BX * ED_BY)]; // 扩展齐次坐标 X,Y,Z,T
  const ED_IDENTITY = [0n, 1n, 1n, 0n];

  function edAdd(a, b) {
    const X1 = a[0], Y1 = a[1], Z1 = a[2], T1 = a[3];
    const X2 = b[0], Y2 = b[1], Z2 = b[2], T2 = b[3];
    const A = edMod((Y1 - X1) * (Y2 - X2));
    const B = edMod((Y1 + X1) * (Y2 + X2));
    const C = edMod(T1 * 2n * ED_D * T2);
    const D = edMod(Z1 * 2n * Z2);
    const E = edMod(B - A);
    const F = edMod(D - C);
    const G = edMod(D + C);
    const H = edMod(B + A);
    return [edMod(E * F), edMod(G * H), edMod(F * G), edMod(E * H)];
  }

  function edDouble(p) {
    const X1 = p[0], Y1 = p[1], Z1 = p[2];
    const A = edMod(X1 * X1);
    const B = edMod(Y1 * Y1);
    const C = edMod(2n * Z1 * Z1);
    const D = edMod(-A); // a = -1
    const E = edMod((X1 + Y1) * (X1 + Y1) - A - B);
    const G = edMod(D + B);
    const F = edMod(G - C);
    const H = edMod(D - B);
    return [edMod(E * F), edMod(G * H), edMod(F * G), edMod(E * H)];
  }

  // 4-bit 定窗标量乘（预计算 1P..15P）：比逐位 double-and-add 少一半点加，单次验签约 4ms。
  function edScalarMult(k, p) {
    const table = new Array(16);
    table[0] = ED_IDENTITY;
    table[1] = p;
    for (let i = 2; i < 16; i++) table[i] = edAdd(table[i - 1], p);
    let bits = 0;
    let kk = k;
    while (kk > 0n) { bits++; kk >>= 1n; }
    let r = ED_IDENTITY;
    let pos = bits - 1;
    let first = true;
    while (pos >= 0) {
      if (!first) { for (let j = 0; j < 4; j++) r = edDouble(r); }
      // 顶部窗口按 4-bit 低边界对齐（可能不足 4 位），其余窗口固定 4 位
      const width = first ? ((bits - 1) % 4) + 1 : 4;
      const lo = pos - width + 1;
      const w = Number((k >> BigInt(lo)) & ((1n << BigInt(width)) - 1n));
      r = edAdd(r, table[w]);
      pos = lo - 1;
      first = false;
    }
    return r;
  }

  function edDecodePoint(bytes32) {
    if (!bytes32 || bytes32.length !== 32) return null;
    let y = 0n;
    for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(bytes32[i]);
    y = edMod(y & ((1n << 255n) - 1n));
    const sign = (bytes32[31] >> 7) & 1;
    const x = edRecoverX(y, sign);
    if (x === null) return null;
    return [x, y, 1n, edMod(x * y)];
  }

  function concatBytesChunks(chunks) {
    let total = 0;
    for (const c of chunks) total += c.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  function littleEndianBigInt(bytes) {
    let v = 0n;
    for (let i = bytes.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i]);
    return v;
  }

  /**
   * 纯 JS RFC 8032 Ed25519 验签：pubKey 32B / msg 任意 / sig = R(32B) || S(32B, little-endian)。
   * 严格拒绝 S >= L、拒绝不在曲线上的 A/R。
   */
  async function verifyEd25519PureJs(pubKey32Bytes, msgBytes, sig64Bytes) {
    try {
      if (!pubKey32Bytes || pubKey32Bytes.length !== 32) return false;
      if (!sig64Bytes || sig64Bytes.length !== 64) return false;
      if (!msgBytes) return false;
      const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
      if (!c || !c.subtle || typeof c.subtle.digest !== 'function') return false;
      const A = edDecodePoint(pubKey32Bytes);
      const R = edDecodePoint(sig64Bytes.subarray(0, 32));
      if (!A || !R) return false;
      const S = littleEndianBigInt(sig64Bytes.subarray(32, 64));
      if (S >= ED_L) return false;
      const digest = new Uint8Array(await c.subtle.digest('SHA-512',
        concatBytesChunks([sig64Bytes.subarray(0, 32), pubKey32Bytes, msgBytes])));
      const k = littleEndianBigInt(digest) % ED_L;
      const left = edScalarMult(S, ED_BASE);
      const right = edAdd(R, edScalarMult(k, A));
      const xEq = edMod(left[0] * right[2]) === edMod(right[0] * left[2]);
      const yEq = edMod(left[1] * right[2]) === edMod(right[1] * left[2]);
      return xEq && yEq;
    } catch {
      return false;
    }
  }

  /**
   * 校验 release-manifest.json 的 Ed25519 签名。
   * 任何验签失败、缺公钥、格式异常一律返回 verified: false（绝不静默放行）。
   */
  async function verifyManifestSignature(manifest, publicKeyOpts = {}) {
    if (!manifest || typeof manifest !== 'object') {
      return { verified: false, reason: 'invalid_manifest' };
    }
    if (manifest.schema !== MANIFEST_SCHEMA) {
      return { verified: false, reason: 'invalid_schema' };
    }
    // 严格确保外部发布清单不含内部第 4 位
    const parsedVer = parseVersion(manifest.version);
    if (!parsedVer || manifest.version !== formatExternalVersion(parsedVer)) {
      return { verified: false, reason: 'invalid_external_version' };
    }
    if (!manifest.signature || typeof manifest.signature !== 'string') {
      return { verified: false, reason: 'missing_signature' };
    }

    const verMod = (typeof globalThis !== 'undefined' && globalThis.CFWVersion) ? globalThis.CFWVersion : null;
    const pubX = String(publicKeyOpts.publicKeyX || (verMod && verMod.releasePublicKeyX) || '').trim();
    const pubSpkiB64 = String(publicKeyOpts.publicKeySpkiB64 || (verMod && verMod.releasePublicKeySpkiB64) || '').trim();
    if (!pubX && !pubSpkiB64) {
      return { verified: false, reason: 'missing_public_key' };
    }

    const payloadBytes = canonicalManifestBytes(manifest);
    const sigBytes = b64ToBytes(manifest.signature);
    if (sigBytes.length !== 64) {
      return { verified: false, reason: 'invalid_signature_length' };
    }

    // 支持外部注入的原生验签回调（如老旧 WebView 交由宿主校验）
    if (typeof publicKeyOpts.verifyEd25519 === 'function') {
      try {
        const ok = await publicKeyOpts.verifyEd25519(payloadBytes, sigBytes, { pubX, pubSpkiB64 });
        return ok ? { verified: true, reason: 'ok' } : { verified: false, reason: 'signature_mismatch' };
      } catch (e) {
        return { verified: false, reason: 'native_verify_error', error: String(e && e.message || e) };
      }
    }

    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.subtle) {
      return { verified: false, reason: 'webcrypto_unavailable' };
    }

    let cryptoKey = null;
    if (pubX) {
      try {
        cryptoKey = await c.subtle.importKey(
          'jwk',
          { kty: 'OKP', crv: 'Ed25519', x: pubX, ext: true },
          { name: 'Ed25519' },
          false,
          ['verify']
        );
      } catch (_) {
        cryptoKey = null;
      }
    }
    if (!cryptoKey && pubSpkiB64) {
      try {
        cryptoKey = await c.subtle.importKey(
          'spki',
          b64ToBytes(pubSpkiB64),
          { name: 'Ed25519' },
          false,
          ['verify']
        );
      } catch (_) {
        cryptoKey = null;
      }
    }
    if (!cryptoKey) {
      // 老 WebView 无 WebCrypto Ed25519：无缝切换纯 JS BigInt RFC 8032 兜底
      let pub = null;
      if (pubX) {
        const b = b64ToBytes(pubX);
        if (b.length === 32) pub = b;
      }
      if (!pub && pubSpkiB64) {
        const spki = b64ToBytes(pubSpkiB64);
        if (spki.length >= 32) pub = spki.subarray(spki.length - 32);
      }
      if (pub) {
        const ok = await verifyEd25519PureJs(pub, payloadBytes, sigBytes);
        return ok
          ? { verified: true, reason: 'ok_pure_js', keyId: manifest.keyId || '' }
          : { verified: false, reason: 'signature_mismatch' };
      }
      return { verified: false, reason: 'ed25519_unsupported' };
    }

    try {
      const ok = await c.subtle.verify('Ed25519', cryptoKey, sigBytes, payloadBytes);
      return ok
        ? { verified: true, reason: 'ok', keyId: manifest.keyId || '' }
        : { verified: false, reason: 'signature_mismatch' };
    } catch (e) {
      return { verified: false, reason: 'verify_failed', error: String(e && e.message || e) };
    }
  }

  /**
   * 通用 Ed25519 载荷验签（WebCrypto 优先，自动无缝降级纯 JS BigInt RFC 8032）。
   * 供服务器身份挑战证明（CFWServerIdentity）与签名清单共用，零重复密码学实现。
   */
  async function verifyEd25519Payload(pubX, sigB64, payloadBytes) {
    const cleanPub = String(pubX || '').trim();
    const cleanSig = String(sigB64 || '').trim();
    if (!cleanPub || !cleanSig) return { verified: false, reason: 'missing_key_or_sig' };
    const pubBytes = b64ToBytes(cleanPub);
    const sigBytes = b64ToBytes(cleanSig);
    if (pubBytes.length !== 32) return { verified: false, reason: 'invalid_public_key_length' };
    if (sigBytes.length !== 64) return { verified: false, reason: 'invalid_signature_length' };
    const msg = payloadBytes instanceof Uint8Array
      ? payloadBytes
      : new TextEncoder().encode(String(payloadBytes || ''));

    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (c && c.subtle) {
      try {
        const key = await c.subtle.importKey(
          'jwk',
          { kty: 'OKP', crv: 'Ed25519', x: cleanPub, ext: true },
          { name: 'Ed25519' },
          false,
          ['verify']
        );
        const ok = await c.subtle.verify('Ed25519', key, sigBytes, msg);
        return ok ? { verified: true, reason: 'ok' } : { verified: false, reason: 'signature_mismatch' };
      } catch (_) {
        // fallback to pure JS
      }
    }
    try {
      const ok = await verifyEd25519PureJs(pubBytes, msg, sigBytes);
      return ok ? { verified: true, reason: 'ok_pure_js' } : { verified: false, reason: 'signature_mismatch' };
    } catch (e) {
      return { verified: false, reason: 'verify_failed', error: String(e && e.message || e) };
    }
  }

  /* ==================== 平台资产匹配与多源拉取 ==================== */

  function isSafeHttpsUrl(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost'));
    } catch (_) {
      return false;
    }
  }

  function normalizeOriginUrl(raw) {
    const s = String(raw || '').trim().replace(/\/+$/, '');
    return isSafeHttpsUrl(s) ? s : '';
  }

  /**
   * 为指定平台挑选安装包资产：
   *  platformKey: 'android-apk' | 'win-setup' | 'win-portable' | 'linux-appimage' | 'linux-deb' | 'mac-dmg' | 'mac-zip'
   */
  function selectPlatformAsset(manifest, platformKey) {
    const assets = manifest && manifest.assets && typeof manifest.assets === 'object' ? manifest.assets : {};
    const fallbacks = platformKey === 'win-setup'
      ? ['win-setup', 'win-portable']
      : platformKey === 'linux-appimage'
        ? ['linux-appimage', 'linux-deb']
        : platformKey === 'mac-dmg'
          ? ['mac-dmg', 'mac-zip']
          : [platformKey];

    for (let i = 0; i < fallbacks.length; i++) {
      const key = fallbacks[i];
      const item = assets[key];
      if (!item || typeof item !== 'object') continue;
      const urls = [];
      if (isSafeHttpsUrl(item.url)) urls.push(item.url);
      if (Array.isArray(item.mirrors)) {
        for (const m of item.mirrors) {
          if (isSafeHttpsUrl(m) && !urls.includes(m)) urls.push(m);
        }
      }
      const sha256 = String(item.sha256 || '').trim().toLowerCase();
      if (urls.length > 0 && /^[0-9a-f]{64}$/.test(sha256)) {
        return {
          key,
          fileName: String(item.fileName || item.name || `chat-for-world-${manifest.version}`),
          size: Number(item.size) || 0,
          sha256,
          url: urls[0],
          urls
        };
      }
    }
    return null;
  }

  function buildSourceList({ serverUrls = [], repo = 'leleou209/chat-for-world', customManifestUrl = '', sourcePreference = 'github-first' } = {}) {
    const sources = [];
    const seen = new Set();
    const push = (id, label, url, kind) => {
      if (!url || seen.has(url) || !isSafeHttpsUrl(url)) return;
      seen.add(url);
      sources.push({ id, label, url, kind });
    };

    const pushCustom = () => {
      if (customManifestUrl) {
        push('custom', 'Custom Mirror', customManifestUrl, 'custom-manifest');
      }
    };

    const pushGithub = () => {
      const cleanRepo = String(repo || 'leleou209/chat-for-world').trim();
      if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
        push(
          'github-release-manifest',
          'GitHub Releases',
          `https://github.com/${cleanRepo}/releases/latest/download/release-manifest.json`,
          'manifest'
        );
        push(
          'github-api',
          'GitHub API',
          `https://api.github.com/repos/${cleanRepo}/releases/latest`,
          'github-api'
        );
      }
    };

    const pushServers = () => {
      for (let i = 0; i < serverUrls.length; i++) {
        const origin = normalizeOriginUrl(serverUrls[i]);
        if (origin) {
          push(`server-${i}`, `Server Mirror (${origin})`, `${origin}/version`, 'server-mirror');
        }
      }
    };

    // 默认 GitHub Releases 优先（避免陈旧或未部署更新的服务器镜像遮蔽官方新版），连不上 GitHub 时自动回退已连服务器 /version。
    if (sourcePreference === 'server-first') {
      pushServers();
      pushCustom();
      pushGithub();
    } else {
      pushCustom();
      pushGithub();
      pushServers();
    }

    return sources;
  }

  /**
   * 隐私优先的双源更新检查：
   *  - 默认绝不自动调用；调用方应在用户手动点击「检查更新」或显式允许连服检查时传入参数。
   *  - 若 `allowNetwork === false`（例如纯本地模式下后台检查），直接零请求返回 `{ ok: true, skipped: true, reason: 'local_privacy_guard' }`。
   *  - 默认优先查询 GitHub Releases 官方源；若 GitHub 不可达或未提供签名清单，自动回退已连服务器 `/version` 镜像（也可通过 `sourcePreference: 'server-first'` 切换服务器优先）。
   *  - 任何签名清单必须通过 Ed25519 验签才会被采信；若仅拿到 GitHub API 未签名 release 摘要，会明确标记 `verified: false, advisoryOnly: true`（仅允许打开网页查看，不允许自动下载安装）。
   */
  async function checkForUpdates(opts = {}) {
    const {
      currentVersion,
      currentProtocol,
      platform = 'win-setup',
      serverUrls = [],
      repo,
      customManifestUrl = '',
      sourcePreference = 'github-first',
      allowNetwork = true,
      fetchJson,
      publicKeyX,
      publicKeySpkiB64,
      verifyEd25519,
      timeoutMs = 8000
    } = opts;

    const verMod = (typeof globalThis !== 'undefined' && globalThis.CFWVersion) ? globalThis.CFWVersion : null;
    const localVer = formatExternalVersion(currentVersion || (verMod && verMod.external) || '0.20');
    const localProto = Number(currentProtocol || (verMod && verMod.protocol) || 2);
    const targetRepo = repo || (verMod && verMod.repo) || 'leleou209/chat-for-world';

    if (!allowNetwork) {
      return {
        ok: true,
        skipped: true,
        reason: 'local_privacy_guard',
        currentVersion: localVer,
        currentProtocol: localProto,
        hasUpdate: false,
        verified: false
      };
    }

    const doFetchJson = typeof fetchJson === 'function'
      ? fetchJson
      : async function defaultFetchJson(url, timeoutOverrideMs) {
          const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
          const budget = Number(timeoutOverrideMs) || timeoutMs;
          const timer = ctrl ? setTimeout(() => ctrl.abort(), budget) : null;
          try {
            const resp = await fetch(url, {
              method: 'GET',
              headers: { Accept: 'application/json' },
              signal: ctrl ? ctrl.signal : undefined
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            return await resp.json();
          } finally {
            if (timer) clearTimeout(timer);
          }
        };

    const sources = buildSourceList({ serverUrls, repo: targetRepo, customManifestUrl, sourcePreference });
    const errors = [];
    let advisoryCandidate = null;

    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      let data;
      try {
        // 国内网 github-first：GitHub Releases 直连易被 release-assets 卡死，
        // 对其施加更敏挢的 4s 上限，快速落到 api.github.com 的隐藏签名块。
        const srcTimeout = (sourcePreference !== 'server-first' && src.kind === 'manifest')
          ? Math.min(timeoutMs, 4000)
          : timeoutMs;
        data = await doFetchJson(src.url, srcTimeout);
      } catch (e) {
        errors.push({ source: src.id, url: src.url, error: String(e && e.message || e) });
        continue;
      }

      // 情形 1：服务端 /version 端点（内含可选官方签名 releaseManifest）
      if (src.kind === 'server-mirror') {
        const manifest = data && data.releaseManifest && typeof data.releaseManifest === 'object'
          ? data.releaseManifest
          : null;
        if (manifest) {
          const sigRes = await verifyManifestSignature(manifest, { publicKeyX, publicKeySpkiB64, verifyEd25519 });
          if (sigRes.verified) {
            const latestVer = formatExternalVersion(manifest.version);
            // 若官方 GitHub API 已发现更高版本，不得让陈旧的服务器镜像清单遮蔽新版
            if (advisoryCandidate && compareExternalVersions(latestVer, advisoryCandidate.latestVersion) < 0) {
              errors.push({ source: src.id, url: src.url, error: `stale_server_manifest:${latestVer}<${advisoryCandidate.latestVersion}` });
              continue;
            }
            const hasUpdate = compareExternalVersions(localVer, latestVer) < 0;
            const asset = selectPlatformAsset(manifest, platform);
            return {
              ok: true,
              source: src.id,
              sourceLabel: src.label,
              verified: true,
              advisoryOnly: false,
              currentVersion: localVer,
              latestVersion: latestVer,
              hasUpdate,
              manifest,
              asset,
              notes: manifest.notes || { 'zh-CN': '', en: '' },
              compatibility: checkCompatibility({ external: localVer, protocol: localProto }, data),
              errors
            };
          }
          errors.push({ source: src.id, url: src.url, error: `manifest_verify_failed:${sigRes.reason}` });
        } else if (data && data.version) {
          // 服务端未缓存签名清单，但有服务自身版本信息；仅在尚未拿到更新的官方版本时作为兜底记录
          const srvVer = formatExternalVersion(data.version);
          if (!advisoryCandidate || compareExternalVersions(advisoryCandidate.latestVersion, srvVer) < 0) {
            advisoryCandidate = {
              source: src.id,
              sourceLabel: src.label,
              latestVersion: srvVer,
              htmlUrl: `https://github.com/${targetRepo}/releases`,
              notes: { 'zh-CN': '', en: '' },
              compatibility: checkCompatibility({ external: localVer, protocol: localProto }, data)
            };
          }
        }
        continue;
      }

      // 情形 2：直接拉取 release-manifest.json（GitHub Releases 或自定义镜像）
      if (src.kind === 'manifest' || src.kind === 'custom-manifest') {
        const sigRes = await verifyManifestSignature(data, { publicKeyX, publicKeySpkiB64, verifyEd25519 });
        if (sigRes.verified) {
          const latestVer = formatExternalVersion(data.version);
          const hasUpdate = compareExternalVersions(localVer, latestVer) < 0;
          const asset = selectPlatformAsset(data, platform);
          return {
            ok: true,
            source: src.id,
            sourceLabel: src.label,
            verified: true,
            advisoryOnly: false,
            currentVersion: localVer,
            latestVersion: latestVer,
            hasUpdate,
            manifest: data,
            asset,
            notes: data.notes || { 'zh-CN': '', en: '' },
            errors
          };
        }
        errors.push({ source: src.id, url: src.url, error: `manifest_verify_failed:${sigRes.reason}` });
        continue;
      }

      // 情形 3：GitHub Releases API（国内网直连可达）：
      //   优先提取正文隐藏注释中携带的 Ed25519 签名清单并执行完整公钥验签；
      //   仅当无嵌入清单或验签失败时，才退化为未验签的版本提示（advisoryOnly: true）。
      if (src.kind === 'github-api' && data && typeof data.tag_name === 'string') {
        const parsed = parseVersion(data.tag_name);
        if (parsed) {
          const latestVer = formatExternalVersion(parsed);
          const embedded = extractEmbeddedManifestFromText(data.body);
          if (embedded) {
            const sigRes = await verifyManifestSignature(embedded, { publicKeyX, publicKeySpkiB64, verifyEd25519 });
            if (sigRes.verified && formatExternalVersion(embedded.version) === latestVer) {
              const hasUpdate = compareExternalVersions(localVer, latestVer) < 0;
              const asset = selectPlatformAsset(embedded, platform);
              return {
                ok: true,
                source: 'github-api-embedded-manifest',
                sourceLabel: 'GitHub API (Ed25519)',
                verified: true,
                advisoryOnly: false,
                currentVersion: localVer,
                latestVersion: latestVer,
                hasUpdate,
                manifest: embedded,
                asset,
                notes: embedded.notes || { 'zh-CN': '', en: '' },
                errors
              };
            }
            errors.push({ source: 'github-api-embedded-manifest', url: src.url, error: `manifest_verify_failed:${sigRes.reason || 'version_mismatch'}` });
          }
          if (!advisoryCandidate || compareExternalVersions(advisoryCandidate.latestVersion, latestVer) <= 0) {
            const cleanBody = String(data.body || '').replace(EMBEDDED_MANIFEST_RE, '').trim();
            advisoryCandidate = {
              source: src.id,
              sourceLabel: src.label,
              latestVersion: latestVer,
              htmlUrl: isSafeHttpsUrl(data.html_url) ? data.html_url : `https://github.com/${targetRepo}/releases`,
              notes: { 'zh-CN': cleanBody, en: cleanBody }
            };
          }
        }
      }
    }

    if (advisoryCandidate) {
      const hasUpdate = compareExternalVersions(localVer, advisoryCandidate.latestVersion) < 0;
      return {
        ok: true,
        source: advisoryCandidate.source,
        sourceLabel: advisoryCandidate.sourceLabel,
        verified: false,
        advisoryOnly: true,
        currentVersion: localVer,
        latestVersion: advisoryCandidate.latestVersion,
        hasUpdate,
        htmlUrl: advisoryCandidate.htmlUrl,
        notes: advisoryCandidate.notes,
        compatibility: advisoryCandidate.compatibility || null,
        errors
      };
    }

    return {
      ok: false,
      verified: false,
      currentVersion: localVer,
      latestVersion: localVer,
      hasUpdate: false,
      error: errors.length ? errors.map(e => `${e.source}: ${e.error}`).join('; ') : 'no_update_sources',
      errors
    };
  }

  return Object.freeze({
    SIGN_DOMAIN,
    MANIFEST_SCHEMA,
    parseVersion,
    formatExternalVersion,
    formatInternalVersion,
    formatSemver,
    computeVersionCode,
    compareExternalVersions,
    compareInternalVersions,
    checkCompatibility,
    canonicalManifestBytes,
    verifyManifestSignature,
    verifyEd25519Payload,
    verifyEd25519PureJs,
    encodeEmbeddedManifestTag,
    extractEmbeddedManifestFromText,
    sha256Hex,
    selectPlatformAsset,
    buildSourceList,
    checkForUpdates
  });
});
