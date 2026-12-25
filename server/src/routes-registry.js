// chat for world · 注册表、昵称租约锁、分片换号与登录路由模块（零 node:* 依赖）
import { clientAddress, consumeRate, rateLimited, nickKey, ONLINE_MS, DEVICE_ID_RE } from './dos.js';
import { routingInstanceFor, LEGACY_INSTANCE, nickShardOf, legacyCodeKey, aliasShardOf, parseRouteId, MAX_SERVER_NUMBER } from './shard.js';
import { validateCredentialCode, checkAuthCooldown, recordAuthFailure, clearAuthFailures } from './auth.js';
import { jsonResponse as json, internalHeaders } from './runtime/base.js';
import { verifyEncryptedRegistration, consumeEncryptedRegistration } from './access-gate.js';
import { evaluateRegistrationGates, finalizeRegistrationGates } from './plugin-host.js';
import { maybeForwardClusterDelivery } from './cluster-runtime.js';
import { requireSessionAuth, responseHeaders, markDeviceTokenRevoked, clearDeviceTokenRevoked } from './routes-admin.js';
import { handleResolvePeers } from './routes-relay-mux.js';

export const edgeRateBuckets = new Map();
const authFailureBuckets = new Map();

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
export async function routeForRouter(kind, request, env) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(new RegExp('^/' + kind), '') || '/';
  if (sub === '/ws') {
    const code = url.searchParams.get('code');
    // 旧号先查换号别名：连接必须落在新台上，否则 socket 的 key 还是旧码，
    // 新台按新码发来的消息永远投不进这个连接。
    const target = await aliasTarget(env, code);
    if (target.expired) return { error: 'recipient-renumbered', reason: 'recipient-renumbered', status: 410, previousCode: code };
    if (target.error) return { error: target.error, status: 503 };
    const auth = await requireSessionAuth(request, env, { expectCode: target.code });
    if (auth.error) return { response: auth.error };
    const id = routingInstanceFor(target.code);
    if (id === null) return { error: 'invalid or unroutable code' };
    if (!auth.skipped && env.REGISTRY) {
      const checkDeviceIds = [...new Set([
        String(url.searchParams.get('deviceId') || '').trim(),
        String((auth.session && auth.session.deviceId) || '').trim()
      ].filter(d => d && DEVICE_ID_RE.test(d)))];
      if (checkDeviceIds.length) {
        const qs = 'code=' + encodeURIComponent(target.code)
          + checkDeviceIds.map(d => '&deviceId=' + encodeURIComponent(d)).join('');
        const acc = await registryAsk(env, '/account?' + qs, target.code);
        if (acc && acc.body && acc.body.ok && acc.body.exists && acc.body.deviceRevoked) {
          return { response: json({ ok: false, error: 'device_revoked' }, 403) };
        }
      }
    }
    const hasForgedMux = request.headers.has('x-cfw-internal-mux');
    if (target.code === code && !hasForgedMux) return { id };
    const rewritten = new URL(url.toString());
    if (target.code !== code) rewritten.searchParams.set('code', target.code);
    const cleanHeaders = new Headers(request.headers);
    cleanHeaders.delete('x-cfw-internal-mux');
    return { id, request: new Request(rewritten.toString(), { method: request.method, headers: cleanHeaders }) };
  }
  return { needsBody: true, sub };
}

/**
 * 读过 body 之后必须用**原文**重建 Request：转发出去的是已耗尽的流不会报错，
 * 只会表现为「DO 收到空请求」（建构 112 的 R-02 专钉这条）。全仓只留这一份重建实现。
 */
export function rebuildRequest(request, raw) {
  return new Request(new URL(request.url).toString(), {
    method: request.method,
    headers: request.headers,
    body: raw
  });
}

