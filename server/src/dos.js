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
      'access-control-allow-headers': 'content-type',
      'access-control-expose-headers': 'retry-after'
    }
  });
}

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_BUCKETS = 2048;

function clientAddress(request) {
  const direct = String(request.headers.get('cf-connecting-ip') || '').trim();
  if (direct) return direct;
  const forwarded = String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  return forwarded || 'unknown';
}

function consumeRate(map, key, limit, windowMs = RATE_WINDOW_MS) {
  const now = Date.now();
  const current = map.get(key);
  if (!current || now - current.startedAt >= windowMs) {
    map.set(key, { startedAt: now, count: 1 });
    if (map.size > RATE_MAX_BUCKETS) {
      for (const [candidate, bucket] of map) {
        if (now - bucket.startedAt >= windowMs) map.delete(candidate);
        if (map.size <= RATE_MAX_BUCKETS) break;
      }
      while (map.size > RATE_MAX_BUCKETS) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    }
    return { ok: true, retryAfter: 0 };
  }
  if (current.count >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((current.startedAt + windowMs - now) / 1000)) };
  }
  current.count += 1;
  return { ok: true, retryAfter: 0 };
}

function rateLimited(scope, retryAfter) {
  const response = j({ ok: false, error: 'rate limited', scope, retryAfter }, 429);
  response.headers.set('retry-after', String(retryAfter));
  return response;
}

function rateIdentity(body, url) {
  const source = body || {};
  return String(source.fp || source.code || source.fromFp || url.searchParams.get('fp') || '').trim();
}

function rateNick(body, url) {
  const source = body || {};
  return String(source.nick || url.searchParams.get('nick') || '').trim();
}

function registryRateRule(sub) {
  return {
    '/identity': 10,
    '/login': 12,
    '/bootstrap': 30,
    '/unbootstrap': 30,
    '/heartbeat': 120,
    '/search': 60,
    '/verify': 30,
    '/devices': 60,
    '/devices/rename': 30,
    '/devices/revoke': 30
  }[sub] || 0;
}

export { clientAddress, consumeRate, rateLimited };

async function sha256Hex(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomHex(bytes = 16) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return [...data].map(b => b.toString(16).padStart(2, '0')).join('');
}
function nickKey(nick) {
  return String(nick || '').trim().normalize('NFKC').toLocaleLowerCase();
}

const DEVICE_ID_RE = /^(win|android):[A-Za-z0-9][A-Za-z0-9._~-]{7,79}$/;
const DEVICE_PLATFORMS = new Set(['windows', 'android']);
const DEVICE_LIMITS = { windows: 2, android: 2 };

function normalizeDeviceInput(deviceId, platform, deviceLabel) {
  const id = String(deviceId || '').trim();
  if (!id) return null;
  const p = String(platform || '').trim().toLowerCase();
  const prefix = p === 'windows' ? 'win' : p;
  if (!DEVICE_PLATFORMS.has(p) || !DEVICE_ID_RE.test(id) || !id.startsWith(prefix + ':')) throw new Error('invalid device identity');
  const label = String(deviceLabel || '').trim().slice(0, 40) || (p === 'android' ? '我的手机' : '我的电脑');
  return { id, platform: p, label };
}

const ONLINE_MS = 65000; // 心跳窗口

