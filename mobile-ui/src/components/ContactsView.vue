<template>
  <div id="view-contacts" class="view active" data-view="contacts">
    <!-- 手机端（<780px）独立联系人档案子页：干净顶栏 + 档案卡，绝不把详情塞在列表底下 -->
    <div v-if="!isSplit && mobileDetailOpen && selected" class="cfw-page-inner cfw-anim-slide" id="contactDetailAnchor">
      <div class="cfw-subpage-bar">
        <button class="cfw-back-btn" type="button" data-action="contacts-back" @click="mobileDetailOpen = false">
          <ChevronLeft :size="22" :stroke-width="2.2" /> 通讯录
        </button>
        <strong class="cfw-ellipsis">联系人档案</strong>
        <button
          class="cfw-icon-btn"
          style="width:36px;height:36px"
          type="button"
          data-action="open-contact-more"
          :data-contact-id="selected.id"
          aria-label="更多操作"
          @click="openContactMore(selected.id)"
        >
          <MoreHorizontal :size="20" />
        </button>
      </div>
      <ContactDetailContent :contact="selected" />
    </div>

    <!-- 通讯录列表（手机端全屏列表；平板 >=780px 左列表 + 右详情双栏） -->
    <div v-else class="cfw-page-inner">
      <div class="cfw-tg-search-wrap" style="border-radius:14px;border:0.5px solid var(--tg-sep);margin-bottom:12px">
        <button class="cfw-search-pill" type="button" data-action="open-search" @click="openSearch">
          <Search :size="15" /> 搜索{{ isLocal ? '本地联系人' : '当前服务器成员' }}
        </button>
        <button class="cfw-icon-btn accent-ghost" type="button" data-action="create-group" aria-label="创建群聊" title="创建群聊" @click="openCreateGroup">
          <Users :size="19" :stroke-width="1.9" />
        </button>
        <button class="cfw-icon-btn accent-ghost" type="button" data-action="add-contact" aria-label="添加联系人" title="添加联系人" @click="openAdd">
          <UserPlus :size="20" :stroke-width="1.9" />
        </button>
      </div>

      <div class="cfw-segmented">
        <button
          v-for="tab in filterTabs"
          :key="tab.key"
          class="cfw-seg-btn"
          :class="{ active: state.contactFilter === tab.key }"
          type="button"
          :data-contact-filter="tab.key"
          @click="setFilter(tab.key)"
        >
          {{ tab.label }}
        </button>
      </div>

      <div v-if="filteredList.length" class="cfw-contacts-grid" :class="{ 'has-detail': isSplit && !!selected }">
        <div class="cfw-inset-list">
          <button
            v-for="f in filteredList"
            :key="f.id"
            class="cfw-list-row contact-card"
            :class="{ selected: isSplit && selected && selected.id === f.id }"
            type="button"
            :data-contact="f.id"
            @click="selectContact(f.id)"
          >
            <div class="cfw-avatar" :style="f.whale ? {} : { background: avatarGradient(f.id) }">
              <img v-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <div class="cfw-row-main">
              <div class="cfw-row-top">
                <span class="cfw-row-title-wrap">
                  <span class="cfw-row-title cfw-ellipsis">{{ displayName(f) }}</span>
                  <span v-if="f.selfDevice" class="cfw-pill-tag">自有设备</span>
                </span>
                <ChevronRight :size="16" style="color:var(--tg-muted);flex:none" />
              </div>
              <div class="cfw-row-sub">
                <span style="display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  <span class="cfw-status-dot" :class="{ online: f.online }"></span>
                  {{ f.group ? (f.members?.length || 0) + 1 + ' 人' : (f.online ? (f.mode || '在线') : '离线') }}
                  <template v-if="f.sign"> · {{ f.sign }}</template>
                </span>
              </div>
            </div>
          </button>
        </div>

        <!-- 平板右栏详情 -->
        <div v-if="isSplit && selected" id="contactDetailAnchor" class="cfw-contacts-detail">
          <ContactDetailContent :contact="selected" />
        </div>
      </div>

      <div v-else class="cfw-empty-state qq-empty">
        <div class="cfw-empty-medallion">
          <span class="cfw-empty-ripple r1" aria-hidden="true"></span>
          <span class="cfw-empty-ripple r2" aria-hidden="true"></span>
          <img src="assets/empty-ocean-whale.jpg" alt="泡泡鲸" />
        </div>
        <p>{{ emptyMsg }}</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, watchEffect } from 'vue';
import { ChevronLeft, ChevronRight, MoreHorizontal, Search, UserPlus, Users } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, openUiModal, uiStore } from '../store';
import ContactDetailContent from './ContactDetailContent.vue';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isSplit = computed(() => uiStore.width >= 780);
const mobileDetailOpen = ref(false);

const people = computed(() => (state.value.friends || []).filter(f => !f.group));
const groups = computed(() => (state.value.friends || []).filter(f => f.group));

const filterTabs = computed(() => [
  { key: 'all', label: `全部 ${(state.value.friends || []).length}` },
  { key: 'friends', label: `好友 ${people.value.length}` },
  { key: 'groups', label: `群聊 ${groups.value.length}` }
]);

const filteredList = computed(() => {
  if (state.value.contactFilter === 'friends') return people.value;
  if (state.value.contactFilter === 'groups') return groups.value;
  return state.value.friends || [];
});

const selected = computed(() => {
  void uiStore.tick;
  const list = filteredList.value;
  const exact = list.find(f => f.id === state.value.contactId) || null;
  if (exact) return { ...exact };
  // 平板双栏默认选中首项；手机窄屏绝不擅自自动选中撑爆列表
  if (isSplit.value && list[0]) return { ...list[0] };
  return null;
});

watch(() => state.value.activeWsId, () => {
  mobileDetailOpen.value = false;
});

watchEffect(() => {
  if (mobileDetailOpen.value && !selected.value) {
    mobileDetailOpen.value = false;
  }
  const raw = eng()?.state;
  if (raw && isSplit.value) {
    const nextId = selected.value ? selected.value.id : null;
    if (raw.contactId !== nextId) raw.contactId = nextId;
  }
});

const emptyMsg = computed(() => {
  if (state.value.contactFilter === 'groups') return '暂无群聊';
  return isLocal.value
    ? '本地账户暂无好友 · 从云端好友资料页点「加入本地账户」即可直连'
    : '暂无联系人 · 点击上方「＋」搜索或自举添加';
});

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function setFilter(k) { eng().state.contactFilter = k; bumpUI(); }
function selectContact(id) {
  eng().state.contactId = id;
  if (!isSplit.value) mobileDetailOpen.value = true;
  bumpUI();
}
function openContactMore(id) { openUiModal('contact-more', { contactId: id }); }
function openSearch() { eng()?.openSearch(); }
function openAdd() { eng()?.openAddContact(); }
function openCreateGroup() { eng()?.openCreateGroup(); }
</script>
