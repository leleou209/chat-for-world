<template>
  <div class="cfw-chat-wrap chat-detail">
    <!-- 单层 54px Telegram 聊天顶栏（手机端自动含安全区，平板端与左栏 54px 完美齐平） -->
    <header class="cfw-chat-head sub-head">
      <button v-if="!isTablet" class="cfw-back-btn" type="button" data-action="chat-back" aria-label="返回" @click="goBack">
        <ChevronLeft :size="24" :stroke-width="2.2" />
        <span v-if="otherUnread > 0" class="cfw-back-badge">{{ otherUnread > 99 ? '99+' : otherUnread }}</span>
      </button>

      <button class="cfw-chat-head-info" type="button" data-action="open-chat-info" @click="openChatInfo">
        <div class="cfw-avatar sm" :style="friendAvatarStyle">
          <img v-if="activeFriend.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
          <span v-else>{{ initialOf(displayName(activeFriend)) }}</span>
        </div>
        <div class="sub-head-meta" style="min-width:0;flex:1">
          <h2>{{ displayName(activeFriend) }}</h2>
          <p :class="{ typing: activeFriend.typing }">
            <span class="cfw-status-dot online-dot" :class="{ online: activeFriend.online || activeFriend.typing, on: activeFriend.online || activeFriend.typing }"></span>
            {{ subText }}<span v-if="activeFriend.typing" class="cfw-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>
          </p>
        </div>
      </button>

      <button class="cfw-icon-btn" type="button" data-action="toggle-chat-search" aria-label="搜索消息" title="搜索聊天记录" @click="toggleSearch">
        <Search :size="19" :stroke-width="1.9" />
      </button>
      <button
        class="cfw-icon-btn"
        :class="{ dimmed: callDim }"
        type="button"
        data-action="call-voice"
        aria-label="语音通话"
        :title="callDim ? '请先在联系人档案「加入本地账户」开启 P2P 通话' : '语音通话'"
        @click="startCall('voice')"
      >
        <Phone :size="19" :stroke-width="1.9" />
      </button>
      <button
        class="cfw-icon-btn"
        :class="{ dimmed: callDim }"
        type="button"
        data-action="call-video"
        aria-label="视频通话"
        :title="callDim ? '请先在联系人档案「加入本地账户」开启 P2P 通话' : '视频通话'"
        @click="startCall('video')"
      >
        <Video :size="19" :stroke-width="1.9" />
      </button>
    </header>

    <!-- 会话内搜索条 -->
    <div v-if="state.chatSearchOpen" class="cfw-chat-search chat-search-bar">
      <Search :size="16" style="color:var(--tg-muted)" />
      <input id="chatSearchInput" :value="state.chatSearchQuery" placeholder="搜索本会话消息…" @input="onSearchInput" />
      <span>{{ state.chatSearchQuery ? matchedCount + ' 条匹配' : '' }}</span>
      <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-chat-search" aria-label="关闭搜索" @click="closeSearch">
        <X :size="16" />
      </button>
    </div>

    <!-- 消息时间线（连续分组、SVG 尾巴、内嵌时间与 SVG 双勾、1v1 去冗余头像） -->
    <div ref="msgListEl" class="cfw-msg-scroll message-list">
      <template v-if="timeline.length">
        <template v-for="item in timeline" :key="item.key">
          <div v-if="item.type === 'date'" class="cfw-date-divider date-divider">{{ item.label }}</div>

          <div
            v-else
            class="cfw-msg-row message"
            :class="[
              { me: item.m.who === 'me', 'group-cont': item.samePrev },
              'pos-' + item.pos
            ]"
          >
            <!-- 仅群聊显示对方头像，且只在每组最后一条可见 -->
            <div
              v-if="activeFriend.group && item.m.who !== 'me'"
              class="cfw-avatar xs"
              :style="[friendAvatarStyle, { visibility: item.showTail ? 'visible' : 'hidden' }]"
            >
              <span>{{ initialOf(displayName(activeFriend)) }}</span>
            </div>

            <div
              class="cfw-bubble message-bubble"
              :class="{ 'sticker-only': item.stickerOnly, 'media-only': item.mediaOnly }"
              :data-msg-sheet="item.m.recall ? undefined : item.idx"
              @click="onBubbleClick($event, item)"
            >
              <!-- Telegram 9x16 贝塞尔气泡尾巴 -->
              <svg v-if="item.showTail && !item.stickerOnly && !item.mediaOnly" class="cfw-tail" viewBox="0 0 9 16" aria-hidden="true">
                <path fill="currentColor" d="M8.5 0v16H0c3.6-.6 6.2-3.4 7-7.4C7.5 6 8 3 8.5 0z" />
              </svg>

              <template v-if="item.m.recall">
                <i style="opacity:.7">此消息已撤回</i>
                <span class="cfw-meta-spacer" aria-hidden="true"></span>
              </template>

              <template v-else>
                <!-- 引用块 -->
                <div v-if="item.m.replyTo && item.m.replyTo.preview" class="cfw-quote-box">
                  <div class="cfw-quote-nick">{{ item.m.replyTo.nick || '回复' }}</div>
                  <div class="cfw-quote-text">{{ String(item.m.replyTo.preview).slice(0, 80) }}</div>
                </div>

                <!-- 语音消息（含未缓存降级占位） -->
                <div v-if="item.m.audio" style="display:flex;align-items:center;gap:6px;margin-bottom:2px">
                  <Mic :size="15" />
                  <audio controls preload="metadata" :src="item.m.audio" style="height:32px;max-width:210px"></audio>
                </div>
                <div v-else-if="item.m.text === '[语音]'" style="display:inline-flex;align-items:center;gap:6px;font-size:13.5px;opacity:.85">
                  <Mic :size="15" /> <span>语音消息（本地未缓存）</span>
                </div>

                <!-- 贴纸 / 视频 / 图片 -->
                <img v-if="item.whaleSticker" class="sticker-img" :src="item.whaleSticker.src" :alt="item.whaleSticker.label" />
                <img v-else-if="item.m.sticker && item.m.img" class="sticker-img" :src="item.m.img" alt="表情包" data-action="preview-image" @click.stop="previewImg(item.m.img)" />
                <video v-else-if="item.isVideo && item.m.fileData" class="msg-media-img" :src="item.m.fileData" controls preload="metadata"></video>
                <img v-else-if="item.displayImg" class="msg-media-img" :src="item.displayImg" alt="图片" data-action="preview-image" @click.stop="onMediaClick(item)" />
                <div v-else-if="item.mediaPlaceholder" style="font-size:13px;opacity:.9;padding:4px 2px;cursor:pointer" @click.stop="onMediaClick(item)">
                  {{ item.mediaPlaceholder }}
                  <button
                    v-if="item.canCancelWait"
                    class="cfw-btn ghost sm"
                    style="padding:2px 6px;margin-left:6px;color:inherit;text-decoration:underline"
                    type="button"
                    @click.stop="cancelWait(item.mediaAtt.fileId)"
                  >取消等待</button>
                </div>

                <!-- 文件消息 -->
                <button
                  v-if="item.m.file"
                  class="cfw-btn sm"
                  type="button"
                  style="margin:3px 0;background:rgba(15,23,42,.12);color:inherit;border:0"
                  @click.stop="onFileClick(item)"
                >
                  <FileText :size="15" />
                  <span style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ item.m.file.name || '文件' }}</span>
                  <small style="opacity:.8">{{ item.m.file.size || '' }}{{ item.fileStateLabel }}</small>
                </button>

                <!-- 文本正文 + 内嵌时间占位 -->
                <span v-if="item.showText">
                  {{ item.m.text }}<small v-if="item.m.edited" style="opacity:.7;margin-left:4px">(已编辑)</small>
                </span>
                <span v-if="!item.stickerOnly && !item.mediaOnly && !item.reactions.length" class="cfw-meta-spacer" aria-hidden="true"></span>

                <!-- 反应胶囊 + 时间同行右贴 -->
                <div v-if="item.reactions.length" class="cfw-bubble-foot">
                  <button
                    v-for="r in item.reactions"
                    :key="r.em"
                    class="cfw-react-pill"
                    :class="{ mine: r.mine }"
                    type="button"
                    @click.stop="toggleReaction(item.idx, r.em)"
                  >
                    <span>{{ r.em }}</span><span>{{ r.count }}</span>
                  </button>
                  <span class="cfw-msg-meta inline-foot">
                    <span>{{ item.m.time || '' }}</span>
                    <template v-if="item.m.who === 'me'">
                      <CheckCheck v-if="item.m.read || item.m.receipt === 'read'" :size="14" :stroke-width="2.2" />
                      <Check v-else-if="item.m.receipt === 'delivered'" :size="13" :stroke-width="2.2" />
                      <Clock v-else :size="11" :stroke-width="2.1" />
                    </template>
                  </span>
                </div>
              </template>

              <!-- 气泡右下角内嵌时间 + SVG 双勾（无反应行时） -->
              <span v-if="!item.reactions.length" class="cfw-msg-meta">
                <span>{{ item.m.time || '' }}</span>
                <template v-if="item.m.who === 'me'">
                  <CheckCheck v-if="item.m.read || item.m.receipt === 'read'" :size="14" :stroke-width="2.2" />
                  <Check v-else-if="item.m.receipt === 'delivered'" :size="13" :stroke-width="2.2" />
                  <Clock v-else :size="11" :stroke-width="2.1" />
                </template>
              </span>
            </div>
          </div>
        </template>
      </template>

      <div v-else class="cfw-empty-state" style="margin:auto">
        <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
        <p>{{ state.chatSearchQuery ? '没有匹配的消息' : '还没有消息，发一句打个招呼吧' }}</p>
      </div>
    </div>

    <!-- 引用回复条 -->
    <div v-if="uiStore.replyTo" class="cfw-reply-bar">
      <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        回复 <b style="color:var(--tg-accent-ink)">{{ uiStore.replyTo.nick }}</b>：{{ uiStore.replyTo.preview }}
      </div>
      <button class="cfw-icon-btn" style="width:28px;height:28px" type="button" data-action="mob-reply-clear" aria-label="取消回复" @click="clearReply">
        <X :size="15" />
      </button>
    </div>

    <!-- Telegram 悬浮智能输入栏：左回形针 + 中间宽胶囊（内嵌笑脸） + 右侧 Mic/Send 智能切换 -->
    <form id="composer" class="cfw-composer" :class="{ 'drawer-open': state.stickerOpen }" @submit.prevent="onSend">
      <div class="cfw-composer-pill">
        <button class="cfw-icon-btn" style="width:36px;height:36px" type="button" data-action="pick-file" aria-label="发送图片或文件" @click="pickFile">
          <Paperclip :size="20" :stroke-width="1.9" />
        </button>
        <input id="messageInput" v-model="draftText" autocomplete="off" placeholder="消息…" @input="onMsgInput" />
        <button
          class="cfw-icon-btn"
          :class="{ active: state.stickerOpen }"
          style="width:36px;height:36px"
          type="button"
          data-action="toggle-stickers"
          aria-label="表情包"
          @click="toggleStickers"
        >
          <Smile :size="20" :stroke-width="1.9" />
        </button>
      </div>

      <button v-if="hasDraft" class="cfw-send-orb" type="submit" aria-label="发送">
        <ArrowUp :size="20" :stroke-width="2.4" />
      </button>
      <button
        v-else
        id="mobVoiceRecBtn"
        class="cfw-send-orb"
        :class="uiStore.voiceRecording ? 'recording' : 'mic-idle'"
        type="button"
        data-action="mob-voice-rec"
        aria-label="语音消息"
        @click="toggleVoice"
      >
        <Square v-if="uiStore.voiceRecording" :size="16" fill="currentColor" />
        <Mic v-else :size="20" :stroke-width="1.9" />
      </button>
    </form>

    <!-- Telegram 无框贴纸与 Emoji 抽屉（纯 Lucide Tab 图标） -->
    <div v-if="state.stickerOpen && stickers" class="cfw-sticker-drawer sticker-drawer">
      <div class="cfw-sticker-tabs">
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'whale' }" type="button" data-action="sticker-tab" data-tab="whale" @click="setStickerTab('whale')">
          <Sparkles :size="14" /> 泡泡鲸
        </button>
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'emoji' }" type="button" data-action="sticker-tab" data-tab="emoji" @click="setStickerTab('emoji')">
          <Smile :size="14" /> 常用表情
        </button>
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'custom' }" type="button" data-action="sticker-tab" data-tab="custom" @click="setStickerTab('custom')">
          <Star :size="14" /> 我的收藏
        </button>
      </div>

      <div v-if="state.stickerTab === 'emoji'" class="cfw-emoji-grid">
        <button
          v-for="em in stickers.EMOJIS"
          :key="em"
          class="cfw-icon-btn"
          style="width:100%;height:38px;font-size:22px"
          type="button"
          data-action="insert-emoji"
          :data-emoji="em"
          @click="insertEmoji(em)"
        >{{ em }}</button>
      </div>

      <div v-else-if="state.stickerTab === 'whale'" class="cfw-sticker-grid">
        <button
          v-for="st in stickers.WHALE_STICKERS"
          :key="st.id"
          class="cfw-sticker-cell"
          type="button"
          data-action="send-whale-sticker"
          :data-sticker-id="st.id"
          :title="st.label"
          @click="sendWhaleSticker(st.id)"
        >
          <img :src="st.src" :alt="st.label" />
        </button>
      </div>

      <div v-else class="cfw-sticker-grid">
        <button
          class="cfw-sticker-cell"
          style="border:1.5px dashed var(--tg-sep);min-height:80px;color:var(--tg-accent-ink);font-weight:600;font-size:12px;gap:4px"
          type="button"
          data-action="add-custom-sticker"
          @click="addCustomSticker"
        >
          <Plus :size="20" /> 添加表情
        </button>
        <div
          v-for="st in customStickers"
          :key="st.id"
          class="cfw-sticker-cell"
          role="button"
          tabindex="0"
          data-action="send-custom-sticker"
          :data-custom-id="st.id"
          @click="sendCustomSticker(st.id)"
          @keydown.enter.prevent="sendCustomSticker(st.id)"
        >
          <button class="cfw-sticker-del" type="button" data-action="del-custom-sticker" :data-custom-id="st.id" aria-label="删除" @click.stop="delCustomSticker(st.id)">
            <X :size="12" />
          </button>
          <img :src="st.src" :alt="st.label" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { ArrowUp, Check, CheckCheck, ChevronLeft, Clock, FileText, Mic, Paperclip, Phone, Plus, Search, Smile, Sparkles, Square, Star, Video, X } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, uiStore } from '../store';

