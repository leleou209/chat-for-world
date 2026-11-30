// chat for world · Built-in Level 2 Mod: offline-mailbox（🟡 云端密文离线托管与多端同步）
// 零 Node 内置依赖，保留历史 KV 命名空间 'offline-mailbox' 以 100% 兼容现网数据。

export default {
  contractVersion: 1,
  id: 'offline-mailbox',
  name: '云端密文离线托管',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'messaging',
  trustLevel: 'yellow',
  yellowReason: '服务端持久化存储端到端密文收件箱（虽无明文，仍落盘元信息）',
  description: '对方离线可投递端到端密文，上线或多端切换按游标拉取同步并支持阅后清理',
  routes: ['/plugins/offline-mailbox/deposit', '/plugins/offline-mailbox/pull', '/plugins/offline-mailbox/stats'],

  async handle(request, ctx) {
    const { subPath, method, url, platform, config: pluginCfg, kv, requireSessionAuth, json } = ctx;
    const auth = await requireSessionAuth();
    if (auth.error) return auth.error;

    const ttlMs = Math.max(60 * 1000, Number(pluginCfg.ttlHours || 168) * 3600 * 1000);
    const maxPerUser = Math.max(10, Math.min(2000, Number(pluginCfg.maxPerUser || 300)));

    if (subPath === '/deposit' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const toCode = String((body && body.toCode) || '').trim();
      const cipher = String((body && body.cipher) || '').trim();
      const iv = String((body && body.iv) || '').trim();
      if (!toCode || !cipher) return json({ ok: false, error: 'toCode and encrypted cipher required' }, 400);
      // 严禁落明文：拒绝携带 plaintext / text 字段的误用请求
      if (body.plaintext !== undefined || body.text !== undefined) {
        return json({ ok: false, error: 'offline-mailbox accepts ciphertext only (plaintext forbidden)' }, 400);
      }
      if (cipher.length > 131072) return json({ ok: false, error: 'cipher payload exceeds 128KB mailbox limit' }, 413);
      const box = (await kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      const list = (box.boxes[toCode] || []).filter(item => item && item.expiresAt > now);
      box.seq = Number(box.seq || 0) + 1;
      const entry = {
        seq: box.seq,
        msgId: String(body.msgId || `mb-${box.seq}`).slice(0, 64),
        fromCode: String((auth.session && auth.session.code) || body.fromCode || '').slice(0, 24),
        fromFp: String((auth.session && auth.session.fp) || body.fromFp || '').slice(0, 80),
        cipher,
        iv: iv.slice(0, 64),
        ts: Number(body.ts) || now,
        expiresAt: now + ttlMs
      };
      list.push(entry);
      while (list.length > maxPerUser) list.shift();
      box.boxes[toCode] = list;
      await kv.put('offline-mailbox', box);
      return json({ ok: true, seq: entry.seq, queued: list.length, expiresAt: entry.expiresAt, zeroPlaintext: true }, 200);
    }

    if (subPath === '/pull' && method === 'GET') {
      const targetCode = String(url.searchParams.get('code') || (auth.session && auth.session.code) || '').trim();
      if (!targetCode) return json({ ok: false, error: 'code required' }, 400);
      if (auth.session && auth.session.code && auth.session.code !== targetCode) {
        return json({ ok: false, error: 'cannot pull another account mailbox' }, 403);
      }
      const after = Number(url.searchParams.get('after') || 0);
      const ackSeq = Number(url.searchParams.get('ack') || 0);
      const box = (await kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      let list = (box.boxes[targetCode] || []).filter(item => item && item.expiresAt > now);
      let changed = list.length !== (box.boxes[targetCode] || []).length;
      if (ackSeq > 0) {
        const beforeLen = list.length;
        list = list.filter(item => item.seq > ackSeq);
        if (list.length !== beforeLen) changed = true;
      }
      if (changed) {
        box.boxes[targetCode] = list;
        await kv.put('offline-mailbox', box);
      }
      const items = list.filter(item => item.seq > after);
      return json({ ok: true, code: targetCode, items, remaining: list.length, latestSeq: list.length ? list[list.length - 1].seq : after }, 200);
    }

    if (subPath === '/stats' && method === 'GET') {
      const box = (await kv.get('offline-mailbox')) || { seq: 0, boxes: {} };
      const now = Date.now();
      let totalQueued = 0;
      for (const arr of Object.values(box.boxes || {})) {
        totalQueued += (arr || []).filter(i => i && i.expiresAt > now).length;
      }
      return json({ ok: true, platform, activeMailboxes: Object.keys(box.boxes || {}).length, totalQueued }, 200);
    }

    return json({ ok: false, error: 'unknown offline-mailbox route' }, 404);
  }
};