/* ============================== RegistryDO ============================== */
export class RegistryDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.rateBuckets = new Map();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/registry/, '') || '/';
    try {
      const limit = registryRateRule(sub);
      const bodyRoutes = ['/identity', '/login', '/bootstrap', '/unbootstrap', '/heartbeat', '/verify', '/devices/rename', '/devices/revoke'];
      const body = request.method === 'POST' && bodyRoutes.includes(sub) ? await request.json() : null;
      if (limit) {
        const keys = [`ip:${clientAddress(request)}|${sub}`];
        const identity = rateIdentity(body, url);
        const nick = rateNick(body, url);
        if (identity) keys.push(`id:${identity}|${sub}`);
        if (nick) keys.push(`nick:${nickKey(nick)}|${sub}`);
        for (const key of keys) {
          const result = consumeRate(this.rateBuckets, key, limit);
          if (!result.ok) return rateLimited(sub, result.retryAfter);
        }
      }
      if (sub === '/identity' && request.method === 'POST') return await this.identity(body);
      if (sub === '/login' && request.method === 'POST') return await this.login(body);
      if (sub === '/bootstrap' && request.method === 'POST') return await this.bootstrap(body);
      if (sub === '/unbootstrap' && request.method === 'POST') return await this.unbootstrap(body);
      if (sub === '/heartbeat' && request.method === 'POST') return await this.heartbeat(body);
      if (sub === '/devices' && request.method === 'GET') return await this.devices(url.searchParams.get('code'));
      if (sub === '/devices/rename' && request.method === 'POST') return await this.renameDevice(body);
      if (sub === '/devices/revoke' && request.method === 'POST') return await this.revokeDevice(body);
      if (sub === '/search' && request.method === 'GET') return await this.search(url);
      if (sub === '/verify' && request.method === 'POST') return await this.verify(body);
      if (sub === '/prune' && request.method === 'POST') return await this.prune(await request.json());
      if (sub === '/reset' && request.method === 'POST') return await this.resetAll();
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

  normalizeDevices(user) {
    const devices = Array.isArray(user.devices) ? user.devices : [];
    const unique = new Map();
    for (const raw of devices) {
      const prefix = raw && raw.platform === 'windows' ? 'win' : raw && raw.platform;
      if (!raw || typeof raw.id !== 'string' || !DEVICE_ID_RE.test(raw.id) || !DEVICE_PLATFORMS.has(raw.platform) || !raw.id.startsWith(prefix + ':')) continue;
      if (unique.has(raw.id)) continue;
      unique.set(raw.id, {
        id: raw.id,
        platform: raw.platform,
        label: String(raw.label || (raw.platform === 'android' ? '我的手机' : '我的电脑')).slice(0, 40),
        createdAt: Number(raw.createdAt) || Date.now(),
        lastSeen: Number(raw.lastSeen) || Date.now()
      });
    }
    user.devices = [...unique.values()];
    return user.devices;
  }

  registerDevice(user, deviceId, platform, deviceLabel) {
    const device = normalizeDeviceInput(deviceId, platform, deviceLabel);
    if (!device) return { ok: true, device: null };
    const devices = this.normalizeDevices(user);
    const now = Date.now();
    const existing = devices.find(item => item.id === device.id);
    if (existing) {
      existing.platform = device.platform;
      existing.label = device.label;
      existing.lastSeen = now;
      return { ok: true, device: existing };
    }
    const used = devices.filter(item => item.platform === device.platform).length;
    if (used >= DEVICE_LIMITS[device.platform]) {
      return { ok: false, error: `${device.platform} device limit reached`, limit: DEVICE_LIMITS[device.platform] };
    }
    const created = { ...device, createdAt: now, lastSeen: now };
    devices.push(created);
    return { ok: true, device: created };
  }

  safeDevices(user) {
    return this.normalizeDevices(user).map(({ id, platform, label, createdAt, lastSeen }) => ({ id, platform, label, createdAt, lastSeen }));
  }
  async userByNick(nick) {
    const key = 'nick:' + nickKey(nick);
    const code = await this.state.storage.get(key);
    if (code) {
      const indexed = await this.userByCode(code);
      if (indexed && indexed.listed && nickKey(indexed.nick) === nickKey(nick)) return indexed;
      await this.state.storage.delete(key);
    }
    // 兼容启用唯一昵称前已经存在的旧记录，并顺手建立索引。
    const entries = await this.state.storage.list({ prefix: 'user:' });
    for (const [, u] of entries) {
      if (u.listed && nickKey(u.nick) === nickKey(nick)) {
        await this.state.storage.put(key, u.code);
        return u;
      }
    }
    return null;
  }
  async userByNickAny(nick) {
    const key = 'nick:' + nickKey(nick);
    const code = await this.state.storage.get(key);
    if (code) {
      const indexed = await this.userByCode(code);
      if (indexed && nickKey(indexed.nick) === nickKey(nick)) return indexed;
    }
    const entries = await this.state.storage.list({ prefix: 'user:' });
    for (const [, u] of entries) if (nickKey(u.nick) === nickKey(nick)) return u;
    return null;
  }
  async genCode() {
    for (let i = 0; i < 50; i++) {
      const d = String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
      const code = d.slice(0, 3) + ' ' + d.slice(3);
      if (!(await this.state.storage.get('user:' + code))) return code;
    }
    throw new Error('身份码空间已耗尽');
  }

  async identity({ fp, pub, password, recovery, deviceId, platform, deviceLabel }) {
    if (!fp) return j({ ok: false, error: 'fp required' }, 400);
    const existed = await this.userByFp(fp);
    if (existed) {
      // 旧客户端可能在身份创建时没有提交公钥；后续带上公钥时补写，
      // 这样移动端首次接入网络层不会被旧的 null 公钥卡住。
      if (pub && (!existed.pub || existed.pub.x25519 !== pub.x25519)) {
        existed.pub = pub;
      }
      if (password !== undefined || recovery !== undefined) {
        if (typeof password !== 'string' || password.length < 8 || !recovery || !recovery.salt || !recovery.iv || !recovery.ct) return j({ ok: false, error: 'recovery password must be at least 8 characters' }, 400);
        existed.passwordSalt = String(recovery.salt);
        existed.passwordHash = await sha256Hex(existed.passwordSalt + ':' + password);
        existed.recovery = { salt: String(recovery.salt), iv: String(recovery.iv), ct: String(recovery.ct) };
      }
      const deviceResult = this.registerDevice(existed, deviceId, platform, deviceLabel);
      if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
      await this.saveUser(existed);
      return j({ ok: true, code: existed.code, existed: true, pub: existed.pub || null, device: deviceResult.device, devices: this.safeDevices(existed) });
    }
    if (password !== undefined || recovery !== undefined) {
      if (typeof password !== 'string' || password.length < 8 || !recovery || !recovery.salt || !recovery.iv || !recovery.ct) return j({ ok: false, error: 'recovery password must be at least 8 characters' }, 400);
    }
    const code = await this.genCode();
    const u = { code, fp, pub: pub || null, nick: null, vcHash: null, vcSalt: null, listed: false, lastSeen: Date.now(), created: Date.now(), devices: [] };
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
    if (password !== undefined) {
      u.passwordSalt = String(recovery.salt);
      u.passwordHash = await sha256Hex(u.passwordSalt + ':' + password);
      u.recovery = { salt: String(recovery.salt), iv: String(recovery.iv), ct: String(recovery.ct) };
    }
    await this.saveUser(u);
    return j({ ok: true, code, existed: false, device: deviceResult.device, devices: this.safeDevices(u) });
  }

  async login({ nick, password, deviceId, platform, deviceLabel }) {
    const n = String(nick || '').trim();
    if (n.length < 2 || n.length > 16 || typeof password !== 'string') return j({ ok: false, error: 'nick/password required' }, 400);
    const u = await this.userByNickAny(n);
    if (!u) return j({ ok: false, error: 'account not found' }, 404);
    if (!u.passwordHash || !u.passwordSalt || !u.recovery) return j({ ok: false, error: '此账号尚未设置恢复密码，请在原设备设置后再登录' }, 409);
    const candidate = await sha256Hex(u.passwordSalt + ':' + password);
    if (candidate !== u.passwordHash) return j({ ok: false, error: 'password incorrect' }, 403);
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
    await this.saveUser(u);
    return j({ ok: true, code: u.code, fp: u.fp, pub: u.pub || null, nick: u.nick, listed: !!u.listed, recovery: u.recovery, device: deviceResult.device, devices: this.safeDevices(u) });
  }

  async bootstrap({ code, nick, vc }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const n = (nick || '').trim();
    if (n.length < 2 || n.length > 16) return j({ ok: false, error: 'nick length 2-16' }, 400);
    const owner = await this.userByNick(n);
    if (owner && owner.code !== u.code) return j({ ok: false, error: 'nick already in use' }, 409);
    const oldNick = u.nick;
    if (oldNick && oldNick !== n) {
      const oldOwner = await this.state.storage.get('nick:' + nickKey(oldNick));
      if (oldOwner === u.code) await this.state.storage.delete('nick:' + nickKey(oldNick));
    }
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
    await this.state.storage.put('nick:' + nickKey(n), u.code);
    return j({ ok: true, nick: u.nick, hasVc: !!u.vcHash, online: true });
  }

  async unbootstrap({ code }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    u.listed = false;
    u.lastSeen = Date.now();
    await this.saveUser(u);
    const owner = u.nick ? await this.state.storage.get('nick:' + nickKey(u.nick)) : null;
    if (owner === u.code) await this.state.storage.delete('nick:' + nickKey(u.nick));
    return j({ ok: true, listed: false });
  }

  async heartbeat({ code, deviceId, platform, deviceLabel }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, listed: u.listed, nick: u.nick, hasVc: !!u.vcHash, device: deviceResult.device, devices: this.safeDevices(u) });
  }

  async devices(code) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    return j({ ok: true, devices: this.safeDevices(u) });
  }

  async renameDevice({ code, deviceId, deviceLabel }) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const id = String(deviceId || '').trim();
    const label = String(deviceLabel || '').trim().slice(0, 40);
    if (!DEVICE_ID_RE.test(id) || !label) return j({ ok: false, error: 'deviceId/deviceLabel required' }, 400);
    const device = this.normalizeDevices(u).find(item => item.id === id);
    if (!device) return j({ ok: false, error: 'device not found' }, 404);
    device.label = label;
    await this.saveUser(u);
    return j({ ok: true, device, devices: this.safeDevices(u) });
  }

  async revokeDevice({ code, deviceId }) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    const id = String(deviceId || '').trim();
    if (!DEVICE_ID_RE.test(id)) return j({ ok: false, error: 'deviceId required' }, 400);
    const devices = this.normalizeDevices(u);
    const index = devices.findIndex(item => item.id === id);
    if (index < 0) return j({ ok: false, error: 'device not found' }, 404);
    devices.splice(index, 1);
    await this.saveUser(u);
    return j({ ok: true, revoked: id, devices: this.safeDevices(u) });
  }

  async verify({ fp, vc }) {
    const u = await this.userByFp(fp);
    if (!u || !u.listed) return j({ ok: false, error: 'not found' }, 404);
    // 自举时未设置验证码代表公开可添加；设置验证码时才进行哈希校验。
    if (!u.vcHash) return j({ ok: true, nick: u.nick, code: u.code, pub: u.pub });
    const candidate = (vc || '').replace(/\s/g, '');
    const ok = (await sha256Hex(u.vcSalt ? u.vcSalt + ':' + candidate : candidate)) === u.vcHash;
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
      if (u.listed && nickKey(u.nick) === nickKey(nick)) {
        matches.push({ fp: u.fp, online: now - u.lastSeen < ONLINE_MS, lastSeen: u.lastSeen });
      }
    }
    matches.sort((a, b) => (b.online - a.online) || (b.lastSeen - a.lastSeen));
    return j({ ok: true, nick, matches });
  }

  // 仅由 Worker 的受保护管理路由调用；按服务端最后上线时间清理过期登记。
  // 本地聊天账本不在 Worker 内，因此不会被该操作触碰。
  async prune({ before, dryRun = true, namespace = '' } = {}) {
    const cutoff = Number(before);
    if (!Number.isFinite(cutoff) || cutoff <= 0) return j({ ok: false, error: 'before must be a unix millisecond timestamp' }, 400);
    const scope = String(namespace || '').trim();
    const entries = await this.state.storage.list({ prefix: 'user:' });
    const targets = [];
    for (const [, user] of entries) {
      if (!user || !Number.isFinite(Number(user.lastSeen)) || Number(user.lastSeen) >= cutoff) continue;
      if (scope && !String(user.nick || '').startsWith(scope)) continue;
      targets.push(user);
    }
    if (dryRun !== false) return j({ ok: true, dryRun: true, cutoff, namespace: scope || null, matched: targets.length, deleted: 0 });

    let deleted = 0;
    for (const user of targets) {
      const userKey = 'user:' + user.code;
      const current = await this.state.storage.get(userKey);
      // 账号可能在清理期间被重新自举；只删除仍然指向同一条记录的索引。
      if (!current || current.fp !== user.fp || Number(current.lastSeen) >= cutoff) continue;
      await this.state.storage.delete(userKey);
      await this.state.storage.delete('fp:' + user.fp);
      if (user.nick) {
        const nickIndex = 'nick:' + nickKey(user.nick);
        if (await this.state.storage.get(nickIndex) === user.code) await this.state.storage.delete(nickIndex);
      }
      deleted++;
    }
    return j({ ok: true, dryRun: false, cutoff, namespace: scope || null, matched: targets.length, deleted });
  }

  // 仅由 Worker 的受保护管理路由调用；清理注册表中的所有演示身份。
  async resetAll() {
    const entries = await this.state.storage.list();
    let deleted = 0;
    for (const key of entries.keys()) {
      await this.state.storage.delete(key);
      deleted++;
    }
    return j({ ok: true, deleted });
  }
}

