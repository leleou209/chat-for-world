// chat for world · 三个 Durable Object
// B5  RegistryDO：路由号发放/自举/取消/心跳/精确搜索/验证码校验
// B7  SignalDO：WebSocket 信令路由 + 好友通知（离线暂存，上线投递）+ WebRTC 握手转发
// B10 RelayDO：加密中继兜底（打洞失败时按路由号转发密文，不解读内容）
//
// G4-K04b 起 RegistryDO 是**台号感知**的账号存储：同一个类既服务分片之前的 `global` 实例（存量
// 账号，不再接收新注册），也服务每一台 `user-<rank>`（≤100 账号，新注册落这里）。之所以不另写一个
// UserDO：登录、验证码、设备槽、清退这些规则若出现第二份实现，就是建构 104 一路在防的「第二处谁能
// 绕过的接缝」在数据层的翻版。
// 分片键与路由号合成一律经 shard.js（架构不变量），本文件只调用不重写。
import { USER_MODULUS, formatRouteId, routingInstanceFor, legacyCodeKey, parseRouteId } from './shard.js';
import {
  generateCredentialCode, hashCredentialCode, verifyCredentialCode, validateCredentialCode,
  AUTH_CHALLENGE_TTL_MS, generateEphemeralX25519, deriveSharedKeyBytes, computeAuthProof,
  verifyAuthProofConstantTime, signSessionToken, timingSafeEqualStr
} from './auth.js';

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
    '/devices/revoke': 30,
    '/push-wake': 30,
    '/auth/challenge': 20,
    '/auth/verify': 20
  }[sub] || 0;
}

// `listAll` 与 `internalAdminGuard` 一并导出给 AdminDO 复用：另写一份分页遍历或另一套令牌判断，
// 就是建构 104 那个「第二处谁都能绕过的接缝」的重演。
// randomCode 一起导出不是为了复用发放逻辑，而是让 test-shard-routing 能拿**真实发放形状**的码
// 去压路由：路由号规则刚从 6 位换成 n+6，只有把生成器和路由器放进同一条门禁，
// 才能在换规则当天就发现「现网每个账号都连不上」。
// nickKey 导出给 NickIndexDO 复用：昵称归一形必须有且只有一份定义，否则「账号侧认为同名的两个昵称」
// 与「锁侧认为不同的两个昵称」就成了两套真值——建构 104 那类第二接缝的数据层翻版。
export { clientAddress, consumeRate, rateLimited, j as jsonResponse, listAll, internalAdminGuard, requireInternalAdmin, randomCode, nickKey, ONLINE_MS, WS_PING_MS, WS_STALE_MS, DEVICE_ID_RE, validatePushWakeEndpoint };

// Durable Objects 的 storage.list 默认每页只返回 1000 个键。任何需要遍历全量的路径必须显式带游标翻页，
// 否则会在第 1000 条之后静默少处理——管理员据此得出“已清理全部”的结论是错的。
const LIST_PAGE_SAFE_LIMIT = 200; // 200 页 × 1000 键；超限宁可报错，不返回截断结果

async function listAll(storage, prefix = '') {
  const collected = [];
  let cursor;
  let pages = 0;
  while (true) {
    const page = await storage.list(cursor ? { prefix, cursor } : { prefix });
    for (const [key, value] of page) collected.push([key, value]);
    pages += 1;
    if (page.listComplete === false) {
      cursor = page.cursor;
      if (!cursor) break;
      if (pages >= LIST_PAGE_SAFE_LIMIT) throw new Error(`storage.list 超过 ${LIST_PAGE_SAFE_LIMIT} 页（前缀 "${prefix}"），拒绝在截断结果上给出结论`);
      continue;
    }
    break;
  }
  return collected;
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

// 取 3 字节，对超出 16×10^6 的值拒绝重取，使 000000–999999 每个值恰好有 16 个原像（无取模偏置）。
//
// **生产路径已不再调用它**（G4-K04b 起新账号一律拿 n+6 集群码，见 `genCode`）。留着的理由只有一个：
// 它是**分片之前**线上全部存量账号的真实形状，`test-shard-routing` 的 R-08 拿它当夹具去证明
// 「6 位老码仍然可路由」。所以它现在是旧部署的见证者，不是发放器——把它当生成器接回任何注册路径
// 都会被 G-06 那条源码检查判红。
const CODE_UNBIASED_CEILING = 16000000; // 10^6 的最大整数倍且 < 2^24
function randomCode() {
  for (let guard = 0; guard < 64; guard++) {
    const bytes = new Uint8Array(3);
    crypto.getRandomValues(bytes);
    const raw = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
    if (raw < CODE_UNBIASED_CEILING) {
      const digits = String(raw % 1000000).padStart(6, '0');
      return digits.slice(0, 3) + ' ' + digits.slice(3);
    }
  }
  throw new Error('无法取得均匀随机路由号');
}

// 分片后的发放对象换成本台的用户位空间 000001–999998（`000000`/`999999` 保留，§14.2）。
// 同样用拒绝采样保证无取模偏置；落在保留位的概率约 2×10⁻⁶，重取即可，不必特殊处理。
// **不得改成连号发放**：万分之一的猜中密度完全靠「散」成立，从 000001 递增排号会让攻击者
// 试前 100 个号就 100% 命中（§14.2 实现硬要求①，G-07 的极差自检守这条）。
const USER_SLOT_CEILING = 16000000;
function randomUserSlot() {
  for (let guard = 0; guard < 512; guard++) {
    const bytes = new Uint8Array(3);
    crypto.getRandomValues(bytes);
    const raw = (bytes[0] << 16) | (bytes[1] << 8) | bytes[2];
    if (raw < USER_SLOT_CEILING) {
      const slot = raw % USER_MODULUS;
      if (slot >= 1 && slot <= USER_MODULUS - 2) return slot;
    }
  }
  throw new Error('无法取得加密安全随机用户位');
}

// 每台 100 个账号是产品规则（架构不变量），真值住在**该台自己**的实例里，不在 AdminDO（§14.3）：
// DO 单线程，所以「数一下再决定」本身就是原子的，不需要分布式计数。
export const MAX_ACCOUNTS_PER_SERVER = 100;
const COUNT_KEY = 'meta:accountCount';
function nickKey(nick) {
  return String(nick || '').trim().normalize('NFKC').toLocaleLowerCase();
}

const DEVICE_ID_RE = /^(win|android):[A-Za-z0-9][A-Za-z0-9._~-]{7,79}$/;
const DEVICE_PLATFORMS = new Set(['windows', 'android']);
const DEVICE_LIMITS = { windows: 2, android: 2 };
const REVOKED_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天内禁止被踢设备静默回流

function normalizeDeviceInput(deviceId, platform, deviceLabel) {
  const id = String(deviceId || '').trim();
  if (!id) return null;
  const p = String(platform || '').trim().toLowerCase();
  const prefix = p === 'windows' ? 'win' : p;
  if (!DEVICE_PLATFORMS.has(p) || !DEVICE_ID_RE.test(id) || !id.startsWith(prefix + ':')) throw new Error('invalid device identity');
  const label = String(deviceLabel || '').trim().slice(0, 40) || (p === 'android' ? '我的手机' : '我的电脑');
  return { id, platform: p, label };
}

function isBlockedIpv4Octets(a, b, c, d) {
  if (![a, b, c, d].every(n => Number.isInteger(n) && n >= 0 && n <= 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale / Alibaba metadata
  if (a === 169 && b === 254) return true; // Link-local & cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF protocol & TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // Multicast & reserved/broadcast
  return false;
}

function parseIpv4Strict(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets;
}

function parseIpv6Groups(rawHost) {
  let s = String(rawHost || '').trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!s || !s.includes(':')) return null;
  const pct = s.indexOf('%');
  if (pct !== -1) s = s.slice(0, pct);
  const dbl = s.split('::');
  if (dbl.length > 2) return null;
  const expandSide = side => {
    if (!side) return [];
    const parts = side.split(':');
    const groups = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) return null;
      if (part.includes('.')) {
        if (i !== parts.length - 1) return null;
        const v4 = parseIpv4Strict(part);
        if (!v4) return null;
        groups.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
        groups.push(parseInt(part, 16));
      }
    }
    return groups;
  };
  const left = expandSide(dbl[0]);
  if (!left) return null;
  if (dbl.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = expandSide(dbl[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array(missing).fill(0), ...right];
}

function isBlockedIpv6Groups(g) {
  if (!g || g.length !== 8) return true;
  if (g.every(x => x === 0)) return true; // ::
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 && g[6] === 0 && g[7] === 1) return true; // ::1
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) {
    return isBlockedIpv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff); // ::ffff:0:0/96
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b && (g[2] === 0 || g[2] === 1)) {
    return isBlockedIpv4Octets(g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff); // NAT64
  }
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA private
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

const BLOCKED_HOST_SUFFIXES = [
  'localhost', 'local', 'internal', 'localdomain', 'arpa', 'lan', 'home', 'intranet', 'corp',
  'localtest.me', 'lvh.me'
];

function validatePushWakeEndpoint(rawEndpoint) {
  const raw = String(rawEndpoint || '').trim();
  if (!raw) return { ok: false, error: 'endpoint required', ssrfBlocked: false };
  if (raw.length > 1024 || /[\s\x00-\x1f\x7f]/.test(raw)) {
    return { ok: false, error: 'invalid endpoint URL format', ssrfBlocked: false };
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'invalid endpoint URL', ssrfBlocked: false };
  }
  if (parsed.protocol.toLowerCase() !== 'https:') {
    return { ok: false, error: 'UnifiedPush endpoint must use https://', ssrfBlocked: false };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'endpoint must not embed credentials', ssrfBlocked: true };
  }
  const host = String(parsed.hostname || '').trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, error: 'endpoint host required', ssrfBlocked: true };
  if (
    BLOCKED_HOST_SUFFIXES.some(sfx => host === sfx || host.endsWith('.' + sfx))
    || host === 'metadata'
    || host === 'metadata.google.internal'
  ) {
    return { ok: false, error: 'private or internal UnifiedPush endpoint blocked (SSRF)', ssrfBlocked: true };
  }
  const v4 = parseIpv4Strict(host);
  if (v4) {
    if (isBlockedIpv4Octets(v4[0], v4[1], v4[2], v4[3])) {
      return { ok: false, error: 'private or reserved IPv4 UnifiedPush endpoint blocked (SSRF)', ssrfBlocked: true };
    }
    return { ok: true, endpoint: parsed.toString() };
  }
  if (host.includes(':')) {
    const v6 = parseIpv6Groups(host);
    if (!v6 || isBlockedIpv6Groups(v6)) {
      return { ok: false, error: 'private or reserved IPv6 UnifiedPush endpoint blocked (SSRF)', ssrfBlocked: true };
    }
    return { ok: true, endpoint: parsed.toString() };
  }
  if (!host.includes('.') || /^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return { ok: false, error: 'single-label or obfuscated host blocked (SSRF)', ssrfBlocked: true };
  }
  const wildcardIpMatch = host.match(/(?:^|\.)(\d{1,3}(?:[.-]\d{1,3}){3})\.(?:sslip|nip|xip)\.io$/);
  if (wildcardIpMatch) {
    const embedded = parseIpv4Strict(wildcardIpMatch[1].replace(/-/g, '.'));
    if (!embedded || isBlockedIpv4Octets(embedded[0], embedded[1], embedded[2], embedded[3])) {
      return { ok: false, error: 'wildcard DNS pointing to private IP blocked (SSRF)', ssrfBlocked: true };
    }
  }
  return { ok: true, endpoint: parsed.toString() };
}

// 心跳宽容窗口：客户端每 45s 上报一次心跳，服务端保留 150s（>3.3x）宽容，避免后台定时器抖动误判离线
const ONLINE_MS = 150 * 1000;

