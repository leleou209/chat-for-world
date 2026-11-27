<template>
  <div id="view-space" class="view active" data-view="space">
    <div class="cfw-page-inner">
      <!-- 我的空间档案卡 -->
      <article class="cfw-card detail-card" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">
          <div class="cfw-avatar lg local-av">
            <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
          </div>
          <div style="min-width:0;flex:1">
            <h2 style="margin:0;font-size:18px;font-weight:800">{{ state.me.name || '我' }}</h2>
            <span class="cfw-pill-tag" style="margin-top:4px">{{ scopeTag }}</span>
          </div>
          <button v-if="!isMe" class="cfw-btn sm" type="button" data-space="me" @click="backToMe">回到我的空间</button>
        </div>

        <template v-if="isMe">
          <div class="cfw-field">
            <label>{{ isLocal ? '本地自称（不上传）' : '本服云端昵称（同步服务器目录）' }}</label>
            <input id="spaceNick" :value="state.me.name" maxlength="16" />
          </div>
          <div class="cfw-field">
            <label>个性签名</label>
            <textarea id="spaceSign" rows="2" maxlength="80" placeholder="写一句签名…" :value="state.me.sign || ''"></textarea>
          </div>
          <button class="cfw-btn primary full" type="button" data-action="save-space" @click="saveSpace">
            <Check :size="15" /> 保存修改
          </button>
        </template>
      </article>

      <!-- 发动态编辑器 -->
      <article v-if="isMe" class="cfw-card" style="margin-bottom:12px">
        <div class="cfw-field" style="margin-bottom:8px">
          <textarea
            id="spacePostInput"
            rows="3"
            maxlength="280"
            placeholder="发一条动态（仅同步至当前工作区好友）…"
          ></textarea>
        </div>
        <div v-if="state.spaceDraftImg" style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
          <img :src="state.spaceDraftImg" alt="配图" style="width:64px;height:64px;border-radius:10px;object-fit:cover;border:0.5px solid var(--cfw-border)" />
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
            <div style="font-size:14px;line-height:1.6;white-space:pre-wrap;word-break:break-word">{{ p.text }}</div>
            <img
              v-if="p.thumb"
              class="space-post-img"
              :src="p.thumb"
              alt="动态配图"
              data-action="preview-image"
              style="margin-top:8px;max-width:100%;max-height:220px;border-radius:12px;object-fit:cover;cursor:zoom-in;display:block"
              @click="preview(p.thumb)"
            />
            <div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;font-size:11.5px;color:var(--cfw-muted)">
              <span>{{ p.t }}</span>
              <button class="cfw-btn danger sm" type="button" data-action="delete-space-post" :data-post-idx="idx" @click="delPost(idx)">
                <Trash2 :size="13" /> 删除
              </button>
            </div>
          </article>
        </div>
        <div v-else class="cfw-card" style="text-align:center;color:var(--cfw-muted);font-size:13px;padding:24px">
          还没有动态，写一条记录此刻吧
        </div>
      </template>

      <!-- 好友空间详情 -->
      <article v-else-if="selectedFriend" class="cfw-card detail-card" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">
          <div class="cfw-avatar">
            <img v-if="selectedFriend.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
            <span v-else>{{ initialOf(displayName(selectedFriend)) }}</span>
          </div>
          <div style="min-width:0;flex:1">
            <h2 style="margin:0;font-size:17px;font-weight:700">{{ displayName(selectedFriend) }}</h2>
            <small style="color:var(--cfw-muted)">{{ selectedFriend.online ? selectedFriend.mode : '离线' }}</small>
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
          <div v-for="(p, i) in friendPosts" :key="i" style="padding:11px 12px;border-radius:12px;background:var(--cfw-surface-soft)">
            <div style="font-size:14px;line-height:1.55">{{ p.text }}</div>
            <img
              v-if="p.thumb"
              class="space-post-img"
              :src="p.thumb"
              alt="动态配图"
              style="margin-top:8px;max-width:100%;max-height:200px;border-radius:10px;display:block;cursor:zoom-in"
              @click="preview(p.thumb)"
            />
            <small style="display:block;margin-top:6px;color:var(--cfw-muted);font-size:11px">{{ p.t }}</small>
          </div>
        </div>
        <div v-else style="text-align:center;color:var(--cfw-muted);font-size:13px;padding:16px">还没有动态</div>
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
            <div class="cfw-avatar">
              <img v-if="f.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <div class="cfw-row-main">
              <div class="cfw-row-top">
                <span class="cfw-row-title">{{ displayName(f) }}</span>
                <ChevronRight :size="16" style="color:var(--cfw-muted)" />
              </div>
              <div class="cfw-row-sub">
                <span>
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
import { computed } from 'vue';
import { Check, ChevronRight, ImagePlus, RefreshCw, Send, Trash2 } from 'lucide-vue-next';
import { bumpUI, eng, uiStore } from '../store';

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
  uiStore.tick;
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
function saveSpace() { eng()?.saveSpace(); }
function pickImg() { document.getElementById('mobileSpaceImgInput')?.click(); }
function clearImg() { eng().state.spaceDraftImg = null; bumpUI(); }
function publish() { eng()?.publishSpacePost(); }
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
