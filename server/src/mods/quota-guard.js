// chat for world · Built-in Level 2 Mod: quota-guard（🟢 额度与注册守护）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。

export default {
  contractVersion: 1,
  id: 'quota-guard',
  name: '额度与注册守护',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'governance',
  trustLevel: 'green',
  yellowReason: null,
  description: '合并配额水位告警、单服容量保护与可选邀请码准入控制',
  routes: ['/plugins/quota-guard/status', '/plugins/quota-guard/check-invite'],

  async handle(request, ctx) {
    const { subPath, method, platform, config: pluginCfg, json } = ctx;

    if (subPath === '/status' && method === 'GET') {
      const inviteCodes = Array.isArray(pluginCfg.inviteCodes) ? pluginCfg.inviteCodes : [];
      return json({
        ok: true,
        pluginId: 'quota-guard',
        platform,
        inviteOnly: !!pluginCfg.inviteOnly,
        activeInviteCount: inviteCodes.length,
        maxStorageMb: Number(pluginCfg.maxStorageMb || (platform === 'linux-node' ? 2048 : 256)),
        dailyRequestBudget: Number(pluginCfg.dailyRequestBudget || (platform === 'cloudflare-worker' ? 100000 : 1000000))
      }, 200);
    }

    if (subPath === '/check-invite' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const code = String((body && body.inviteCode) || '').trim();
      if (!pluginCfg.inviteOnly) return json({ ok: true, valid: true, inviteOnly: false }, 200);
      const validCodes = Array.isArray(pluginCfg.inviteCodes) ? pluginCfg.inviteCodes : [];
      const valid = !!code && validCodes.includes(code);
      return json({ ok: true, valid, inviteOnly: true }, valid ? 200 : 403);
    }

    return json({ ok: false, error: 'unknown quota-guard route' }, 404);
  }
};
