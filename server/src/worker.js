// chat for world · Worker 入口（B1 骨架：按首段路径路由到对应 DO）
import { RegistryDO, SignalDO, RelayDO } from './dos.js';

export { RegistryDO, SignalDO, RelayDO };

function json(obj, status = 200) {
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

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'content-type'
      }
    });

    // B7：加好友通知——worker 层编排：先经 RegistryDO 校验验证码，再转发 SignalDO 路由
    if (path === '/signal/notify-add' && request.method === 'POST') {
      const body = await request.json();
      if (!body.fromFp || !body.toFp || !body.vc) return json({ ok: false, error: 'fromFp/toFp/vc required' }, 400);
      if (body.fromFp === body.toFp) return json({ ok: false, error: 'cannot add self' }, 400);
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
