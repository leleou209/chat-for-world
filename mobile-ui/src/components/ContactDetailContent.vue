<template>
  <article v-if="contact" class="cfw-card detail-card cfw-contact-profile-card">
    <!-- Hero 摘要区 -->
    <div class="cfw-profile-hero-center">
      <div class="cfw-avatar xl" :style="((!contact.group && contact.space?.avatarImg) || contact.whale) ? {} : { background: avatarGradient(contact.id) }">
        <img v-if="!contact.group && contact.space?.avatarImg" :src="contact.space.avatarImg" :alt="displayName" />
        <img v-else-if="contact.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
        <span v-else>{{ initialOf(displayName) }}</span>
      </div>
      <h2 class="cfw-ellipsis cfw-profile-name">{{ displayName }}</h2>
      <p class="cfw-profile-status">
        <span class="cfw-status-dot" :class="{ online: contact.online }"></span>
        <span>{{ statusLine }}</span>
      </p>
    </div>

    <!-- 最多 3 颗 Telegram 风格主动作磁贴 + 1 颗 ⋯ 更多 -->
    <div class="cfw-action-tiles">
      <button
        v-if="!inModalChat"
        class="cfw-action-tile primary"
        type="button"
        :data-chat="contact.id"
        @click="openChat"
      >
        <MessageCircle :size="20" :stroke-width="2" />
        <span>{{ primaryLabels.message }}</span>
      </button>
      <button
        v-else
        class="cfw-action-tile primary"
        type="button"
        @click="$emit('return-chat')"
      >
        <MessageCircle :size="20" :stroke-width="2" />
        <span>返回会话</span>
      </button>

      <button
        v-if="!contact.group"
        class="cfw-action-tile"
        type="button"
        :data-space="contact.id"
        @click="openSpace"
      >
        <Sparkles :size="20" :stroke-width="1.9" />
        <span>{{ primaryLabels.space }}</span>
      </button>

      <button
        v-if="!contact.group && !isLocal && contact.fp && alreadyLocal"
        class="cfw-action-tile success"
        type="button"
        data-action="open-in-local"
        :data-fp="contact.fp"
        @click="openInLocal"
      >
        <ShieldCheck :size="20" :stroke-width="1.9" />
        <span>已在本地</span>
      </button>
      <button
        v-else-if="!contact.group && !isLocal && contact.fp && contact.localInviteState === 'pending_in'"
        class="cfw-action-tile primary"
        type="button"
        data-action="accept-local-promote"
        :data-fp="contact.fp"
        @click="acceptPromote"
      >
        <ShieldCheck :size="20" :stroke-width="1.9" />
        <span>同意本地 P2P</span>
      </button>
      <button
        v-else-if="!contact.group && !isLocal && contact.fp && contact.localInviteState === 'pending_out'"
        class="cfw-action-tile"
        type="button"
        data-action="promote-to-local"
        :data-fp="contact.fp"
        @click="promote"
      >
        <UserPlus :size="20" :stroke-width="1.9" />
        <span>等待同意</span>
      </button>
      <button
        v-else-if="!contact.group && !isLocal && contact.fp"
        class="cfw-action-tile accent"
        type="button"
        data-action="promote-to-local"
        :data-fp="contact.fp"
        @click="promote"
      >
        <UserPlus :size="20" :stroke-width="1.9" />
        <span>{{ primaryLabels.promote }}</span>
      </button>
      <button
        v-else-if="!contact.group && isLocal && contact.real && contact.fp"
        class="cfw-action-tile"
        type="button"
        data-action="call-voice"
        @click="startVoiceCall"
      >
        <Phone :size="20" :stroke-width="1.9" />
        <span>语音通话</span>
      </button>

      <button
        class="cfw-action-tile"
        type="button"
        data-action="open-contact-more"
        :data-contact-id="contact.id"
        aria-label="更多操作"
        @click="openMore"
      >
        <MoreHorizontal :size="20" :stroke-width="2" />
        <span>更多</span>
      </button>
    </div>

    <!-- 群聊成员区 -->
    <template v-if="contact.group">
      <div class="cfw-section-title" style="margin-top:4px">群成员（{{ (contact.members || []).length + 1 }}）</div>
      <div class="cfw-info-list">
        <div v-for="m in (contact.members || [])" :key="m" class="cfw-info-row">
          <span>{{ m }}</span><span>群成员</span>
        </div>
      </div>
    </template>

    <!-- 联系人人类可读摘要 + 折叠协议细节 -->
    <template v-else>
      <div class="cfw-info-list" style="margin-bottom:12px">
        <div class="cfw-info-row">
          <span>签名</span>
          <span>{{ contact.space?.sign && contact.space.sign !== '（对方未设置）' ? contact.space.sign : (contact.sign || '未设置') }}</span>
        </div>
        <button
          class="cfw-info-row cfw-info-row-btn"
          type="button"
          :data-space="contact.id"
          @click="openSpace"
        >
          <span>TA 的空间</span>
          <span style="display:inline-flex;align-items:center;gap:4px;color:var(--tg-accent-ink)">
            {{ postCount ? `${postCount} 条动态` : '进入查看' }} <ChevronRight :size="15" />
          </span>
        </button>
      </div>

      <!-- 梯度展现：双层身份与加密指纹折叠区（保持 DOM 挂载与 copy-fp 完整可用） -->
      <details class="cfw-adv-disclosure">
        <summary>身份与加密详情（指纹与绑定层）</summary>
        <div class="cfw-adv-body">
          <div class="cfw-section-title" style="margin-top:0">{{ advancedTitles.local }}</div>
          <div class="cfw-info-list" style="margin-bottom:10px">
            <div class="cfw-info-row">
              <span>本地自称</span>
              <span>{{ localNickText }}</span>
            </div>
            <div class="cfw-info-row">
              <span>本地指纹（fp）</span>
              <button
                type="button"
                style="border:0;background:transparent;padding:0;font-family:monospace;font-size:12px;color:var(--tg-accent-ink);cursor:pointer;text-align:right;word-break:break-all"
                data-action="copy-fp"
                :data-fp="contact.fp || ''"
                title="点击复制指纹"
                @click="copyFp"
              >
                {{ contact.fp || '未交换' }}
              </button>
            </div>
          </div>

          <div class="cfw-section-title">{{ advancedTitles.cloud }}</div>
          <div class="cfw-info-list">
            <div class="cfw-info-row">
              <span>云端昵称</span>
              <span>{{ contact.cloudNick || contact.name }}</span>
            </div>
            <div class="cfw-info-row">
              <span>关系与隐私层</span>
              <span>{{ relationStatusText }}</span>
            </div>
            <div class="cfw-info-row">
              <span>结识来源服务器</span>
              <span>{{ originServerLabel }}</span>
            </div>
            <div class="cfw-info-row">
              <span>在线状态</span>
              <span>{{ contact.online ? (contact.mode || '在线') : '离线' }}</span>
            </div>
          </div>
        </div>
      </details>
    </template>
  </article>