export async function routeForRouterBody(kind, request, sub, env) {
  if (kind === 'relay' && sub === '/forward') {
    const raw = await request.text();
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch { return { error: 'invalid json body' }; }
    const auth = await requireSessionAuth(request, env);
    if (auth.error) return { response: auth.error };
    const id = (parsed && parsed.to && routingInstanceFor(parsed.to)) || LEGACY_INSTANCE;
    return { id, request: rebuildRequest(request, raw) };
  }
  if (sub !== '/send') return { error: 'unknown ' + kind + ' endpoint', sub };
  const raw = await request.text();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { return { error: 'invalid json body' }; }
  const auth = await requireSessionAuth(request, env, { expectSender: parsed && parsed.from });
  if (auth.error) return { response: auth.error };
  const target = await aliasTarget(env, parsed.to);
  if (target.expired) return { error: 'recipient-renumbered', reason: 'recipient-renumbered', status: 410, previousCode: parsed.to };
  if (target.error) return { error: target.error, status: 503 };
  const id = routingInstanceFor(target.code);
  if (id === null) return { error: 'invalid or unroutable to' };
  // 只改写 to，其余字段原样保留：投递信封的签名/密文不归 Worker 解读，也不能因一次重排丢字段。
  const finalPayload = target.code === parsed.to ? parsed : { ...parsed, to: target.code };
  const body = target.code === parsed.to ? raw : JSON.stringify(finalPayload);
  return { id, targetCode: target.code, payload: finalPayload, request: rebuildRequest(request, body) };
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
export async function routerTargets(env) {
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
/** 注册表目前仍是单实例；K04b 分片时只改这一个函数，别处一律经它取。 */
export function registryInstance(env) {
  return env.REGISTRY.get(env.REGISTRY.idFromName('global'));
}

/**
 * 内部回查一律**按路由号选台**：`/account?code=` 问的就是某个账号住在哪儿，投错台会一律答
 * `exists:false`，而那个回答在锁的抢占判定里等价于「这人已经没了」——把账号投错台的后果不是查不到，
 * 而是**误删别人的锁**。没有 code 的口（`/nick-owner`）只有旧部署需要它，走 legacy。
 */
export async function registryAsk(env, pathWithQuery, codeForRouting) {
  const instance = codeForRouting ? registryInstanceForCode(env, codeForRouting) : registryInstance(env);
  if (!instance) return { status: 400, body: { ok: false, error: 'invalid or unroutable code' } };
  const response = await instance.fetch(new Request('https://internal/registry' + pathWithQuery, {
    method: 'GET', headers: internalHeaders(env)
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

export async function nickShardCall(env, nick, sub, payload) {
  if (!env.NICKINDEX) return { status: 503, body: { ok: false, error: 'nick index is not bound' }, id: null };
  const bucket = nickShardOf(nickKey(nick));
  if (bucket === null) return { status: 400, body: { ok: false, error: 'nick has no shard' }, id: null };
  const id = 'nick-' + bucket;
  const response = await env.NICKINDEX.get(env.NICKINDEX.idFromName(id)).fetch(
    new Request('https://internal/nick' + sub, { method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {}) })
  );
  return { status: response.status, body: await response.json().catch(() => null), id };
}

/* ── 换号别名投递（G4-K04c）────────────────────────────────────────
 *
 * 旧 6 位码本身仍由 routingInstanceFor 导回 `global`，那条兜底不能拆：别名目录尚未建立
 * （或迁移没跑）时，存量账号必须还能照常登录。别名只在**确实存在**换号记录时改写目标。
 * 目录查不到 ⇒ 老路径；目录报错 ⇒ 503（不能把「不知道新号」当成「没有新号」而投给旧记录）。
 */
async function aliasCall(env, old, sub, payload) {
  if (!env.ALIAS) return { status: 503, body: { ok: false, error: 'alias directory is not bound' }, instance: null };
  const bucket = aliasShardOf(old);
  if (bucket === null) return { status: 400, body: { ok: false, error: 'not a legacy route id' }, instance: null };
  const instance = env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket));
  const response = await instance.fetch(new Request('https://internal/alias' + sub, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null), instance };
}

async function aliasResolve(env, code) {
  const old = legacyCodeKey(code);
  if (old === null) return { applicable: false };
  // 没绑别名目录时 fail-open 到旧路径：换号根本不可能发生（没有写入口），存量账号仍是原号。
  if (!env.ALIAS) return { applicable: false, unbound: true };
  try {
    const reply = await aliasCall(env, old, '/resolve', { old });
    if (!reply.body || reply.body.ok !== true) return { applicable: true, error: (reply.body && reply.body.error) || 'alias lookup failed' };
    return { applicable: true, ...reply.body };
  } catch (error) {
    return { applicable: true, error: String(error && error.message || error) };
  }
}

/**
 * 把一个可能是旧码的地址解析成当前投递地址。
 * `expired` 是**明确结论**，不是「查不到」：调用方必须回 410 并点名原因，不能静默投递或丢弃。
 */
export async function aliasTarget(env, code) {
  const info = await aliasResolve(env, code);
  if (!info.applicable) return { code: String(code || '').trim() };
  if (info.error) return { error: info.error };
  if (!info.found) return { code: String(code || '').trim() };
  if (info.state === 'expired') return { expired: true, old: info.old, expiredAt: info.expiredAt || null };
  if (!info.routeId) return { error: 'alias entry has no route id' };
  if (info.state === 'leased') {
    const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
    const hint = account.body && account.body.renumberedTo;
    if (hint === info.routeId) {
      await aliasCall(env, info.old, '/commit', { old: info.old, routeId: info.routeId }).catch(() => null);
    }
  }
  // 回给客户端的 previousCode 用**它自己提交的原样**：`588 459` 与 `588459` 都是同一个旧号，
  // UI 要显示用户认得的那一串，而不是内部规范形。
  return { code: info.routeId, previousCode: String(code).trim(), renumbered: true, state: info.state };
}

/**
 * 批量解析一组可能是旧码的地址：按 aliasShardOf 分桶，每桶只发一次 /resolve-batch。
 * 返回 Map<原始 code, aliasTarget 同形结果>；非旧码原样返回且不产生任何 DO 调用。
 * leased 状态的「顺路 commit」语义与 aliasTarget 单条版一致（仅 leased 这一稀有路径会多打两次内部调用）。
 */
export async function aliasTargets(env, codes) {
  const list = (Array.isArray(codes) ? codes : [])
    .map(c => String(c == null ? '' : c).trim())
    .filter(Boolean);
  const out = new Map();
  const groups = new Map(); // bucket -> [{ code, old }]
  for (const code of list) {
    const old = legacyCodeKey(code);
    if (old === null) { out.set(code, { code }); continue; }
    const bucket = aliasShardOf(old);
    if (bucket === null) { out.set(code, { code }); continue; }
    let group = groups.get(bucket);
    if (!group) { group = []; groups.set(bucket, group); }
    group.push({ code, old });
  }
  if (groups.size === 0) return out;
  if (!env.ALIAS) {
    // 目录未绑定：与 aliasResolve 的 fail-open 口径一致，旧码按原路径走 global。
    for (const group of groups.values()) {
      for (const item of group) out.set(item.code, { code: item.code, unbound: true });
    }
    return out;
  }
  const leased = [];
  await Promise.all([...groups.entries()].map(async ([bucket, group]) => {
    try {
      const instance = env.ALIAS.get(env.ALIAS.idFromName('alias-' + bucket));
      const response = await instance.fetch(new Request('https://internal/alias/resolve-batch', {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify({ targets: group.map(item => item.old) })
      }));
      const body = await response.json().catch(() => null);
      const resolvedMap = body && body.ok === true && body.resolved && typeof body.resolved === 'object'
        ? body.resolved
        : null;
      if (!resolvedMap) throw new Error((body && body.error) || 'alias batch lookup failed');
      for (const item of group) {
        const r = resolvedMap[item.old];
        if (!r || r.ok !== true) {
          out.set(item.code, { error: (r && r.error) || 'alias batch item failed' });
          continue;
        }
        if (r.found !== true) { out.set(item.code, { code: item.code }); continue; }
        if (r.state === 'expired') {
          out.set(item.code, { expired: true, old: item.old, expiredAt: r.expiredAt || null });
          continue;
        }
        if (!r.routeId) { out.set(item.code, { error: 'alias entry has no route id' }); continue; }
        out.set(item.code, { code: r.routeId, previousCode: item.code, renumbered: true, state: r.state, _old: item.old });
        if (r.state === 'leased') leased.push({ item, routeId: r.routeId });
      }
    } catch (error) {
      const message = String(error && error.message || error);
      for (const item of group) out.set(item.code, { error: message });
    }
  }));
  // leased → commit 的单条语义保持不变：回查账号墓碑，命中才顺路提交别名。
  await Promise.all(leased.map(async ({ item, routeId }) => {
    try {
      const account = await registryAsk(env, '/account?code=' + encodeURIComponent(item.code), item.code);
      const hint = account.body && account.body.renumberedTo;
      if (hint === routeId) {
        await aliasCall(env, item.old, '/commit', { old: item.old, routeId }).catch(() => null);
      }
    } catch { /* best-effort commit */ }
  }));
  return out;
}

export function expiredAliasResponse(old) {
  return json({
    ok: false, error: 'recipient changed route id; ask the owner for the new one',
    reason: 'recipient-renumbered', state: 'expired', previousCode: old
  }, 410);
}

/** 409 里的换号提示：别名还没提交时，旧记录上的墓碑仍能指向新台。 */
function renumberHint(parsed) {
  if (!parsed || parsed.renumbered !== true) return null;
  const code = String(parsed.code || '').trim();
  return parseRouteId(code) === null ? null : code;
}

async function annotateChanged(response, previousCode) {
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
  if (!parsed || !parsed.code || !previousCode || parsed.code === previousCode) {
    return new Response(text, { status: response.status, headers: responseHeaders(response) });
  }
  // DO 已经返回新号，但客户端需要知道「这次变了」才能更新本地存档并提示用户分享新号。
  parsed.previousCode = parsed.previousCode || previousCode;
  parsed.renumbered = true;
  return json(parsed, response.status);
}

async function registryPostTo(env, instance, path, payload) {
  const response = await instance.fetch(new Request('https://internal/registry' + path, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function registryPost(env, codeForRouting, path, payload) {
  const instance = registryInstanceForCode(env, codeForRouting);
  if (!instance) return { status: 400, body: { ok: false, error: 'invalid or unroutable code' } };
  const response = await instance.fetch(new Request('https://internal/registry' + path, {
    method: 'POST', headers: internalHeaders(env), body: JSON.stringify(payload || {})
  }));
  return { status: response.status, body: await response.json().catch(() => null) };
}

/**
 * 登录时被动换号（G4-K04c）。顺序不是随便排的：
 * export → adopt → alias claim → nick rekey → retire → alias commit。
 * 任何一步失败都要把**已经造成的影响**撤掉（删新号、放别名、把昵称搬回旧号），
 * 否则会出现两个账号共用一个旧码，或者一个昵称同时锁在两个号上。跨 DO 无事务，所以只能补偿。
 */
async function renumberLegacyAccount(env, oldCode, fp) {
  if (!env.ALIAS) return { skipped: true, reason: 'alias directory is not bound' };
  const oldKey = legacyCodeKey(oldCode);
  if (oldKey === null) return { skipped: true, reason: 'not a legacy route id' };
  const exported = await registryAsk(env, '/export?code=' + encodeURIComponent(oldCode), oldCode);
  if (!exported.body || exported.body.ok !== true || !exported.body.user) {
    return { error: (exported.body && exported.body.error) || 'legacy account not found' };
  }
  const oldUser = exported.body.user;
  if (oldUser.renumberedTo) return { code: oldUser.renumberedTo, previousCode: oldUser.code, already: true };
  if (String(oldUser.fp || '') !== String(fp || '')) return { error: 'fp does not own this legacy account' };

  let adopted = null;
  let newCode = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const allocated = await allocateRankInstance(env);
    if (allocated.error) return { error: allocated.error, status: allocated.status };
    const reply = await registryPostTo(env, allocated.instance, '/adopt', { from: oldKey, user: oldUser });
    if (reply.body && reply.body.reason === 'server-full') {
      await env.ADMIN.get(env.ADMIN.idFromName('global')).fetch(new Request('https://internal/admin/report-full', {
        method: 'POST', headers: internalHeaders(env), body: JSON.stringify({ rank: allocated.rank })
      }));
      continue;
    }
    if (!reply.body || reply.body.ok !== true) return { error: (reply.body && reply.body.error) || 'adopt failed', status: reply.status };
    adopted = allocated;
    newCode = reply.body.code;
    break;
  }
  if (!newCode) return { error: 'no server has room for the renumbered account' };

  const rollback = async ({ rekeyNick = false } = {}) => {
    if (rekeyNick && oldUser.nick) {
      await nickShardCall(env, oldUser.nick, '/rekey', {
        nick: oldUser.nick, routeId: oldUser.code, from: newCode, fp: oldUser.fp
      }).catch(() => null);
    }
    await aliasCall(env, oldKey, '/release', { old: oldKey, routeId: newCode }).catch(() => null);
    await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
  };

  const claimed = await aliasCall(env, oldKey, '/claim', { old: oldKey, routeId: newCode });
  if (!claimed.body || claimed.body.ok !== true) {
    if (claimed.status === 409) {
      const held = await aliasCall(env, oldKey, '/resolve', { old: oldKey });
      const winner = held.body && held.body.found ? held.body.routeId : null;
      if (winner && winner !== newCode) {
        if (oldUser.renumberedTo && oldUser.renumberedTo !== winner) {
          await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
          return { error: 'alias points at a different route id than the account tombstone', status: 409 };
        }
        const finished = await finishRenumber(env, oldUser, winner);
        await registryPostTo(env, adopted.instance, '/discard', { code: newCode, fp: oldUser.fp, from: oldKey }).catch(() => null);
        if (!finished.ok) return finished;
        return {
          code: winner, previousCode: oldUser.code, already: true, raced: true,
          aliasPending: finished.aliasPending
        };
      }
    }
    await rollback();
    return { error: (claimed.body && claimed.body.error) || 'alias claim failed', status: claimed.status || 503 };
  }

  const finished = await finishRenumber(env, oldUser, newCode);
  if (!finished.ok) {
    await rollback({ rekeyNick: !!oldUser.nick });
    return finished;
  }
  return {
    code: newCode, previousCode: oldUser.code, renumbered: true,
    aliasPending: finished.aliasPending
  };
}

async function finishRenumber(env, oldUser, newCode) {
  const target = await registryAsk(env, '/account?code=' + encodeURIComponent(newCode), newCode);
  if (!target.body || target.body.ok !== true || target.body.exists !== true
    || String(target.body.fp || '') !== String(oldUser.fp || '')) {
    return { error: 'renumber target is missing or owned by another account', status: 409 };
  }
  const oldKey = legacyCodeKey(oldUser.code);
  if (oldKey === null) return { error: 'not a legacy route id', status: 400 };

  const rekey = async (routeId, from) => {
    if (!oldUser.nick) return { ok: true };
    const reply = await nickShardCall(env, oldUser.nick, '/rekey', {
      nick: oldUser.nick, routeId, from, fp: oldUser.fp
    });
    if (reply.body && reply.body.ok === true) return { ok: true };
    return { error: (reply.body && reply.body.error) || 'nick rekey failed', status: reply.status || 503 };
  };

  const rekeyed = await rekey(newCode, oldUser.code);
  if (!rekeyed.ok) return rekeyed;

  const retired = await registryPost(env, oldUser.code, '/retire', { code: oldUser.code, to: newCode });
  if (!retired.body || retired.body.ok !== true) {
    await rekey(oldUser.code, newCode).catch(() => null);
    return { error: (retired.body && retired.body.error) || 'retire failed', status: retired.status || 503 };
  }

  const committed = await aliasCall(env, oldKey, '/commit', { old: oldKey, routeId: newCode });
  return { ok: true, aliasPending: !(committed.body && committed.body.ok === true) };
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
export function edgeGuard(request, sub, identityKeys, limit = 30) {
  const ipLimit = consumeRate(edgeRateBuckets, `ip:${clientAddress(request)}|${sub}`, limit);
  if (!ipLimit.ok) return rateLimited('/' + sub, ipLimit.retryAfter);
  for (const key of identityKeys) {
    const idLimit = consumeRate(edgeRateBuckets, key, limit);
    if (!idLimit.ok) return rateLimited('/' + sub, idLimit.retryAfter);
  }
  return null;
}

/**
 * 全集群按昵称解析目标（G4-K06 / G4-K11）：
 * 一次 `NickIndexDO /lookup` 得唯一 routeId（集群内恒为 1 路，无扇出）；
 * 仅在锁里未命中时回查一次老 `global` 索引做「首次触碰即迁」，避免 K05 之前建的老账号搜不到。
 */
async function resolveNickTarget(env, nick) {
  const lookup = await nickShardCall(env, nick, '/lookup', { nick });
  if (!lookup.body || lookup.body.ok !== true) {
    return { error: (lookup.body && lookup.body.error) || 'nick lookup failed', status: lookup.status === 400 ? 400 : 503 };
  }
  if (lookup.body.found) {
    return { found: true, routeId: lookup.body.routeId, fp: lookup.body.fp || null, source: 'nick-index' };
  }
  const legacyOwner = await registryAsk(env, '/nick-owner?nick=' + encodeURIComponent(nick));
  if (!legacyOwner.body || legacyOwner.body.ok !== true) {
    return { error: (legacyOwner.body && legacyOwner.body.error) || 'legacy nick lookup failed', status: 503 };
  }
  if (legacyOwner.body.found) {
    await nickShardCall(env, nick, '/adopt', {
      nick, routeId: legacyOwner.body.code, fp: legacyOwner.body.fp
    }).catch(() => null);
    return { found: true, routeId: legacyOwner.body.code, fp: legacyOwner.body.fp, source: 'legacy-adopted' };
  }
  return { found: false };
}

export function forwardClientHeaders(request) {
  const headers = { 'content-type': 'application/json; charset=utf-8' };
  const cfIp = request.headers.get('cf-connecting-ip');
  const xff = request.headers.get('x-forwarded-for');
  if (cfIp) headers['cf-connecting-ip'] = cfIp;
  if (xff) headers['x-forwarded-for'] = xff;
  return headers;
}

/**
 * G4-K06：搜索改为按昵称解析（集群内恒为 1 路，无扇出）。
 * NickIndex 查得唯一 routeId → 回查目标分片 `/account` 取在线态与 `lastSeen`；
 * 若目标分片已无此人或已改名（死条目），顺手 release 自愈并返回空数组。
 */
export async function handleSearch(request, env) {
  const url = new URL(request.url);
  const nick = (url.searchParams.get('nick') || '').trim();
  if (!nick) return json({ ok: false, error: 'nick required' }, 400);
  const guarded = edgeGuard(request, 'search', [`nick:${nickKey(nick)}|search`], 60);
  if (guarded) return guarded;
  if (!env.NICKINDEX) return registryInstance(env).fetch(request);
  if (nick.length < 2 || nick.length > 16) return json({ ok: true, nick, matches: [] });

  const resolved = await resolveNickTarget(env, nick);
  if (resolved.error) return json({ ok: false, error: resolved.error }, resolved.status || 503);
  if (!resolved.found) return json({ ok: true, nick, matches: [] });

  const target = await aliasTarget(env, resolved.routeId);
  if (target.expired) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return json({ ok: true, nick, matches: [] });
  }
  if (target.error) return json({ ok: false, error: target.error }, 503);

  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(target.code), target.code);
  if (!account.body || account.body.ok !== true) {
    return json({ ok: false, error: (account.body && account.body.error) || 'account lookup failed' }, 503);
  }
  if (!account.body.exists || nickKey(account.body.nick) !== nickKey(nick)) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return json({ ok: true, nick, matches: [] });
  }
  if (!account.body.listed) return json({ ok: true, nick, matches: [] });
  const lastSeen = Number(account.body.lastSeen) || 0;
  const online = Date.now() - lastSeen < ONLINE_MS;
  return json({ ok: true, nick, matches: [{ fp: account.body.fp, online, lastSeen }] });
}

/**
 * G4-K11：加好友验证码校验（以昵称为唯一入口，拒绝裸 fp / 裸 routeId 试码）。
 * Worker 经 NickIndexDO 解析出唯一目标台后，将请求转到目标那一台执行校验与 30 次/分限流。
 */
export async function verifyByNick(request, env, nickInput, vc) {
  const nick = String(nickInput || '').trim();
  if (!nick) return { status: 400, body: { ok: false, error: 'nick required; bare fp or route id is not accepted' } };
  if (nick.length < 2 || nick.length > 16) return { status: 400, body: { ok: false, error: 'nick length 2-16' } };

  const headers = forwardClientHeaders(request);
  if (!env.NICKINDEX) {
    const upstream = await registryInstance(env).fetch(new Request('https://internal/registry/verify', {
      method: 'POST', headers, body: JSON.stringify({ nick, vc })
    }));
    const body = await upstream.json().catch(() => ({ ok: false, error: 'verify failed' }));
    return { status: upstream.status, body, retryAfter: upstream.headers.get('retry-after') };
  }

  const resolved = await resolveNickTarget(env, nick);
  if (resolved.error) return { status: resolved.status || 503, body: { ok: false, error: resolved.error } };
  if (!resolved.found) return { status: 404, body: { ok: false, error: 'not found' } };

  const target = await aliasTarget(env, resolved.routeId);
  if (target.expired) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
    return { status: 410, expired: true, previousCode: resolved.routeId };
  }
  if (target.error) return { status: 503, body: { ok: false, error: target.error } };

  const instance = registryInstanceForCode(env, target.code);
  if (!instance) return { status: 502, body: { ok: false, error: 'resolved route id is not routable' } };

  const upstream = await instance.fetch(new Request('https://internal/registry/verify', {
    method: 'POST', headers, body: JSON.stringify({ nick, vc, code: target.code })
  }));
  const body = await upstream.json().catch(() => ({ ok: false, error: 'verify failed' }));
  if (upstream.status === 404) {
    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);
  }
  return { status: upstream.status, body, retryAfter: upstream.headers.get('retry-after') };
}

export async function handleVerify(request, env) {
  let body = null;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const result = await verifyByNick(request, env, body && body.nick, body && body.vc);
  if (result.expired) return expiredAliasResponse(result.previousCode);
  const response = json(result.body, result.status);
  if (result.retryAfter) response.headers.set('retry-after', result.retryAfter);
  return response;
}

export async function releaseNickLock(env, nick, code) {
  return nickShardCall(env, nick, '/release', { nick, routeId: code });
}

/**
 * `POST /registry/bootstrap` 的三步协议（架构不变量）：
 * claim → 交给注册表写账号 → commit，失败则 release。
 * 已有的名字被抢占有两种合法情形，都必须**先回查持有者是否真的存在**：
 * ①条目是僵尸（账号已被清退）→ 带观察值走 /preempt 的 CAS；
 * ②锁里没这个名字，但建构 104 那份老索引里有 → 首次触碰即迁移成 bound，从此老名字也受这把锁管。
 */
export async function bootstrapWithLock(request, env) {
  let raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const nick = String(body && body.nick || '').trim();
  let code = String(body && body.code || '').trim();
  if (!nick || !code) return json({ ok: false, error: 'nick/code required' }, 400);
  if (!env.NICKINDEX) return json({ ok: false, error: 'nickname lock is not bound' }, 503);
  const guarded = edgeGuard(request, 'bootstrap', [`nick:${nickKey(nick)}|bootstrap`, `id:${code}|bootstrap`]);
  if (guarded) return guarded;

  // 自举发生在换号之后的旧设备上：先把旧码改写成新码，昵称锁和账号查询都必须看新台。
  const target = await aliasTarget(env, code);
  if (target.expired) return expiredAliasResponse(code);
  if (target.error) return json({ ok: false, error: target.error }, 503);
  if (target.code !== code) {
    code = target.code;
    body.code = code;
    raw = JSON.stringify(body);
  }
  const auth = await requireSessionAuth(request, env, { expectCode: code });
  if (auth.error) return auth.error;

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
  const instance = registryInstanceForCode(env, code);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  let text = await upstream.text();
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
  if (target.renumbered && parsed && succeeded) {
    parsed.code = code;
    parsed.previousCode = target.previousCode;
    parsed.renumbered = true;
    text = JSON.stringify(parsed);
  }
  return new Response(text, {
    status: upstream.status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type,authorization',
      'access-control-expose-headers': 'retry-after'
    }
  });
}

