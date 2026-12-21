<template>
  <div class="cfw-chat-list-page">
    <div class="cfw-tg-search-wrap">
      <div class="cfw-search-input-box">
        <Search :size="15" style="color:var(--tg-muted);flex:none" />
        <input
          id="chatSessionSearch"
          v-model="searchInput"
          type="search"
          autocomplete="off"
          :placeholder="isLocal ? tr('筛选本地会话或消息…', 'Filter local chats or messages…') : t('chat.search')"
        />
        <button
          v-if="searchInput"
          class="cfw-search-clear-btn"
          type="button"
          :aria-label="tr('清除筛选', 'Clear filter')"
          @click="clearSearch"
        >
          <X :size="14" />
        </button>
      </div>
      <button
        class="cfw-icon-btn accent-ghost"
        type="button"
        data-action="add-contact"
        :aria-label="t('contacts.add')"
        :title="t('contacts.add')"
        @click="openQuickCompose"
      >
        <SquarePen :size="20" :stroke-width="1.9" />
      </button>
    </div>

    <div v-if="sessions.length" class="session-list">
      <div
        v-for="f in sessions"
        :key="f.id"
        class="cfw-swipe-wrap"
        :class="{ swiping: isSwiping(f.id) }"
        @touchstart.passive="onSwipeStart($event, f.id)"
        @touchmove.passive="onSwipeMove($event, f.id)"
        @touchend.passive="onSwipeEnd(f.id)"
        @touchcancel.passive="onSwipeEnd(f.id)"
      >
        <div class="cfw-swipe-actions">
          <button class="cfw-swipe-act pin" type="button" @click.stop="pinChat(f.id)">
            <Pin :size="16" /> {{ sessionOf(f.id).pinned ? tr('取消置顶', 'Unpin') : tr('置顶', 'Pin') }}
          </button>
          <button class="cfw-swipe-act clear" type="button" @click.stop="clearChat(f.id)">
            <Trash2 :size="16" /> {{ tr('清空', 'Clear') }}
          </button>
        </div>

        <button
          class="cfw-chat-row session-card"
          :class="{ pinned: sessionOf(f.id).pinned, selected: state.chatId === f.id }"
          :style="swipeStyle(f.id)"
          type="button"
          :data-chat="f.id"
          @click="onRowClick(f.id)"
        >
          <div class="cfw-avatar-wrap">
            <div class="cfw-avatar chat-lg" :style="((!f.group && f.space?.avatarImg) || f.whale) ? {} : { background: avatarGradient(f.id) }">
              <img
                v-if="!f.group && f.space?.avatarImg"
                :src="f.space.avatarImg"
                :alt="displayName(f)"
                style="object-fit:cover;width:100%;height:100%;border-radius:inherit"
              />
              <img v-else-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <span v-if="f.online && !f.group" class="cfw-avatar-online-dot" aria-hidden="true"></span>
          </div>

          <div class="cfw-row-main">
            <div class="cfw-row-top">
              <span class="cfw-row-title-wrap">
                <span class="cfw-row-title cfw-ellipsis">{{ displayName(f) }}</span>
                <BellOff v-if="isSessionMuted(f)" :size="13" class="cfw-row-mute-icon" data-testid="session-mute-icon" :aria-label="muteTooltip(f)" />
                <span v-if="f.group" class="cfw-pill-tag neutral">{{ tr('群', 'Group') }}</span>
                <span v-else-if="f.friendState === 'pending_ack'" class="cfw-pill-tag pending">{{ tr('待对方确认', 'Pending') }}</span>
                <span v-else-if="f.removedByPeer" class="cfw-pill-tag removed">{{ tr('已解除', 'Removed') }}</span>
              </span>
              <span class="cfw-row-time">{{ sessionOf(f.id).time || '' }}</span>
            </div>

            <div class="cfw-row-sub">
              <span v-if="f.typing" class="cfw-ellipsis cfw-row-typing" style="flex:1">{{ t('chat.typing') }}</span>
              <span v-else class="cfw-ellipsis" style="flex:1">
                <span v-if="hasUnreadMention(f.id)" class="cfw-row-mention" data-testid="session-mention-badge">{{ mentionBadgeText }}</span>
                <template v-if="draftOf(f.id)"><span class="cfw-row-draft">{{ tr('[草稿]', '[Draft]') }}</span>{{ draftOf(f.id) }}</template>
                <template v-else>{{ sessionOf(f.id).last || '' }}</template>
              </span>
              <span v-if="sessionOf(f.id).unread" class="cfw-unread-pill" :class="{ muted: isSessionMuted(f) }" :data-testid="isSessionMuted(f) ? 'session-unread-muted' : 'session-unread-pill'">
                {{ sessionOf(f.id).unread > 99 ? '99+' : sessionOf(f.id).unread }}
              </span>
              <Pin v-else-if="sessionOf(f.id).pinned" :size="14" style="color:var(--tg-muted);flex:none;transform:rotate(35deg)" />
            </div>
          </div>
        </button>
      </div>
    </div>

    <div v-else-if="appliedFilter.trim()" class="cfw-empty-state qq-empty">
      <p>{{ tr(`本地会话中没有匹配「${appliedFilter.trim()}」的记录`, `No local chats matching "${appliedFilter.trim()}"`) }}</p>
      <div style="display:flex;gap:8px">
        <button class="cfw-btn sm" type="button" @click="clearSearch">{{ tr('清除筛选', 'Clear Filter') }}</button>
        <button class="cfw-btn primary sm" type="button" data-action="open-search" @click="openSearch">
          <Search :size="14" /> {{ isLocal ? tr('查找本地联系人', 'Find Local Contacts') : tr('搜索服务器成员', 'Search Server Members') }}
        </button>
      </div>
    </div>

    <div v-else class="cfw-empty-state qq-empty">
      <div class="cfw-empty-medallion">
        <span class="cfw-empty-ripple r1" aria-hidden="true"></span>
        <span class="cfw-empty-ripple r2" aria-hidden="true"></span>
        <img src="assets/empty-ocean-whale.jpg" alt="泡泡鲸" />
      </div>
      <p v-if="isLocal">{{ tr('当前为本地账户 · 仅 P2P 直连', 'Local Account · P2P Direct Only') }}<br />{{ tr('点左上头像可接入云服，或从云端好友「加入本地账户」', 'Tap top-left avatar to join a server, or add cloud friends to Local') }}</p>
      <p v-else>{{ tr('暂无会话 · 点击右上编辑按钮搜索或添加好友', 'No chats yet · Tap the compose icon to search or add friends') }}</p>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { BellOff, Pin, Search, SquarePen, Trash2, X } from 'lucide-vue-next';