</template>

<script setup>
import { computed } from 'vue';
import { ChevronRight, MessageCircle, MoreHorizontal, Phone, ShieldCheck, Sparkles, UserPlus } from 'lucide-vue-next';
import { CONTACT_ACTION_TIERS, CONTACT_DETAIL_TIERS } from '../config/uiSchema';
import { avatarGradient, closeUiModal, eng, openUiModal, uiStore } from '../store';

const props = defineProps({
  contact: { type: Object, required: true },
  inModalChat: { type: Boolean, default: false }
});

defineEmits(['return-chat']);

const isLocal = computed(() => {
  void uiStore.tick;
  return eng()?.state?.activeWsId === 'local';
});

const primaryLabels = computed(() => {
  const list = CONTACT_ACTION_TIERS.primary || [];
  return {
    message: list.find(x => x.id === 'message')?.label || '发消息',
    space: list.find(x => x.id === 'space')?.label || '空间',
    promote: list.find(x => x.id === 'promote-local')?.label || '加入本地'
  };
});

const advancedTitles = computed(() => {
  const list = CONTACT_DETAIL_TIERS.advanced || [];
  return {
    local: list.find(x => x.group === 'local-layer')?.title || '本地身份层',
    cloud: list.find(x => x.group === 'cloud-layer')?.title || '云端绑定层'
  };
});