// 令牌校验只有这一个实现（架构不变量）。
// 两种口径共用它：`internalAdminGuard` 按子路径判定（DO 上业务路由与破坏性路由混住时用），
// `requireInternalAdmin` 无条件判定（整个 DO 都是管理面时用，如 AdminDO）。
const INTERNAL_ADMIN_SUBS = new Set(['/reset', '/prune']);
function adminTokenOk(request, env) {
  const expected = String(env && env.ADMIN_RESET_TOKEN || '');
  const provided = String(request.headers.get('x-internal-admin') || '');
  return !!expected && timingSafeEqualStr(provided, expected);
}
function internalAdminGuard(request, env, sub, scope) {
  if (!INTERNAL_ADMIN_SUBS.has(sub)) return null;
  if (adminTokenOk(request, env)) return null;
  return j({ ok: false, error: 'unauthorized internal admin route', scope: scope + sub }, 401);
}
function requireInternalAdmin(request, env, sub, scope) {
  if (adminTokenOk(request, env)) return null;
  return j({ ok: false, error: 'unauthorized internal admin route', scope: scope + sub }, 401);
}

/* ============================== RegistryDO ============================== */
export class RegistryDO {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.rateBuckets = new Map();
    this.authChallenges = new Map();
    // 建号串行链。DO 是单 isolate 但**不是**单请求：一个请求在 `await` 处会让位给下一个，
    // 所以「先数一下有没有满」和「再写进去」之间天生有窗口，10 个并发注册能一起读到 99 然后
    // 一起写，把 100 人的硬上限冲成 105。这条链把「查容量 → 铸号 → 落库 → 计数」锁成一段临界区。
    this.creationChain = Promise.resolve();
  }

  async withCreationLock(fn) {
    const run = this.creationChain.then(fn, fn);
    // 链尾必须吞掉错误，否则一次失败的注册会把整条链变成 rejected，之后所有注册都跟着报错。
    this.creationChain = run.then(() => undefined, () => undefined);
    return run;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/registry/, '') || '/';
    const guard = internalAdminGuard(request, this.env, sub, '/registry');
    if (guard) return guard;
    try {
      const limit = registryRateRule(sub);
      const bodyRoutes = ['/identity', '/login', '/login-by-code', '/bootstrap', '/unbootstrap', '/heartbeat', '/verify', '/resolve-peers', '/devices/rename', '/devices/revoke', '/pqc-key', '/prekeys', '/push-wake', '/auth/challenge', '/auth/verify', '/adopt', '/discard', '/retire', '/restore'];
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
      if (sub === '/identity' && request.method === 'POST') return await this.identity(body, request);
      if (sub === '/login' && request.method === 'POST') return await this.login(body);
      if (sub === '/bootstrap' && request.method === 'POST') return await this.bootstrap(body);
      if (sub === '/unbootstrap' && request.method === 'POST') return await this.unbootstrap(body);
      if (sub === '/heartbeat' && request.method === 'POST') return await this.heartbeat(body);
      if (sub === '/devices' && request.method === 'GET') return await this.devices(url.searchParams.get('code'));
      if (sub === '/devices/rename' && request.method === 'POST') return await this.renameDevice(body);
      if (sub === '/devices/revoke' && request.method === 'POST') return await this.revokeDevice(body);
      if (sub === '/pqc-key' && request.method === 'POST') return await this.setPqcKey(body);
      if (sub === '/prekeys' && request.method === 'POST') return await this.setPrekeys(body);
      if (sub === '/prekeys' && request.method === 'GET') return await this.fetchPrekeys(url.searchParams.get('code'));
      if (sub === '/push-wake' && request.method === 'POST') return await this.setPushWake(body);
      if (sub === '/push-wake-targets' && request.method === 'GET') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.pushWakeTargets(url.searchParams.get('code'));
      }
      if (sub === '/auth/challenge' && request.method === 'POST') return await this.authChallenge(body);
      if (sub === '/auth/verify' && request.method === 'POST') return await this.authVerify(body);
      if (sub === '/search' && request.method === 'GET') return await this.search(url);
      if (sub === '/verify' && request.method === 'POST') return await this.verify(body);
      if (sub === '/resolve-peers' && request.method === 'POST') return await this.resolvePeers(body);
      if (sub === '/prune' && request.method === 'POST') return await this.prune(await request.json());
      if (sub === '/reset' && request.method === 'POST') return await this.resetAll();
      // 内部专用两条（G4-K05）：NickIndex 锁判定「条目在但人没了」要回查账号是否真实存在，
      // 以及老索引首次触碰时把已占用的昵称迁移进锁。两个口都能按 code 或昵称拿到 nick/fp，
      // 比公开面更宽，所以在这里**单独**再要一次内部令牌——不能指望 internalAdminGuard，
      // 它只认 /reset 与 /prune，覆盖不到新子路径（建构 111 就是这么差点把整个 AdminDO 写成免认证）。
      if (sub === '/account' && request.method === 'GET') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.account(url.searchParams.get('code'), url.searchParams.getAll('deviceId'));
      }
      if (sub === '/nick-owner' && request.method === 'GET') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.nickOwner(url.searchParams.get('nick'));
      }
      // 换号（G4-K04c）的四条内部接口：导出旧记录、迁入新台、退役旧记录、失败补偿。
      // 它们能读写凭证字段，因此**每个口都单独要求内部令牌**，且不挂在任何公共分发支路上。
      if (sub === '/export' && request.method === 'GET') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.exportAccount(url.searchParams.get('code'));
      }
      if (sub === '/login-by-code' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.loginByCode(body);
      }
      if (sub === '/adopt' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.adoptAccount(body);
      }
      if (sub === '/discard' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.discardAdopted(body);
      }
      if (sub === '/retire' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.retireLegacy(body);
      }
      if (sub === '/restore' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.restoreLegacy(body);
      }
      // G4-K07 只读管理面：按台列出账号安全投影或占用摘要，严格过滤全部凭证/哈希字段。
      if (sub === '/admin-accounts' && request.method === 'GET') {
        const internal = requireInternalAdmin(request, this.env, sub, '/registry');
        if (internal) return internal;
        return await this.adminAccounts(url.searchParams.get('summary') === '1');
      }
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
      const entry = {
        id: raw.id,
        platform: raw.platform,
        label: String(raw.label || (raw.platform === 'android' ? '我的手机' : '我的电脑')).slice(0, 40),
        createdAt: Number(raw.createdAt) || Date.now(),
        lastSeen: Number(raw.lastSeen) || Date.now()
      };
      if (raw.pushWake && typeof raw.pushWake === 'object' && typeof raw.pushWake.endpoint === 'string') {
        const epCheck = validatePushWakeEndpoint(raw.pushWake.endpoint);
        if (epCheck.ok) {
          entry.pushWake = {
            endpoint: epCheck.endpoint,
            updatedAt: Number(raw.pushWake.updatedAt) || Date.now()
          };
        }
      }
      unique.set(raw.id, entry);
    }
    user.devices = [...unique.values()];
    return user.devices;
  }

  pruneRevokedDevices(user, now = Date.now()) {
    if (!user || !user.revokedDevices || typeof user.revokedDevices !== 'object' || Array.isArray(user.revokedDevices)) {
      return {};
    }
    const cleaned = {};
    for (const [id, ts] of Object.entries(user.revokedDevices)) {
      const revokedAt = Number(ts);
      if (DEVICE_ID_RE.test(id) && Number.isFinite(revokedAt) && now - revokedAt < REVOKED_DEVICE_TTL_MS) {
        cleaned[id] = revokedAt;
      }
    }
    user.revokedDevices = cleaned;
    return cleaned;
  }

  isDeviceRevoked(user, deviceId, now = Date.now()) {
    const id = String(deviceId || '').trim();
    if (!id || !user || !user.revokedDevices || typeof user.revokedDevices !== 'object') return false;
    const revokedAt = Number(user.revokedDevices[id]);
    return Number.isFinite(revokedAt) && now - revokedAt < REVOKED_DEVICE_TTL_MS;
  }

  registerDevice(user, deviceId, platform, deviceLabel, { fromHeartbeat = false } = {}) {
    const rawId = String(deviceId || '').trim();
    const now = Date.now();
    this.pruneRevokedDevices(user, now);
    if (fromHeartbeat && rawId && this.isDeviceRevoked(user, rawId, now)) {
      return { ok: false, error: 'device_revoked', status: 403 };
    }
    const device = normalizeDeviceInput(deviceId, platform, deviceLabel);
    if (!device) return { ok: true, device: null };
    const devices = this.normalizeDevices(user);
    const existing = devices.find(item => item.id === device.id);
    if (existing) {
      existing.platform = device.platform;
      existing.label = device.label;
      existing.lastSeen = now;
      if (!fromHeartbeat && user.revokedDevices && Object.prototype.hasOwnProperty.call(user.revokedDevices, device.id)) {
        delete user.revokedDevices[device.id];
      }
      return { ok: true, device: existing };
    }
    const used = devices.filter(item => item.platform === device.platform).length;
    if (used >= DEVICE_LIMITS[device.platform]) {
      return { ok: false, error: `${device.platform} device limit reached`, limit: DEVICE_LIMITS[device.platform] };
    }
    if (!fromHeartbeat && user.revokedDevices && Object.prototype.hasOwnProperty.call(user.revokedDevices, device.id)) {
      delete user.revokedDevices[device.id];
    }
    const created = { ...device, createdAt: now, lastSeen: now };
    devices.push(created);
    return { ok: true, device: created };
  }

  safeDevices(user) {
    return this.normalizeDevices(user).map(({ id, platform, label, createdAt, lastSeen, pushWake }) => ({
      id,
      platform,
      label,
      createdAt,
      lastSeen,
      pushWakeEnabled: Boolean(pushWake && pushWake.endpoint)
    }));
  }
  // 昵称索引是唯一真值源。历史上这些路径靠 `storage.list({prefix:'user:'})` 全表扫描兜底，
  // 而 DO 的 list 默认只回 1000 键：超过 1000 用户后重名校验会静默漏判，昵称唯一性从此失效。
  // 索引值可以是 {codes:[...]}（一个昵称历史上被多人占用过）或裸路由号字符串（旧数据）。
  async readNickCodes(nick) {
    const raw = await this.state.storage.get('nick:' + nickKey(nick));
    if (!raw) return [];
    if (typeof raw === 'string') return [raw];
    if (raw && Array.isArray(raw.codes)) return raw.codes.filter(code => typeof code === 'string' && code);
    return [];
  }
  async writeNickCodes(nick, codes) {
    const unique = [...new Set(codes.filter(Boolean))];
    const key = 'nick:' + nickKey(nick);
    if (!unique.length) { await this.state.storage.delete(key); return; }
    await this.state.storage.put(key, { codes: unique });
  }
  async addNickCode(nick, code) {
    const codes = await this.readNickCodes(nick);
    if (!codes.includes(code)) codes.push(code);
    await this.writeNickCodes(nick, codes);
  }
  async removeNickCode(nick, code) {
    const codes = await this.readNickCodes(nick);
    const kept = codes.filter(item => item !== code);
    if (kept.length !== codes.length) await this.writeNickCodes(nick, kept);
  }
  // resolveNick 不扫描全表：只按索引取回有限个候选。listedOnly=false 用于登录——
  // 取消自举的账号仍然登记在索引里，否则用户无法凭「昵称 + 密码」找回身份。
  async resolveNick(nick, { listedOnly = false } = {}) {
    const wanted = nickKey(nick);
    const codes = await this.readNickCodes(nick);
    const found = [];
    const dead = [];
    for (const code of codes) {
      const user = await this.userByCode(code);
      if (!user || nickKey(user.nick) !== wanted) { dead.push(code); continue; }
      if (listedOnly && !user.listed) continue;
      found.push(user);
    }
    if (dead.length) await this.writeNickCodes(nick, codes.filter(code => !dead.includes(code)));
    return found;
  }
  async userByNick(nick) {
    const listed = await this.resolveNick(nick, { listedOnly: true });
    return listed[0] || null;
  }
  async userByNickAny(nick) {
    const any = await this.resolveNick(nick, { listedOnly: false });
    return any[0] || null;
  }

  /**
   * 内部回查：这个路由号在**这一台**上是否真实存在。NickIndex 自己答不了这个问题
   * （跨 DO 没有查询接缝），而「条目在、人没了」正是租约协议要自愈的那种失败（架构不变量）。
   */
  async account(code, deviceIds = []) {
    const wanted = String(code || '').trim();
    const u = wanted ? await this.userByCode(wanted) : null;
    if (!u) return j({ ok: true, exists: false, code: wanted });
    const checkedDevices = (Array.isArray(deviceIds) ? deviceIds : [deviceIds])
      .map(d => String(d || '').trim())
      .filter(Boolean);
    const now = Date.now();
    const deviceRevoked = checkedDevices.some(dev => this.isDeviceRevoked(u, dev, now));
    return j({
      ok: true,
      exists: true,
      code: u.code,
      fp: u.fp,
      pub: u.pub || null,
      nick: u.nick || null,
      listed: !!u.listed,
      lastSeen: Number(u.lastSeen) || 0,
      renumberedTo: u.renumberedTo || null,
      ...(checkedDevices.length ? { deviceRevoked } : {})
    });
  }

  /**
   * 换号的四个内部步骤（G4-K04c）。跨 DO 没有事务，所以每一步都必须可重试、可观测：
   * export → adopt → retire → alias commit，任何一步失败都由 Worker 补偿。这里只负责单步原子性。
   */
  async exportAccount(code) {
    const wanted = String(code || '').trim();
    const u = wanted ? await this.userByCode(wanted) : null;
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    return j({ ok: true, exists: true, code: u.code, user: u });
  }

  async adoptAccount(body) {
    const record = body && body.user;
    const fromKey = legacyCodeKey(body && body.from);
    if (!record || typeof record !== 'object') return j({ ok: false, error: 'user record required' }, 400);
    if (fromKey === null) return j({ ok: false, error: 'from must be a 6-digit legacy route id' }, 400);
    if (legacyCodeKey(record.code) !== fromKey) return j({ ok: false, error: 'record code does not match from' }, 400);
    const fp = String(record.fp || '').trim();
    if (!fp) return j({ ok: false, error: 'record fp required' }, 400);
    const rank = this.serverRank();
    if (rank === null) return j({ ok: false, error: 'adopt requires a server rank' }, 503);
    return this.withCreationLock(async () => {
      const existing = await this.userByFp(fp);
      if (existing) {
        // 重试落到同一台：返回已经铸好的新号，而不是再铸一个。`importedFrom` 是这条幂等性的锚。
        if (String(existing.importedFrom || '') === fromKey) {
          return j({ ok: true, code: existing.code, rank, existed: true, importedFrom: fromKey, devices: this.safeDevices(existing) });
        }
        return j({ ok: false, error: 'fp already lives on this server', code: existing.code }, 409);
      }
      const used = await this.accountCount();
      if (used >= MAX_ACCOUNTS_PER_SERVER) {
        return j({ ok: false, reason: 'server-full', error: 'server at capacity', rank, limit: MAX_ACCOUNTS_PER_SERVER, used }, 507);
      }
      const code = await this.genCode();
      const now = Date.now();
      const adopted = JSON.parse(JSON.stringify(record));
      adopted.code = code;
      adopted.fp = fp;
      adopted.nick = typeof record.nick === 'string' ? record.nick : null;
      adopted.listed = !!record.listed;
      adopted.importedFrom = fromKey;
      adopted.renumberedAt = now;
      adopted.lastSeen = now;
      adopted.created = Number(record.created) || now;
      adopted.devices = Array.isArray(record.devices) ? record.devices : [];
      delete adopted.renumberedTo;
      this.normalizeDevices(adopted);
      await this.saveUser(adopted);
      await this.state.storage.put(COUNT_KEY, used + 1);
      return j({ ok: true, code, rank, existed: false, importedFrom: fromKey, devices: this.safeDevices(adopted) });
    });
  }

  async discardAdopted(body) {
    const code = String(body && body.code || '').trim();
    const fp = String(body && body.fp || '').trim();
    const fromKey = legacyCodeKey(body && body.from);
    if (!code || !fp || fromKey === null) return j({ ok: false, error: 'code/fp/from required' }, 400);
    return this.withCreationLock(async () => {
      const u = await this.userByCode(code);
      if (!u) return j({ ok: true, discarded: false, missing: true });
      // 只允许丢弃「这次换号刚铸出来、还没被人用过」的账号。指纹或来源对不上就不能删：
      // 那可能是另一个用户的真实账号，误删比留一个孤儿严重得多。
      if (u.fp !== fp || String(u.importedFrom || '') !== fromKey) {
        return j({ ok: false, error: 'adopted account does not match discard request' }, 409);
      }
      await this.state.storage.delete('user:' + code);
      await this.state.storage.delete('fp:' + fp);
      const remaining = (await listAll(this.state.storage, 'user:')).length;
      await this.state.storage.put(COUNT_KEY, remaining);
      return j({ ok: true, discarded: true, code, remaining });
    });
  }

  async retireLegacy(body) {
    const code = String(body && body.code || '').trim();
    const to = String(body && body.to || '').trim();
    if (!code) return j({ ok: false, error: 'code required' }, 400);
    if (parseRouteId(to) === null) return j({ ok: false, error: 'to must be a cluster route id' }, 400);
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (legacyCodeKey(u.code) === null) return j({ ok: false, error: 'only legacy accounts can be retired' }, 400);
    if (u.renumberedTo) {
      if (u.renumberedTo === to) return j({ ok: true, retired: true, existed: true, code: u.code, renumberedTo: to });
      return j({ ok: false, error: 'account already renumbered elsewhere', code: u.renumberedTo }, 409);
    }
    u.renumberedTo = to;
    u.renumberedAt = Date.now();
    // lastSeen 记换号时刻而不是保留旧值：旧记录还会在昵称搜索里被读到（K06 之前），
    // 让好友看到「刚活跃过」比看到一个半年前的时间戳更接近事实。
    u.lastSeen = u.renumberedAt;
    await this.saveUser(u);
    return j({ ok: true, retired: true, existed: false, code: u.code, renumberedTo: to });
  }

  async restoreLegacy(body) {
    const code = String(body && body.code || '').trim();
    const to = String(body && body.to || '').trim();
    if (!code || !to) return j({ ok: false, error: 'code/to required' }, 400);
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (!u.renumberedTo) return j({ ok: true, restored: false, already: true });
    if (u.renumberedTo !== to) return j({ ok: false, error: 'renumberedTo changed, refusing to restore' }, 409);
    delete u.renumberedTo;
    delete u.renumberedAt;
    await this.saveUser(u);
    return j({ ok: true, restored: true, code: u.code });
  }

  /**
   * 内部查询：按建构 104 那份本机索引，这个昵称当前归谁。
   * 口径与 `bootstrap` 自己的重名检查**逐字一致**（只看 listed 的账号）——取消自举的账号保留索引
   * 用于「昵称+密码」找回身份，但不再占住显示名。两份口径若不一致，就会出现「锁说有主、账号说没主」
   * 的对不上账，而那种不一致只会表现为随机注册失败。
   */
  async nickOwner(nick) {
    const owner = await this.userByNick(String(nick || '').trim());
    if (!owner) return j({ ok: true, found: false, code: null, fp: null });
    return j({ ok: true, found: true, code: owner.code, fp: owner.fp, nick: owner.nick, lastSeen: Number(owner.lastSeen) || 0 });
  }
  // 路由号是对外可见的账号标识，随机源必须是 CSPRNG：可预测的码意味着可预先算出他人的路由号。
  //
  // 台号从实例名认：`user-<rank>` 是本台，`global` 是分片之前的旧实例（只读存量，不再发放新号）。
  // 这是唯一一处把实例名和台号对上的地方，而且它只做**解释**不做拼接——拼接仍归 shard.js。
  serverRank() {
    // Cloudflare Workers 上 idFromName('user-1') 的 state.id.toString() 是 64 位 hex 哈希，
    // 原始实例名在 state.id.name；内存单测则直接传字符串 state.id。两者兼容读取。
    const raw = (this.state && this.state.id && this.state.id.name) || (this.state && this.state.id) || '';
    const matched = /^user-(\d+)$/.exec(String(raw));
    if (!matched) return null;
    const rank = Number(matched[1]);
    return Number.isInteger(rank) && rank >= 1 ? rank : null;
  }

  /**
   * 本台已住多少个账号。计数键缺失时用一次全量清点和好（本台容量上限 100，所以这次扫描很小，
   * 而 `prune`/`reset` 本来就在做更大的扫描）——**不**用「当作 0」，因为把缺失当成 0 会让一台
   * 已经住满的机器继续接收注册，而那正是这条检查存在的理由。
   */
  async accountCount() {
    const stored = await this.state.storage.get(COUNT_KEY);
    if (Number.isInteger(stored) && stored >= 0) return stored;
    const entries = await listAll(this.state.storage, 'user:');
    return entries.length;
  }

  async genCode() {
    const rank = this.serverRank();
    // fail-closed：旧实例不再发放新路由号。走到这里说明 Worker 把新注册投错了地方，
    // 与其悄悄发一个 6 位老码（那会让 §14.2 的容量与密度模型失效），不如把错误报出来。
    if (rank === null) throw new Error('legacy registry instance must not mint new route ids');
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = formatRouteId(rank, randomUserSlot());
      // 合成后必须还能路由回**本台**：这条自检看着多余，但它是唯一能在发放当场发现
      // 「台号与实例名不一致」的地方——一旦发出不属于本台的号，账号就永远取不回来了。
      if (routingInstanceFor(code) !== `user-${rank}`) throw new Error('minted route id does not route back to this server');
      if (!(await this.state.storage.get('user:' + code))) return code;
    }
    throw new Error('路由号空间已耗尽');
  }

  isValidMlKem768Pub(raw) {
    if (typeof raw !== 'string') return false;
    const s = raw.trim();
    // FIPS 203 ML-KEM-768 ek = 1184 bytes -> base64url (unpadded) 固定 1579 字符
    if (s.length !== 1579 || !/^[A-Za-z0-9_-]+$/.test(s)) return false;
    return true;
  }

  sanitizePub(pub) {
    if (!pub || typeof pub !== 'object' || Array.isArray(pub)) return null;
    const out = {};
    if (typeof pub.x25519 === 'string' && pub.x25519.trim()) out.x25519 = pub.x25519.trim().slice(0, 128);
    if (typeof pub.ed25519 === 'string' && pub.ed25519.trim()) out.ed25519 = pub.ed25519.trim().slice(0, 128);
    if (typeof pub.mlkem768 === 'string' && this.isValidMlKem768Pub(pub.mlkem768)) {
      out.mlkem768 = pub.mlkem768.trim();
    }
    return Object.keys(out).length ? out : null;
  }

  async setPqcKey({ code, mlkem768 }) {
    const cleanCode = String(code || '').trim();
    if (!cleanCode) return j({ ok: false, error: 'code required' }, 400);
    if (!this.isValidMlKem768Pub(mlkem768)) {
      return j({ ok: false, error: 'invalid mlkem768 public key (expected FIPS 203 1184B base64url)' }, 400);
    }
    const u = await this.userByCode(cleanCode);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    u.pub = Object.assign({}, u.pub || {}, { mlkem768: String(mlkem768).trim() });
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, code: u.code, pub: u.pub });
  }

  async identity({ fp, pub, password, recovery, deviceId, platform, deviceLabel }, req) {
    if (!fp) return j({ ok: false, error: 'fp required' }, 400);
    const cleanPub = this.sanitizePub(pub);
    const isNewRegistration = !!(req && req.headers && req.headers.get('x-cfw-new-registration') === '1');
    const existed = await this.userByFp(fp);
    if (existed) {
      // 别名目录查不到（或尚未提交）时，旧记录上的墓碑是最后一道提示：告诉 Worker 去新台，
      // 而不是让客户端继续拿旧号登录、把设备登记在一份已经退役的记录上。
      if (existed.renumberedTo) {
        return j({ ok: false, error: 'route id changed', code: existed.renumberedTo, previousCode: existed.code, renumbered: true }, 409);
      }
      // 抗风险硬门禁：无 code 的新建注册绝不允许覆盖/接管已存在 fp 的账号，且绝不允许替换已绑定的 X25519 公钥。
      if (isNewRegistration) {
        return j({ ok: false, error: 'identity already registered; authenticate with existing code' }, 409);
      }
      if (cleanPub && existed.pub && existed.pub.x25519 && cleanPub.x25519 && existed.pub.x25519 !== cleanPub.x25519) {
        return j({ ok: false, error: 'public key mismatch for existing identity' }, 409);
      }
      // 旧客户端可能在身份创建时没有提交公钥；仅当原公钥为空时允许首次补写。
      // 存量账号的 mlkem768 升级必须走已鉴权接口 POST /registry/pqc-key，绝不走无鉴权覆盖。
      if (cleanPub && (!existed.pub || !existed.pub.x25519)) {
        existed.pub = cleanPub;
      }
      if (password !== undefined || recovery !== undefined) {
        if (typeof password !== 'string' || password.length < 8 || !recovery || !recovery.salt || !recovery.iv || !recovery.ct) return j({ ok: false, error: 'recovery password must be at least 8 characters' }, 400);
        existed.passwordSalt = String(recovery.salt);
        existed.passwordHash = await sha256Hex(existed.passwordSalt + ':' + password);
        existed.recovery = { salt: String(recovery.salt), iv: String(recovery.iv), ct: String(recovery.ct) };
      }
      const deviceResult = this.registerDevice(existed, deviceId, platform, deviceLabel);
      if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
      existed.lastSeen = Date.now();
      await this.saveUser(existed);
      return j({ ok: true, code: existed.code, existed: true, pub: existed.pub || null, device: deviceResult.device, devices: this.safeDevices(existed) });
    }
    if (password !== undefined || recovery !== undefined) {
      if (typeof password !== 'string' || password.length < 8 || !recovery || !recovery.salt || !recovery.iv || !recovery.ct) return j({ ok: false, error: 'recovery password must be at least 8 characters' }, 400);
    }
    // 容量由**本台**原子判定（架构不变量）：DO 单线程，所以「数一下再决定」本身就不会超卖。
    // 旧实例（global）不再接收新注册——新账号必须落在某一台上，否则 100 人/台这条产品规则
    // 根本没有执行者。Worker 若把请求投到这里，是路由错，如实报 503 而不是悄悄发老码。
    const rank = this.serverRank();
    if (rank === null) return j({ ok: false, error: 'registration requires a server rank (legacy instance is closed)' }, 503);
    // 整段临界区：查容量 → 铸号 → 落库 → 计数 +1。放在锁外的任何一步都会让并发注册超卖。
    return this.withCreationLock(async () => {
      const used = await this.accountCount();
      if (used >= MAX_ACCOUNTS_PER_SERVER) {
        return j({ ok: false, reason: 'server-full', error: 'server at capacity', rank, limit: MAX_ACCOUNTS_PER_SERVER, used }, 507);
      }
      const code = await this.genCode();
      const issued = generateCredentialCode();
      const credSalt = randomHex(16);
      const credHash = await hashCredentialCode(issued.compact, credSalt);
      const u = {
        code, fp, pub: cleanPub || null, nick: null, vcHash: null, vcSalt: null,
        credSalt, credHash,
        listed: false, lastSeen: Date.now(), created: Date.now(), devices: []
      };
      const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
      if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
      if (password !== undefined) {
        u.passwordSalt = String(recovery.salt);
        u.passwordHash = await sha256Hex(u.passwordSalt + ':' + password);
        u.recovery = { salt: String(recovery.salt), iv: String(recovery.iv), ct: String(recovery.ct) };
      }
      await this.saveUser(u);
      // 计数写的是**绝对值** `used + 1`，不是 `count += 1`：在锁内我们已经读过 used，写绝对值
      // 就不可能因重算时机（账号已落库）而偏大。偏大一格意味着 100 人的上限实际只有 99，
      // 而这种偏差永远不会报错——它只会在某天被发现时解释不了一台为什么"满"得比规则早。
      await this.state.storage.put(COUNT_KEY, used + 1);
      return j({ ok: true, code, credentialCode: issued.normalized, existed: false, rank, device: deviceResult.device, devices: this.safeDevices(u) });
    });
  }

  async login({ nick, credentialCode, password, deviceId, platform, deviceLabel }) {
    const n = String(nick || '').trim();
    const hasCred = typeof credentialCode === 'string' && credentialCode.trim().length > 0;
    const hasPassword = typeof password === 'string';
    if (n.length < 2 || n.length > 16 || (!hasCred && !hasPassword)) {
      return j({ ok: false, error: 'nick and credentialCode (or legacy password) required' }, 400);
    }
    if (hasCred) {
      const checked = validateCredentialCode(credentialCode);
      if (!checked.ok) return j({ ok: false, error: 'invalid credential code', reason: checked.reason }, 400);
    }
    // 同一昵称索引下可能登记多个账号（其一已取消自举，或启用唯一昵称规则前的历史重名），
    // 所以必须逐个候选比对凭证，不能只取第一个命中就判定失败。
    const candidates = await this.resolveNick(n, { listedOnly: false });
    if (!candidates.length) return j({ ok: false, error: 'account not found' }, 404);
    let u = null;
    let authMethod = 'password';
    let newlyIssuedCred = null;
    if (hasCred) {
      const withCred = candidates.filter(c => c.credHash && c.credSalt);
      if (!withCred.length) return j({ ok: false, error: '此账号尚未签发 12 位身份码凭证，请先用旧设备登录升级' }, 409);
      for (const candidate of withCred) {
        const verified = await verifyCredentialCode(credentialCode, candidate.credSalt, candidate.credHash);
        if (verified.ok) { u = candidate; authMethod = 'credentialCode'; break; }
      }
      if (!u) return j({ ok: false, error: 'credential code incorrect' }, 403);
    } else {
      const recoverable = candidates.filter(c => c.passwordHash && c.passwordSalt && c.recovery);
      if (!recoverable.length) return j({ ok: false, error: '此账号尚未设置恢复密码，请在原设备设置后再登录' }, 409);
      for (const candidate of recoverable) {
        if ((await sha256Hex(candidate.passwordSalt + ':' + password)) === candidate.passwordHash) { u = candidate; break; }
      }
      if (!u) return j({ ok: false, error: 'password incorrect' }, 403);
      if (!u.credHash || !u.credSalt) {
        const issued = generateCredentialCode();
        u.credSalt = randomHex(16);
        u.credHash = await hashCredentialCode(issued.compact, u.credSalt);
        newlyIssuedCred = issued.normalized;
      }
    }
    // 已换号：不要在旧记录上登记设备（那会让新记录永远看不到这台设备）。
    // 只把新号交回 Worker，由它按 code 去新台完成设备同步。
    if (u.renumberedTo) {
      return j({
        ok: true, code: u.renumberedTo, previousCode: u.code, renumbered: true, authMethod,
        ...(newlyIssuedCred ? { credentialCode: newlyIssuedCred } : {}),
        fp: u.fp, pub: u.pub || null, nick: u.nick, listed: !!u.listed,
        recovery: u.recovery || null, device: null, devices: this.safeDevices(u)
      });
    }
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
    await this.saveUser(u);
    return j({
      ok: true, code: u.code, fp: u.fp, pub: u.pub || null, nick: u.nick, listed: !!u.listed,
      authMethod, ...(newlyIssuedCred ? { credentialCode: newlyIssuedCred } : {}),
      recovery: u.recovery || null, device: deviceResult.device, devices: this.safeDevices(u)
    });
  }

  /**
   * 内部登录：经 NickIndexDO 解析到目标分片后，按 code+fp 认证（支持 12 位身份码与存量旧密码过渡）。
   * 它不做昵称解析，避免成为第二条「按昵称找账号」的分发路径。
   */
  async loginByCode({ code, fp, credentialCode, password, deviceId, platform, deviceLabel }) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u || u.fp !== String(fp || '').trim()) return j({ ok: false, error: 'account not found' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, renumbered: true }, 409);
    const hasCred = typeof credentialCode === 'string' && credentialCode.trim().length > 0;
    let authMethod = 'password';
    let newlyIssuedCred = null;
    if (hasCred) {
      const checked = validateCredentialCode(credentialCode);
      if (!checked.ok) return j({ ok: false, error: 'invalid credential code', reason: checked.reason }, 400);
      if (!u.credHash || !u.credSalt) return j({ ok: false, error: '此账号尚未签发 12 位身份码凭证，请先用旧设备登录升级' }, 409);
      const verified = await verifyCredentialCode(credentialCode, u.credSalt, u.credHash);
      if (!verified.ok) return j({ ok: false, error: 'credential code incorrect' }, 403);
      authMethod = 'credentialCode';
    } else {
      if (!u.passwordHash || !u.passwordSalt || !u.recovery) return j({ ok: false, error: '此账号尚未设置恢复密码，请在原设备设置后再登录' }, 409);
      if (typeof password !== 'string' || (await sha256Hex(u.passwordSalt + ':' + password)) !== u.passwordHash) {
        return j({ ok: false, error: 'password incorrect' }, 403);
      }
      if (!u.credHash || !u.credSalt) {
        const issued = generateCredentialCode();
        u.credSalt = randomHex(16);
        u.credHash = await hashCredentialCode(issued.compact, u.credSalt);
        newlyIssuedCred = issued.normalized;
      }
    }
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel);
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, limit: deviceResult.limit }, 409);
    await this.saveUser(u);
    return j({
      ok: true, code: u.code, fp: u.fp, pub: u.pub || null, nick: u.nick, listed: !!u.listed,
      authMethod, ...(newlyIssuedCred ? { credentialCode: newlyIssuedCred } : {}),
      recovery: u.recovery || null, device: deviceResult.device, devices: this.safeDevices(u),
      ...(u.importedFrom ? { renumbered: true, previousCode: u.importedFrom } : {})
    });
  }

  async bootstrap({ code, nick, vc }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    const n = (nick || '').trim();
    if (n.length < 2 || n.length > 16) return j({ ok: false, error: 'nick length 2-16' }, 400);
    const owner = await this.userByNick(n);
    if (owner && owner.code !== u.code) return j({ ok: false, error: 'nick already in use' }, 409);
    const oldNick = u.nick;
    if (oldNick && oldNick !== n) await this.removeNickCode(oldNick, u.code);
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
    await this.addNickCode(n, u.code);
    return j({ ok: true, code: u.code, nick: u.nick, hasVc: !!u.vcHash, online: true });
  }

  async unbootstrap({ code }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    u.listed = false;
    u.lastSeen = Date.now();
    await this.saveUser(u);
    // 索引保留：取消自举只让账号从搜索中消失，但用户仍必须能凭「昵称 + 密码」登录找回身份。
    // 旧实现在这里删除索引，导致未自举账号的登录只能靠全表扫描命中——扫描一被截断账号就永久找不回。
    return j({ ok: true, code: u.code, listed: false });
  }

  async heartbeat({ code, deviceId, platform, deviceLabel, _sessionDeviceId }) {
    const u = await this.userByCode(code);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    const checkDev = String(deviceId || _sessionDeviceId || '').trim();
    if (checkDev && this.isDeviceRevoked(u, checkDev)) {
      return j({ ok: false, error: 'device_revoked' }, 403);
    }
    const deviceResult = this.registerDevice(u, deviceId, platform, deviceLabel, { fromHeartbeat: true });
    if (!deviceResult.ok) return j({ ok: false, error: deviceResult.error, ...(deviceResult.limit ? { limit: deviceResult.limit } : {}) }, deviceResult.status || 409);
    u.lastSeen = Date.now();
    await this.saveUser(u);
    return j({ ok: true, code: u.code, listed: u.listed, nick: u.nick, hasVc: !!u.vcHash, device: deviceResult.device, devices: this.safeDevices(u) });
  }

  async devices(code) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    return j({ ok: true, code: u.code, devices: this.safeDevices(u) });
  }

  async renameDevice({ code, deviceId, deviceLabel }) {
    const u = await this.userByCode(String(code || '').trim());
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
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
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    const id = String(deviceId || '').trim();
    if (!DEVICE_ID_RE.test(id)) return j({ ok: false, error: 'deviceId required' }, 400);
    const devices = this.normalizeDevices(u);
    const index = devices.findIndex(item => item.id === id);
    if (index < 0) return j({ ok: false, error: 'device not found' }, 404);
    devices.splice(index, 1);
    const now = Date.now();
    this.pruneRevokedDevices(u, now);
    u.revokedDevices = u.revokedDevices || {};
    u.revokedDevices[id] = now;
    await this.saveUser(u);
    return j({ ok: true, code: u.code, revoked: id, devices: this.safeDevices(u) });
  }

  async setPrekeys(body) {
    const code = String(body && body.code || '').trim();
    if (!code) return j({ ok: false, error: 'code required' }, 400);
    const user = await this.userByCode(code);
    if (!user) return j({ ok: false, error: 'unknown code' }, 404);
    const spkRaw = body && body.spk;
    const B64U_PUB_RE = /^[A-Za-z0-9_-]{42,44}$/;
    if (!spkRaw || typeof spkRaw !== 'object' || !B64U_PUB_RE.test(String(spkRaw.pub || ''))) {
      return j({ ok: false, error: 'invalid signed prekey (spk.pub)' }, 400);
    }
    const spk = {
      id: String(spkRaw.id || ('spk_' + Date.now().toString(36))).slice(0, 64),
      pub: String(spkRaw.pub),
      sig: spkRaw.sig ? String(spkRaw.sig).slice(0, 256) : null,
      updatedAt: Date.now()
    };
    const rawOpks = Array.isArray(body && body.opks) ? body.opks : [];
    const existingOpks = (user.prekeys && Array.isArray(user.prekeys.opks) && !body.replaceOpks)
      ? user.prekeys.opks.slice()
      : [];
    const seen = new Set(existingOpks.map(o => o && o.id));
    for (const item of rawOpks) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim().slice(0, 64);
      const pub = String(item.pub || '').trim();
      if (!id || !B64U_PUB_RE.test(pub) || seen.has(id)) continue;
      seen.add(id);
      existingOpks.push({ id, pub });
      if (existingOpks.length >= 100) break;
    }
    user.prekeys = { spk, opks: existingOpks.slice(-100), updatedAt: Date.now() };
    user.lastSeen = Date.now();
    await this.saveUser(user);
    return j({ ok: true, code: user.code, spkId: spk.id, opkCount: user.prekeys.opks.length });
  }

  async fetchPrekeys(codeRaw) {
    const code = String(codeRaw || '').trim();
    if (!code) return j({ ok: false, error: 'code required' }, 400);
    const user = await this.userByCode(code);
    if (!user) return j({ ok: false, error: 'unknown code' }, 404);
    const pk = user.prekeys;
    if (!pk || !pk.spk || !pk.spk.pub) {
      return j({
        ok: true,
        code: user.code,
        fp: user.fp,
        pub: user.pub || null,
        hasPrekeys: false,
        spk: null,
        opk: null,
        remainingOpks: 0
      });
    }
    let opk = null;
    if (Array.isArray(pk.opks) && pk.opks.length > 0) {
      opk = pk.opks.shift();
      await this.saveUser(user);
    }
    return j({
      ok: true,
      code: user.code,
      fp: user.fp,
      pub: user.pub || null,
      hasPrekeys: true,
      spk: pk.spk,
      opk,
      remainingOpks: Array.isArray(pk.opks) ? pk.opks.length : 0
    });
  }

  async setPushWake({ code, deviceId, endpoint, _sessionDeviceId } = {}) {
    const cleanCode = String(code || '').trim();
    const id = String(deviceId || '').trim();
    if (!cleanCode) return j({ ok: false, error: 'code required' }, 400);
    if (!DEVICE_ID_RE.test(id)) return j({ ok: false, error: 'valid deviceId required' }, 400);
    const sessionDev = String(_sessionDeviceId || '').trim();
    if (sessionDev && sessionDev !== id) {
      return j({ ok: false, error: 'session cannot modify another device push wake' }, 403);
    }
    const u = await this.userByCode(cleanCode);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) {
      return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    }
    if (this.isDeviceRevoked(u, id)) {
      return j({ ok: false, error: 'device_revoked' }, 403);
    }
    const device = this.normalizeDevices(u).find(item => item.id === id);
    if (!device) return j({ ok: false, error: 'device not found' }, 404);
    const rawEndpoint = endpoint === null || endpoint === undefined ? '' : String(endpoint).trim();
    if (!rawEndpoint) {
      delete device.pushWake;
      await this.saveUser(u);
      return j({ ok: true, code: u.code, deviceId: id, enabled: false, devices: this.safeDevices(u) });
    }
    const check = validatePushWakeEndpoint(rawEndpoint);
    if (!check.ok) {
      return j({ ok: false, error: check.error, ssrfBlocked: !!check.ssrfBlocked }, 400);
    }
    const now = Date.now();
    device.pushWake = { endpoint: check.endpoint, updatedAt: now };
    await this.saveUser(u);
    return j({ ok: true, code: u.code, deviceId: id, enabled: true, updatedAt: now, devices: this.safeDevices(u) });
  }

  async pushWakeTargets(code) {
    const cleanCode = String(code || '').trim();
    const u = cleanCode ? await this.userByCode(cleanCode) : null;
    if (!u) return j({ ok: true, exists: false, code: cleanCode, targets: [] });
    if (u.renumberedTo) {
      return j({ ok: true, exists: true, code: u.code, renumberedTo: u.renumberedTo, targets: [] });
    }
    const now = Date.now();
    const targets = [];
    for (const dev of this.normalizeDevices(u)) {
      if (this.isDeviceRevoked(u, dev.id, now)) continue;
      if (dev.pushWake && dev.pushWake.endpoint) {
        targets.push({
          deviceId: dev.id,
          endpoint: dev.pushWake.endpoint,
          updatedAt: dev.pushWake.updatedAt || 0
        });
      }
    }
    return j({ ok: true, exists: true, code: u.code, targets });
  }

  /**
   * G4-K09：X25519 密钥持有证明握手（Challenge → Verify → 无状态 Session Token）。
   * 挑战态只存内存、TTL 60 秒、单次消费即删（防重放）。
   */
  async authChallenge({ code, deviceId } = {}) {
    const targetCode = String(code || '').trim();
    if (!targetCode) return j({ ok: false, error: 'code required' }, 400);
    const u = await this.userByCode(targetCode);
    if (!u) return j({ ok: false, error: 'unknown code' }, 404);
    if (u.renumberedTo) return j({ ok: false, error: 'route id changed', code: u.renumberedTo, previousCode: u.code, renumbered: true }, 409);
    if (!u.pub || !u.pub.x25519) return j({ ok: false, error: 'account has no x25519 public key' }, 409);
    const dev = deviceId ? String(deviceId).trim() : '';
    if (dev && this.isDeviceRevoked(u, dev)) {
      return j({ ok: false, error: 'device_revoked' }, 403);
    }

    const now = Date.now();
    if (this.authChallenges.size >= 512) {
      for (const [cid, entry] of this.authChallenges) {
        if (entry.expiresAt <= now) this.authChallenges.delete(cid);
      }
      while (this.authChallenges.size >= 512) {
        const oldest = this.authChallenges.keys().next().value;
        if (oldest === undefined) break;
        this.authChallenges.delete(oldest);
      }
    }

    const { privJwk, pubX } = await generateEphemeralX25519();
    const challengeId = randomHex(16);
    const nonce = randomHex(16);
    this.authChallenges.set(challengeId, {
      challengeId,
      code: u.code,
      fp: u.fp,
      deviceId: dev,
      serverPrivJwk: privJwk,
      nonce,
      expiresAt: now + AUTH_CHALLENGE_TTL_MS
    });
    return j({
      ok: true,
      challengeId,
      code: u.code,
      serverEphemPub: pubX,
      nonce,
      expiresInMs: AUTH_CHALLENGE_TTL_MS
    });
  }

  async authVerify({ code, challengeId, deviceId, proof } = {}) {
    const targetCode = String(code || '').trim();
    const cid = String(challengeId || '').trim();
    const providedProof = String(proof || '').trim();
    if (!targetCode || !cid || !providedProof) return j({ ok: false, error: 'code/challengeId/proof required' }, 400);
    const challenge = this.authChallenges.get(cid);
    // 无论成功或失败立刻删除，确保挑战严格单次使用（防重放）。
    if (challenge) this.authChallenges.delete(cid);
    if (!challenge || challenge.expiresAt <= Date.now()) {
      return j({ ok: false, error: 'challenge expired or unknown' }, 401);
    }
    const dev = deviceId ? String(deviceId).trim() : '';
    if (challenge.code !== targetCode || challenge.deviceId !== dev) {
      return j({ ok: false, error: 'challenge mismatch' }, 401);
    }
    const u = await this.userByCode(targetCode);
    if (!u || !u.pub || !u.pub.x25519) return j({ ok: false, error: 'unknown code' }, 404);
    if (dev && this.isDeviceRevoked(u, dev)) {
      return j({ ok: false, error: 'device_revoked' }, 403);
    }
    const shared = await deriveSharedKeyBytes(challenge.serverPrivJwk, u.pub.x25519);
    const expected = await computeAuthProof(shared, {
      challengeId: cid, code: u.code, deviceId: dev, nonce: challenge.nonce
    });
    if (!verifyAuthProofConstantTime(providedProof, expected)) {
      return j({ ok: false, error: 'invalid key possession proof' }, 403);
    }
    const secret = String(this.env && this.env.SESSION_SECRET || '');
    if (!secret) {
      return j({ ok: false, error: 'session auth secret is not configured' }, 503);
    }
    const issued = await signSessionToken({ code: u.code, fp: u.fp, deviceId: dev || null }, secret);
    return j({
      ok: true,
      code: u.code,
      fp: u.fp,
      deviceId: dev || null,
      token: issued.token,
      expiresAt: issued.expiresAt
    });
  }

  async verify({ nick, vc, code }) {
    // G4-K11：verify 一律以昵称为入口，不接受裸 fp 或裸 routeId 直接试码（架构不变量）。
    const n = String(nick || '').trim();
    if (!n) return j({ ok: false, error: 'nick required' }, 400);
    let u = null;
    if (code) {
      const candidate = await this.userByCode(String(code).trim());
      if (candidate && candidate.listed && nickKey(candidate.nick) === nickKey(n)) u = candidate;
    } else {
      u = await this.userByNick(n);
    }
    if (!u || !u.listed) return j({ ok: false, error: 'not found' }, 404);
    // 自举时未设置验证码代表公开可添加；设置验证码时才进行哈希校验。
    // 已换号的账号：验证码仍是本人的，但返回的必须是新号——好友加的是新地址。
    const route = u.renumberedTo || u.code;
    const renamed = u.renumberedTo ? { previousCode: u.code, renumbered: true } : {};
    if (!u.vcHash) return j({ ok: true, nick: u.nick, fp: u.fp, code: route, pub: u.pub, ...renamed });
    const candidate = (vc || '').replace(/\s/g, '');
    const ok = (await sha256Hex(u.vcSalt ? u.vcSalt + ':' + candidate : candidate)) === u.vcHash;
    if (!ok) return j({ ok: false, error: 'wrong vc' }, 403);
    return j({ ok: true, nick: u.nick, fp: u.fp, code: route, pub: u.pub, ...renamed });
  }

  async resolvePeers(body) {
    const list = Array.isArray(body && body.peers) ? body.peers.slice(0, 50) : [];
    const resolved = [];
    for (const item of list) {
      const fp = String(item && item.fp || '').trim();
      const pubX = String(item && item.pubX25519 || '').trim();
      if (!fp || !pubX) continue;
      const u = await this.userByFp(fp);
      if (!u) continue;
      const actualPubX = String(u.pub && u.pub.x25519 || '').trim();
      if (!actualPubX || actualPubX !== pubX) continue;
      const route = u.renumberedTo || u.code;
      resolved.push({ fp: u.fp, code: route, nick: u.nick || null, listed: !!u.listed, lastSeen: Number(u.lastSeen) || 0, pub: u.pub || null });
    }
    return j({ ok: true, peers: resolved });
  }

  async search(url) {
    const nick = (url.searchParams.get('nick') || '').trim();
    if (!nick) return j({ ok: false, error: 'nick required' }, 400);
    const now = Date.now();
    // 走昵称索引而不是 `storage.list` 全表扫描：扫描在第 1000 条之后会静默少结果，
    // 让用户以为「未找到」而实际上对方就在那一半里。
    const matches = (await this.resolveNick(nick, { listedOnly: true }))
      .map(u => ({ fp: u.fp, online: now - u.lastSeen < ONLINE_MS, lastSeen: u.lastSeen }))
      .sort((a, b) => (b.online - a.online) || (b.lastSeen - a.lastSeen));
    return j({ ok: true, nick, matches });
  }

  /**
   * G4-K07 只读管理面（架构不变量）：
   * 仅投影公开/运维安全字段（routeId/nick/fp/listed/lastSeen/created/deviceCount），
   * 绝不包含 credentialCode、recovery、vcHash、vcSalt、passwordHash、passwordSalt 或任何密钥字段。
   */
  async adminAccounts(summaryOnly = false) {
    const rank = this.serverRank();
    const limit = rank !== null ? MAX_ACCOUNTS_PER_SERVER : null;
    if (summaryOnly) {
      const used = await this.accountCount();
      return j({ ok: true, rank, limit, used, remaining: limit !== null ? Math.max(0, limit - used) : null });
    }
    const entries = await listAll(this.state.storage, 'user:');
    const accounts = [];
    for (const [, u] of entries) {
      if (!u || !u.code) continue;
      accounts.push({
        routeId: u.code,
        nick: u.nick || null,
        fp: u.fp || null,
        listed: !!u.listed,
        lastSeen: Number(u.lastSeen) || 0,
        created: Number(u.created) || 0,
        deviceCount: Array.isArray(u.devices) ? u.devices.length : 0,
        renumberedTo: u.renumberedTo || null
      });
    }
    accounts.sort((a, b) => (a.routeId < b.routeId ? -1 : a.routeId > b.routeId ? 1 : 0));
    return j({
      ok: true,
      rank,
      limit,
      used: accounts.length,
      remaining: limit !== null ? Math.max(0, limit - accounts.length) : null,
      accounts
    });
  }

  // 仅由 Worker 的受保护管理路由调用；按服务端最后上线时间清理过期登记。
  // 支持两档分层阈值（unbootstrappedBefore 未自举幽灵号 + before 长期沉睡号）与受保护白名单，完全向后兼容旧调用。
  // 本地聊天账本不在 Worker 内，因此不会被该操作触碰。
  async prune({ before, unbootstrappedBefore = null, dryRun = true, namespace = '', protectedCodes = [], protectedFps = [] } = {}) {
    const cutoff = Number(before);
    if (!Number.isFinite(cutoff) || cutoff <= 0) return j({ ok: false, error: 'before must be a unix millisecond timestamp' }, 400);
    const rawUnboot = unbootstrappedBefore === null || unbootstrappedBefore === undefined ? null : Number(unbootstrappedBefore);
    const ghostCutoff = (rawUnboot !== null && Number.isFinite(rawUnboot) && rawUnboot > 0) ? rawUnboot : null;
    const scope = String(namespace || '').trim();
    const protectedCodeSet = new Set((Array.isArray(protectedCodes) ? protectedCodes : []).map(c => String(c || '').trim()).filter(Boolean));
    const protectedFpSet = new Set((Array.isArray(protectedFps) ? protectedFps : []).map(f => String(f || '').trim()).filter(Boolean));
    const entries = await listAll(this.state.storage, 'user:');
    const targets = [];
    let ghostMatched = 0;
    let dormantMatched = 0;
    let skippedProtected = 0;

    for (const [, user] of entries) {
      if (!user) continue;
      if (scope && !String(user.nick || '').startsWith(scope)) continue;
      if (protectedCodeSet.has(String(user.code || '')) || (user.fp && protectedFpSet.has(String(user.fp)))) {
        skippedProtected++;
        continue;
      }
      const isBootstrapped = Boolean(user.nick && user.listed);
      if (user.lastSeen === undefined && user.created === undefined && user.createdAt === undefined) continue;
      const lastSeen = Number(user.lastSeen || user.created || user.createdAt || 0);
      if (!Number.isFinite(lastSeen)) continue;

      if (!isBootstrapped && ghostCutoff !== null && lastSeen < ghostCutoff) {
        targets.push({ user, reason: 'ghost_unbootstrapped', effectiveCutoff: Math.max(cutoff, ghostCutoff) });
        ghostMatched++;
      } else if (lastSeen < cutoff) {
        const reason = isBootstrapped ? 'dormant_bootstrapped' : 'ghost_unbootstrapped';
        targets.push({ user, reason, effectiveCutoff: cutoff });
        if (reason === 'ghost_unbootstrapped') ghostMatched++;
        else dormantMatched++;
      }
    }

    if (dryRun !== false) {
      return j({
        ok: true,
        dryRun: true,
        cutoff,
        unbootstrappedBefore: ghostCutoff,
        namespace: scope || null,
        matched: targets.length,
        ghostMatched,
        dormantMatched,
        skippedProtected,
        deleted: 0
      });
    }

    let deleted = 0;
    let ghostDeleted = 0;
    let dormantDeleted = 0;
    const deletedAccounts = [];
    for (const { user, reason, effectiveCutoff } of targets) {
      const userKey = 'user:' + user.code;
      const current = await this.state.storage.get(userKey);
      // 账号可能在清理期间被重新自举或上线；只删除仍然符合条件且指纹一致的记录。
      if (!current || current.fp !== user.fp) continue;
      if (protectedCodeSet.has(String(current.code || '')) || (current.fp && protectedFpSet.has(String(current.fp)))) continue;
      const curLastSeen = Number(current.lastSeen || current.created || current.createdAt || 0);
      const curBootstrapped = Boolean(current.nick && current.listed);
      if (reason === 'ghost_unbootstrapped' && curBootstrapped && curLastSeen >= cutoff) continue;
      if (!Number.isFinite(curLastSeen) || curLastSeen >= effectiveCutoff) continue;
      await this.state.storage.delete(userKey);
      if (current.fp) await this.state.storage.delete('fp:' + current.fp);
      // 索引可能同时登记着同名的其他账号，只能摘掉自己这一条，不能整键删除。
      if (current.nick) await this.removeNickCode(current.nick, current.code);
      deleted++;
      if (reason === 'ghost_unbootstrapped') ghostDeleted++;
      else dormantDeleted++;
      deletedAccounts.push({
        code: current.code,
        nick: current.nick || null,
        fp: current.fp || null,
        reason
      });
    }
    // 清退真的删了账号就把计数**重算**，而不是 `count -= deleted`：这一步本来就扫过全量，
    // 重算是免费的，而增量法一旦因为别的原因漂了（写失败、迁移、人工改动）就会永久偏差，
    // 偏差方向若是偏大就会让一台空机器再也收不进注册。
    const remaining = deleted && this.serverRank() !== null
      ? (await listAll(this.state.storage, 'user:')).length
      : await this.accountCount();
    if (deleted && this.serverRank() !== null) await this.state.storage.put(COUNT_KEY, remaining);
    return j({
      ok: true,
      dryRun: false,
      cutoff,
      unbootstrappedBefore: ghostCutoff,
      namespace: scope || null,
      matched: targets.length,
      ghostMatched,
      dormantMatched,
      skippedProtected,
      deleted,
      ghostDeleted,
      dormantDeleted,
      accounts: remaining,
      deletedAccounts
    });
  }

  // 仅由 Worker 的受保护管理路由调用；清理注册表中的所有演示身份。
  async resetAll() {
    const entries = await listAll(this.state.storage, '');
    let deleted = 0;
    for (const [key] of entries) {
      await this.state.storage.delete(key);
      deleted++;
    }
    return j({ ok: true, deleted });
  }
}