import { avatarGradient, eng, openUiModal, t, tr, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
// 搜索防抖：输入 180ms 后才过滤，避免逐键扫描全部会话/消息阻塞主线程
const SEARCH_DEBOUNCE_MS = 180;
const searchInput = ref('');
const appliedFilter = ref('');
let searchTimer = null;
watch(searchInput, (val) => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchTimer = null; appliedFilter.value = val; }, SEARCH_DEBOUNCE_MS);
});
function clearSearch() {
  if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  searchInput.value = '';
  appliedFilter.value = '';
}
onBeforeUnmount(() => { if (searchTimer) clearTimeout(searchTimer); });

watch(() => state.value.activeWsId, () => { clearSearch(); });

const sessions = computed(() => {
  void uiStore.tick;
  const s = state.value;
  const q = appliedFilter.value.trim().toLowerCase();
  return (s.friends || [])
    .filter(f => {
      const sess = s.sessions[f.id];
      if (!sess) return false;
      if (!q) return true;
      const name = (isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name) || '').toLowerCase();
      if (name.includes(q)) return true;
      if (String(sess.last || '').toLowerCase().includes(q)) return true;
      return (sess.messages || []).some(m => !m.recall && String(m.text || '').toLowerCase().includes(q));
    })
    .sort((a, b) => {
      const sa = s.sessions[a.id];
      const sb = s.sessions[b.id];
      const pinDiff = (sb?.pinned ? 1 : 0) - (sa?.pinned ? 1 : 0);
      if (pinDiff) return pinDiff;
      const MS = window.CFWMultiSync;
      const ta = MS && typeof MS.effectiveSessionSortTs === 'function'
        ? MS.effectiveSessionSortTs(sa)
        : Math.max(Number(sa?.lastTs || 0), draftOf(a.id) ? Number(sa?.draftAt || 0) : 0);
      const tb = MS && typeof MS.effectiveSessionSortTs === 'function'
        ? MS.effectiveSessionSortTs(sb)
        : Math.max(Number(sb?.lastTs || 0), draftOf(b.id) ? Number(sb?.draftAt || 0) : 0);
      return tb - ta;
    });
});

