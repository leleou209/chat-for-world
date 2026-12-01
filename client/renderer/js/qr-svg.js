// chat for world · 双端共享纯 JS ISO/IEC 18004 二维码编码与 SVG 渲染器
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWQrSvg) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；完整实现 Byte 模式 V1-V12、GF(256) Reed-Solomon、BCH 格式/版本信息与 8 掩码惩罚评分。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWQrSvg = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_VERSION = 12;

  // Alignment pattern center coordinates for Versions 1..12 (ISO/IEC 18004 Annex E Table E.1)
  const ALIGNMENT_COORDS = [
    null,
    [],             // V1
    [6, 18],        // V2
    [6, 22],        // V3
    [6, 26],        // V4
    [6, 30],        // V5
    [6, 34],        // V6
    [6, 22, 38],    // V7
    [6, 24, 42],    // V8
    [6, 26, 46],    // V9
    [6, 28, 50],    // V10
    [6, 30, 54],    // V11
    [6, 32, 58]     // V12
  ];

  // Total codewords per version V1..V12 (ISO/IEC 18004 Table 9)
  const TOTAL_CODEWORDS = [
    0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466
  ];

  // Error Correction Codewords per block (ISO/IEC 18004 Table 9)
  const ECC_CODEWORDS_PER_BLOCK = {
    L: [0,  7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24],
    M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22],
    Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26],
    H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28]
  };

  // Number of Error Correction Blocks (ISO/IEC 18004 Table 9)
  const NUM_ECC_BLOCKS = {
    L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4,  4,  4],
    M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5,  5,  8],
    Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8,  8, 10],
    H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11]
  };

  // Format info 2-bit EC level indicators (ISO/IEC 18004 Table 12)
  const ECC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  /* ==================== GF(256) Reed-Solomon (primitive poly 0x11D) ==================== */
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (function initGaloisField() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  const rsGeneratorCache = new Map();
  function rsGeneratorPoly(degree) {
    if (rsGeneratorCache.has(degree)) return rsGeneratorCache.get(degree);
    let poly = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      const next = new Uint8Array(poly.length + 1);
      const rootVal = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], rootVal);
      }
      poly = next;
    }
    rsGeneratorCache.set(degree, poly);
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
      rem[ecLen - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecLen; j++) {
          rem[j] ^= gfMul(gen[j + 1], factor);
        }
      }
    }
    return rem;
  }

  /* ==================== UTF-8 & Bit Buffer ==================== */
  function encodeUtf8(text) {
    const str = String(text == null ? '' : text);
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(str);
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F));
      } else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        const cp = 0x10000 + (((c & 0x3FF) << 10) | (c2 & 0x3FF));
        out.push(
          0xF0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3F),
          0x80 | ((cp >> 6) & 0x3F),
          0x80 | (cp & 0x3F)
        );
      } else {
        out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F));
      }
    }
    return new Uint8Array(out);
  }

  function normalizeEcc(ecc) {
    const key = String(ecc || 'M').trim().toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(ECC_FORMAT_BITS, key)) {
      throw new Error('Unsupported QR ECC level: ' + ecc + ' (expected L, M, Q, or H)');
    }
    return key;
  }

  function getDataCodewordCount(version, ecc) {
    return TOTAL_CODEWORDS[version] - ECC_CODEWORDS_PER_BLOCK[ecc][version] * NUM_ECC_BLOCKS[ecc][version];
  }

  function selectVersion(byteLen, ecc) {
    for (let v = 1; v <= MAX_VERSION; v++) {
      const countBits = v <= 9 ? 8 : 16;
      const neededBits = 4 + countBits + byteLen * 8;
      const capBits = getDataCodewordCount(v, ecc) * 8;
      if (neededBits <= capBits) return v;
    }
    throw new Error(
      'QR text too long (' + byteLen + ' UTF-8 bytes) for ECC ' + ecc + ' (max version V' + MAX_VERSION + ')'
    );
  }

  function buildDataCodewords(bytes, version, ecc) {
    const dataCodewords = getDataCodewordCount(version, ecc);
    const capBits = dataCodewords * 8;
    const countBits = version <= 9 ? 8 : 16;

    const bits = [];
    function pushBits(val, len) {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    }

    // Mode indicator: Byte mode (0100)
    pushBits(0b0100, 4);
    // Character count indicator
    pushBits(bytes.length, countBits);
    // Data bytes
    for (let i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }
    // Terminator (up to 4 zero bits)
    const termLen = Math.min(4, capBits - bits.length);
    pushBits(0, termLen);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);

    const out = new Uint8Array(dataCodewords);
    const byteCount = bits.length / 8;
    for (let i = 0; i < byteCount; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      out[i] = b;
    }

    // Pad codewords alternating 0xEC, 0x11
    let padToggle = 0;
    for (let i = byteCount; i < dataCodewords; i++) {
      out[i] = padToggle === 0 ? 0xEC : 0x11;
      padToggle ^= 1;
    }
    return out;
  }

  function addEccAndInterleave(dataBytes, version, ecc) {
    const numBlocks = NUM_ECC_BLOCKS[ecc][version];
    const ecPerBlock = ECC_CODEWORDS_PER_BLOCK[ecc][version];
    const totalCodewords = TOTAL_CODEWORDS[version];
    const totalData = dataBytes.length;

    const shortDataLen = Math.floor(totalData / numBlocks);
    const numLongBlocks = totalData % numBlocks;
    const numShortBlocks = numBlocks - numLongBlocks;

    const dataBlocks = [];
    const eccBlocks = [];
    let offset = 0;
    for (let b = 0; b < numBlocks; b++) {
      const len = b < numShortBlocks ? shortDataLen : shortDataLen + 1;
      const block = dataBytes.subarray(offset, offset + len);
      offset += len;
      dataBlocks.push(block);
      eccBlocks.push(rsComputeRemainder(block, ecPerBlock));
    }

    const result = new Uint8Array(totalCodewords);
    let idx = 0;
    const maxDataLen = numLongBlocks > 0 ? shortDataLen + 1 : shortDataLen;
    for (let i = 0; i < maxDataLen; i++) {
      for (let b = 0; b < numBlocks; b++) {
        if (i < dataBlocks[b].length) {
          result[idx++] = dataBlocks[b][i];
        }
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < numBlocks; b++) {
        result[idx++] = eccBlocks[b][i];
      }
    }
    return result;
  }

  /* ==================== BCH(15,5) Format & BCH(18,6) Version Info ==================== */
  function computeFormatBits(ecc, maskPattern) {
    const data = (ECC_FORMAT_BITS[ecc] << 3) | (maskPattern & 7);
    let rem = data << 10;
    for (let i = 4; i >= 0; i--) {
      if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    for (let i = 5; i >= 0; i--) {
      if (rem & (1 << (i + 12))) rem ^= 0x1F25 << i;
    }
    return (version << 12) | rem;
  }

  /* ==================== Matrix Construction & Masking ==================== */
  function drawFunctionPatterns(version) {
    const size = 17 + 4 * version;
    const modules = new Uint8Array(size * size);
    const isFunction = new Uint8Array(size * size);

    function setFn(r, c, dark) {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      const idx = r * size + c;
      modules[idx] = dark ? 1 : 0;
      isFunction[idx] = 1;
    }

    // 1. Finder patterns (7x7) + 1-module white separators
    const finderOrigins = [
      [0, 0],
      [0, size - 7],
      [size - 7, 0]
    ];
    for (let f = 0; f < finderOrigins.length; f++) {
      const r0 = finderOrigins[f][0];
      const c0 = finderOrigins[f][1];
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const dark = inBox && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFn(r, c, dark);
        }
      }
    }

    // 2. Timing patterns (row 6 and col 6)
    for (let i = 8; i < size - 8; i++) {
      setFn(6, i, i % 2 === 0);
      setFn(i, 6, i % 2 === 0);
    }

    // 3. Alignment patterns (V2+)
    const coords = ALIGNMENT_COORDS[version];
    for (let i = 0; i < coords.length; i++) {
      for (let j = 0; j < coords.length; j++) {
        const cr = coords[i];
        const cc = coords[j];
        if (
          (i === 0 && j === 0) ||
          (i === 0 && j === coords.length - 1) ||
          (i === coords.length - 1 && j === 0)
        ) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFn(cr + dr, cc + dc, dist !== 1);
          }
        }
      }
    }

    // 4. Dark module (4*V + 9, 8) === (size - 8, 8)
    setFn(size - 8, 8, true);

    // 5. Reserve format information modules (written per mask later)
    for (let i = 0; i <= 5; i++) {
      setFn(i, 8, false);
      setFn(8, i, false);
    }
    setFn(7, 8, false);
    setFn(8, 8, false);
    setFn(8, 7, false);
    for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, false);
    for (let i = 0; i < 7; i++) setFn(size - 1 - i, 8, false);

    // 6. Version information (V7+)
    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let bitIdx = 0; bitIdx < 18; bitIdx++) {
        const dark = ((vBits >>> bitIdx) & 1) === 1;
        const a = size - 11 + (bitIdx % 3);
        const b = Math.floor(bitIdx / 3);
        setFn(b, a, dark); // top-right
        setFn(a, b, dark); // bottom-left
      }
    }

    return { size, modules, isFunction };
  }

  function placeCodewords(size, modules, isFunction, allCodewords) {
    let bitIdx = 0;
    const totalBits = allCodewords.length * 8;
    let upward = true;

    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // skip vertical timing column
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const idx = r * size + c;
          if (!isFunction[idx]) {
            let dark = 0;
            if (bitIdx < totalBits) {
              dark = (allCodewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            modules[idx] = dark;
          }
        }
      }
      upward = !upward;
    }
  }

  function writeFormatInfo(size, modules, ecc, maskPattern) {
    const bits = computeFormatBits(ecc, maskPattern);

    // First copy around top-left finder
    for (let i = 0; i <= 5; i++) modules[i * size + 8] = (bits >>> i) & 1;
    modules[7 * size + 8] = (bits >>> 6) & 1;
    modules[8 * size + 8] = (bits >>> 7) & 1;
    modules[8 * size + 7] = (bits >>> 8) & 1;
    for (let i = 9; i < 15; i++) modules[8 * size + (14 - i)] = (bits >>> i) & 1;

    // Second copy along top-right & bottom-left
    for (let i = 0; i < 8; i++) modules[8 * size + (size - 1 - i)] = (bits >>> i) & 1;
    for (let i = 8; i < 15; i++) modules[(size - 15 + i) * size + 8] = (bits >>> i) & 1;

    // Ensure dark module stays dark
    modules[(size - 8) * size + 8] = 1;
  }

  function maskBit(maskPattern, r, c) {
    switch (maskPattern) {
      case 0: return ((r + c) & 1) === 0;
      case 1: return (r & 1) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return (((r >>> 1) + Math.floor(c / 3)) & 1) === 0;
      case 5: return (((r * c) & 1) + ((r * c) % 3)) === 0;
      case 6: return ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0;
      case 7: return ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0;
      default: return false;
    }
  }

  function applyMask(size, baseModules, isFunction, maskPattern) {
    const out = new Uint8Array(baseModules);
    for (let r = 0; r < size; r++) {
      const rowOff = r * size;
      for (let c = 0; c < size; c++) {
        const idx = rowOff + c;
        if (!isFunction[idx] && maskBit(maskPattern, r, c)) {
          out[idx] ^= 1;
        }
      }
    }
    return out;
  }

  function evaluatePenalty(size, modules) {
    let penalty = 0;

    // Rule 1 & Rule 3 across rows
    for (let r = 0; r < size; r++) {
      const rowOff = r * size;
      let runColor = modules[rowOff];
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        const v = modules[rowOff + c];
        if (v === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);

      for (let c = 0; c <= size - 11; c++) {
        const i = rowOff + c;
        if (
          (modules[i] === 1 && modules[i + 1] === 0 && modules[i + 2] === 1 &&
           modules[i + 3] === 1 && modules[i + 4] === 1 && modules[i + 5] === 0 &&
           modules[i + 6] === 1 && modules[i + 7] === 0 && modules[i + 8] === 0 &&
           modules[i + 9] === 0 && modules[i + 10] === 0) ||
          (modules[i] === 0 && modules[i + 1] === 0 && modules[i + 2] === 0 &&
           modules[i + 3] === 0 && modules[i + 4] === 1 && modules[i + 5] === 0 &&
           modules[i + 6] === 1 && modules[i + 7] === 1 && modules[i + 8] === 1 &&
           modules[i + 9] === 0 && modules[i + 10] === 1)
        ) {
          penalty += 40;
        }
      }
    }

    // Rule 1 & Rule 3 across columns
    for (let c = 0; c < size; c++) {
      let runColor = modules[c];
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        const v = modules[r * size + c];
        if (v === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = v;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);

      for (let r = 0; r <= size - 11; r++) {
        const i = r * size + c;
        if (
          (modules[i] === 1 && modules[i + size] === 0 && modules[i + 2 * size] === 1 &&
           modules[i + 3 * size] === 1 && modules[i + 4 * size] === 1 && modules[i + 5 * size] === 0 &&
           modules[i + 6 * size] === 1 && modules[i + 7 * size] === 0 && modules[i + 8 * size] === 0 &&
           modules[i + 9 * size] === 0 && modules[i + 10 * size] === 0) ||
          (modules[i] === 0 && modules[i + size] === 0 && modules[i + 2 * size] === 0 &&
           modules[i + 3 * size] === 0 && modules[i + 4 * size] === 1 && modules[i + 5 * size] === 0 &&
           modules[i + 6 * size] === 1 && modules[i + 7 * size] === 1 && modules[i + 8 * size] === 1 &&
           modules[i + 9 * size] === 0 && modules[i + 10 * size] === 1)
        ) {
          penalty += 40;
        }
      }
    }

    // Rule 2: 2x2 blocks of same color
    for (let r = 0; r < size - 1; r++) {
      const rowOff = r * size;
      const nextOff = (r + 1) * size;
      for (let c = 0; c < size - 1; c++) {
        const v = modules[rowOff + c];
        if (v === modules[rowOff + c + 1] && v === modules[nextOff + c] && v === modules[nextOff + c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: Dark/light balance
    let darkCount = 0;
    const total = size * size;
    for (let i = 0; i < total; i++) darkCount += modules[i];
    const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
    penalty += k * 10;

    return penalty;
  }

  function encodeMatrix(text, { ecc = 'M' } = {}) {
    const level = normalizeEcc(ecc);
    const bytes = encodeUtf8(text);
    const version = selectVersion(bytes.length, level);
    const dataCodewords = buildDataCodewords(bytes, version, level);
    const allCodewords = addEccAndInterleave(dataCodewords, version, level);

    const { size, modules: baseModules, isFunction } = drawFunctionPatterns(version);
    placeCodewords(size, baseModules, isFunction, allCodewords);

    let bestMask = 0;
    let bestPenalty = Infinity;
    let bestModules = null;

    for (let mask = 0; mask < 8; mask++) {
      const masked = applyMask(size, baseModules, isFunction, mask);
      writeFormatInfo(size, masked, level, mask);
      const penalty = evaluatePenalty(size, masked);
      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestMask = mask;
        bestModules = masked;
      }
    }

    return {
      version,
      size,
      modules: bestModules,
      ecc: level,
      mask: bestMask
    };
  }

  /* ==================== SVG & Data URL Rendering ==================== */
  function escapeXmlAttr(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderQrSvg(
    text,
    {
      size = 220,
      margin = 4,
      dark = '#0f172a',
      light = '#ffffff',
      ecc = 'M',
      title = 'QR Code'
    } = {}
  ) {
    const matrix = encodeMatrix(text, { ecc });
    const safeMargin = Number.isFinite(margin) && margin >= 0 ? Math.floor(margin) : 4;
    const safeSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 220;
    const vb = matrix.size + safeMargin * 2;

    const parts = [];
    for (let r = 0; r < matrix.size; r++) {
      const rowOff = r * matrix.size;
      let c = 0;
      while (c < matrix.size) {
        if (matrix.modules[rowOff + c] === 1) {
          const start = c;
          while (c < matrix.size && matrix.modules[rowOff + c] === 1) c++;
          const run = c - start;
          parts.push('M' + (start + safeMargin) + ' ' + (r + safeMargin) + 'h' + run + 'v1h-' + run + 'z');
        } else {
          c++;
        }
      }
    }

    const safeTitle = escapeXmlAttr(title);
    const safeDark = escapeXmlAttr(dark);
    const safeLight = escapeXmlAttr(light);

    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + vb + ' ' + vb + '"' +
      ' width="' + safeSize + '" height="' + safeSize + '"' +
      ' role="img" aria-label="' + safeTitle + '" shape-rendering="crispEdges">' +
      '<title>' + safeTitle + '</title>' +
      '<rect width="100%" height="100%" fill="' + safeLight + '"/>' +
      '<path fill="' + safeDark + '" d="' + parts.join('') + '"/>' +
      '</svg>'
    );
  }

  function renderQrDataUrl(text, opts) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderQrSvg(text, opts));
  }

  async function scanImageWithBarcodeDetector(imageSource) {
    const DetectorCtor = typeof globalThis !== 'undefined' ? globalThis.BarcodeDetector : null;
    if (typeof DetectorCtor !== 'function') {
      return { supported: false, value: null };
    }
    try {
      if (typeof DetectorCtor.getSupportedFormats === 'function') {
        const formats = await DetectorCtor.getSupportedFormats();
        if (Array.isArray(formats) && !formats.includes('qr_code')) {
          return { supported: false, value: null };
        }
      }
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      if (!imageSource) return { supported: true, value: null };
      const results = await detector.detect(imageSource);
      if (Array.isArray(results)) {
        for (let i = 0; i < results.length; i++) {
          const raw = results[i] && results[i].rawValue;
          if (typeof raw === 'string' && raw.trim()) {
            return { supported: true, value: raw };
          }
        }
      }
      return { supported: true, value: null };
    } catch (_) {
      return { supported: false, value: null };
    }
  }

  return Object.freeze({
    MAX_VERSION,
    encodeMatrix,
    renderQrSvg,
    renderQrDataUrl,
    scanImageWithBarcodeDetector
  });
});
