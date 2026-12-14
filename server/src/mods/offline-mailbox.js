// chat for world · Built-in Level 2 Mod: offline-mailbox（🟡 云端密文离线托管、多端同步与群聊加密账本）
// 零 Node 内置依赖，保留历史 KV 命名空间 'offline-mailbox' 以 100% 兼容现网数据；
// 群聊加密账本独立存于 'offline-mailbox-groups'，仅接纳客户端加密后的密文事件。

const GROUP_ID_RE = /^[a-zA-Z0-9._:-]{4,80}$/;
const GROUP_KV_KEY = 'offline-mailbox-groups';

async function sha256Hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str || '')));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

function ctEq(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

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
  description: '对方离线可投递端到端密文，上线或多端切换按游标拉取同步并支持阅后清理与加密群聊云账本',
  routes: [
    '/plugins/offline-mailbox/deposit',
    '/plugins/offline-mailbox/pull',
    '/plugins/offline-mailbox/stats',
    '/plugins/offline-mailbox/group/init',
    '/plugins/offline-mailbox/group/append',
    '/plugins/offline-mailbox/group/pull',
    '/plugins/offline-mailbox/group/rotate-token'
  ],

  async handle(request, ctx) {
    const { subPath, method, url, platform, config: pluginCfg, kv, requireSessionAuth, onOfflineDeposit, json } = ctx;
    const auth = await requireSessionAuth();
    if (auth.error) return auth.error;

    const ttlMs = Math.max(60 * 1000, Number(pluginCfg.ttlHours || 168) * 3600 * 1000);
    const maxPerUser = Math.max(10, Math.min(2000, Number(pluginCfg.maxPerUser || 300)));
    const maxGroupEvents = Math.max(50, Math.min(2000, Number(pluginCfg.maxGroupEvents || 500) || 500));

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
      if (typeof onOfflineDeposit === 'function') {
        await Promise.resolve(onOfflineDeposit(toCode, body.fromDeviceId || null)).catch(() => null);
      }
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

    if (subPath === '/group/init' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const groupId = String((body && body.groupId) || '').trim();
      if (!GROUP_ID_RE.test(groupId)) {
        return json({ ok: false, error: 'invalid groupId format' }, 400);
      }
      const token = String(request.headers.get('x-group-token') || (body && body.ledgerToken) || '').trim();
      if (token.length < 16) {
        return json({ ok: false, error: 'ledgerToken (min 16 chars) required' }, 400);
      }
      const now = Date.now();
      const tokenHash = await sha256Hex(token);
      const store = (await kv.get(GROUP_KV_KEY)) || { groups: {} };
      if (!store.groups || typeof store.groups !== 'object') store.groups = {};
      const existing = store.groups[groupId];
      if (existing) {
        const callerFp = String((auth.session && auth.session.fp) || '').trim();
        const isTokenOk = ctEq(tokenHash, existing.tokenHash);
        const isOwner = Boolean(callerFp && existing.ownerFp && callerFp === existing.ownerFp);
        if (!isTokenOk && !isOwner) {
          return json({ ok: false, error: 'group_ledger_forbidden' }, 403);
        }
        if (body && body.ttlHours !== undefined) {
          const rawHours = Number(body.ttlHours);
          if (Number.isFinite(rawHours) && rawHours > 0) {
            existing.ttlMs = Math.max(60 * 1000, Math.min(90 * 24 * 3600 * 1000, rawHours * 3600 * 1000));
            existing.updatedAt = now;
            await kv.put(GROUP_KV_KEY, store);
          }
        }
        return json({ ok: true, groupId, seq: Number(existing.seq || 0), created: false, zeroPlaintext: true }, 200);
      }
      const rawHours = (body && body.ttlHours !== undefined) ? Number(body.ttlHours) : Number(pluginCfg.ttlHours || 168);
      const slotTtlMs = Math.max(
        60 * 1000,
        Math.min(90 * 24 * 3600 * 1000, (Number.isFinite(rawHours) && rawHours > 0 ? rawHours : 168) * 3600 * 1000)
      );
      const slot = {
        groupId,
        tokenHash,
        ownerFp: String((auth.session && auth.session.fp) || '').slice(0, 80),
        seq: 0,
        createdAt: now,
        updatedAt: now,
        ttlMs: slotTtlMs,
        events: []
      };
      store.groups[groupId] = slot;
      await kv.put(GROUP_KV_KEY, store);
      return json({ ok: true, groupId, seq: slot.seq, created: true, zeroPlaintext: true }, 200);
    }

    if (subPath === '/group/append' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      if (!body || typeof body !== 'object') return json({ ok: false, error: 'invalid json body' }, 400);
      // 严禁落明文：群聊加密账本只接受密文事件
      if (body.plaintext !== undefined || body.text !== undefined) {
        return json({ ok: false, error: 'offline-mailbox group ledger accepts ciphertext only (plaintext forbidden)' }, 400);
      }
      const groupId = String(body.groupId || '').trim();
      const eventId = String(body.eventId || '').trim().slice(0, 96);
      const cipher = String(body.cipher || '').trim();
      if (!GROUP_ID_RE.test(groupId)) return json({ ok: false, error: 'invalid groupId format' }, 400);
      if (!eventId || !cipher) return json({ ok: false, error: 'groupId, eventId and encrypted cipher required' }, 400);
      if (cipher.length > 131072) return json({ ok: false, error: 'cipher payload exceeds 128KB mailbox limit' }, 413);

      const store = (await kv.get(GROUP_KV_KEY)) || { groups: {} };
      const slot = store.groups && store.groups[groupId];
      if (!slot) return json({ ok: false, error: 'group_ledger_not_found' }, 404);

      const token = String(request.headers.get('x-group-token') || body.ledgerToken || '').trim();
      if (token.length < 16 || !ctEq(await sha256Hex(token), slot.tokenHash)) {
        return json({ ok: false, error: 'invalid_group_token' }, 403);
      }

      const now = Date.now();
      const liveEvents = (Array.isArray(slot.events) ? slot.events : []).filter(e => e && e.expiresAt > now);
      const existing = liveEvents.find(e => e.eventId === eventId);
      if (existing) {
        if (liveEvents.length !== (slot.events || []).length) {
          slot.events = liveEvents;
          await kv.put(GROUP_KV_KEY, store);
        }
        return json({
          ok: true,
          duplicate: true,
          seq: existing.seq,
          eventId,
          latestSeq: Number(slot.seq || 0),
          zeroPlaintext: true
        }, 200);
      }

      slot.seq = Number(slot.seq || 0) + 1;
      const entry = {
        seq: slot.seq,
        eventId,
        authorFp: String(body.authorFp || (auth.session && auth.session.fp) || '').slice(0, 80),
        ts: Number(body.ts) || now,
        kind: String(body.kind || 'msg').slice(0, 24),
        cipher,
        iv: String(body.iv || '').slice(0, 64),
        heads: (body.heads && typeof body.heads === 'object') ? body.heads : null,
        storedAt: now,
        expiresAt: now + (Number(slot.ttlMs) || ttlMs)
      };
      liveEvents.push(entry);
      while (liveEvents.length > maxGroupEvents) liveEvents.shift();
      slot.events = liveEvents;
      slot.updatedAt = now;
      store.groups[groupId] = slot;
      await kv.put(GROUP_KV_KEY, store);
      return json({
        ok: true,
        seq: entry.seq,
        eventId,
        latestSeq: slot.seq,
        total: slot.events.length,
        zeroPlaintext: true
      }, 200);
    }

    if (subPath === '/group/pull' && method === 'GET') {
      const groupId = String(url.searchParams.get('groupId') || '').trim();
      if (!GROUP_ID_RE.test(groupId)) return json({ ok: false, error: 'invalid groupId format' }, 400);
      const after = Math.max(0, Number(url.searchParams.get('after') || 0) || 0);
      const limit = Math.max(1, Math.min(200, Math.floor(Number(url.searchParams.get('limit') || 100) || 100)));

      const store = (await kv.get(GROUP_KV_KEY)) || { groups: {} };
      const slot = store.groups && store.groups[groupId];
      if (!slot) return json({ ok: false, error: 'group_ledger_not_found' }, 404);

      // 令牌必须通过 x-group-token 请求头传递，严禁从 URL Query 参数读取
      const token = String(request.headers.get('x-group-token') || '').trim();
      if (token.length < 16 || !ctEq(await sha256Hex(token), slot.tokenHash)) {
        return json({ ok: false, error: 'invalid_group_token' }, 403);
      }

      const now = Date.now();
      const liveEvents = (Array.isArray(slot.events) ? slot.events : []).filter(e => e && e.expiresAt > now);
      if (liveEvents.length !== (slot.events || []).length) {
        slot.events = liveEvents;
        await kv.put(GROUP_KV_KEY, store);
      }
      const matched = liveEvents.filter(e => e.seq > after);
      const hasMore = matched.length > limit;
      const items = matched.slice(0, limit);
      return json({
        ok: true,
        groupId,
        items,
        latestSeq: Number(slot.seq || 0),
        hasMore,
        zeroPlaintext: true
      }, 200);
    }

    if (subPath === '/group/rotate-token' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const groupId = String((body && body.groupId) || '').trim();
      const newToken = String((body && body.newToken) || '').trim();
      const oldToken = String((body && body.oldToken) || request.headers.get('x-group-token') || '').trim();
      if (!GROUP_ID_RE.test(groupId)) return json({ ok: false, error: 'invalid groupId format' }, 400);
      if (newToken.length < 16) return json({ ok: false, error: 'newToken (min 16 chars) required' }, 400);

      const store = (await kv.get(GROUP_KV_KEY)) || { groups: {} };
      const slot = store.groups && store.groups[groupId];
      if (!slot) return json({ ok: false, error: 'group_ledger_not_found' }, 404);

      const callerFp = String((auth.session && auth.session.fp) || '').trim();
      if (slot.ownerFp) {
        if (callerFp) {
          if (callerFp !== slot.ownerFp) {
            return json({ ok: false, error: 'only_group_owner_can_rotate_token' }, 403);
          }
        } else if (oldToken.length < 16 || !ctEq(await sha256Hex(oldToken), slot.tokenHash)) {
          return json({ ok: false, error: 'only_group_owner_can_rotate_token' }, 403);
        }
      } else if (oldToken.length < 16 || !ctEq(await sha256Hex(oldToken), slot.tokenHash)) {
        return json({ ok: false, error: 'invalid_group_token' }, 403);
      }

      const now = Date.now();
      slot.tokenHash = await sha256Hex(newToken);
      slot.updatedAt = now;
      store.groups[groupId] = slot;
      await kv.put(GROUP_KV_KEY, store);
      return json({ ok: true, groupId, rotated: true, seq: Number(slot.seq || 0) }, 200);
    }

    if (subPath === '/stats' && method === 'GET') {
      const [box, groupStore] = await Promise.all([
        kv.get('offline-mailbox'),
        kv.get(GROUP_KV_KEY)
      ]);
      const boxData = box || { seq: 0, boxes: {} };
      const groups = (groupStore && groupStore.groups && typeof groupStore.groups === 'object') ? groupStore.groups : {};
      const now = Date.now();
      let totalQueued = 0;
      for (const arr of Object.values(boxData.boxes || {})) {
        totalQueued += (arr || []).filter(i => i && i.expiresAt > now).length;
      }
      let totalGroupEvents = 0;
      const groupList = Object.values(groups);
      for (const slot of groupList) {
        totalGroupEvents += ((slot && Array.isArray(slot.events)) ? slot.events : []).filter(e => e && e.expiresAt > now).length;
      }
      return json({
        ok: true,
        platform,
        activeMailboxes: Object.keys(boxData.boxes || {}).length,
        totalQueued,
        activeGroupLedgers: groupList.length,
        totalGroupEvents
      }, 200);
    }

    return json({ ok: false, error: 'unknown offline-mailbox route' }, 404);
  }
};
