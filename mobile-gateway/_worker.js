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
    const apiPath = /^\/(health|registry|signal|relay|trust|federation|cluster|plugins)(\/|$)/.test(incoming.pathname);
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
