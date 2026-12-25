/* chat-interactions.js — chat for world 双端引用回复 / Reaction 轻回应 / 双向撤回重编 / 消息编辑唯一真源（零依赖 UMD）
   职责：
   1. 统一 SAFE_REACTIONS 表情白名单与幂等 add/remove 聚合（兼容旧客户端缺省 action 翻转）；
   2. 统一 replyTo 引用预览构造与原消息定位状态检查（已删除/已撤回/已焚毁/可跳转）；
   3. 统一 2 分钟双向撤回鉴权、媒体/文本彻底擦除与发送方 2 分钟本地短时「重新编辑」草稿（超时自动清理，绝不入网）；
   4. 统一 15 分钟消息编辑鉴权与防伪造校验（1v1 严禁改写己方消息，群聊仅原作者可编辑）。
   兼容：浏览器/WebView 全局 window.CFWChatInteractions、Node CommonJS module.exports、AMD define。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWChatInteractions = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SAFE_REACTIONS = Object.freeze(['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉', '👏']);
  const SAFE_REACTION_SET = new Set(SAFE_REACTIONS);
  const RECALL_WINDOW_MS = 2 * 60 * 1000;
  const EDIT_WINDOW_MS = 15 * 60 * 1000;
  const MAX_EDIT_TEXT_CHARS = 4000;
  const MAX_REPLY_PREVIEW_CHARS = 80;

  function safeReactionEmoji(raw) {
    const s = String(raw == null ? '' : raw).trim();
    return SAFE_REACTION_SET.has(s) ? s : null;
  }

  function isTextPlaceholder(text) {
    const s = String(text || '');
    return s === '[图片]' || s === '[语音]' || s === '[表情包]' || s === '[视频]' || s.startsWith('[文件]');
  }

  function buildReplyPreview(m, maxLen) {
    if (!m || typeof m !== 'object' || m.recall || m.burned) return '';
    const limit = Number(maxLen) > 0 ? Number(maxLen) : MAX_REPLY_PREVIEW_CHARS;
    let raw = typeof m.text === 'string' ? m.text.trim() : '';
    if (!raw) {
      if (m.burnClip) raw = '[阅后即焚媒体]';
      else if (m.driveShare || m.driveFile) raw = '[加密云盘文件]';
      else if (m.stickerId || m.sticker) raw = '[表情包]';
      else if (m.img) raw = '[图片]';
      else if (m.audio) raw = '[语音]';
      else if (m.file && m.file.name) raw = '[文件] ' + String(m.file.name);
      else if (m.file) raw = '[文件]';
      else raw = '消息';
    }
    return raw.replace(/\s+/g, ' ').slice(0, limit);
  }

  function buildReplyTo(m, nick, maxLen) {
    if (!m || typeof m !== 'object' || m.recall || m.burned) return null;
    const preview = buildReplyPreview(m, maxLen);
    if (!preview) return null;
    const cleanNick = String(nick == null ? '回复' : nick).trim().slice(0, 48) || '回复';
    return {
      id: m.mid != null && String(m.mid).trim() ? String(m.mid).trim().slice(0, 128) : null,
      nick: cleanNick,
      preview: preview
    };
  }

  function findReplyTarget(messages, replyTo) {
    const id = replyTo && replyTo.id != null ? String(replyTo.id).trim() : '';
    if (!id || !Array.isArray(messages)) {
      return { status: 'missing', index: -1, msg: null };
    }
    const index = messages.findIndex(function (m) {
      return m && m.mid != null && String(m.mid) === id;
    });
    if (index < 0) return { status: 'missing', index: -1, msg: null };
    const msg = messages[index];
    if (msg.recall) return { status: 'recalled', index: index, msg: msg };
    if (msg.burned) return { status: 'burned', index: index, msg: msg };
    return { status: 'found', index: index, msg: msg };
  }

  function scrubRecalledMessageFields(m, now, actorFp) {
    m.recall = true;
    m.recalledAt = now;
    if (actorFp) m.recalledBy = String(actorFp);
    m.text = '';
    m.img = null;
    m.audio = null;
    m.file = null;
    m.fileData = null;
    m.attachment = null;
    m.burnClip = null;
    m.driveShare = null;
    m.driveFile = null;
    m.reactions = null;
    m.replyTo = null;
    m.edited = false;
    delete m.editedAt;
    delete m.burnSec;
    delete m.burnAt;
  }

  function canRecallMessage(m, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    const isGroup = !!o.isGroup;
    const isGroupAdmin = !!o.isGroupAdmin;
    if (!m || typeof m !== 'object') return { ok: false, reason: 'not-found' };
    if (m.recall) return { ok: false, reason: 'already-recalled' };
    if (m.burned) return { ok: false, reason: 'burned' };
    if (isGroup && isGroupAdmin) return { ok: true, adminOverride: m.who !== 'me' };
    if (m.who !== 'me') return { ok: false, reason: 'forbidden' };
    const msgTs = Number(m.ts);
    if (Number.isFinite(msgTs) && msgTs > 0 && (now - msgTs) > RECALL_WINDOW_MS) {
      return { ok: false, reason: 'expired' };
    }
    return { ok: true };
  }

  function canReeditRecalledSource(m) {
    if (!m || m.who !== 'me') return false;
    if (m.img || m.audio || m.file || m.burnClip || m.driveShare || m.driveFile || m.stickerId || m.sticker) {
      return false;
    }
    if (typeof m.text !== 'string' || !m.text.trim()) return false;
    if (isTextPlaceholder(m.text)) return false;
    return true;
  }

  function applyLocalRecall(m, opts) {
    const check = canRecallMessage(m, opts);
    if (!check.ok) return check;
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    const savedText = canReeditRecalledSource(m) ? m.text : '';
    scrubRecalledMessageFields(m, now, o.actorFp || '');
    if (savedText) {
      m.reeditText = savedText;
      m.reeditExpiresAt = now + RECALL_WINDOW_MS;
    } else {
      delete m.reeditText;
      delete m.reeditExpiresAt;
    }
    return { ok: true, canReedit: Boolean(savedText), adminOverride: !!check.adminOverride };
  }

  function hasActiveReedit(m, now) {
    const at = Number(now) || Date.now();
    return Boolean(
      m &&
      m.recall &&
      m.who === 'me' &&
      typeof m.reeditText === 'string' &&
      m.reeditText.length > 0 &&
      Number(m.reeditExpiresAt) > at
    );
  }

  function consumeReeditDraft(m, now) {
    const active = hasActiveReedit(m, now);
    const text = active ? m.reeditText : null;
    if (m && typeof m === 'object') {
      delete m.reeditText;
      delete m.reeditExpiresAt;
    }
    return text;
  }

  function sweepExpiredReeditDrafts(messages, now) {
    if (!Array.isArray(messages)) return 0;
    const at = Number(now) || Date.now();
    let cleaned = 0;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || typeof m !== 'object') continue;
      if ((m.reeditText !== undefined || m.reeditExpiresAt !== undefined) && !hasActiveReedit(m, at)) {
        delete m.reeditText;
        delete m.reeditExpiresAt;
        cleaned++;
      }
    }
    return cleaned;
  }

  function applyIncomingRecall(targetMsg, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    const isGroup = !!o.isGroup;
    const isGroupAdmin = !!o.isGroupAdmin;
    const actor = String(o.actorFp || '').trim();
    if (!targetMsg || typeof targetMsg !== 'object') return { ok: false, reason: 'not-found' };
    if (targetMsg.recall) return { ok: false, reason: 'already-recalled' };

    if (!isGroup) {
      if (targetMsg.who !== 'them') return { ok: false, reason: 'forbidden' };
    } else {
      const isAuthor = Boolean(
        (targetMsg.authorFp && actor && String(targetMsg.authorFp) === actor) ||
        (!targetMsg.authorFp && targetMsg.who === 'them')
      );
      if (!isAuthor && !isGroupAdmin) return { ok: false, reason: 'forbidden' };
    }

    if (!(isGroup && isGroupAdmin)) {
      const msgTs = Number(targetMsg.ts);
      if (Number.isFinite(msgTs) && msgTs > 0 && (now - msgTs) > RECALL_WINDOW_MS) {
        return { ok: false, reason: 'expired' };
      }
    }

    scrubRecalledMessageFields(targetMsg, now, actor);
    delete targetMsg.reeditText;
    delete targetMsg.reeditExpiresAt;
    return { ok: true };
  }

  function canEditMessage(m, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    if (!m || typeof m !== 'object') return { ok: false, reason: 'not-found' };
    if (m.who !== 'me') return { ok: false, reason: 'forbidden' };
    if (m.recall) return { ok: false, reason: 'recalled' };
    if (m.burned) return { ok: false, reason: 'burned' };
    if (m.img || m.audio || m.file || m.burnClip || m.driveShare || m.driveFile || m.stickerId || m.sticker) {
      return { ok: false, reason: 'non-text' };
    }
    if (typeof m.text !== 'string' || !m.text.trim() || isTextPlaceholder(m.text)) {
      return { ok: false, reason: 'non-text' };
    }
    const msgTs = Number(m.ts);
    if (Number.isFinite(msgTs) && msgTs > 0 && (now - msgTs) > EDIT_WINDOW_MS) {
      return { ok: false, reason: 'expired' };
    }
    return { ok: true };
  }

  function applyLocalEdit(m, nextText, opts) {
    const check = canEditMessage(m, opts);
    if (!check.ok) return check;
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    const clean = String(nextText == null ? '' : nextText).trim().slice(0, MAX_EDIT_TEXT_CHARS);
    if (!clean) return { ok: false, reason: 'empty' };
    if (clean === m.text) return { ok: false, reason: 'unchanged' };
    m.text = clean;
    m.edited = true;
    m.editedAt = now;
    return { ok: true, text: clean, editedAt: now };
  }

  function applyIncomingEdit(targetMsg, payload, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    const isGroup = !!o.isGroup;
    const actor = String(o.actorFp || '').trim();
    if (!targetMsg || typeof targetMsg !== 'object') return { ok: false, reason: 'not-found' };
    if (targetMsg.recall || targetMsg.burned) return { ok: false, reason: 'unavailable' };

    if (!isGroup) {
      if (targetMsg.who !== 'them') return { ok: false, reason: 'forbidden' };
    } else {
      const isAuthor = Boolean(
        (targetMsg.authorFp && actor && String(targetMsg.authorFp) === actor) ||
        (!targetMsg.authorFp && targetMsg.who === 'them')
      );
      if (!isAuthor) return { ok: false, reason: 'forbidden' };
    }

    const msgTs = Number(targetMsg.ts);
    if (Number.isFinite(msgTs) && msgTs > 0 && (now - msgTs) > EDIT_WINDOW_MS) {
      return { ok: false, reason: 'expired' };
    }

    const rawText = payload && (payload.text != null ? payload.text : payload.newText);
    const clean = String(rawText == null ? '' : rawText).trim().slice(0, MAX_EDIT_TEXT_CHARS);
    if (!clean) return { ok: false, reason: 'empty' };

    const rawEditedAt = payload && Number(payload.editedAt);
    const editedAt = Number.isFinite(rawEditedAt) && rawEditedAt > 0 ? rawEditedAt : now;
    targetMsg.text = clean;
    targetMsg.edited = true;
    targetMsg.editedAt = editedAt;
    return { ok: true, text: clean, editedAt: editedAt };
  }

  function computeNextReactionAction(m, emoji, actorFp) {
    const em = safeReactionEmoji(emoji);
    const actor = String(actorFp || '').trim();
    if (!em || !actor || !m || !m.reactions || !Array.isArray(m.reactions[em])) return 'add';
    return m.reactions[em].includes(actor) ? 'remove' : 'add';
  }

  function applyReaction(targetMsg, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    if (!targetMsg || typeof targetMsg !== 'object' || targetMsg.recall || targetMsg.burned) {
      return { ok: false, reason: 'unavailable' };
    }
    const em = safeReactionEmoji(o.emoji);
    if (!em) return { ok: false, reason: 'invalid-emoji' };
    const actor = String(o.actorFp || '').trim();
    if (!actor) return { ok: false, reason: 'invalid-actor' };

    if (!targetMsg.reactions || typeof targetMsg.reactions !== 'object') {
      targetMsg.reactions = {};
    }
    const arr = Array.isArray(targetMsg.reactions[em])
      ? targetMsg.reactions[em]
      : (targetMsg.reactions[em] = []);
    const idx = arr.indexOf(actor);
    const mode = (o.action === 'add' || o.action === 'remove')
      ? o.action
      : (idx >= 0 ? 'remove' : 'add');

    if (mode === 'add') {
      if (idx < 0) arr.push(actor);
    } else if (idx >= 0) {
      arr.splice(idx, 1);
    }
    if (arr.length === 0) {
      delete targetMsg.reactions[em];
    }
    return { ok: true, emoji: em, action: mode, count: arr.length };
  }

  function formatReactionSummary(m, myActorFp) {
    if (!m || m.recall || m.burned || !m.reactions || typeof m.reactions !== 'object') return [];
    const actor = String(myActorFp || 'me');
    const out = [];
    const entries = Object.entries(m.reactions);
    for (let i = 0; i < entries.length; i++) {
      const em = safeReactionEmoji(entries[i][0]);
      const arr = entries[i][1];
      if (!em || !Array.isArray(arr) || !arr.length) continue;
      out.push({
        emoji: em,
        em: em,
        count: arr.length,
        mine: arr.includes(actor) || arr.includes('me')
      });
    }
    return out;
  }

  return Object.freeze({
    SAFE_REACTIONS: SAFE_REACTIONS,
    RECALL_WINDOW_MS: RECALL_WINDOW_MS,
    EDIT_WINDOW_MS: EDIT_WINDOW_MS,
    MAX_EDIT_TEXT_CHARS: MAX_EDIT_TEXT_CHARS,
    MAX_REPLY_PREVIEW_CHARS: MAX_REPLY_PREVIEW_CHARS,
    safeReactionEmoji: safeReactionEmoji,
    buildReplyPreview: buildReplyPreview,
    buildReplyTo: buildReplyTo,
    findReplyTarget: findReplyTarget,
    canRecallMessage: canRecallMessage,
    applyLocalRecall: applyLocalRecall,
    hasActiveReedit: hasActiveReedit,
    consumeReeditDraft: consumeReeditDraft,
    sweepExpiredReeditDrafts: sweepExpiredReeditDrafts,
    applyIncomingRecall: applyIncomingRecall,
    canEditMessage: canEditMessage,
    applyLocalEdit: applyLocalEdit,
    applyIncomingEdit: applyIncomingEdit,
    computeNextReactionAction: computeNextReactionAction,
    applyReaction: applyReaction,
    formatReactionSummary: formatReactionSummary
  });
});
