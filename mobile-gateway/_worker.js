function cors(response) {
  const headers = new Headers(response.headers);
  headers.set('access-control-allow-origin', '*');
  headers.set('access-control-allow-methods', 'GET,POST,OPTIONS');
  headers.set('access-control-allow-headers', 'content-type,authorization,x-admin-token,x-cluster-token,x-cfw-region');
  headers.set('access-control-expose-headers', 'retry-after,x-cfw-cluster-path');
  headers.delete('content-encoding');
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request, env) {
    const origin = String(env.CFW_ORIGIN || '').trim().replace(/\/$/, '');
    const incoming = new URL(request.url);
    // 只代理移动端必需路径：健康自报、注册/信令/中继、群评分墙、功能插件、mux 单连接复用与版本检查。
    // federation/cluster 是控制面路径，移动端与客户端都不使用，一律不代理（回落到静态资源 404）。
    const apiPath = /^\/(health|registry|signal|relay|trust|plugins|mux|version)(\/|$)/.test(incoming.pathname);
    if (apiPath && request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,OPTIONS',
          'access-control-allow-headers': 'content-type,authorization,x-admin-token,x-cluster-token,x-cfw-region',
          'access-control-expose-headers': 'retry-after,x-cfw-cluster-path'
        }
      });
    }
    if (apiPath) {
      if (!origin) {
        return cors(new Response(JSON.stringify({ ok: false, error: 'CFW_ORIGIN env var not configured' }), {
          status: 503,
          headers: { 'content-type': 'application/json; charset=utf-8' }
        }));
      }
      const target = new URL(origin + incoming.pathname + incoming.search);
      // 101 WebSocket responses carry a live `webSocket` handle. Wrapping that
      // response in a new Response (as we do for normal HTTP) discards the
      // handle and makes Pages return 1101/500 during the upgrade handshake.
      const upstream = await fetch(new Request(target, request));
      return upstream.status === 101 ? upstream : cors(upstream);
    }
    return env.ASSETS.fetch(request);
  }
};
