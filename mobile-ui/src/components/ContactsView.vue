<template>
  <div id="view-contacts" class="view active" data-view="contacts">
    <div class="cfw-page-inner">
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

      <div v-if="filteredList.length" class="cfw-contacts-grid" :class="{ 'has-detail': !!selected }">
        <div class="cfw-inset-list">
          <button
            v-for="f in filteredList"
            :key="f.id"
            class="cfw-list-row contact-card"
            :class="{ selected: selected && selected.id === f.id }"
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

        <div v-if="selected" id="contactDetailAnchor" class="cfw-contacts-detail">
          <div class="cfw-section-title">联系人档案</div>
          <article class="cfw-card detail-card">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
              <div class="cfw-avatar lg" :style="selected.whale ? {} : { background: avatarGradient(selected.id) }">
                <img v-if="selected.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
                <span v-else>{{ initialOf(displayName(selected)) }}</span>
              </div>
              <div style="min-width:0;flex:1">
                <h2 class="cfw-ellipsis" style="margin:0;font-size:18px;font-weight:800">{{ displayName(selected) }}</h2>
                <p style="margin:3px 0 0;font-size:12.5px;color:var(--tg-muted);display:flex;align-items:center;gap:5px">
                  <span class="cfw-status-dot" :class="{ online: selected.online }"></span>
                  {{ selected.group ? '群聊 · ' + ((selected.members?.length || 0) + 1) + ' 人' : (selected.online ? selected.mode : '离线') }}
                </p>
              </div>
            </div>

            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px">
              <button class="cfw-btn primary sm" type="button" :data-chat="selected.id" @click="openChat(selected.id)">
                <MessageCircle :size="15" /> 发消息
              </button>
              <button v-if="!selected.group" class="cfw-btn sm" type="button" :data-space="selected.id" @click="openSpace(selected.id)">
                <Sparkles :size="15" /> 查看空间
              </button>
              <button class="cfw-btn sm" type="button" :data-file-session="selected.id" @click="openFiles(selected.id)">
                <FolderOpen :size="15" /> 会话文件
              </button>
              <button
                v-if="!selected.group && !isLocal && selected.fp && alreadyLocal(selected)"
                class="cfw-btn success sm"
                type="button"
                data-action="open-in-local"
                :data-fp="selected.fp"
                @click="openInLocal(selected.fp)"
              >
                <ShieldCheck :size="15" /> 已在本地 · 去直连
              </button>
              <button
                v-else-if="!selected.group && !isLocal && selected.fp"
                class="cfw-btn sm"
                type="button"
                data-action="promote-to-local"
                :data-fp="selected.fp"
                @click="promote(selected.fp)"
              >
                <UserPlus :size="15" /> 加入本地账户
              </button>
              <button
                v-if="!selected.group"
                class="cfw-btn sm"
                type="button"
                data-action="refresh-contact"
                :data-contact-id="selected.id"
                @click="refreshContact(selected.id)"
              >
                <RefreshCw :size="14" /> {{ isLocal ? '重连 P2P' : '刷新路由' }}
              </button>
              <button
                class="cfw-btn danger sm"
                type="button"
                data-action="remove-contact"
                :data-contact-id="selected.id"
                @click="removeContact(selected.id)"
              >
                <Trash2 :size="14" /> 移除联系人
              </button>
            </div>

            <template v-if="selected.group">
              <div class="cfw-section-title" style="margin-top:4px">群成员</div>
              <div class="cfw-info-list">
                <div v-for="m in (selected.members || [])" :key="m" class="cfw-info-row">
                  <span>{{ m }}</span><span>群成员</span>
                </div>
              </div>
            </template>

            <template v-else>
              <div class="cfw-section-title" style="margin-top:4px">本地身份层</div>
              <div class="cfw-info-list">
                <div class="cfw-info-row">
                  <span>本地自称</span>
                  <span>{{ localNickText(selected) }}</span>
                </div>
                <div class="cfw-info-row">
                  <span>本地指纹（fp）</span>
                  <button
                    type="button"
                    style="border:0;background:transparent;padding:0;font-family:monospace;font-size:12px;color:var(--tg-accent-ink);cursor:pointer;text-align:right;word-break:break-all"
                    data-action="copy-fp"
                    :data-fp="selected.fp || ''"
                    title="点击复制指纹"
                    @click="copyFp(selected.fp)"
                  >
                    {{ selected.fp || '未交换' }}
                  </button>
                </div>
              </div>

              <div class="cfw-section-title">云端绑定层</div>
              <div class="cfw-info-list">
                <div class="cfw-info-row">
                  <span>云端昵称</span>
                  <span>{{ selected.cloudNick || selected.name }}</span>
                </div>
                <div class="cfw-info-row">
                  <span>所属服务器</span>
                  <span>{{ serverLabel(selected) }}</span>
                </div>
                <div class="cfw-info-row">
                  <span>在线状态</span>
                  <span>{{ selected.online ? selected.mode : '离线' }}</span>
                </div>
              </div>

              <div class="cfw-section-title">空间动态</div>
              <div v-if="(selected.space?.posts || []).length" style="display:flex;flex-direction:column;gap:8px">
                <div v-for="(p, i) in selected.space.posts" :key="i" style="padding:10px 12px;border-radius:12px;background:var(--tg-surface-soft);font-size:13.5px;white-space:pre-wrap;word-break:break-word">
                  <div>{{ p.text }}</div>
                  <small style="color:var(--tg-muted);font-size:11px">{{ p.t }}</small>
                </div>
              </div>
              <div v-else style="text-align:center;padding:12px;color:var(--tg-muted);font-size:12.5px">还没有动态</div>
            </template>
          </article>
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
import { computed, nextTick, watchEffect } from 'vue';
import { ChevronRight, FolderOpen, MessageCircle, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, UserPlus, Users } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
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
  const hit = list.find(f => f.id === state.value.contactId) || list[0] || null;
  return hit ? { ...hit } : null;
});

