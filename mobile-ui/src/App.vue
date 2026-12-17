<template>
  <div id="cfw-app" class="cfw-shell" :class="{ dark: uiStore.theme === 'deep' || uiStore.theme === 'graphite' }">
    <!-- 顶部单层导航栏：手机进入聊天详情、登录欢迎页、平板双栏聊天均隐藏，彻底根治双重顶栏 -->
    <TopBar
      v-if="showGlobalNavbar"
      :is-local="isLocal"
      :is-auth="isAuth"
      :account-title="accountTitle"
      :account-initial="accountInitial"
      :status-subtitle="statusSubtitle"
      :status-class="statusClass"
    />

    <!-- 精简一键重连网络条（仅离线 / 连接中 / 断开时显示，断连时右侧直达「换入口」） -->
    <Transition name="net-strip-slide">
      <div
        v-if="showGlobalNavbar && netBanner"
        class="cfw-net-strip"
        :class="netBanner.kind"
        role="button"
        tabindex="0"
        @click="tapReconnect"
      >
        <WifiOff v-if="netBanner.kind !== 'connecting'" :size="14" style="flex:none" />
        <RefreshCw v-else :size="14" class="cfw-spin" style="flex:none" />
        <span style="flex:1;text-align:center">{{ netBanner.text }}</span>
        <button
          v-if="!isLocal && netBanner.kind === 'disconnected'"
          type="button"
          style="flex:none;border:0;border-radius:999px;padding:2px 9px;font-size:11.5px;font-weight:700;background:rgba(255,255,255,.85);color:#b91c1c;cursor:pointer"
          @click.stop="openEndpointManager"
        >
          {{ tr('换入口', 'Switch') }}
        </button>
      </div>
    </Transition>

    <!-- 安卓后台保活放行提醒条（仅当未加入电池优化白名单时显示，防止 vivo/华为/小米 切后台 5 秒冻结收信） -->
    <div v-if="showBgKeepAliveStrip" class="cfw-bg-opt-strip" role="status">
      <div class="cfw-bg-opt-text">{{ tr('切后台可能被系统省电冻结收信，建议一键放行', 'System power saver may pause background messages. Allow battery whitelist?') }}</div>
      <div class="cfw-bg-opt-actions">
        <button class="cfw-bg-opt-btn primary" type="button" @click="allowBatteryWhitelist">{{ tr('一键放行', 'Allow') }}</button>
        <button class="cfw-bg-opt-btn" type="button" @click="openOemBgPower">{{ tr('高耗电', 'Power') }}</button>
        <button class="cfw-bg-opt-close" type="button" :aria-label="t('common.close')" @click="dismissBgHint">
          <X :size="14" />
        </button>
      </div>
    </div>

    <!-- 服务端最低版本/协议不兼容升级横幅（来自既有 /health 被动检测，零额外请求） -->
    <div v-if="showCompatBanner" class="cfw-compat-banner" role="status">
      <div class="cfw-compat-banner-text">{{ compatBannerText }}</div>
      <div class="cfw-compat-banner-actions">
        <button class="cfw-compat-banner-btn" type="button" data-action="compat-open-updates" @click="openCompatUpdates">
          {{ t('update.checkBtn') }}
        </button>
        <button class="cfw-bg-opt-close" type="button" :aria-label="t('common.close')" @click="dismissCompatBanner">
          <X :size="14" />
        </button>
      </div>
    </div>

    <!-- 主内容区（零延迟瞬时挂载 + 丝滑入场动效） -->
    <main id="main" class="cfw-main" :class="{ 'no-scroll': isChatScrollLocked }">
      <WelcomeView v-if="!isAuth" />
      <template v-else>
        <ChatView
          v-if="page === 'chat'"
          key="chat"
          class="cfw-anim-page"
          :account-title="accountTitle"
          :account-initial="accountInitial"
          :status-subtitle="statusSubtitle"
          :status-class="statusClass"
          :total-unread="totalUnread"
        />
        <ContactsView v-else-if="page === 'contacts'" key="contacts" class="cfw-anim-page" />
        <SpaceView v-else-if="page === 'space'" key="space" class="cfw-anim-page" />
        <FilesView v-else-if="page === 'files'" key="files" class="cfw-anim-page" />
      </template>
    </main>

    <!-- 底部 iOS Tabbar（v-if 确保平板双栏聊天页由左栏独立承载时绝无重复 DOM） -->
    <BottomTabBar
      v-if="showGlobalTabbar"
      :active-page="page"
      :total-unread="totalUnread"
    />

    <!-- 左侧账户抽屉 & 弹窗/灯箱层 -->
    <AccountDrawer />
    <ModalsLayer />

    <!-- 多本地账户启动选号器（仅本机存在 ≥2 个本地账户时启动呈现；单账户直接进入） -->
    <div v-if="showAccountChooser" class="cfw-launch-chooser" role="dialog" aria-modal="true">
      <div class="cfw-launch-chooser-card">
        <img class="cfw-launch-chooser-hero" src="assets/mascot-whale-hero.jpg" alt="Chat for World" />
        <h2>{{ tr('选择本地账号登录', 'Choose a Local Account') }}</h2>
        <p class="cfw-launch-chooser-sub">
          {{ tr('检测到本机有多个独立本地账号，点选任意账号直接进入', 'Multiple local accounts found on this device. Tap one to sign in directly.') }}
        </p>
        <div class="cfw-launch-chooser-list">
          <button
            v-for="(acct, idx) in launchAccounts"
            :key="acct.id"
            class="cfw-launch-chooser-item"
            type="button"
            @click="onPickLaunchAccount(acct.id)"
          >
            <div class="cfw-launch-chooser-left">
              <img class="cfw-launch-chooser-av" :src="chooserAvatars[idx % chooserAvatars.length]" alt="" />
              <div class="cfw-launch-chooser-meta">
                <strong class="cfw-ellipsis">{{ acct.nick || acct.label || acct.id }}</strong>
                <small class="cfw-ellipsis">{{ acct.fp ? acct.fp.slice(0, 20) : (acct.id === 'default' ? tr('默认本地槽位', 'Default Slot') : acct.id) }}</small>
              </div>
            </div>
            <span class="cfw-launch-chooser-pill">
              {{ acct.id === activeLaunchAccountId ? tr('直接进入', 'Enter') : tr('切换登入', 'Sign In') }}
            </span>
          </button>
        </div>
        <div class="cfw-launch-chooser-foot">
          <button class="cfw-btn sm" type="button" @click="onChooserImportBackup">{{ tr('导入加密备份恢复', 'Restore Backup') }}</button>
          <button class="cfw-btn sm" type="button" @click="onChooserCreateAccount">{{ tr('新建本地账号', 'New Account') }}</button>
        </div>
      </div>
    </div>

    <!-- 前台新消息顶部悬浮横幅（点击直达对应会话，4.2s 自动收起） -->
    <Transition name="banner-drop">
      <div
        v-if="uiStore.inAppBanner"
        class="cfw-inapp-banner"
        role="status"
        aria-live="polite"
        @click="openBannerChat"
      >
        <div
          class="cfw-avatar sm"
          :style="{ background: avatarGradient(uiStore.inAppBanner.chatId || uiStore.inAppBanner.title) }"
        >
          <span>{{ String(uiStore.inAppBanner.title || '?').trim().slice(0, 1).toUpperCase() }}</span>
        </div>
        <div class="cfw-inapp-banner-body">
          <div class="cfw-inapp-banner-top">
            <strong class="cfw-ellipsis">{{ uiStore.inAppBanner.title }}</strong>
            <span>{{ tr('刚刚', 'Now') }}</span>
          </div>
          <div class="cfw-inapp-banner-text cfw-ellipsis">{{ uiStore.inAppBanner.body }}</div>
        </div>
        <button
          class="cfw-icon-btn"
          style="width:30px;height:30px;flex:none"
          type="button"
          :aria-label="t('common.close')"
          @click.stop="clearInAppBanner"
        >
          <X :size="16" />
        </button>
      </div>
    </Transition>

    <!-- 底部单条悬浮 Toast（点击可立刻收起，绝不遮挡顶部导航与搜索栏） -->
    <Transition name="fade">
      <div v-if="uiStore.toast" id="toastRoot" class="cfw-toast-stack" aria-live="polite">
        <div class="cfw-toast-pill" :class="{ err: uiStore.toast.isError }" @click="clearUiToast">
          {{ uiStore.toast.text }}
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { computed, ref, watchEffect } from 'vue';
import { RefreshCw, WifiOff, X } from 'lucide-vue-next';
import { avatarGradient, bumpUI, clearInAppBanner, clearUiToast, eng, t, tr, uiStore } from './store';
import TopBar from './components/TopBar.vue';
import BottomTabBar from './components/BottomTabBar.vue';
import WelcomeView from './components/WelcomeView.vue';
import ChatView from './components/ChatView.vue';
import ContactsView from './components/ContactsView.vue';
import SpaceView from './components/SpaceView.vue';
import FilesView from './components/FilesView.vue';
import AccountDrawer from './components/AccountDrawer.vue';
import ModalsLayer from './components/ModalsLayer.vue';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || { page: 'chat', authenticated: false, activeWsId: 'local', me: {}, sessions: {} }) }; });
const isAuth = computed(() => !!state.value.authenticated);
const page = computed(() => state.value.page || 'chat');
const isTabletSplitChat = computed(() => uiStore.width >= 820 && isAuth.value && page.value === 'chat');
const isPhoneInChat = computed(() => uiStore.width < 820 && isAuth.value && page.value === 'chat' && !!state.value.chatId);
const isChatScrollLocked = computed(() => isAuth.value && page.value === 'chat' && (uiStore.width >= 820 || !!state.value.chatId));
const showGlobalNavbar = computed(() => isAuth.value && !isPhoneInChat.value && !isTabletSplitChat.value);
const showGlobalTabbar = computed(() => isAuth.value && !isPhoneInChat.value && !isTabletSplitChat.value);