/**
 * `POST /registry/unbootstrap`：取消自举在老口径下等于「名字让出来，但账号还能用昵称+密码找回」。
 * 锁必须跟同一个语义，否则会出现「账号侧名字已释放、锁侧还占着」的死名——
 * 名字被别人注册不进去，而原主也找不回自己的显示名。
 */
export async function unbootstrapAndRelease(request, env) {
  let raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  let code = String(body && body.code || '').trim();
  if (!code) return json({ ok: false, error: 'code required' }, 400);
  const guarded = edgeGuard(request, 'unbootstrap', [`id:${code}|unbootstrap`]);
  if (guarded) return guarded;
  const route = await aliasTarget(env, code);
  if (route.expired) return expiredAliasResponse(code);
  if (route.error) return json({ ok: false, error: route.error }, 503);
  if (route.code !== code) {
    code = route.code;
    body.code = code;
    raw = JSON.stringify(body);
  }
  const auth = await requireSessionAuth(request, env, { expectCode: code });
  if (auth.error) return auth.error;
  const account = await registryAsk(env, '/account?code=' + encodeURIComponent(code), code);
  const instance = registryInstanceForCode(env, code);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  let text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* ignore */ }
  if (upstream.status === 200 && parsed && parsed.ok === true && account.body && account.body.exists && account.body.nick) {
    await releaseNickLock(env, account.body.nick, code);
  }
  if (route.renumbered && parsed && parsed.ok === true) {
    parsed.code = code;
    parsed.previousCode = route.previousCode;
    parsed.renumbered = true;
    text = JSON.stringify(parsed);
  }
  return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
}

