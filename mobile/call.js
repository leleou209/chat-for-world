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

  let state = null;
  let hooks = {
    sendSignal: null,
    canCall: null,
    getIceConfig: null,
    peerName: fp => fp,
    onToast: msg => console.log('[CFWCall]', msg),
    onCallLog: null,
    isMobile: true
  };
  let overlayEl = null;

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
      state.camOff ? '1' : '0'
    ].join('|');
    if (bar.dataset.barKey !== barKey) {
      bar.dataset.barKey = barKey;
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
        const offer = await pc.createOffer({ iceRestart: true });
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
    if (finished.connectingTimer) clearTimeout(finished.connectingTimer);
    if (finished.disconnectTimer) clearTimeout(finished.disconnectTimer);
    if (finished.iceBatchTimer) clearTimeout(finished.iceBatchTimer);
    try { window.CfwNative && window.CfwNative.setCallActive && window.CfwNative.setCallActive(false); } catch {}
    try { window.CfwNative && window.CfwNative.cancelNotification && window.CfwNative.cancelNotification('call'); } catch {}
    if (notifyPeer && hooks.sendSignal) {
      hooks.sendSignal(finished.fp, { t: 'call-hangup', callId: finished.callId, reason: outcome || 'ended' }).catch(() => {});
    }
    try { if (finished.localStream) finished.localStream.getTracks().forEach(t => t.stop()); } catch {}
    try { if (finished.pc) finished.pc.close(); } catch {}
    if (overlayEl) {
      const rv = overlayEl.querySelector('#cfwCallRemote'); if (rv) rv.srcObject = null;
      const ra = overlayEl.querySelector('#cfwCallRemoteAudio'); if (ra) ra.srcObject = null;
      const lv = overlayEl.querySelector('#cfwCallLocal'); if (lv) lv.srcObject = null;
    }
    renderUI();
    const durationSec = finished.startedAt ? Math.max(1, Math.floor((Date.now() - finished.startedAt) / 1000)) : 0;
    if (hooks.onCallLog) {
      try { hooks.onCallLog(finished.fp, { mode: finished.mode, durationSec, outcome: outcome || (durationSec ? 'completed' : 'cancelled') }); } catch {}
    }
  }

  async function acquireMedia(mode, facingMode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('当前环境不支持音视频采集');
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: mode === 'video' ? { width: { ideal: 720 }, height: { ideal: 1280 }, facingMode: facingMode || 'user' } : false
    });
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
              cleanup('disconnected', false);
            }
          }, 15000);
        }
      } else if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
        cleanup('disconnected', false);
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
    let stream;
    try { stream = await acquireMedia(callMode, 'user'); }
    catch (err) { hooks.onToast('无法打开麦克风或摄像头：' + (err && err.message || err)); return false; }
    const callId = 'call-' + Math.random().toString(36).slice(2, 10);
    state = {
      callId, fp, peerName: hooks.peerName(fp), mode: callMode, dir: 'out', phase: 'ringing',
      pc: null, localStream: stream, remoteStream: null, muted: false, camOff: false, speakerOn: callMode === 'video', facingMode: 'user',
      startedAt: null, timer: null, connectingTimer: null, disconnectTimer: null, iceBatchTimer: null, outIceQueue: [],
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
      state.localStream = await acquireMedia(state.mode, state.facingMode);
      const pc = createCallPC(state.fp, state.callId);
      state.localStream.getTracks().forEach(t => pc.addTrack(t, state.localStream));
      await hooks.sendSignal(state.fp, { t: 'call-accept', callId: state.callId, mode: state.mode });
      renderUI();
    } catch (err) {
      hooks.onToast('接听失败：' + (err && err.message || err));
      cleanup('failed', true);
    }
  }

  async function flipCamera() {
    if (!state || state.mode !== 'video') return;
    const nextFacing = state.facingMode === 'user' ? 'environment' : 'user';
    try {
      const ns = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 720 }, height: { ideal: 1280 }, facingMode: nextFacing },
        audio: false
      });
      const newTrack = ns.getVideoTracks()[0];
      const sender = state.pc && state.pc.getSenders().find(s => s.track && s.track.kind === 'video');
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      if (state.localStream) {
        state.localStream.getVideoTracks().forEach(t => { t.stop(); state.localStream.removeTrack(t); });
        if (newTrack) state.localStream.addTrack(newTrack);
      }
      state.facingMode = nextFacing;
      renderUI();
    } catch { hooks.onToast('切换摄像头失败'); }
  }

  async function handleAction(act) {
    if (!state) return;
    if (act === 'accept-video') return acceptIncoming(state.mode);
    if (act === 'accept-audio') return acceptIncoming('audio');
    if (act === 'reject') { hooks.sendSignal(state.fp, { t: 'call-reject', callId: state.callId }).catch(() => {}); return cleanup('rejected', false); }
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
    if (act === 'flip' && state.mode === 'video') {
      return flipCamera();
    }
  }

  async function onSignal(fp, d) {
    if (!d || !d.t) return;
    if (d.t === 'call-invite') {
      if (d.ts && Number.isFinite(Number(d.ts)) && Date.now() - Number(d.ts) > 30000) return;
      if (state) { hooks.sendSignal(fp, { t: 'call-reject', callId: d.callId, reason: 'busy' }).catch(() => {}); return; }
      const mode = d.mode === 'video' ? 'video' : 'audio';
      const peerName = hooks.peerName(fp);
      state = {
        callId: d.callId, fp, peerName, mode, dir: 'in', phase: 'ringing',
        pc: null, localStream: null, remoteStream: null, muted: false, camOff: false, speakerOn: mode === 'video', facingMode: 'user',
        startedAt: null, timer: null, connectingTimer: null, disconnectTimer: null, iceBatchTimer: null, outIceQueue: [],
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
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await hooks.sendSignal(fp, { t: 'call-offer', callId: state.callId, sdp: pc.localDescription });
      } catch { hooks.onToast('建立媒体连接失败'); cleanup('failed', true); }
      return;
    }
    if (d.t === 'call-offer' && state.pc) {
      try {
        if (state.pc.signalingState === 'have-local-offer') {
          await state.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        await state.pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
        await flushPendingIce();
        const answer = await state.pc.createAnswer();
        await state.pc.setLocalDescription(answer);
        await hooks.sendSignal(fp, { t: 'call-answer', callId: state.callId, sdp: state.pc.localDescription });
      } catch { if (!d.iceRestart) { hooks.onToast('媒体应答失败'); cleanup('failed', true); } }
      return;
    }
    if (d.t === 'call-answer' && state.pc) {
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
    onSignal,
    restartIce,
    isActive() { return !!state; },
    hangup() { cleanup('ended', true); }
  };
})();