const THEME_META_COLORS = {
  paper: '#f2f5f9',
  forest: '#eef5f0',
  mint: '#eef5f0',
  sunset: '#faf3ec',
  warm: '#faf3ec',
  sakura: '#faf1f5',
  rose: '#faf1f5',
  deep: '#0b1220',
  graphite: '#101214'
};

watchEffect(() => {
  if (typeof document !== 'undefined') {
    const isDark = uiStore.theme === 'deep' || uiStore.theme === 'graphite';
    document.body.classList.toggle('in-chat', isPhoneInChat.value);
    document.documentElement.classList.toggle('dark', isDark);
    const curLang = state.value.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
    if (document.documentElement.lang !== curLang) {
      document.documentElement.lang = curLang;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_META_COLORS[uiStore.theme] || (isDark ? '#0b1220' : '#f2f5f9'));
  }
});

const curWs = computed(() => {
  void uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces();
  return wss?.[state.value.activeWsId] || wss?.local || { kind: 'local' };
});
const isLocal = computed(() => !curWs.value || curWs.value.kind === 'local');

const accountTitle = computed(() => {
  if (!isAuth.value) return tr('登录 / 注册', 'Sign In / Create');
  if (isLocal.value) return state.value.me.localNick || state.value.me.name || t('local.account');
  return curWs.value.cloudNick || eng()?.friendlyServerLabel(curWs.value.serverUrl) || tr('云端账户', 'Cloud Account');
});
const accountInitial = computed(() => String(accountTitle.value || '?').trim().slice(0, 1).toUpperCase());