watchEffect(() => {
  const raw = eng()?.state;
  if (!raw) return;
  const nextId = selected.value ? selected.value.id : null;
  if (raw.contactId !== nextId) raw.contactId = nextId;
});

const emptyMsg = computed(() => {
  if (state.value.contactFilter === 'groups') return '暂无群聊';
  return isLocal.value
    ? '本地账户暂无好友 · 从云端好友资料页点「加入本地账户」即可直连'
    : '暂无联系人 · 点击上方「＋」搜索或自举添加';
});

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function alreadyLocal(f) {
  const wss = eng()?.ensureMobileWorkspaces();
  return !!(wss?.local?.friends && f.fp && wss.local.friends.some(x => x && x.fp === f.fp));
}
function localNickText(f) {
  if (f.localExchanged && f.localNick) return `${f.localNick} · 已交换`;
  return isLocal.value ? `${f.localNick || f.name} · 等待交换` : '未交换（加入本地账户后交换）';
}
function serverLabel(f) {
  const e = eng();
  if (!e) return '';
  return f.serverUrl ? e.friendlyServerLabel(f.serverUrl) : (isLocal.value ? '仅本地直连' : e.friendlyServerLabel(e.getApi()));
}
function setFilter(k) { eng().state.contactFilter = k; bumpUI(); }
function selectContact(id) {
  eng().state.contactId = id;
  bumpUI();
  nextTick(() => document.getElementById('contactDetailAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
}
function openSearch() { eng()?.openSearch(); }
function openAdd() { eng()?.openAddContact(); }
function openCreateGroup() { eng()?.openCreateGroup(); }
function openChat(id) { eng()?.openChatSession(id); }
function openSpace(id) {
  eng().state.spaceId = id;
  const f = (eng().state.friends || []).find(x => x.id === id);
  if (f?.real && f.fp && window.MobileNet) window.MobileNet.sendTo(f.fp, { t: 'space-req' }).catch(() => {});
  eng()?.setPage('space');
}
function openFiles(id) { eng().state.fileFilter = id; eng()?.setPage('files'); }
function promote(fp) { eng()?.promoteMobileFriendToLocal(fp); }
function openInLocal(fp) { eng()?.openPromotedFriendInLocal(fp); }
function refreshContact(id) { eng()?.refreshMobileContact(id); }
function removeContact(id) { eng()?.removeMobileContact(id); }
function copyFp(fp) {
  if (!fp) return;
  navigator.clipboard?.writeText?.(fp).catch(() => {});
  eng()?.showToast('已复制本地指纹');
}
</script>
