// chat for world · 三个 Durable Object
// B5：RegistryDO 真实逻辑（身份码发放/自举/取消/心跳/精确搜索）
//     SignalDO / RelayDO 仍为回声占位（B7 / B10 实现）

function j(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const ONLINE_MS = 65000; // 心跳窗口

export class RegistryDO {
  constructor(state, env) { this.state = state; }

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

  // ---- 存取辅助（KV：user:<code> / fp:<fp>）----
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

  // ---- 领取身份码：凭 fp 幂等（同一安装重复领取返回同一码）----
  async identity({ fp, pub }) {
    if (!fp) return j({ ok: false, error: 'fp required' }, 400);
    const existed = await this.userByFp(fp);
    if (existed) return j({ ok: true, code: existed.code, existed: true });
    const code = await this.genCode();
    const u = {
      code, fp, pub: pub || null,
      nick: null, vcHash: null,
      listed: false, lastSeen: Date.now(), created: Date.now()
    };
    await this.saveUser(u);
    return j({ ok: true, code, existed: false });
  }

  // ---- 自举：绑定昵称 + 验证码（服务器只存加盐哈希），可反复换码重发 ----
  async bootstrap({ code, nick, vc }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const n = (nick || '').trim();
    if (n.length < 2 || n.length > 16) return j({ ok: false, error: 'nick length 2-16' }, 400);
    u.nick = n;
    if (vc) u.vcHash = await sha256Hex(vc.replace(/\s/g, ''));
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

  // ---- 精确昵称搜索：只返回 指纹/在线态，不暴露身份码 ----
  // ---- 验证码校验（加好友门槛）：fp 定位记录，比对哈希，不暴露任何其他信息 ----
  async verify({ fp, vc }) {
    const u = await this.userByFp(fp);
    if (!u || !u.listed) return j({ ok: false, error: 'not found' }, 404);
    const ok = !!u.vcHash && (await sha256Hex((vc || '').replace(/\s/g, ''))) === u.vcHash;
    if (!ok) return j({ ok: false, error: 'wrong vc' }, 403);
    return j({ ok: true, nick: u.nick });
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

export class SignalDO {
  fetch(request) { return j({ ok: true, do: 'signal', path: new URL(request.url).pathname, ts: Date.now() }); }
}

export class RelayDO {
  fetch(request) { return j({ ok: true, do: 'relay', path: new URL(request.url).pathname, ts: Date.now() }); }
}