/* ============ 通用 WS 路由（SignalDO 与 RelayDO 共用机制） ============
   - GET  <base>/ws?code=XXX&deviceId=YYY  建立 WebSocket，按身份码和设备登记
   - POST <base>/send               {to, from, data, toDeviceId?} → 转发给目标在线套接字
   - 离线时由 SignalDO 暂存（RelayDO 直接丢弃——密文中转无暂存意义）    */
class RouterDO {
  constructor(state, env, name, keepOffline) {
    this.state = state; this.env = env; this.name = name; this.keepOffline = keepOffline;
    this.sockets = new Map(); // code|deviceId -> WebSocket（内存态；重启后由客户端重连重建）
    this.rateBuckets = new Map();
  }
  codeFromUrl(url) { return url.searchParams.get('code'); }
  socketKey(code, deviceId) { return String(code) + '|' + String(deviceId || 'legacy'); }
  socketEntries(code) {
    const prefix = String(code) + '|';
    return [...this.sockets.entries()].filter(([key]) => key.startsWith(prefix));
  }
  async deliver(to, envelope, targetDeviceId = null, sourceDeviceId = null) {
    const targets = targetDeviceId
      ? [[this.socketKey(to, targetDeviceId), this.sockets.get(this.socketKey(to, targetDeviceId))]]
      : this.socketEntries(to).filter(([key]) => !sourceDeviceId || key !== this.socketKey(to, sourceDeviceId));
    let delivered = 0;
    for (const [, ws] of targets) {
      if (!ws) continue;
      try { ws.send(JSON.stringify(envelope)); delivered++; } catch (e) { /* close event will remove stale socket */ }
    }
    return { ok: true, delivered: delivered > 0, deliveredCount: delivered };
  }
  async stash(code, envelope) {
    const key = 'pend:' + code;
    const arr = (await this.state.storage.get(key)) || [];
    // 仅给服务端路由元数据加排队时间，不改变客户端看到的 from/data 结构。
    arr.push(Object.assign({}, envelope, { queuedAt: Date.now() }));
    await this.state.storage.put(key, arr.slice(-200)); // 上限防滥用
  }
  async flushPending(code) {
    const key = 'pend:' + code;
    const arr = (await this.state.storage.get(key)) || [];
    if (arr.length) await this.state.storage.delete(key);
    return arr;
  }
  async resetAll() {
    const entries = await this.state.storage.list();
    let deleted = 0;
    for (const key of entries.keys()) { await this.state.storage.delete(key); deleted++; }
    this.sockets.forEach(ws => { try { ws.close(1001, 'server reset'); } catch (e) {} });
    this.sockets.clear();
    return j({ ok: true, deleted });
  }
  async prune({ before, dryRun = true } = {}) {
    const cutoff = Number(before);
    if (!Number.isFinite(cutoff) || cutoff <= 0) return j({ ok: false, error: 'before must be a unix millisecond timestamp' }, 400);
    const entries = await this.state.storage.list({ prefix: 'pend:' });
    let matched = 0, deleted = 0;
    for (const [key, value] of entries) {
      if (!Array.isArray(value)) continue;
      const stale = value.filter(item => Number(item && item.queuedAt) > 0 && Number(item.queuedAt) < cutoff);
      if (!stale.length) continue;
      matched += stale.length;
      if (dryRun !== false) continue;
      const keep = value.filter(item => !(Number(item && item.queuedAt) > 0 && Number(item.queuedAt) < cutoff));
      if (keep.length) await this.state.storage.put(key, keep);
      else await this.state.storage.delete(key);
      deleted += stale.length;
    }
    return j({ ok: true, dryRun: dryRun !== false, cutoff, matched, deleted });
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/(signal|relay)/, '') || '/';
    try {
      if (sub === '/reset' && request.method === 'POST') return await this.resetAll();
      if (sub === '/prune' && request.method === 'POST') return await this.prune(await request.json());
      if (sub === '/ws') {
        const code = this.codeFromUrl(url);
        if (!code) return j({ ok: false, error: 'code required' }, 400);
        const deviceId = String(url.searchParams.get('deviceId') || '').trim();
        if (deviceId && !DEVICE_ID_RE.test(deviceId)) return j({ ok: false, error: 'invalid device identity' }, 400);
        const wsLimit = consumeRate(this.rateBuckets, `ip:${clientAddress(request)}|code:${code}|ws`, 20);
        if (!wsLimit.ok) return rateLimited('/ws', wsLimit.retryAfter);
        const pair = new WebSocketPair();
        const key = this.socketKey(code, deviceId);
        const previous = this.sockets.get(key);
        if (previous) { try { previous.close(1000, 'replaced'); } catch (e) {} }
        this.sockets.set(key, pair[1]);
        pair[1].accept();
        pair[1].addEventListener('close', () => { if (this.sockets.get(key) === pair[1]) this.sockets.delete(key); });
        if (this.keepOffline) {
          const pend = await this.flushPending(code);
          for (const env2 of pend) pair[1].send(JSON.stringify(env2));
        }
        pair[1].send(JSON.stringify({ from: '__server__', data: { t: 'hello', router: this.name } }));
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      if (sub === '/send' && request.method === 'POST') {
        const body = await request.json();
        const { to, from, data, toDeviceId, fromDeviceId } = body || {};
        if (typeof to !== 'string' || to.length < 1 || to.length > 200 || typeof from !== 'string' || from.length > 200 || !data || typeof data !== 'object') return j({ ok: false, error: 'invalid to/from/data' }, 400);
        if (toDeviceId !== undefined && toDeviceId !== null && (typeof toDeviceId !== 'string' || !DEVICE_ID_RE.test(toDeviceId))) return j({ ok: false, error: 'invalid toDeviceId' }, 400);
        if (fromDeviceId !== undefined && fromDeviceId !== null && (typeof fromDeviceId !== 'string' || !DEVICE_ID_RE.test(fromDeviceId))) return j({ ok: false, error: 'invalid fromDeviceId' }, 400);
        if (JSON.stringify(data).length > 128000) return j({ ok: false, error: 'signal envelope too large' }, 413);
        const sendKeys = [`ip:${clientAddress(request)}|send`, `from:${from}|send`, `to:${to}|send`];
        for (const key of sendKeys) {
          const sendLimit = consumeRate(this.rateBuckets, key, 120);
          if (!sendLimit.ok) return rateLimited('/send', sendLimit.retryAfter);
        }
        const r = await this.deliver(to, { from, fromDeviceId: fromDeviceId || null, data }, toDeviceId || null, fromDeviceId || null);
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
      for (const key of [`ip:${clientAddress(request)}|notify-add`, `from:${fromFp}|notify-add`, `to:${toCode}|notify-add`]) {
        const notifyLimit = consumeRate(this.rateBuckets, key, 30);
        if (!notifyLimit.ok) return rateLimited('/notify-add', notifyLimit.retryAfter);
      }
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