const wsState = computed(() => {
  void uiStore.tick;
  const net = window.MobileNet;
  const open = !!(net?.signalWs?.readyState === 1 && net?.relayWs?.readyState === 1);
  const connecting = !!(net && (net.signalWs?.readyState === 0 || net.relayWs?.readyState === 0));
  return { open, connecting };
});

const statusSubtitle = computed(() => {
  if (!isAuth.value) return tr('本地账户 · 仅 P2P', 'Local Account · P2P Only');
  if (isLocal.value) return tr('本地账户 · 仅 P2P 直连', 'Local Account · P2P Direct Only');
  const e = eng();
  const srv = e ? e.friendlyServerLabel(curWs.value.serverUrl || e.getApi()) : tr('云端服务', 'Cloud Server');
  if (state.value.me.code && wsState.value.open) {
    const cap = window.__mobileServerCap;
    const rtt = cap && e && cap.api === e.normServerKey(curWs.value.serverUrl || e.getApi()) && Number.isFinite(cap.rtt) ? ` · ${cap.rtt}ms` : '';
    return `${srv} · ${tr('已连', t('cloud.connected'))}${rtt}`;
  }
  if (state.value.me.code && wsState.value.connecting) return `${srv} · ${tr('连接中…', 'Connecting…')}`;
  if (state.value.me.code && window.__mobileNetError) return `${srv} · ${tr('已断开', t('cloud.disconnected'))}`;
  return `${srv} · ${state.value.me.code ? tr('重连中…', 'Reconnecting…') : tr('未连通', t('cloud.disconnected'))}`;
});

