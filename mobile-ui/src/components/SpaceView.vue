<template>
  <div id="view-space" class="view active" data-view="space">
    <div class="cfw-page-inner">
      <!-- 我的空间海洋封面档案卡（默认收起编辑表单，让动态编辑器与动态流直上首屏！） -->
      <article class="cfw-card detail-card cfw-space-hero-card" style="margin-bottom:12px">
        <div class="cfw-space-banner">
          <div class="cfw-space-banner-bg" aria-hidden="true"></div>
          <span class="cfw-space-banner-pill">{{ scopeTag }}</span>
        </div>
        <div class="cfw-space-hero-row">
          <div class="cfw-avatar lg local-av cfw-space-hero-av">
            <img src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
          </div>
          <div style="min-width:0;flex:1;padding-top:4px">
            <h2 class="cfw-ellipsis" style="margin:0;font-size:18px;font-weight:800">{{ state.me.name || '我' }}</h2>
            <p v-if="isMe && !editingProfile" class="cfw-ellipsis" style="margin:4px 0 0;font-size:13px;color:var(--tg-muted)">
              {{ state.me.sign || '点击右侧编辑你的个性签名…' }}
            </p>
          </div>
          <button v-if="!isMe" class="cfw-btn sm" type="button" data-space="me" @click="backToMe">我的空间</button>
          <button v-else class="cfw-btn sm" type="button" @click="toggleEdit">
            <Pencil :size="14" /> {{ editingProfile ? '收起' : '编辑资料' }}
          </button>
        </div>

        <!-- 铁律 1 防脏输入串写：绑定 :key="state.activeWsId" + 独立受控 ref，切区即重置 -->
        <div v-if="isMe && editingProfile" :key="state.activeWsId" style="margin-top:14px;padding-top:14px;border-top:0.5px solid var(--tg-sep)">
          <div class="cfw-field">
            <label for="spaceNick">{{ isLocal ? '本地自称（不上传）' : '本服云端昵称（同步服务器目录）' }}</label>
            <input id="spaceNick" v-model="editNick" maxlength="16" />
          </div>
          <div class="cfw-field">
            <label for="spaceSign">个性签名</label>
            <textarea id="spaceSign" v-model="editSign" rows="2" maxlength="80" placeholder="写一句签名…"></textarea>
          </div>
          <button class="cfw-btn primary full" type="button" data-action="save-space" @click="saveSpace">
            <Check :size="15" /> 保存修改
          </button>
        </div>
      </article>

      <!-- 发动态编辑器（首屏直达） -->
      <article v-if="isMe" class="cfw-card" style="margin-bottom:12px">
        <div class="cfw-field" style="margin-bottom:8px">
          <textarea
            id="spacePostInput"
            v-model="postDraft"
            rows="3"
            maxlength="280"
            placeholder="发一条动态（仅同步至当前工作区好友）…"
          ></textarea>
        </div>
        <div v-if="state.spaceDraftImg" style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
          <img :src="state.spaceDraftImg" alt="配图" style="width:64px;height:64px;border-radius:10px;object-fit:cover;border:0.5px solid var(--tg-sep)" />
          <button class="cfw-btn sm" type="button" data-action="clear-space-img" @click="clearImg">移除配图</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <button class="cfw-btn sm" type="button" data-action="pick-space-img" @click="pickImg">
            <ImagePlus :size="15" /> 添加配图
          </button>
          <button class="cfw-btn primary sm" type="button" data-action="publish-space-post" @click="publish">
            <Send :size="14" /> 发布动态
          </button>
        </div>
      </article>

      <!-- 我的动态列表 -->
      <template v-if="isMe">
        <div class="cfw-section-title">我的动态（{{ myPosts.length }}）</div>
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
              <button class="cfw-btn danger sm" type="button" data-action="delete-space-post" :data-post-idx="idx" @click="delPost(idx)">
                <Trash2 :size="13" /> 删除
              </button>
            </div>
          </article>
        </div>
        <div v-else class="cfw-card" style="text-align:center;color:var(--tg-muted);font-size:13.5px;padding:26px">
          还没有动态，写一条记录此刻吧
        </div>
      </template>

      <!-- 好友空间详情 -->
      <article v-else-if="selectedFriend" class="cfw-card detail-card cfw-space-hero-card" style="margin-bottom:12px">
        <div class="cfw-space-banner">
          <div class="cfw-space-banner-bg" aria-hidden="true"></div>
          <span class="cfw-space-banner-pill">只读 · 加密通道</span>
        </div>
        <div class="cfw-space-hero-row" style="margin-bottom:12px">
          <div class="cfw-avatar lg cfw-space-hero-av" :style="selectedFriend.whale ? {} : { background: avatarGradient(selectedFriend.id) }">
            <img v-if="selectedFriend.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
            <span v-else>{{ initialOf(displayName(selectedFriend)) }}</span>
          </div>
          <div style="min-width:0;flex:1;padding-top:4px">
            <h2 class="cfw-ellipsis" style="margin:0;font-size:17px;font-weight:700">{{ displayName(selectedFriend) }}</h2>
            <small style="color:var(--tg-muted)">{{ selectedFriend.online ? selectedFriend.mode : '离线' }}</small>
          </div>
          <button class="cfw-btn sm" type="button" data-action="refresh-friend-space" :data-fp="selectedFriend.fp || ''" @click="refreshFriend(selectedFriend.fp)">
            <RefreshCw :size="13" /> 刷新
          </button>
        </div>
        <div class="cfw-info-list" style="margin-bottom:12px">
          <div class="cfw-info-row"><span>签名</span><span>{{ selectedFriend.space?.sign || selectedFriend.sign || '未设置' }}</span></div>
          <div class="cfw-info-row"><span>空间权限</span><span>只读 · 加密通道</span></div>
        </div>
        <div class="cfw-section-title" style="margin-top:4px">TA 的动态（{{ friendPosts.length }}）</div>
        <div v-if="friendPosts.length" style="display:flex;flex-direction:column;gap:8px">
          <div v-for="(p, i) in friendPosts" :key="i" style="padding:11px 12px;border-radius:12px;background:var(--tg-surface-soft)">
            <div style="font-size:14px;line-height:1.55;white-space:pre-wrap;word-break:break-word">{{ p.text }}</div>
            <img
              v-if="p.thumb"
              class="space-post-img"
              :src="p.thumb"
              alt="动态配图"
              style="margin-top:8px;max-width:100%;max-height:200px;border-radius:10px;display:block;cursor:zoom-in"
              @click="preview(p.thumb)"
            />
            <small style="display:block;margin-top:6px;color:var(--tg-muted);font-size:11px">{{ p.t }}</small>
          </div>
        </div>
        <div v-else style="text-align:center;color:var(--tg-muted);font-size:13px;padding:16px">还没有动态</div>
      </article>

      <!-- 好友空间列表 -->
      <template v-if="people.length">
        <div class="cfw-section-title">好友空间</div>
        <div class="cfw-inset-list">
          <button
            v-for="f in people"
            :key="f.id"
            class="cfw-list-row"
            :class="{ selected: !isMe && selectedFriend && selectedFriend.id === f.id }"
            type="button"
            :data-space="f.id"
            @click="openFriendSpace(f)"
          >
            <div class="cfw-avatar" :style="f.whale ? {} : { background: avatarGradient(f.id) }">
              <img v-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <div class="cfw-row-main">
              <div class="cfw-row-top">
                <span class="cfw-row-title cfw-ellipsis">{{ displayName(f) }}</span>
                <ChevronRight :size="16" style="color:var(--tg-muted);flex:none" />
              </div>
              <div class="cfw-row-sub">
                <span class="cfw-ellipsis">
                  {{ f.online ? '在线' : '离线' }}
                  <template v-if="f.space?.sign && f.space.sign !== '（对方未设置）'"> · {{ f.space.sign }}</template>
                  <template v-if="(f.space?.posts || []).length"> · {{ f.space.posts.length }} 条动态</template>
                </span>
              </div>
            </div>
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Check, ChevronRight, ImagePlus, Pencil, RefreshCw, Send, Trash2 } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isMe = computed(() => state.value.spaceId === 'me');
const people = computed(() => (state.value.friends || []).filter(f => !f.group));
const selectedFriend = computed(() => {
  void uiStore.tick;
  const hit = (state.value.friends || []).find(f => f.id === state.value.spaceId) || null;
  return hit ? { ...hit, space: hit.space ? { ...hit.space, posts: [...(hit.space.posts || [])] } : null } : null;
});

