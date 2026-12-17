<template>
  <component :is="tablet ? 'div' : 'header'" :class="tablet ? 'cfw-tablet-left-head' : 'cfw-navbar mobile-header'">
    <button id="accountButton" class="cfw-acct-btn account-button" type="button" aria-label="打开账户侧边栏" @click="openDrawer">
      <span id="accountAvatar" class="cfw-avatar sm" :class="{ 'local-av': isLocal || !isAuth }">
        <img v-if="customAvatar" :src="customAvatar" alt="自定义头像" />
        <img v-else-if="isLocal || !isAuth" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
        <span v-else>{{ accountInitial }}</span>
        <span v-if="otherWorkspaceUnread > 0" class="cfw-acct-unread">{{ otherWorkspaceUnread > 99 ? '99+' : otherWorkspaceUnread }}</span>
      </span>
      <span class="cfw-head-meta">
        <strong id="accountName">{{ accountTitle }}</strong>
        <small id="serverStatusText">{{ statusSubtitle }}</small>
      </span>
    </button>

    <button
      id="serverStatus"
      class="cfw-gear-btn server-status"
      :class="statusClass"
      type="button"
      :aria-label="t('nav.settings')"
      :title="t('settings.server')"
      @click="openSettings"
    >
      <span class="cfw-status-dot status-dot" :class="statusClass"></span>
      <Settings :size="17" />
    </button>
  </component>
</template>

<script setup>
import { computed } from 'vue';
import { Settings } from 'lucide-vue-next';
import { eng, t, uiStore } from '../store';

defineProps({
  tablet: { type: Boolean, default: false },
  isLocal: { type: Boolean, default: true },
  isAuth: { type: Boolean, default: true },
  accountTitle: { type: String, default: '' },
  accountInitial: { type: String, default: '🐳' },
  statusSubtitle: { type: String, default: '' },
  statusClass: { type: String, default: '' }
});

const customAvatar = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileWorkspaceAvatar?.() || '';
});
// 跨工作区未读红点：只汇总“非当前工作区”的未读，避免与当前会话页重复计数。
const otherWorkspaceUnread = computed(() => {
  void uiStore.tick;
  const e = eng();
  const st = e?.state;
  if (!st) return 0;
  const wss = st.workspaces || {};
  let sum = 0;
  Object.entries(wss).forEach(([id, w]) => {
    if (id === st.activeWsId) return;
    if (typeof e.countMobileWorkspaceAlertableUnread === 'function') {
      sum += e.countMobileWorkspaceAlertableUnread(w);
    } else {
      Object.values((w && w.sessions) || {}).forEach(session => { sum += Number(session && session.unread) || 0; });
    }
  });
  return sum;
});

function openDrawer() { eng()?.openAccountDrawer(); }
function openSettings() { eng()?.openSettings(); }
</script>
