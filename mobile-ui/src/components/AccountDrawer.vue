<template>
  <Transition name="drawer">
    <div v-if="uiStore.panelOpen" class="cfw-backdrop left" @click.self="close">
      <aside class="cfw-drawer" role="dialog" aria-modal="true" aria-label="账户与工作区侧边栏">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span style="font-size:12px;font-weight:700;color:var(--tg-muted)">当前账号</span>
          <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭侧边栏" @click="close">
            <X :size="18" />
          </button>
        </div>

        <button
          class="cfw-card"
          style="display:flex;align-items:center;gap:11px;text-align:left;cursor:pointer;border:1.5px solid var(--tg-accent);width:100%"
          type="button"
          data-action="open-cur-acct-settings"
          @click="openCurSettings"
        >
          <div class="cfw-avatar" :class="{ 'local-av': curWs.kind === 'local' }" :style="curWs.kind === 'local' ? {} : { background: avatarGradient(curWs.id) }">
            <img v-if="curWs.kind === 'local'" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
            <span v-else>{{ initialOf(curName) }}</span>
          </div>
          <div class="cfw-head-meta" style="flex:1">
            <strong>{{ curName }}</strong>
            <small>{{ curSub }}</small>
          </div>
          <ChevronRight :size="16" style="color:var(--tg-muted)" />
        </button>

        <div class="cfw-section-title" style="margin:6px 2px 0">切换账号</div>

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
            <div class="cfw-avatar sm" :class="{ 'local-av': w.kind === 'local' }" :style="w.kind === 'local' ? {} : { background: avatarGradient(w.id) }">
              <img v-if="w.kind === 'local'" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
              <span v-else>{{ initialOf(wsName(w)) }}</span>
            </div>
            <div class="cfw-head-meta" style="flex:1">
              <strong style="font-size:14px">{{ wsName(w) }}</strong>
              <small>{{ wsSub(w) }}</small>
            </div>
            <span v-if="wsUnread(w)" class="cfw-unread-pill">{{ wsUnread(w) > 99 ? '99+' : wsUnread(w) }}</span>
          </button>

          <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings">
            <Server :size="15" /> 接入新云服务器
          </button>

          <!-- Telegram 风格实用快捷中枢 -->
          <div class="cfw-section-title" style="margin:10px 2px 2px">工具与安全</div>
          <div class="cfw-inset-list">
            <button class="cfw-list-row" style="padding:11px 12px" type="button" @click="openBackup">
              <HardDriveDownload :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <span class="cfw-row-main" style="font-size:13.5px;font-weight:600">本地密码迁移包</span>
              <ChevronRight :size="15" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" style="padding:11px 12px" type="button" @click="openAcctSwitch">
              <Users :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <span class="cfw-row-main" style="font-size:13.5px;font-weight:600">本机多账户隔离</span>
              <ChevronRight :size="15" style="color:var(--tg-muted)" />
            </button>
            <button v-if="curWs.kind === 'cloud'" class="cfw-list-row" style="padding:11px 12px" type="button" @click="openDiag">
              <Activity :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <span class="cfw-row-main" style="font-size:13.5px;font-weight:600">连接诊断</span>
              <ChevronRight :size="15" style="color:var(--tg-muted)" />
            </button>
          </div>
        </div>

        <div style="border-top:0.5px solid var(--tg-sep);padding-top:10px">
          <button class="cfw-btn full" type="button" data-action="toggle-theme" @click="toggleTheme">
            <Sun v-if="uiStore.theme === 'deep'" :size="16" />
            <Moon v-else :size="16" />
            {{ uiStore.theme === 'deep' ? '切换为浅海 · 白昼' : '切换为深海 · 夜航' }}
          </button>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<script setup>
import { computed } from 'vue';
import { Activity, ChevronRight, HardDriveDownload, Moon, Server, Sun, Users, X } from 'lucide-vue-next';
import { avatarGradient, closeUiModal, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const wss = computed(() => { void uiStore.tick; return eng()?.ensureMobileWorkspaces() || { local: { id: 'local', kind: 'local' } }; });
const curWs = computed(() => wss.value[state.value.activeWsId] || wss.value.local);
const otherWorkspaces = computed(() => Object.values(wss.value).filter(w => w.id !== state.value.activeWsId));

const curName = computed(() => wsName(curWs.value));
const curSub = computed(() => curWs.value.kind === 'local'
  ? '本地账号 · 仅 P2P 直连'
  : `${eng()?.friendlyServerLabel(curWs.value.serverUrl)} · 账号设置`);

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
function openCurSettings() { uiStore.panelOpen = false; eng()?.openCurrentAccountSettings(); }
function switchWs(id) { closeUiModal(); eng()?.switchMobileWorkspace(id); }
function openSettings() { uiStore.panelOpen = false; eng()?.openSettings(); }
function openBackup() { uiStore.panelOpen = false; eng()?.openLocalBackup(); }
function openAcctSwitch() { uiStore.panelOpen = false; eng()?.openAccountSwitch(); }
function openDiag() { uiStore.panelOpen = false; eng()?.openDiagnostics(); }
function toggleTheme() {
  eng()?.applyMobileTheme(uiStore.theme === 'deep' ? 'paper' : 'deep');
  closeUiModal();
}
</script>