const statusClass = computed(() => {
  if (isLocal.value) return 'local';
  if (state.value.me.code && wsState.value.open) return 'connected';
  if (state.value.me.code && wsState.value.connecting) return 'connecting';
  return '';
});

const totalUnread = computed(() => {
  void uiStore.tick;
  const e = eng();
  if (e && typeof e.countMobileWorkspaceAlertableUnread === 'function') {
    return e.countMobileWorkspaceAlertableUnread({ friends: state.value.friends, sessions: state.value.sessions });
  }
  return Object.values(state.value.sessions || {}).reduce((sum, s) => sum + (Number(s?.unread) || 0), 0);
});

const netBanner = computed(() => {
  void uiStore.tick;
  if (!isAuth.value) return null;
  const hasNative = !!(typeof window !== 'undefined' && window.CfwNative && typeof window.CfwNative.wsConnect === 'function');
  const isOffline = hasNative
    ? !!(window.MobileNet && window.MobileNet.network && window.MobileNet.network.online === false)
    : (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) {
    return { kind: 'offline', text: tr('网络已离线 · 点此重试连接', 'Network offline · Tap to retry') };
  }
  if (isLocal.value || !state.value.me?.code) return null;
  if (wsState.value.open) return null;
  const ns = window.__mobileNetState || {};
  const inGrace = ns.wsId === state.value.activeWsId && ns.graceUntil > Date.now();
  if (ns.wsId === state.value.activeWsId && ns.phase === 'timeout') {
    return { kind: 'disconnected', text: ns.message || tr('服务器加载超时 · 点此重试', 'Server timeout · Tap to retry') };
  }
  // 任一条通道仍在 OPEN 或刚断线 9.5 秒内静默自动重连时不弹刺眼红色断线条，避免 OEM 双 Wi-Fi 切换闪烁
  const net = window.MobileNet;
  const anyAlive = !!(net && (net.signalWs?.readyState === 1 || net.relayWs?.readyState === 1));
  if (anyAlive) return null;
  const lastActivity = Math.max(net?._lastActivityAt || 0, net?.signalWs?._cfwLastPongAt || 0, net?.relayWs?._cfwLastPongAt || 0, net?.signalWs?._cfwOpenedAt || 0, net?.relayWs?._cfwOpenedAt || 0);
  const sinceActivity = lastActivity > 0 ? (Date.now() - lastActivity) : Infinity;
  const isExplicitSwitch = ns.wsId === state.value.activeWsId && ns.phase === 'switching';
  if (!isExplicitSwitch && sinceActivity < 2500) {
    return null;
  }
  if (inGrace || wsState.value.connecting || (ns.wsId === state.value.activeWsId && (ns.phase === 'switching' || ns.phase === 'connecting'))) {
    return { kind: 'connecting', text: (ns.wsId === state.value.activeWsId && ns.message) || tr('正在连接云端服务器…', 'Connecting to cloud server…') };
  }
  if (sinceActivity < 9500) {
    return { kind: 'connecting', text: tr('正在自动重连云端服务器…', 'Reconnecting to cloud server…') };
  }
  return { kind: 'disconnected', text: (ns.wsId === state.value.activeWsId && ns.message) || tr('云端连接已断开 · 点此一键重连', 'Cloud disconnected · Tap to reconnect') };
});

