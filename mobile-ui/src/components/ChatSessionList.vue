<template>
  <div class="cfw-chat-list-page">
    <div class="cfw-tg-search-wrap">
      <button class="cfw-search-pill" type="button" data-action="open-search" @click="openSearch">
        <Search :size="15" /> 搜索{{ isLocal ? '本地联系人' : '当前服务器成员' }}
      </button>
      <button class="cfw-icon-btn accent-ghost" type="button" data-action="add-contact" aria-label="添加" @click="openAdd">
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
      >
        <div class="cfw-swipe-actions">
          <button class="cfw-swipe-act pin" type="button" @click.stop="pinChat(f.id)">
            <Pin :size="16" /> {{ sessionOf(f.id).pinned ? '取消置顶' : '置顶' }}
          </button>
          <button class="cfw-swipe-act clear" type="button" @click.stop="clearChat(f.id)">
            <Trash2 :size="16" /> 清空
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
          <div class="cfw-avatar chat-lg" :style="f.whale ? {} : { background: avatarGradient(f.id) }">
            <img v-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
            <span v-else>{{ initialOf(displayName(f)) }}</span>
          </div>

          <div class="cfw-row-main">
            <div class="cfw-row-top">
              <span class="cfw-row-title-wrap">
                <span class="cfw-row-title cfw-ellipsis">{{ displayName(f) }}</span>
                <span v-if="f.group" class="cfw-pill-tag neutral">群</span>
              </span>
              <span class="cfw-row-time">{{ sessionOf(f.id).time || '' }}</span>
            </div>

            <div class="cfw-row-sub">
              <span class="cfw-ellipsis" style="flex:1">{{ sessionOf(f.id).last || '' }}</span>
              <span v-if="sessionOf(f.id).unread" class="cfw-unread-pill">
                {{ sessionOf(f.id).unread > 99 ? '99+' : sessionOf(f.id).unread }}
              </span>
              <Pin v-else-if="sessionOf(f.id).pinned" :size="14" style="color:var(--tg-muted);flex:none;transform:rotate(35deg)" />
            </div>
          </div>
        </button>
      </div>
    </div>

    <div v-else class="cfw-empty-state qq-empty">
      <div class="cfw-empty-medallion">
        <span class="cfw-empty-ripple r1" aria-hidden="true"></span>
        <span class="cfw-empty-ripple r2" aria-hidden="true"></span>
        <img src="assets/empty-ocean-whale.jpg" alt="泡泡鲸" />
      </div>
      <p v-if="isLocal">当前为本地账户 · 仅 P2P 直连<br />点左上头像可接入云服，或从云端好友「加入本地账户」</p>
      <p v-else>暂无会话 · 点击右上编辑按钮搜索或自举添加好友</p>
    </div>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { Pin, Search, SquarePen, Trash2 } from 'lucide-vue-next';
import { avatarGradient, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');

const sessions = computed(() => {
  void uiStore.tick;
  const s = state.value;
  return (s.friends || [])
    .filter(f => s.sessions[f.id])
    .sort((a, b) => ((s.sessions[b.id]?.pinned ? 1 : 0) - (s.sessions[a.id]?.pinned ? 1 : 0)) || (Number(s.sessions[b.id]?.lastTs || 0) - Number(s.sessions[a.id]?.lastTs || 0)));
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
function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function openSearch() { eng()?.openSearch(); }
function openAdd() { eng()?.openAddContact(); }
</script>
