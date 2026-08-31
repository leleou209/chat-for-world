/* net.js — chat for world 网络层（B7 信令 / B8 WebRTC / B9 E2E 加密 / B10 中继兜底）
   依赖：window.cfw.crypto.shared(peerPub) 由主进程 ECDH 派生对称密钥；
   app.js 通过 NET.hooks 注入回调，NET.registerPeer 登记好友的 code/pub。 */
(function () {
  let API = 'https://chat-for-world-server.leleou209.workers.dev'; // B17：由当前服务器动态切换

  const NET = {
    me: { code: null, fp: null },
    signalWs: null, relayWs: null,
    peers: {},      // fp -> {pc, dc, status}
    peerCodes: {},  // fp -> 对方身份码（路由用）
    peerPubs: {},   // fp -> 对方 X25519 公钥（ECDH 用）
    peerNames: {},  // fp -> 昵称
    keys: {},       // fp -> CryptoKey
    hooks: {},      // onFriendAdd / onMessage / onStatus / onSpace
    started: false
  };
  window.NET = NET;

  function normalizeApi(base) {
    let u = String(base || '').trim().replace(/\/+$/, '');
    if (u.startsWith('wss://')) u = 'https://' + u.slice(6);
    if (u.startsWith('ws://')) u = 'http://' + u.slice(5);
    return u || 'https://chat-for-world-server.leleou209.workers.dev';
  }
  NET.setApi = function (base) { API = normalizeApi(base); };

  /* ---------- WS（B7 信令 + B10 中继共用连接管理） ---------- */
  function wsConnect(kind, ondata) {
    const url = API.replace('http', 'ws') + '/' + kind + '/ws?code=' + encodeURIComponent(NET.me.code);
    const ws = new WebSocket(url);
    ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.from === '__server__') return; route(m); } catch (err) { } };
    ws.onclose = () => { setTimeout(() => { if (NET.started) wsConnect(kind, ondata); }, 3000); }; // 断线自动重连
    ws.onerror = () => { try { ws.close(); } catch (e) { } };
    return ws;
  }

  NET.init = function ({ code, fp }) {
    // 保留 setMe 已登记的昵称与公钥；初始化网络连接不能抹掉本机身份。
    NET.me = Object.assign({}, NET.me, { code, fp });
    NET.started = true;
    NET.signalWs = wsConnect('signal', route);
    NET.relayWs = wsConnect('relay', route);
  };
  NET.stop = function () {
    NET.started = false;
    [NET.signalWs, NET.relayWs].forEach(ws => { try { if (ws) ws.close(); } catch (e) { } });
    NET.signalWs = NET.relayWs = null;
    Object.keys(NET.peers).forEach(fp => { try { NET.peers[fp].pc && NET.peers[fp].pc.close(); } catch (e) { } });
    NET.peers = {};
  };

  NET.registerPeer = function (fp, { code, pub, name }) {
    if (code) NET.peerCodes[fp] = code;
    if (pub) NET.peerPubs[fp] = pub;
    if (name) NET.peerNames[fp] = name;
    delete NET.keys[fp]; // 公钥变更时重派生
  };

  async function signalSend(toFp, data) {
    const to = NET.peerCodes[toFp];
    if (!to) throw new Error('缺少对方身份码（路由不可达）');
    const r = await fetch(API + '/signal/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to, from: NET.me.fp, data })
    });
    if (!r.ok) throw new Error('信令发送失败（HTTP ' + r.status + '）');
  }

  /* ---------- 分发 ---------- */
  function route(m) {
    const fp = m.from, d = m.data || {};
    if (d.t === 'friend-add') { NET.hooks.onFriendAdd && NET.hooks.onFriendAdd(fp, d.from); return; }
    if (d.t === 'relay') { handleEnvelope(fp, d.env, 'relay'); return; }
    if (d.t === 'sdp' || d.t === 'sdp-a' || d.t === 'ice') { handleSignal(fp, d); return; }
    if (d.t === 'space') { NET.hooks.onSpace && NET.hooks.onSpace(fp, d.space); return; }
    if (d.t === 'space-req') { NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp); return; }
    if (d.t === 'msg' || d.t === 'read' || d.t === 'typing') { handleEnvelope(fp, d, 'direct'); return; }
  }

  /* ---------- E2E 加密（B9） ---------- */
  function b64ToBuf(b) { const s = b.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  function bufToB64(u) { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s); }

  async function keyFor(fp) {
    if (NET.keys[fp]) return NET.keys[fp];
    const registered = NET.peerPubs[fp];
    const pub = typeof registered === 'string' ? registered : registered && registered.x25519;
    if (!pub) throw new Error('缺少对方 X25519 公钥');
    const raw = await window.cfw.crypto.shared(pub); // 主进程 ECDH+SHA256 → 32B
    const k = await crypto.subtle.importKey('raw', b64ToBuf(raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
    NET.keys[fp] = k;
    return k;
  }
  async function encryptFor(fp, obj) {
    const k = await keyFor(fp);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify(obj)));
    return { iv: bufToB64(iv), ct: bufToB64(new Uint8Array(ct)) };
  }
  async function decryptFrom(fp, env) {
    const k = await keyFor(fp);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(env.iv) }, k, b64ToBuf(env.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  /* ---------- WebRTC 直连（B8） ---------- */
  const RTC_CFG = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }] };

  function wireDC(fp, dc) {
    const p = (NET.peers[fp] = NET.peers[fp] || {});
    p.dc = dc;
    dc.onopen = () => { p.status = 'direct'; NET.hooks.onStatus && NET.hooks.onStatus(fp, 'direct'); };
    dc.onmessage = e => { try { handleEnvelope(fp, JSON.parse(e.data), 'direct'); } catch (err) { } };
    dc.onclose = () => { if (NET.peers[fp]) { NET.peers[fp].status = 'offline'; NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline'); } };
  }
  function ensurePC(fp) {
    let p = NET.peers[fp];
    if (p && p.pc && p.pc.connectionState !== 'closed') return p;
    const pc = new RTCPeerConnection(RTC_CFG);
    pc.onicecandidate = e => { if (e.candidate) signalSend(fp, { t: 'ice', c: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate }).catch(() => { }); };
    pc.ondatachannel = e => wireDC(fp, e.channel);
    p = NET.peers[fp] = NET.peers[fp] || {};
    p.pc = pc; p.pendingIce = []; p.status = 'connecting';
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'connecting');
    return p;
  }
  NET.connectPeer = function (fp) {
    const p = ensurePC(fp);
    if (p.dc && (p.dc.readyState === 'open' || p.dc.readyState === 'connecting')) return;
    const dc = p.pc.createDataChannel('cfw', { ordered: true });
    wireDC(fp, dc);
    p.pc.createOffer().then(o => p.pc.setLocalDescription(o))
      .then(() => signalSend(fp, { t: 'sdp', s: p.pc.localDescription }))
      .catch(err => NET.hooks.onStatus && NET.hooks.onStatus(fp, 'offline', err));
  };
  function handleSignal(fp, d) {
    const p = ensurePC(fp);
    if (d.t === 'sdp') {
      p.pc.setRemoteDescription(new RTCSessionDescription(d.s))
        .then(() => flushIce(p))
        .then(() => p.pc.createAnswer())
        .then(a => p.pc.setLocalDescription(a))
        .then(() => signalSend(fp, { t: 'sdp-a', s: p.pc.localDescription }))
        .catch(() => { });
    } else if (d.t === 'sdp-a') {
      p.pc.setRemoteDescription(new RTCSessionDescription(d.s)).then(() => flushIce(p)).catch(() => { });
    } else if (d.t === 'ice') {
      if (p.pc.remoteDescription) p.pc.addIceCandidate(d.c).catch(() => { });
      else (p.pendingIce || (p.pendingIce = [])).push(d.c);
    }
  }
  function flushIce(p) {
    const queued = (p.pendingIce || (p.pendingIce = [])).splice(0);
    return Promise.all(queued.map(c => p.pc.addIceCandidate(c).catch(() => { })));
  }

  /* ---------- 消息收发（直连优先，中继兜底 B10；超 48KB 自动分块 B14） ---------- */
  NET.chunks = {}; // bigId -> {obj, parts, total}
  function handleEnvelope(fp, env, via) {
    decryptFrom(fp, env).then(obj => {
      obj._via = via;
      if (obj.big) { // 大字段首包：登记分块收集器
        NET.chunks[obj.big.id] = { obj, total: obj.big.total, parts: new Array(obj.big.total), got: 0 };
        obj[obj.big.field] = null;
        if (!NET.chunks[obj.big.id].pending) { /* 等分块 */ }
        return;
      }
      if (obj.t === 'chunk') {
        const c = NET.chunks[obj.bigId];
        if (!c) return;
        if (c.parts[obj.seq] === undefined) c.got++;
        c.parts[obj.seq] = obj.part;
        if (c.got >= c.total) {
          const done = c.obj; delete NET.chunks[obj.bigId];
          done[c.obj.big.field] = c.parts.join('');
          delete done.big;
          dispatchObject(fp, done);
        }
        return;
      }
      dispatchObject(fp, obj);
    }).catch(() => { /* 解密失败：key 不符或损坏，丢弃 */ });
  }
  function dispatchObject(fp, obj) {
    if (obj.t === 'space') { NET.hooks.onSpace && NET.hooks.onSpace(fp, obj.space); return; }
    if (obj.t === 'space-req') { NET.hooks.onSpaceReq && NET.hooks.onSpaceReq(fp); return; }
    NET.hooks.onMessage && NET.hooks.onMessage(fp, obj);
  }
  NET.sendTo = async function (fp, obj) {
    let env = await encryptFor(fp, obj);
    if (env.ct.length > 64000) { // 超限：挑最大的字符串字段分块（B14）
      let field = null, len = 0;
      for (const k in obj) if (typeof obj[k] === 'string' && obj[k].length > len) { len = obj[k].length; field = k; }
      if (field) {
        const id = 'b' + Date.now() + Math.floor(Math.random() * 1e4);
        const data = obj[field];
        const big = { field, id, total: Math.ceil(data.length / 48000) };
        obj = Object.assign({}, obj); obj[field] = null; obj.big = big; obj.id = obj.id || id;
        await sendRaw(fp, await encryptFor(fp, obj));
        for (let i = 0; i < big.total; i++) {
          await sendRaw(fp, await encryptFor(fp, { t: 'chunk', bigId: id, seq: i, part: data.slice(i * 48000, (i + 1) * 48000) }));
        }
        return viaOf(fp);
      }
    }
    await sendRaw(fp, env);
    return viaOf(fp);
  };
  async function sendRaw(fp, env) {
    const p = NET.peers[fp];
    if (p && p.dc && p.dc.readyState === 'open') { p.dc.send(JSON.stringify(env)); return; }
    const to = NET.peerCodes[fp];
    if (!to) throw new Error('路由不可达');
    const r = await fetch(API + '/relay/send', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to, from: NET.me.fp, data: { t: 'relay', env } })
    });
    if (!r.ok) throw new Error('中继发送失败（HTTP ' + r.status + '）');
    NET.hooks.onStatus && NET.hooks.onStatus(fp, 'relay');
  }
  function viaOf(fp) { const p = NET.peers[fp]; return (p && p.dc && p.dc.readyState === 'open') ? 'direct' : 'relay'; }
  NET.notifyAdd = async function (toFp, vc) {
    const r = await fetch(API + '/signal/notify-add', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fromFp: NET.me.fp, fromCode: NET.me.code, fromNick: NET.peerNames['__me__'] || null, fromPub: NET.me.pub, toFp, vc })
    });
    const d = await r.json();
    if (!d.ok) throw new Error(d.error || 'notify failed');
    return d;
  };
  NET.setMe = function ({ code, fp, nick, pub }) {
    if (code) NET.me.code = code;
    if (fp) NET.me.fp = fp;
    if (nick) NET.peerNames['__me__'] = nick;
    if (pub) NET.me.pub = pub;
  };
})();

