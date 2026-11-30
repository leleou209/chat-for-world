/* ============================================================================
   chat for world · P2P 端到端加密流式语音/视频通话引擎（移动端 + 前后摄像头翻转）
   ============================================================================ */
(function () {
  const RTC_CFG = {
    iceServers: [
      { urls: 'stun:stun.chat.bilibili.com:3478' },
      { urls: 'stun:stun.hitv.com:3478' },
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' }
    ],
    iceCandidatePoolSize: 2
  };

  const QUALITY_KEY = 'cfw-call-video-preset';
  const VIDEO_PRESETS = {
    sd:  { key: 'sd',  label: '省流 480p', short: '480p', width: 480,  height: 854,  fps: 24, maxBitrate: 650000,  degradation: 'maintain-framerate' },
    hd:  { key: 'hd',  label: '高清 720p', short: '720p', width: 720,  height: 1280, fps: 30, maxBitrate: 1650000, degradation: 'maintain-framerate' },
    fhd: { key: 'fhd', label: '超清 1080p', short: '1080p', width: 1080, height: 1920, fps: 30, maxBitrate: 2800000, degradation: 'balanced' },
    hfr: { key: 'hfr', label: '高帧 60fps', short: '60fps', width: 720,  height: 1280, fps: 60, maxBitrate: 2500000, degradation: 'maintain-framerate' }
  };
  const PRESET_ORDER = ['hd', 'fhd', 'hfr', 'sd'];

  function getSavedPresetKey() {
    try {
      const v = localStorage.getItem(QUALITY_KEY);
      if (v && VIDEO_PRESETS[v]) return v;
    } catch {}
    return 'hd';
  }
  function savePresetKey(k) {
    if (!VIDEO_PRESETS[k]) return;
    try { localStorage.setItem(QUALITY_KEY, k); } catch {}
  }

  // 在 SDP 中开启 Opus 带内前向纠错 (FEC) 与静音压缩 (DTX)，显著提升 4G/弱网丢包下的语音清晰度
  function enhanceSdpForAntiLoss(desc) {
    if (!desc || !desc.sdp) return desc;
    try {
      const lines = desc.sdp.split('\r\n');
      let opusPt = null;
      for (const l of lines) {
        const m = l.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
        if (m) { opusPt = m[1]; break; }
      }
      if (!opusPt) return desc;
      const wanted = [
        ['useinbandfec', '1'],
        ['usedtx', '1'],
        ['stereo', '0'],
        ['maxaveragebitrate', '36000'],
        ['minptime', '10']
      ];
      let patched = false;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].startsWith(`a=fmtp:${opusPt} `)) {
          let line = lines[i];
          for (const [k, v] of wanted) {
            if (!new RegExp(`(?:\\s|;)${k}=`).test(line)) line += `;${k}=${v}`;
          }
          lines[i] = line;
          patched = true;
          break;
        }
      }
      if (!patched) {
        const idx = lines.findIndex(l => l.startsWith(`a=rtpmap:${opusPt} `));
        if (idx >= 0) lines.splice(idx + 1, 0, `a=fmtp:${opusPt} ` + wanted.map(([k, v]) => `${k}=${v}`).join(';'));
      }
      return { type: desc.type, sdp: lines.join('\r\n') };
    } catch { return desc; }
  }

  // 优先协商硬件加速 H264 + 完整保留 RTX/RED/ULPFEC 重传与纠错载荷，降低手机发热与丢包花屏
  function applyCodecPreferences(pc) {
    try {
      if (!pc || typeof pc.getTransceivers !== 'function') return;
      if (typeof RTCRtpReceiver === 'undefined' || typeof RTCRtpReceiver.getCapabilities !== 'function') return;
      const caps = RTCRtpReceiver.getCapabilities('video');
      if (!caps || !Array.isArray(caps.codecs) || !caps.codecs.length) return;
      const score = c => {
        const m = String(c.mimeType || '').toLowerCase();
        if (m === 'video/h264') return 1;
        if (m === 'video/vp9') return 2;
        if (m === 'video/vp8') return 3;
        if (m === 'video/rtx' || m === 'video/red' || m === 'video/ulpfec') return 4;
        return 5;
      };
      const sorted = caps.codecs.slice().sort((a, b) => score(a) - score(b));
      pc.getTransceivers().forEach(tr => {
        const kind = tr.sender?.track?.kind || tr.receiver?.track?.kind;
        if (kind === 'video' && typeof tr.setCodecPreferences === 'function') {
          try { tr.setCodecPreferences(sorted); } catch {}
        }
      });
    } catch {}
  }

  async function applySenderQuality(pc, presetKey, throttled) {
    if (!pc || typeof pc.getSenders !== 'function') return;
    const preset = VIDEO_PRESETS[presetKey] || VIDEO_PRESETS.hd;
    for (const sender of pc.getSenders()) {
      const track = sender && sender.track;
      if (!track || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') continue;
      try {
        if (track.kind === 'audio') {
          try { if ('contentHint' in track) track.contentHint = 'speech'; } catch {}
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) params.encodings = [{}];
          params.encodings[0].maxBitrate = 40000;
          params.encodings[0].priority = 'high';
          params.encodings[0].networkPriority = 'high';
          await sender.setParameters(params).catch(() => {});
        } else if (track.kind === 'video') {
          try { if ('contentHint' in track) track.contentHint = 'motion'; } catch {}
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) params.encodings = [{}];
          const enc = params.encodings[0];
          enc.maxBitrate = throttled ? Math.max(380000, Math.round(preset.maxBitrate * 0.52)) : preset.maxBitrate;
          enc.maxFramerate = throttled ? Math.min(24, preset.fps) : preset.fps;
          enc.scaleResolutionDownBy = throttled ? 1.5 : 1.0;
          enc.priority = 'medium';
          enc.networkPriority = 'medium';
          params.degradationPreference = throttled ? 'maintain-framerate' : preset.degradation;
          await sender.setParameters(params).catch(() => {});
        }
      } catch {}
    }
  }

  function applyReceiverJitterHint(pc, seconds) {
    if (!pc || typeof pc.getReceivers !== 'function') return;
    pc.getReceivers().forEach(r => {
      try {
        if ('playoutDelayHint' in r) r.playoutDelayHint = seconds;
        if ('jitterBufferTarget' in r) r.jitterBufferTarget = Math.round(seconds * 1000);
      } catch {}
    });
  }

  let state = null;
  let hooks = {
    sendSignal: null,
    canCall: null,
    getIceConfig: null,
    getMeFp: null,
    peerName: fp => fp,
    onToast: msg => console.log('[CFWCall]', msg),
    onCallLog: null,
    isMobile: true
  };
  let overlayEl = null;

  function getLocalFp() {
    try {
      if (typeof hooks.getMeFp === 'function') {
        const v = hooks.getMeFp();
        if (v) return String(v);
      }
    } catch {}
    try {
      if (window.MobileNet && window.MobileNet.me && window.MobileNet.me.fp) {
        return String(window.MobileNet.me.fp);
      }
    } catch {}
    return '';
  }

  function sendReliableCallControl(fp, payload) {
    if (!hooks.sendSignal || !fp || !payload) return;
    // 最多发送 3 次（0ms、800ms、2000ms），避免瞬时丢包导致对方持续响铃 45s
    const retryDelays = [800, 2000];
    const trySend = attempt => {
      if (!hooks.sendSignal) return;
      Promise.resolve()
        .then(() => hooks.sendSignal(fp, payload))
        .then(res => {
          if (res && res.delivered === false && attempt < retryDelays.length) {
            setTimeout(() => trySend(attempt + 1), retryDelays[attempt]);
          }
        })
        .catch(() => {
          if (attempt < retryDelays.length) {
            setTimeout(() => trySend(attempt + 1), retryDelays[attempt]);
          }
        });
    };
    trySend(0);
  }

  function fmtDur(sec) {
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }

  function playRingTone() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
      const beep = () => {
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          ctx.resume().catch(() => {});
        }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 528;
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.06, ctx.currentTime + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.48);
      };
      beep();
      const id = setInterval(beep, 2200);
      return () => { clearInterval(id); try { ctx.close(); } catch {} };
    } catch { return null; }
  }

  function ensureOverlay() {
    if (overlayEl) return overlayEl;
    if (!document.getElementById('cfwCallStyle')) {
      const style = document.createElement('style');
      style.id = 'cfwCallStyle';
      style.textContent = `
        .cfw-call-ov { position:fixed; inset:0; z-index:14000; background:rgba(9,16,28,.96); color:#f8fafc; display:flex; flex-direction:column; align-items:center; justify-content:space-between; padding:calc(env(safe-area-inset-top, 16px) + 18px) 16px calc(env(safe-area-inset-bottom, 16px) + 24px); }
        .cfw-call-ov.hidden { display:none; }
        .cfw-call-head { text-align:center; z-index:2; }
        .cfw-call-name { font-size:22px; font-weight:700; margin-bottom:6px; }
        .cfw-call-sub { font-size:13px; color:#94a3b8; display:flex; align-items:center; justify-content:center; gap:8px; flex-wrap:wrap; }
        .cfw-call-e2e { font-size:11px; padding:2px 8px; border-radius:999px; background:rgba(16,185,129,.18); color:#34d399; }
        .cfw-call-net { font-size:11px; padding:2px 8px; border-radius:999px; background:rgba(148,163,184,.18); color:#cbd5e1; font-variant-numeric:tabular-nums; }
        .cfw-call-net.good { background:rgba(16,185,129,.18); color:#34d399; }
        .cfw-call-net.warn { background:rgba(245,158,11,.22); color:#fbbf24; }
        .cfw-call-net.bad { background:rgba(239,68,68,.24); color:#f87171; }
        .cfw-call-stage { position:relative; width:100%; flex:1; margin:14px 0; border-radius:16px; overflow:hidden; background:#0f172a; display:flex; align-items:center; justify-content:center; }
        .cfw-call-remote { width:100%; height:100%; object-fit:cover; background:#0f172a; }
        .cfw-call-audio { position:absolute; width:1px; height:1px; opacity:0.001; pointer-events:none; }
        .cfw-call-local { position:absolute; right:12px; bottom:12px; width:112px; aspect-ratio:3/4; border-radius:12px; object-fit:cover; border:2px solid rgba(255,255,255,.35); background:#1e293b; box-shadow:0 8px 24px rgba(0,0,0,.45); }
        .cfw-call-local.mirrored { transform:scaleX(-1); }
        .cfw-call-av { width:88px; height:88px; border-radius:50%; background:linear-gradient(135deg,#0ea5e9,#2563eb); display:flex; align-items:center; justify-content:center; font-size:34px; font-weight:700; }
        .cfw-call-bar { display:flex; flex-wrap:wrap; gap:12px; justify-content:center; z-index:2; }
        .cfw-call-btn { min-width:52px; height:52px; padding:0 15px; border-radius:999px; border:none; background:rgba(255,255,255,.15); color:#fff; font-size:13px; font-weight:600; display:flex; align-items:center; justify-content:center; gap:5px; cursor:pointer; transition:transform .12s ease, opacity .12s ease, background .15s ease; }
        .cfw-call-btn:active { transform:scale(0.92); opacity:0.82; }
        .cfw-call-btn.on { background:#0ea5e9; }
        .cfw-call-btn.accept { background:#16a34a; }
        .cfw-call-btn.hangup { background:#dc2626; }
      `;
      document.head.appendChild(style);
    }
    overlayEl = document.createElement('div');
    overlayEl.id = 'cfwCallOverlay';
    overlayEl.className = 'cfw-call-ov hidden';
    overlayEl.innerHTML = `
      <div class="cfw-call-head">
        <div class="cfw-call-name" id="cfwCallName"></div>
        <div class="cfw-call-sub">
          <span id="cfwCallStatus"></span>
          <span class="cfw-call-e2e">P2P · DTLS-SRTP 加密</span>
          <span id="cfwCallNetPill" class="cfw-call-net" style="display:none"></span>
        </div>
      </div>
      <div class="cfw-call-stage">
        <video id="cfwCallRemote" class="cfw-call-remote" autoplay playsinline muted></video>
        <audio id="cfwCallRemoteAudio" class="cfw-call-audio" autoplay playsinline></audio>
        <div id="cfwCallAvatar" class="cfw-call-av" style="display:none;"></div>
        <video id="cfwCallLocal" class="cfw-call-local" autoplay playsinline muted></video>
      </div>
      <div class="cfw-call-bar" id="cfwCallBar"></div>
    `;
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function updateStatusText(ov) {
    if (!ov || !state) return;
    const modeLabel = state.mode === 'video' ? '视频通话' : '语音通话';
    const statusEl = ov.querySelector('#cfwCallStatus');
    if (!statusEl) return;
    if (state.phase === 'ringing') statusEl.textContent = state.dir === 'in' ? `邀请你进行${modeLabel}...` : `正在呼叫（${modeLabel}）...`;
    else if (state.phase === 'connecting') statusEl.textContent = '正在建立 P2P 加密媒体通道...';
    else statusEl.textContent = `${modeLabel} · ${fmtDur(state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0)}`;
  }

  function renderUI() {
    const ov = ensureOverlay();
    const bar = ov.querySelector('#cfwCallBar');
    if (!state) {
      ov.classList.add('hidden');
      if (bar) bar.dataset.barKey = '';
      return;
    }
    ov.classList.remove('hidden');
    ov.querySelector('#cfwCallName').textContent = state.peerName || state.fp;
    updateStatusText(ov);

    const rv = ov.querySelector('#cfwCallRemote');
    const ra = ov.querySelector('#cfwCallRemoteAudio');
    const lv = ov.querySelector('#cfwCallLocal');
    const av = ov.querySelector('#cfwCallAvatar');
    const hasRemoteVideo = state.remoteStream && state.remoteStream.getVideoTracks().some(t => t.enabled && t.readyState === 'live');
    rv.style.display = hasRemoteVideo ? 'block' : 'none';
    av.style.display = hasRemoteVideo ? 'none' : 'flex';
    av.textContent = String(state.peerName || '友').slice(0, 1).toUpperCase();
    if (state.remoteStream) {
      if (rv.srcObject !== state.remoteStream) { rv.srcObject = state.remoteStream; rv.play().catch(() => {}); }
      if (ra && ra.srcObject !== state.remoteStream) { ra.srcObject = state.remoteStream; ra.play().catch(() => {}); }
    }

    const hasLocalVideo = state.localStream && state.localStream.getVideoTracks().some(t => t.enabled && t.readyState === 'live') && !state.camOff;
    lv.style.display = hasLocalVideo ? 'block' : 'none';
    lv.classList.toggle('mirrored', state.facingMode !== 'environment');
    if (state.localStream && lv.srcObject !== state.localStream) { lv.srcObject = state.localStream; lv.play().catch(() => {}); }

    const hasSpeakerApi = !!(window.CfwNative && typeof window.CfwNative.setSpeakerphone === 'function');
    const isIncomingRing = state.phase === 'ringing' && state.dir === 'in';
    const barKey = [
      isIncomingRing ? 'in-ring' : 'ctrl',
      state.mode,
      state.phase === 'active' ? '1' : '0',
      state.muted ? '1' : '0',
      hasSpeakerApi ? (state.speakerOn ? '1' : '0') : 'x',
      state.camOff ? '1' : '0',
      state.presetKey || 'hd'
    ].join('|');
    if (bar.dataset.barKey !== barKey) {
      bar.dataset.barKey = barKey;
      const preset = VIDEO_PRESETS[state.presetKey || 'hd'] || VIDEO_PRESETS.hd;
      if (isIncomingRing) {
        bar.innerHTML = `
          <button class="cfw-call-btn accept" data-act="accept-video">${state.mode === 'video' ? '📹 接听视频' : '📞 接听语音'}</button>
          ${state.mode === 'video' ? '<button class="cfw-call-btn" data-act="accept-audio">📞 仅语音</button>' : ''}
          <button class="cfw-call-btn hangup" data-act="reject">拒绝</button>
        `;
      } else {
        bar.innerHTML = `
          <button class="cfw-call-btn ${state.muted ? 'on' : ''}" data-act="mute">${state.muted ? '🔇 已静音' : '🎙 静音'}</button>
          ${hasSpeakerApi ? `<button class="cfw-call-btn ${state.speakerOn ? 'on' : ''}" data-act="speaker">${state.speakerOn ? '🔊 扬声器' : '🔈 听筒'}</button>` : ''}
          ${state.mode === 'video' ? `<button class="cfw-call-btn ${state.camOff ? 'on' : ''}" data-act="cam">${state.camOff ? '📷 关' : '📹 开'}</button>` : ''}
          ${state.mode === 'video' && state.phase === 'active' ? `<button class="cfw-call-btn" data-act="quality">🎞 ${preset.short}</button>` : ''}
          ${state.mode === 'video' && state.phase === 'active' ? '<button class="cfw-call-btn" data-act="flip">🔄 翻转</button>' : ''}
          <button class="cfw-call-btn hangup" data-act="hangup">挂断</button>
        `;
      }
      bar.querySelectorAll('button').forEach(btn => { btn.onclick = () => handleAction(btn.dataset.act); });
    }
  }

  function stopRing(target) {
    const s = target || state;
    if (s && s.stopRing) { try { s.stopRing(); } catch {} s.stopRing = null; }
    if (s && s.ringTimer) { clearTimeout(s.ringTimer); s.ringTimer = null; }
  }

  function armConnectingTimer(callId) {
    if (!state || state.callId !== callId) return;
    if (state.connectingTimer) clearTimeout(state.connectingTimer);
    state.connectingTimer = setTimeout(() => {
      if (state && state.callId === callId && state.phase === 'connecting') {
        hooks.onToast('媒体连接超时，请检查网络或 TURN 穿透配置后重试');
        cleanup('timeout', true);
      }
    }, 25000);
  }

  function sendIceRestartOffer(reason) {
    if (!state || !state.pc || (state.phase !== 'active' && state.phase !== 'connecting')) return;
    const now = Date.now();
    if (now - (state.lastIceRestartAt || 0) < 2500) return;
    const callId = state.callId;
    const fp = state.fp;
    const pc = state.pc;
    if (pc.signalingState !== 'stable') return;
    state.lastIceRestartAt = now;
    (async () => {
      try {
        const offer = enhanceSdpForAntiLoss(await pc.createOffer({ iceRestart: true }));
        if (!state || state.callId !== callId || state.pc !== pc) return;
        await pc.setLocalDescription(offer);
        if (!state || state.callId !== callId || state.pc !== pc) return;
        await hooks.sendSignal(fp, { t: 'call-offer', callId, sdp: pc.localDescription, iceRestart: true, reason: reason || 'network' });
      } catch {}
    })();
  }

  function cleanup(outcome, notifyPeer) {
    if (!state) return;
    const finished = state;
    stopRing(finished);
    state = null;
    if (finished.timer) clearInterval(finished.timer);
    if (finished.statsTimer) clearInterval(finished.statsTimer);
    if (finished.connectingTimer) clearTimeout(finished.connectingTimer);
    if (finished.disconnectTimer) clearTimeout(finished.disconnectTimer);
    if (finished.iceBatchTimer) clearTimeout(finished.iceBatchTimer);
    try { window.CfwNative && window.CfwNative.setCallActive && window.CfwNative.setCallActive(false); } catch {}
    try { window.CfwNative && window.CfwNative.cancelNotification && window.CfwNative.cancelNotification('call'); } catch {}
    if (notifyPeer && hooks.sendSignal) {
      sendReliableCallControl(finished.fp, { t: 'call-hangup', callId: finished.callId, reason: outcome || 'ended' });
    }
    try { if (finished.localStream) finished.localStream.getTracks().forEach(t => t.stop()); } catch {}
    try { if (finished.pc) finished.pc.close(); } catch {}
    if (overlayEl) {
      const rv = overlayEl.querySelector('#cfwCallRemote'); if (rv) rv.srcObject = null;
      const ra = overlayEl.querySelector('#cfwCallRemoteAudio'); if (ra) ra.srcObject = null;
      const lv = overlayEl.querySelector('#cfwCallLocal'); if (lv) lv.srcObject = null;
      const pill = overlayEl.querySelector('#cfwCallNetPill'); if (pill) { pill.style.display = 'none'; pill.textContent = ''; }
    }
    renderUI();
    const durationSec = finished.startedAt ? Math.max(1, Math.floor((Date.now() - finished.startedAt) / 1000)) : 0;
    if (hooks.onCallLog) {
      try { hooks.onCallLog(finished.fp, { mode: finished.mode, durationSec, outcome: outcome || (durationSec ? 'completed' : 'cancelled') }); } catch {}
    }
  }

  async function acquireMedia(mode, facingMode, presetKey) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前环境不支持音视频采集');
    const preset = VIDEO_PRESETS[presetKey || getSavedPresetKey()] || VIDEO_PRESETS.hd;
    const audioOpts = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, sampleRate: 48000, channelCount: 1 };
    if (mode !== 'video') {
      return await navigator.mediaDevices.getUserMedia({ audio: audioOpts, video: false });
    }
    const videoOpts = {
      width: { ideal: preset.width },
      height: { ideal: preset.height },
      frameRate: { ideal: preset.fps, max: Math.max(preset.fps, 30) },
      facingMode: facingMode || 'user'
    };
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: audioOpts, video: videoOpts });
    } catch {
      // 低端机或特殊镜头不支持高分辨率/高帧率时优雅降级采集，确保通话不断
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: { width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 30 }, facingMode: facingMode || 'user' }
      });
    }
  }

  function startQualityMonitor(callId) {
    if (!state || state.callId !== callId) return;
    if (state.statsTimer) clearInterval(state.statsTimer);
    let prevRecv = 0, prevLost = 0, badStreak = 0, goodStreak = 0;
    state.statsTimer = setInterval(async () => {
      if (!state || state.callId !== callId || !state.pc || state.phase !== 'active') return;
      try {
        const report = await state.pc.getStats();
        let recv = 0, lost = 0, rttMs = null, outW = 0, outH = 0, outFps = 0, inW = 0, inH = 0, inFps = 0;
        report.forEach(s => {
          if (s.type === 'inbound-rtp' && (s.kind === 'video' || s.kind === 'audio')) {
            recv += Number(s.packetsReceived || 0);
            lost += Number(s.packetsLost || 0);
            if (s.kind === 'video') {
              if (s.frameWidth) inW = s.frameWidth;
              if (s.frameHeight) inH = s.frameHeight;
              if (s.framesPerSecond) inFps = Math.round(s.framesPerSecond);
            }
          } else if (s.type === 'outbound-rtp' && s.kind === 'video') {
            if (s.frameWidth) outW = s.frameWidth;
            if (s.frameHeight) outH = s.frameHeight;
            if (s.framesPerSecond) outFps = Math.round(s.framesPerSecond);
          } else if (s.type === 'candidate-pair' && s.state === 'succeeded' && s.nominated && Number.isFinite(s.currentRoundTripTime)) {
            rttMs = Math.round(s.currentRoundTripTime * 1000);
          }
        });
        const dRecv = Math.max(0, recv - prevRecv);
        const dLost = Math.max(0, lost - prevLost);
        prevRecv = recv; prevLost = lost;
        const lossPct = (dRecv + dLost) > 0 ? Math.min(100, Math.round((dLost / (dRecv + dLost)) * 100)) : 0;

        // 弱网防丢包自适应降档与恢复：连续 2 次丢包 >8% 或 RTT >450ms 自动降码率保流畅与语音 FEC
        const congested = lossPct > 8 || (rttMs !== null && rttMs > 450);
        const healthy = lossPct <= 2 && (rttMs === null || rttMs <= 180);
        if (congested) {
          badStreak++; goodStreak = 0;
          if (badStreak >= 2 && !state.throttled) {
            state.throttled = true;
            applySenderQuality(state.pc, state.presetKey || 'hd', true);
            applyReceiverJitterHint(state.pc, 0.18);
          }
        } else if (healthy) {
          goodStreak++; badStreak = 0;
          if (goodStreak >= 3 && state.throttled) {
            state.throttled = false;
            applySenderQuality(state.pc, state.presetKey || 'hd', false);
            applyReceiverJitterHint(state.pc, 0.06);
          }
        }

        const pill = overlayEl && overlayEl.querySelector('#cfwCallNetPill');
        if (pill) {
          const shortDim = Math.min(inW || outW || 0, inH || outH || 0);
          const fpsVal = inFps || outFps || 0;
          const parts = [];
          if (state.mode === 'video' && shortDim) parts.push(`${shortDim}p`);
          if (state.mode === 'video' && fpsVal) parts.push(`${fpsVal}fps`);
          if (rttMs !== null) parts.push(`${rttMs}ms`);
          parts.push(`丢包${lossPct}%`);
          if (state.throttled) parts.push('抗丢包');
          pill.textContent = parts.join(' · ');
          pill.className = 'cfw-call-net ' + (lossPct > 12 || (rttMs !== null && rttMs > 500) ? 'bad' : (lossPct > 4 || state.throttled ? 'warn' : 'good'));
          pill.style.display = 'inline-block';
        }
      } catch {}
    }, 2000);
  }

  function createCallPC(fp, callId) {
    const cfg = (hooks.getIceConfig && hooks.getIceConfig()) || RTC_CFG;
    const pc = new RTCPeerConnection(cfg);
    const remoteStream = new MediaStream();
    state.pc = pc;
    state.remoteStream = remoteStream;
    state.outIceQueue = [];
    pc.ontrack = ev => {
      if (ev.streams && ev.streams[0]) ev.streams[0].getTracks().forEach(t => { if (!remoteStream.getTracks().includes(t)) remoteStream.addTrack(t); });
      else if (ev.track && !remoteStream.getTracks().includes(ev.track)) remoteStream.addTrack(ev.track);
      const ov = ensureOverlay();
      const ra = ov.querySelector('#cfwCallRemoteAudio');
      if (ra) {
        if (ra.srcObject !== remoteStream) ra.srcObject = remoteStream;
        ra.play().catch(() => {});
      }
      renderUI();
    };
    pc.onicecandidate = ev => {
      if (ev.candidate && state && state.callId === callId) {
        const cand = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
        (state.outIceQueue || (state.outIceQueue = [])).push(cand);
        if (!state.iceBatchTimer) {
          state.iceBatchTimer = setTimeout(() => {
            if (!state || state.callId !== callId) return;
            state.iceBatchTimer = null;
            const candidates = (state.outIceQueue || []).splice(0);
            if (candidates.length && hooks.sendSignal) {
              hooks.sendSignal(fp, { t: 'call-ice-batch', callId, candidates }).catch(() => {});
            }
          }, 100);
        }
      }
    };
    const handleConnChange = () => {
      if (!state || state.callId !== callId) return;
      const cs = pc.connectionState;
      const ics = pc.iceConnectionState;
      if (cs === 'connected' || ics === 'connected' || ics === 'completed') {
        stopRing();
        if (state.connectingTimer) { clearTimeout(state.connectingTimer); state.connectingTimer = null; }
        if (state.disconnectTimer) { clearTimeout(state.disconnectTimer); state.disconnectTimer = null; }
        if (state.phase !== 'active') {
          state.phase = 'active';
          state.startedAt = Date.now();
          state.timer = setInterval(() => { if (overlayEl && state) updateStatusText(overlayEl); }, 1000);
          applySenderQuality(pc, state.presetKey || 'hd', !!state.throttled);
          applyReceiverJitterHint(pc, 0.06);
          startQualityMonitor(callId);
          try { window.CfwNative && window.CfwNative.setCallActive && window.CfwNative.setCallActive(true); } catch {}
          try { window.CfwNative && window.CfwNative.setSpeakerphone && window.CfwNative.setSpeakerphone(!!state.speakerOn); } catch {}
          renderUI();
        }
      } else if (cs === 'disconnected' || ics === 'disconnected') {
        if (!state.disconnectTimer) {
          if (state.dir === 'out') sendIceRestartOffer('disconnected');
          else setTimeout(() => {
            if (state && state.callId === callId && (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected')) {
              sendIceRestartOffer('disconnected-callee');
            }
          }, 2200);
          state.disconnectTimer = setTimeout(() => {
            if (!state || state.callId !== callId) return;
            state.disconnectTimer = null;
            const curCs = pc.connectionState, curIcs = pc.iceConnectionState;
            if (curCs !== 'connected' && curIcs !== 'connected' && curIcs !== 'completed') {
              hooks.onToast('通话连接已中断');
              cleanup('disconnected', true);
            }
          }, 15000);
        }
      } else if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
        cleanup('disconnected', true);
      }
    };
    pc.onconnectionstatechange = handleConnChange;
    pc.oniceconnectionstatechange = handleConnChange;
    return pc;
  }

  async function flushPendingIce() {
    if (!state || !state.pc || !state.pc.remoteDescription) return;
    for (const c of (state.pendingIce || []).splice(0)) {
      try { await state.pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
    }
  }

  async function startCall(fp, mode) {
    if (state) { hooks.onToast('当前已有进行中的通话'); return false; }
    if (hooks.canCall && !hooks.canCall(fp)) {
      hooks.onToast('仅本地信任好友与自有设备支持 P2P 音视频通话（请先升入本地账户）');
      return false;
    }
    const callMode = mode === 'video' ? 'video' : 'audio';
    const presetKey = getSavedPresetKey();
    let stream;
    try { stream = await acquireMedia(callMode, 'user', presetKey); }
    catch (err) { hooks.onToast('无法打开麦克风或摄像头：' + (err && err.message || err)); return false; }
    const callId = 'call-' + Math.random().toString(36).slice(2, 10);
    state = {
      callId, fp, peerName: hooks.peerName(fp), mode: callMode, dir: 'out', phase: 'ringing',
      pc: null, localStream: stream, remoteStream: null, muted: false, camOff: false, speakerOn: callMode === 'video', facingMode: 'user',
      presetKey, throttled: false,
      startedAt: null, timer: null, statsTimer: null, connectingTimer: null, disconnectTimer: null, iceBatchTimer: null, outIceQueue: [],
      pendingIce: [], stopRing: playRingTone(),
      ringTimer: setTimeout(() => { if (state && state.callId === callId && state.phase === 'ringing') { hooks.onToast('对方无应答'); cleanup('timeout', true); } }, 45000)
    };
    try { window.CfwNative && window.CfwNative.setCallActive && window.CfwNative.setCallActive(true); } catch {}
    renderUI();
    try {
      const res = await hooks.sendSignal(fp, { t: 'call-invite', callId, mode: callMode, ts: Date.now() });
      if (res && res.delivered === false) {
        hooks.onToast('对方当前不在线，无法呼叫');
        cleanup('offline', false);
        return false;
      }
    } catch (err) {
      hooks.onToast('呼叫发送失败：' + (err && err.message || err));
      cleanup('failed', false);
      return false;
    }
    return true;
  }

  async function acceptIncoming(forceMode) {
    if (!state || state.dir !== 'in' || state.phase !== 'ringing') return;
    stopRing();
    try { window.CfwNative && window.CfwNative.cancelNotification && window.CfwNative.cancelNotification('call'); } catch {}
    state.mode = forceMode || state.mode;
    state.speakerOn = state.mode === 'video';
    state.phase = 'connecting';
    armConnectingTimer(state.callId);
    renderUI();
    try {
      const hasLiveReusable = state.localStream
        && state.localStream.getAudioTracks().some(t => t.readyState === 'live')
        && (state.mode !== 'video' || state.localStream.getVideoTracks().some(t => t.readyState === 'live'));
      if (!hasLiveReusable) {
        if (state.localStream) {
          try { state.localStream.getTracks().forEach(t => t.stop()); } catch {}
        }
        state.localStream = await acquireMedia(state.mode, state.facingMode, state.presetKey);
      }
      const pc = createCallPC(state.fp, state.callId);
      state.localStream.getTracks().forEach(t => pc.addTrack(t, state.localStream));
      applyCodecPreferences(pc);
      await applySenderQuality(pc, state.presetKey || 'hd', false);
      const acceptRes = await hooks.sendSignal(state.fp, { t: 'call-accept', callId: state.callId, mode: state.mode });
      if (acceptRes && acceptRes.delivered === false) {
        hooks.onToast('对方已离线，无法建立通话');
        cleanup('offline', false);
        return;
      }
      renderUI();
    } catch (err) {
      hooks.onToast('接听失败：' + (err && err.message || err));
      cleanup('failed', true);
    }
  }

  async function cycleVideoQuality() {
    if (!state || state.mode !== 'video') return;
    const curIdx = PRESET_ORDER.indexOf(state.presetKey || 'hd');
    const nextKey = PRESET_ORDER[(curIdx + 1) % PRESET_ORDER.length];
    const preset = VIDEO_PRESETS[nextKey];
    state.presetKey = nextKey;
    state.throttled = false;
    savePresetKey(nextKey);
    try {
      const vt = state.localStream && state.localStream.getVideoTracks()[0];
      if (vt && typeof vt.applyConstraints === 'function') {
        await vt.applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: preset.fps, max: Math.max(preset.fps, 30) }
        }).catch(() => {});
      }
      if (state.pc) await applySenderQuality(state.pc, nextKey, false);
      hooks.onToast(`画质已切换：${preset.label}（${preset.fps}fps）`);
    } catch {}
    renderUI();
  }

  async function flipCamera() {
    if (!state || state.mode !== 'video') return;
    const nextFacing = state.facingMode === 'user' ? 'environment' : 'user';
    const preset = VIDEO_PRESETS[state.presetKey || 'hd'] || VIDEO_PRESETS.hd;
    try {
      let ns;
      try {
        ns = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: preset.width }, height: { ideal: preset.height }, frameRate: { ideal: preset.fps, max: Math.max(preset.fps, 30) }, facingMode: nextFacing },
          audio: false
        });
      } catch {
        ns = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 720 }, height: { ideal: 1280 }, frameRate: { ideal: 30 }, facingMode: nextFacing },
          audio: false
        });
      }
      const newTrack = ns.getVideoTracks()[0];
      const sender = state.pc && state.pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      if (state.localStream) {
        state.localStream.getVideoTracks().forEach(t => { t.stop(); state.localStream.removeTrack(t); });
        if (newTrack) state.localStream.addTrack(newTrack);
      }
      state.facingMode = nextFacing;
      if (state.pc) await applySenderQuality(state.pc, state.presetKey || 'hd', !!state.throttled);
      renderUI();
    } catch { hooks.onToast('切换摄像头失败'); }
  }

  async function handleAction(act) {
    if (!state) return;
    if (act === 'accept-video') return acceptIncoming(state.mode);
    if (act === 'accept-audio') return acceptIncoming('audio');
    if (act === 'reject') { sendReliableCallControl(state.fp, { t: 'call-reject', callId: state.callId }); return cleanup('rejected', false); }
    if (act === 'hangup') return cleanup(state.phase === 'active' ? 'completed' : 'cancelled', true);
    if (act === 'mute') {
      state.muted = !state.muted;
      if (state.localStream) state.localStream.getAudioTracks().forEach(t => { t.enabled = !state.muted; });
      return renderUI();
    }
    if (act === 'speaker') {
      state.speakerOn = !state.speakerOn;
      try { window.CfwNative && window.CfwNative.setSpeakerphone && window.CfwNative.setSpeakerphone(!!state.speakerOn); } catch {}
      return renderUI();
    }
    if (act === 'cam') {
      state.camOff = !state.camOff;
      if (state.localStream) state.localStream.getVideoTracks().forEach(t => { t.enabled = !state.camOff; });
      return renderUI();
    }
    if (act === 'quality' && state.mode === 'video') {
      return cycleVideoQuality();
    }
    if (act === 'flip' && state.mode === 'video') {
      return flipCamera();
    }
  }

  async function onSignal(fp, d) {
    if (!d || !d.t) return;
    if (d.t === 'call-invite') {
      const mode = d.mode === 'video' ? 'video' : 'audio';
      if (state) {
        if (state.fp === fp && state.callId === d.callId) return;
        // 双向同时呼叫 glare 确定性仲裁：me.fp < peerFp 保留呼出，另一方自动切换接听来电
        if (state.fp === fp && state.dir === 'out' && state.phase === 'ringing') {
          const meFp = getLocalFp();
          if (meFp && meFp < String(fp)) return;
          const prev = state;
          stopRing(prev);
          if (prev.timer) clearInterval(prev.timer);
          if (prev.statsTimer) clearInterval(prev.statsTimer);
          if (prev.connectingTimer) clearTimeout(prev.connectingTimer);
          if (prev.disconnectTimer) clearTimeout(prev.disconnectTimer);
          if (prev.iceBatchTimer) clearTimeout(prev.iceBatchTimer);
          try { if (prev.pc) prev.pc.close(); } catch {}
          let reusableStream = null;
          if (prev.localStream && (mode === 'audio' || prev.mode === 'video')) {
            if (mode === 'audio' && prev.mode === 'video') {
              prev.localStream.getVideoTracks().forEach(t => { try { t.stop(); } catch {} prev.localStream.removeTrack(t); });
            }
            reusableStream = prev.localStream;
          } else if (prev.localStream) {
            try { prev.localStream.getTracks().forEach(t => t.stop()); } catch {}
          }
          const peerName = hooks.peerName(fp);
          state = {
            callId: d.callId, fp, peerName, mode, dir: 'in', phase: 'ringing',
            pc: null, localStream: reusableStream, remoteStream: null, muted: false, camOff: false, speakerOn: mode === 'video', facingMode: prev.facingMode || 'user',
            presetKey: prev.presetKey || getSavedPresetKey(), throttled: false,
            startedAt: null, timer: null, statsTimer: null, connectingTimer: null, disconnectTimer: null, iceBatchTimer: null, outIceQueue: [],
            pendingIce: [], stopRing: null, ringTimer: null
          };
          acceptIncoming(mode);
          return;
        }
        sendReliableCallControl(fp, { t: 'call-reject', callId: d.callId, reason: 'busy' });
        return;
      }
      const peerName = hooks.peerName(fp);
      state = {
        callId: d.callId, fp, peerName, mode, dir: 'in', phase: 'ringing',
        pc: null, localStream: null, remoteStream: null, muted: false, camOff: false, speakerOn: mode === 'video', facingMode: 'user',
        presetKey: getSavedPresetKey(), throttled: false,
        startedAt: null, timer: null, statsTimer: null, connectingTimer: null, disconnectTimer: null, iceBatchTimer: null, outIceQueue: [],
        pendingIce: [], stopRing: playRingTone(),
        ringTimer: setTimeout(() => {
          if (state && state.callId === d.callId && state.phase === 'ringing') {
            hooks.onToast('来电已超时');
            cleanup('timeout', false);
          }
        }, 45000)
      };
      try { window.CfwNative && window.CfwNative.setCallActive && window.CfwNative.setCallActive(true); } catch {}
      try { window.CfwNative && window.CfwNative.haptic && window.CfwNative.haptic('msg'); } catch {}
      renderUI();
      const inBg = document.hidden || (window.CfwNative && typeof window.CfwNative.isForeground === 'function' && !window.CfwNative.isForeground());
      if (inBg && window.CfwNative) {
        const body = mode === 'video' ? '邀请你进行视频通话' : '邀请你进行语音通话';
        if (typeof window.CfwNative.notifyChat === 'function') {
          window.CfwNative.notifyChat(fp, peerName, body, 'call', 1);
        } else if (typeof window.CfwNative.notify === 'function') {
          window.CfwNative.notify(peerName, body, 'call');
        }
      }
      return;
    }
    if (!state || state.callId !== d.callId || state.fp !== fp) return;
    if (d.t === 'call-reject') { hooks.onToast(d.reason === 'busy' ? '对方正在通话中' : '对方已拒接'); return cleanup('rejected', false); }
    if (d.t === 'call-hangup') { hooks.onToast('通话已结束'); return cleanup('ended', false); }
    if (d.t === 'call-accept' && state.dir === 'out') {
      stopRing();
      if (d.mode === 'audio' && state.mode === 'video') {
        state.mode = 'audio';
        state.speakerOn = false;
        if (state.localStream) {
          state.localStream.getVideoTracks().forEach(t => { try { t.stop(); } catch {} state.localStream.removeTrack(t); });
        }
      }
      state.phase = 'connecting';
      armConnectingTimer(state.callId);
      renderUI();
      try {
        const pc = createCallPC(fp, state.callId);
        state.localStream.getTracks().forEach(t => pc.addTrack(t, state.localStream));
        applyCodecPreferences(pc);
        await applySenderQuality(pc, state.presetKey || 'hd', false);
        const offer = enhanceSdpForAntiLoss(await pc.createOffer());
        await pc.setLocalDescription(offer);
        const offerRes = await hooks.sendSignal(fp, { t: 'call-offer', callId: state.callId, sdp: pc.localDescription });
        if (offerRes && offerRes.delivered === false) {
          hooks.onToast('对方已离线，媒体连接失败');
          cleanup('offline', false);
          return;
        }
      } catch { hooks.onToast('建立媒体连接失败'); cleanup('failed', true); }
      return;
    }
    if (d.t === 'call-offer' && state.pc) {
      try {
        if (state.pc.signalingState === 'have-local-offer') {
          // 确定性 polite/impolite 仲裁（me.fp < peerFp 为 impolite），杜绝双向 iceRestart 双重 rollback
          const meFp = getLocalFp();
          const impolite = !!meFp && meFp < String(fp);
          if (impolite) return;
          await state.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        await state.pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
        await flushPendingIce();
        const answer = enhanceSdpForAntiLoss(await state.pc.createAnswer());
        await state.pc.setLocalDescription(answer);
        const ansRes = await hooks.sendSignal(fp, { t: 'call-answer', callId: state.callId, sdp: state.pc.localDescription });
        if (ansRes && ansRes.delivered === false && !d.iceRestart) {
          hooks.onToast('对方已离线，媒体应答失败');
          cleanup('offline', false);
          return;
        }
      } catch { if (!d.iceRestart) { hooks.onToast('媒体应答失败'); cleanup('failed', true); } }
      return;
    }
    if (d.t === 'call-answer' && state.pc) {
      if (state.pc.signalingState !== 'have-local-offer') return;
      try { await state.pc.setRemoteDescription(new RTCSessionDescription(d.sdp)); await flushPendingIce(); } catch {}
      return;
    }
    if (d.t === 'call-ice' && d.c) {
      if (state.pc && state.pc.remoteDescription) { try { await state.pc.addIceCandidate(new RTCIceCandidate(d.c)); } catch {} }
      else state.pendingIce.push(d.c);
      return;
    }
    if (d.t === 'call-ice-batch') {
      const list = Array.isArray(d.candidates) ? d.candidates : (Array.isArray(d.c) ? d.c : []);
      for (const c of list) {
        if (!c) continue;
        if (state.pc && state.pc.remoteDescription) { try { await state.pc.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
        else state.pendingIce.push(c);
      }
    }
  }

  function restartIce() {
    if (!state || !state.pc) return;
    const callId = state.callId;
    // 切网时信令 WS 可能刚触发重建，稍候 1.2s 与 3.5s 尝试发送 ICE 重启 Offer
    setTimeout(() => { if (state && state.callId === callId) sendIceRestartOffer('transport-change'); }, 1200);
    setTimeout(() => {
      if (state && state.callId === callId && state.pc && state.pc.connectionState !== 'connected') {
        sendIceRestartOffer('transport-change-retry');
      }
    }, 3800);
  }

  window.CFWCall = {
    configure(opts) { hooks = Object.assign(hooks, opts || {}); },
    startVoice(fp) { return startCall(fp, 'audio'); },
    startVideo(fp) { return startCall(fp, 'video'); },
    getVideoPreset() { return getSavedPresetKey(); },
    setVideoPreset(k) { if (VIDEO_PRESETS[k]) { savePresetKey(k); if (state) { state.presetKey = k; if (state.pc) applySenderQuality(state.pc, k, !!state.throttled); renderUI(); } } return getSavedPresetKey(); },
    onSignal,
    restartIce,
    isActive() { return !!state; },
    hangup() { cleanup('ended', true); }
  };
})();
