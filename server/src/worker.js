// chat for world · Worker 入口（B1 骨架：按首段路径路由到对应 DO）
import { RegistryDO, SignalDO, RelayDO, clientAddress, consumeRate, rateLimited, nickKey } from './dos.js';
import { AdminDO } from './admin-do.js';
import { NickIndexDO } from './nick-index-do.js';
import { routingInstanceFor, LEGACY_INSTANCE, nickShardOf } from './shard.js';

export { RegistryDO, SignalDO, RelayDO, AdminDO, NickIndexDO };

const edgeRateBuckets = new Map();

/**
 * 信令与中继按台分片（K04a）。这两个 namespace 的**每一个**对外端点都以路由号寻址
 * （`/ws?code=`、`/send {to}`、notify-add 用解析出的 toCode），所以不需要任何目录就能分片——
 * 这也是它能排在 K05（NickIndex）之前的原因：注册表那半边以昵称/fp 寻址，没目录切不动。
 *
 * 键一律由 `shard.js` 的 `routingInstanceFor` 给出（§14.10 不变量③）。它同时负责把
 * **老 6 位码导回 `global` 实例**——只按新 n+6 规则解析会把现网每个账号的连接打成 400。
 *
 * 返回 { id } 表示可以路由；返回 { error } 表示拒绝。拒绝时**绝不碰 DO**，
 * 否则无效码会变成一次无意义的冷启动 DO。
 */
function routeForRouter(kind, request) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(new RegExp('^/' + kind), '') || '/';
  if (sub === '/ws') {
    const code = url.searchParams.get('code');
    const id = routingInstanceFor(code);
    if (id === null) return { error: 'invalid or unroutable code' };
    return { id };
  }
  return { needsBody: true, sub };
}

/**
 * 读过 body 之后必须用**原文**重建 Request：转发出去的是已耗尽的流不会报错，
 * 只会表现为「DO 收到空请求」（建构 112 的 R-02 专钉这条）。全仓只留这一份重建实现。
 */
function rebuildRequest(request, raw) {
  return new Request(new URL(request.url).toString(), {
    method: request.method,
    headers: request.headers,
    body: raw
  });
}

async function routeForRouterBody(kind, request, sub) {
  if (sub !== '/send') return { error: 'unknown ' + kind + ' endpoint', sub };
  const raw = await request.text();
  let to = null;
  try { to = JSON.parse(raw).to; } catch { return { error: 'invalid json body' }; }
  const id = routingInstanceFor(to);
  if (id === null) return { error: 'invalid or unroutable to' };
  return { id, request: rebuildRequest(request, raw) };
}

/**
 * 管理面清理要覆盖**全部会被写到的实例**。返回的是实例名而不是 rank，因为这里要覆盖两类：
 * `user-<台号>`（分片后的）和 `global`（分片前的老账号，见 `shard.js` 的 LEGACY_INSTANCE）。
 * 漏掉后者等于清空了旧数据却报成功；漏掉前者是建构 104 已经修过的那类「在截断结果上给结论」。
 *
 * `AdminDO` 是成员表的权威来源，但**它的写侧要到 K04b 才有人调 allocate()**，所以现网成员表
 * 现在必然为空。空表不能当成「集群只有一台」，因此这里把口径原样带出去（source），
 * 让响应自己说明它是不是权威枚举——不看这个字段就以为清干净了，是我最不该再犯的那类错。
 */
