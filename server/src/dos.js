// chat for world · 三个 Durable Object
// B5  RegistryDO：身份码发放/自举/取消/心跳/精确搜索/验证码校验
// B7  SignalDO：WebSocket 信令路由 + 好友通知（离线暂存，上线投递）+ WebRTC 握手转发
// B10 RelayDO：加密中继兜底（打洞失败时按身份码转发密文，不解读内容）

function j(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type'
    }
  });
}

async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomHex(bytes = 16) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(b => b.toString(16).padStart(2, '0')).join('');
}

const ONLINE_MS = 65000; // 心跳窗口

/* ============================== RegistryDO ============================== */
export class RegistryDO {
  constructor(state, env) { this.state = state; this.env = env; }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/registry/, '') || '/';
    try {
      if (sub === '/identity' && request.method === 'POST') return await this.identity(await request.json());
      if (sub === '/bootstrap' && request.method === 'POST') return await this.bootstrap(await request.json());
      if (sub === '/unbootstrap' && request.method === 'POST') return await this.unbootstrap(await request.json());
      if (sub === '/heartbeat' && request.method === 'POST') return await this.heartbeat(await request.json());
      if (sub === '/search' && request.method === 'GET') return await this.search(url);
      if (sub === '/verify' && request.method === 'POST') return await this.verify(await request.json());
      return j({ ok: false, error: 'unknown registry endpoint', sub }, 404);
    } catch (e) {
      return j({ ok: false, error: String(e && e.message || e) }, 400);
    }
  }

  async userByCode(code) { return this.state.storage.get('user:' + code); }
  async userByFp(fp) {
    const code = await this.state.storage.get('fp:' + fp);
    return code ? this.state.storage.get('user:' + code) : null;
  }
  async saveUser(u) {
    await this.state.storage.put('user:' + u.code, u);
    await this.state.storage.put('fp:' + u.fp, u.code);
  }
  async genCode() {
    for (let i = 0; i < 50; i++) {
      const d = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      const code = d.slice(0, 3) + ' ' + d.slice(3);
      if (!(await this.state.storage.get('user:' + code))) return code;
    }
    throw new Error('身份码空间已耗尽');
  }

  async identity({ fp, pub }) {
    if (!fp) return j({ ok: false, error: 'fp required' }, 400);
    const existed = await this.userByFp(fp);
    if (existed) return j({ ok: true, code: existed.code, existed: true });
    const code = await this.genCode();
    const u = { code, fp, pub: pub || null, nick: null, vcHash: null, vcSalt: null, listed: false, lastSeen: Date.now(), created: Date.now() };
    await this.saveUser(u);
    return j({ ok: true, code, existed: false });
  }

  async bootstrap({ code, nick, vc }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const n = (nick || '').trim();
    if (n.length < 2 || n.length > 16) return j({ ok: false, error: 'nick length 2-16' }, 400);
    u.nick = n;
    // 每次自举都重置验证码；新码使用随机盐，留空即明确取消旧验证码。
    u.vcHash = null;
    u.vcSalt = null;
    if (vc) {
      u.vcSalt = randomHex(16);
      u.vcHash = await sha256Hex(u.vcSalt + ':' + vc.replace(/\s/g, ''));
    }
    u.listed = true;
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, nick: u.nick, hasVc: !!u.vcHash, online: true });
  }

  async unbootstrap({ code }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    u.listed = false;
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, listed: false });
  }

  async heartbeat({ code }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, listed: u.listed, nick: u.nick, hasVc: !!u.vcHash });
  }

  async verify({ fp, vc }) {
    const u = await this.userByFp(fp);
    if (!u || !u.listed) return j({ ok: false, error: 'not found' }, 404);
    const candidate = (vc || '').replace(/\s/g, '');
    const ok = !!u.vcHash && (await sha256Hex(u.vcSalt ? u.vcSalt + ':' + candidate : candidate)) === u.vcHash;
    if (!ok) return j({ ok: false, error: 'wrong vc' }, 403);
    return j({ ok: true, nick: u.nick, code: u.code, pub: u.pub });
  }

  async search(url) {
    const nick = (url.searchParams.get('nick') || '').trim();
    if (!nick) return j({ ok: false, error: 'nick required' }, 400);
    const now = Date.now();
    const matches = [];
    const entries = await this.state.storage.list({ prefix: 'user:' });
    for (const [, u] of entries) {
      if (u.listed && u.nick === nick) {
        matches.push({ fp: u.fp, online: now - u.lastSeen < ONLINE_MS, lastSeen: u.lastSeen });
      }
    }
    matches.sort((a, b) => (b.online - a.online) || (b.lastSeen - a.lastSeen));
    return j({ ok: true, nick, matches });
  }
}