/** 注册表按台分片后，实例名一律由路由号解释而来（旧 6 位码自动回到分片前的 global）。 */
function registryInstanceForCode(env, code) {
  const name = routingInstanceFor(code);
  if (name === null) return null;
  return env.REGISTRY.get(env.REGISTRY.idFromName(name));
}

/** 新注册要落在哪一台：向 AdminDO 取候选台号（支持按区域 region 就近落位）。它给的是建议，容量由该台自己判。 */
async function allocateRankInstance(env, region = '') {
  if (!env.ADMIN) return { error: 'cluster admin is not bound', status: 503 };
  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  const response = await admin.fetch(new Request('https://internal/admin/allocate', {
    method: 'POST',
    headers: internalHeaders(env),
    body: JSON.stringify(region ? { region } : {})
  }));
  const data = await response.json().catch(() => null);
  if (!data || data.ok !== true) {
    return { error: (data && data.error) || 'allocate failed', status: response.status === 200 ? 502 : response.status };
  }
  return { instance: env.REGISTRY.get(env.REGISTRY.idFromName('user-' + data.rank)), rank: data.rank, regionMatched: !!data.regionMatched };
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
export async function routeRegistryRequest(request, env) {
  const url = new URL(request.url);
  const sub = url.pathname.replace(/^\/registry/, '') || '/';
  const legacy = () => registryInstance(env).fetch(request);
  if (sub === '/login' && request.method === 'POST') return await handleLogin(request, env);
  if (sub === '/search' && request.method === 'GET') return await handleSearch(request, env);
  if (sub === '/verify' && request.method === 'POST') return await handleVerify(request, env);
  if (sub === '/resolve-peers' && request.method === 'POST') return await handleResolvePeers(request, env);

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

  // 旧码的 identity 有额外语义：它既要能跟随别名，也要在**第一次**旧码登录时完成被动换号。
  if (sub === '/identity' && request.method === 'POST' && legacyCodeKey(code) !== null) {
    const legacyAuth = await requireSessionAuth(request, env, { expectCode: code });
    if (legacyAuth.error) return legacyAuth.error;
    return await identityLegacy(request, env, raw, code);
  }

  const target = await aliasTarget(env, code);
  if (target.expired) return expiredAliasResponse(code);
  if (target.error) return json({ ok: false, error: target.error }, 503);
  const isAuthHandshake = sub === '/auth/challenge' || sub === '/auth/verify';
  const isPeerPrekeyRead = sub === '/prekeys' && request.method === 'GET';
  let auth = null;
  if (!isAuthHandshake) {
    auth = await requireSessionAuth(request, env, isPeerPrekeyRead ? {} : { expectCode: target.code });
    if (auth.error) return auth.error;
  }
  let outgoing = request;
  let parsedBody = null;
  if (request.method === 'GET') {
    if (target.code !== code) {
      code = target.code;
      const rewritten = new URL(url.toString());
      rewritten.searchParams.set('code', code);
      outgoing = new Request(rewritten.toString(), request);
    }
  } else {
    // raw 已经被读走，即使不需要改写 code 也必须用原文重建，否则 DO 收到的是空请求。
    parsedBody = JSON.parse(raw);
    if (target.code !== code) {
      code = target.code;
      parsedBody.code = code;
      raw = JSON.stringify(parsedBody);
    }
    if ((sub === '/heartbeat' || sub === '/push-wake') && auth && !auth.skipped && auth.session && auth.session.deviceId && !parsedBody._sessionDeviceId) {
      parsedBody._sessionDeviceId = auth.session.deviceId;
      raw = JSON.stringify(parsedBody);
    }
    outgoing = rebuildRequest(request, raw);
  }
  const upstream = await forwardRegistry(env, code, outgoing, raw, request.method);
  if (sub === '/devices/revoke' && request.method === 'POST' && upstream.status === 200) {
    const revokedDevId = parsedBody && parsedBody.deviceId ? String(parsedBody.deviceId).trim() : '';
    if (revokedDevId) {
      markDeviceTokenRevoked(code, revokedDevId, Date.now());
    }
    const text = await upstream.text();
    let revokeData = null;
    try { revokeData = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
    if (revokeData && revokeData.ok === true) {
      const kickCode = String(revokeData.code || code || '').trim();
      const kickDeviceId = String(revokeData.revoked || (parsedBody && parsedBody.deviceId) || '').trim();
      if (kickCode && kickDeviceId) {
        await kickDeviceOnRouters(env, kickCode, kickDeviceId, 'device-revoked');
      }
    }
    const rebuilt = new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
    if (target.renumbered) return annotateChanged(rebuilt, target.previousCode);
    return rebuilt;
  }
  if (target.renumbered) return annotateChanged(upstream, target.previousCode);
  return upstream;
}

export async function kickDeviceOnRouters(env, code, deviceId, reason = 'device-revoked') {
  const shardId = routingInstanceFor(code);
  if (!shardId) return;
  const payload = { code, deviceId, reason };
  const kickOne = async (kind, ns) => {
    if (!ns) return;
    try {
      const forwarded = await maybeForwardClusterDelivery(env, {
        kind,
        subPath: '/kick',
        targetCode: code,
        payload
      });
      if (forwarded) return;
      await ns.get(ns.idFromName(shardId)).fetch(new Request(`https://internal/${kind}/kick`, {
        method: 'POST',
        headers: internalHeaders(env),
        body: JSON.stringify(payload)
      }));
    } catch { /* best-effort kick */ }
  };
  await Promise.all([kickOne('signal', env.SIGNAL), kickOne('relay', env.RELAY)]);
}

export async function pubMatchesFingerprint(pub, expectedFp) {
  const x = typeof (pub && pub.x25519) === 'string' ? pub.x25519.trim() : '';
  const target = String(expectedFp || '').trim().toUpperCase();
  if (!x || !target) return false;
  const formatFp = buf => [...new Uint8Array(buf)].slice(0, 8).map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  try {
    const norm = x.replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(padded);
    const rawBytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) rawBytes[i] = bin.charCodeAt(i);
    if (formatFp(await crypto.subtle.digest('SHA-256', rawBytes)) === target) return true;
  } catch { /* ignore non-base64url */ }
  if (formatFp(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(x))) === target) return true;
  return false;
}