const displayName = computed(() => isLocal.value ? (props.contact.localNick || props.contact.name) : (props.contact.cloudNick || props.contact.name));
const statusLine = computed(() => props.contact.group
  ? `群聊 · ${(props.contact.members?.length || 0) + 1} 人`
  : (props.contact.online ? (props.contact.mode || '在线') : '离线'));
const postCount = computed(() => Array.isArray(props.contact.space?.posts) ? props.contact.space.posts.length : 0);

const alreadyLocal = computed(() => {
  void uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces();
  return !!(wss?.local?.friends && props.contact.fp && wss.local.friends.some(x => x && x.fp === props.contact.fp));
});

const localNickText = computed(() => {
  const f = props.contact;
  if (f.localExchanged && f.localNick) return `${f.localNick} · 已交换`;
  return isLocal.value ? `${f.localNick || f.name} · 等待交换` : '未交换（加入本地账户后交换）';
});

const serverLabel = computed(() => {
  const e = eng();
  if (!e) return '';
  return props.contact.serverUrl
    ? e.friendlyServerLabel(props.contact.serverUrl)
    : (isLocal.value ? '仅本地直连' : e.friendlyServerLabel(e.getApi()));
});
const originServerLabel = computed(() => {
  const e = eng();
  const raw = props.contact.originServerUrl || props.contact.serverUrl;
  if (!raw) return isLocal.value ? '本地迁移/离线导入' : serverLabel.value;
  return e ? `${e.friendlyServerLabel(raw)}${isLocal.value ? '（仅撮合 P2P 握手）' : ''}` : raw;
});
const relationStatusText = computed(() => {
  if (alreadyLocal.value || isLocal.value) return '双向本地 P2P 关系（原云端记录保留）';
  if (props.contact.localInviteState === 'pending_in') return '对方已邀请升级本地 P2P（待你确认）';
  if (props.contact.localInviteState === 'pending_out') return '已发出本地邀请（等待对方同意）';
  return '纯云端加密中继（零 P2P）';
});

function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function openChat() {
  closeUiModal();
  eng()?.openChatSession(props.contact.id);
}
function openSpace() {
  closeUiModal();
  const e = eng();
  if (!e) return;
  e.state.spaceId = props.contact.id;
  if (props.contact.real && props.contact.fp && window.MobileNet) {
    window.MobileNet.sendTo(props.contact.fp, { t: 'space-req' }).catch(() => {});
  }
  e.setPage('space');
}
function promote() { eng()?.promoteMobileFriendToLocal(props.contact.fp); }
function acceptPromote() { eng()?.acceptMobileLocalPromote?.(props.contact.fp); }
function openInLocal() { closeUiModal(); eng()?.openPromotedFriendInLocal(props.contact.fp); }
function startVoiceCall() {
  const f = props.contact;
  if (!f.real || !f.fp) return eng()?.showToast('仅真实联系人支持语音通话', true);
  if (!window.CFWCall) return eng()?.showToast('通话引擎未就绪', true);
  closeUiModal();
  window.CFWCall.startVoice(f.fp);
}
function openMore() {
  openUiModal('contact-more', { contactId: props.contact.id, fromModalChat: props.inModalChat });
}
function copyFp() {
  if (!props.contact.fp) return;
  navigator.clipboard?.writeText?.(props.contact.fp).catch(() => {});
  eng()?.showToast('已复制本地指纹');
}
</script>
