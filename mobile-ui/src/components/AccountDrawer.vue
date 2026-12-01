<template>
  <Transition name="drawer">
    <div v-if="uiStore.panelOpen" class="cfw-backdrop left" @click.self="close">
      <aside class="cfw-drawer" role="dialog" aria-modal="true" aria-label="账户与工作区侧边栏">
        <!-- 1. 顶部栏：标题 + 原地切换主题图标 + 关闭 -->
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <span style="font-size:12.5px;font-weight:700;color:var(--tg-muted)">{{ uiLang === 'en' ? 'Workspaces & Account' : '工作区与账号' }}</span>
          <div style="display:flex;align-items:center;gap:2px">
            <button
              class="cfw-icon-btn"
              style="width:34px;height:34px"
              type="button"
              data-action="toggle-theme-inline"
              :aria-label="isDark ? '切换为浅海白昼' : '切换为深海夜航'"
              :title="isDark ? '切换为浅海 · 白昼' : '切换为深海 · 夜航'"
              @click="toggleThemeInline"
            >
              <Sun v-if="isDark" :size="18" />
              <Moon v-else :size="18" />
            </button>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭侧边栏" @click="close">
              <X :size="18" />
            </button>
          </div>
        </div>

        <!-- 2. 当前账号卡片（点击进入云服专属详情或本地身份卡） -->
        <button
          class="cfw-card"
          style="display:flex;align-items:center;gap:11px;text-align:left;cursor:pointer;border:1.5px solid var(--tg-accent);width:100%"
          type="button"
          data-action="open-cur-acct-settings"
          @click="openCurSettings"
        >
          <div
            class="cfw-avatar"
            :class="{ 'local-av': curWs.kind === 'local' }"
            :style="(curAvatar || curWs.kind === 'local') ? {} : { background: avatarGradient(curWs.id) }"
          >
            <img v-if="curAvatar" :src="curAvatar" alt="自定义头像" />
            <img v-else-if="curWs.kind === 'local'" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
            <span v-else>{{ initialOf(curName) }}</span>
          </div>
          <div class="cfw-head-meta" style="flex:1">
            <strong>{{ curName }}</strong>
            <small>{{ curSub }}</small>
            <small v-if="curMeta" style="font-family:monospace;opacity:0.8;margin-top:1px">{{ curMeta }}</small>
          </div>
          <ChevronRight :size="16" style="color:var(--tg-muted)" />
        </button>

        <!-- 3. 工作区切换列表 + 增加云服务器 -->
        <div class="cfw-section-title" style="margin:6px 2px 0">切换工作区</div>

        <div style="flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px;min-height:0">
          <button
            v-for="w in otherWorkspaces"
            :key="w.id"
            class="cfw-card"
            style="padding:11px 12px;display:flex;align-items:center;gap:10px;text-align:left;cursor:pointer;width:100%"
            type="button"
            data-action="switch-ws"
            :data-ws-id="w.id"
            @click="switchWs(w.id)"
          >
            <div
              class="cfw-avatar sm"
              :class="{ 'local-av': w.kind === 'local' }"
              :style="(w.space?.avatarImg || w.kind === 'local') ? {} : { background: avatarGradient(w.id) }"
            >
              <img v-if="w.space?.avatarImg" :src="w.space.avatarImg" alt="工作区头像" />
              <img v-else-if="w.kind === 'local'" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(wsName(w)) }}</span>
            </div>
            <div class="cfw-head-meta" style="flex:1">
              <strong style="font-size:14px">{{ wsName(w) }}</strong>
              <small>{{ wsSub(w) }}</small>
            </div>
            <span v-if="wsUnread(w)" class="cfw-unread-pill">{{ wsUnread(w) > 99 ? '99+' : wsUnread(w) }}</span>
          </button>

          <button class="cfw-btn primary full" type="button" data-action="open-cloud-join" @click="openCloudJoin">
            <Plus :size="15" /> {{ uiLang === 'en' ? 'Add Cloud Server' : '增加云服务器' }}
          </button>

          <!-- 二维码名片 & 扫码/粘贴邀请链接快捷入口 -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:4px">
            <button class="cfw-btn sm" type="button" data-action="open-qr-share" @click="openQrCard">
              <QrCode :size="14" /> {{ uiLang === 'en' ? 'My QR Card' : '我的二维码名片' }}
            </button>
            <button class="cfw-btn sm" type="button" data-action="open-qr-import" @click="openQrImport">
              <ScanLine :size="14" /> {{ uiLang === 'en' ? 'Scan / Paste' : '扫码 / 粘贴链接' }}
            </button>
          </div>
        </div>

        <!-- 4. 底部语言快速切换 + 设置中心 -->
        <div style="border-top:0.5px solid var(--tg-sep);padding-top:10px;display:flex;flex-direction:column;gap:8px">
          <div class="lang-seg compact" role="radiogroup" aria-label="界面语言">
            <button class="lang-seg-btn" :class="{ active: uiLang === 'zh-CN' }" type="button" data-action="set-lang" data-lang="zh-CN" @click="setLang('zh-CN')">中文</button>
            <button class="lang-seg-btn" :class="{ active: uiLang === 'en' }" type="button" data-action="set-lang" data-lang="en" @click="setLang('en')">English</button>
          </div>
          <button
            class="cfw-list-row cfw-card"
            style="padding:11px 13px;width:100%"
            type="button"
            data-action="open-settings"
            @click="openSettingsHub"
          >
            <Settings :size="18" style="color:var(--tg-accent-ink);flex:none" />
            <span class="cfw-row-main" style="font-size:14px;font-weight:600">{{ i18nT('nav.settings') === 'Settings' ? 'Settings' : '设置中心' }}</span>
            <ChevronRight :size="16" style="color:var(--tg-muted)" />
          </button>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<script setup>