async function forwardRegistry(env, code, request, raw, method) {
  const instance = registryInstanceForCode(env, code);
  if (instance === null) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(request);
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 非 JSON 原样回传 */ }
  const hint = renumberHint(parsed);
  if (!hint) return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  // 别名还没提交，但旧记录上的墓碑已经指向新台。跟随一次；这不是第二条换号路径，
  // 只是把同一次换号的后半段补完。
  const next = registryInstanceForCode(env, hint);
  if (!next) return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  let nextRequest;
  if (method === 'GET') {
    const rewritten = new URL(request.url);
    rewritten.searchParams.set('code', hint);
    nextRequest = new Request(rewritten.toString(), request);
  } else {
    const body = JSON.parse(raw);
    body.code = hint;
    nextRequest = rebuildRequest(request, JSON.stringify(body));
  }
  return annotateChanged(await next.fetch(nextRequest), code);
}

async function identityLegacy(request, env, raw, oldCode) {
  const body = JSON.parse(raw);
  const info = await aliasResolve(env, oldCode);
  if (info.error) return json({ ok: false, error: info.error }, 503);
  if (info.found && info.state === 'expired') {
    // 投递地址过期了，但本人仍可能拿着旧设备来报到。只有旧记录墓碑明确指向新台时才放行，
    // 且不恢复别名——旧号对外仍然按「已换号 180 天」处理。
    const account = await registryAsk(env, '/account?code=' + encodeURIComponent(oldCode), oldCode);
    const hint = account.body && account.body.renumberedTo;
    if (!hint) return expiredAliasResponse(oldCode);
    return await forwardToNewCode(request, env, raw, oldCode, hint);
  }
  if (info.found) {
    if (info.state === 'leased') {
      const account = await registryAsk(env, '/account?code=' + encodeURIComponent(oldCode), oldCode);
      if (!account.body || account.body.ok !== true) {
        return json({ ok: false, error: 'legacy account lookup failed', renumberPending: true }, 503);
      }
      const hint = account.body.renumberedTo;
      if (hint && hint !== info.routeId) {
        return json({ ok: false, error: 'route id changed', code: hint, previousCode: oldCode, renumbered: true }, 409);
      }
      if (!hint) {
        if (account.body.exists !== true || String(account.body.fp || '') !== String(body.fp || '')) {
          return json({ ok: false, error: 'fp does not own this legacy account' }, 403);
        }
        const exported = await registryAsk(env, '/export?code=' + encodeURIComponent(oldCode), oldCode);
        if (!exported.body || exported.body.ok !== true || !exported.body.user) {
          return json({ ok: false, error: 'legacy account export failed', renumberPending: true }, 503);
        }
        const finished = await finishRenumber(env, exported.body.user, info.routeId);
        if (!finished.ok) return json({ ok: false, error: finished.error, renumberPending: true }, finished.status || 503);
      }
    }
    const target = await aliasTarget(env, oldCode);
    if (target.expired) return expiredAliasResponse(oldCode);
    if (target.error) return json({ ok: false, error: target.error }, 503);
    return annotateChanged(await forwardToNewCode(request, env, raw, oldCode, target.code), oldCode);
  }

  // 没有别名：这是第一次用旧码登录。先让旧台按原逻辑登记设备，成功后再搬去新台。
  const instance = registryInstanceForCode(env, oldCode);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
  const hint = renumberHint(parsed);
  if (hint) return annotateChanged(await forwardToNewCode(request, env, raw, oldCode, hint), oldCode);
  if (!(upstream.status === 200 && parsed && parsed.ok === true && parsed.existed === true)) {
    return new Response(text, { status: upstream.status, headers: responseHeaders(upstream) });
  }
  const result = await renumberLegacyAccount(env, oldCode, body.fp);
  if (result.code && result.code !== oldCode) {
    parsed.code = result.code;
    parsed.previousCode = oldCode;
    parsed.renumbered = true;
    if (result.aliasPending) parsed.aliasPending = true;
    return json(parsed, 200);
  }
  // 换号失败不能反过来把登录打死：旧账号仍在，照常返回原响应，但如实标记本次未完成。
  if (result.error && !result.skipped) parsed.renumberPending = true;
  return json(parsed, upstream.status);
}