async function routerTargets(env) {
  const legacy = [LEGACY_INSTANCE];
  if (!env.ADMIN) return { names: legacy, source: 'admin-unbound' };
  try {
    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
    const response = await admin.fetch(new Request('https://internal/admin/cluster', {
      method: 'GET',
      headers: { 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') }
    }));
    const data = await response.json();
    const ranks = (data.servers || []).map(item => String(item.rank));
    if (!ranks.length) return { names: legacy, source: 'admin-empty' };
    return { names: [...new Set([...legacy, ...ranks.map(rank => 'user-' + rank)])], source: 'admin' };
  } catch (error) {
    return { names: legacy, source: 'admin-error' };
  }
}

/* ── 昵称唯一性锁的编排（G4-K05）────────────────────────────────────
 *
 * 为什么编排在 Worker 而不是 DO 内部：Cloudflare 的 DO 在自己拿到的 env 绑定上没有可用的
 * `.fetch`（建构 23 就为这个返工过一次），所以「问锁 → 回查账号 → 抢占/迁移」这条序列只能由
 * Worker 串。这也正好符合 §14.10：锁不知道账号是否存在，账号侧不知道名字归谁，两边都不越界。
 *
 * 一条不能省的规则：**锁不可用就拒绝注册，绝不静默跳过唯一性检查**。
 * 跳过会让重名账号进得来，而 K04b 之后没有任何别的地方能发现它——那时每台 UserDO 只看得见自己。
 */
function internalHeaders(env) {
  return { 'content-type': 'application/json; charset=utf-8', 'x-internal-admin': String(env.ADMIN_RESET_TOKEN || '') };
}

/** 注册表目前仍是单实例；K04b 分片时只改这一个函数，别处一律经它取。 */
function registryInstance(env) {
  return env.REGISTRY.get(env.REGISTRY.idFromName('global'));
}

/**
 * 内部回查一律**按路由号选台**：`/account?code=` 问的就是某个账号住在哪儿，投错台会一律答
 * `exists:false`，而那个回答在锁的抢占判定里等价于「这人已经没了」——把账号投错台的后果不是查不到，
 * 而是**误删别人的锁**。没有 code 的口（`/nick-owner`）只有旧部署需要它，走 legacy。
 */
async function registryAsk(env, pathWithQuery, codeForRouting) {
  const instance = codeForRouting ? registryInstanceForCode(env, codeForRouting) : registryInstance(env);
  if (!instance) return { status: 400, body: { ok: false, error: 'invalid or unroutable code' } };
  const response = await instance.fetch(new Request('https://internal/registry' + pathWithQuery, {
    method: 'GET', headers: internalHeaders(env)
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function nickShardCall(env, nick, sub, payload) {
  if (!env.NICKINDEX) return { status: 503, body: { ok: false, error: 'nick index is not bound' }, id: null };
  const bucket = nickShardOf(nickKey(nick));
  if (bucket === null) return { status: 400, body: { ok: false, error: 'nick has no shard' }, id: null };
  const id = 'nick-' + bucket;
  const response = await env.NICKINDEX.get(env.NICKINDEX.idFromName(id)).fetch(
    new Request('https://internal/nick' + sub, { method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {}) })
  );
  return { status: response.status, body: await response.json().catch(() => null), id };
}

function lockUnavailable(detail) {
  return json({ ok: false, error: 'nickname lock unavailable', detail: detail || null }, 503);
}

/**
 * 锁回话不只有「服务不可用」一种：400 是请求本身不合法（昵称长度、号不可路由），
 * 409 是并发冲突。把它们一律压成 503 会让客户端以为可以重试，而实际是永远不可能成功——
 * 也让真机排查时看不出到底是哪一侧拒的。这里按锁给出的状态码原样透传客户端错误，
 * 其余（500/503/网络失败）才算作锁不可用。
 */
function lockReply(reply) {
  const body = reply && reply.body;
  if (body && (reply.status === 400 || reply.status === 409) && body.error) {
    return json({ ok: false, error: body.error, detail: body.held ? { state: body.held.state } : null }, reply.status);
  }
  return lockUnavailable(body && body.error);
}

/**
 * 锁编排会在一request里打 3–5 次内部 DO 调用，而注册表自己的限流发生在**转发之后**的 DO 内部。
 * 所以必须在编排之前先按 IP 与按昵称各设一道边缘限流，否则未登录者可以用一个请求换来
 * 数次冷启动——这正是建构 104 修的「放大面」在同一条新路径上的复发形态。
 */
function edgeGuard(request, sub, identityKeys) {
  const ipLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|${sub}`, 30);
  if (!ipLimit.ok) return rateLimited('/' + sub, ipLimit.retryAfter);
  for (const key of identityKeys) {
    const limit = consumeRate(edgeRateBuckets, key, 30);
    if (!limit.ok) return rateLimited('/' + sub, limit.retryAfter);
  }
  return null;
}

async function releaseNickLock(env, nick, code) {
  return nickShardCall(env, nick, '/release', { nick, routeId: code });
}

/**
 * `POST /registry/bootstrap` 的三步协议（plan.md §14.4）：
 * claim → 交给注册表写账号 → commit，失败则 release。
 * 已有的名字被抢占有两种合法情形，都必须**先回查持有者是否真的存在**：
 * ①条目是僵尸（账号已被清退）→ 带观察值走 /preempt 的 CAS；
 * ②锁里没这个名字，但建构 104 那份老索引里有 → 首次触碰即迁移成 bound，从此老名字也受这把锁管。
 */
async function bootstrapWithLock(request, env) {
  const raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const nick = String(body && body.nick || '').trim();
  const code = String(body && body.code || '').trim();
  if (!nick || !code) return json({ ok: false, error: 'nick/code required' }, 400);
  if (!env.NICKINDEX) return json({ ok: false, error: 'nickname lock is not bound' }, 503);
  const guarded = edgeGuard(request, 'bootstrap', [`nick:${nickKey(nick)}|bootstrap`, `id:${code}|bootstrap`]);
  if (guarded) return guarded;

  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
  if (!account.body || account.body.ok !== true) return lockUnavailable(account.body && account.body.error);
  if (!account.body.exists) return json({ ok: false, error: 'unknown code' }, 404);

  const peek = await nickShardCall(env, nick, '/peek', { nick });
  if (!peek.body || peek.body.ok !== true) return lockReply(peek);

  if (peek.body.found && peek.body.routeId !== code) {
    const holder = await registryAsk(env, '/account?code=' + encodeURIComponent(peek.body.routeId), peek.body.routeId);
    if (!holder.body || holder.body.ok !== true) return lockUnavailable(holder.body && holder.body.error);
    if (holder.body.exists) {
      // 名字确实有主。但条目可能只是「commit 丢过一次」的过期租约——账号活着而状态停在 leased，
      // 这时顺手把它修成 bound，否则这个账号以后每次注册都会被自己那条僵尸租约绊住。
      if (peek.body.state === 'leased' && peek.body.live === false) {
        await nickShardCall(env, nick, '/adopt', { nick, routeId: peek.body.routeId, fp: holder.body.fp });
      }
      return json({ ok: false, error: 'nick already in use' }, 409);
    }
    const taken = await nickShardCall(env, nick, '/preempt', {
      nick, routeId: code, observedRouteId: peek.body.routeId, observedState: peek.body.state
    });
    if (!taken.body || taken.body.ok !== true) return lockReply(taken);
  } else if (!peek.body.found) {
    const owner = await registryAsk(env, '/nick-owner?nick=' + encodeURIComponent(nick));
    if (!owner.body || owner.body.ok !== true) return lockUnavailable(owner.body && owner.body.error);
    if (owner.body.found) {
      const adopted = await nickShardCall(env, nick, '/adopt', { nick, routeId: owner.body.code, fp: owner.body.fp });
      if (!adopted.body || adopted.body.ok !== true) return lockReply(adopted);
      // 老索引（建构 104 那份）说这名字有主。主人若是**本人**，这不是冲突：给自己已经持有的
      // 显示名再自举一次是正常路径（换设备重做验证码），拒掉会把存量账号的常规操作全部打死。
      if (owner.body.code !== code) return json({ ok: false, error: 'nick already in use' }, 409);
    }
  }

  const claimed = await nickShardCall(env, nick, '/claim', { nick, routeId: code });
  if (!claimed.body || claimed.body.ok !== true) {
    if (claimed.status === 409) return json({ ok: false, error: 'nick already in use' }, 409);
    return lockReply(claimed);
  }

  // 账号记录住在哪一台就投哪一台（旧 6 位码经 routingInstanceFor 自动落回 global）。
  const target = registryInstanceForCode(env, code);
  if (!target) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await target.fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 注册表回了非 JSON：按状态码判定即可 */ }
  const succeeded = upstream.status === 200 && !!parsed && parsed.ok === true;
  if (succeeded) {
    await nickShardCall(env, nick, '/commit', { nick, routeId: code, fp: account.body.fp });
    const priorNick = account.body.nick;
    // 改名要放掉旧名字，否则它会一直被同一个人占着、谁也注册不了。
    // 旧名字此刻可能已被别人合法占住（释放会 409）——那不是错误，跳过即可。
    if (priorNick && nickKey(priorNick) !== nickKey(nick)) await releaseNickLock(env, priorNick, code);
  } else {
    await nickShardCall(env, nick, '/release', { nick, routeId: code });
  }
  return new Response(text, {
    status: upstream.status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-expose-headers': 'retry-after'
    }
  });
}

/**
 * `POST /registry/unbootstrap`：取消自举在老口径下等于「名字让出来，但账号还能用昵称+密码找回」。
 * 锁必须跟同一个语义，否则会出现「账号侧名字已释放、锁侧还占着」的死名——
 * 名字被别人注册不进去，而原主也找不回自己的显示名。
 */
async function unbootstrapAndRelease(request, env) {
  const raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const code = String(body && body.code || '').trim();
  if (!code) return json({ ok: false, error: 'code required' }, 400);
  const guarded = edgeGuard(request, 'unbootstrap', [`id:${code}|unbootstrap`]);
  if (guarded) return guarded;
  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
  const target = registryInstanceForCode(env, code);
  if (!target) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await target.fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* ignore */ }
  if (upstream.status === 200 && parsed && parsed.ok === true && account.body && account.body.exists && account.body.nick) {
    await releaseNickLock(env, account.body.nick, code);
  }
  return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
}

/** 注册表按台分片后，实例名一律由路由号解释而来（旧 6 位码自动回到分片前的 global）。 */
function registryInstanceForCode(env, code) {
  const name = routingInstanceFor(code);
  if (name === null) return null;
  return env.REGISTRY.get(env.REGISTRY.idFromName(name));
}

/** 新注册要落在哪一台：向 AdminDO 取候选台号。它给的是建议，容量由该台自己判。 */
async function allocateRankInstance(env) {
  if (!env.ADMIN) return { error: 'cluster admin is not bound', status: 503 };
  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  const response = await admin.fetch(new Request('https://internal/admin/allocate', { method: 'POST', headers: internalHeaders(env) }));
  const data = await response.json().catch(() => null);
  if (!data || data.ok !== true) {
    return { error: (data && data.error) || 'allocate failed', status: response.status === 200 ? 502 : response.status };
  }
  return { instance: env.REGISTRY.get(env.REGISTRY.idFromName('user-' + data.rank)), rank: data.rank };
}

/**
 * 注册表请求的分片路由（G4-K04b）。三种情形：
 * ① 请求自带路由号（bootstrap/heartbeat/devices/unbootstrap，以及 identity 复用已有身份）
 *    → 按 `routingInstanceFor(code)` 走；旧 6 位码自动落回分片前的 `global`，K04a 的导流在这里同样生效。
 * ② `identity` **不带** code = 首次铸造 → 向 AdminDO 取候选台号，落到 `user-<rank>`；
 *    该台自己判容量（§14.3），满了就把这个候选当证据换下一台再试。
 * ③ `login`/`search`/`verify` 按昵称或 fp 寻址，昵称目录要 K06 才接上（fp 根本没有目录，
 *    §14.6 已裁决不建）→ 本块仍交给 `global`，并在下面如实登记为未闭合。
 *
 * 没有 code 的 code-寻址请求也走 ③ 那条兜底支路，为的是让 DO 报出它一贯的「unknown code」，
 * 而不是我在这儿另造一套错误文本——同一个错误有两个出处就是第二处接缝。
 */
const NICK_FP_ADDRESSED = new Set(['/login', '/search', '/verify']);

async function routeRegistryRequest(request, env) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/registry/, '') || '/';
  const legacy = () => registryInstance(env).fetch(request);
  if (NICK_FP_ADDRESSED.has(sub)) return legacy();

  let code = null;
  let raw = null;
  if (request.method === 'GET') {
    code = url.searchParams.get('code');
  } else {
    raw = await request.text();
    try { code = JSON.parse(raw).code; } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  }
  code = String(code || '').trim();
  if (!code) {
    // 没有键可路由。identity 是唯一「本来就没有 code」的合法请求：那就是首次铸造。
    if (sub === '/identity') {
      if (!env.ADMIN) return json({ ok: false, error: 'cluster admin is not bound' }, 503);
      return identityNewAccount(request, env, raw);
    }
    return legacy();
  }
  const instance = registryInstanceForCode(env, code);
  if (instance === null) return json({ ok: false, error: 'invalid or unroutable code', sub }, 400);
  if (request.method === 'GET') return instance.fetch(request);
  return instance.fetch(rebuildRequest(request, raw));
}

/**
 * `identity` 的铸造路径。候选台号只是 AdminDO 的**建议**，容量真值在该台自己那里（§14.3），
 * 所以这里必须把「该台已满」当成一次正常的换台信号：转达给成员表（下一次候选自然跳过它），
 * 然后重新取候选。上限取「在册台数 + 2」而不是拍一个常数——全部住满时最后一定会追加一台新服务器
 * （§14.7 的正常路径），多给的两次就是留给那一次追加的。
 */
async function identityNewAccount(request, env, raw) {
  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  let lastStatus = 503;
  let lastError = 'no server has room for a new registration';
  for (let attempt = 0; attempt < 40; attempt++) {
    const allocated = await allocateRankInstance(env);
    if (allocated.error) return json({ ok: false, error: allocated.error }, allocated.status);
    const upstream = await allocated.instance.fetch(rebuildRequest(request, raw));
    const text = await upstream.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
    if (!(parsed && parsed.reason === 'server-full')) {
      return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
    }
    lastStatus = upstream.status;
    lastError = parsed.error || 'server at capacity';
    await admin.fetch(new Request('https://internal/admin/report-full', {
      method: 'POST', headers: internalHeaders(env), body: JSON.stringify({ rank: allocated.rank })
    }));
  }
  return json({ ok: false, error: lastError, detail: 'candidate rotation exhausted' }, lastStatus === 507 ? 507 : 503);
}

function responseHeaders(upstream) {
  return {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-expose-headers': 'retry-after'
  };
}

function json(obj, status = 200) {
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

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-expose-headers': 'retry-after'
      }
    });

    // B7：加好友通知——worker 层编排：先经 RegistryDO 校验验证码，再转发 SignalDO 路由
    if (path === '/signal/notify-add' && request.method === 'POST') {
      const edgeLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|notify-add`, 30);
      if (!edgeLimit.ok) return rateLimited('/notify-add', edgeLimit.retryAfter);
      const body = await request.json();
      if (!body.fromFp || !body.toFp) return json({ ok: false, error: 'fromFp/toFp required' }, 400);
      if (body.fromFp === body.toFp) return json({ ok: false, error: 'cannot add self' }, 400);
      for (const key of [`from:${body.fromFp}|notify-add`, `to:${body.toFp}|notify-add`]) {
        const identityLimit = consumeRate(edgeRateBuckets, key, 30);
        if (!identityLimit.ok) return rateLimited('/notify-add', identityLimit.retryAfter);
      }
      const reg = env.REGISTRY.get(env.REGISTRY.idFromName('global'));
      const v = await reg.fetch(new Request('https://internal/registry/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fp: body.toFp, vc: body.vc })
      }));
      const vj = await v.json();
      if (!vj.ok) return json({ ok: false, error: vj.error || 'verify failed' }, 403);
      // 加好友通知要投到**目标所在那台**：路由键是 verify 解析出的对方路由号，不是发起方。
      const targetShard = routingInstanceFor(vj.code);
      if (targetShard === null) return json({ ok: false, error: 'verified code is not routable' }, 502);
      const sig = env.SIGNAL.get(env.SIGNAL.idFromName(targetShard));
      return sig.fetch(new Request('https://internal/signal/notify-add', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fromFp: body.fromFp, fromCode: body.fromCode, fromNick: body.fromNick, fromPub: body.fromPub, toCode: vj.code })
      }));
    }

    // 管理面只接受 Cloudflare Secret 里的令牌，绝不把令牌写进客户端或仓库。
    if (path === '/admin/reset' && request.method === 'POST') {
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      const provided = String(request.headers.get('x-admin-token') || '');
      if (!expected || !provided || provided !== expected) return json({ ok: false, error: 'unauthorized' }, 401);
      if (String(env.CFW_ENV || 'dev') === 'production' && String(request.headers.get('x-admin-confirm') || '') !== 'reset-production') {
        return json({ ok: false, error: 'production reset requires x-admin-confirm: reset-production' }, 403);
      }
      const internal = { 'x-internal-admin': expected };
      // 清理/重置必须覆盖**全部会被写到的实例**（分片台 + 分片前的 global），
      // 否则数据原地留着而响应照样报成功。
      const router = await routerTargets(env);
      // K04b 之后注册表也是多实例的，所以三个 namespace 一律按同一份实例清单扇出。
      // 只清 global 会留下每台分片上的账号原地不动，而回执照样报成功。
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/reset', { method: 'POST', headers: internal })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/reset', { method: 'POST', headers: internal })) });
      }
      const payload = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const deleted = { registry: 0, signal: 0, relay: 0 };
      for (const item of payload) deleted[item.kind] += Number(item.data.deleted || 0);
      const outcome = payload.map(item => ({ kind: item.kind, ok: !!item.data.ok, deleted: Number(item.data.deleted || 0), error: item.data.error || null }));
      return json({
        ok: outcome.every(item => item.ok),
        deleted,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: outcome
      });
    }

    // 仅清理服务端登记、排队信令和临时路由元数据；默认 dry-run，且至少要求六个月以前。
    if (path === '/admin/prune' && request.method === 'POST') {
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      const provided = String(request.headers.get('x-admin-token') || '');
      if (!expected || !provided || provided !== expected) return json({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'invalid json' }, 400); }
      const cutoff = Number(body && body.before);
      const minimumAge = 180 * 24 * 60 * 60 * 1000;
      if (!Number.isFinite(cutoff) || cutoff > Date.now() - minimumAge) {
        return json({ ok: false, error: 'before must be at least 180 days ago' }, 400);
      }
      const environment = String(env.CFW_ENV || 'dev');
      const namespace = String(body && body.namespace || '').trim();
      const applyAll = String(request.headers.get('x-admin-confirm') || '') === 'prune-all';
      if (environment !== 'production' && !namespace && body && body.dryRun === false && !applyAll) {
        return json({ ok: false, error: 'namespace required for non-production apply; use x-admin-confirm: prune-all to override' }, 400);
      }
      const payload = JSON.stringify({ before: cutoff, dryRun: body && body.dryRun !== false, namespace });
      const headers = { 'content-type': 'application/json', 'x-internal-admin': expected };
      // 同 /admin/reset：三个 namespace 都按实例清单扇出，否则分片上的暂存永远留着而响应报成功。
      const router = await routerTargets(env);
      const targets = [];
      for (const name of router.names) {
        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'signal', promise: env.SIGNAL.get(env.SIGNAL.idFromName(name)).fetch(new Request('https://internal/signal/prune', { method: 'POST', headers, body: payload })) });
        targets.push({ kind: 'relay', promise: env.RELAY.get(env.RELAY.idFromName(name)).fetch(new Request('https://internal/relay/prune', { method: 'POST', headers, body: payload })) });
      }
      const detail = await Promise.all(targets.map(async target => ({ kind: target.kind, data: await (await target.promise).json() })));
      const totals = { registry: 0, signal: 0, relay: 0 };
      for (const item of detail) totals[item.kind] += Number(item.data.deleted || 0);
      return json({
        ok: detail.every(item => item.data && item.data.ok),
        environment, cutoff, namespace: namespace || null,
        dryRun: body && body.dryRun !== false,
        deleted: totals,
        shards: { registry: router.names.length, signal: router.names.length, relay: router.names.length },
        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',
        results: detail.map(item => ({ kind: item.kind, ...item.data }))
      });
    }

    // 只读集群状态（G4-K03 的真实消费方）。写侧的 join/seal/lock/quota/block 仍只在部署内部可用，
    // 等 K07 补齐管理面时再一起开外部路由——现在开出去就是一个没有审计、没有 UI 的裸写接口。
    if (path === '/admin/cluster' && request.method === 'GET') {
      const expected = String(env.ADMIN_RESET_TOKEN || '');
      const provided = String(request.headers.get('x-admin-token') || '');
      if (!expected || !provided || provided !== expected) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);
      const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
      return admin.fetch(new Request('https://internal/admin/cluster', {
        method: 'GET',
        headers: { 'x-internal-admin': expected }
      }));
    }

    // 破坏性管理子路由不走公共分发。此前 /registry、/signal、/relay 的首段分发会把任意子路径
    // 原样转给 DO，于是 POST /registry/reset 无需令牌就能清空整个注册表（/admin/* 的校验被完全绕过）。
    // 用 404 而不是 401，避免把管理面的存在性告诉外部探测者。
    if (/\/(reset|prune)$/.test(path)) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }

    // 信令与中继按台分片（K04a）。注册表仍以昵称/fp 寻址的入口尚未切换，见 plan.md §14.10。
    if (path.startsWith('/signal/') || path.startsWith('/relay/')) {
      const kind = path.split('/')[1];
      const ns = kind === 'signal' ? env.SIGNAL : env.RELAY;
      const route = routeForRouter(kind, request);
      if (route.error) return json({ ok: false, error: route.error, kind }, 400);
      if (route.needsBody) {
        const withBody = await routeForRouterBody(kind, request, route.sub);
        if (withBody.error) return json({ ok: false, error: withBody.error, kind }, 400);
        return ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);
      }
      return ns.get(ns.idFromName(route.id)).fetch(request);
    }

    if (path.split('/')[1] !== 'registry') {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    // 取云端昵称与取消自举必须过昵称锁（G4-K05）。这两条是集群里唯一能回答
    // 「这个名字有没有主」的地方，所以不走下面的公共转发——绕过锁就等于没有锁。
    if (path === '/registry/bootstrap' && request.method === 'POST') return await bootstrapWithLock(request, env);
    if (path === '/registry/unbootstrap' && request.method === 'POST') return await unbootstrapAndRelease(request, env);

    // 注册表按台分片（G4-K04b）：按 code 的路由在上面两条编排里已经做过，这里覆盖其余路径。
    // login/search/verify 仍按昵称或 fp 寻址，只能先留给旧实例——它们是 K06 的内容，
    // 现在改会把「查不到新账号」伪装成「账号不存在」。
    return await routeRegistryRequest(request, env);
  }
};
