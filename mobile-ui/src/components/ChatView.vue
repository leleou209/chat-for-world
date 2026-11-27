<template>
  <div id="view-chat" class="view active" data-view="chat" style="height:100%;display:flex;flex-direction:column">
    <!-- 平板 >=820px 全屏双栏（左栏自含 54px 账号顶栏 + 会话列表 + 独立底栏，右栏 54px 聊天顶栏完美齐平） -->
    <div v-if="isTabletSplit" class="chat-split cfw-tablet-split">
      <div class="chat-split-list cfw-tablet-left">
        <div class="cfw-tablet-left-head">
          <button id="accountButton" class="cfw-acct-btn account-button" type="button" aria-label="打开账户侧边栏" @click="openDrawer">
            <span id="accountAvatar" class="cfw-avatar sm" :class="{ 'local-av': isLocal }">
              <img v-if="isLocal" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ accountInitial }}</span>
            </span>
            <span class="cfw-head-meta">
              <strong id="accountName">{{ accountTitle }}</strong>
              <small id="serverStatusText">{{ statusSubtitle }}</small>
            </span>
          </button>
          <button id="serverStatus" class="cfw-gear-btn server-status" :class="statusClass" type="button" aria-label="全局设置" @click="openSettings">
            <span class="cfw-status-dot status-dot" :class="statusClass"></span>
            <Settings :size="17" />
          </button>
        </div>

        <div class="cfw-tablet-left-scroll">
          <ChatSessionList />
        </div>

        <nav class="cfw-tabbar bottom-nav" aria-label="主导航">
          <button class="cfw-tab-item nav-item active" type="button" data-nav="chat" @click="goPage('chat')">
            <MessageCircle :size="20" :stroke-width="2.2" /><span>聊天</span>
            <span v-if="totalUnread > 0" class="cfw-tab-badge nav-badge">{{ totalUnread > 99 ? '99+' : totalUnread }}</span>
          </button>
          <button class="cfw-tab-item nav-item" type="button" data-nav="contacts" @click="goPage('contacts')">
            <Users :size="20" :stroke-width="1.8" /><span>通讯录</span>
          </button>
          <button class="cfw-tab-item nav-item" type="button" data-nav="space" @click="goPage('space')">
            <Sparkles :size="20" :stroke-width="1.8" /><span>空间</span>
          </button>
          <button class="cfw-tab-item nav-item" type="button" data-nav="files" @click="goPage('files')">
            <Folder :size="20" :stroke-width="1.8" /><span>文件</span>
          </button>
        </nav>
      </div>

      <div class="chat-split-detail cfw-tablet-right">
        <ChatDetailPane v-if="activeFriend" :is-tablet="true" />
        <div v-else class="cfw-chat-wrap" style="align-items:center;justify-content:center">
          <div class="cfw-empty-state" style="position:relative;z-index:2">
            <div class="cfw-empty-medallion">
              <span class="cfw-empty-ripple r1" aria-hidden="true"></span>
              <span class="cfw-empty-ripple r2" aria-hidden="true"></span>
              <img src="assets/empty-ocean-whale.jpg" alt="泡泡鲸" />
            </div>
            <p class="cfw-empty-pill">从左侧选择一个会话开始端到端加密聊天</p>
          </div>
        </div>
      </div>
    </div>

    <!-- 手机端：零延迟瞬时挂载 + Telegram 推入动效 -->
    <ChatDetailPane v-else-if="activeFriend" key="detail" class="cfw-anim-slide" :is-tablet="false" />
    <ChatSessionList v-else key="list" class="cfw-anim-page" />
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Folder, MessageCircle, Settings, Sparkles, Users } from 'lucide-vue-next';
import { eng, uiStore } from '../store';
import ChatSessionList from './ChatSessionList.vue';
import ChatDetailPane from './ChatDetailPane.vue';

const props = defineProps({
  accountTitle: { type: String, default: '' },
  accountInitial: { type: String, default: '🐳' },
  statusSubtitle: { type: String, default: '' },
  statusClass: { type: String, default: '' },
  totalUnread: { type: Number, default: 0 }
});

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isTabletSplit = computed(() => uiStore.width >= 820);
const activeFriend = computed(() => (state.value.friends || []).find(f => f.id === state.value.chatId) || null);

function openDrawer() { eng()?.openAccountDrawer(); }
function openSettings() { eng()?.openSettings(); }
function goPage(p) { eng()?.setPage(p); }
</script>