/* ============ 通用 WS 路由（SignalDO 与 RelayDO 共用机制） ============
   - GET  <base>/ws?code=XXX        建立 WebSocket，按身份码登记
   - POST <base>/send               {to, from, data} → 转发给目标在线套接字
   - 离线时由 SignalDO 暂存（RelayDO 直接丢弃——密文中转无暂存意义）    */
class RouterDO {
  constructor(state, env, name, keepOffline) {
    this.state = state; this.env = env; this.name = name; this.keepOffline = keepOffline;
    this.sockets = new Map(); // code -> WebSocket（内存态；重启后由客户端重连重建）
  }
  codeFromUrl(url) { return url.searchParams.get('code'); }
  async deliver(to, envelope) {
    const ws = this.sockets.get(to);
    if (ws) { ws.send(JSON.stringify(envelope)); return { ok: true, delivered: true }; }
    return { ok: true, delivered: false };
  }
  async stash(code, envelope) {
    const key = 'pend:' + code;
    const arr = (await this.state.storage.get(key)) || [];
    arr.push(envelope);
    await this.state.storage.put(key, arr.slice(-200)); // 上限防滥用
  }
  async flushPending(code) {
    const key = 'pend:' + code;
    const arr = (await this.state.storage.get(key)) || [];
    if (arr.length) await this.state.storage.delete(key);
    return arr;
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/(signal|relay)/, '') || '/';
    try {
      if (sub === '/ws') {
        const code = this.codeFromUrl(url);
        if (!code) return j({ ok: false, error: 'code required' }, 400);
        const pair = new WebSocketPair();
        this.sockets.set(code, pair[1]);
        pair[1].accept();
        pair[1].addEventListener('close', () => { if (this.sockets.get(code) === pair[1]) this.sockets.delete(code); });
        if (this.keepOffline) {
          const pend = await this.flushPending(code);
          for (const env2 of pend) pair[1].send(JSON.stringify(env2));
        }
        pair[1].send(JSON.stringify({ from: '__server__', data: { t: 'hello', router: this.name } }));
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      if (sub === '/send' && request.method === 'POST') {
        const { to, from, data } = await request.json();
        if (!to || !data) return j({ ok: false, error: 'to/data required' }, 400);
        const r = await this.deliver(to, { from, data });
        if (!r.delivered && this.keepOffline) await this.stash(to, { from, data });
        return j(r);
      }
      return j({ ok: false, error: 'unknown ' + this.name + ' endpoint', sub }, 404);
    } catch (e) {
      return j({ ok: false, error: String(e && e.message || e) }, 400);
    }
  }
}

/* ============================== SignalDO（B7） ============================== */
export class SignalDO extends RouterDO {
  constructor(state, env) { super(state, env, 'signal', true); }

  // 加好友通知（验证码已由 worker 层经 RegistryDO 校验通过，并解析出目标身份码 toCode）
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/signal/, '') || '/';
    if (sub === '/notify-add' && request.method === 'POST') {
      const body = await request.json();
      const { fromFp, fromCode, fromNick, fromPub, toCode } = body;
      if (!fromFp || !toCode) return j({ ok: false, error: 'fromFp/toCode required' }, 400);
      const envelope = { from: fromFp, data: { t: 'friend-add', from: { fp: fromFp, code: fromCode, nick: fromNick, pub: fromPub } } };
      const r = await this.deliver(toCode, envelope);
      if (!r.delivered) await this.stash(toCode, envelope);
      return j({ ok: true, delivered: r.delivered });
    }
    return super.fetch(request);
  }
}

/* ============================== RelayDO（B10） ============================== */
export class RelayDO extends RouterDO {
  constructor(state, env) { super(state, env, 'relay', false); }
}