/* ============ 通用 WS 路由（SignalDO 与 RelayDO 共用机制） ============
   - GET  <base>/ws?code=XXX&deviceId=YYY  建立 WebSocket，按路由号和设备登记
   - POST <base>/send               {to, from, data, toDeviceId?} → 转发给目标在线套接字
   - 离线时由 SignalDO 暂存（RelayDO 直接丢弃——密文中转无暂存意义）    */

const WS_OPEN = 1;
const WS_PING_MS = 20 * 1000;   // 服务端主动 ping；浏览器 WebSocket 自动回 pong，无需客户端改协议
const WS_STALE_MS = 150 * 1000; // 宽容 150s（7.5 个周期），防止移动端息屏/Doze/桌面后台节流/跨境抖动被误踢 stale
const PEND_MAX_ITEMS = 120;
const PEND_TTL_MS = 14 * 24 * 60 * 60 * 1000;        // 14 天未确认可靠控制信令过期
const PEND_ACKED_TTL_MS = 7 * 24 * 60 * 60 * 1000;   // 至少 1 台设备 ACK 后保留 7 天以照顾离线兄弟设备
const CTL_MAX_BYTES = 64 * 1024;
const EPHEMERAL_SIGNAL_TYPES = new Set(['sdp', 'sdp-a', 'ice', 'ice-batch', 'p2p-ready', 'typing']);
function isEphemeralSignal(data) {
  const t = typeof (data && data.t) === 'string' ? data.t : '';
  return t.startsWith('call-') || EPHEMERAL_SIGNAL_TYPES.has(t);
}
function generateSigId() {
  return 'sig:' + Date.now().toString(36) + ':' + randomHex(4);
}

