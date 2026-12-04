/* ml-kem-768.js — chat for world 零依赖 NIST FIPS 203 ML-KEM-768 + 混合后量子密钥合并（UMD）
   规范依据：NIST FIPS 203 (Final, Aug 2024) ML-KEM-768 (k=3, n=256, q=3329, eta1=2, eta2=2, du=10, dv=4)
   特性：
   - 零外部依赖、零 node:* 导入：浏览器/老 Android WebView / Electron / Cloudflare Workers / Node 22 全同构。
   - 内置标准 Keccak-f[1600]（SHA3-256 / SHA3-512 / SHAKE128 / SHAKE256）32位无 BigInt 实现，单次封装/解封装仅数毫秒。
   - 严格执行 FIPS 203 §7.2 公钥模数检查、§7.3 私钥哈希校验、恒定时间密文比对与隐式拒绝（Implicit Rejection）。
   - 提供 combineHybridSecret(x25519Shared, mlkemShared) 用于 X25519 + ML-KEM-768 混合密钥派生（任意一方未被攻破即保持安全）。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWMLKEM768 = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const Q = 3329;
  const N = 256;
  const K = 3;
  const EK_BYTES = 1184;
  const DK_BYTES = 2400;
  const CT_BYTES = 1088;
  const SS_BYTES = 32;
  const INV_128_MOD_Q = 3303; // 128^-1 mod 3329

  /* ===================== 1. 标准 Keccak-f[1600] (SHA-3 / SHAKE) ===================== */
  const RC_LO = new Uint32Array([
    0x00000001, 0x00008082, 0x0000808a, 0x80008000, 0x0000808b, 0x80000001,
    0x80008081, 0x00008009, 0x0000008a, 0x00000088, 0x80008009, 0x8000000a,
    0x8000808b, 0x0000008b, 0x00008089, 0x00008003, 0x00008002, 0x00000080,
    0x0000800a, 0x8000000a, 0x80008081, 0x00008080, 0x80000001, 0x80008008
  ]);
  const RC_HI = new Uint32Array([
    0x00000000, 0x00000000, 0x80000000, 0x80000000, 0x00000000, 0x00000000,
    0x80000000, 0x80000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x00000000, 0x80000000, 0x80000000, 0x80000000, 0x80000000, 0x80000000,
    0x00000000, 0x80000000, 0x80000000, 0x80000000, 0x00000000, 0x80000000
  ]);
  const ROTC = [
    1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
    27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44
  ];
  const PILN = [
    10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
    15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1
  ];

  function keccakF1600(s) {
    const bcLo = new Uint32Array(5);
    const bcHi = new Uint32Array(5);
    for (let r = 0; r < 24; r++) {
      // Theta
      for (let i = 0; i < 5; i++) {
        bcLo[i] = s[2 * i] ^ s[2 * (i + 5)] ^ s[2 * (i + 10)] ^ s[2 * (i + 15)] ^ s[2 * (i + 20)];
        bcHi[i] = s[2 * i + 1] ^ s[2 * (i + 5) + 1] ^ s[2 * (i + 10) + 1] ^ s[2 * (i + 15) + 1] ^ s[2 * (i + 20) + 1];
      }
      for (let i = 0; i < 5; i++) {
        const p = (i + 4) % 5;
        const n = (i + 1) % 5;
        const tLo = bcLo[p] ^ ((bcLo[n] << 1) | (bcHi[n] >>> 31));
        const tHi = bcHi[p] ^ ((bcHi[n] << 1) | (bcLo[n] >>> 31));
        for (let j = 0; j < 25; j += 5) {
          s[2 * (j + i)] ^= tLo;
          s[2 * (j + i) + 1] ^= tHi;
        }
      }
      // Rho & Pi
      let curLo = s[2];
      let curHi = s[3];
      for (let i = 0; i < 24; i++) {
        const j = PILN[i];
        const tmpLo = s[2 * j];
        const tmpHi = s[2 * j + 1];
        const rot = ROTC[i];
        if (rot < 32) {
          s[2 * j] = (curLo << rot) | (curHi >>> (32 - rot));
          s[2 * j + 1] = (curHi << rot) | (curLo >>> (32 - rot));
        } else {
          const r2 = rot - 32;
          s[2 * j] = (curHi << r2) | (curLo >>> (32 - r2));
          s[2 * j + 1] = (curLo << r2) | (curHi >>> (32 - r2));
        }
        curLo = tmpLo;
        curHi = tmpHi;
      }
      // Chi
      for (let j = 0; j < 25; j += 5) {
        for (let i = 0; i < 5; i++) {
          bcLo[i] = s[2 * (j + i)];
          bcHi[i] = s[2 * (j + i) + 1];
        }
        for (let i = 0; i < 5; i++) {
          const n1 = (i + 1) % 5;
          const n2 = (i + 2) % 5;
          s[2 * (j + i)] ^= (~bcLo[n1]) & bcLo[n2];
          s[2 * (j + i) + 1] ^= (~bcHi[n1]) & bcHi[n2];
        }
      }
      // Iota
      s[0] ^= RC_LO[r];
      s[1] ^= RC_HI[r];
    }
  }

  function keccakSponge(rate, domain, input, outLen) {
    const s = new Uint32Array(50);
    const bytes = new Uint8Array(s.buffer);
    let pos = 0;
    for (let i = 0; i < input.length; i++) {
      bytes[pos++] ^= input[i];
      if (pos === rate) {
        keccakF1600(s);
        pos = 0;
      }
    }
    bytes[pos] ^= domain;
    bytes[rate - 1] ^= 0x80;
    keccakF1600(s);

    const out = new Uint8Array(outLen);
    let outPos = 0;
    while (outPos < outLen) {
      const take = Math.min(rate, outLen - outPos);
      out.set(bytes.subarray(0, take), outPos);
      outPos += take;
      if (outPos < outLen) keccakF1600(s);
    }
    return out;
  }

  function createShake128Xof(seed) {
    const rate = 168;
    const s = new Uint32Array(50);
    const bytes = new Uint8Array(s.buffer);
    let pos = 0;
    for (let i = 0; i < seed.length; i++) {
      bytes[pos++] ^= seed[i];
      if (pos === rate) {
        keccakF1600(s);
        pos = 0;
      }
    }
    bytes[pos] ^= 0x1f;
    bytes[rate - 1] ^= 0x80;
    keccakF1600(s);
    let squeezePos = 0;
    return {
      nextByte: function () {
        if (squeezePos === rate) {
          keccakF1600(s);
          squeezePos = 0;
        }
        return bytes[squeezePos++];
      }
    };
  }

  function sha3_256(input) { return keccakSponge(136, 0x06, input, 32); }
  function sha3_512(input) { return keccakSponge(72, 0x06, input, 64); }
  function shake128(input, outLen) { return keccakSponge(168, 0x1f, input, outLen); }
  function shake256(input, outLen) { return keccakSponge(136, 0x1f, input, outLen); }

  function concatBytes() {
    let total = 0;
    for (let i = 0; i < arguments.length; i++) total += arguments[i].length;
    const out = new Uint8Array(total);
    let off = 0;
    for (let i = 0; i < arguments.length; i++) {
      out.set(arguments[i], off);
      off += arguments[i].length;
    }
    return out;
  }

  function randomBytes(len) {
    const out = new Uint8Array(len);
    const c = typeof globalThis !== 'undefined' && globalThis.crypto;
    if (c && typeof c.getRandomValues === 'function') {
      c.getRandomValues(out);
      return out;
    }
    throw new Error('缺少加密级随机数生成器 (crypto.getRandomValues)');
  }

  /* ===================== 2. FIPS 203 NTT 预计算表与多项式算术 ===================== */
  function bitRev7(v) {
    let r = 0;
    for (let i = 0; i < 7; i++) {
      r = (r << 1) | ((v >>> i) & 1);
    }
    return r;
  }

  function modPow(base, exp, mod) {
    let res = 1;
    let b = base % mod;
    let e = exp;
    while (e > 0) {
      if (e & 1) res = (res * b) % mod;
      b = (b * b) % mod;
      e >>>= 1;
    }
    return res;
  }

  const ZETAS = new Int16Array(128);
  const GAMMAS = new Int16Array(128);
  for (let i = 0; i < 128; i++) {
    const br = bitRev7(i);
    ZETAS[i] = modPow(17, br, Q);
    GAMMAS[i] = modPow(17, 2 * br + 1, Q);
  }

  function ntt(src) {
    const f = new Int16Array(src);
    let i = 1;
    for (let len = 128; len >= 2; len >>= 1) {
      for (let start = 0; start < N; start += len * 2) {
        const zeta = ZETAS[i++];
        for (let j = start; j < start + len; j++) {
          const t = (zeta * f[j + len]) % Q;
          let hi = f[j] - t;
          if (hi < 0) hi += Q;
          let lo = f[j] + t;
          if (lo >= Q) lo -= Q;
          f[j + len] = hi;
          f[j] = lo;
        }
      }
    }
    return f;
  }

  function invNtt(src) {
    const f = new Int16Array(src);
    let i = 127;
    for (let len = 2; len <= 128; len <<= 1) {
      for (let start = 0; start < N; start += len * 2) {
        const zeta = ZETAS[i--];
        for (let j = start; j < start + len; j++) {
          const t = f[j];
          let sum = t + f[j + len];
          if (sum >= Q) sum -= Q;
          let diff = f[j + len] - t;
          if (diff < 0) diff += Q;
          f[j] = sum;
          f[j + len] = (zeta * diff) % Q;
        }
      }
    }
    for (let j = 0; j < N; j++) {
      f[j] = (f[j] * INV_128_MOD_Q) % Q;
    }
    return f;
  }

  function multiplyNtts(a, b) {
    const c = new Int16Array(N);
    for (let i = 0; i < 128; i++) {
      const idx = i * 2;
      const a0 = a[idx], a1 = a[idx + 1];
      const b0 = b[idx], b1 = b[idx + 1];
      const prod11 = (a1 * b1) % Q;
      c[idx] = (a0 * b0 + prod11 * GAMMAS[i]) % Q;
      c[idx + 1] = (a0 * b1 + a1 * b0) % Q;
    }
    return c;
  }

  function polyAdd(a, b) {
    const out = new Int16Array(N);
    for (let i = 0; i < N; i++) {
      let v = a[i] + b[i];
      if (v >= Q) v -= Q;
      out[i] = v;
    }
    return out;
  }

  function polySub(a, b) {
    const out = new Int16Array(N);
    for (let i = 0; i < N; i++) {
      let v = a[i] - b[i];
      if (v < 0) v += Q;
      out[i] = v;
    }
    return out;
  }

  /* ===================== 3. FIPS 203 采样、压缩与编解码 ===================== */
  function sampleNtt(rho, jByte, iByte) {
    const seed = new Uint8Array(34);
    seed.set(rho, 0);
    seed[32] = jByte & 0xff;
    seed[33] = iByte & 0xff;
    const xof = createShake128Xof(seed);
    const a = new Int16Array(N);
    let count = 0;
    while (count < N) {
      const b0 = xof.nextByte();
      const b1 = xof.nextByte();
      const b2 = xof.nextByte();
      const d1 = b0 + ((b1 & 0x0f) << 8);
      const d2 = (b1 >>> 4) + (b2 << 4);
      if (d1 < Q) a[count++] = d1;
      if (d2 < Q && count < N) a[count++] = d2;
    }
    return a;
  }

  function prf2(sigma, nonce) {
    const input = new Uint8Array(33);
    input.set(sigma, 0);
    input[32] = nonce & 0xff;
    return shake256(input, 128); // 64 * eta(=2) = 128 bytes
  }

  function samplePolyCbd2(bytes) {
    const f = new Int16Array(N);
    for (let i = 0; i < 128; i++) {
      const b = bytes[i];
      const x0 = (b & 1) + ((b >>> 1) & 1);
      const y0 = ((b >>> 2) & 1) + ((b >>> 3) & 1);
      let c0 = x0 - y0;
      if (c0 < 0) c0 += Q;
      f[2 * i] = c0;

      const x1 = ((b >>> 4) & 1) + ((b >>> 5) & 1);
      const y1 = ((b >>> 6) & 1) + ((b >>> 7) & 1);
      let c1 = x1 - y1;
      if (c1 < 0) c1 += Q;
      f[2 * i + 1] = c1;
    }
    return f;
  }

  function compressCoeff(x, d) {
    const mask = (1 << d) - 1;
    return Math.floor((x * (1 << d) + 1664) / Q) & mask;
  }

  function decompressCoeff(y, d) {
    return (y * Q + (1 << (d - 1))) >>> d;
  }

  function byteEncode(coeffs, d) {
    const out = new Uint8Array(32 * d);
    let bitPos = 0;
    for (let i = 0; i < N; i++) {
      let v = coeffs[i];
      for (let j = 0; j < d; j++) {
        if ((v >>> j) & 1) {
          out[bitPos >>> 3] |= 1 << (bitPos & 7);
        }
        bitPos++;
      }
    }
    return out;
  }

  function byteDecode(bytes, d, checkModQ) {
    const out = new Int16Array(N);
    let bitPos = 0;
    for (let i = 0; i < N; i++) {
      let v = 0;
      for (let j = 0; j < d; j++) {
        const bit = (bytes[bitPos >>> 3] >>> (bitPos & 7)) & 1;
        v |= bit << j;
        bitPos++;
      }
      if (checkModQ && v >= Q) {
        throw new Error('ML-KEM-768 密钥系数超出模数 q=3329 合法范围');
      }
      out[i] = d === 12 ? (v % Q) : v;
    }
    return out;
  }

  /* ===================== 4. K-PKE & ML-KEM-768 核心算法 ===================== */
  function kpkeKeyGen(dSeed) {
    // FIPS 203 Algorithm 13: (rho, sigma) = G(d || k)
    const gIn = new Uint8Array(33);
    gIn.set(dSeed, 0);
    gIn[32] = K;
    const g = sha3_512(gIn);
    const rho = g.subarray(0, 32);
    const sigma = g.subarray(32, 64);

    let nonce = 0;
    const sHat = new Array(K);
    const eHat = new Array(K);
    for (let i = 0; i < K; i++) sHat[i] = ntt(samplePolyCbd2(prf2(sigma, nonce++)));
    for (let i = 0; i < K; i++) eHat[i] = ntt(samplePolyCbd2(prf2(sigma, nonce++)));

    const tHat = new Array(K);
    for (let i = 0; i < K; i++) {
      let acc = new Int16Array(N);
      for (let j = 0; j < K; j++) {
        const aij = sampleNtt(rho, j, i);
        acc = polyAdd(acc, multiplyNtts(aij, sHat[j]));
      }
      tHat[i] = polyAdd(acc, eHat[i]);
    }

    const ek = new Uint8Array(EK_BYTES);
    const dk = new Uint8Array(384 * K);
    for (let i = 0; i < K; i++) {
      ek.set(byteEncode(tHat[i], 12), i * 384);
      dk.set(byteEncode(sHat[i], 12), i * 384);
    }
    ek.set(rho, 384 * K);
    return { ek, dk };
  }

  function kpkeEncrypt(ek, m, rSeed) {
    const tHat = new Array(K);
    for (let i = 0; i < K; i++) {
      tHat[i] = byteDecode(ek.subarray(i * 384, (i + 1) * 384), 12, true);
    }
    const rho = ek.subarray(384 * K, EK_BYTES);

    let nonce = 0;
    const yHat = new Array(K);
    const e1 = new Array(K);
    for (let i = 0; i < K; i++) yHat[i] = ntt(samplePolyCbd2(prf2(rSeed, nonce++)));
    for (let i = 0; i < K; i++) e1[i] = samplePolyCbd2(prf2(rSeed, nonce++));
    const e2 = samplePolyCbd2(prf2(rSeed, nonce++));

    const ct = new Uint8Array(CT_BYTES);
    for (let i = 0; i < K; i++) {
      let acc = new Int16Array(N);
      for (let j = 0; j < K; j++) {
        // A^T[i][j] = A[j][i] = SampleNTT(rho || i || j)
        const aTij = sampleNtt(rho, i, j);
        acc = polyAdd(acc, multiplyNtts(aTij, yHat[j]));
      }
      const ui = polyAdd(invNtt(acc), e1[i]);
      const compU = new Int16Array(N);
      for (let p = 0; p < N; p++) compU[p] = compressCoeff(ui[p], 10);
      ct.set(byteEncode(compU, 10), i * 320);
    }

    let vAcc = new Int16Array(N);
    for (let i = 0; i < K; i++) {
      vAcc = polyAdd(vAcc, multiplyNtts(tHat[i], yHat[i]));
    }
    const muBits = byteDecode(m, 1, false);
    const mu = new Int16Array(N);
    for (let p = 0; p < N; p++) mu[p] = decompressCoeff(muBits[p], 1);
    const v = polyAdd(polyAdd(invNtt(vAcc), e2), mu);
    const compV = new Int16Array(N);
    for (let p = 0; p < N; p++) compV[p] = compressCoeff(v[p], 4);
    ct.set(byteEncode(compV, 4), 320 * K);
    return ct;
  }

  function kpkeDecrypt(dkPke, ct) {
    const sHat = new Array(K);
    const uHat = new Array(K);
    for (let i = 0; i < K; i++) {
      sHat[i] = byteDecode(dkPke.subarray(i * 384, (i + 1) * 384), 12, false);
      const decU = byteDecode(ct.subarray(i * 320, (i + 1) * 320), 10, false);
      const u = new Int16Array(N);
      for (let p = 0; p < N; p++) u[p] = decompressCoeff(decU[p], 10);
      uHat[i] = ntt(u);
    }
    const decV = byteDecode(ct.subarray(320 * K, CT_BYTES), 4, false);
    const v = new Int16Array(N);
    for (let p = 0; p < N; p++) v[p] = decompressCoeff(decV[p], 4);

    let acc = new Int16Array(N);
    for (let i = 0; i < K; i++) {
      acc = polyAdd(acc, multiplyNtts(sHat[i], uHat[i]));
    }
    const w = polySub(v, invNtt(acc));
    const mBits = new Int16Array(N);
    for (let p = 0; p < N; p++) mBits[p] = compressCoeff(w[p], 1);
    return byteEncode(mBits, 1);
  }

  function keygenInternal(dSeed, zSeed) {
    if (!(dSeed instanceof Uint8Array) || dSeed.length !== 32) throw new Error('dSeed must be 32 bytes');
    if (!(zSeed instanceof Uint8Array) || zSeed.length !== 32) throw new Error('zSeed must be 32 bytes');
    const kpke = kpkeKeyGen(dSeed);
    const hEk = sha3_256(kpke.ek);
    const dk = new Uint8Array(DK_BYTES);
    dk.set(kpke.dk, 0);
    dk.set(kpke.ek, 1152);
    dk.set(hEk, 2336);
    dk.set(zSeed, 2368);
    return { ek: kpke.ek, dk };
  }

  function validateEk(ek) {
    if (!(ek instanceof Uint8Array) || ek.length !== EK_BYTES) {
      throw new Error('ML-KEM-768 公钥长度无效（需 1184 字节）');
    }
    for (let i = 0; i < K; i++) {
      byteDecode(ek.subarray(i * 384, (i + 1) * 384), 12, true);
    }
    return true;
  }

  function encapsInternal(ek, mSeed) {
    validateEk(ek);
    if (!(mSeed instanceof Uint8Array) || mSeed.length !== 32) throw new Error('mSeed must be 32 bytes');
    const hEk = sha3_256(ek);
    const kr = sha3_512(concatBytes(mSeed, hEk));
    const ss = kr.slice(0, 32);
    const r = kr.subarray(32, 64);
    const ct = kpkeEncrypt(ek, mSeed, r);
    return { ct, ss };
  }

  function decapsInternal(dk, ct) {
    if (!(dk instanceof Uint8Array) || dk.length !== DK_BYTES) {
      throw new Error('ML-KEM-768 私钥长度无效（需 2400 字节）');
    }
    if (!(ct instanceof Uint8Array) || ct.length !== CT_BYTES) {
      throw new Error('ML-KEM-768 密文长度无效（需 1088 字节）');
    }
    const dkPke = dk.subarray(0, 1152);
    const ekPke = dk.subarray(1152, 2336);
    const h = dk.subarray(2336, 2368);
    const z = dk.subarray(2368, 2400);

    // FIPS 203 §7.3 私钥完整性校验：H(ek_pke) 必须等于 dk 中存储的 h
    const hCalc = sha3_256(ekPke);
    let hDiff = 0;
    for (let i = 0; i < 32; i++) hDiff |= hCalc[i] ^ h[i];
    if (hDiff !== 0) throw new Error('ML-KEM-768 私钥哈希校验失败');

    const mPrime = kpkeDecrypt(dkPke, ct);
    const krPrime = sha3_512(concatBytes(mPrime, h));
    const kPrime = krPrime.subarray(0, 32);
    const rPrime = krPrime.subarray(32, 64);
    const kBar = shake256(concatBytes(z, ct), 32);
    const cPrime = kpkeEncrypt(ekPke, mPrime, rPrime);

    // 恒定时间密文比对 + 隐式拒绝（不泄露失败时序）
    let diff = 0;
    for (let i = 0; i < CT_BYTES; i++) diff |= ct[i] ^ cPrime[i];
    const mask = ((diff | (-diff)) >> 31) & 0xff; // diff===0 -> 0x00; diff!==0 -> 0xff
    const out = new Uint8Array(SS_BYTES);
    for (let i = 0; i < SS_BYTES; i++) {
      out[i] = (kPrime[i] & ~mask) | (kBar[i] & mask);
    }
    return out;
  }

  function keygen() {
    return keygenInternal(randomBytes(32), randomBytes(32));
  }

  function encaps(ek) {
    return encapsInternal(ek, randomBytes(32));
  }

  function decaps(dk, ct) {
    return decapsInternal(dk, ct);
  }

  /* ===================== 5. Base64URL 与混合后量子密钥合并 ===================== */
  function bytesToB64url(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength)
        .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    let bin = '';
    for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlToBytes(str) {
    const clean = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return new Uint8Array(Buffer.from(padded, 'base64'));
    }
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isValidEkB64(str) {
    if (typeof str !== 'string' || str.length < 1500 || str.length > 1700) return false;
    try {
      const raw = b64urlToBytes(str);
      return validateEk(raw);
    } catch (e) {
      return false;
    }
  }

  // 域分离混合密钥合并器：SHA3-256("cfw-hybrid-x25519-mlkem768-v2:" || ss_x25519(32B) || ss_mlkem(32B)) -> 32B AES-256 Key
  const HYBRID_DOMAIN = new Uint8Array([
    99, 102, 119, 45, 104, 121, 98, 114, 105, 100, 45,
    120, 50, 53, 53, 49, 57, 45, 109, 108, 107, 101, 109, 55, 54, 56, 45, 118, 50, 58
  ]);

  function combineHybridSecret(x25519SharedBytes, mlkemSharedBytes) {
    const x = x25519SharedBytes instanceof Uint8Array ? x25519SharedBytes : new Uint8Array(x25519SharedBytes);
    const p = mlkemSharedBytes instanceof Uint8Array ? mlkemSharedBytes : new Uint8Array(mlkemSharedBytes);
    if (x.length !== 32 || p.length !== 32) {
      throw new Error('混合密钥合并需要两个 32 字节共享秘密');
    }
    return sha3_256(concatBytes(HYBRID_DOMAIN, x, p));
  }

  return {
    ALGORITHM: 'ML-KEM-768',
    HYBRID_SUITE: 'X25519+ML-KEM-768',
    EK_BYTES: EK_BYTES,
    DK_BYTES: DK_BYTES,
    CT_BYTES: CT_BYTES,
    SS_BYTES: SS_BYTES,
    sha3_256: sha3_256,
    sha3_512: sha3_512,
    shake128: shake128,
    shake256: shake256,
    validateEk: validateEk,
    isValidEkB64: isValidEkB64,
    keygenInternal: keygenInternal,
    encapsInternal: encapsInternal,
    decapsInternal: decapsInternal,
    keygen: keygen,
    encaps: encaps,
    decaps: decaps,
    bytesToB64url: bytesToB64url,
    b64urlToBytes: b64urlToBytes,
    combineHybridSecret: combineHybridSecret
  };
});
