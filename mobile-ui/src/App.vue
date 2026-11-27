<template>
  <f7-app v-bind="f7params" :class="{ dark: uiStore.theme === 'deep' }">
    <div class="cfw-shell">
      <!-- 顶部磨砂导航栏 -->
      <header class="cfw-navbar mobile-header">
        <button id="accountButton" class="cfw-acct-btn account-button" type="button" aria-label="打开账户侧边栏" @click="openDrawer">
          <span id="accountAvatar" class="cfw-avatar sm" :class="{ 'local-av': isLocal || !isAuth }">
            <img v-if="isLocal || !isAuth" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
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
          aria-label="全局设置"
          title="服务器与全局设置"
          @click="openSettings"
        >
          <span class="cfw-status-dot status-dot" :class="statusClass"></span>
          <Settings :size="17" />
        </button>
      </header>

      <!-- 主内容区 -->
      <main id="main" class="cfw-main" :class="{ 'no-scroll': isChatScrollLocked }">
        <WelcomeView v-if="!isAuth" />
        <template v-else>
          <ChatView v-if="page === 'chat'" />
          <ContactsView v-else-if="page === 'contacts'" />
          <SpaceView v-else-if="page === 'space'" />
          <FilesView v-else-if="page === 'files'" />
        </template>
      </main>

      <!-- 底部 iOS Tabbar（手机进入聊天详情页时隐藏，平板双栏常驻） -->
      <nav v-show="showBottomNav" class="cfw-tabbar bottom-nav" aria-label="主导航">
        <button class="cfw-tab-item nav-item" :class="{ active: page === 'chat' }" type="button" data-nav="chat" @click="goPage('chat')">
          <MessageCircle :size="21" :stroke-width="page === 'chat' ? 2.3 : 1.8" />
          <span>聊天</span>
          <span v-if="totalUnread > 0" class="cfw-tab-badge nav-badge">{{ totalUnread > 99 ? '99+' : totalUnread }}</span>
        </button>
        <button class="cfw-tab-item nav-item" :class="{ active: page === 'contacts' }" type="button" data-nav="contacts" @click="goPage('contacts')">
          <Users :size="21" :stroke-width="page === 'contacts' ? 2.3 : 1.8" />
          <span>通讯录</span>
        </button>
        <button class="cfw-tab-item nav-item" :class="{ active: page === 'space' }" type="button" data-nav="space" @click="goPage('space')">
          <Sparkles :size="21" :stroke-width="page === 'space' ? 2.3 : 1.8" />
          <span>空间</span>
        </button>
        <button class="cfw-tab-item nav-item" :class="{ active: page === 'files' }" type="button" data-nav="files" @click="goPage('files')">
          <Folder :size="21" :stroke-width="page === 'files' ? 2.3 : 1.8" />
          <span>文件</span>
        </button>
      </nav>

      <!-- 左侧账户抽屉 & 弹窗层 & Toast -->
      <AccountDrawer />
      <ModalsLayer />

      <div id="toastRoot" class="cfw-toast-stack" aria-live="polite">
        <div v-for="t in uiStore.toasts" :key="t.id" class="cfw-toast-pill" :class="{ err: t.isError }">
          {{ t.text }}
        </div>
      </div>
    </div>
  </f7-app>
</template>

<script setup>
import { computed, watchEffect } from 'vue';
import { Folder, MessageCircle, Settings, Sparkles, Users } from 'lucide-vue-next';
import { eng, uiStore } from './store';
import WelcomeView from './components/WelcomeView.vue';
import ChatView from './components/ChatView.vue';
import ContactsView from './components/ContactsView.vue';
import SpaceView from './components/SpaceView.vue';
import FilesView from './components/FilesView.vue';
import AccountDrawer from './components/AccountDrawer.vue';
import ModalsLayer from './components/ModalsLayer.vue';

const f7params = {
  name: 'chat for world',
  theme: 'ios',
  darkMode: false
};

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || { page: 'chat', authenticated: false, activeWsId: 'local', me: {}, sessions: {} }) }; });
const isAuth = computed(() => !!state.value.authenticated);
const page = computed(() => state.value.page || 'chat');
const isTabletSplit = computed(() => uiStore.width >= 820);
const isPhoneInChat = computed(() => !isTabletSplit.value && isAuth.value && page.value === 'chat' && !!state.value.chatId);
const isChatScrollLocked = computed(() => isAuth.value && page.value === 'chat' && (isTabletSplit.value || !!state.value.chatId));
const showBottomNav = computed(() => isAuth.value && !isPhoneInChat.value);

watchEffect(() => {
  if (typeof document !== 'undefined') {
    document.body.classList.toggle('in-chat', isPhoneInChat.value);
    document.documentElement.classList.toggle('dark', uiStore.theme === 'deep');
  }
});

const curWs = computed(() => {
  uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces();
  return wss?.[state.value.activeWsId] || wss?.local || { kind: 'local' };
});
const isLocal = computed(() => !curWs.value || curWs.value.kind === 'local');

const accountTitle = computed(() => {
  if (!isAuth.value) return '登录 / 注册';
  if (isLocal.value) return state.value.me.localNick || state.value.me.name || '本地账户';
  return curWs.value.cloudNick || eng()?.friendlyServerLabel(curWs.value.serverUrl) || '云端账户';
});
const accountInitial = computed(() => String(accountTitle.value || '?').trim().slice(0, 1).toUpperCase());

const wsState = computed(() => {
  uiStore.tick;
  const net = window.MobileNet;
  const open = !!(net?.signalWs?.readyState === 1 && net?.relayWs?.readyState === 1);
  const connecting = !!(net && (net.signalWs?.readyState === 0 || net.relayWs?.readyState === 0));
  return { open, connecting };
});

const statusSubtitle = computed(() => {
  if (!isAuth.value) return '本地账户 · 仅 P2P';
  if (isLocal.value) return '本地账户 · 仅 P2P 直连';
  const e = eng();
  const srv = e ? e.friendlyServerLabel(curWs.value.serverUrl || e.getApi()) : '云端服务';
  if (state.value.me.code && wsState.value.open) {
    const cap = window.__mobileServerCap;
    const rtt = cap && e && cap.api === e.normServerKey(curWs.value.serverUrl || e.getApi()) && Number.isFinite(cap.rtt) ? ` · ${cap.rtt}ms` : '';
    return `${srv} · 已连${rtt}`;
  }
  if (state.value.me.code && wsState.value.connecting) return `${srv} · 连接中…`;
  if (state.value.me.code && window.__mobileNetError) return `${srv} · 已断开`;
  return `${srv} · ${state.value.me.code ? '重连中…' : '未连通'}`;
});

const statusClass = computed(() => {
  if (isLocal.value) return 'local';
  if (state.value.me.code && wsState.value.open) return 'connected';
  if (state.value.me.code && wsState.value.connecting) return 'connecting';
  return '';
});

const totalUnread = computed(() => {
  uiStore.tick;
  return Object.values(state.value.sessions || {}).reduce((sum, s) => sum + (Number(s?.unread) || 0), 0);
});

function openDrawer() { eng()?.openAccountDrawer(); }
function openSettings() { eng()?.openSettings(); }
function goPage(p) { eng()?.setPage(p); }
</script>