class RouterDO {
  constructor(state, env, name, keepOffline) {
    this.state = state; this.env = env; this.name = name; this.keepOffline = keepOffline;
    // code|deviceId -> { ws, code, deviceId, key, lastSeen, watching, sentSigIds }（内存态；重启后由客户端重连重建）
    this.sockets = new Map();
    // targetCode -> Set<entry>（同分片实时在线态订阅表）
    this.watchers = new Map();
    this.rateBuckets = new Map();
    this.pendingChains = new Map();
    this.wsPingTimer = null;
  }
  withPendingLock(code, fn) {
    const key = String(code || '');
    const prev = this.pendingChains.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    this.pendingChains.set(key, tail);
    tail.then(() => {
      if (this.pendingChains.get(key) === tail) this.pendingChains.delete(key);
    });
    return run;
  }
  prunePendingList(arr, now = Date.now()) {
    if (!Array.isArray(arr) || !arr.length) return [];
    const kept = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const ts = Number(item.ts || item.queuedAt) || 0;
      if (ts > 0 && now - ts > PEND_TTL_MS) continue;
      const ackedBy = Array.isArray(item.ackedBy) ? item.ackedBy : [];
      if (ackedBy.length >= 1) {
        const ackTs = Number(item.firstAckedAt || ts) || now;
        if (now - ackTs > PEND_ACKED_TTL_MS) continue;
      }
      kept.push(item);
    }
    return kept.slice(-PEND_MAX_ITEMS);
  }
  wireEnvelope(item) {
    const out = { from: item.from, data: item.data };
    if (item._sigId) out._sigId = item._sigId;
    if (item.fromDeviceId !== undefined) out.fromDeviceId = item.fromDeviceId;
    const ts = Number(item.ts || item.queuedAt);
    if (ts > 0) out.ts = ts;
    return out;
  }
  isLive(entry) { return !!entry && !!entry.ws && entry.ws.readyState === WS_OPEN; }
  touch(entry) { if (entry) entry.lastSeen = Date.now(); }
  instanceName() {
    const raw = (this.state && this.state.id && this.state.id.name) || (typeof (this.state && this.state.id) === 'string' ? this.state.id : '');
    return /^(user-\d+|global)$/.test(raw) ? raw : null;
  }
  isCodeOnline(code) {
    const c = String(code || '').trim();
    if (!c) return false;
    for (const [, entry] of this.socketEntries(c)) {
      if (this.isLive(entry)) return true;
    }
    return false;
  }
  notifyPresence(code, online) {
    const target = String(code || '').trim();
    const set = this.watchers.get(target);
    if (!set || !set.size) return;
    const payload = JSON.stringify({
      from: '__server__',
      data: { t: 'presence', code: target, online: !!online, ts: Date.now() }
    });
    for (const watcher of [...set]) {
      if (!this.isLive(watcher)) {
        set.delete(watcher);
        continue;
      }
      try { watcher.ws.send(payload); } catch (e) { /* close event will remove stale socket */ }
    }
    if (!set.size) this.watchers.delete(target);
  }
  unwatch(entry) {
    if (!entry || !entry.watching) return;
    for (const targetCode of entry.watching) {
      const set = this.watchers.get(targetCode);
      if (set) {
        set.delete(entry);
        if (!set.size) this.watchers.delete(targetCode);
      }
    }
    entry.watching.clear();
  }
  cleanup(key, entry) {
    if (!entry) return;
    this.unwatch(entry);
    if (this.sockets.get(key) === entry) {
      this.sockets.delete(key);
      const code = entry.code || String(key).split('|')[0];
      if (code && !this.isCodeOnline(code)) {
        this.notifyPresence(code, false);
      }
    }
    if (!this.sockets.size && this.wsPingTimer) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
  }
  handleWatch(entry, rawCodes) {
    this.unwatch(entry);
    const seen = new Set();
    const cleaned = [];
    for (const item of rawCodes) {
      if (typeof item !== 'string') continue;
      const c = item.trim();
      if (!c || seen.has(c)) continue;
      seen.add(c);
      cleaned.push(c);
      if (cleaned.length >= 200) break;
    }
    const selfShard = this.instanceName();
    const online = {};
    for (const c of cleaned) {
      const owner = routingInstanceFor(c);
      if (selfShard && owner && owner !== selfShard) continue;
      entry.watching.add(c);
      let set = this.watchers.get(c);
      if (!set) {
        set = new Set();
        this.watchers.set(c, set);
      }
      set.add(entry);
      online[c] = this.isCodeOnline(c);
    }
    try {
      entry.ws.send(JSON.stringify({
        from: '__server__',
        data: { t: 'presence-batch', online, ts: Date.now() }
      }));
    } catch (e) { /* close event will remove stale socket */ }
  }
  sweepStale() {
    const now = Date.now();
    for (const [key, entry] of [...this.sockets.entries()]) {
      if (!this.isLive(entry)) {
        this.cleanup(key, entry);
        continue;
      }
      if (now - entry.lastSeen > WS_STALE_MS) {
        this.cleanup(key, entry);
        try { entry.ws.close(1000, 'stale'); } catch (e) { /* 已断开 */ }
        continue;
      }
      try {
        if (typeof entry.ws.ping === 'function') entry.ws.ping();
      } catch (e) { /* close 事件负责清理 */ }
      // 临近宽容阈值（最后两个周期）额外发应用层 JSON ping 探活，兼容 Cloudflare Workers 或吞掉控制帧的代理链路
      if (now - entry.lastSeen >= WS_STALE_MS - 2 * WS_PING_MS) {
        try {
          entry.ws.send(JSON.stringify({ from: '__server__', data: { t: 'ping', ts: now } }));
        } catch (e) { /* close 事件负责清理 */ }
      }
    }
    if (!this.sockets.size && this.wsPingTimer) {
      clearInterval(this.wsPingTimer);
      this.wsPingTimer = null;
    }
  }
  // 活性由服务端 ping/pong 与入站消息维持，不依赖出站写操作。
  keepSocketsAlive() {
    if (this.wsPingTimer) return;
    this.wsPingTimer = setInterval(() => this.sweepStale(), WS_PING_MS);
    if (this.wsPingTimer && typeof this.wsPingTimer.unref === 'function') this.wsPingTimer.unref();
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
    const sigId = envelope && typeof envelope._sigId === 'string' ? envelope._sigId : null;
    const raw = JSON.stringify(envelope);
    let delivered = 0;
    for (const [, entry] of targets) {
      if (!this.isLive(entry)) continue;
      const sentSet = entry.sentSigIds || (entry.ws && entry.ws._sentSigIds);
      if (sigId && sentSet && sentSet.has(sigId)) continue;
      try {
        entry.ws.send(raw);
        if (sigId) {
          if (entry.sentSigIds) entry.sentSigIds.add(sigId);
          else if (entry.ws) {
            if (!entry.ws._sentSigIds) entry.ws._sentSigIds = new Set();
            entry.ws._sentSigIds.add(sigId);
          }
        }
        delivered++;
      } catch (e) { /* close event will remove stale socket */ }
    }
    return { ok: true, delivered: delivered > 0, deliveredCount: delivered };
  }
  async stash(code, envelope) {
    return this.withPendingLock(code, async () => {
      const key = 'pend:' + code;
      const now = Date.now();
      const raw = (await this.state.storage.get(key)) || [];
      const arr = this.prunePendingList(raw, now);
      const sigId = (envelope && typeof envelope._sigId === 'string' && envelope._sigId) ? envelope._sigId : generateSigId();
      const ts = Number(envelope && (envelope.ts || envelope.queuedAt)) || now;
      const record = {
        _sigId: sigId,
        from: envelope.from,
        ...(envelope.fromDeviceId !== undefined ? { fromDeviceId: envelope.fromDeviceId } : {}),
        ...(envelope.toDeviceId ? { toDeviceId: envelope.toDeviceId } : {}),
        data: envelope.data,
        ts,
        queuedAt: Number(envelope && envelope.queuedAt) || ts,
        ackedBy: Array.isArray(envelope && envelope.ackedBy) ? [...envelope.ackedBy] : []
      };
      arr.push(record);
      await this.state.storage.put(key, arr.slice(-PEND_MAX_ITEMS));
      return record;
    });
  }
  async flushPending(code, targetSocket = null, deviceId = 'default', { forceRedeliver = false } = {}) {
    const devId = String(deviceId || '').trim() || 'default';
    return this.withPendingLock(code, async () => {
      const key = 'pend:' + code;
      const raw = (await this.state.storage.get(key)) || [];
      if (!Array.isArray(raw) || !raw.length) return [];
      const now = Date.now();
      const kept = this.prunePendingList(raw, now);
      let mutated = kept.length !== raw.length;
      const delivered = [];
      const sentSet = targetSocket ? (targetSocket._sentSigIds || (targetSocket._sentSigIds = new Set())) : null;
      for (const item of kept) {
        if (!item || typeof item !== 'object') continue;
        if (item.toDeviceId && item.toDeviceId !== devId) continue;
        if (item.fromDeviceId && item.fromDeviceId === devId) continue;
        const ackedBy = Array.isArray(item.ackedBy) ? item.ackedBy : [];
        if (ackedBy.includes(devId)) continue;
        if (!forceRedeliver && sentSet && item._sigId && sentSet.has(item._sigId)) continue;
        const wire = this.wireEnvelope(item);
        if (targetSocket) {
          if (targetSocket.readyState !== WS_OPEN) break;
          try {
            targetSocket.send(JSON.stringify(wire));
            if (sentSet && item._sigId) sentSet.add(item._sigId);
            item.sentAt = now;
            mutated = true;
            delivered.push(wire);
          } catch (e) { /* close event will remove stale socket */ }
        } else {
          delivered.push(wire);
        }
      }
      // 严禁在发送前/发送后立即销毁 pend:<code>；仅落盘过期裁剪与 sentAt，等待客户端显式 signal-ack。
      if (mutated) {
        if (kept.length) await this.state.storage.put(key, kept);
        else await this.state.storage.delete(key);
      }
      return delivered;
    });
  }
  async ackPending(code, deviceId, ids, { singleDevice = false } = {}) {
    const devId = String(deviceId || '').trim() || 'default';
    const idSet = new Set(
      (Array.isArray(ids) ? ids : [])
        .map(v => (typeof v === 'string' ? v.trim() : ''))
        .filter(Boolean)
        .slice(0, 200)
    );
    if (!idSet.size) return { ok: true, acked: 0 };
    return this.withPendingLock(code, async () => {
      const key = 'pend:' + code;
      const raw = (await this.state.storage.get(key)) || [];
      if (!Array.isArray(raw) || !raw.length) return { ok: true, acked: 0 };
      const now = Date.now();
      const pruned = this.prunePendingList(raw, now);
      let acked = 0;
      let mutated = pruned.length !== raw.length;
      const remaining = [];
      for (const item of pruned) {
        if (!item || typeof item !== 'object') continue;
        if (item._sigId && idSet.has(item._sigId)) {
          const ackedBy = Array.isArray(item.ackedBy) ? item.ackedBy : [];
          if (!ackedBy.includes(devId)) {
            ackedBy.push(devId);
            item.ackedBy = ackedBy;
            if (!item.firstAckedAt) item.firstAckedAt = now;
            acked++;
            mutated = true;
          }
          const targetedToMe = item.toDeviceId && item.toDeviceId === devId;
          if (singleDevice || targetedToMe) {
            mutated = true;
            continue;
          }
        }
        remaining.push(item);
      }
      if (mutated) {
        if (remaining.length) await this.state.storage.put(key, remaining);
        else await this.state.storage.delete(key);
      }
      return { ok: true, acked, remaining: remaining.length };
    });
  }
  kickDevice(code, deviceId, reason = 'device-revoked') {
    const c = String(code || '').trim();
    const dev = String(deviceId || '').trim();
    if (!c || !dev) return { ok: false, kicked: 0 };
    const key = this.socketKey(c, dev);
    const entry = this.sockets.get(key);
    if (!entry) return { ok: true, kicked: 0 };
    this.cleanup(key, entry);
    try { entry.ws.close(1008, reason); } catch (e) { /* 已断开 */ }
    return { ok: true, kicked: 1 };
  }
  async resetAll() {
    const entries = await listAll(this.state.storage, '');
    let deleted = 0;
    for (const key of entries.map(([k]) => k)) { await this.state.storage.delete(key); deleted++; }
    for (const entry of this.sockets.values()) { try { entry.ws.close(1001, 'server reset'); } catch (e) { /* 已断开 */ } }
    this.sockets.clear();
    this.watchers.clear();
    if (this.wsPingTimer) { clearInterval(this.wsPingTimer); this.wsPingTimer = null; }
    return j({ ok: true, deleted });
  }
  async prune({ before, dryRun = true } = {}) {
    const cutoff = Number(before);
    if (!Number.isFinite(cutoff) || cutoff <= 0) return j({ ok: false, error: 'before must be a unix millisecond timestamp' }, 400);
    const entries = await listAll(this.state.storage, 'pend:');
    let matched = 0, deleted = 0;
    for (const [key, value] of entries) {
      if (!Array.isArray(value)) continue;
      const itemTs = item => Number(item && (item.queuedAt || item.ts)) || 0;
      const stale = value.filter(item => itemTs(item) > 0 && itemTs(item) < cutoff);
      if (!stale.length) continue;
      matched += stale.length;
      if (dryRun !== false) continue;
      const keep = value.filter(item => !(itemTs(item) > 0 && itemTs(item) < cutoff));
      if (keep.length) await this.state.storage.put(key, keep);
      else await this.state.storage.delete(key);
      deleted += stale.length;
    }
    return j({ ok: true, dryRun: dryRun !== false, cutoff, matched, deleted });
  }
  validateWsUpgrade({ code, deviceId = '', clientIp = 'unknown' } = {}) {
    if (!code) return j({ ok: false, error: 'code required' }, 400);
    const dev = String(deviceId || '').trim();
    if (dev && !DEVICE_ID_RE.test(dev)) return j({ ok: false, error: 'invalid device identity' }, 400);
    const wsLimit = consumeRate(this.rateBuckets, `ip:${clientIp}|code:${code}|ws`, 20);
    if (!wsLimit.ok) return rateLimited('/ws', wsLimit.retryAfter);
    return null;
  }
  async attachWebSocket(ws, { code, deviceId = '', clientIp = 'unknown', mux = false } = {}) {
    const dev = String(deviceId || '').trim();
    const devId = dev || 'default';
    const key = this.socketKey(code, dev);
    const previous = this.sockets.get(key);
    const wasOnline = this.isCodeOnline(code);
    // /ws 已由 worker.js 的 requireSessionAuth 完成认证；同 code|deviceId 重连时直接干净顶替旧连接，
    // 避免半开旧连接造成 90s 409 自锁。
    const sentSigIds = new Set();
    ws._sentSigIds = sentSigIds;
    const entry = {
      ws,
      code: String(code),
      deviceId: devId,
      key,
      lastSeen: Date.now(),
      watching: new Set(),
      clientIp,
      sentSigIds
    };
    this.sockets.set(key, entry);
    if (previous) {
      this.unwatch(previous);
      try { previous.ws.close(1000, 'replaced'); } catch (e) { /* 已断开 */ }
    }
    ws.accept();
    ws.addEventListener('close', () => this.cleanup(key, entry));
    ws.addEventListener('message', ev => {
      this.touch(entry);
      const raw = ev && typeof ev.data === 'string' ? ev.data : '';
      if (!raw) return;
      let msg = null;
      try { msg = JSON.parse(raw); } catch { /* non-JSON message */ }
      if (msg && typeof msg === 'object') {
        if (msg.t === 'pong' || (msg.data && msg.data.t === 'pong')) {
          return;
        }
        if (msg.t === 'ping' || (msg.data && msg.data.t === 'ping')) {
          try {
            const pongData = mux ? { t: 'pong', ts: Date.now(), mux: true } : { t: 'pong', ts: Date.now() };
            entry.ws.send(JSON.stringify({ from: '__server__', data: pongData }));
          } catch (e) { /* close event will remove stale socket */ }
          return;
        }
        if (msg.t === 'watch' && Array.isArray(msg.codes)) {
          this.handleWatch(entry, msg.codes);
          return;
        }
        const isPullPending = msg.t === 'pull-pending' || (msg.data && msg.data.t === 'pull-pending');
        if (isPullPending && this.keepOffline) {
          this.flushPending(entry.code, entry.ws, entry.deviceId, { forceRedeliver: true }).catch(() => {});
          return;
        }
        const isSignalAck = msg.t === 'signal-ack' || (msg.data && msg.data.t === 'signal-ack');
        if (isSignalAck && this.keepOffline) {
          const ackPayload = msg.t === 'signal-ack' ? msg : msg.data;
          const ids = Array.isArray(ackPayload.ids)
            ? ackPayload.ids
            : (typeof ackPayload.id === 'string' ? [ackPayload.id] : []);
          if (ids.length) {
            this.ackPending(entry.code, entry.deviceId, ids, { singleDevice: !!ackPayload.singleDevice }).catch(() => {});
          }
          return;
        }
      }
      if (raw.includes('"ping"') || raw.trim() === 'ping') {
        try {
          const pongData = mux ? { t: 'pong', ts: Date.now(), mux: true } : { t: 'pong', ts: Date.now() };
          entry.ws.send(JSON.stringify({ from: '__server__', data: pongData }));
        } catch (e) { /* close event will remove stale socket */ }
      }
    });
    ws.addEventListener('pong', () => this.touch(entry));
    if (!this.isLive(entry)) {
      this.cleanup(key, entry);
      return { ok: false, closed: true, entry };
    }
    if (!wasOnline) this.notifyPresence(code, true);
    this.keepSocketsAlive();
    if (this.keepOffline) {
      await this.flushPending(code, ws, devId);
    }
    const helloData = mux ? { t: 'hello', router: this.name, mux: true } : { t: 'hello', router: this.name };
    try { ws.send(JSON.stringify({ from: '__server__', data: helloData })); } catch (e) { /* ignore */ }
    return { ok: true, closed: false, entry };
  }
  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/(signal|relay)/, '') || '/';
    const guard = internalAdminGuard(request, this.env, sub, '/' + this.name);
    if (guard) return guard;
    try {
      if (sub === '/reset' && request.method === 'POST') return await this.resetAll();
      if (sub === '/prune' && request.method === 'POST') return await this.prune(await request.json());
      if (sub === '/kick' && request.method === 'POST') {
        const internal = requireInternalAdmin(request, this.env, sub, '/' + this.name);
        if (internal) return internal;
        const body = await request.json();
        const c = String(body && body.code || '').trim();
        const dev = String(body && body.deviceId || '').trim();
        const reason = String(body && body.reason || 'device-revoked').slice(0, 64);
        if (!c || !DEVICE_ID_RE.test(dev)) return j({ ok: false, error: 'code and valid deviceId required' }, 400);
        return j(this.kickDevice(c, dev, reason));
      }
      if (sub === '/presence' && request.method === 'POST') {
        const body = await request.json();
        const rawCodes = Array.isArray(body && body.codes) ? body.codes : [];
        const online = {};
        let count = 0;
        for (const item of rawCodes) {
          if (typeof item !== 'string') continue;
          const c = item.trim();
          if (!c || Object.prototype.hasOwnProperty.call(online, c)) continue;
          online[c] = this.isCodeOnline(c);
          count++;
          if (count >= 200) break;
        }
        return j({ ok: true, online });
      }
      if (sub === '/ws') {
        const code = this.codeFromUrl(url);
        const deviceId = String(url.searchParams.get('deviceId') || '').trim();
        const clientIp = clientAddress(request);
        const rejected = this.validateWsUpgrade({ code, deviceId, clientIp });
        if (rejected) return rejected;
        const pair = new WebSocketPair();
        const mux = request.headers.get('x-cfw-internal-mux') === '1';
        await this.attachWebSocket(pair[1], { code, deviceId, clientIp, mux });
        return new Response(null, { status: 101, webSocket: pair[0] });
      }
      if (sub === '/send' && request.method === 'POST') {
        const body = await request.json();
        const { to, from, data, toDeviceId, fromDeviceId } = body || {};
        if (typeof to !== 'string' || to.length < 1 || to.length > 200 || typeof from !== 'string' || from.length > 200 || !data || typeof data !== 'object') return j({ ok: false, error: 'invalid to/from/data' }, 400);
        if (toDeviceId !== undefined && toDeviceId !== null && (typeof toDeviceId !== 'string' || !DEVICE_ID_RE.test(toDeviceId))) return j({ ok: false, error: 'invalid toDeviceId' }, 400);
        if (fromDeviceId !== undefined && fromDeviceId !== null && (typeof fromDeviceId !== 'string' || !DEVICE_ID_RE.test(fromDeviceId))) return j({ ok: false, error: 'invalid fromDeviceId' }, 400);
        const rawDataLen = JSON.stringify(data).length;
        if (this.keepOffline && data.t === 'ctl' && rawDataLen > CTL_MAX_BYTES) {
          return j({ ok: false, error: 'control signal envelope too large' }, 413);
        }
        if (rawDataLen > 128000) return j({ ok: false, error: 'signal envelope too large' }, 413);
        const sendRules = [
          [`ip:${clientAddress(request)}|send`, 600],
          [`from:${from}|send`, 360],
          [`to:${to}|send`, 360]
        ];
        for (const [key, limit] of sendRules) {
          const sendLimit = consumeRate(this.rateBuckets, key, limit);
          if (!sendLimit.ok) return rateLimited('/send', sendLimit.retryAfter);
        }
        if (this.keepOffline && !isEphemeralSignal(data)) {
          const sigId = generateSigId();
          const now = Date.now();
          const record = await this.stash(to, {
            _sigId: sigId,
            from,
            fromDeviceId: fromDeviceId || null,
            ...(toDeviceId ? { toDeviceId } : {}),
            data,
            ts: now,
            queuedAt: now,
            ackedBy: []
          });
          const wire = this.wireEnvelope(record);
          const r = await this.deliver(to, wire, toDeviceId || null, fromDeviceId || null);
          return j({ ...r, stashed: true, sigId });
        }
        const r = await this.deliver(to, { from, fromDeviceId: fromDeviceId || null, data }, toDeviceId || null, fromDeviceId || null);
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

  // 加好友通知（验证码已由 worker 层经 RegistryDO 校验通过，并解析出目标路由号 toCode）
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
      const sigId = generateSigId();
      const now = Date.now();
      const record = await this.stash(toCode, {
        _sigId: sigId,
        from: fromFp,
        data: { t: 'friend-add', from: { fp: fromFp, code: fromCode, nick: fromNick, pub: fromPub } },
        ts: now,
        queuedAt: now,
        ackedBy: []
      });
      const wire = this.wireEnvelope(record);
      const r = await this.deliver(toCode, wire);
      return j({ ok: true, delivered: r.delivered, stashed: true, sigId });
    }
    return super.fetch(request);
  }
}

