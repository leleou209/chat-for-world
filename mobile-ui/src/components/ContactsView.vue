<template>
  <div id="view-contacts" class="view active" data-view="contacts">
    <!-- 手机端（<780px）独立联系人档案子页：干净顶栏 + 档案卡，绝不把详情塞在列表底下 -->
    <div v-if="!isSplit && mobileDetailOpen && selected" class="cfw-page-inner cfw-anim-slide" id="contactDetailAnchor">
      <div class="cfw-subpage-bar">
        <button class="cfw-back-btn" type="button" data-action="contacts-back" @click="mobileDetailOpen = false">
          <ChevronLeft :size="22" :stroke-width="2.2" /> {{ t('nav.contacts') }}
        </button>
        <strong class="cfw-ellipsis">{{ tr('联系人档案', 'Contact Profile') }}</strong>
        <button
          class="cfw-icon-btn"
          style="width:36px;height:36px"
          type="button"
          data-action="open-contact-more"
          :data-contact-id="selected.id"
          :aria-label="tr('更多操作', 'More actions')"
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
          <Search :size="15" /> {{ isLocal ? tr('搜索本地联系人', 'Search local contacts') : t('contacts.search') }}
        </button>
        <button class="cfw-icon-btn accent-ghost" type="button" data-action="create-group" :aria-label="t('contacts.newGroup')" :title="t('contacts.newGroup')" @click="openCreateGroup">
          <Users :size="19" :stroke-width="1.9" />
        </button>
        <button
          class="cfw-icon-btn accent-ghost cfw-add-contact-btn"
          :class="{ 'is-bootstrapped': isBootstrapped }"
          type="button"
          data-action="add-contact"
          :aria-label="isBootstrapped ? tr('已公开可搜 · 点击管理', 'Discoverable · Tap to manage') : t('contacts.add')"
          :title="isBootstrapped ? tr('已公开可搜 · 点击管理', 'Discoverable · Tap to manage') : t('contacts.add')"
          @click="openAdd"
        >
          <template v-if="isBootstrapped">
            <span class="cfw-water-ripple r1" aria-hidden="true"></span>
            <span class="cfw-water-ripple r2" aria-hidden="true"></span>
            <span class="cfw-water-ripple r3" aria-hidden="true"></span>
            <svg class="cfw-boot-whale-svg" viewBox="0 0 36 36" fill="none" aria-hidden="true">
              <g class="cfw-whale-swim">
                <g class="cfw-whale-spout">
                  <path d="M14.6 11.4c-.2-2.8-2-4.6-4-4" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>
                  <path d="M14.6 11.4c.2-3 2.2-4.8 4.2-4.1" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>
                  <circle cx="9.4" cy="5.8" r="1.05" fill="#e0f2fe"/>
                  <circle cx="19.9" cy="5.6" r="0.95" fill="#e0f2fe"/>
                </g>
                <g class="cfw-whale-tail">
                  <path d="M22.6 19.8c2.8-.4 4.6-2.2 5.8-5.4 1.4-.4 2.8.4 3 2 .1 1.4-1.2 2.8-2.8 3.4 1.7.6 3 1.8 2.6 3.4-.6 1-2.2 1-3.6-.2-1.4-1.2-3-1-5-.8Z" fill="currentColor"/>
                </g>
                <g class="cfw-whale-body">
                  <path d="M5.5 21.2c0-6 5.1-9.4 11.3-9 4.8.3 7.6 3.4 8.2 7.4l-.4 3c-2.4 3-6.4 4.4-11 4.4-5.2 0-8.1-2.3-8.1-5.8Z" fill="currentColor"/>
                  <path d="M8.2 24c2.8 1.6 7.2 1.9 11.4.8" stroke="rgba(224,242,254,0.52)" stroke-width="1.35" stroke-linecap="round"/>
                  <path d="M6.4 22.4c1.6 1 3.8 1 5.4.2" stroke="rgba(15,23,42,0.42)" stroke-width="1.15" stroke-linecap="round"/>
                  <path d="M15.2 22.8c.8 2.2 3 2.8 4.2 1.5-1-.9-2.5-1.7-4.2-1.5Z" fill="rgba(15,23,42,0.22)"/>
                </g>
                <g class="cfw-whale-eye">
                  <circle cx="11.2" cy="18.8" r="1.65" fill="#0f172a"/>
                  <circle cx="11.75" cy="18.25" r="0.58" fill="#ffffff"/>
                </g>
              </g>
            </svg>
          </template>
          <UserPlus v-else :size="20" :stroke-width="1.9" />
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
            <div class="cfw-avatar" :style="((!f.group && f.space?.avatarImg) || f.whale) ? {} : { background: avatarGradient(f.id) }">
              <img v-if="!f.group && f.space?.avatarImg" :src="f.space.avatarImg" :alt="displayName(f)" />
              <img v-else-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <div class="cfw-row-main">
              <div class="cfw-row-top">
                <span class="cfw-row-title-wrap">
                  <span class="cfw-row-title cfw-ellipsis">{{ displayName(f) }}</span>
                  <span v-if="f.selfDevice" class="cfw-pill-tag">{{ tr('自有设备', 'My Device') }}</span>
                  <span v-if="!f.group && f.friendState === 'pending_ack'" class="cfw-pill-tag pending">{{ tr('待对方确认', 'Pending') }}</span>
                  <span v-else-if="!f.group && f.removedByPeer" class="cfw-pill-tag removed">{{ tr('已解除', 'Removed') }}</span>
                </span>
                <ChevronRight :size="16" style="color:var(--tg-muted);flex:none" />
              </div>
              <div class="cfw-row-sub">
                <span style="display:inline-flex;align-items:center;gap:5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                  <span class="cfw-status-dot" :class="{ online: f.online }"></span>
                  {{ f.group ? ((f.members?.length || 0) + 1) + tr(' 人', ' members') : (f.online ? (f.mode || t('common.online')) : t('common.offline')) }}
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
import { avatarGradient, bumpUI, eng, openUiModal, t, tr, uiStore } from '../store';
import ContactDetailContent from './ContactDetailContent.vue';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isBootstrapped = computed(() => !isLocal.value && !!state.value.me?.bootstrapped);
const isSplit = computed(() => uiStore.width >= 780);
const mobileDetailOpen = ref(false);

const people = computed(() => (state.value.friends || []).filter(f => !f.group));
const groups = computed(() => (state.value.friends || []).filter(f => f.group));

const filterTabs = computed(() => [
  { key: 'all', label: `${t('contacts.all')} ${(state.value.friends || []).length}` },
  { key: 'friends', label: `${t('contacts.friends')} ${people.value.length}` },
  { key: 'groups', label: `${t('contacts.groups')} ${groups.value.length}` }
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
  if (state.value.contactFilter === 'groups') return tr('暂无群聊', 'No groups yet');
  return isLocal.value
    ? tr('本地账户暂无好友 · 从云端好友资料页点「加为直连好友」即可直连', 'No local friends yet · Open a cloud friend profile and tap "Add as Direct Friend"')
    : t('contacts.empty');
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