const props = defineProps({
  isTablet: { type: Boolean, default: false }
});

const msgListEl = ref(null);
const draftText = ref('');
const hasDraft = computed(() => draftText.value.trim().length > 0);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const stickers = computed(() => { void uiStore.tick; return window.CFWStickers || null; });
const customStickers = computed(() => { void uiStore.tick; return stickers.value ? stickers.value.listCustom() : []; });

const activeFriend = computed(() => {
  void uiStore.tick;
  const hit = (state.value.friends || []).find(f => f.id === state.value.chatId) || null;
  return hit ? { ...hit } : null;
});

const friendAvatarStyle = computed(() => activeFriend.value && !activeFriend.value.whale ? { background: avatarGradient(activeFriend.value.id) } : {});

const otherUnread = computed(() => {
  void uiStore.tick;
  const curId = state.value.chatId;
  return Object.entries(state.value.sessions || {}).reduce((sum, [id, s]) => sum + (id === curId ? 0 : (Number(s?.unread) || 0)), 0);
});

const callDim = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  if (!f || !f.real || !f.fp) return true;
  if (window.MobileNet && typeof window.MobileNet.canP2PCall === 'function') {
    return !window.MobileNet.canP2PCall(f.fp);
  }
  return !isLocal.value && !f.selfDevice;
});
const subText = computed(() => {
  const f = activeFriend.value;
  if (!f) return '';
  if (f.typing) return '正在输入…';
  if (f.group) return `群聊 · ${(f.members || []).length + 1} 人`;
  return f.mode || '端到端加密';
});

