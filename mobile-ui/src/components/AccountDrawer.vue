<template>
  <div v-if="uiStore.panelOpen" class="cfw-backdrop left" @click.self="close">
    <aside class="cfw-drawer" role="dialog" aria-modal="true">
      <div style="display:flex;align-items:center;justify-content:space-between">
        <span style="font-size:12px;font-weight:700;color:var(--cfw-muted)">当前账号（点击进设置）</span>
        <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close">
          <X :size="15" />
        </button>
      </div>

      <button
        class="cfw-card"
        style="display:flex;align-items:center;gap:11px;text-align:left;cursor:pointer;border:1.5px solid var(--f7-theme-color);width:100%"
        type="button"
        data-action="open-cur-acct-settings"
        @click="openCurSettings"
      >
        <div class="cfw-avatar" :class="{ 'local-av': curWs.kind === 'local' }">
          <img v-if="curWs.kind === 'local'" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
          <span v-else>{{ initialOf(curName) }}</span>
        </div>
        <div class="cfw-head-meta" style="flex:1">
          <strong>{{ curName }}</strong>
          <small>{{ curSub }}</small>
        </div>
        <ChevronRight :size="16" style="color:var(--cfw-muted)" />
      </button>

      <div class="cfw-section-title" style="margin:6px 2px 0">其它账号（点击快速切换）</div>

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
          <div class="cfw-avatar sm" :class="{ 'local-av': w.kind === 'local' }">
            <img v-if="w.kind === 'local'" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
            <span v-else>{{ initialOf(wsName(w)) }}</span>
          </div>
          <div class="cfw-head-meta" style="flex:1">
            <strong style="font-size:14px">{{ wsName(w) }}</strong>
            <small>{{ wsSub(w) }}</small>
          </div>
          <span v-if="wsUnread(w)" class="cfw-unread-pill">{{ wsUnread(w) > 99 ? '99+' : wsUnread(w) }}</span>
        </button>

        <div v-if="!otherWorkspaces.length" style="text-align:center;color:var(--cfw-muted);font-size:12.5px;padding:16px">
          暂无其它云端账号
        </div>

        <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings">
          <Server :size="15" /> 接入新服务器注册云端账号
        </button>
      </div>

      <div style="border-top:0.5px solid var(--cfw-border);padding-top:10px;display:flex;flex-direction:column;gap:8px">
        <button class="cfw-btn full" type="button" data-action="toggle-theme" @click="toggleTheme">
          <Sun v-if="uiStore.theme === 'deep'" :size="15" />
          <Moon v-else :size="15" />
          {{ uiStore.theme === 'deep' ? '切换为纸白 · 日间主题' : '切换为深海 · 夜航主题' }}
        </button>
      </div>
    </aside>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { ChevronRight, Moon, Server, Sun, X } from 'lucide-vue-next';
import { closeUiModal, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const wss = computed(() => { uiStore.tick; return eng()?.ensureMobileWorkspaces() || { local: { id: 'local', kind: 'local' } }; });
const curWs = computed(() => wss.value[state.value.activeWsId] || wss.value.local);
const otherWorkspaces = computed(() => Object.values(wss.value).filter(w => w.id !== state.value.activeWsId));

const curName = computed(() => wsName(curWs.value));
const curSub = computed(() => curWs.value.kind === 'local'
  ? '当前本地账号 · 点击进入设置'
  : `${eng()?.friendlyServerLabel(curWs.value.serverUrl)} · 点击进入设置`);

function wsName(w) {
  if (w.kind === 'local') return state.value.me.localNick || state.value.me.name || '我的本地账户';
  return w.cloudNick || eng()?.friendlyServerLabel(w.serverUrl) || '云端账户';
}
function wsSub(w) {
  if (w.kind === 'local') return '本地账户 · 仅 P2P 直连 · 全机文件';
  return `${eng()?.friendlyServerLabel(w.serverUrl)} · 仅中继 · 点击切换`;
}
function wsUnread(w) {
  return Object.values(w.sessions || {}).reduce((sum, s) => sum + (Number(s?.unread) || 0), 0);
}
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function close() { closeUiModal(); }
function openCurSettings() { uiStore.panelOpen = false; eng()?.openCurrentAccountSettings(); }
function switchWs(id) { closeUiModal(); eng()?.switchMobileWorkspace(id); }
function openSettings() { uiStore.panelOpen = false; eng()?.openSettings(); }
function toggleTheme() {
  eng()?.applyMobileTheme(uiStore.theme === 'deep' ? 'paper' : 'deep');
  closeUiModal();
}
</script>