async function forwardToNewCode(request, env, raw, previousCode, newCode) {
  const body = JSON.parse(raw);
  body.code = newCode;
  const next = rebuildRequest(request, JSON.stringify(body));
  const instance = registryInstanceForCode(env, newCode);
  if (!instance) return json({ ok: false, error: 'invalid or unroutable code' }, 400);
  const upstream = await instance.fetch(next);
  return annotateChanged(upstream, previousCode);
}

/**
 * 登录是唯一「输入里没有 code」却可能命中旧账号的入口。三步：
 * ① 旧台按昵称+密码登录；若已换号，旧记录会交出 new code（但不会在老记录上登记设备）；
 * ② 若旧台密码已过期（换号后在新台改过密码），昵称锁已 rekey 到新号，按 code+fp 重新认证；
 * ③ 若这是第一次登录旧号，登录成功后立刻换号，并把设备随导出记录一起搬走。
 */
export async function handleLogin(request, env) {
  const raw = await request.text();
  let body = null;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
  const nick = String(body && body.nick || '').trim();
  const hasCred = typeof (body && body.credentialCode) === 'string' && body.credentialCode.trim().length > 0;
  const hasPassword = typeof (body && body.password) === 'string';
  if (!nick || (!hasCred && !hasPassword)) {
    return json({ ok: false, error: 'nick and credentialCode (or legacy password) required' }, 400);
  }
  // G4-K08：12 位身份码凭证（credentialCode）先在边缘过校验位，错字当场拦下、一次 DO 都不碰。
  if (hasCred) {
    const checked = validateCredentialCode(body.credentialCode);
    if (!checked.ok) return json({ ok: false, error: 'invalid credential code', reason: checked.reason }, 400);
  }
  // G4-K08：40 bit 熵不靠熵抗猜测，必须按 IP + 按昵称双维度设连续失败冷却锁定。
  const failIpKey = `ip:${clientAddress(request)}|login-fail`;
  const failNickKey = `nick:${nickKey(nick)}|login-fail`;
  const cooldown = checkAuthCooldown(authFailureBuckets, [failIpKey, failNickKey]);
  if (cooldown.blocked) return rateLimited('/login', cooldown.retryAfter);

  const guarded = edgeGuard(request, 'login', [`nick:${nickKey(nick)}|login`], 12);
  if (guarded) return guarded;

  const finalize = response => {
    if (response.status === 403) {
      const outcome = recordAuthFailure(authFailureBuckets, [failIpKey, failNickKey]);
      if (outcome.locked) response.headers.set('retry-after', String(outcome.retryAfter));
    } else if (response.status === 200) {
      // 登录成功只清昵称失败计数，不清 IP 计数（防攻击者用自己小号反复清零 IP 锁定）。
      clearAuthFailures(authFailureBuckets, [failNickKey]);
    }
    return response;
  };

  // G4-K06：优先查 NickIndexDO，集群分片上的新账号/已换号账号直达目标台，不必先打 global。
  if (env.NICKINDEX) {
    const lookup = await nickShardCall(env, nick, '/lookup', { nick });
    const routeId = lookup.body && lookup.body.found ? lookup.body.routeId : null;
    if (routeId && parseRouteId(routeId) !== null) {
      const direct = await registryPost(env, routeId, '/login-by-code', {
        ...body, code: routeId, fp: lookup.body.fp
      });
      if (direct.status === 404) {
        await releaseNickLock(env, nick, routeId).catch(() => null);
      } else if (direct.body) {
        if (direct.status === 200 && direct.body.ok === true && body && body.deviceId) {
          clearDeviceTokenRevoked(direct.body.code || routeId, body.deviceId);
        }
        return finalize(json(direct.body, direct.status));
      }
    }
  }

  const upstream = await registryInstance(env).fetch(rebuildRequest(request, raw));
  const text = await upstream.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
  if (upstream.status === 200 && parsed && parsed.ok === true) {
    if (body && body.deviceId && parsed.code) {
      clearDeviceTokenRevoked(parsed.code, body.deviceId);
    }
    if (parseRouteId(parsed.code) !== null && parsed.previousCode) {
      return finalize(await syncLoginToNewCode(env, parsed, body));
    }
    if (legacyCodeKey(parsed.code) !== null) {
      const result = await renumberLegacyAccount(env, parsed.code, parsed.fp);
      if (result.code && result.code !== parsed.code) {
        parsed.code = result.code;
        parsed.previousCode = result.previousCode || parsed.code;
        parsed.renumbered = true;
        if (result.aliasPending) parsed.aliasPending = true;
        return finalize(json(parsed, 200));
      }
      if (result.error && !result.skipped) parsed.renumberPending = true;
    }
    return finalize(json(parsed, upstream.status));
  }

  if ((upstream.status === 403 || upstream.status === 404) && env.NICKINDEX) {
    const lookup = await nickShardCall(env, nick, '/lookup', { nick });
    const routeId = lookup.body && lookup.body.found ? lookup.body.routeId : null;
    if (routeId && parseRouteId(routeId) !== null) {
      const retry = await registryPost(env, routeId, '/login-by-code', {
        ...body, code: routeId, fp: lookup.body.fp
      });
      if (retry.body && (retry.body.ok === true || retry.status === 409)) {
        // 409 是设备槽满这类**凭证已经正确**之后的拒绝，必须原样回给用户；
        // 继续回旧台的 403 会把「设备太多」伪装成「凭证错误」。
        if (retry.body.ok === true) retry.body.renumbered = true;
        return finalize(json(retry.body, retry.status));
      }
    }
  }
  return finalize(new Response(text, { status: upstream.status, headers: responseHeaders(upstream) }));
}

