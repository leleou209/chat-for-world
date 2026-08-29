// chat for world · Worker 入口（B1 骨架：按首段路径路由到对应 DO）
import { RegistryDO, SignalDO, RelayDO } from './dos.js';

export { RegistryDO, SignalDO, RelayDO };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' }
  });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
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