/* ============================== RelayDO（B10 / G4-K10） ============================== */
export const MAX_FORWARD_HOPS = 8;

export class RelayDO extends RouterDO {
  constructor(state, env) { super(state, env, 'relay', false); }

  async fetch(request) {
    const url = new URL(request.url);
    const sub = url.pathname.replace(/^\/relay/, '') || '/';
    // G4-K10 服务器网络（烫手山芋/多跳不保留）协议留位：
    // 校验 hopLimit 递减与载荷大小，严禁调用 stash() 或写任何持久化存储，明确返回 501 未启用。
    if (sub === '/forward' && request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return j({ ok: false, error: 'invalid json body' }, 400); }
      const nextHop = String(body && body.nextHop || '').trim();
      const hopLimit = body && body.hopLimit;
      const payload = body && body.payload;
      if (!nextHop || nextHop.length > 200) return j({ ok: false, error: 'nextHop required' }, 400);
      if (!Number.isInteger(hopLimit)) return j({ ok: false, error: 'hopLimit must be an integer' }, 400);
      if (hopLimit <= 0) return j({ ok: false, error: 'hopLimit exhausted', hopLimit: 0 }, 400);
      if (hopLimit > MAX_FORWARD_HOPS) return j({ ok: false, error: `hopLimit exceeds max (${MAX_FORWARD_HOPS})`, max: MAX_FORWARD_HOPS }, 400);
      if (!payload || typeof payload !== 'object') return j({ ok: false, error: 'payload object required' }, 400);
      if (JSON.stringify(payload).length > 128000) return j({ ok: false, error: 'forward payload too large' }, 413);
      return j({
        ok: false,
        error: 'inter-cluster relay forwarding is reserved (G4-K10) and not enabled yet',
        protocol: 'cfw-forward-v1',
        nextHopLimit: hopLimit - 1,
        persisted: false
      }, 501);
    }
    return super.fetch(request);
  }
}
