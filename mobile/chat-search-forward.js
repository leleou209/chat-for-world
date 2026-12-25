/* chat-search-forward.js — chat for world 聊天内纯本地多维全文搜索 & 合并转发卡片引擎（零依赖 UMD）
   职责：
   1. 纯端侧本地检索（零云端明文索引）：按关键词、消息类型（all/media/file/voice/link）、发送者与日期范围多维过滤；
   2. 构造结构化合并转发卡片（forwardCard）及向后兼容纯文本摘要，自动剔除已焚毁/已撤回明文；
   3. 兼容解析旧版 `[合并转发 · N 条消息]` 文本为卡片视图。
   兼容：window.CFWChatSearchForward / CommonJS / AMD。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWChatSearchForward = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SEARCH_FILTERS = Object.freeze(['all', 'media', 'file', 'voice', 'link']);
  const URL_RE = /https?:\/\/[^\s<>"']+/i;
  const MAX_FORWARD_ITEMS = 50;

  function normalizeFilter(raw) {
    const f = String(raw || 'all').trim().toLowerCase();
    return SEARCH_FILTERS.includes(f) ? f : 'all';
  }

  function classifyMessageKind(m) {
    if (!m || typeof m !== 'object') return 'text';
    if (m.audio || (m.attachment && m.attachment.kind === 'audio')) return 'voice';
    if (m.img || (m.attachment && (m.attachment.kind === 'img' || m.attachment.kind === 'video'))) return 'media';
    if (m.file || m.driveShare || m.driveFile || (m.attachment && m.attachment.kind === 'file')) return 'file';
    if (typeof m.text === 'string' && URL_RE.test(m.text)) return 'link';
    return 'text';
  }

  function parseDateBound(val, isEnd) {
    if (val == null || val === '') return null;
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    const s = String(val).trim();
    if (!s) return null;
    const d = new Date(s.length <= 10 ? (s + (isEnd ? 'T23:59:59.999' : 'T00:00:00.000')) : s);
    const t = d.getTime();
    return Number.isFinite(t) ? t : null;
  }

  function matchesFilter(m, filter) {
    const f = normalizeFilter(filter);
    if (f === 'all') return true;
    const k = classifyMessageKind(m);
    if (f === 'link') return typeof m.text === 'string' && URL_RE.test(m.text);
    return k === f;
  }

  function collectSearchableText(m) {
    const parts = [];
    if (typeof m.text === 'string' && m.text) parts.push(m.text);
    if (m.from) parts.push(String(m.from));
    if (m.file && m.file.name) parts.push(String(m.file.name));
    if (m.driveFile && m.driveFile.name) parts.push(String(m.driveFile.name));
    if (m.driveShare && m.driveShare.name) parts.push(String(m.driveShare.name));
    if (m.forwardCard && Array.isArray(m.forwardCard.items)) {
      if (m.forwardCard.title) parts.push(String(m.forwardCard.title));
      for (let i = 0; i < m.forwardCard.items.length; i++) {
        const it = m.forwardCard.items[i];
        if (it && it.text) parts.push(String(it.text));
      }
    }
    return parts.join(' ').toLowerCase();
  }

  function searchSessionMessages(messages, opts) {
    const list = Array.isArray(messages) ? messages : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const q = String(o.query || '').trim().toLowerCase();
    const filter = normalizeFilter(o.filter);
    const sender = String(o.sender || '').trim().toLowerCase();
    const fromTs = parseDateBound(o.dateFrom, false);
    const toTs = parseDateBound(o.dateTo, true);
    const entries = [];

    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== 'object' || m.burned || m.recall) continue;
      if (!matchesFilter(m, filter)) continue;
      if (sender) {
        const mSender = String(m.from || (m.who === 'me' ? 'me' : 'them')).toLowerCase();
        if (!mSender.includes(sender)) continue;
      }
      if (fromTs != null || toTs != null) {
        const ts = Number(m.ts) || 0;
        if (fromTs != null && ts < fromTs) continue;
        if (toTs != null && ts > toTs) continue;
      }
      if (q) {
        const hay = collectSearchableText(m);
        if (!hay.includes(q)) continue;
      }
      entries.push({
        m: m,
        i: i,
        kind: classifyMessageKind(m),
        snippet: String(m.text || (m.file && m.file.name) || (m.img ? '[图片]' : m.audio ? '[语音]' : '')).slice(0, 100)
      });
    }
    return { total: entries.length, filter: filter, query: q, entries: entries };
  }

  function buildForwardCardPayload(messages, opts) {
    const list = Array.isArray(messages) ? messages.slice(0, MAX_FORWARD_ITEMS) : [];
    const o = opts && typeof opts === 'object' ? opts : {};
    const isEn = o.lang === 'en';
    const resolveSender = typeof o.resolveSender === 'function'
      ? o.resolveSender
      : function (m) { return m.from || (m.who === 'me' ? (isEn ? 'Me' : '我') : (isEn ? 'Peer' : '对方')); };

    const items = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== 'object') continue;
      const sender = String(resolveSender(m) || '').slice(0, 48) || (isEn ? 'Peer' : '对方');
      let body = '';
      if (m.burned) body = isEn ? '[Burned]' : '[已阅后即焚]';
      else if (m.recall) body = isEn ? '[Recalled]' : '[已撤回]';
      else if (typeof m.text === 'string' && m.text.trim()) body = m.text.trim().slice(0, 500);
      else if (m.img) body = isEn ? '[Image]' : '[图片]';
      else if (m.audio) body = isEn ? '[Voice]' : '[语音]';
      else if (m.file && m.file.name) body = (isEn ? '[File: ' : '[文件：') + String(m.file.name).slice(0, 80) + ']';
      else if (m.stickerId || m.sticker) body = isEn ? '[Sticker]' : '[表情包]';
      else body = isEn ? '[Message]' : '[消息]';
      items.push({
        sender: sender,
        text: body,
        ts: Number(m.ts) || 0,
        kind: classifyMessageKind(m)
      });
    }

    const title = String(o.title || (isEn ? `Chat History (${items.length})` : `聊天记录（${items.length} 条）`)).slice(0, 80);
    const header = isEn
      ? `[Merged Forward · ${items.length} message${items.length > 1 ? 's' : ''}]`
      : `[合并转发 · ${items.length} 条消息]`;
    const summaryText = header + '\n' + items.map(function (it) { return it.sender + ': ' + it.text; }).join('\n');

    return {
      forwardCard: { title: title, count: items.length, items: items },
      summaryText: summaryText
    };
  }

  function parseForwardCard(m) {
    if (!m || typeof m !== 'object' || m.recall || m.burned) return null;
    if (m.forwardCard && Array.isArray(m.forwardCard.items) && m.forwardCard.items.length) {
      return {
        title: String(m.forwardCard.title || `聊天记录（${m.forwardCard.items.length} 条）`),
        count: Number(m.forwardCard.count) || m.forwardCard.items.length,
        items: m.forwardCard.items.slice(0, MAX_FORWARD_ITEMS)
      };
    }
    const text = typeof m.text === 'string' ? m.text : '';
    const match = /^\[(合并转发|Merged Forward)\s*·\s*(\d+)\s*(条消息|messages?)\]\r?\n([\s\S]+)$/.exec(text);
    if (!match) return null;
    const lines = match[4].split(/\r?\n/).filter(Boolean).slice(0, MAX_FORWARD_ITEMS);
    const items = lines.map(function (line) {
      const idx = line.indexOf(': ');
      if (idx > 0 && idx < 48) {
        return { sender: line.slice(0, idx), text: line.slice(idx + 2), ts: 0, kind: 'text' };
      }
      return { sender: '', text: line, ts: 0, kind: 'text' };
    });
    return {
      title: match[1] === 'Merged Forward' ? `Chat History (${items.length})` : `聊天记录（${items.length} 条）`,
      count: items.length,
      items: items
    };
  }

  return Object.freeze({
    SEARCH_FILTERS: SEARCH_FILTERS,
    MAX_FORWARD_ITEMS: MAX_FORWARD_ITEMS,
    normalizeFilter: normalizeFilter,
    classifyMessageKind: classifyMessageKind,
    searchSessionMessages: searchSessionMessages,
    buildForwardCardPayload: buildForwardCardPayload,
    parseForwardCard: parseForwardCard
  });
});
