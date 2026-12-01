<template>
  <component :is="tablet ? 'div' : 'header'" :class="tablet ? 'cfw-tablet-left-head' : 'cfw-navbar mobile-header'">
    <button id="accountButton" class="cfw-acct-btn account-button" type="button" aria-label="打开账户侧边栏" @click="openDrawer">
      <span id="accountAvatar" class="cfw-avatar sm" :class="{ 'local-av': isLocal || !isAuth }">
        <img v-if="customAvatar" :src="customAvatar" alt="自定义头像" />
        <img v-else-if="isLocal || !isAuth" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
        <span v-else>{{ accountInitial }}</span>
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

function openDrawer() { eng()?.openAccountDrawer(); }
function openSettings() { eng()?.openSettings(); }
</script>