const BG_HINT_DISMISSED_KEY = 'cfw-bg-opt-hint-dismissed-v1';
const bgHintDismissed = ref((() => {
  try { return localStorage.getItem(BG_HINT_DISMISSED_KEY) === '1'; } catch { return false; }
})());
const showBgKeepAliveStrip = computed(() => {
  void uiStore.tick;
  if (bgHintDismissed.value || !isAuth.value || !showGlobalNavbar.value || page.value !== 'chat') return false;
  const st = eng()?.getAndroidSystemStatus?.();
  if (!st) return false;
  return st.batteryIgnored === false;
});
function allowBatteryWhitelist() {
  window.CfwNative?.requestIgnoreBatteryOptimizations?.();
}
function openOemBgPower() {
  window.CfwNative?.openOemBackgroundSettings?.();
}
function dismissBgHint() {
  bgHintDismissed.value = true;
  try { localStorage.setItem(BG_HINT_DISMISSED_KEY, '1'); } catch {}
}

const compatWarning = computed(() => {
  void uiStore.tick;
  const us = state.value.updateState;
  if (!us || us.compatDismissed || !us.compatWarning) return null;
  return us.compatWarning;
});
const showCompatBanner = computed(() => !!(isAuth.value && showGlobalNavbar.value && !isLocal.value && compatWarning.value));
const compatBannerText = computed(() => {
  const w = compatWarning.value;
  if (!w) return '';
  if (w.belowMinClient && w.minClientVersion) {
    return t('update.minVersionBanner', { min: w.minClientVersion, cur: w.localVersion || window.CFWVersion?.external || '0.20' });
  }
  return tr(
    `当前服务器协议版本（v${w.serverProtocol || '?'}）高于客户端（v${w.localProtocol || 2}），建议升级客户端`,
    `Server protocol (v${w.serverProtocol || '?'}) is newer than client (v${w.localProtocol || 2}). Please upgrade.`
  );
});
function openCompatUpdates() {
  eng()?.openAboutUpdates?.(null);
  bumpUI();
}
function dismissCompatBanner() {
  eng()?.dismissCompatWarning?.();
  bumpUI();
}

function tapReconnect() {
  const e = eng();
  if (e && typeof e.reconnectMobileNetwork === 'function') {
    e.reconnectMobileNetwork();
    e.showToast('正在尝试重新连接…');
  } else {
    window.MobileNet?.resume?.();
  }
  bumpUI();
}
function openEndpointManager() {
  eng()?.openCurrentAccountSettings?.(null);
  bumpUI();
}

function openBannerChat() {
  const b = uiStore.inAppBanner;
  clearInAppBanner();
  if (!b || !b.chatId) return;
  if (typeof window.__cfwOpenChatFromNotification === 'function') {
    window.__cfwOpenChatFromNotification(b.chatId);
  } else {
    eng()?.openChatSession?.(b.chatId);
  }
  bumpUI();
}

const chooserAvatars = [
  'assets/av-whale.jpg',
  'assets/av-hat.jpg',
  'assets/av-kite.jpg',
  'assets/av-scarf.jpg',
  'assets/av-hp.jpg',
  'assets/av-sprout.jpg'
];
const showAccountChooser = computed(() => {
  void uiStore.tick;
  return !!state.value.accountChooserOpen;
});
const launchAccounts = computed(() => {
  void uiStore.tick;
  const reg = eng()?.readAccountRegistry?.();
  return Array.isArray(reg?.accounts) ? reg.accounts.filter(a => a && a.id) : [];
});
const activeLaunchAccountId = computed(() => {
  void uiStore.tick;
  return eng()?.activeAccountId || 'default';
});
function onPickLaunchAccount(id) {
  eng()?.selectLaunchAccount?.(id);
  bumpUI();
}
function onChooserImportBackup() {
  eng()?.dismissAccountChooser?.();
  eng()?.openLocalBackup?.();
  bumpUI();
}
function onChooserCreateAccount() {
  eng()?.dismissAccountChooser?.();
  eng()?.createMobileAccount?.();
  bumpUI();
}
</script>
