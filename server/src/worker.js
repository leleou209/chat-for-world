// chat for world · Worker 入口（B1 骨架：按首段路径路由到对应 DO）
import { RegistryDO, SignalDO, RelayDO, clientAddress, consumeRate, rateLimited } from './dos.js';
import { AdminDO } from './admin-do.js';

export { RegistryDO, SignalDO, RelayDO, AdminDO };

const edgeRateBuckets = new Map();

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
      const sig = env.SIGNAL.get(env.SIGNAL.idFromName('global'));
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
      const reg = env.REGISTRY.get(env.REGISTRY.idFromName('global'));
      const signal = env.SIGNAL.get(env.SIGNAL.idFromName('global'));
      const relay = env.RELAY.get(env.RELAY.idFromName('global'));
      const internal = { 'x-internal-admin': expected };
      const results = await Promise.all([
        reg.fetch(new Request('https://internal/registry/reset', { method: 'POST', headers: internal })),
        signal.fetch(new Request('https://internal/signal/reset', { method: 'POST', headers: internal })),
        relay.fetch(new Request('https://internal/relay/reset', { method: 'POST', headers: internal }))
      ]);
      const payload = await Promise.all(results.map(r => r.json()));
      const outcome = payload.map(x => ({ ok: !!x.ok, deleted: Number(x.deleted || 0), error: x.error || null }));
      return json({ ok: outcome.every(x => x.ok), deleted: { registry: outcome[0].deleted, signal: outcome[1].deleted, relay: outcome[2].deleted }, results: outcome });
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
      const reg = env.REGISTRY.get(env.REGISTRY.idFromName('global'));
      const signal = env.SIGNAL.get(env.SIGNAL.idFromName('global'));
      const relay = env.RELAY.get(env.RELAY.idFromName('global'));
      const results = await Promise.all([
        reg.fetch(new Request('https://internal/registry/prune', { method: 'POST', headers, body: payload })),
        signal.fetch(new Request('https://internal/signal/prune', { method: 'POST', headers, body: payload })),
        relay.fetch(new Request('https://internal/relay/prune', { method: 'POST', headers, body: payload }))
      ]);
      const detail = await Promise.all(results.map(r => r.json()));
      return json({ ok: detail.every(x => x && x.ok), environment, cutoff, namespace: namespace || null, dryRun: body && body.dryRun !== false, results: detail });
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

    const ns = {
      registry: env.REGISTRY,
      signal: env.SIGNAL,
      relay: env.RELAY
    }[path.split('/')[1]];

    if (!ns) {
      return json({ ok: false, error: 'unknown route', routes: ['/registry', '/signal', '/relay'] }, 404);
    }
    // B1：每个服务用单全局实例占位；B5/B7/B10 再按昵称/会话分片
    const id = ns.idFromName('global');
    return ns.get(id).fetch(request);
  }
};
