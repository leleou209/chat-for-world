<template>
  <div id="view-space" class="view active" data-view="space">
    <div class="cfw-page-inner">
      <!-- 浏览态：我的空间（绝不内嵌大表单或编辑器，三态严格独立弹窗） -->
      <template v-if="isMe">
        <article class="cfw-card detail-card cfw-space-hero-card" style="margin-bottom:12px">
          <div class="cfw-space-banner">
            <div class="cfw-space-banner-bg" aria-hidden="true"></div>
            <span class="cfw-space-banner-pill">{{ scopeTag }}</span>
          </div>
          <div class="cfw-space-hero-row">
            <div class="cfw-avatar lg local-av cfw-space-hero-av">
              <img :src="myAvatar || 'assets/mascot-whale-hero.jpg'" alt="头像" />
            </div>
            <div style="min-width:0;flex:1;padding-top:2px">
              <h2 class="cfw-ellipsis" style="margin:0;font-size:18px;font-weight:800">{{ state.me.name || tr('我', 'Me') }}</h2>
              <p class="cfw-ellipsis" style="margin:3px 0 0;font-size:13px;color:var(--tg-muted)">
                {{ state.me.sign || tr('写一句你的个性签名…', 'Write a short bio…') }}
              </p>
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex:none">
              <button
                class="cfw-icon-btn soft"
                style="width:36px;height:36px;border-radius:10px"
                type="button"
                data-action="open-space-profile"
                :aria-label="tr('编辑资料', 'Edit Profile')"
                :title="tr('编辑空间资料', 'Edit Space Profile')"
                @click="openProfileModal"
              >
                <Pencil :size="16" />
              </button>
              <button
                class="cfw-btn primary sm"
                style="border-radius:999px;padding:8px 13px"
                type="button"
                data-action="open-space-compose"
                @click="openComposeModal"
              >
                <Plus :size="15" /> {{ t('space.publish') }}
              </button>
            </div>
          </div>
        </article>

        <!-- 好友空间横向头像条（一键直达且不占纵向篇幅） -->
        <div v-if="people.length" class="cfw-space-friends-strip">
          <div class="cfw-section-title" style="margin:2px 4px 6px">{{ tr('好友空间', 'Friends’ Spaces') }}（{{ people.length }}）</div>
          <div class="cfw-scroll-strip" style="padding-bottom:4px">
            <button
              v-for="f in people"
              :key="f.id"
              class="cfw-friend-story-pill"
              type="button"
              :data-space="f.id"
              @click="openFriendSpace(f)"
            >
              <span class="cfw-story-ring" :class="{ online: f.online }">
                <span class="cfw-avatar sm" :style="(f.space?.avatarImg || f.whale) ? {} : { background: avatarGradient(f.id) }">
                  <img v-if="f.space?.avatarImg" :src="f.space.avatarImg" :alt="displayName(f)" />
                  <img v-else-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
                  <span v-else>{{ initialOf(displayName(f)) }}</span>
                </span>
              </span>
              <span class="cfw-story-name cfw-ellipsis">{{ displayName(f) }}</span>
            </button>
          </div>
        </div>

        <!-- 我的动态流 -->
        <div class="cfw-section-title">{{ tr('我的动态', 'My Posts') }}（{{ myPosts.length }}）</div>
        <div v-if="myPosts.length" style="display:flex;flex-direction:column;gap:10px">
          <article v-for="(p, idx) in myPosts" :key="p.id || idx" class="cfw-card space-post-card">
            <div style="font-size:14.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word">{{ p.text }}</div>
            <img
              v-if="p.thumb"
              class="space-post-img"
              :src="p.thumb"
              alt="动态配图"
              data-action="preview-image"
              style="margin-top:8px;max-width:100%;max-height:220px;border-radius:12px;object-fit:cover;cursor:zoom-in;display:block"
              @click="preview(p.thumb)"
            />
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:12px;color:var(--tg-muted)">
              <span>{{ p.t }}</span>
              <button
                class="cfw-icon-btn"
                style="width:32px;height:32px"
                type="button"
                data-action="open-post-more"
                :data-post-idx="idx"
                :aria-label="tr('动态操作', 'Post actions')"
                @click="openPostMore(idx, p)"
              >
                <MoreHorizontal :size="17" />
              </button>
            </div>
          </article>
        </div>
        <div v-else class="cfw-card" style="text-align:center;color:var(--tg-muted);font-size:13.5px;padding:28px 20px">
          <p style="margin:0 0 12px">{{ t('space.empty') }}</p>
          <button class="cfw-btn primary sm" type="button" data-action="open-space-compose" @click="openComposeModal">
            <Plus :size="14" /> {{ t('space.publish') }}
          </button>
        </div>
      </template>

      <!-- 好友空间视图（单海洋封面，隐藏我的封面与底部好友列表，根治双封面堆叠！） -->
      <template v-else-if="selectedFriend">
        <div class="cfw-subpage-bar">
          <button class="cfw-back-btn" type="button" data-space="me" @click="backToMe">
            <ChevronLeft :size="22" :stroke-width="2.2" /> {{ tr('返回我的空间', 'My Space') }}
          </button>
          <strong class="cfw-ellipsis">{{ tr(`${displayName(selectedFriend)} 的空间`, `${displayName(selectedFriend)}'s Space`) }}</strong>
          <button
            class="cfw-icon-btn"
            style="width:36px;height:36px"
            type="button"
            data-action="refresh-friend-space"
            :data-fp="selectedFriend.fp || ''"
            :aria-label="t('common.refresh')"
            :title="t('common.refresh')"
            @click="refreshFriend(selectedFriend.fp)"
          >
            <RefreshCw :size="17" />
          </button>
        </div>

        <article class="cfw-card detail-card cfw-space-hero-card cfw-anim-slide" style="margin-bottom:12px">
          <div class="cfw-space-banner">
            <div class="cfw-space-banner-bg" aria-hidden="true"></div>
            <span class="cfw-space-banner-pill">{{ tr('只读 · 加密通道', 'Read-only · E2E') }}</span>
          </div>
          <div class="cfw-space-hero-row">
            <div class="cfw-avatar lg cfw-space-hero-av" :style="(selectedFriend.space?.avatarImg || selectedFriend.whale) ? {} : { background: avatarGradient(selectedFriend.id) }">
              <img v-if="selectedFriend.space?.avatarImg" :src="selectedFriend.space.avatarImg" :alt="displayName(selectedFriend)" />
              <img v-else-if="selectedFriend.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(selectedFriend)) }}</span>
            </div>
            <div style="min-width:0;flex:1;padding-top:2px">
              <h2 class="cfw-ellipsis" style="margin:0;font-size:18px;font-weight:800">{{ displayName(selectedFriend) }}</h2>
              <p class="cfw-ellipsis" style="margin:3px 0 0;font-size:13px;color:var(--tg-muted)">
                {{ selectedFriend.space?.sign && selectedFriend.space.sign !== '（对方未设置）' ? selectedFriend.space.sign : (selectedFriend.sign || (selectedFriend.online ? selectedFriend.mode : t('common.offline'))) }}
              </p>
            </div>
          </div>
        </article>

        <div class="cfw-section-title">{{ tr('TA 的动态', 'Posts') }}（{{ friendPosts.length }}）</div>
        <div v-if="friendPosts.length" style="display:flex;flex-direction:column;gap:10px">
          <article v-for="(p, i) in friendPosts" :key="i" class="cfw-card space-post-card">
            <div style="font-size:14.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word">{{ p.text }}</div>
            <img
              v-if="p.thumb"
              class="space-post-img"
              :src="p.thumb"
              alt="动态配图"
              style="margin-top:8px;max-width:100%;max-height:220px;border-radius:12px;display:block;cursor:zoom-in"
              @click="preview(p.thumb)"
            />
            <small style="display:block;margin-top:8px;color:var(--tg-muted);font-size:11.5px">{{ p.t }}</small>
          </article>
        </div>
        <div v-else class="cfw-card" style="text-align:center;color:var(--tg-muted);font-size:13.5px;padding:24px">
          <p style="margin:0 0 12px">{{ t('space.empty') }}</p>
          <button
            v-if="selectedFriend.real && selectedFriend.fp"
            class="cfw-btn sm"
            type="button"
            data-action="refresh-friend-space"
            :data-fp="selectedFriend.fp"
            @click="refreshFriend(selectedFriend.fp)"
          >
            <RefreshCw :size="14" /> {{ t('common.refresh') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { ChevronLeft, MoreHorizontal, Pencil, Plus, RefreshCw } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, openUiModal, t, tr, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isMe = computed(() => state.value.spaceId === 'me');
const people = computed(() => (state.value.friends || []).filter(f => !f.group));
const selectedFriend = computed(() => {
  void uiStore.tick;
  const hit = (state.value.friends || []).find(f => f.id === state.value.spaceId) || null;
  return hit ? { ...hit, space: hit.space ? { ...hit.space, posts: [...(hit.space.posts || [])] } : null } : null;
});

const curWs = computed(() => {
  void uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces();
  return wss?.[state.value.activeWsId] || wss?.local || { kind: 'local', space: { sign: '', posts: [] } };
});
const myAvatar = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileWorkspaceAvatar?.() || curWs.value?.space?.avatarImg || '';
});
const scopeTag = computed(() => {
  const e = eng();
  if (curWs.value.kind === 'local') return tr('本地空间 · 仅存本机不上传', 'Local Space · On-device Only');
  return `${t('space.title')} · ${e ? e.friendlyServerLabel(curWs.value.serverUrl || e.getApi()) : ''}`;
});
const myPosts = computed(() => Array.isArray(curWs.value.space?.posts) ? curWs.value.space.posts : []);
const friendPosts = computed(() => Array.isArray(selectedFriend.value?.space?.posts) ? selectedFriend.value.space.posts : []);

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function backToMe() { eng().state.spaceId = 'me'; bumpUI(); }
function openComposeModal() { eng()?.openSpaceCompose(); }
function openProfileModal() { eng()?.openSpaceProfile(); }
function openPostMore(idx, p) { openUiModal('post-more', { idx, text: p?.text || '' }); }
function preview(src) { uiStore.lightboxSrc = src; }
function openFriendSpace(f) {
  eng().state.spaceId = f.id;
  if (f.real && f.fp && window.MobileNet) window.MobileNet.sendTo(f.fp, { t: 'space-req' }).catch(() => {});
  bumpUI();
}
function refreshFriend(fp) {
  if (fp && window.MobileNet) {
    window.MobileNet.sendTo(fp, { t: 'space-req' }).catch(() => {});
    eng()?.showToast('正在拉取好友最新空间…');
  }
}
</script>
