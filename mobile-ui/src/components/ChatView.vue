<template>
  <div id="view-chat" class="view active" data-view="chat" style="height:100%;display:flex;flex-direction:column">
    <!-- 平板 >=820px 全屏双栏（左栏自含 54px 账号顶栏 + 会话列表 + 独立底栏，右栏 54px 聊天顶栏完美齐平） -->
    <div v-if="isTabletSplit" class="chat-split cfw-tablet-split">
      <div class="chat-split-list cfw-tablet-left">
        <TopBar
          :tablet="true"
          :is-local="isLocal"
          :is-auth="true"
          :account-title="accountTitle"
          :account-initial="accountInitial"
          :status-subtitle="statusSubtitle"
          :status-class="statusClass"
        />

        <div class="cfw-tablet-left-scroll">
          <ChatSessionList />
        </div>

        <BottomTabBar
          active-page="chat"
          :total-unread="totalUnread"
          :compact="true"
        />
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
            <p class="cfw-empty-pill">{{ t('chat.noActiveChat') }}</p>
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
import { eng, t, uiStore } from '../store';
import TopBar from './TopBar.vue';
import BottomTabBar from './BottomTabBar.vue';
import ChatSessionList from './ChatSessionList.vue';
import ChatDetailPane from './ChatDetailPane.vue';

defineProps({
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
</script>
