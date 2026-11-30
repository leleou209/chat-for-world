// chat for world · Built-in Level 2 Mod: media-relay（🟢 音视频 TURN 穿透 + 短时语音/视频中转）
// 零 Node 内置依赖，保留历史 Blob 前缀 'media-relay/' 以 100% 兼容现网数据。

function randomHex(byteLen = 6) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export default {
  contractVersion: 1,
  id: 'media-relay',
  name: '音视频与媒体中转',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'media',
  trustLevel: 'green',
  yellowReason: null,
  description: '统一签发穿透 TURN 凭证（coturn ↔ CF Calls）并提供语音/视频密文短时中转缓冲',
  routes: ['/plugins/media-relay/ice', '/plugins/media-relay/clip/upload', '/plugins/media-relay/clip/fetch'],

  async handle(request, ctx) {
    const { subPath, method, url, blob, turnBackend, requireSessionAuth, handleRelayIce, generateCfCallsTurn, json } = ctx;
    const auth = await requireSessionAuth();
    if (auth.error) return auth.error;

    if (subPath === '/ice' && method === 'GET') {
      // 若配置了 Cloudflare Calls TURN，优先签发 1TB/月 免费全球 TURN
      if (turnBackend === 'cloudflare-calls-turn' && typeof generateCfCallsTurn === 'function') {
        const cfIce = await generateCfCallsTurn(3600).catch(() => null);
        if (cfIce && cfIce.length) {
          return json({ ok: true, backend: 'cloudflare-calls-turn', hasTurn: true, ttlSec: 3600, iceServers: cfIce }, 200);
        }
      }
      // 复用核心 /relay/ice（Linux coturn HMAC / STUN 列表）
      const baseRes = await handleRelayIce();
      const data = await baseRes.json().catch(() => ({ ok: false }));
      return json({ ...data, backend: turnBackend }, baseRes.status);
    }

    if (subPath === '/clip/upload' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const kind = ['audio', 'video'].includes(String(body && body.kind)) ? body.kind : 'audio';
      const cipherB64 = String((body && body.cipherB64) || '').trim();
      const toCode = String((body && body.toCode) || '').trim();
      if (!cipherB64) return json({ ok: false, error: 'cipherB64 required' }, 400);
      const clipId = `clip-${Date.now()}-${randomHex(6)}`;
      const burnOnFetch = body.burnOnFetch !== false;
      const ttlMs = Math.min(24 * 3600 * 1000, Math.max(60 * 1000, Number(body.ttlSec || 1800) * 1000));
      const meta = {
        clipId,
        kind,
        toCode,
        fromCode: String((auth.session && auth.session.code) || '').slice(0, 24),
        iv: String(body.iv || '').slice(0, 64),
        durationMs: Number(body.durationMs || 0),
        burnOnFetch,
        expiresAt: Date.now() + ttlMs
      };
      await blob.put(`media-relay/${clipId}`, cipherB64, meta);
      return json({ ok: true, clipId, backend: blob.backend, burnOnFetch, expiresAt: meta.expiresAt }, 200);
    }

    if (subPath === '/clip/fetch' && method === 'GET') {
      const clipId = String(url.searchParams.get('clipId') || '').trim();
      if (!clipId) return json({ ok: false, error: 'clipId required' }, 400);
      const obj = await blob.get(`media-relay/${clipId}`);
      if (!obj || (obj.meta && obj.meta.expiresAt && obj.meta.expiresAt <= Date.now())) {
        if (obj) await blob.delete(`media-relay/${clipId}`).catch(() => {});
        return json({ ok: false, error: 'media clip not found or expired' }, 404);
      }
      if (obj.meta && obj.meta.burnOnFetch) {
        await blob.delete(`media-relay/${clipId}`).catch(() => {});
      }
      return json({ ok: true, clip: obj.meta || { clipId }, cipherB64: obj.dataB64, burned: !!(obj.meta && obj.meta.burnOnFetch) }, 200);
    }

    return json({ ok: false, error: 'unknown media-relay route' }, 404);
  }
};