const timelineResult = computed(() => {
  void uiStore.tick;
  const e = eng();
  const s = state.value;
  const f = activeFriend.value;
  if (!f || !e) return { items: [], matched: 0 };
  const msgs = s.sessions[f.id]?.messages || [];
  const q = s.chatSearchOpen ? String(s.chatSearchQuery || '').trim().toLowerCase() : '';
  const filtered = [];
  msgs.forEach((m, idx) => {
    if (q && !String(m.text || '').toLowerCase().includes(q)) return;
    filtered.push({ m, idx });
  });

  const items = [];
  let lastDay = '';
  const myFp = String(s.me?.fp || 'me');

  filtered.forEach((entry, posIdx) => {
    const { m, idx } = entry;
    const day = m.ts ? e.formatDateDivider(m.ts) : '';
    if (day && day !== lastDay) {
      lastDay = day;
      items.push({ type: 'date', key: 'd:' + day + ':' + idx, label: day });
    }
    const prev = posIdx > 0 ? filtered[posIdx - 1].m : null;
    const next = posIdx < filtered.length - 1 ? filtered[posIdx + 1].m : null;
    const prevDay = prev?.ts ? e.formatDateDivider(prev.ts) : '';
    const nextDay = next?.ts ? e.formatDateDivider(next.ts) : '';
    const samePrev = !!(prev && prev.who === m.who && prevDay === day && (!m.ts || !prev.ts || Math.abs(m.ts - prev.ts) <= 180000));
    const sameNext = !!(next && next.who === m.who && nextDay === day && (!m.ts || !next.ts || Math.abs(next.ts - m.ts) <= 180000));
    const pos = !samePrev && !sameNext ? 'single' : !samePrev && sameNext ? 'first' : samePrev && sameNext ? 'mid' : 'last';
    const showTail = pos === 'single' || pos === 'last';

    const whaleSticker = m.stickerId && window.CFWStickers ? window.CFWStickers.getById(m.stickerId) : null;
    const stickerOnly = !m.recall && !m.replyTo && !m.file && !!(whaleSticker || (m.sticker && m.img));
    const mediaAtt = m.attachment && (m.attachment.kind === 'img' || m.attachment.kind === 'video') ? m.attachment : null;
    const isVideo = !!(m.attachment && m.attachment.kind === 'video');
    const tx = mediaAtt ? String(mediaAtt.transferState || '') : '';
    const pct = (tx === 'sending' || tx === 'receiving' || tx === 'pulling' || tx === 'paused') && mediaAtt?.progress != null ? ` ${mediaAtt.progress}%` : '';
    const thumb = mediaAtt ? e.mobileAttachmentThumbnailData(mediaAtt) : null;
    const displayImg = !stickerOnly && !isVideo ? (m.img || thumb || null) : (!m.fileData && thumb ? thumb : null);
    const mediaOnly = !stickerOnly && !m.recall && !m.replyTo && !m.file && !!(displayImg || (isVideo && m.fileData)) && (!m.text || m.text === '[图片]' || m.text === '[表情包]' || String(m.text).startsWith('[视频]'));
    const txt = String(m.text || '');
    const showText = !!txt && !whaleSticker && !(m.sticker && txt === '[表情包]') && !((m.img || (mediaAtt && mediaAtt.kind === 'img')) && txt === '[图片]') && !(isVideo && txt.startsWith('[视频]')) && !(m.file && txt.startsWith('[文件]')) && txt !== '[语音]';
    const mediaPlaceholder = !displayImg && !m.fileData && mediaAtt
      ? (tx === 'failed' ? '媒体传输失败 · 点击重试' : tx === 'waiting' ? '等待对方上线后自动下载 · 点击重试' : tx === 'paused' ? `传输已暂停${pct}` : tx === 'pulling' ? `下载中${pct}…` : (m.who === 'me' ? `发送中${pct}…` : (isVideo ? '视频 · 点击加载' : '图片 · 点击查看原图')))
      : '';
    const canCancelWait = tx === 'waiting' && !!mediaAtt?.fileId;
    const fileStateLabel = m.file && !m.fileData ? (tx === 'failed' ? ' · 失败' : tx === 'waiting' ? ' · 等待上线' : tx === 'pulling' ? ` · ${pct}` : ' · 接收中') : '';
    const reactions = m.reactions
      ? Object.entries(m.reactions).filter(([, arr]) => Array.isArray(arr) && arr.length).map(([em, arr]) => ({ em, count: arr.length, mine: arr.includes(myFp) }))
      : [];

    items.push({
      type: 'msg',
      key: 'm:' + (m.mid || idx),
      m, idx, samePrev, pos, showTail,
      whaleSticker, stickerOnly, mediaOnly, isVideo, displayImg, mediaPlaceholder, canCancelWait, fileStateLabel, showText, reactions, mediaAtt
    });
  });
  return { items, matched: filtered.length };
});

