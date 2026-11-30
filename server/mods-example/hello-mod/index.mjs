// chat for world · ModContract v1 示例热载模块
// 使用方式：将本目录复制到 Linux 节点的 CFW_MODS_DIR（默认 DATA_DIR/mods/hello-mod），
// 然后在管理台调用 POST /admin/mods/reload 并在插件面板中启用即可免重启生效。

export default {
  contractVersion: 1,

  async handle(request, ctx) {
    const { subPath, method, platform, config, kv, json } = ctx;

    if (subPath === '/ping' && method === 'GET') {
      const greeting = String((config && config.greeting) || 'Hello from ModContract v1!');
      return json({
        ok: true,
        modId: 'hello-mod',
        version: '1.0.0',
        platform,
        greeting,
        ts: Date.now()
      }, 200);
    }

    if (subPath === '/counter' && method === 'GET') {
      const stored = await kv.get('counter');
      const count = Number((stored && stored.count) || 0);
      return json({
        ok: true,
        modId: 'hello-mod',
        count,
        updatedAt: (stored && stored.updatedAt) || null
      }, 200);
    }

    if (subPath === '/counter' && method === 'POST') {
      let body = {};
      try { body = (await request.json()) || {}; } catch { body = {}; }
      const rawStep = Number(body && body.step);
      const step = Number.isFinite(rawStep) ? Math.max(-100, Math.min(100, Math.trunc(rawStep))) : 1;
      const stored = await kv.get('counter');
      const prev = Number((stored && stored.count) || 0);
      const count = prev + step;
      const updatedAt = Date.now();
      await kv.put('counter', { count, updatedAt });
      return json({
        ok: true,
        modId: 'hello-mod',
        count,
        step,
        updatedAt
      }, 200);
    }

    return json({ ok: false, error: 'unknown hello-mod route', subPath }, 404);
  }
};
