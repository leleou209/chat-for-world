/* voice-message.js — chat for world 微信风格语音消息条共享引擎（零依赖 UMD）
   职责：
   1. 统一 1x / 1.5x / 2x 倍速切换与听筒（earpiece）/ 扬声器（speaker）音频路由切换；
   2. 统一实时音量波形采样归一化（16 柱 [10..100] 整数数组，适合 E2EE 信封透传）；
   3. 统一按住说话 + 上滑取消手势判定（防误触阈值与取消态提示）；
   4. 统一单槽位语音播放控制器（播放新语音自动暂停上一条，跨组件状态一致）。
   兼容：window.CFWVoiceMessage / CommonJS / AMD。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWVoiceMessage = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PLAYBACK_RATES = Object.freeze([1, 1.5, 2]);
  const AUDIO_ROUTES = Object.freeze(['speaker', 'earpiece']);
  const DEFAULT_BAR_COUNT = 16;
  const SLIDE_CANCEL_THRESHOLD_PX = 64;
  const MAX_VOICE_SEC = 120;

  function normalizePlaybackRate(rate) {
    const n = Number(rate);
    for (let i = 0; i < PLAYBACK_RATES.length; i++) {
      if (Math.abs(PLAYBACK_RATES[i] - n) < 0.05) return PLAYBACK_RATES[i];
    }
    return 1;
  }

  function nextPlaybackRate(cur) {
    const norm = normalizePlaybackRate(cur);
    const idx = PLAYBACK_RATES.indexOf(norm);
    return PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length];
  }

  function formatPlaybackRate(rate) {
    const norm = normalizePlaybackRate(rate);
    return norm === 1 ? '1x' : norm + 'x';
  }

  function normalizeAudioRoute(route) {
    return route === 'earpiece' ? 'earpiece' : 'speaker';
  }

  function toggleAudioRoute(cur) {
    return normalizeAudioRoute(cur) === 'speaker' ? 'earpiece' : 'speaker';
  }

  function formatVoiceDuration(sec) {
    const n = Math.max(1, Math.min(MAX_VOICE_SEC, Math.round(Number(sec) || 1)));
    if (n < 60) return n + '"';
    const m = Math.floor(n / 60);
    const s = n % 60;
    return m + "'" + String(s).padStart(2, '0') + '"';
  }

  function normalizeWaveform(samples, barCount) {
    const count = Math.max(6, Math.min(32, Math.floor(Number(barCount) || DEFAULT_BAR_COUNT)));
    const arr = Array.isArray(samples) ? samples.map(function (v) {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, n) : 0;
    }) : [];
    if (!arr.length) {
      const fallback = [];
      for (let i = 0; i < count; i++) {
        fallback.push(28 + Math.round(Math.abs(Math.sin((i + 1) * 0.85)) * 52));
      }
      return fallback;
    }
    const maxVal = Math.max(1, Math.max.apply(null, arr));
    const out = [];
    for (let i = 0; i < count; i++) {
      const start = Math.floor((i * arr.length) / count);
      const end = Math.max(start + 1, Math.floor(((i + 1) * arr.length) / count));
      let peak = 0;
      for (let j = start; j < end && j < arr.length; j++) {
        if (arr[j] > peak) peak = arr[j];
      }
      const norm = Math.round(12 + (peak / maxVal) * 88);
      out.push(Math.max(12, Math.min(100, norm)));
    }
    return out;
  }

  function buildVoiceMeta(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const durationSec = Math.max(1, Math.min(MAX_VOICE_SEC, Math.round(Number(o.durationSec) || 1)));
    const waveform = normalizeWaveform(o.waveform, o.barCount || DEFAULT_BAR_COUNT);
    const mime = String(o.mime || 'audio/webm').split(';')[0].trim().slice(0, 48) || 'audio/webm';
    return { durationSec: durationSec, waveform: waveform, mime: mime };
  }

  function validateVoiceMeta(meta) {
    if (!meta || typeof meta !== 'object') return null;
    return buildVoiceMeta({
      durationSec: meta.durationSec,
      waveform: Array.isArray(meta.waveform) ? meta.waveform : null,
      mime: meta.mime
    });
  }

  function computeSlideCancelState(startY, currentY, thresholdPx) {
    const th = Number(thresholdPx) > 0 ? Number(thresholdPx) : SLIDE_CANCEL_THRESHOLD_PX;
    const deltaY = Number(startY) - Number(currentY);
    const clamped = Number.isFinite(deltaY) ? Math.max(0, deltaY) : 0;
    return {
      cancelled: clamped >= th,
      deltaY: Math.round(clamped),
      ratio: Math.min(1, Number((clamped / th).toFixed(2)))
    };
  }

  function createVoicePlaybackController() {
    let activeId = null;
    let activeStop = null;
    let rate = 1;
    let route = 'speaker';
    return {
      getState: function () {
        return { activeId: activeId, rate: rate, route: route };
      },
      play: function (id, stopFn) {
        if (activeId && activeId !== id && typeof activeStop === 'function') {
          try { activeStop(); } catch {}
        }
        activeId = String(id || '');
        activeStop = typeof stopFn === 'function' ? stopFn : null;
        return this.getState();
      },
      stop: function (id) {
        if (!id || activeId === String(id)) {
          if (typeof activeStop === 'function') {
            try { activeStop(); } catch {}
          }
          activeId = null;
          activeStop = null;
        }
        return this.getState();
      },
      cycleRate: function () {
        rate = nextPlaybackRate(rate);
        return rate;
      },
      setRate: function (next) {
        rate = normalizePlaybackRate(next);
        return rate;
      },
      toggleRoute: function () {
        route = toggleAudioRoute(route);
        return route;
      },
      setRoute: function (next) {
        route = normalizeAudioRoute(next);
        return route;
      }
    };
  }

  return Object.freeze({
    PLAYBACK_RATES: PLAYBACK_RATES,
    AUDIO_ROUTES: AUDIO_ROUTES,
    DEFAULT_BAR_COUNT: DEFAULT_BAR_COUNT,
    SLIDE_CANCEL_THRESHOLD_PX: SLIDE_CANCEL_THRESHOLD_PX,
    MAX_VOICE_SEC: MAX_VOICE_SEC,
    normalizePlaybackRate: normalizePlaybackRate,
    nextPlaybackRate: nextPlaybackRate,
    formatPlaybackRate: formatPlaybackRate,
    normalizeAudioRoute: normalizeAudioRoute,
    toggleAudioRoute: toggleAudioRoute,
    formatVoiceDuration: formatVoiceDuration,
    normalizeWaveform: normalizeWaveform,
    buildVoiceMeta: buildVoiceMeta,
    validateVoiceMeta: validateVoiceMeta,
    computeSlideCancelState: computeSlideCancelState,
    createVoicePlaybackController: createVoicePlaybackController
  });
});