const timeline = computed(() => timelineResult.value.items);
const matchedCount = computed(() => timelineResult.value.matched);

watch(() => activeFriend.value?.id, () => { draftText.value = ''; });
watch(() => [activeFriend.value?.id, timeline.value.length], async () => {
  await nextTick();
  if (msgListEl.value) msgListEl.value.scrollTop = msgListEl.value.scrollHeight;
});

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function goBack() {
  eng().state.chatId = null;
  window.__mobileReplyTo = null;
  bumpUI();
}
function openChatInfo() { eng()?.openMobileChatInfoSheet(); }
function toggleSearch() {
  const s = eng().state;
  s.chatSearchOpen = !s.chatSearchOpen;
  if (!s.chatSearchOpen) s.chatSearchQuery = '';
  bumpUI();
  if (s.chatSearchOpen) nextTick(() => document.getElementById('chatSearchInput')?.focus());
}
function closeSearch() {
  const s = eng().state;
  s.chatSearchOpen = false;
  s.chatSearchQuery = '';
  bumpUI();
}
function onSearchInput(ev) { eng().state.chatSearchQuery = ev.target.value; bumpUI(); }
function startCall(mode) {
  const f = activeFriend.value;
  if (!f || !f.real || !f.fp) return eng()?.showToast('仅真实联系人支持音视频通话', true);
  if (callDim.value) return eng()?.showToast('请先在联系人档案点「加入本地账户」开启 P2P 通话', true);
  if (!window.CFWCall) return eng()?.showToast('通话引擎未就绪', true);
  return mode === 'video' ? window.CFWCall.startVideo(f.fp) : window.CFWCall.startVoice(f.fp);
}
function onBubbleClick(ev, item) {
  if (item.m.recall) return;
  if (ev.target.closest('img,video,audio,a,button')) return;
  eng()?.openMobileMsgSheet(item.idx);
}
function toggleReaction(idx, em) { eng()?.reactMsg(idx, em); }
function previewImg(src) { uiStore.lightboxSrc = src; }
function onMediaClick(item) {
  const a = item.mediaAtt;
  if (item.m.who === 'them' && a && a.fileId && !item.m.img && !item.m.fileData) {
    eng()?.pullAttachment(a.fileId);
    return;
  }
  if (item.displayImg) uiStore.lightboxSrc = item.displayImg;
}
function cancelWait(fid) { eng()?.cancelMobileAttachmentPull?.(fid); }
function onFileClick(item) {
  if (item.m.fileData) eng()?.downloadMobileFile(item.m.attachment?.fileId || '', item.m.file?.name || '文件');
  else if (item.m.attachment?.fileId) eng()?.pullAttachment(item.m.attachment.fileId);
}
function clearReply() { window.__mobileReplyTo = null; bumpUI(); }
function pickFile() { document.getElementById('mobileFileInput')?.click(); }
function toggleStickers() { eng().state.stickerOpen = !eng().state.stickerOpen; bumpUI(); }
function setStickerTab(tab) { eng().state.stickerTab = tab; bumpUI(); }
function toggleVoice() { eng()?.toggleMobileVoiceRecord(); }
function onMsgInput(ev) {
  draftText.value = ev.target.value;
  if (ev.target.value.trim()) eng()?.sendTyping();
}
function onSend(ev) {
  eng()?.sendMessage(ev);
  draftText.value = '';
}
function insertEmoji(em) {
  const inp = document.getElementById('messageInput');
  if (!inp) return;
  const s = inp.selectionStart ?? inp.value.length;
  const e = inp.selectionEnd ?? inp.value.length;
  const next = inp.value.slice(0, s) + em + inp.value.slice(e);
  draftText.value = next;
  inp.value = next;
  inp.focus();
}
function sendWhaleSticker(id) { eng()?.sendMobileSticker(id); }
function sendCustomSticker(id) { eng()?.sendMobileCustomSticker(id); }
function addCustomSticker() { document.getElementById('mobileStickerInput')?.click(); }
function delCustomSticker(id) {
  window.CFWStickers?.removeCustom(id);
  bumpUI();
  eng()?.showToast('已删除表情');
}
</script>
