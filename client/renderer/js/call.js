/* ============================================================================
   chat for world · P2P 端到端加密流式语音/视频通话引擎（桌面端 + 屏幕共享）
   - 独立 RTCPeerConnection 承载音视频轨（DTLS-SRTP 端到端加密），绝不影响文字/文件数据通道
   - 严格遵守 P2P 本地隐私硬闸门：仅本地信任好友与自有设备可建链，云端陌生联系人零 ICE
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
      const wanted = [['useinbandfec', '1'], ['usedtx', '1'], ['stereo', '0'], ['maxaveragebitrate', '36000'], ['minptime', '10']];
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

  function applyDesktopMediaQuality(pc, throttled) {
    if (!pc || typeof pc.getSenders !== 'function') return;
    try {
      if (typeof pc.getTransceivers === 'function' && typeof RTCRtpReceiver !== 'undefined' && typeof RTCRtpReceiver.getCapabilities === 'function') {
        const caps = RTCRtpReceiver.getCapabilities('video');
        if (caps && Array.isArray(caps.codecs) && caps.codecs.length) {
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
        }
      }
    } catch {}
    pc.getSenders().forEach(sender => {
      const track = sender && sender.track;
      if (!track || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') return;
      try {
        const params = sender.getParameters();
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        if (track.kind === 'audio') {
          try { if ('contentHint' in track) track.contentHint = 'speech'; } catch {}
          params.encodings[0].maxBitrate = 40000;
          params.encodings[0].priority = 'high';
          params.encodings[0].networkPriority = 'high';
        } else if (track.kind === 'video') {
          try { if ('contentHint' in track) track.contentHint = 'motion'; } catch {}
          params.encodings[0].maxBitrate = throttled ? 800000 : 1800000;
          params.encodings[0].maxFramerate = throttled ? 24 : 30;
          params.encodings[0].scaleResolutionDownBy = throttled ? 1.5 : 1.0;
          params.degradationPreference = 'maintain-framerate';
        }
        sender.setParameters(params).catch(() => {});
      } catch {}
    });
  }

  let state = null; // { callId, fp, peerName, mode: 'audio'|'video', dir: 'out'|'in', phase: 'ringing'|'connecting'|'active', pc, localStream, remoteStream, screenTrack, muted, camOff, startedAt, timer, pendingIce, ringTimer, connectingTimer, disconnectTimer, iceBatchQueue, iceBatchTimer }
  let hooks = {
    sendSignal: null,
    canCall: null,
    getIceConfig: null,
    getMyFp: null,
    peerName: fp => fp,
    onToast: msg => console.log('[CFWCall]', msg),
    onCallLog: null,
    isMobile: false
  };

  function myFp() {
    try {
      if (typeof hooks.getMyFp === 'function') return String(hooks.getMyFp() || '');
      if (window.NET && window.NET.me && window.NET.me.fp) return String(window.NET.me.fp);
    } catch {}
    return '';
  }

  // 确定性冲突仲裁（me.fp < peerFp 为胜出/impolite 方；自有设备按 deviceId 字典序）
  function isTieBreakerWinner(peerFp) {
    const meId = myFp();
    const peerId = String(peerFp || '');
    if (peerId.startsWith('self:')) {
      const myDev = (window.NET && window.NET.me && window.NET.me.deviceId) ? String(window.NET.me.deviceId) : '';
      if (myDev) return myDev < peerId.slice(5);
    }
    if (meId && peerId && meId !== peerId) return meId < peerId;
    return false;
  }

  function sendSignalWithRetries(fp, payload, delays = [0, 800, 2000]) {
    if (!hooks.sendSignal || !fp || !payload) return;
    let delivered = false;
    delays.forEach(delay => {
      const attempt = () => {
        if (delivered || !hooks.sendSignal) return;
        Promise.resolve(hooks.sendSignal(fp, payload))
          .then(res => {
            if (res && res.delivered === true) delivered = true;
          })
          .catch(() => {});
      };
      if (delay <= 0) attempt();
      else setTimeout(attempt, delay);
    });
  }

  let overlayEl = null;
  let lastBarSig = '';

  function fmtDur(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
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
        .cfw-call-ov { position:fixed; inset:0; z-index:9990; background:rgba(9,16,28,.94); color:#f8fafc; display:flex; flex-direction:column; align-items:center; justify-content:space-between; padding:28px 20px 32px; backdrop-filter:blur(12px); }
        .cfw-call-ov.hidden { display:none; }
        .cfw-call-head { text-align:center; z-index:2; }
        .cfw-call-name { font-size:22px; font-weight:700; margin-bottom:6px; }
        .cfw-call-sub { font-size:13px; color:#94a3b8; display:flex; align-items:center; justify-content:center; gap:8px; }
        .cfw-call-e2e { font-size:11px; padding:2px 8px; border-radius:999px; background:rgba(16,185,129,.18); color:#34d399; }
        .cfw-call-stage { position:relative; width:100%; max-width:920px; flex:1; margin:16px 0; border-radius:16px; overflow:hidden; background:#0f172a; display:flex; align-items:center; justify-content:center; }
        .cfw-call-remote { width:100%; height:100%; object-fit:cover; background:#0f172a; }
        .cfw-call-local { position:absolute; right:14px; bottom:14px; width:156px; max-width:32%; aspect-ratio:4/3; border-radius:12px; object-fit:cover; border:2px solid rgba(255,255,255,.35); background:#1e293b; box-shadow:0 8px 24px rgba(0,0,0,.45); }
        .cfw-call-av { width:92px; height:92px; border-radius:50%; background:linear-gradient(135deg,#0ea5e9,#2563eb); display:flex; align-items:center; justify-content:center; font-size:36px; font-weight:700; }
        .cfw-call-bar { display:flex; flex-wrap:wrap; gap:14px; justify-content:center; z-index:2; }
        .cfw-call-btn { min-width:54px; height:54px; padding:0 16px; border-radius:999px; border:none; background:rgba(255,255,255,.14); color:#fff; font-size:14px; font-weight:600; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px; transition:transform .12s, background .15s; }
        .cfw-call-btn:active { transform:scale(.95); }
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
        <audio id="cfwCallRemoteAudio" autoplay playsinline style="position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;"></audio>
        <div id="cfwCallAvatar" class="cfw-call-av" style="display:none;"></div>
        <video id="cfwCallLocal" class="cfw-call-local" autoplay playsinline muted></video>
      </div>
      <div class="cfw-call-bar" id="cfwCallBar"></div>
    `;
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function updateCallStatusText() {
    if (!overlayEl || !state) return;
    const statusEl = overlayEl.querySelector('#cfwCallStatus');
    if (!statusEl) return;
    const modeLabel = state.mode === 'video' ? '视频通话' : '语音通话';
    if (state.phase === 'ringing') {
      statusEl.textContent = state.dir === 'in' ? `邀请你进行${modeLabel}...` : `正在呼叫（${modeLabel}）...`;
    } else if (state.phase === 'connecting') {
      statusEl.textContent = '正在建立 P2P 加密媒体通道...';
    } else {
      const sec = state.startedAt ? Math.floor((Date.now() - state.startedAt) / 1000) : 0;
      statusEl.textContent = `${modeLabel} · ${fmtDur(sec)}`;
    }
  }

  function renderUI() {
    const ov = ensureOverlay();
    if (!state) {
      ov.classList.add('hidden');
      lastBarSig = '';
      const bar = ov.querySelector('#cfwCallBar');
      if (bar) bar.innerHTML = '';
      return;
    }
    ov.classList.remove('hidden');
    const nameEl = ov.querySelector('#cfwCallName');
    const remoteVid = ov.querySelector('#cfwCallRemote');
    const remoteAudio = ov.querySelector('#cfwCallRemoteAudio');
    const localVid = ov.querySelector('#cfwCallLocal');
    const avEl = ov.querySelector('#cfwCallAvatar');
    const bar = ov.querySelector('#cfwCallBar');

    nameEl.textContent = state.peerName || state.fp;
    updateCallStatusText();

    const hasRemoteVideo = state.remoteStream && state.remoteStream.getVideoTracks().some(t => t.enabled && t.readyState === 'live');
    remoteVid.style.display = hasRemoteVideo ? 'block' : 'none';
    avEl.style.display = hasRemoteVideo ? 'none' : 'flex';
    avEl.textContent = String(state.peerName || '友').slice(0, 1).toUpperCase();
    if (state.remoteStream && remoteVid.srcObject !== state.remoteStream) {
      remoteVid.srcObject = state.remoteStream;
      remoteVid.play().catch(() => {});
    }
    if (remoteAudio && state.remoteStream && remoteAudio.srcObject !== state.remoteStream) {
      remoteAudio.srcObject = state.remoteStream;
      remoteAudio.play().catch(() => {});
    }

    const hasLocalVideo = state.localStream && state.localStream.getVideoTracks().some(t => t.enabled && t.readyState === 'live') && !state.camOff;
    localVid.style.display = hasLocalVideo ? 'block' : 'none';
    if (state.localStream && localVid.srcObject !== state.localStream) {
      localVid.srcObject = state.localStream;
      localVid.play().catch(() => {});
    }

    const barSig = [
      state.phase,
      state.dir,
      state.mode,
      state.muted ? 1 : 0,
      state.camOff ? 1 : 0,
      state.screenTrack ? 1 : 0,
      hooks.isMobile ? 1 : 0
    ].join('|');
    if (barSig !== lastBarSig) {
      lastBarSig = barSig;
      if (state.phase === 'ringing' && state.dir === 'in') {
        bar.innerHTML = `
          <button class="cfw-call-btn accept" data-act="accept-video">${state.mode === 'video' ? '📹 接听视频' : '📞 接听语音'}</button>
          ${state.mode === 'video' ? '<button class="cfw-call-btn" data-act="accept-audio">📞 仅语音接听</button>' : ''}
          <button class="cfw-call-btn hangup" data-act="reject">拒绝</button>
        `;
      } else {
        bar.innerHTML = `
          <button class="cfw-call-btn ${state.muted ? 'on' : ''}" data-act="mute">${state.muted ? '🔇 已静音' : '🎙 静音'}</button>
          ${state.mode === 'video' ? `<button class="cfw-call-btn ${state.camOff ? 'on' : ''}" data-act="cam">${state.camOff ? '📷 摄像头关' : '📹 摄像头开'}</button>` : ''}
          ${!hooks.isMobile && state.mode === 'video' && state.phase === 'active' ? `<button class="cfw-call-btn ${state.screenTrack ? 'on' : ''}" data-act="screen">${state.screenTrack ? '🖥 停止共享' : '🖥 共享屏幕'}</button>` : ''}
          ${hooks.isMobile && state.mode === 'video' && state.phase === 'active' ? '<button class="cfw-call-btn" data-act="flip">🔄 翻转镜头</button>' : ''}
          <button class="cfw-call-btn hangup" data-act="hangup">挂断</button>
        `;
      }
      bar.querySelectorAll('button').forEach(btn => {
        btn.onclick = () => handleAction(btn.dataset.act);
      });
    }
  }

  function stopRing(target) {
    const s = target || state;
    if (s && s.stopRing) { try { s.stopRing(); } catch {} s.stopRing = null; }
    if (s && s.ringTimer) { clearTimeout(s.ringTimer); s.ringTimer = null; }
  }

  function clearCallTimers(target) {
    const s = target || state;
    if (!s) return;
    if (s.connectingTimer) { clearTimeout(s.connectingTimer); s.connectingTimer = null; }
    if (s.disconnectTimer) { clearTimeout(s.disconnectTimer); s.disconnectTimer = null; }
    if (s.iceBatchTimer) { clearTimeout(s.iceBatchTimer); s.iceBatchTimer = null; }
  }

  function startConnectingTimer(callId) {
    if (!state || state.callId !== callId) return;
    if (state.connectingTimer) clearTimeout(state.connectingTimer);
    state.connectingTimer = setTimeout(() => {
      if (state && state.callId === callId && state.phase === 'connecting') {
        hooks.onToast('媒体连接超时，请检查网络后重试');
        cleanup('timeout', true);
      }
    }, 20000);
  }

  function cleanup(outcome, notifyPeer) {
    if (!state) return;
    const finished = state;
    stopRing(finished);
    clearCallTimers(finished);
    state = null;
    if (finished.timer) clearInterval(finished.timer);
    if (notifyPeer && hooks.sendSignal) {
      sendSignalWithRetries(finished.fp, { t: 'call-hangup', callId: finished.callId, reason: outcome || 'ended' }, [0, 800, 2000]);
    }
    try { if (finished.screenTrack) finished.screenTrack.stop(); } catch {}
    try { if (finished.localStream) finished.localStream.getTracks().forEach(t => t.stop()); } catch {}
    try { if (finished.pc) finished.pc.close(); } catch {}
    const ov = overlayEl;
    if (ov) {
      const rv = ov.querySelector('#cfwCallRemote'); if (rv) rv.srcObject = null;
      const ra = ov.querySelector('#cfwCallRemoteAudio'); if (ra) ra.srcObject = null;
      const lv = ov.querySelector('#cfwCallLocal'); if (lv) lv.srcObject = null;
    }
    renderUI();
    const durationSec = finished.startedAt ? Math.max(1, Math.floor((Date.now() - finished.startedAt) / 1000)) : 0;
    if (hooks.onCallLog) {
      try { hooks.onCallLog(finished.fp, { mode: finished.mode, durationSec, outcome: outcome || (durationSec ? 'completed' : 'cancelled') }); } catch {}
    }
  }

  async function acquireMedia(mode, facingMode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前环境不支持音视频采集');
    }
    const constraints = {
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, sampleRate: 48000, channelCount: 1 },
      video: mode === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 }, facingMode: facingMode || 'user' } : false
    };
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: mode === 'video' ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: facingMode || 'user' } : false
      });
    }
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

  function createCallPC(fp, callId) {
    const cfg = (hooks.getIceConfig && hooks.getIceConfig()) || RTC_CFG;
    const pc = new RTCPeerConnection(cfg);
    const remoteStream = new MediaStream();
    state.pc = pc;
    state.remoteStream = remoteStream;
    state.iceBatchQueue = [];
    state.iceBatchTimer = null;

    pc.ontrack = ev => {
      if (ev.streams && ev.streams[0]) {
        ev.streams[0].getTracks().forEach(t => { if (!remoteStream.getTracks().includes(t)) remoteStream.addTrack(t); });
      } else if (ev.track) {
        if (!remoteStream.getTracks().includes(ev.track)) remoteStream.addTrack(ev.track);
      }
      const ov = ensureOverlay();
      const rv = ov.querySelector('#cfwCallRemote');
      const ra = ov.querySelector('#cfwCallRemoteAudio');
      if (rv) {
        if (rv.srcObject !== remoteStream) rv.srcObject = remoteStream;
        rv.play().catch(() => {});
      }
      if (ra) {
        if (ra.srcObject !== remoteStream) ra.srcObject = remoteStream;
        ra.play().catch(() => {});
      }
      renderUI();
    };
    pc.onicecandidate = ev => {
      if (ev.candidate && state && state.callId === callId) {
        const cand = ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate;
        (state.iceBatchQueue || (state.iceBatchQueue = [])).push(cand);
        if (!state.iceBatchTimer) {
          state.iceBatchTimer = setTimeout(() => {
            if (!state || state.callId !== callId) return;
            state.iceBatchTimer = null;
            const candidates = (state.iceBatchQueue || []).splice(0);
            if (candidates.length) {
              hooks.sendSignal(fp, { t: 'call-ice-batch', callId, candidates }).catch(() => {});
            }
          }, 100);
        }
      }
    };
    const handleConnState = () => {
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
          state.timer = setInterval(updateCallStatusText, 1000);
          applyDesktopMediaQuality(pc, false);
          renderUI();
        }
      } else if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
        cleanup('disconnected', true);
      } else if (cs === 'disconnected' || ics === 'disconnected') {
        if (!state.disconnectTimer) {
          if (isTieBreakerWinner(fp)) sendIceRestartOffer('disconnected');
          else setTimeout(() => {
            if (state && state.callId === callId && (pc.connectionState === 'disconnected' || pc.iceConnectionState === 'disconnected')) {
              sendIceRestartOffer('disconnected-callee');
            }
          }, 2200);
          state.disconnectTimer = setTimeout(() => {
            if (!state || state.callId !== callId) return;
            if (['disconnected', 'failed', 'closed'].includes(pc.connectionState) || ['disconnected', 'failed', 'closed'].includes(pc.iceConnectionState)) {
              cleanup('disconnected', true);
            }
          }, 15000);
        }
      }
    };
    pc.onconnectionstatechange = handleConnState;
    pc.oniceconnectionstatechange = handleConnState;
    return pc;
  }

  async function flushPendingIce() {
    if (!state || !state.pc || !state.pc.remoteDescription) return;
    const list = (state.pendingIce || []).splice(0);
    for (const c of list) {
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
    try {
      stream = await acquireMedia(callMode);
    } catch (err) {
      hooks.onToast('无法打开麦克风或摄像头：' + (err && err.message || err));
      return false;
    }
    const callId = 'call-' + Math.random().toString(36).slice(2, 10);
    state = {
      callId, fp, peerName: hooks.peerName(fp), mode: callMode, dir: 'out', phase: 'ringing',
      pc: null, localStream: stream, remoteStream: null, screenTrack: null,
      muted: false, camOff: false, facingMode: 'user', startedAt: null, timer: null, pendingIce: [],
      connectingTimer: null, disconnectTimer: null, iceBatchQueue: [], iceBatchTimer: null,
      stopRing: playRingTone(),
      ringTimer: setTimeout(() => { if (state && state.callId === callId && state.phase === 'ringing') { hooks.onToast('对方无应答'); cleanup('timeout', true); } }, 45000)
    };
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
    const useMode = forceMode || state.mode;
    state.mode = useMode;
    state.phase = 'connecting';
    startConnectingTimer(state.callId);
    renderUI();
    try {
      state.localStream = await acquireMedia(useMode, state.facingMode);
      const pc = createCallPC(state.fp, state.callId);
      state.localStream.getTracks().forEach(t => pc.addTrack(t, state.localStream));
      const res = await hooks.sendSignal(state.fp, { t: 'call-accept', callId: state.callId, mode: useMode });
      if (res && res.delivered === false) {
        hooks.onToast('对方已离线，无法接听通话');
        cleanup('offline', false);
        return;
      }
      renderUI();
    } catch (err) {
      hooks.onToast('接听失败：' + (err && err.message || err));
      cleanup('failed', true);
    }
  }

  async function handleAction(act) {
    if (!state) return;
    if (act === 'accept-video') return acceptIncoming(state.mode);
    if (act === 'accept-audio') return acceptIncoming('audio');
    if (act === 'reject') {
      sendSignalWithRetries(state.fp, { t: 'call-reject', callId: state.callId }, [0, 800, 2000]);
      return cleanup('rejected', false);
    }
    if (act === 'hangup') return cleanup(state.phase === 'active' ? 'completed' : 'cancelled', true);
    if (act === 'mute') {
      state.muted = !state.muted;
      if (state.localStream) state.localStream.getAudioTracks().forEach(t => { t.enabled = !state.muted; });
      return renderUI();
    }
    if (act === 'cam') {
      state.camOff = !state.camOff;
      if (state.localStream) state.localStream.getVideoTracks().forEach(t => { t.enabled = !state.camOff; });
      return renderUI();
    }
    if (act === 'screen' && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
      if (state.screenTrack) {
        state.screenTrack.stop();
        state.screenTrack = null;
        const camTrack = state.localStream && state.localStream.getVideoTracks()[0];
        const sender = state.pc && state.pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender && camTrack) await sender.replaceTrack(camTrack);
        return renderUI();
      }
      try {
        const disp = await navigator.mediaDevices.getDisplayMedia({ video: true });
        const track = disp.getVideoTracks()[0];
        state.screenTrack = track;
        const sender = state.pc && state.pc.getSenders().find(s => s.track && s.track.kind === 'video');
        if (sender) await sender.replaceTrack(track);
        track.onended = () => { if (state && state.screenTrack === track) handleAction('screen'); };
        renderUI();
      } catch {}
      return;
    }
    if (act === 'flip' && state.mode === 'video') {
      const nextFacing = state.facingMode === 'user' ? 'environment' : 'user';
      try {
        const ns = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: nextFacing },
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
      } catch (err) {
        hooks.onToast('切换摄像头失败');
      }
    }
  }

  async function onSignal(fp, d) {
    if (!d || !d.t) return;
    if (d.t === 'call-invite') {
      if (state) {
        // 双方同时呼叫同一对端（call glare）：确定性仲裁 me.fp < peerFp 胜出；败方自动让出并无缝接听胜方来电
        if (state.fp === fp && state.dir === 'out' && state.phase === 'ringing') {
          if (isTieBreakerWinner(fp)) {
            return;
          }
          const prevMode = state.mode;
          const prevStream = state.localStream;
          stopRing(state);
          clearCallTimers(state);
          try { if (prevStream) prevStream.getTracks().forEach(t => t.stop()); } catch {}
          const inMode = d.mode === 'video' ? 'video' : 'audio';
          const useMode = (prevMode === 'video' && inMode === 'video') ? 'video' : 'audio';
          state = {
            callId: d.callId, fp, peerName: hooks.peerName(fp), mode: inMode, dir: 'in', phase: 'ringing',
            pc: null, localStream: null, remoteStream: null, screenTrack: null,
            muted: false, camOff: false, facingMode: 'user', startedAt: null, timer: null, pendingIce: [],
            connectingTimer: null, disconnectTimer: null, iceBatchQueue: [], iceBatchTimer: null,
            stopRing: null, ringTimer: null
          };
          renderUI();
          acceptIncoming(useMode);
          return;
        }
        sendSignalWithRetries(fp, { t: 'call-reject', callId: d.callId, reason: 'busy' }, [0, 800, 2000]);
        return;
      }
      const mode = d.mode === 'video' ? 'video' : 'audio';
      const peerName = hooks.peerName(fp);
      state = {
        callId: d.callId, fp, peerName, mode, dir: 'in', phase: 'ringing',
        pc: null, localStream: null, remoteStream: null, screenTrack: null,
        muted: false, camOff: false, facingMode: 'user', startedAt: null, timer: null, pendingIce: [],
        connectingTimer: null, disconnectTimer: null, iceBatchQueue: [], iceBatchTimer: null,
        stopRing: playRingTone(),
        ringTimer: setTimeout(() => {
          if (state && state.callId === d.callId && state.phase === 'ringing') {
            hooks.onToast('来电已超时未接');
            cleanup('timeout', false);
          }
        }, 45000)
      };
      renderUI();
      if (document.hidden && window.CfwNative && window.CfwNative.notify) {
        window.CfwNative.notify(peerName, mode === 'video' ? '邀请你进行视频通话' : '邀请你进行语音通话', 'call');
      }
      return;
    }
    if (!state || state.callId !== d.callId || state.fp !== fp) return;

    if (d.t === 'call-reject') {
      hooks.onToast(d.reason === 'busy' ? '对方正在通话中' : '对方已拒接');
      return cleanup('rejected', false);
    }
    if (d.t === 'call-hangup') {
      hooks.onToast('通话已结束');
      return cleanup('ended', false);
    }
    if (d.t === 'call-accept' && state.dir === 'out') {
      stopRing();
      if (d.mode === 'audio' && state.mode === 'video') {
        state.mode = 'audio';
        if (state.localStream) {
          state.localStream.getVideoTracks().forEach(t => { try { t.stop(); } catch {} state.localStream.removeTrack(t); });
        }
      }
      state.phase = 'connecting';
      startConnectingTimer(state.callId);
      renderUI();
      try {
        const pc = createCallPC(fp, state.callId);
        state.localStream.getTracks().forEach(t => pc.addTrack(t, state.localStream));
        applyDesktopMediaQuality(pc, false);
        const offer = enhanceSdpForAntiLoss(await pc.createOffer());
        await pc.setLocalDescription(offer);
        const res = await hooks.sendSignal(fp, { t: 'call-offer', callId: state.callId, sdp: pc.localDescription });
        if (res && res.delivered === false) {
          hooks.onToast('对方已离线，建立媒体连接失败');
          cleanup('offline', false);
          return;
        }
      } catch (err) {
        hooks.onToast('建立媒体连接失败');
        cleanup('failed', true);
      }
      return;
    }
    if (d.t === 'call-offer' && state.pc) {
      try {
        if (state.pc.signalingState === 'have-local-offer') {
          if (isTieBreakerWinner(fp)) {
            return; // 确定性 iceRestart/offer glare 仲裁：impolite 方保留己方 offer
          }
          await state.pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
        }
        await state.pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
        await flushPendingIce();
        const answer = enhanceSdpForAntiLoss(await state.pc.createAnswer());
        await state.pc.setLocalDescription(answer);
        const res = await hooks.sendSignal(fp, { t: 'call-answer', callId: state.callId, sdp: state.pc.localDescription });
        if (res && res.delivered === false) {
          if (!d.iceRestart) {
            hooks.onToast('对方已离线，媒体应答未送达');
            cleanup('offline', false);
          }
          return;
        }
      } catch (err) {
        if (!d.iceRestart) {
          hooks.onToast('媒体应答失败');
          cleanup('failed', true);
        }
      }
      return;
    }
    if (d.t === 'call-answer' && state.pc) {
      try {
        if (state.pc.signalingState !== 'have-local-offer') return;
        await state.pc.setRemoteDescription(new RTCSessionDescription(d.sdp));
        await flushPendingIce();
      } catch {}
      return;
    }
    if (d.t === 'call-ice' && d.c) {
      if (state.pc && state.pc.remoteDescription) {
        try { await state.pc.addIceCandidate(new RTCIceCandidate(d.c)); } catch {}
      } else {
        state.pendingIce.push(d.c);
      }
      return;
    }
    if (d.t === 'call-ice-batch' && Array.isArray(d.candidates)) {
      for (const c of d.candidates) {
        if (!c) continue;
        if (state.pc && state.pc.remoteDescription) {
          try { await state.pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
        } else {
          state.pendingIce.push(c);
        }
      }
      return;
    }
  }

  function restartIce() {
    if (!state || !state.pc) return;
    const callId = state.callId;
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
