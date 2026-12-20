/* outbox-queue.js — chat for world 双端弱网持久化发件箱与四态回执唯一真源（零依赖 UMD）
   职责：
   1. 统一四态消息回执状态机：sending（发送中）→ failed（待重发/红叹号）→ sent（单勾）→ delivered / read（双勾）；
   2. 持久化 Outbox 队列增删改查、FIFO 顺序筛选、指数退避、冷启动任务状态对齐；
   3. 接收端按 mid 幂等去重缓存 & 已读回执隐私开关判定。
   兼容：浏览器/WebView 全局 window.CFWOutbox、Node CommonJS module.exports、AMD define。 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = mod;
  else if (typeof define === 'function' && define.amd) define([], function () { return mod; });
  else root.CFWOutbox = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RECEIPT_STATES = Object.freeze({
    SENDING: 'sending',
    FAILED: 'failed',
    SENT: 'sent',
    DELIVERED: 'delivered',
    READ: 'read'
  });

  const RECEIPT_RANK = Object.freeze({
    failed: 0,
    sending: 1,
    sent: 2,
    delivered: 3,
    read: 4
  });

  const ACTIVE_KINDS = Object.freeze([
    'message',
    'attachment',
    'group-message',
    'control',
    'friend-notify'
  ]);
  const ACTIVE_KIND_SET = new Set(ACTIVE_KINDS);

  const BACKOFF_DELAYS_MS = Object.freeze([3000, 6000, 12000, 25000, 60000, 120000, 300000]);

  function taskIdOf(task) {
    return String(task && task.id ? task.id : '');
  }

  function computeBackoffDelay(attempts, opts) {
    const o = opts || {};
    const minMs = Number.isFinite(Number(o.minMs)) ? Math.max(500, Number(o.minMs)) : 3000;
    const maxMs = Number.isFinite(Number(o.maxMs)) ? Math.max(minMs, Number(o.maxMs)) : 300000;
    const n = Math.max(1, Number(attempts) || 1);
    const idx = Math.min(n - 1, BACKOFF_DELAYS_MS.length - 1);
    return Math.min(maxMs, Math.max(minMs, BACKOFF_DELAYS_MS[idx]));
  }

  /**
   * 规范化我方消息的回执状态（兼容历史 'blocked' 与无 receipt 旧消息）。
   * @param {object} msg 消息对象
   * @param {{ inFlight?: boolean }} [opts]
   * @returns {'sending'|'failed'|'sent'|'delivered'|'read'|null}
   */
  function normalizeReceiptState(msg, opts) {
    if (!msg || msg.who !== 'me') return null;
    if (msg.read || msg.receipt === RECEIPT_STATES.READ) return RECEIPT_STATES.READ;
    if (msg.receipt === RECEIPT_STATES.DELIVERED) return RECEIPT_STATES.DELIVERED;
    if (msg.receipt === RECEIPT_STATES.SENT) return RECEIPT_STATES.SENT;
    const inFlight = !!(opts && opts.inFlight);
    if (msg.receipt === RECEIPT_STATES.FAILED || msg.receipt === 'blocked') {
      return inFlight ? RECEIPT_STATES.SENDING : RECEIPT_STATES.FAILED;
    }
    if (msg.receipt === RECEIPT_STATES.SENDING) {
      return RECEIPT_STATES.SENDING;
    }
    // 历史迁移无 receipt 字段的已发送消息默认视为已送达，避免误标红叹号
    return RECEIPT_STATES.DELIVERED;
  }

  function getReceiptMeta(msg, lang, opts) {
    const state = normalizeReceiptState(msg, opts);
    if (!state) return null;
    const isEn = lang === 'en';
    if (state === RECEIPT_STATES.SENDING) {
      return {
        state,
        icon: 'clock',
        title: isEn ? 'Sending…' : '发送中…',
        clickable: false
      };
    }
    if (state === RECEIPT_STATES.FAILED) {
      return {
        state,
        icon: 'alert',
        title: isEn ? 'Send failed · Tap to retry' : '发送失败 / 待重发 · 点击重发',
        clickable: true
      };
    }
    if (state === RECEIPT_STATES.SENT) {
      return {
        state,
        icon: 'check',
        title: isEn ? 'Sent · Awaiting peer confirmation' : '已发出 · 等待对方端到端确认',
        clickable: false
      };
    }
    if (state === RECEIPT_STATES.DELIVERED) {
      return {
        state,
        icon: 'checks',
        title: isEn ? 'Delivered (decrypted by peer)' : '已送达（对方已解密签收）',
        clickable: false
      };
    }
    return {
      state: RECEIPT_STATES.READ,
      icon: 'checks-read',
      title: isEn ? 'Read' : '对方已读',
      clickable: false
    };
  }

  /**
   * 单调推进回执状态（不回退 read -> delivered -> sent）。
   * 仅允许在 'failed' <-> 'sending' 间重试切换，以及从 'sent' 超时退回 'failed'。
   */
  function advanceReceiptState(msg, nextState) {
    if (!msg || msg.who !== 'me' || !nextState) return false;
    const cur = normalizeReceiptState(msg);
    if (cur === nextState) return false;
    if (cur === RECEIPT_STATES.READ) return false;
    if (cur === RECEIPT_STATES.DELIVERED && nextState !== RECEIPT_STATES.READ) return false;
    if (nextState === RECEIPT_STATES.READ) {
      msg.read = true;
      msg.receipt = RECEIPT_STATES.READ;
      return true;
    }
    if (nextState === RECEIPT_STATES.DELIVERED) {
      msg.receipt = RECEIPT_STATES.DELIVERED;
      return true;
    }
    if (nextState === RECEIPT_STATES.SENT) {
      if (cur === RECEIPT_STATES.SENDING || cur === RECEIPT_STATES.FAILED) {
        msg.receipt = RECEIPT_STATES.SENT;
        return true;
      }
      return false;
    }
    if (nextState === RECEIPT_STATES.SENDING || nextState === RECEIPT_STATES.FAILED) {
      msg.receipt = nextState;
      return true;
    }
    return false;
  }

  function upsertTask(outbox, task) {
    if (!Array.isArray(outbox) || !task || !task.id) return false;
    const id = String(task.id);
    const idx = outbox.findIndex(item => item && taskIdOf(item) === id);
    if (idx >= 0) {
      outbox[idx] = Object.assign({}, outbox[idx], task);
      return false;
    }
    outbox.push(task);
    return true;
  }

  function mergeReadReceiptTask(outbox, opts) {
    const o = opts || {};
    const fp = String(o.fp || '').trim();
    const rawMids = Array.isArray(o.mids) ? o.mids : [o.mids];
    const clean = Array.from(new Set(rawMids.map(m => String(m || '').trim()).filter(Boolean)));
    if (!Array.isArray(outbox) || !fp || !clean.length) return null;
    const wsId = o.wsId || 'local';
    const id = 'ctl:' + fp + ':read';
    const legacyId = 'ctl:read:' + fp;
    const existing = outbox.find(t => t && (taskIdOf(t) === id || taskIdOf(t) === legacyId) && (!t.wsId || t.wsId === wsId));
    const prevMids = existing && existing.payload && Array.isArray(existing.payload.mids) ? existing.payload.mids : [];
    const merged = Array.from(new Set(prevMids.concat(clean))).slice(-200);
    const now = Number(o.now) || Date.now();
    if (existing) {
      existing.id = id;
      existing.payload = { t: 'read', mids: merged };
      existing.nextAt = o.nextAt != null ? Number(o.nextAt) : 0;
      return existing;
    }
    const created = {
      id,
      kind: 'control',
      wsId,
      sessionId: null,
      fp,
      mid: null,
      fileId: null,
      payload: { t: 'read', mids: merged },
      attempts: 0,
      nextAt: o.nextAt != null ? Number(o.nextAt) : 0,
      createdAt: now
    };
    outbox.push(created);
    return created;
  }

  function purgeTasksForPeer(outbox, fp, wsId) {
    if (!Array.isArray(outbox)) return { kept: [], removed: [] };
    const targetFp = String(fp || '');
    const kept = [];
    const removed = [];
    for (const task of outbox) {
      if (!task) continue;
      const matchFp = String(task.fp || '') === targetFp;
      const matchWs = !wsId || !task.wsId || task.wsId === wsId;
      if (matchFp && matchWs) removed.push(task);
      else kept.push(task);
    }
    return { kept, removed };
  }

  function purgeTasksForMessage(outbox, mid, fileId) {
    if (!Array.isArray(outbox)) return { kept: [], removed: [] };
    const midStr = String(mid || '');
    const fidStr = fileId ? String(fileId) : '';
    const kept = [];
    const removed = [];
    for (const task of outbox) {
      if (!task) continue;
      const drop = (midStr && (
        taskIdOf(task) === 'msg:' + midStr ||
        (task.kind === 'group-message' && String(task.mid || '') === midStr)
      )) || (fidStr && taskIdOf(task) === 'att:' + fidStr);
      if (drop) removed.push(task);
      else kept.push(task);
    }
    return { kept, removed };
  }

  function isValidPersistedTask(task) {
    if (!task || !task.fp || !ACTIVE_KIND_SET.has(task.kind)) return false;
    if (task.kind === 'message') return !!(task.mid && task.payload);
    if (task.kind === 'attachment') return !!(task.mid && task.fileId && task.payload);
    if (task.kind === 'group-message') return !!(task.mid && task.payload);
    if (task.kind === 'control') return !!(task.payload && task.payload.t);
    if (task.kind === 'friend-notify') return !!(task.payload || task.toNick || task.code);
    return false;
  }

  function sanitizePersistedOutbox(rawOutbox) {
    if (!Array.isArray(rawOutbox)) return [];
    const seen = new Set();
    const out = [];
    for (const task of rawOutbox) {
      if (!isValidPersistedTask(task)) continue;
      const id = taskIdOf(task);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      const copy = Object.assign({}, task);
      delete copy._awaitingAck;
      delete copy._inFlight;
      copy.paused = copy.kind === 'attachment' && copy.paused === true;
      copy.attempts = Math.max(0, Number(copy.attempts) || 0);
      copy.nextAt = Math.max(0, Number(copy.nextAt) || 0);
      copy.createdAt = Math.max(0, Number(copy.createdAt) || 0);
      out.push(copy);
    }
    return out;
  }

  /**
   * 冷启动恢复 Outbox：
   * - 清除残留的运行时 _awaitingAck/_inFlight 标记，确保断网/重启后不会卡在“等待确认”；
   * - 将未完成的 'sending' / 'blocked' 消息收敛为 'failed'，直到网络重连自动补发或用户点击红叹号重发；
   * - 重置 nextAt 为立即待发（保留 attempts），以便重连成功后按原序立即回放。
   */
  function reconcileRestoredOutbox(outbox, findMessageFn) {
    if (!Array.isArray(outbox)) return 0;
    let updated = 0;
    for (const task of outbox) {
      if (!task) continue;
      delete task._awaitingAck;
      delete task._inFlight;
      if (task.kind === 'message' || task.kind === 'attachment' || task.kind === 'group-message') {
        if (!task.paused) task.nextAt = 0;
        const msg = typeof findMessageFn === 'function' ? findMessageFn(task) : null;
        if (msg && !msg.recall && !msg.read && msg.receipt !== RECEIPT_STATES.DELIVERED && msg.receipt !== RECEIPT_STATES.READ) {
          if (msg.receipt === RECEIPT_STATES.SENDING || msg.receipt === 'blocked' || !msg.receipt) {
            msg.receipt = RECEIPT_STATES.FAILED;
            updated++;
          }
        }
      }
    }
    return updated;
  }

  function markTaskSending(task, message) {
    if (task) {
      delete task._awaitingAck;
      task._inFlight = true;
    }
    if (message && !message.recall) {
      const cur = normalizeReceiptState(message);
      if (cur === RECEIPT_STATES.FAILED || cur === RECEIPT_STATES.SENDING) {
        message.receipt = RECEIPT_STATES.SENDING;
      }
    }
  }

  function markTaskFailed(task, message, errorMsg, now) {
    const ts = Number(now) || Date.now();
    if (task) {
      delete task._awaitingAck;
      delete task._inFlight;
      task.attempts = Math.min(12, Math.max(0, Number(task.attempts) || 0) + 1);
      task.nextAt = ts + computeBackoffDelay(task.attempts);
      if (errorMsg) task.lastError = String(errorMsg).slice(0, 180);
    }
    if (message && !message.recall && !message.read) {
      const cur = normalizeReceiptState(message);
      if (cur !== RECEIPT_STATES.DELIVERED && cur !== RECEIPT_STATES.READ) {
        message.receipt = RECEIPT_STATES.FAILED;
      }
    }
  }

  function markTaskSent(task, message, now) {
    const ts = Number(now) || Date.now();
    if (task) {
      delete task._inFlight;
      task._awaitingAck = true;
      task.nextAt = ts + 8000;
      delete task.lastError;
    }
    if (message && !message.recall) {
      advanceReceiptState(message, RECEIPT_STATES.SENT);
    }
  }

  function applyIncomingReceipt(messages, kind, mids) {
    if (!Array.isArray(messages) || !Array.isArray(mids) || !mids.length) {
      return { changed: false, matchedMids: [] };
    }
    if (kind !== RECEIPT_STATES.DELIVERED && kind !== RECEIPT_STATES.READ) {
      return { changed: false, matchedMids: [] };
    }
    const midSet = new Set(mids.map(m => String(m || '')).filter(Boolean));
    let changed = false;
    const matchedMids = [];
    for (const m of messages) {
      if (!m || m.who !== 'me' || !m.mid || !midSet.has(String(m.mid))) continue;
      matchedMids.push(String(m.mid));
      if (advanceReceiptState(m, kind)) changed = true;
    }
    return { changed, matchedMids };
  }

  function selectFlushableTasks(outbox, opts) {
    if (!Array.isArray(outbox)) return [];
    const o = opts || {};
    const fp = String(o.fp || '');
    const wsId = o.wsId || 'local';
    const isCloudWs = !!o.isCloudWs;
    const now = Number(o.now) || Date.now();
    const norm = typeof o.normalizeApi === 'function' ? o.normalizeApi : (v => String(v || '').trim());
    const curApi = norm(o.currentApi || '');
    return outbox.filter(task => {
      if (!task || task.fp !== fp || !ACTIVE_KIND_SET.has(task.kind)) return false;
      if (task.paused || task._awaitingAck) return false;
      if (Number(task.nextAt || 0) > now) return false;
      if (task.kind === 'friend-notify') {
        if (o.allowAnyFriendNotify) return !task.wsId || task.wsId === wsId;
        return isCloudWs && (!task.wsId || task.wsId === wsId);
      }
      if (task.kind === 'control') {
        if (!task.wsId || task.wsId === wsId) return true;
        return !!(task.api && curApi && norm(task.api) === curApi);
      }
      return !task.wsId || task.wsId === wsId;
    });
  }

  function countPendingChatTasks(outbox, opts) {
    if (!Array.isArray(outbox)) return 0;
    const o = opts || {};
    const wsId = o.wsId || 'local';
    const fp = o.fp || null;
    const sessionId = o.sessionId || null;
    let count = 0;
    for (const t of outbox) {
      if (!t || t.paused || t._awaitingAck) continue;
      if (t.kind !== 'message' && t.kind !== 'attachment' && t.kind !== 'group-message') continue;
      if (t.wsId && t.wsId !== wsId) continue;
      if (fp && t.fp !== fp) continue;
      if (sessionId && t.sessionId !== sessionId) continue;
      count++;
    }
    return count;
  }

  /**
   * 接收侧按 (peerKey, mid) 的有界幂等去重缓存，防重连重复投递或分页裁切后的幽灵重放。
   */
  function createSeenMidCache(opts) {
    const maxPerPeer = Math.max(32, Number(opts && opts.maxPerPeer) || 512);
    const byPeer = new Map();

    function ensureBucket(peerKey) {
      const key = String(peerKey || '_default');
      let bucket = byPeer.get(key);
      if (!bucket) {
        bucket = { set: new Set(), order: [] };
        byPeer.set(key, bucket);
      }
      return bucket;
    }

    function has(peerKey, mid) {
      const m = String(mid || '').trim();
      if (!m) return false;
      const bucket = byPeer.get(String(peerKey || '_default'));
      return !!(bucket && bucket.set.has(m));
    }

    function note(peerKey, mid) {
      const m = String(mid || '').trim();
      if (!m) return false;
      const bucket = ensureBucket(peerKey);
      if (bucket.set.has(m)) return false;
      bucket.set.add(m);
      bucket.order.push(m);
      while (bucket.order.length > maxPerPeer) {
        const oldest = bucket.order.shift();
        if (oldest !== undefined) bucket.set.delete(oldest);
      }
      return true;
    }

    function checkAndNote(peerKey, mid) {
      if (has(peerKey, mid)) return false;
      note(peerKey, mid);
      return true;
    }

    function clear() {
      byPeer.clear();
    }

    return { has, note, checkAndNote, clear };
  }

  function shouldSendReadReceipt(prefs) {
    if (!prefs || typeof prefs !== 'object') return true;
    return prefs.sendReadReceipts !== false;
  }

  return Object.freeze({
    RECEIPT_STATES,
    RECEIPT_RANK,
    ACTIVE_KINDS,
    BACKOFF_DELAYS_MS,
    taskIdOf,
    computeBackoffDelay,
    normalizeReceiptState,
    getReceiptMeta,
    advanceReceiptState,
    upsertTask,
    mergeReadReceiptTask,
    purgeTasksForPeer,
    purgeTasksForMessage,
    sanitizePersistedOutbox,
    reconcileRestoredOutbox,
    markTaskSending,
    markTaskFailed,
    markTaskSent,
    applyIncomingReceipt,
    selectFlushableTasks,
    countPendingChatTasks,
    createSeenMidCache,
    shouldSendReadReceipt
  });
});