import { computed } from 'vue';
import { ChevronRight, Moon, Plus, QrCode, ScanLine, Settings, Sun, X } from 'lucide-vue-next';
import { avatarGradient, bumpUI, closeUiModal, eng, uiStore } from '../store';

const isDark = computed(() => uiStore.theme === 'deep' || uiStore.theme === 'graphite');
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const uiLang = computed(() => { void uiStore.tick; return state.value.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN'; });
function i18nT(key, params = {}) { return window.CFWi18n?.t ? window.CFWi18n.t(key, params, uiLang.value) : key; }
const wss = computed(() => { void uiStore.tick; return eng()?.ensureMobileWorkspaces() || { local: { id: 'local', kind: 'local' } }; });
const curWs = computed(() => wss.value[state.value.activeWsId] || wss.value.local);
const curAvatar = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileWorkspaceAvatar?.() || curWs.value?.space?.avatarImg || '';
});
const otherWorkspaces = computed(() => Object.values(wss.value).filter(w => w.id !== state.value.activeWsId));

const curName = computed(() => wsName(curWs.value));
const curSub = computed(() => curWs.value.kind === 'local'
  ? '本地账号 · 仅 P2P 直连'
  : `${eng()?.friendlyServerLabel(curWs.value.serverUrl)} · 点击管理`);

const curMeta = computed(() => {
  if (curWs.value.kind === 'cloud' && state.value.me?.code) {
    return `${i18nT('term.accountAddr')} ${eng()?.displayRouteId(state.value.me.code) || state.value.me.code}`;
  }
  const fp = state.value.me?.fp;
  return fp ? `${uiLang.value === 'en' ? 'Fingerprint' : '指纹'} ${String(fp).slice(0, 14)}…` : '';
});

function wsName(w) {
  if (w.kind === 'local') return state.value.me.localNick || state.value.me.name || '我的本地账户';
  return w.cloudNick || eng()?.friendlyServerLabel(w.serverUrl) || '云端账户';
}
function wsSub(w) {
  if (w.kind === 'local') return '仅 P2P 直连 · 全机文件';
  return `${eng()?.friendlyServerLabel(w.serverUrl)} · 仅中继`;
}
function wsUnread(w) {
  return Object.values(w.sessions || {}).reduce((sum, s) => sum + (Number(s?.unread) || 0), 0);
}
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function close() { closeUiModal(); }
function openCurSettings() { uiStore.panelOpen = false; eng()?.openCurrentAccountSettings('drawer'); }
function switchWs(id) { closeUiModal(); eng()?.switchMobileWorkspace(id); }
function openCloudJoin() { uiStore.panelOpen = false; eng()?.openCloudJoin('', 'drawer'); }
function openSettingsHub() { uiStore.panelOpen = false; eng()?.openSettings(); }
function openQrCard() { uiStore.panelOpen = false; eng()?.openQrShareModal?.('friend'); }
function openQrImport() { uiStore.panelOpen = false; eng()?.openQrImportModal?.(); }
function setLang(l) { eng()?.setMobileLang?.(l); bumpUI(); }
function toggleThemeInline() {
  eng()?.applyMobileTheme(isDark.value ? 'paper' : 'deep');
}
</script>
