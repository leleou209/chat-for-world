// chat for world · 双端共享长列表窗口化分页与多图/轻压缩/极小模糊缩略图引擎
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWChatMediaPerf) & Node 22+ (CJS/ESM)
// 零第三方依赖、零 Node.js 内置模块依赖。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWChatMediaPerf = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_PAGE_SIZE = 50;
  const MAX_DOM_WINDOW = 200;
  const IMAGE_COMPRESS_MAX_DIM = 1920;
  const IMAGE_COMPRESS_QUALITY = 0.82;
  const TINY_BLUR_MAX_DIM = 24;
  const TINY_BLUR_MAX_BYTES = 1536; // < 1.5 KB
  const MEDIA_GRID_MAX_ITEMS = 9;
  const MEDIA_CLUSTER_MS = 180000;

  function clampInt(val, min, max, fallback) {
    const n = Math.floor(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  }

  function createWindowState(totalCount, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const pageSize = clampInt(o.pageSize, 10, 500, DEFAULT_PAGE_SIZE);
    const maxDomWindow = clampInt(o.maxDomWindow, pageSize, 1000, MAX_DOM_WINDOW);
    const total = Math.max(0, Math.floor(Number(totalCount) || 0));
    const endIdx = total;
    const startIdx = Math.max(0, total - pageSize);
    return {
      startIdx,
      endIdx,
      total,
      pageSize,
      maxDomWindow,
      hiddenBefore: startIdx,
      hiddenAfter: 0
    };
  }

  function normalizeWindowState(win, totalCount, opts) {
    const total = Math.max(0, Math.floor(Number(totalCount) || 0));
    if (!win || typeof win !== 'object') return createWindowState(total, opts);
    const o = opts && typeof opts === 'object' ? opts : {};
    const pageSize = clampInt(o.pageSize != null ? o.pageSize : win.pageSize, 10, 500, DEFAULT_PAGE_SIZE);
    const maxDomWindow = clampInt(o.maxDomWindow != null ? o.maxDomWindow : win.maxDomWindow, pageSize, 1000, MAX_DOM_WINDOW);
    const prevTotal = Math.max(0, Math.floor(Number(win.total) || 0));
    const wasAtTail = win.endIdx == null || win.endIdx >= prevTotal;

    let endIdx = wasAtTail ? total : Math.min(total, Math.max(0, Math.floor(Number(win.endIdx) || 0)));
    let startIdx = Math.min(endIdx, Math.max(0, Math.floor(Number(win.startIdx) || 0)));
    if (endIdx === 0 && total > 0) {
      endIdx = total;
      startIdx = Math.max(0, total - pageSize);
    }
    if ((endIdx - startIdx) > maxDomWindow) {
      startIdx = Math.max(0, endIdx - maxDomWindow);
    }
    return {
      startIdx,
      endIdx,
      total,
      pageSize,
      maxDomWindow,
      hiddenBefore: startIdx,
      hiddenAfter: Math.max(0, total - endIdx)
    };
  }

  function shiftWindowOlder(win, totalCount, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const cur = normalizeWindowState(win, totalCount, o);
    const step = clampInt(o.step != null ? o.step : cur.pageSize, 1, cur.maxDomWindow, cur.pageSize);
    if (cur.startIdx <= 0) {
      return Object.assign({}, cur, { changed: false });
    }
    const nextStart = Math.max(0, cur.startIdx - step);
    let nextEnd = cur.endIdx;
    if ((nextEnd - nextStart) > cur.maxDomWindow) {
      nextEnd = Math.min(cur.total, nextStart + cur.maxDomWindow);
    }
    return {
      startIdx: nextStart,
      endIdx: nextEnd,
      total: cur.total,
      pageSize: cur.pageSize,
      maxDomWindow: cur.maxDomWindow,
      hiddenBefore: nextStart,
      hiddenAfter: Math.max(0, cur.total - nextEnd),
      changed: nextStart !== cur.startIdx || nextEnd !== cur.endIdx
    };
  }

  function shiftWindowNewer(win, totalCount, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const cur = normalizeWindowState(win, totalCount, o);
    const step = clampInt(o.step != null ? o.step : cur.pageSize, 1, cur.maxDomWindow, cur.pageSize);
    if (cur.endIdx >= cur.total) {
      return Object.assign({}, cur, { changed: false });
    }
    const nextEnd = Math.min(cur.total, cur.endIdx + step);
    let nextStart = cur.startIdx;
    if ((nextEnd - nextStart) > cur.maxDomWindow) {
      nextStart = Math.max(0, nextEnd - cur.maxDomWindow);
    }
    return {
      startIdx: nextStart,
      endIdx: nextEnd,
      total: cur.total,
      pageSize: cur.pageSize,
      maxDomWindow: cur.maxDomWindow,
      hiddenBefore: nextStart,
      hiddenAfter: Math.max(0, cur.total - nextEnd),
      changed: nextStart !== cur.startIdx || nextEnd !== cur.endIdx
    };
  }

  function centerWindowOnIndex(totalCount, targetIdx, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const total = Math.max(0, Math.floor(Number(totalCount) || 0));
    const pageSize = clampInt(o.pageSize, 10, 500, DEFAULT_PAGE_SIZE);
    const maxDomWindow = clampInt(o.maxDomWindow, pageSize, 1000, MAX_DOM_WINDOW);
    if (total === 0) return createWindowState(0, o);
    const idx = Math.min(total - 1, Math.max(0, Math.floor(Number(targetIdx) || 0)));
    const span = Math.min(maxDomWindow, Math.max(pageSize, Math.min(total, 120)));
    const before = Math.floor(span / 3);
    let startIdx = Math.max(0, idx - before);
    let endIdx = Math.min(total, startIdx + span);
    if (endIdx - startIdx < span) {
      startIdx = Math.max(0, endIdx - span);
    }
    return {
      startIdx,
      endIdx,
      total,
      pageSize,
      maxDomWindow,
      hiddenBefore: startIdx,
      hiddenAfter: Math.max(0, total - endIdx)
    };
  }

  function sliceWindowEntries(allMsgs, win, opts) {
    const list = Array.isArray(allMsgs) ? allMsgs : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const q = String(o.query || '').trim().toLowerCase();
    const excludeBurned = Boolean(o.excludeBurned);
    if (q) {
      const entries = [];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m) continue;
        if (excludeBurned && m.burned) continue;
        if (!String(m.text || '').toLowerCase().includes(q)) continue;
        entries.push({ m, i });
      }
      return {
        entries,
        total: list.length,
        matched: entries.length,
        startIdx: 0,
        endIdx: entries.length,
        hiddenBefore: 0,
        hiddenAfter: 0,
        window: createWindowState(list.length, o)
      };
    }
    const norm = normalizeWindowState(win, list.length, o);
    const slice = list.slice(norm.startIdx, norm.endIdx);
    const entries = new Array(slice.length);
    for (let k = 0; k < slice.length; k++) {
      entries[k] = { m: slice[k], i: norm.startIdx + k };
    }
    return {
      entries,
      total: norm.total,
      matched: norm.total,
      startIdx: norm.startIdx,
      endIdx: norm.endIdx,
      hiddenBefore: norm.hiddenBefore,
      hiddenAfter: norm.hiddenAfter,
      window: norm
    };
  }

  function isGridEligibleImageMsg(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.recall || m.burned || m.sticker || m.stickerId || m.replyTo || m.file || m.burnClip || m.driveShare || m.driveFile || m.audio) {
      return false;
    }
    const hasImg = Boolean(m.img || (m.attachment && m.attachment.kind === 'img'));
    if (!hasImg) return false;
    const text = String(m.text || '').trim();
    return !text || text === '[图片]';
  }

  function computeGridColumns(count) {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    if (n <= 1) return 1;
    if (n === 2 || n === 4) return 2;
    return 3;
  }

  function sameLocalDay(tsA, tsB) {
    if (!tsA || !tsB) return true;
    const a = new Date(Number(tsA));
    const b = new Date(Number(tsB));
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return true;
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function canJoinImageGrid(prevMsg, nextMsg, clusterMs) {
    if (!isGridEligibleImageMsg(prevMsg) || !isGridEligibleImageMsg(nextMsg)) return false;
    if (prevMsg.who !== nextMsg.who) return false;
    if (String(prevMsg.from || '') !== String(nextMsg.from || '')) return false;
    const gA = prevMsg.mediaGroupId ? String(prevMsg.mediaGroupId) : '';
    const gB = nextMsg.mediaGroupId ? String(nextMsg.mediaGroupId) : '';
    if (gA || gB) return gA !== '' && gA === gB;
    const tsA = Number(prevMsg.ts || 0);
    const tsB = Number(nextMsg.ts || 0);
    if (tsA && tsB) {
      if (!sameLocalDay(tsA, tsB)) return false;
      if (Math.abs(tsB - tsA) > (clusterMs || MEDIA_CLUSTER_MS)) return false;
    }
    return true;
  }

  function groupConsecutiveMediaEntries(entries, opts) {
    const list = Array.isArray(entries) ? entries : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const batchMode = Boolean(o.batchMode);
    const maxGroup = clampInt(o.maxGroup, 2, MEDIA_GRID_MAX_ITEMS, MEDIA_GRID_MAX_ITEMS);
    const clusterMs = clampInt(o.clusterMs, 1000, 3600000, MEDIA_CLUSTER_MS);
    const getMsg = typeof o.getMsg === 'function' ? o.getMsg : (e => (e && e.m ? e.m : e));

    if (batchMode) {
      return list.map(entry => ({ kind: 'single', entry }));
    }

    const out = [];
    let i = 0;
    while (i < list.length) {
      const firstEntry = list[i];
      const firstMsg = getMsg(firstEntry);
      if (!isGridEligibleImageMsg(firstMsg)) {
        out.push({ kind: 'single', entry: firstEntry });
        i++;
        continue;
      }
      const run = [firstEntry];
      let j = i + 1;
      while (j < list.length && run.length < maxGroup) {
        const prevMsg = getMsg(run[run.length - 1]);
        const nextEntry = list[j];
        const nextMsg = getMsg(nextEntry);
        if (!canJoinImageGrid(prevMsg, nextMsg, clusterMs)) break;
        run.push(nextEntry);
        j++;
      }
      if (run.length >= 2) {
        out.push({
          kind: 'media-grid',
          items: run,
          cols: computeGridColumns(run.length),
          first: run[0],
          last: run[run.length - 1]
        });
      } else {
        out.push({ kind: 'single', entry: firstEntry });
      }
      i = j;
    }
    return out;
  }

  function computeScaledDimensions(width, height, maxDim) {
    const w0 = Math.max(1, Math.round(Number(width) || 1));
    const h0 = Math.max(1, Math.round(Number(height) || 1));
    const max = Math.max(1, Math.round(Number(maxDim) || IMAGE_COMPRESS_MAX_DIM));
    const scale = Math.min(1, max / Math.max(w0, h0));
    return {
      width: Math.max(1, Math.round(w0 * scale)),
      height: Math.max(1, Math.round(h0 * scale)),
      scaled: scale < 1
    };
  }

  function estimateDataUrlBytes(dataUrl) {
    const s = String(dataUrl || '');
    const comma = s.indexOf(',');
    if (comma < 0) return 0;
    const b64 = s.slice(comma + 1);
    let padding = 0;
    if (b64.endsWith('==')) padding = 2;
    else if (b64.endsWith('=')) padding = 1;
    return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
  }

  function shouldKeepCompressed(originalBytes, compressedBytes, origW, origH, maxDim) {
    const ob = Number(originalBytes) || 0;
    const cb = Number(compressedBytes) || 0;
    const max = Math.max(1, Math.round(Number(maxDim) || IMAGE_COMPRESS_MAX_DIM));
    if (cb <= 0) return false;
    if (Math.max(Number(origW) || 0, Number(origH) || 0) > max) return true;
    if (ob <= 0) return true;
    return cb < ob * 0.96;
  }

  function computeAspectRatioStyle(thumbnail, fallbackRatio) {
    const w = Number(thumbnail && thumbnail.width);
    const h = Number(thumbnail && thumbnail.height);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      const clamped = Math.min(2.2, Math.max(0.45, w / h));
      return Number(clamped.toFixed(4));
    }
    return fallbackRatio || null;
  }

  function readBlobAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      if (typeof FileReader === 'undefined') {
        reject(new Error('FileReader unavailable'));
        return;
      }
      const rd = new FileReader();
      rd.onload = () => resolve(String(rd.result || ''));
      rd.onerror = () => reject(rd.error || new Error('读取文件失败'));
      rd.readAsDataURL(blob);
    });
  }

  function loadImageFromSource(source) {
    return new Promise((resolve, reject) => {
      if (typeof Image === 'undefined') {
        reject(new Error('Image unavailable'));
        return;
      }
      const isStr = typeof source === 'string';
      let objUrl = '';
      const cleanup = () => {
        if (objUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          try { URL.revokeObjectURL(objUrl); } catch (_) {}
        }
      };
      const img = new Image();
      img.onload = () => { cleanup(); resolve(img); };
      img.onerror = () => {
        cleanup();
        if (!isStr && typeof FileReader !== 'undefined') {
          readBlobAsDataUrl(source).then(url => {
            const img2 = new Image();
            img2.onload = () => resolve(img2);
            img2.onerror = () => reject(new Error('无法解析图片'));
            img2.src = url;
          }, reject);
          return;
        }
        reject(new Error('无法解析图片'));
      };
      if (isStr) {
        img.src = source;
      } else if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          objUrl = URL.createObjectURL(source);
          img.src = objUrl;
        } catch (_) {
          readBlobAsDataUrl(source).then(url => { img.src = url; }, reject);
        }
      } else {
        readBlobAsDataUrl(source).then(url => { img.src = url; }, reject);
      }
    });
  }

  async function compressImageInCanvas(source, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const sendOriginal = Boolean(o.sendOriginal);
    const maxDim = clampInt(o.maxDim, 64, 4096, IMAGE_COMPRESS_MAX_DIM);
    const quality = Math.min(0.98, Math.max(0.2, Number(o.quality) || IMAGE_COMPRESS_QUALITY));

    const isStr = typeof source === 'string';
    const mimeHint = isStr
      ? ((/^data:([^;,]+)/i.exec(source) || [])[1] || '').toLowerCase()
      : String((source && source.type) || '').toLowerCase();
    const origDataUrl = isStr ? source : await readBlobAsDataUrl(source);
    const origBytes = isStr ? estimateDataUrlBytes(origDataUrl) : (Number(source && source.size) || estimateDataUrlBytes(origDataUrl));

    const isAnimatedOrVector = mimeHint === 'image/gif' || mimeHint === 'image/svg+xml';
    if (sendOriginal || isAnimatedOrVector || typeof document === 'undefined' || typeof Image === 'undefined') {
      return {
        dataUrl: origDataUrl,
        mime: mimeHint || 'image/jpeg',
        bytes: origBytes,
        originalBytes: origBytes,
        width: 0,
        height: 0,
        compressed: false
      };
    }

    try {
      const img = await loadImageFromSource(source);
      const nw = img.naturalWidth || img.width || 1;
      const nh = img.naturalHeight || img.height || 1;
      const dims = computeScaledDimensions(nw, nh, maxDim);
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { dataUrl: origDataUrl, mime: mimeHint || 'image/jpeg', bytes: origBytes, originalBytes: origBytes, width: nw, height: nh, compressed: false };
      }
      ctx.drawImage(img, 0, 0, dims.width, dims.height);

      let outUrl = '';
      let outMime = 'image/jpeg';
      if (o.preferWebp) {
        try {
          const webpUrl = canvas.toDataURL('image/webp', quality);
          if (webpUrl && webpUrl.startsWith('data:image/webp')) {
            outUrl = webpUrl;
            outMime = 'image/webp';
          }
        } catch (_) {}
      }
      if (!outUrl) {
        outUrl = canvas.toDataURL('image/jpeg', quality);
        outMime = 'image/jpeg';
      }
      const compBytes = estimateDataUrlBytes(outUrl);
      if (!shouldKeepCompressed(origBytes, compBytes, nw, nh, maxDim)) {
        return {
          dataUrl: origDataUrl,
          mime: mimeHint || outMime,
          bytes: origBytes,
          originalBytes: origBytes,
          width: nw,
          height: nh,
          compressed: false
        };
      }
      return {
        dataUrl: outUrl,
        mime: outMime,
        bytes: compBytes,
        originalBytes: origBytes,
        width: dims.width,
        height: dims.height,
        compressed: true
      };
    } catch (_) {
      return {
        dataUrl: origDataUrl,
        mime: mimeHint || 'image/jpeg',
        bytes: origBytes,
        originalBytes: origBytes,
        width: 0,
        height: 0,
        compressed: false
      };
    }
  }

  async function generateTinyBlurThumbnail(dataUrl, opts) {
    if (typeof Image === 'undefined' || typeof document === 'undefined' || !/^data:image\//i.test(String(dataUrl || ''))) {
      return null;
    }
    const o = opts && typeof opts === 'object' ? opts : {};
    const maxEdge = clampInt(o.maxEdge, 8, 64, TINY_BLUR_MAX_DIM);
    const maxBytes = clampInt(o.maxBytes, 256, 4096, TINY_BLUR_MAX_BYTES);
    try {
      const img = await loadImageFromSource(String(dataUrl));
      const nw = img.naturalWidth || img.width || 1;
      const nh = img.naturalHeight || img.height || 1;
      const dims = computeScaledDimensions(nw, nh, maxEdge);
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, dims.width, dims.height);

      const qualities = [0.55, 0.40, 0.28, 0.18];
      let chosen = '';
      let chosenBytes = 0;
      for (let i = 0; i < qualities.length; i++) {
        const candidate = canvas.toDataURL('image/jpeg', qualities[i]);
        const bytes = estimateDataUrlBytes(candidate);
        chosen = candidate;
        chosenBytes = bytes;
        if (bytes <= maxBytes) break;
      }
      if (!chosen || chosen.length > 180000) return null;
      return {
        mime: 'image/jpeg',
        dataUrl: chosen,
        thumbDataUrl: chosen,
        size: chosenBytes,
        width: nw,
        height: nh,
        tiny: true
      };
    } catch (_) {
      return null;
    }
  }

  return Object.freeze({
    DEFAULT_PAGE_SIZE,
    MAX_DOM_WINDOW,
    IMAGE_COMPRESS_MAX_DIM,
    IMAGE_COMPRESS_QUALITY,
    TINY_BLUR_MAX_DIM,
    TINY_BLUR_MAX_BYTES,
    MEDIA_GRID_MAX_ITEMS,
    MEDIA_CLUSTER_MS,
    createWindowState,
    normalizeWindowState,
    shiftWindowOlder,
    shiftWindowNewer,
    centerWindowOnIndex,
    sliceWindowEntries,
    isGridEligibleImageMsg,
    computeGridColumns,
    canJoinImageGrid,
    groupConsecutiveMediaEntries,
    computeScaledDimensions,
    estimateDataUrlBytes,
    shouldKeepCompressed,
    computeAspectRatioStyle,
    compressImageInCanvas,
    generateTinyBlurThumbnail
  });
});