const openSwipeId = ref(null);
const dragOffset = ref(0);
let startX = 0, startY = 0, swipingId = null;

function onSwipeStart(ev, id) {
  const t = ev.touches?.[0];
  if (!t) return;
  startX = t.clientX; startY = t.clientY; swipingId = id;
  dragOffset.value = openSwipeId.value === id ? -132 : 0;
}
function onSwipeMove(ev, id) {
  if (swipingId !== id) return;
  const t = ev.touches?.[0];
  if (!t) return;
  const dx = t.clientX - startX, dy = Math.abs(t.clientY - startY);
  if (dy > 28 && Math.abs(dx) < dy) return;
  const base = openSwipeId.value === id ? -132 : 0;
  dragOffset.value = Math.max(-140, Math.min(0, base + dx));
}
function onSwipeEnd(id) {
  if (swipingId !== id) return;
  openSwipeId.value = dragOffset.value < -56 ? id : null;
  dragOffset.value = 0;
  swipingId = null;
}
function isSwiping(id) {
  return (swipingId === id && dragOffset.value < -2) || openSwipeId.value === id;
}
function swipeStyle(id) {
  const x = swipingId === id ? dragOffset.value : (openSwipeId.value === id ? -132 : 0);
  return x ? { transform: `translateX(${x}px)` } : {};
}
function onRowClick(id) {
  if (openSwipeId.value) { openSwipeId.value = null; return; }
  eng()?.openChatSession(id);
}
function pinChat(id) { openSwipeId.value = null; eng()?.toggleMobilePin(id); }
function clearChat(id) { openSwipeId.value = null; eng()?.clearChatSession(id); }
function sessionOf(id) { return state.value.sessions[id] || {}; }
const mentionBadgeText = computed(() => {
  const lang = state.value.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
  return window.CFWi18n?.t ? window.CFWi18n.t('group.mentionBadge', {}, lang) : tr('[有人@我]', '[Mentioned]');
});
function hasUnreadMention(id) {
  const msgs = sessionOf(id).messages;
  if (!Array.isArray(msgs)) return false;
  return msgs.some(m => m && !m.recall && !m.burned && m.mentionMe && (m.mentionUnread || !m.read));
}
function getMuteMode(f) {
  if (!f) return 'all';
  if (typeof eng()?.getMobileFriendMuteMode === 'function') return eng().getMobileFriendMuteMode(f);
  if (f.group) {
    if (f.muteMode === 'all' || f.muteMode === 'mentions_only' || f.muteMode === 'none') return f.muteMode;
    return f.muted ? 'mentions_only' : 'all';
  }
  return f.muted ? 'none' : 'all';
}
function isSessionMuted(f) { return getMuteMode(f) !== 'all'; }
function muteTooltip(f) {
  const mode = getMuteMode(f);
  if (mode === 'mentions_only') return tr('免打扰（仅@我提醒）', 'Muted (@mentions only)');
  if (mode === 'none') return tr('彻底静音', 'Muted (all silent)');
  return '';
}
function draftOf(id) {
  const wsId = state.value.activeWsId || 'local';
  const raw = uiStore.drafts?.[`${wsId}:${id}`];
  const fallback = sessionOf(id).draft;
  return String((raw !== undefined ? raw : fallback) || '').trim().replace(/\s+/g, ' ');
}
function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function openSearch() { eng()?.openSearch(); }
function openQuickCompose() { openUiModal('quick-compose'); }
</script>
