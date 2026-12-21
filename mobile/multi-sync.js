/* multi-sync.js — chat for world 双端草稿持久化与多设备同登加密自同步唯一真源（零依赖 UMD）
   职责：
   1. 会话本地草稿规范化（文本 + replyDraft + draftAt）、清空、列表预览与排序权重计算（T2-02）；
   2. 多设备同登自同步控制帧构造与消费：
      - self-read-sync（跨端已读游标同步与未读红点消除）
      - self-sent-echo（另一台在线/刚上线设备自发消息实时加密回显）
   3. 跨工作区、跨平台（桌面 u:<fp>/g:<gid> vs 移动 id/groupId）会话定位与防回环幂等去重（T2-03）。
   兼容：浏览器/WebView 全局 window.CFWMultiSync、Node CommonJS module.exports、AMD define。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWMultiSync = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SELF_SYNC_FP = 'self:sync';
  const SELF_SYNC_TYPES = Object.freeze({
    READ_SYNC: 'self-read-sync',
    SENT_ECHO: 'self-sent-echo'
  });

  const MAX_DRAFT_CHARS = 16000;
  const MAX_ECHO_TEXT_CHARS = 16000;
  const MAX_READ_MIDS = 80;
  const MAX_THUMBNAIL_CHARS = 8192;

  function normalizeServerUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return '';
    return raw.replace(/\/+$/, '').toLowerCase();
  }

  function normalizeDraftText(text) {
    const s = text == null ? '' : String(text);
    if (!s.trim()) return '';
    return s.length > MAX_DRAFT_CHARS ? s.slice(0, MAX_DRAFT_CHARS) : s;
  }

  function normalizeReplyDraft(replyTo) {
    if (!replyTo || typeof replyTo !== 'object') return null;
    const id = replyTo.id != null ? String(replyTo.id).trim().slice(0, 128) : '';
    const nick = replyTo.nick != null ? String(replyTo.nick).trim().slice(0, 48) : '';
    const preview = replyTo.preview != null ? String(replyTo.preview).trim().slice(0, 120) : '';
    if (!id && !preview) return null;
    return {
      id: id || null,
      nick,
      preview
    };
  }

  /**
   * 更新会话草稿（保留非空输入或待引用回复；两者皆空时清除草稿字段）。
   * @returns {boolean} 是否发生实际变更
   */
  function applySessionDraft(session, text, replyTo, now) {
    if (!session || typeof session !== 'object') return false;
    const nextDraft = normalizeDraftText(text);
    const hasReplyArg = arguments.length >= 3 && replyTo !== undefined;
    const nextReply = hasReplyArg
      ? normalizeReplyDraft(replyTo)
      : normalizeReplyDraft(session.replyDraft);
    const prevDraft = typeof session.draft === 'string' ? session.draft : '';
    const prevReplyJson = session.replyDraft ? JSON.stringify(session.replyDraft) : '';
    const nextReplyJson = nextReply ? JSON.stringify(nextReply) : '';
    const changed = prevDraft !== nextDraft || prevReplyJson !== nextReplyJson;

    if (nextDraft) {
      session.draft = nextDraft;
    } else {
      delete session.draft;
    }
    if (nextReply) {
      session.replyDraft = nextReply;
    } else {
      delete session.replyDraft;
    }
    if (nextDraft || nextReply) {
      if (changed || !Number.isFinite(Number(session.draftAt))) {
        session.draftAt = Number(now) || Date.now();
      }
    } else {
      delete session.draftAt;
    }
    return changed;
  }

  function clearSessionDraft(session) {
    if (!session || typeof session !== 'object') return false;
    const had = !!(session.draft || session.replyDraft || session.draftAt);
    delete session.draft;
    delete session.replyDraft;
    delete session.draftAt;
    return had;
  }

  function getSessionDraftPreview(session) {
    if (!session || typeof session !== 'object') {
      return { hasDraft: false, text: '', singleLine: '', replyDraft: null, draftAt: 0 };
    }
    const text = normalizeDraftText(session.draft);
    const replyDraft = normalizeReplyDraft(session.replyDraft);
    const singleLine = text ? text.trim().replace(/\s+/g, ' ') : '';
    const hasDraft = Boolean(singleLine);
    return {
      hasDraft,
      text,
      singleLine,
      replyDraft,
      draftAt: hasDraft ? (Number(session.draftAt) || 0) : 0
    };
  }

  function effectiveSessionSortTs(session) {
    if (!session || typeof session !== 'object') return 0;
    const msgTs = Number(session.lastT || session.lastTs || 0) || 0;
    const hasDraft = Boolean(
      (typeof session.draft === 'string' && session.draft.trim()) ||
      (session.replyDraft && typeof session.replyDraft === 'object')
    );
    const draftTs = hasDraft ? (Number(session.draftAt) || 0) : 0;
    return Math.max(msgTs, draftTs);
  }

  function sanitizeEchoAttachment(att) {
    if (!att || typeof att !== 'object') return null;
    const out = {};
    if (att.fileId) out.fileId = String(att.fileId).slice(0, 128);
    if (att.kind) out.kind = String(att.kind).slice(0, 24);
    if (att.name) out.name = String(att.name).slice(0, 160);
    if (att.mime) out.mime = String(att.mime).slice(0, 120);
    if (Number.isFinite(Number(att.size))) out.size = Math.max(0, Number(att.size));
    if (att.sha256) out.sha256 = String(att.sha256).slice(0, 128);
    if (typeof att.thumbnail === 'string' && att.thumbnail.length <= MAX_THUMBNAIL_CHARS) {
      out.thumbnail = att.thumbnail;
    }
    return Object.keys(out).length ? out : null;
  }

  function sanitizeEchoFile(file) {
    if (!file || typeof file !== 'object') return null;
    const name = file.name != null ? String(file.name).slice(0, 160) : '';
    const size = file.size != null ? String(file.size).slice(0, 48) : '';
    if (!name && !size) return null;
    return { name, size };
  }

  function buildSelfReadSyncPayload(opts) {
    const o = opts || {};
    const wsKind = o.wsKind === 'local' ? 'local' : 'cloud';
    const serverUrl = wsKind === 'cloud' ? normalizeServerUrl(o.serverUrl) : '';
    const peerFp = String(o.peerFp || '').trim();
    const chatId = String(o.chatId || '').trim();
    if (!peerFp && !chatId) return null;
    const rawMids = Array.isArray(o.readMids) ? o.readMids : [];
    const readMids = Array.from(
      new Set(rawMids.map(m => String(m || '').trim()).filter(Boolean))
    ).slice(-MAX_READ_MIDS);
    const lastReadMsgId = o.lastReadMsgId
      ? String(o.lastReadMsgId).trim().slice(0, 128)
      : (readMids.length ? readMids[readMids.length - 1] : null);
    const lastReadTs = Number(o.lastReadTs) || Date.now();
    return {
      t: SELF_SYNC_TYPES.READ_SYNC,
      v: 1,
      wsKind,
      serverUrl,
      chatId,
      peerFp,
      isGroup: !!o.isGroup,
      lastReadMsgId,
      lastReadTs,
      readMids,
      originDeviceId: o.originDeviceId ? String(o.originDeviceId).slice(0, 128) : null,
      ts: Date.now()
    };
  }

  function buildSelfSentEchoPayload(opts) {
    const o = opts || {};
    const wsKind = o.wsKind === 'local' ? 'local' : 'cloud';
    const serverUrl = wsKind === 'cloud' ? normalizeServerUrl(o.serverUrl) : '';
    const peerFp = String(o.peerFp || '').trim();
    const chatId = String(o.chatId || '').trim();
    const msgId = String(o.msgId || (o.payload && o.payload.id) || '').trim();
    if ((!peerFp && !chatId) || !msgId) return null;

    const src = o.payload && typeof o.payload === 'object' ? o.payload : {};
    const ts = Number(o.ts || src.ts) || Date.now();
    const rawText = typeof src.text === 'string' ? src.text : '';
    const text = rawText.length > MAX_ECHO_TEXT_CHARS ? rawText.slice(0, MAX_ECHO_TEXT_CHARS) : rawText;
    const kind = String(src.kind || (src.stickerId || src.sticker ? 'sticker' : 'text')).slice(0, 24);
    const cleanPayload = {
      id: msgId,
      kind,
      text,
      ts
    };
    if (src.from) cleanPayload.from = String(src.from).slice(0, 64);
    if (src.replyTo && typeof src.replyTo === 'object') {
      const r = normalizeReplyDraft(src.replyTo);
      if (r) cleanPayload.replyTo = r;
    }
    if (src.mentions && typeof src.mentions === 'object') {
      cleanPayload.mentions = {
        all: !!src.mentions.all,
        fps: Array.isArray(src.mentions.fps) ? src.mentions.fps.slice(0, 64).map(x => String(x)) : []
      };
    }
    if (Number(src.burnSec) > 0) cleanPayload.burnSec = Number(src.burnSec);
    if (src.stickerId) cleanPayload.stickerId = String(src.stickerId).slice(0, 64);
    if (src.sticker) cleanPayload.sticker = true;
    const safeFile = sanitizeEchoFile(src.file);
    if (safeFile) cleanPayload.file = safeFile;
    const safeAtt = sanitizeEchoAttachment(src.attachment);
    if (safeAtt) cleanPayload.attachment = safeAtt;

    return {
      t: SELF_SYNC_TYPES.SENT_ECHO,
      v: 1,
      wsKind,
      serverUrl,
      chatId,
      peerFp,
      isGroup: !!o.isGroup,
      msgId,
      ts,
      originDeviceId: o.originDeviceId ? String(o.originDeviceId).slice(0, 128) : null,
      payload: cleanPayload
    };
  }

  function resolveWorkspaceContext(workspaces, activeWsId, payload, fallbackApi) {
    if (!workspaces || typeof workspaces !== 'object') return null;
    const wsKind = payload && payload.wsKind === 'local' ? 'local' : 'cloud';
    if (wsKind === 'local') {
      const localWs = workspaces.local || null;
      return localWs ? { ws: localWs, isActive: activeWsId === 'local' } : null;
    }
    const targetUrl = normalizeServerUrl((payload && payload.serverUrl) || fallbackApi || '');
    const list = Object.values(workspaces).filter(w => w && w.kind === 'cloud');
    if (targetUrl) {
      const matched = list.find(w => normalizeServerUrl(w.serverUrl) === targetUrl);
      if (matched) return { ws: matched, isActive: matched.id === activeWsId };
    }
    const active = activeWsId ? workspaces[activeWsId] : null;
    if (active && active.kind === 'cloud') {
      return { ws: active, isActive: true };
    }
    if (list.length === 1) {
      return { ws: list[0], isActive: list[0].id === activeWsId };
    }
    return null;
  }

  function resolveSessionTarget(friends, sessions, payload, getSidFn) {
    const list = Array.isArray(friends) ? friends : [];
    const sessMap = sessions && typeof sessions === 'object' ? sessions : {};
    const peerFp = String((payload && payload.peerFp) || '').trim();
    const chatId = String((payload && payload.chatId) || '').trim();
    const isGroup = !!(payload && payload.isGroup);

    let friend = null;
    if (isGroup) {
      friend = list.find(f => f && f.group && (
        (peerFp && (f.groupId === peerFp || f.fp === peerFp || f.id === peerFp)) ||
        (chatId && (f.sid === chatId || f.id === chatId || ('g:' + String(f.fp || f.name)) === chatId))
      )) || null;
    } else {
      if (peerFp) {
        friend = list.find(f => f && !f.group && f.fp === peerFp) || null;
      }
      if (!friend && chatId) {
        friend = list.find(f => f && !f.group && (f.sid === chatId || f.id === chatId || ('u:' + String(f.fp || '')) === chatId)) || null;
      }
    }

    let sessionId = null;
    if (friend) {
      if (typeof getSidFn === 'function') sessionId = getSidFn(friend);
      else sessionId = friend.sid || friend.id || (friend.group ? ('g:' + String(friend.fp || friend.name)) : ('u:' + String(friend.fp || '')));
    } else if (chatId && sessMap[chatId]) {
      sessionId = chatId;
    }
    if (!sessionId) return null;
    return { friend, sessionId, session: sessMap[sessionId] || null };
  }

  function applySelfReadSync(session, payload, opts) {
    if (!session || typeof session !== 'object' || !payload || typeof payload !== 'object') {
      return { changed: false, clearedCount: 0, remainingUnread: 0 };
    }
    const o = opts || {};
    const msgsKey = o.messagesKey || (Array.isArray(session.msgs) ? 'msgs' : 'messages');
    const msgs = Array.isArray(session[msgsKey]) ? session[msgsKey] : [];
    const midSet = new Set(
      (Array.isArray(payload.readMids) ? payload.readMids : [])
        .map(m => String(m || '').trim())
        .filter(Boolean)
    );
    if (payload.lastReadMsgId) midSet.add(String(payload.lastReadMsgId).trim());
    const lastReadTs = Number(payload.lastReadTs) || 0;

    let clearedCount = 0;
    let changed = false;
    let remainingUnread = 0;

    for (const m of msgs) {
      if (!m || typeof m !== 'object') continue;
      if (m.who !== 'me') {
        const midStr = m.mid ? String(m.mid) : '';
        const mTs = Number(m.ts) || 0;
        const shouldMark = (midStr && midSet.has(midStr)) || (lastReadTs > 0 && (mTs === 0 || mTs <= lastReadTs));
        if (shouldMark) {
          if (!m.read) {
            m.read = true;
            clearedCount++;
            changed = true;
          }
          if (m.mentionUnread) {
            m.mentionUnread = false;
            changed = true;
          }
        } else if (!m.read && !m.recall && !m.burned) {
          remainingUnread++;
        }
      }
    }

    const prevUnread = Number(session.unread || 0);
    if (prevUnread !== remainingUnread) {
      session.unread = remainingUnread;
      changed = true;
    }
    return { changed, clearedCount, remainingUnread };
  }

  function createSelfEchoDedupCache(opts) {
    const maxEntries = Math.max(64, Number(opts && opts.maxEntries) || 512);
    const seen = new Set();
    const order = [];

    function has(msgId) {
      const id = String(msgId || '').trim();
      return !!(id && seen.has(id));
    }

    function note(msgId) {
      const id = String(msgId || '').trim();
      if (!id || seen.has(id)) return false;
      seen.add(id);
      order.push(id);
      while (order.length > maxEntries) {
        const oldest = order.shift();
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    }

    function checkAndNote(msgId) {
      if (has(msgId)) return false;
      return note(msgId);
    }

    function clear() {
      seen.clear();
      order.length = 0;
    }

    return { has, note, checkAndNote, clear };
  }

  function applySelfSentEcho(session, payload, opts) {
    if (!session || typeof session !== 'object' || !payload || typeof payload !== 'object') {
      return { inserted: false, message: null };
    }
    const o = opts || {};
    const msgId = String(payload.msgId || (payload.payload && payload.payload.id) || '').trim();
    if (!msgId) return { inserted: false, message: null };

    const seenCache = o.seenCache || null;
    if (seenCache && typeof seenCache.has === 'function' && seenCache.has(msgId)) {
      return { inserted: false, message: null };
    }

    const msgsKey = o.messagesKey || (Array.isArray(session.msgs) ? 'msgs' : 'messages');
    const msgs = Array.isArray(session[msgsKey]) ? session[msgsKey] : (session[msgsKey] = []);
    if (msgs.some(m => m && String(m.mid || '') === msgId)) {
      if (seenCache && typeof seenCache.note === 'function') seenCache.note(msgId);
      return { inserted: false, message: null };
    }

    const src = payload.payload && typeof payload.payload === 'object' ? payload.payload : {};
    const ts = Number(payload.ts || src.ts) || Date.now();
    const timeText = typeof o.timeText === 'string' && o.timeText
      ? o.timeText
      : new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const att = sanitizeEchoAttachment(src.attachment);
    const file = sanitizeEchoFile(src.file);
    let text = typeof src.text === 'string' ? src.text : '';
    if (!text) {
      if (src.stickerId || src.sticker) text = '[表情包]';
      else if (src.kind === 'audio') text = '[语音]';
      else if (att && att.kind === 'video') text = '[视频]' + (file && file.name ? ' ' + file.name : '');
      else if (att && att.kind === 'img') text = '[图片]';
      else if (file && file.name) text = '[文件] ' + file.name;
    }

    const msg = {
      who: 'me',
      text,
      ts,
      mid: msgId,
      receipt: 'sent',
      syncedEcho: true
    };
    if (msgsKey === 'msgs') msg.t = timeText;
    else msg.time = timeText;

    if (src.from) msg.from = String(src.from);
    if (o.myFp) msg.authorFp = String(o.myFp);
    if (src.replyTo) msg.replyTo = normalizeReplyDraft(src.replyTo);
    if (src.mentions) msg.mentions = src.mentions;
    if (Number(src.burnSec) > 0) msg.burnSec = Number(src.burnSec);
    if (src.stickerId) msg.stickerId = String(src.stickerId);
    if (src.sticker) msg.sticker = true;
    if (file) msg.file = file;
    if (att) {
      msg.attachment = Object.assign({}, att, {
        transferState: att.transferState || 'complete'
      });
    }

    // 按时间戳保持有序插入
    let insertAt = msgs.length;
    while (insertAt > 0 && Number(msgs[insertAt - 1] && msgs[insertAt - 1].ts || 0) > ts) {
      insertAt--;
    }
    msgs.splice(insertAt, 0, msg);

    if (seenCache && typeof seenCache.note === 'function') seenCache.note(msgId);

    // 仅当新回显消息是最新的或尚无 lastTs 时才刷新预览
    const prevLastTs = Number(session.lastT || session.lastTs || 0) || 0;
    if (ts >= prevLastTs) {
      if (msgsKey === 'msgs') {
        session.lastT = ts;
      } else {
        session.lastTs = ts;
        session.last = text;
        session.time = timeText;
      }
    }
    return { inserted: true, message: msg };
  }

  return Object.freeze({
    SELF_SYNC_FP,
    SELF_SYNC_TYPES,
    normalizeServerUrl,
    normalizeDraftText,
    normalizeReplyDraft,
    applySessionDraft,
    clearSessionDraft,
    getSessionDraftPreview,
    effectiveSessionSortTs,
    buildSelfReadSyncPayload,
    buildSelfSentEchoPayload,
    resolveWorkspaceContext,
    resolveSessionTarget,
    applySelfReadSync,
    applySelfSentEcho,
    createSelfEchoDedupCache
  });
});