const editingProfile = ref(false);
const editNick = ref('');
const editSign = ref('');
const postDraft = ref('');

watch(() => state.value.activeWsId, () => {
  editingProfile.value = false;
  editNick.value = state.value.me?.name || '';
  editSign.value = state.value.me?.sign || '';
  postDraft.value = '';
}, { immediate: true });

function toggleEdit() {
  editingProfile.value = !editingProfile.value;
  if (editingProfile.value) {
    editNick.value = state.value.me?.name || '';
    editSign.value = state.value.me?.sign || '';
  }
}

const curWs = computed(() => {
  void uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces();
  return wss?.[state.value.activeWsId] || wss?.local || { kind: 'local', space: { sign: '', posts: [] } };
});
const scopeTag = computed(() => {
  const e = eng();
  if (curWs.value.kind === 'local') return '本地空间 · 仅存本机不上传';
  return `云端空间 · ${e ? e.friendlyServerLabel(curWs.value.serverUrl || e.getApi()) : ''}`;
});
const myPosts = computed(() => Array.isArray(curWs.value.space?.posts) ? curWs.value.space.posts : []);
const friendPosts = computed(() => Array.isArray(selectedFriend.value?.space?.posts) ? selectedFriend.value.space.posts : []);

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function backToMe() { eng().state.spaceId = 'me'; bumpUI(); }
async function saveSpace() {
  await eng()?.saveSpace();
  editingProfile.value = false;
}
function pickImg() { document.getElementById('mobileSpaceImgInput')?.click(); }
function clearImg() { eng().state.spaceDraftImg = null; bumpUI(); }
function publish() {
  eng()?.publishSpacePost();
  postDraft.value = '';
}
function delPost(idx) { eng()?.deleteSpacePost(idx); }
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
