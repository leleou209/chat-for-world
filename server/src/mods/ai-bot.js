// chat for world · Built-in Level 2 Mod: ai-bot（🟡 仅显式 @Bot/私聊触发的隐私边界 AI 助手）
// 零 Node 内置依赖，兼容 Cloudflare Workers AI 与 Linux Ollama/OpenAI-Compatible 双底座。

export default {
  contractVersion: 1,
  id: 'ai-bot',
  name: 'AI Bot 助手',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'assistant',
  trustLevel: 'yellow',
  yellowReason: '显式发给 Bot 或 @Bot 的消息将离开端到端域交由模型处理（严禁全群旁听）',
  description: '支持私聊 Bot 与群聊显式 @Bot 问答/翻译/总结（Ollama/OpenAI ↔ Cloudflare Workers AI）',
  routes: ['/plugins/ai-bot/ask', '/plugins/ai-bot/info'],

  async handle(request, ctx) {
    const { subPath, method, config: pluginCfg, ai, requireSessionAuth, json } = ctx;

    if (subPath === '/info' && method === 'GET') {
      return json({
        ok: true,
        pluginId: 'ai-bot',
        botName: String(pluginCfg.botName || '泡泡鲸助手'),
        provider: ai.backend,
        privacyRule: 'explicit-trigger-only',
        passiveGroupListening: false
      }, 200);
    }

    if (subPath === '/ask' && method === 'POST') {
      const auth = await requireSessionAuth();
      if (auth.error) return auth.error;
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const mode = String((body && body.mode) || 'dm-bot').trim().toLowerCase();
      const prompt = String((body && body.prompt) || '').trim();
      const explicitTrigger = body && body.explicitTrigger === true;
      if (!prompt) return json({ ok: false, error: 'prompt required' }, 400);
      if (prompt.length > 8000) return json({ ok: false, error: 'prompt too long' }, 413);
      // 隐私红线硬守卫：群聊场景必须同时声明 explicitTrigger=true 且显式 @bot / @ai / @助手 触发
      if (mode === 'group' && (!explicitTrigger || !/^@(?:bot|ai|助手)\b/i.test(prompt))) {
        return json({
          ok: false,
          error: 'passive-group-listening-forbidden',
          reason: '群聊仅允许显式 @Bot 触发，禁止静默旁听普通端到端群消息'
        }, 403);
      }
      if (!explicitTrigger) {
        return json({ ok: false, error: 'explicitTrigger=true required to leave E2E boundary' }, 403);
      }
      try {
        const res = await ai.complete({
          prompt,
          systemPrompt: String(pluginCfg.systemPrompt || ''),
          model: String(body.model || pluginCfg.model || ''),
          senderNick: String(body.senderNick || '')
        });
        return json({
          ok: true,
          botName: String(pluginCfg.botName || '泡泡鲸助手'),
          reply: res.reply,
          provider: res.provider,
          model: res.model,
          privacyBoundary: 'explicit-trigger-only'
        }, 200);
      } catch (err) {
        return json({ ok: false, error: 'ai provider error', detail: String((err && err.message) || err) }, 502);
      }
    }

    return json({ ok: false, error: 'unknown ai-bot route' }, 404);
  }
};