async function syncLoginToNewCode(env, parsed, loginBody) {
  const identity = await registryPost(env, parsed.code, '/identity', {
    code: parsed.code, fp: parsed.fp, pub: parsed.pub,
    deviceId: loginBody.deviceId, platform: loginBody.platform, deviceLabel: loginBody.deviceLabel
  });
  if (!identity.body || identity.body.ok !== true) {
    return json({ ...parsed, needsIdentitySync: true }, 200);
  }
  return json({
    ...parsed, ...identity.body,
    code: parsed.code, previousCode: parsed.previousCode || null, renumbered: true,
    recovery: parsed.recovery, nick: parsed.nick, listed: parsed.listed
  }, 200);
}

/**
 * `identity` 的铸造路径。候选台号只是 AdminDO 的**建议**，容量真值在该台自己那里（§14.3），
 * 所以这里必须把「该台已满」当成一次正常的换台信号：转达给成员表（下一次候选自然跳过它），
 * 然后重新取候选。上限取「在册台数 + 2」而不是拍一个常数——全部住满时最后一定会追加一台新服务器
 * （§14.7 的正常路径），多给的两次就是留给那一次追加的。
 */
export async function identityNewAccount(request, env, raw) {
  let parsedBody = {};
  if (raw) {
    try {
      const b = JSON.parse(raw);
      if (b && typeof b === 'object') parsedBody = b;
    } catch { /* ignore */ }
  }
  const accessGate = await verifyEncryptedRegistration(env, request, parsedBody);
  if (!accessGate.ok) return json(accessGate.body || { ok: false, error: 'encrypted_access_required' }, accessGate.status || 403);

  const gate = await evaluateRegistrationGates(env, request, parsedBody);
  if (!gate.ok) return json(gate.body || { ok: false, error: 'registration gate rejected' }, gate.status || 403);

  const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));
  let preferredRegion = String(request.headers.get('x-cfw-region') || '').trim().toLowerCase();
  if (!preferredRegion && parsedBody && parsedBody.region) {
    preferredRegion = String(parsedBody.region).trim().toLowerCase();
  }
  let lastStatus = 503;
  let lastError = 'no server has room for a new registration';
  for (let attempt = 0; attempt < 40; attempt++) {
    const allocated = await allocateRankInstance(env, preferredRegion);
    if (allocated.error) return json({ ok: false, error: allocated.error }, allocated.status);
    const regReq = rebuildRequest(request, raw);
    const regHeaders = new Headers(regReq.headers);
    regHeaders.set('x-cfw-new-registration', '1');
    const upstream = await allocated.instance.fetch(new Request(regReq.url, { method: regReq.method, headers: regHeaders, body: raw }));
    const text = await upstream.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* 原样回传 */ }
    if (!(parsed && parsed.reason === 'server-full')) {
      if (upstream.status === 200 && parsed && parsed.ok && !parsed.existed) {
        await admin.fetch(new Request('https://internal/admin/consume', {
          method: 'POST',
          headers: internalHeaders(env),
          body: JSON.stringify({ rank: allocated.rank })
        }));
        await finalizeRegistrationGates(env, gate, parsed.code);
        await consumeEncryptedRegistration(env, accessGate);
      }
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
