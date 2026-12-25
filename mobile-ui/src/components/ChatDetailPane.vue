<template>
  <div class="cfw-chat-wrap chat-detail">
    <!-- 单层 54px Telegram 聊天顶栏（手机端自动含安全区，平板端与左栏 54px 完美齐平） -->
    <header class="cfw-chat-head sub-head">
      <button v-if="!isTablet" class="cfw-back-btn" type="button" data-action="chat-back" :aria-label="tr('返回', 'Back')" @click="goBack">
        <ChevronLeft :size="24" :stroke-width="2.2" />
        <span v-if="otherUnread > 0" class="cfw-back-badge">{{ otherUnread > 99 ? '99+' : otherUnread }}</span>
      </button>

      <button class="cfw-chat-head-info" type="button" data-action="open-chat-info" @click="openChatInfo">
        <div class="cfw-avatar sm" :style="friendAvatarStyle">
          <img v-if="!activeFriend.group && activeFriend.space?.avatarImg" :src="activeFriend.space.avatarImg" :alt="displayName(activeFriend)" />
          <img v-else-if="activeFriend.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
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

      <!-- 定时自动销毁新消息已开启时的顶栏紧凑徽标（点击直达会话设置） -->
      <button
        v-if="activeBurnSec > 0"
        class="cfw-head-burn-badge"
        type="button"
        data-action="open-chat-burn-settings"
        data-testid="chat-head-burn-badge"
        :aria-label="tr('定时自动销毁新消息：' + burnBadgeShort + ' · 点击调整', 'Auto-delete new messages: ' + burnBadgeShort + ' · Tap to adjust')"
        :title="tr('定时自动销毁新消息已开启（' + burnBadgeShort + '）· 点击进入会话设置', 'Auto-delete enabled (' + burnBadgeShort + ') · Tap for Chat Settings')"
        @click="openChatInfo"
      >
        <span>🔥</span>
        <span>{{ burnBadgeShort }}</span>
      </button>

      <button class="cfw-icon-btn" type="button" data-action="toggle-chat-search" :aria-label="t('chat.search')" :title="t('chat.search')" @click="toggleSearch">
        <Search :size="19" :stroke-width="1.9" />
      </button>
      <template v-if="activeFriend && activeFriend.group">
        <button
          v-if="hasCloudDrive"
          class="cfw-icon-btn"
          type="button"
          data-action="open-group-drive"
          :aria-label="t('mod.cloudDrive')"
          :title="'☁️ ' + t('mod.cloudDrive')"
          @click="openGroupDrive"
        >
          <Cloud :size="19" :stroke-width="1.9" />
        </button>
        <button
          class="cfw-icon-btn"
          type="button"
          data-action="open-group-manage"
          :aria-label="tr('群聊与会话设置', 'Group & Chat Settings')"
          :title="tr('群聊与会话设置', 'Group & Chat Settings')"
          @click="openGroupSettings"
        >
          <Settings :size="19" :stroke-width="1.9" />
        </button>
      </template>
      <template v-else>
        <button
          class="cfw-icon-btn"
          :class="{ dimmed: callDim }"
          type="button"
          data-action="call-voice"
          :aria-label="tr('语音通话', 'Voice Call')"
          :title="callDim ? tr('请先在联系人档案「加为直连好友」开启 P2P 通话', 'Add as Direct Friend to enable P2P calls') : tr('语音通话', 'Voice Call')"
          @click="startCall('voice')"
        >
          <Phone :size="19" :stroke-width="1.9" />
        </button>
        <button
          class="cfw-icon-btn"
          :class="{ dimmed: callDim }"
          type="button"
          data-action="call-video"
          :aria-label="tr('视频通话', 'Video Call')"
          :title="callDim ? tr('请先在联系人档案「加为直连好友」开启 P2P 通话', 'Add as Direct Friend to enable P2P calls') : tr('视频通话', 'Video Call')"
          @click="startCall('video')"
        >
          <Video :size="19" :stroke-width="1.9" />
        </button>
        <button
          class="cfw-icon-btn"
          type="button"
          data-action="open-chat-settings"
          :aria-label="tr('会话设置', 'Chat Settings')"
          :title="tr('会话设置', 'Chat Settings')"
          @click="openChatInfo"
        >
          <MoreVertical :size="19" :stroke-width="1.9" />
        </button>
      </template>
    </header>

    <!-- 主持人同步状态栏 + 一键同步账本 + 群公告速览（仅群聊） -->
    <div v-if="activeFriend && activeFriend.group" class="cfw-group-meeting-bar">
      <button
        class="cfw-meeting-pill"
        :class="['mode-' + groupMeeting.mode, { 'is-muted': isGroupMuted }]"
        type="button"
        data-action="sync-group-ledger"
        :title="tr('点击手动同步加密账本 · ', 'Tap to sync group ledger · ') + groupMeeting.label"
        @click="manualSyncGroupLedger"
      >
        <span class="cfw-meeting-dot" aria-hidden="true"></span>
        <span>{{ meetingPillText }}</span>
        <RefreshCw :size="12" :class="{ 'cfw-spin': groupSyncing }" style="flex:none;opacity:.85" />
      </button>
      <div class="cfw-group-head-quick">
        <button v-if="hasCloudDrive" class="cfw-group-mini-btn" type="button" @click="openGroupDrive">☁️ {{ tr('云盘', 'Drive') }}</button>
        <button class="cfw-group-mini-btn" type="button" @click="openGroupSettings">⚙️ {{ t('group.manage') }}</button>
      </div>
    </div>
    <div v-if="activeFriend && activeFriend.group && (hasPinnedAnnouncement || announcementHistory.length)" class="cfw-group-announce-bar" :class="{ unread: isAnnouncementUnread, expanded: annExpanded }" data-testid="group-announce-banner">
      <div class="cfw-group-announce-head" @click="annExpanded = !annExpanded">
        <Megaphone :size="14" style="flex:none;color:var(--tg-accent-ink)" />
        <span class="cfw-ellipsis" style="flex:1">
          {{ hasPinnedAnnouncement ? activeFriend.announcement : (tr('历史公告：', 'Past announcement: ') + (announcementHistory[0]?.text || '')) }}
        </span>
        <span v-if="isAnnouncementUnread" class="cfw-announce-new-badge">{{ i18nT('group.newAnnouncementBadge') }}</span>
        <button class="cfw-announce-toggle-btn" type="button" :aria-label="annExpanded ? i18nT('group.collapseAnnouncement') : i18nT('group.expandAnnouncement')">
          <ChevronUp v-if="annExpanded" :size="15" />
          <ChevronDown v-else :size="15" />
        </button>
      </div>
      <div v-if="annExpanded" class="cfw-group-announce-body">
        <div v-if="hasPinnedAnnouncement" class="cfw-group-announce-full">{{ activeFriend.announcement }}</div>
        <div v-if="activeFriend.welcomeText" class="cfw-group-announce-welcome">🎉 {{ i18nT('group.welcomeLabel') }}：{{ activeFriend.welcomeText }}</div>
        <div class="cfw-group-announce-meta">
          <span>{{ announcementMetaText }}</span>
          <div class="cfw-group-announce-acts">
            <button v-if="isAnnouncementUnread" class="cfw-btn sm primary" type="button" data-action="ack-announcement" @click.stop="ackAnnouncement">{{ i18nT('group.ackAnnouncement') }}</button>
            <span v-else-if="hasPinnedAnnouncement" class="cfw-announce-read-label">✓ {{ i18nT('group.acknowledged') }}</span>
            <button v-if="announcementHistory.length" class="cfw-btn sm" type="button" @click.stop="annHistoryOpen = !annHistoryOpen">{{ i18nT('group.announcementHistory') }} ({{ announcementHistory.length }})</button>
          </div>
        </div>
        <div v-if="annHistoryOpen && announcementHistory.length" class="cfw-group-announce-history">
          <div v-for="hist in announcementHistory" :key="hist.id" class="cfw-group-announce-hist-item">
            <div class="cfw-group-announce-hist-meta">
              <span>{{ hist.authorNick || (hist.authorCode ? tr('路由号 ' + hist.authorCode, 'Route ' + hist.authorCode) : tr('管理员', 'Admin')) }}</span>
              <span>{{ formatAnnTime(hist.updatedAt) }}</span>
            </div>
            <div class="cfw-group-announce-hist-text">{{ hist.text }}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- 精简一键重连网络条（手机端进入会话详情后仍可见连接状态与一键重连，顺滑进退场） -->
    <Transition name="net-strip-slide">
      <button
        v-if="netBanner"
        class="cfw-net-strip"
        :class="netBanner.kind"
        type="button"
        @click="tapReconnect"
      >
        <WifiOff v-if="netBanner.kind !== 'connecting'" :size="14" style="flex:none" />
        <RefreshCw v-else :size="14" class="cfw-spin" style="flex:none" />
        <span>{{ netBanner.text }}</span>
      </button>
    </Transition>

    <!-- 待发队列提示条（已连网且当前会话有待补发消息时展示） -->
    <Transition name="net-strip-slide">
      <div v-if="!netBanner && queuedCount > 0" class="cfw-outbox-strip">
        <Clock :size="14" style="flex:none" />
        <span class="cfw-ellipsis" style="flex:1">{{ queuedCount }} 条消息待发出（对方上线后自动补发）</span>
        <button class="cfw-outbox-retry-btn" type="button" @click="retryOutbox">重试</button>
      </div>
    </Transition>

    <!-- TOFU 公钥异常变更安全阻断条（防魔改服 MITM） -->
    <div v-if="activeFriend && activeFriend.pubAlert" class="cfw-inline-action-strip danger cfw-pubalert">
      <span class="cfw-inline-strip-text">安全警报：对方加密公钥异常变更，请线下核对指纹后再继续</span>
      <div class="cfw-inline-strip-acts">
        <button class="cfw-btn sm" type="button" @click="pubAlertExpanded = !pubAlertExpanded">{{ pubAlertExpanded ? '收起对比' : '查看对比' }}</button>
        <button class="cfw-btn sm primary" type="button" @click="trustChangedKey">已核验·信任</button>
        <button class="cfw-btn sm" type="button" @click="dismissChangedKey">拒绝</button>
      </div>
      <div v-if="pubAlertExpanded" class="cfw-pubalert-compare">
        <div class="cfw-pubalert-col">
          <div class="cfw-pubalert-label">旧钉扎指纹</div>
          <code class="cfw-pubalert-fp">{{ pubAlertOldFp || '读取中…' }}</code>
        </div>
        <div class="cfw-pubalert-col">
          <div class="cfw-pubalert-label">当前新指纹</div>
          <code class="cfw-pubalert-fp new">{{ pubAlertNewFp || '读取中…' }}</code>
        </div>
        <p class="cfw-pubalert-hint">常见原因：对方换机或重装且未恢复加密备份，会生成新密钥；若对方确认设备未变，则存在服务器中间人风险。请用已信任的线下渠道核对两组指纹后再决定。</p>
      </div>
    </div>

    <!-- 对方已解除好友关系提示条 -->
    <div v-else-if="activeFriend && !activeFriend.group && activeFriend.removedByPeer" class="cfw-inline-action-strip muted-warn" data-testid="peer-removed-strip">
      <span class="cfw-inline-strip-text">对方已解除好友关系 · 消息可能无法送达</span>
      <div class="cfw-inline-strip-acts">
        <button class="cfw-btn sm danger" type="button" data-action="remove-contact" :data-contact-id="activeFriend.id" @click="removePeerContact">移除联系人</button>
      </div>
    </div>

    <!-- 双向好友握手等待对方确认提示条 -->
    <div v-else-if="activeFriend && !activeFriend.group && activeFriend.friendState === 'pending_ack'" class="cfw-inline-action-strip warn" data-testid="friend-pending-ack-strip">
      <span class="cfw-inline-strip-text">已向对方发送好友验证 · 对方上线后将自动完成双向同步</span>
      <div class="cfw-inline-strip-acts">
        <button class="cfw-btn sm primary" type="button" data-action="resend-friend-add" :data-contact-id="activeFriend.id" @click="resendFriendAdd">重新提醒</button>
      </div>
    </div>

    <!-- 双向同意转本地邀请条 -->
    <div v-else-if="activeFriend && !activeFriend.group && activeFriend.localInviteState === 'pending_in'" class="cfw-inline-action-strip info">
      <span class="cfw-inline-strip-text">对方邀请升级为本地 P2P 好友（同意后才互换本地昵称并开启直连）</span>
      <div class="cfw-inline-strip-acts">
        <button class="cfw-btn sm primary" type="button" @click="acceptLocalPromote">同意</button>
        <button class="cfw-btn sm" type="button" @click="rejectLocalPromote">暂不</button>
      </div>
    </div>
    <div v-else-if="activeFriend && !activeFriend.group && activeFriend.localInviteState === 'pending_out'" class="cfw-inline-action-strip subtle">
      <span class="cfw-inline-strip-text">已发出本地 P2P 好友邀请 · 等待对方同意（同意前不会泄露本地昵称与直连信息）</span>
      <div class="cfw-inline-strip-acts">
        <button class="cfw-btn sm" type="button" data-action="cancel-local-promote" :data-contact-id="activeFriend.id" @click="cancelLocalPromote">撤回邀请</button>
        <button class="cfw-btn sm primary" type="button" data-action="promote-to-local" :data-fp="activeFriend.fp" @click="resendLocalPromote">重发</button>
      </div>
    </div>

    <!-- 会话内搜索条（多维本地过滤：全部/图片/文件/语音/链接） -->
    <div v-if="state.chatSearchOpen" class="cfw-chat-search chat-search-bar" style="flex-wrap:wrap;gap:6px">
      <Search :size="16" style="color:var(--tg-muted)" />
      <input id="chatSearchInput" :value="state.chatSearchQuery" :placeholder="t('chat.search')" @input="onSearchInput" />
      <span>{{ (state.chatSearchQuery || (state.chatSearchFilter && state.chatSearchFilter !== 'all')) ? tr(matchedCount + ' 条匹配', matchedCount + ' matches') : '' }}</span>
      <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-chat-search" :aria-label="t('common.close')" @click="closeSearch">
        <X :size="16" />
      </button>
      <div class="cfw-search-filter-row" style="width:100%;display:flex;gap:6px;overflow-x:auto;padding-top:2px">
        <button
          v-for="sf in searchFilterOptions"
          :key="sf.id"
          type="button"
          class="cfw-btn sm"
          :class="(state.chatSearchFilter || 'all') === sf.id ? 'primary' : 'ghost'"
          style="padding:2px 8px;font-size:11.5px;border-radius:999px"
          @click="setSearchFilter(sf.id)"
        >{{ lang === 'en' ? sf.en : sf.zh }}</button>
      </div>
    </div>

    <!-- 消息时间线（连续分组、SVG 尾巴、内嵌时间与 SVG 双勾、1v1 去冗余头像、多选模式复选框） -->
    <div class="cfw-msg-stage">
      <!-- 账本补录提示胶囊 -->
      <Transition name="net-strip-slide">
        <div v-if="ledgerSyncBanner" class="cfw-ledger-sync-pill" @click="dismissLedgerBanner">
          <Sparkles :size="13" style="flex:none" />
          <span>✨ {{ tr(`已从账本同步补录 +${ledgerSyncBanner.count} 条记录`, `${t('group.ledgerSynced')} (+${ledgerSyncBanner.count})`) }}</span>
        </div>
      </Transition>

      <div ref="msgListEl" class="cfw-msg-scroll message-list" @scroll.passive="onMsgScroll" @click="onMsgListClick">
      <button
        v-if="hiddenTimelineCount > 0"
        class="cfw-btn sm"
        type="button"
        style="display:block;margin:8px auto 12px"
        @click="loadEarlierTimeline"
      >{{ tr('加载更早消息（还有 ' + hiddenTimelineCount + ' 条）', 'Load earlier (' + hiddenTimelineCount + ' more)') }}</button>
      <template v-if="timeline.length">
        <template v-for="item in timeline" :key="item.key">
          <div v-if="item.type === 'date'" class="cfw-date-divider date-divider">{{ item.label }}</div>

          <div v-else-if="item.type === 'welcome'" class="cfw-welcome-card" data-testid="group-welcome-card">
            <div class="cfw-welcome-title">🎉 {{ tr(`欢迎加入「${item.m.groupName || '群聊'}」`, `Welcome to "${item.m.groupName || 'Group'}"`) }}</div>
            <div v-if="item.m.welcomeText || item.m.text" class="cfw-welcome-body">{{ item.m.welcomeText || item.m.text }}</div>
            <div v-if="item.m.announcement" class="cfw-welcome-ann">📢 {{ i18nT('group.announcement') }}：{{ item.m.announcement }}</div>
          </div>

          <div
            v-else-if="item.type === 'media-grid'"
            class="cfw-msg-row message"
            :data-mid="item.m.mid || ('idx:' + item.idx)"
            :class="[
              {
                me: item.m.who === 'me',
                'group-cont': item.samePrev,
                'cfw-msg-new': newMsgKeys.has(item.key)
              },
              'pos-' + item.pos
            ]"
          >
            <div
              v-if="activeFriend.group && item.m.who !== 'me'"
              class="cfw-avatar xs"
              :style="[friendAvatarStyle, { visibility: item.showTail ? 'visible' : 'hidden' }]"
            >
              <span>{{ initialOf(item.m.from || displayName(activeFriend)) }}</span>
            </div>
            <div class="cfw-bubble message-bubble media-only">
              <div v-if="activeFriend.group && item.m.who !== 'me' && !item.samePrev && item.m.from" class="cfw-group-sender" style="padding:4px 6px 2px">
                <span>{{ item.m.from }}</span>
              </div>
              <div class="cfw-media-grid" :class="'cols-' + item.cols">
                <div
                  v-for="tile in item.tiles"
                  :key="tile.key"
                  class="cfw-media-tile"
                  @click.stop="onMediaClick(tile)"
                >
                  <img
                    v-if="tile.displayImg"
                    class="cfw-media-tile-img"
                    :class="{ 'is-blur-thumb': tile.isBlurThumb, 'is-sharp': !tile.isBlurThumb }"
                    :src="tile.displayImg"
                    loading="lazy"
                    alt="图片"
                    data-action="preview-image"
                  />
                  <span v-else class="cfw-media-tile-ph">{{ tile.mediaPlaceholder || '加载中…' }}</span>
                  <button
                    v-if="tile.m.who === 'me' && tile.receiptState === 'failed'"
                    class="cfw-media-tile-fail"
                    type="button"
                    aria-label="重新发送"
                    @click.stop="retryMessage(tile.m.mid)"
                  >!</button>
                </div>
              </div>
              <span class="cfw-msg-meta">
                <span>{{ item.m.time || '' }}</span>
                <template v-if="item.m.who === 'me'">
                  <CheckCheck v-if="item.receiptState === 'read'" :size="14" :stroke-width="2.2" class="cfw-rcpt-read" />
                  <CheckCheck v-else-if="item.receiptState === 'delivered'" :size="14" :stroke-width="2.2" class="cfw-rcpt-delivered" />
                  <Check v-else-if="item.receiptState === 'sent'" :size="13" :stroke-width="2.2" class="cfw-rcpt-sent" />
                  <AlertCircle v-else-if="item.receiptState === 'failed'" :size="13" :stroke-width="2.2" class="cfw-rcpt-failed" />
                  <Clock v-else :size="11" :stroke-width="2.1" class="cfw-rcpt-sending" />
                </template>
              </span>
            </div>
          </div>

          <div
            v-else
            class="cfw-msg-row message"
            :data-mid="item.m.mid || ('idx:' + item.idx)"
            :class="[
              {
                me: item.m.who === 'me',
                'group-cont': item.samePrev,
                'cfw-msg-new': newMsgKeys.has(item.key),
                'msg-ledger-sync': !!item.m.ledgerSynced,
                'cfw-mention-flash': highlightedMid && highlightedMid === (item.m.mid || ('idx:' + item.idx)),
                'batch-row': batchMode,
                'msg-batch-selected': batchMode && isBatchSelected(item)
              },
              'pos-' + item.pos
            ]"
            @click="onRowBatchClick(item)"
          >
            <!-- 多选模式左侧复选框 -->
            <button
              v-if="batchMode && !item.m.recall && !item.m.burned"
              class="cfw-batch-check"
              :class="{ checked: isBatchSelected(item) }"
              type="button"
              role="checkbox"
              :aria-checked="isBatchSelected(item)"
              data-action="batch-toggle-item"
              :data-mid="item.batchKey"
              @click.stop="toggleBatchItem(item)"
            >
              <Check v-if="isBatchSelected(item)" :size="13" :stroke-width="3" />
            </button>

            <!-- 仅群聊显示对方头像，且只在每组最后一条可见 -->
            <div
              v-if="activeFriend.group && item.m.who !== 'me'"
              class="cfw-avatar xs"
              :style="[friendAvatarStyle, { visibility: item.showTail ? 'visible' : 'hidden' }]"
            >
              <span>{{ initialOf(item.m.from || displayName(activeFriend)) }}</span>
            </div>

            <div
              class="cfw-bubble message-bubble"
              :class="{ 'sticker-only': item.stickerOnly, 'media-only': item.mediaOnly, 'ai-bot-bubble': !!item.m.isAiBot, 'msg-burned': !!item.m.burned }"
              :data-msg-sheet="(batchMode || item.m.recall || item.m.burned) ? undefined : item.idx"
              @click="onBubbleClick($event, item)"
            >
              <!-- Telegram 9x16 贝塞尔气泡尾巴 -->
              <svg v-if="item.showTail && !item.stickerOnly && !item.mediaOnly" class="cfw-tail" viewBox="0 0 9 16" aria-hidden="true">
                <path fill="currentColor" d="M8.5 0v16H0c3.6-.6 6.2-3.4 7-7.4C7.5 6 8 3 8.5 0z" />
              </svg>

              <template v-if="item.m.recall">
                <i style="opacity:.7">{{ item.m.who === 'me' ? (i18nT('chat.recalledSelf') || '你撤回了一条消息') : (lang === 'en' ? 'This message was recalled' : '此消息已撤回') }}</i>
                <button
                  v-if="hasReedit(item.m)"
                  type="button"
                  class="cfw-btn ghost sm cfw-reedit-btn"
                  style="padding:1px 6px;margin-left:6px;font-size:12px;color:var(--tg-accent-ink)"
                  @click.stop="onReedit(item.idx)"
                >{{ i18nT('chat.reedit') || '重新编辑' }}</button>
                <span class="cfw-meta-spacer" aria-hidden="true"></span>
              </template>

              <template v-else-if="item.m.burned">
                <span class="msg-burned-text">🔥 {{ i18nT('burn.burned') }}</span>
                <span class="cfw-meta-spacer" aria-hidden="true"></span>
              </template>

              <template v-else>
                <!-- 群聊发送者名称 / AI 徽标 -->
                <div v-if="activeFriend.group && item.m.who !== 'me' && !item.samePrev && item.m.from" class="cfw-group-sender">
                  <span>{{ item.m.from }}</span>
                  <span v-if="item.m.isAiBot" class="cfw-ai-tag">AI 显式触发</span>
                </div>

                <!-- 引用块（点击平滑回滚定位原消息） -->
                <div
                  v-if="item.m.replyTo && item.m.replyTo.preview"
                  class="cfw-quote-box"
                  :style="item.m.replyTo.id ? 'cursor:pointer' : ''"
                  @click.stop="jumpToReply(item.m.replyTo)"
                >
                  <div class="cfw-quote-nick">{{ item.m.replyTo.nick || '回复' }}</div>
                  <div class="cfw-quote-text">{{ String(item.m.replyTo.preview).slice(0, 80) }}</div>
                </div>

                <!-- 阅后即焚媒体卡片（media-relay burn-on-fetch） -->
                <button
                  v-if="item.m.burnClip"
                  class="cfw-burn-clip-card"
                  :class="{ burned: !!item.m.burnClip.burned }"
                  type="button"
                  :disabled="!!item.m.burnClip.burned"
                  @click.stop="onOpenBurnClip(item.m.burnClip)"
                >
                  <Flame :size="16" style="flex:none" />
                  <span class="cfw-burn-clip-meta">
                    <strong>{{ item.m.burnClip.burned ? '已焚毁 · 阅后即焚媒体' : '🔥 阅后即焚媒体 · 点击解密查看一次' }}</strong>
                    <small>{{ item.m.burnClip.name || (item.m.burnClip.kind === 'video' ? '加密视频片段' : '加密语音片段') }}</small>
                  </span>
                </button>

                <!-- 群加密云盘文件分享卡片 -->
                <button
                  v-if="item.m.driveFile"
                  class="cfw-drive-share-card"
                  type="button"
                  @click.stop="onDownloadSharedDrive(item.m.driveFile)"
                >
                  <Cloud :size="16" style="flex:none" />
                  <span class="cfw-burn-clip-meta">
                    <strong>{{ item.m.driveFile.name || '云盘加密文件' }}</strong>
                    <small>AES-256-GCM 端侧加密 · 点击解密下载</small>
                  </span>
                  <Download :size="14" style="flex:none" />
                </button>

                <!-- 微信风格语音消息条（波形 + 1x/1.5x/2x 倍速 + 听筒/扬声器切换） -->
                <div v-if="item.m.audio" class="cfw-voice-bubble" style="display:flex;align-items:center;gap:7px;min-width:176px;margin-bottom:2px" @click.stop>
                  <button
                    type="button"
                    class="cfw-btn ghost sm cfw-voice-play-btn"
                    style="width:28px;height:28px;border-radius:50%;padding:0;display:inline-flex;align-items:center;justify-content:center;background:rgba(42,171,238,.18)"
                    @click.stop="toggleVoicePlay(item)"
                  >{{ activeVoiceId === item.key ? '⏸' : '▶' }}</button>
                  <span class="cfw-voice-bars" style="display:inline-flex;align-items:center;gap:2px;height:22px;flex:1">
                    <span
                      v-for="(bar, bi) in voiceWaveformOf(item.m)"
                      :key="bi"
                      style="display:inline-block;width:2.5px;border-radius:2px;background:currentColor;opacity:.75"
                      :style="{ height: Math.max(4, Math.round(bar * 0.2)) + 'px' }"
                    ></span>
                  </span>
                  <span style="font-size:11.5px;opacity:.8">{{ voiceDurationOf(item.m) }}</span>
                  <button type="button" class="cfw-btn ghost sm" style="padding:2px 5px;font-size:11px;min-width:28px" @click.stop="cycleVoiceRate">{{ voiceRateLabel }}</button>
                  <button type="button" class="cfw-btn ghost sm" style="padding:2px 5px;font-size:11px" :title="voiceAudioRoute === 'earpiece' ? '听筒播放' : '扬声器播放'" @click.stop="toggleVoiceRoute">{{ voiceAudioRoute === 'earpiece' ? '🎧' : '🔊' }}</button>
                </div>
                <div v-else-if="item.m.text === '[语音]'" style="display:inline-flex;align-items:center;gap:6px;font-size:13.5px;opacity:.85">
                  <Mic :size="15" /> <span>语音消息（本地未缓存）</span>
                </div>

                <!-- 贴纸 / 视频 / 图片 -->
                <img v-if="item.whaleSticker" class="sticker-img" :src="item.whaleSticker.src" :alt="item.whaleSticker.label" />
                <img v-else-if="item.m.sticker && item.m.img" class="sticker-img" :src="item.m.img" alt="表情包" data-action="preview-image" @click.stop="previewImg(item.m.img)" />
                <video v-else-if="item.isVideo && item.m.fileData" class="msg-media-img" :src="item.m.fileData" controls preload="metadata"></video>
                <div v-else-if="item.displayImg" class="cfw-media-box" :style="item.mediaAspectStyle">
                  <img
                    class="msg-media-img"
                    :class="{ 'is-blur-thumb': item.isBlurThumb, 'is-sharp': !item.isBlurThumb }"
                    :src="item.displayImg"
                    loading="lazy"
                    alt="图片"
                    data-action="preview-image"
                    @click.stop="onMediaClick(item)"
                  />
                  <span v-if="item.isBlurThumb" class="cfw-media-blur-badge">{{ item.tx === 'pulling' ? tr('加载中…', 'Loading…') : (item.tx === 'waiting' ? tr('等待上线', 'Waiting') : tr('原图', 'HD')) }}</span>
                </div>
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
                  class="cfw-btn sm cfw-bubble-file-btn"
                  type="button"
                  @click.stop="onFileClick(item)"
                >
                  <FileText :size="15" />
                  <span style="max-width:170px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ item.m.file.name || '文件' }}</span>
                  <small style="opacity:.8">{{ item.m.file.size || '' }}{{ item.fileStateLabel }}</small>
                </button>

                <!-- 合并转发聊天记录卡片 -->
                <div v-if="item.forwardCard" class="cfw-forward-card" style="border:1px solid rgba(128,128,128,.28);border-radius:10px;padding:8px 10px;margin:2px 0;background:rgba(128,128,128,.08);min-width:190px">
                  <div style="font-weight:600;font-size:13px;margin-bottom:4px">📋 {{ item.forwardCard.title }}</div>
                  <div
                    v-for="(fi, fIdx) in item.forwardCard.items.slice(0, 4)"
                    :key="fIdx"
                    style="font-size:12px;opacity:.82;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
                  >{{ fi.sender ? fi.sender + ': ' : '' }}{{ fi.text }}</div>
                  <div style="font-size:11px;opacity:.6;margin-top:4px;border-top:1px solid rgba(128,128,128,.18);padding-top:3px">
                    {{ tr(`聊天记录 · 共 ${item.forwardCard.count} 条`, `Chat History · ${item.forwardCard.count} messages`) }}
                  </div>
                </div>

                <!-- 文本正文（安全 Markdown 渲染 + @提及高亮 + 代码块高亮；纯文本零开销直出） -->
                <template v-if="item.showText && !item.forwardCard">
                  <div v-if="item.hasMarkdown" class="md-body" v-html="item.mdHtml"></div>
                  <span v-else-if="item.hasMentions" class="cfw-mention-text" v-html="item.mentionHtml"></span>
                  <span v-else>{{ item.m.text }}</span>
                  <small v-if="item.m.edited" class="msg-edited-tag">({{ i18nT('msg.edited') }})</small>
                </template>
                <div v-if="item.burnBadgeText" class="msg-burn-badge" data-testid="msg-burn-badge">
                  🔥 {{ item.burnBadgeText }}
                </div>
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
                      <CheckCheck v-if="item.receiptState === 'read'" :size="14" :stroke-width="2.2" class="cfw-rcpt-read" />
                      <CheckCheck v-else-if="item.receiptState === 'delivered'" :size="14" :stroke-width="2.2" class="cfw-rcpt-delivered" />
                      <Check v-else-if="item.receiptState === 'sent'" :size="13" :stroke-width="2.2" class="cfw-rcpt-sent" />
                      <AlertCircle v-else-if="item.receiptState === 'failed'" :size="13" :stroke-width="2.2" class="cfw-rcpt-failed" />
                      <Clock v-else :size="11" :stroke-width="2.1" class="cfw-rcpt-sending" />
                    </template>
                  </span>
                </div>
              </template>

              <!-- 气泡右下角内嵌时间 + SVG 双勾（无反应行时） -->
              <span v-if="!item.reactions.length" class="cfw-msg-meta">
                <span>{{ item.m.time || '' }}</span>
                <template v-if="item.m.who === 'me'">
                  <CheckCheck v-if="item.receiptState === 'read'" :size="14" :stroke-width="2.2" class="cfw-rcpt-read" />
                  <CheckCheck v-else-if="item.receiptState === 'delivered'" :size="14" :stroke-width="2.2" class="cfw-rcpt-delivered" />
                  <Check v-else-if="item.receiptState === 'sent'" :size="13" :stroke-width="2.2" class="cfw-rcpt-sent" />
                  <AlertCircle v-else-if="item.receiptState === 'failed'" :size="13" :stroke-width="2.2" class="cfw-rcpt-failed" />
                  <Clock v-else :size="11" :stroke-width="2.1" class="cfw-rcpt-sending" />
                </template>
              </span>
            </div>
            <button
              v-if="item.m.who === 'me' && !item.m.recall && !item.m.burned && item.receiptState === 'failed'"
              class="cfw-msg-fail-btn"
              type="button"
              data-action="retry-msg"
              :data-mid="item.m.mid || ''"
              :title="tr('发送失败 · 点击重发', 'Send failed · Tap to retry')"
              :aria-label="tr('发送失败，点击重发', 'Send failed, tap to retry')"
              @click.stop="retryMessage(item.m.mid)"
            >!</button>
          </div>
        </template>
      </template>

      <div v-else class="cfw-empty-state" style="margin:auto">
        <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
        <p>{{ state.chatSearchQuery ? tr('没有匹配的消息', 'No matching messages') : t('chat.empty') }}</p>
        <button v-if="state.chatSearchQuery" class="cfw-btn primary sm" type="button" @click="closeSearch">{{ tr('清除搜索', 'Clear Search') }}</button>
      </div>
      <button
        v-if="hiddenNewerCount > 0"
        class="cfw-btn sm"
        type="button"
        style="display:block;margin:8px auto 10px"
        @click="scrollToBottom(true)"
      >{{ tr('下方还有 ' + hiddenNewerCount + ' 条较新消息 · 定位最新', hiddenNewerCount + ' newer messages · Jump to latest') }}</button>
      </div>

      <!-- 右下角悬浮球栈：未读 @我 定位胶囊 + 回到底部 -->
      <div class="cfw-stage-fabs">
        <Transition name="fade">
          <button
            v-if="unreadMentions.length > 0"
            class="cfw-mention-jump-fab"
            type="button"
            data-testid="mention-jump-pill"
            :aria-label="i18nT('group.mentionJumpTitle')"
            @click="jumpToUnreadMention"
          >
            <span class="cfw-mention-jump-at">@</span>
            <span v-if="unreadMentions.length > 1" class="cfw-mention-jump-count">{{ unreadMentions.length > 99 ? '99+' : unreadMentions.length }}</span>
          </button>
        </Transition>
        <Transition name="fade">
          <button
            v-if="showScrollBottom || unreadBelow > 0"
            class="cfw-scroll-bottom-fab"
            type="button"
            aria-label="回到底部"
            @click="scrollToBottom(true)"
          >
            <span v-if="unreadBelow > 0" class="cfw-scroll-badge">{{ unreadBelow > 99 ? '99+' : unreadBelow }}</span>
            <ArrowDown :size="18" :stroke-width="2.2" />
          </button>
        </Transition>
      </div>
    </div>

    <!-- 一次性阅后即焚解密播放浮层 -->
    <div v-if="burnPreview" class="cfw-burn-player-bar">
      <div class="cfw-burn-player-head">
        <span>🔥 阅后即焚一次性播放（关闭后立即销毁）· {{ burnPreview.name }}</span>
        <button class="cfw-icon-btn" style="width:28px;height:28px" type="button" aria-label="关闭并销毁" @click="closeBurnPreview"><X :size="15" /></button>
      </div>
      <video v-if="burnPreview.kind === 'video'" :src="burnPreview.blobUrl" controls autoplay playsinline class="cfw-burn-video"></video>
      <audio v-else :src="burnPreview.blobUrl" controls autoplay style="width:100%;height:36px"></audio>
    </div>

    <!-- 显式 @Bot 隐私边界提示条 -->
    <div v-if="showAiBotWarning && !batchMode" class="cfw-aibot-privacy-strip">
      <span>⚠️ {{ t('mod.aiBotWarning') }}</span>
    </div>

    <!-- @成员 / @所有人 / @Bot 提及浮层 -->
    <div v-if="mentionCandidates.length && !batchMode" class="cfw-mention-popup" data-testid="mobile-mention-popup">
      <button
        v-for="cand in mentionCandidates"
        :key="cand.key"
        class="cfw-mention-item"
        :class="{ bot: cand.isBot, all: cand.isAll }"
        type="button"
        @click="applyMention(cand)"
      >
        <span class="cfw-mention-name">{{ cand.label }}</span>
        <span class="cfw-mention-sub">{{ cand.sub }}</span>
      </button>
    </div>

    <!-- 群禁言 / 主持人离线暂停锁定条 -->
    <div v-if="isGroupComposerLocked && !batchMode" class="cfw-quiet-lock-bar" :class="{ 'is-muted': isGroupMuted }" data-testid="group-lock-bar">
      <span>{{ groupLockNoticeText }}</span>
    </div>

    <!-- 引用回复条 -->
    <div v-if="uiStore.replyTo && !batchMode" class="cfw-reply-bar">
      <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
        {{ t('chat.reply') }} <b style="color:var(--tg-accent-ink)">{{ uiStore.replyTo.nick }}</b>：{{ uiStore.replyTo.preview }}
      </div>
      <button class="cfw-icon-btn" style="width:28px;height:28px" type="button" data-action="mob-reply-clear" :aria-label="t('common.cancel')" @click="clearReply">
        <X :size="15" />
      </button>
    </div>

    <!-- 多选批量操作底栏（替换输入框） -->
    <div v-if="batchMode" class="cfw-batch-bar" role="toolbar" :aria-label="t('batch.select')" data-testid="cfw-batch-bar">
      <span class="cfw-batch-count">{{ t('batch.selected', { count: batchSelectedCount }) }}</span>
      <div class="cfw-batch-actions">
        <button
          class="cfw-batch-btn primary"
          type="button"
          data-action="batch-forward"
          :disabled="batchSelectedCount === 0"
          @click="openBatchForward"
        >
          <Forward :size="15" />
          <span>{{ t('batch.mergeForward') }}</span>
        </button>
        <button
          class="cfw-batch-btn"
          type="button"
          data-action="batch-save-media"
          :disabled="batchSelectedCount === 0"
          @click="runBatchSaveMedia"
        >
          <Download :size="15" />
          <span>{{ tr('存媒体', t('batch.exportMedia')) }}</span>
        </button>
        <button
          class="cfw-batch-btn danger"
          type="button"
          data-action="batch-delete"
          :disabled="batchSelectedCount === 0"
          @click="runBatchDelete"
        >
          <Trash2 :size="15" />
          <span>{{ t('common.delete') }}</span>
        </button>
        <button
          class="cfw-batch-btn ghost"
          type="button"
          data-action="batch-cancel"
          @click="exitBatch"
        >
          <span>{{ t('common.cancel') }}</span>
        </button>
      </div>
    </div>

    <!-- Telegram 悬浮智能输入栏：左回形针 + 可选即焚媒体 + 宽敞全宽输入框（内嵌笑脸 / 录音脉冲条） + 右侧 Mic/Send 智能切换 -->
    <form v-else id="composer" class="cfw-composer" :class="{ 'drawer-open': state.stickerOpen, locked: isGroupComposerLocked }" @submit.prevent="onSend">
      <div class="cfw-composer-pill" :class="{ recording: uiStore.voiceRecording }">
        <button v-show="!uiStore.voiceRecording" class="cfw-icon-btn" style="width:36px;height:36px" type="button" data-action="pick-file" :aria-label="t('chat.sendFile')" :disabled="isGroupComposerLocked" @click="pickFile">
          <Paperclip :size="20" :stroke-width="1.9" />
        </button>
        <button
          v-if="hasMediaRelay && !uiStore.voiceRecording"
          class="cfw-icon-btn cfw-burn-btn"
          style="width:34px;height:34px"
          type="button"
          data-action="pick-burn-media"
          :aria-label="t('mod.burnMedia')"
          :title="'🔥 ' + t('mod.burnMedia')"
          :disabled="isGroupComposerLocked"
          @click="pickBurnMedia"
        >
          <Flame :size="18" :stroke-width="2" />
        </button>
        <textarea
          v-show="!uiStore.voiceRecording"
          id="messageInput"
          ref="composerInputRef"
          v-model="draftText"
          rows="1"
          autocomplete="off"
          :disabled="isGroupComposerLocked"
          :placeholder="composerPlaceholder"
          @input="onMsgInput"
          @keydown="onComposerKeydown"
          @click="onComposerTap"
          @focus="onComposerFocus"
        ></textarea>
        <button
          v-show="!uiStore.voiceRecording"
          class="cfw-icon-btn"
          :class="{ active: state.stickerOpen }"
          style="width:36px;height:36px"
          type="button"
          data-action="toggle-stickers"
          :aria-label="tr('表情包', 'Stickers')"
          :disabled="isGroupComposerLocked"
          @click="toggleStickers"
        >
          <Smile :size="20" :stroke-width="1.9" />
        </button>

        <div v-if="uiStore.voiceRecording" class="cfw-voice-rec-bar" :class="{ 'slide-cancel': voiceSlideCancelled }">
          <span class="cfw-voice-rec-dot" aria-hidden="true"></span>
          <span class="cfw-voice-rec-time">{{ voiceElapsedText }}</span>
          <span class="cfw-voice-rec-hint">{{ voiceSlideCancelled ? tr('松手取消发送', 'Release to cancel') : tr('上滑取消 · 松手/点击发送', 'Slide up to cancel · Tap to send') }}</span>
          <button class="cfw-voice-cancel-btn" type="button" data-action="mob-voice-cancel" @click="cancelVoice">{{ t('common.cancel') }}</button>
        </div>
      </div>

      <button v-if="hasDraft && !uiStore.voiceRecording" class="cfw-send-orb" type="submit" :aria-label="t('chat.send')" :disabled="isGroupComposerLocked">
        <ArrowUp :size="20" :stroke-width="2.4" />
      </button>
      <button
        v-else
        id="mobVoiceRecBtn"
        class="cfw-send-orb"
        :class="uiStore.voiceRecording ? 'recording' : 'mic-idle'"
        type="button"
        data-action="mob-voice-rec"
        :aria-label="uiStore.voiceRecording ? tr('停止并发送语音', 'Stop & Send Voice') : t('chat.voiceRecord')"
        :disabled="isGroupComposerLocked"
        @pointerdown="onVoicePointerDown"
        @pointermove="onVoicePointerMove"
        @pointerup="onVoicePointerUp"
        @pointercancel="onVoicePointerCancel"
        @click="onVoiceClick"
      >
        <Square v-if="uiStore.voiceRecording" :size="16" fill="currentColor" />
        <Mic v-else :size="20" :stroke-width="1.9" />
      </button>
    </form>
    <input ref="burnFileInputRef" type="file" accept="audio/*,video/*" style="display:none" @change="onBurnFilePicked" />

    <!-- Telegram 无框贴纸与 Emoji 抽屉（纯 Lucide Tab 图标） -->
    <div v-if="state.stickerOpen && stickers && !batchMode" class="cfw-sticker-drawer sticker-drawer">
      <div class="cfw-sticker-tabs">
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'whale' }" type="button" data-action="sticker-tab" data-tab="whale" @click="setStickerTab('whale')">
          <Sparkles :size="14" /> {{ tr('泡泡鲸', 'Whale') }}
        </button>
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'emoji' }" type="button" data-action="sticker-tab" data-tab="emoji" @click="setStickerTab('emoji')">
          <Smile :size="14" /> {{ tr('常用表情', 'Emoji') }}
        </button>
        <button class="cfw-sticker-tab" :class="{ active: state.stickerTab === 'custom' }" type="button" data-action="sticker-tab" data-tab="custom" @click="setStickerTab('custom')">
          <Star :size="14" /> {{ tr('我的收藏', 'Saved') }}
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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { AlertCircle, ArrowDown, ArrowUp, Check, CheckCheck, ChevronDown, ChevronLeft, ChevronUp, Clock, Cloud, Download, FileText, Flame, Forward, Megaphone, Mic, MoreVertical, Paperclip, Phone, Plus, RefreshCw, Search, Settings, Smile, Sparkles, Square, Star, Trash2, Video, WifiOff, X } from 'lucide-vue-next';
import { avatarGradient, bumpUI, eng, openUiModal, t, tr, uiStore } from '../store';

const props = defineProps({
  isTablet: { type: Boolean, default: false }
});

const msgListEl = ref(null);
const composerInputRef = ref(null);
const draftText = ref('');
const pubAlertExpanded = ref(false);
const pubAlertOldFp = ref('');
const pubAlertNewFp = ref('');
const hasDraft = computed(() => draftText.value.trim().length > 0);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const lang = computed(() => {
  void uiStore.tick;
  return state.value.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
});
function i18nT(key, params = {}) {
  return window.CFWi18n?.t ? window.CFWi18n.t(key, params, lang.value) : key;
}
function formatBurnShort(sec) {
  const n = Number(sec) || 0;
  if (n <= 0) return '';
  if (n >= 3600) return Math.round(n / 3600) + 'h';
  if (n >= 60) return Math.round(n / 60) + 'm';
  return n + 's';
}
const isLocal = computed(() => state.value.activeWsId === 'local');
const stickers = computed(() => { void uiStore.tick; return window.CFWStickers || null; });
const customStickers = computed(() => { void uiStore.tick; return stickers.value ? stickers.value.listCustom() : []; });

const activeFriend = computed(() => {
  void uiStore.tick;
  const hit = (state.value.friends || []).find(f => f.id === state.value.chatId) || null;
  return hit ? { ...hit } : null;
});

const activeBurnSec = computed(() => {
  void uiStore.tick;
  const fid = activeFriend.value?.id;
  const sess = fid ? state.value.sessions?.[fid] : null;
  if (sess && sess.burnSec !== undefined && sess.burnSec !== null) {
    return Number(sess.burnSec) || 0;
  }
  return Number(state.value.composerBurnSec) || 0;
});
const burnBadgeShort = computed(() => formatBurnShort(activeBurnSec.value));

const friendAvatarStyle = computed(() => {
  const f = activeFriend.value;
  if (!f || f.whale || (!f.group && f.space?.avatarImg)) return {};
  return { background: avatarGradient(f.id) };
});

const otherUnread = computed(() => {
  void uiStore.tick;
  const curId = state.value.chatId;
  const e = eng();
  if (e && typeof e.countMobileWorkspaceAlertableUnread === 'function') {
    const filteredSessions = {};
    for (const [id, s] of Object.entries(state.value.sessions || {})) {
      if (id !== curId) filteredSessions[id] = s;
    }
    return e.countMobileWorkspaceAlertableUnread({ friends: state.value.friends, sessions: filteredSessions });
  }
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
  if (f.typing) return t('chat.typing');
  if (f.group) {
    const cnt = f.roster ? Object.keys(f.roster).length : ((f.members || []).length + 1);
    return tr(`加密群聊 · ${cnt} 人`, `Encrypted Group · ${cnt}`);
  }
  return f.mode || tr('端到端加密', 'End-to-End Encrypted');
});

const hasCloudDrive = computed(() => { void uiStore.tick; return !!eng()?.hasActiveMod?.('cloud-drive'); });
const hasAiBot = computed(() => { void uiStore.tick; return !!eng()?.hasActiveMod?.('ai-bot'); });
const hasMediaRelay = computed(() => { void uiStore.tick; return !!eng()?.hasActiveMod?.('media-relay'); });

const groupMeeting = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  if (!f || !f.group) return { active: true, mode: 'meeting', canSend: true, muted: false, muteInfo: null, onlineHosts: [], label: '' };
  return eng()?.getGroupMeetingState?.(f) || { active: true, mode: 'meeting', canSend: true, muted: false, muteInfo: null, onlineHosts: [], label: tr('开会中', 'Meeting Active') };
});

const isGroupMuted = computed(() => !!(activeFriend.value?.group && groupMeeting.value.muted));

const annExpanded = ref(false);
const annHistoryOpen = ref(false);
const announcementHistory = computed(() => {
  const arr = activeFriend.value?.announcementHistory;
  return Array.isArray(arr) ? arr : [];
});
const hasPinnedAnnouncement = computed(() => Boolean(activeFriend.value?.group && activeFriend.value?.announcement && activeFriend.value?.announcementPinned !== false));
const currentAnnReadKey = computed(() => {
  const f = activeFriend.value;
  if (!f) return '';
  if (f.announcementId) return String(f.announcementId);
  if (f.announcement) return 'legacy:' + String(f.announcement);
  return '';
});
const isAnnouncementUnread = computed(() => {
  void uiStore.tick;
  if (!hasPinnedAnnouncement.value || !currentAnnReadKey.value) return false;
  const fid = activeFriend.value?.id;
  const sess = fid ? state.value.sessions?.[fid] : null;
  return !sess || sess.readAnnouncementId !== currentAnnReadKey.value;
});
const announcementMetaText = computed(() => {
  const f = activeFriend.value;
  if (!f) return i18nT('group.announcement');
  const who = f.announcementAuthorNick || (f.announcementAuthorCode ? tr('路由号 ' + f.announcementAuthorCode, 'Route ' + f.announcementAuthorCode) : '');
  const when = f.announcementUpdatedAt ? formatAnnTime(f.announcementUpdatedAt) : '';
  return [who, when].filter(Boolean).join(' · ') || i18nT('group.announcement');
});
function formatAnnTime(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '';
  try {
    return new Date(Number(ts)).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}
function ackAnnouncement() {
  const f = activeFriend.value;
  if (!f) return;
  eng()?.ackGroupAnnouncement?.(f.groupId || f.id);
  annExpanded.value = false;
  bumpUI();
}
watch(() => activeFriend.value?.id, () => {
  annExpanded.value = false;
  annHistoryOpen.value = false;
});

const meetingPillText = computed(() => {
  const m = groupMeeting.value;
  let base = '';
  if (m.mode === 'cloud') base = '☁️ ' + tr('云端账本常驻 · 24h 在线', t('group.cloudLedger'));
  else if (m.mode === 'meeting') base = '🟢 ' + tr(`主持人同步中 · ${(m.onlineHosts || []).length || 1} 位主持在线`, `Host Sync Active · ${(m.onlineHosts || []).length || 1}`);
  else if (m.mode === 'disbanded') base = '🚫 ' + tr('群聊已解散', 'Group Disbanded');
  else base = '🔇 ' + tr('等待主持人上线同步', 'Host Sync Paused · Waiting for host');
  return m.muted ? `${base} · 🔇 ${t('group.mutedBadge')}` : base;
});

const isGroupComposerLocked = computed(() => !!(activeFriend.value?.group && (groupMeeting.value.muted || !groupMeeting.value.canSend)));

const groupLockNoticeText = computed(() => {
  if (isGroupMuted.value) {
    const until = Number(groupMeeting.value?.muteInfo?.until) || 0;
    if (until > 0) {
      const tm = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `🔇 ${tr('你已被禁言', t('group.mutedNotice'))} · ${t('group.mutedUntil', { time: tm })}`;
    }
    return `🔇 ${tr('你已被禁言 · 暂时无法发送消息', t('group.mutedNotice'))}`;
  }
  if (groupMeeting.value.mode === 'disbanded') {
    return tr('🚫 该群聊已解散 · 仅可查阅历史消息', '🚫 This group has been disbanded · Read-only history');
  }
  return tr('🔇 当前等待主持人上线 · 群主/管理员/主持人上线后即可同步发言', '🔇 Waiting for a host · Sending unlocks when an owner/admin/host is online');
});

const composerPlaceholder = computed(() => {
  if (isGroupMuted.value) return t('group.mutedNotice');
  if (isGroupComposerLocked.value) return t('group.meetingQuiet');
  if (activeFriend.value && activeFriend.value.group) {
    return tr('输入加密群消息，支持 Markdown 与 @ 提及…', t('chat.placeholder'));
  }
  return t('chat.placeholder');
});

const batchMode = computed(() => {
  void uiStore.tick;
  return !!state.value.batchMode;
});
const batchSelectedSet = computed(() => {
  void uiStore.tick;
  return new Set(Array.isArray(state.value.batchSelectedMids) ? state.value.batchSelectedMids.map(String) : []);
});
const batchSelectedCount = computed(() => batchSelectedSet.value.size);
function isBatchSelected(item) {
  return !!(item && item.batchKey && batchSelectedSet.value.has(item.batchKey));
}
function toggleBatchItem(item) {
  if (!item || !item.batchKey || item.m?.recall || item.m?.burned) return;
  eng()?.toggleBatchSelect?.(item.batchKey);
  bumpUI();
}
function onRowBatchClick(item) {
  if (!batchMode.value) return;
  toggleBatchItem(item);
}
function openBatchForward() {
  if (batchSelectedCount.value === 0) return;
  openUiModal('batch-forward');
}
async function runBatchSaveMedia() {
  await eng()?.batchSaveMedia?.();
  bumpUI();
}
async function runBatchDelete() {
  await eng()?.batchDeleteMessages?.();
  bumpUI();
}
function exitBatch() {
  eng()?.exitBatchMode?.();
  bumpUI();
}
const mentionRenderOpts = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  const s = state.value;
  const myNick = isLocal.value ? (s.me?.localNick || s.me?.name || '') : (s.me?.name || '');
  const myCode = isLocal.value ? '' : (s.me?.code || '');
  const mentionNames = f?.group && f.roster && typeof f.roster === 'object'
    ? Object.values(f.roster).map(r => r && r.nick).filter(Boolean)
    : [];
  return { highlightMentions: true, myNick, myCode, mentionNames, highlightAll: true };
});
function renderMd(text, opts) {
  const e = eng();
  if (e && typeof e.renderMessageMarkdown === 'function') return e.renderMessageMarkdown(text, opts);
  if (window.CFWMarkdown && typeof window.CFWMarkdown.renderMarkdown === 'function') {
    return window.CFWMarkdown.renderMarkdown(text, opts);
  }
  return '';
}
// markdown 渲染 LRU：按 mid+myNick+text 缓存，长会话 tick 不再全量重算
const _mdCache = new Map();
const _MD_CACHE_MAX = 300;
function renderMdCached(m, text, opts) {
  const myNick = opts?.myNick ? String(opts.myNick) : '';
  const key = (m && m.mid ? String(m.mid) : ('t:' + String(text).length)) + String.fromCharCode(0) + myNick + String.fromCharCode(0) + String(text);
  const hit = _mdCache.get(key);
  if (hit !== undefined) { _mdCache.delete(key); _mdCache.set(key, hit); return hit; }
  const html = renderMd(text, opts);
  _mdCache.set(key, html);
  if (_mdCache.size > _MD_CACHE_MAX) _mdCache.delete(_mdCache.keys().next().value);
  return html;
}
function renderMentionsText(text, opts) {
  if (window.CFWMarkdown && typeof window.CFWMarkdown.renderMentions === 'function') {
    return window.CFWMarkdown.renderMentions(text, opts);
  }
  return '';
}

const ledgerSyncBanner = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  const b = state.value.lastLedgerSyncBanner;
  if (!f || !f.group || !b || !b.count) return null;
  const gid = f.groupId || f.id;
  if (b.gid !== gid) return null;
  return b;
});

const showAiBotWarning = computed(() => {
  if (!hasAiBot.value) return false;
  return /^@(?:bot|ai|助手)\b/i.test(draftText.value.trim());
});

const mentionCandidates = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  if (!f || isGroupComposerLocked.value) return [];
  const raw = draftText.value || '';
  const match = raw.match(/(?:^|\s)@([^\s@]{0,20})$/);
  if (!match) return [];
  const kw = String(match[1] || '').toLowerCase();
  const out = [];
  if (hasAiBot.value) {
    if (!kw || 'bot'.includes(kw) || 'ai'.includes(kw) || '助手'.includes(kw) || '泡泡鲸助手'.includes(kw)) {
      out.push({ key: '__bot__', insert: '@bot ', label: '🤖 @bot 泡泡鲸助手', sub: '显式触发 AI（离开 E2E 域）', isBot: true });
    }
  }
  if (f.group && f.roster && typeof f.roster === 'object') {
    const myFp = state.value.me?.fp || '';
    const GP = window.CFWGroupProtocol;
    if (GP && typeof GP.listMentionCandidates === 'function') {
      const list = GP.listMentionCandidates(f, { myFp, query: kw, includeAll: true });
      list.forEach((item) => {
        if (item.isAll) {
          out.push({
            key: item.key,
            insert: item.insert,
            label: '📢 ' + item.label,
            sub: i18nT('group.mentionAllHint'),
            isBot: false,
            isAll: true
          });
          return;
        }
        const roleTag = item.role === 'owner' ? '群主' : item.role === 'admin' ? '管理员' : item.role === 'host' ? '主持人' : '成员';
        const sub = item.code ? `${roleTag} · ${item.code}` : roleTag;
        out.push({ key: item.key, insert: item.insert, label: item.label, sub, isBot: false });
      });
    } else {
      Object.values(f.roster).forEach((rec) => {
        if (!rec || !rec.fp || rec.fp === myFp) return;
        const nick = String(rec.nick || rec.fp.slice(0, 8));
        const code = String(rec.code || '');
        if (kw && !nick.toLowerCase().includes(kw) && !code.toLowerCase().includes(kw)) return;
        const role = GP ? GP.getMemberRole(f, rec.fp) : 'member';
        const roleTag = role === 'owner' ? '群主' : role === 'admin' ? '管理员' : role === 'host' ? '主持人' : '成员';
        out.push({ key: rec.fp, insert: `@${nick} `, label: `@${nick}`, sub: code ? `${roleTag} · ${code}` : roleTag, isBot: false });
      });
    }
  }
  return out.slice(0, 8);
});

const groupSyncing = ref(false);
const burnFileInputRef = ref(null);
const burnPreview = ref(null);
// 时间线窗口化：首屏仅加载末尾 50 条，超过 200 条自动滑动窗口裁剪 off-screen DOM
const TIMELINE_PAGE = window.CFWChatMediaPerf?.DEFAULT_PAGE_SIZE || 50;
const MAX_DOM_WINDOW = window.CFWChatMediaPerf?.MAX_DOM_WINDOW || 200;
const timelineWindow = ref(null);
let autoPagingLock = false;
let msgScrollEndTimer = null;

function ensureTimelineWindow(total) {
  if (window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.normalizeWindowState === 'function') {
    return window.CFWChatMediaPerf.normalizeWindowState(timelineWindow.value, total, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW });
  }
  const t = Math.max(0, Number(total) || 0);
  const start = Math.max(0, t - TIMELINE_PAGE);
  return { startIdx: start, endIdx: t, total: t, pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW, hiddenBefore: start, hiddenAfter: 0 };
}

function loadEarlierTimeline() {
  const fid = activeFriend.value?.id;
  const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
  if (!msgs.length) return;
  const el = msgListEl.value;
  const prevHeight = el ? el.scrollHeight : 0;
  const prevTop = el ? el.scrollTop : 0;
  const cur = ensureTimelineWindow(msgs.length);
  const next = window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.shiftWindowOlder === 'function'
    ? window.CFWChatMediaPerf.shiftWindowOlder(cur, msgs.length, { step: TIMELINE_PAGE })
    : { ...cur, startIdx: Math.max(0, cur.startIdx - TIMELINE_PAGE) };
  if (next.startIdx === cur.startIdx && next.endIdx === cur.endIdx) return;
  timelineWindow.value = next;
  nextTick(() => {
    if (el) el.scrollTop = Math.max(0, prevTop + (el.scrollHeight - prevHeight));
  });
}

function loadNewerTimeline() {
  const fid = activeFriend.value?.id;
  const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
  if (!msgs.length) return;
  const el = msgListEl.value;
  const prevTop = el ? el.scrollTop : 0;
  const cur = ensureTimelineWindow(msgs.length);
  if (cur.hiddenAfter <= 0) return;
  const next = window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.shiftWindowNewer === 'function'
    ? window.CFWChatMediaPerf.shiftWindowNewer(cur, msgs.length, { step: TIMELINE_PAGE })
    : { ...cur, endIdx: msgs.length };
  if (next.startIdx === cur.startIdx && next.endIdx === cur.endIdx) return;
  timelineWindow.value = next;
  nextTick(() => {
    if (el) el.scrollTop = Math.max(0, prevTop);
  });
}

function buildMsgTimelineData(e, s, f, m, idx, posInfo, nowTs, mOpts, myFp) {
  const { samePrev, pos, showTail } = posInfo;
  const whaleSticker = m.stickerId && window.CFWStickers ? window.CFWStickers.getById(m.stickerId) : null;
  const stickerOnly = !m.recall && !m.replyTo && !m.file && !!(whaleSticker || (m.sticker && m.img));
  const mediaAtt = m.attachment && (m.attachment.kind === 'img' || m.attachment.kind === 'video') ? m.attachment : null;
  const isVideo = !!(m.attachment && m.attachment.kind === 'video');
  const tx = mediaAtt ? String(mediaAtt.transferState || '') : '';
  const pct = (tx === 'sending' || tx === 'receiving' || tx === 'pulling' || tx === 'paused') && mediaAtt?.progress != null ? ` ${mediaAtt.progress}%` : '';
  const thumb = mediaAtt ? e.mobileAttachmentThumbnailData(mediaAtt) : null;
  const displayImg = !stickerOnly && !isVideo ? (m.img || thumb || null) : (!m.fileData && thumb ? thumb : null);
  const isBlurThumb = Boolean(!m.img && displayImg && mediaAtt && mediaAtt.thumbnail && mediaAtt.thumbnail.tiny);
  if (!isVideo && m.who === 'them' && mediaAtt && mediaAtt.fileId && tx === 'ready' && !m.img && typeof e.scheduleProgressiveImagePull === 'function') {
    e.scheduleProgressiveImagePull(f.id, m);
  }
  const ratio = (window.CFWChatMediaPerf && mediaAtt && mediaAtt.thumbnail)
    ? window.CFWChatMediaPerf.computeAspectRatioStyle(mediaAtt.thumbnail)
    : null;
  const mediaAspectStyle = (isBlurThumb && ratio) ? { aspectRatio: String(ratio) } : undefined;
  const mediaOnly = !stickerOnly && !m.recall && !m.replyTo && !m.file && !!(displayImg || (isVideo && m.fileData)) && (!m.text || m.text === '[图片]' || m.text === '[表情包]' || String(m.text).startsWith('[视频]'));
  const txt = String(m.text || '');
  const showText = !!txt && !m.burnClip && !m.driveFile && !whaleSticker && !(m.sticker && txt === '[表情包]') && !((m.img || (mediaAtt && mediaAtt.kind === 'img')) && txt === '[图片]') && !(isVideo && txt.startsWith('[视频]')) && !(m.file && txt.startsWith('[文件]')) && txt !== '[语音]';
  const mediaPlaceholder = !displayImg && !m.fileData && mediaAtt
    ? (tx === 'failed' ? '媒体传输失败 · 点击重试' : tx === 'waiting' ? '等待对方上线后自动下载 · 点击重试' : tx === 'paused' ? `传输已暂停${pct}` : tx === 'pulling' ? `下载中${pct}…` : (m.who === 'me' ? `发送中${pct}…` : (isVideo ? '视频 · 点击加载' : '图片 · 点击查看原图')))
    : '';
  const canCancelWait = tx === 'waiting' && !!mediaAtt?.fileId;
  const fileStateLabel = m.file && !m.fileData ? (tx === 'failed' ? ' · 失败' : tx === 'waiting' ? ' · 等待上线' : tx === 'pulling' ? ` · ${pct}` : ' · 接收中') : '';
  const reactions = m.reactions
    ? Object.entries(m.reactions).filter(([, arr]) => Array.isArray(arr) && arr.length).map(([em, arr]) => ({ em, count: arr.length, mine: arr.includes(myFp) }))
    : [];
  let burnBadgeText = '';
  if (!m.burned && !m.recall) {
    if (Number(m.burnAt) > 0) {
      const remain = Math.max(1, Math.ceil((Number(m.burnAt) - nowTs) / 1000));
      burnBadgeText = lang.value === 'en' ? `${remain}s left` : `${remain}s 后焚毁`;
    } else if (Number(m.burnSec) > 0) {
      burnBadgeText = lang.value === 'en'
        ? `Burns in ${formatBurnShort(m.burnSec)}`
        : `${formatBurnShort(m.burnSec)} 后焚毁`;
    }
  }
  const batchKey = (m && m.mid) ? String(m.mid) : ('idx:' + idx);
  const hasMarkdown = !!(showText && !m.recall && !m.burned && window.CFWMarkdown && typeof window.CFWMarkdown.hasMarkdownSyntax === 'function' && window.CFWMarkdown.hasMarkdownSyntax(txt));
  const hasMentions = !!(showText && !hasMarkdown && !m.recall && !m.burned && window.CFWMarkdown && typeof window.CFWMarkdown.hasMentionSyntax === 'function' && window.CFWMarkdown.hasMentionSyntax(txt));
  const mdHtml = hasMarkdown ? renderMdCached(m, txt, mOpts) : '';
  const mentionHtml = hasMentions ? renderMentionsText(txt, mOpts) : '';
  const receiptState = (m.who === 'me')
    ? (window.CFWOutbox?.normalizeReceiptState ? window.CFWOutbox.normalizeReceiptState(m) : (m.read || m.receipt === 'read' ? 'read' : m.receipt === 'delivered' ? 'delivered' : m.receipt === 'sent' ? 'sent' : (m.receipt === 'failed' || m.receipt === 'blocked' ? 'failed' : (m.receipt === 'sending' ? 'sending' : 'delivered'))))
    : null;
  return {
    type: 'msg',
    key: 'm:' + (m.mid || idx),
    batchKey,
    receiptState,
    hasMarkdown,
    hasMentions,
    mdHtml,
    mentionHtml,
    m, idx, samePrev, pos, showTail,
    whaleSticker, stickerOnly, mediaOnly, isVideo, displayImg, isBlurThumb, tx, mediaAspectStyle, mediaPlaceholder, canCancelWait, fileStateLabel, showText, reactions, mediaAtt, burnBadgeText
  };
}

const timelineResult = computed(() => {
  void uiStore.tick;
  const e = eng();
  const s = state.value;
  const f = activeFriend.value;
  if (!f || !e) return { items: [], matched: 0, hidden: 0, hiddenAfter: 0 };
  const nowTs = Math.max(Date.now(), Number(s.burnTick) || 0);
  const msgs = s.sessions[f.id]?.messages || [];
  const q = s.chatSearchOpen ? String(s.chatSearchQuery || '').trim().toLowerCase() : '';
  const sf = s.chatSearchOpen && window.CFWChatSearchForward ? window.CFWChatSearchForward.normalizeFilter(s.chatSearchFilter || 'all') : 'all';
  const searchActive = Boolean(q || sf !== 'all');
  const sliced = (searchActive && window.CFWChatSearchForward && typeof window.CFWChatSearchForward.searchSessionMessages === 'function')
    ? (() => {
        const res = window.CFWChatSearchForward.searchSessionMessages(msgs, { query: q, filter: sf });
        return { entries: res.entries, matched: res.total, hiddenBefore: 0, hiddenAfter: 0 };
      })()
    : (window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.sliceWindowEntries === 'function')
    ? window.CFWChatMediaPerf.sliceWindowEntries(msgs, timelineWindow.value, { query: q, pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW })
    : (() => {
        const list = q ? msgs.map((m, i) => ({ m, i })).filter(en => String(en.m?.text || '').toLowerCase().includes(q)) : msgs.slice(Math.max(0, msgs.length - TIMELINE_PAGE)).map((m, k) => ({ m, i: Math.max(0, msgs.length - TIMELINE_PAGE) + k }));
        return { entries: list, matched: q ? list.length : msgs.length, hiddenBefore: q ? 0 : Math.max(0, msgs.length - list.length), hiddenAfter: 0 };
      })();

  const grouped = (!q && window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.groupConsecutiveMediaEntries === 'function')
    ? window.CFWChatMediaPerf.groupConsecutiveMediaEntries(sliced.entries, { batchMode: batchMode.value })
    : sliced.entries.map(entry => ({ kind: 'single', entry }));

  const items = [];
  let lastDay = '';
  const myFp = String(s.me?.fp || 'me');
  const mOpts = mentionRenderOpts.value;

  grouped.forEach((gEntry, gIdx) => {
    const isGrid = gEntry.kind === 'media-grid';
    const entry = isGrid ? gEntry.last : gEntry.entry;
    const { m, i: idx } = entry;
    const firstM = isGrid ? gEntry.first.m : m;
    if (!isGrid && m && (m.who === 'system' || m.kind === 'group-welcome')) {
      items.push({ type: 'welcome', key: 'w:' + (m.mid || idx), m, idx });
      return;
    }
    const day = firstM.ts ? e.formatDateDivider(firstM.ts) : '';
    if (day && day !== lastDay) {
      lastDay = day;
      items.push({ type: 'date', key: 'd:' + day + ':' + idx, label: day });
    }
    const prevObj = gIdx > 0 ? grouped[gIdx - 1] : null;
    const nextObj = gIdx < grouped.length - 1 ? grouped[gIdx + 1] : null;
    const prev = prevObj ? (prevObj.kind === 'media-grid' ? prevObj.last.m : prevObj.entry.m) : null;
    const next = nextObj ? (nextObj.kind === 'media-grid' ? nextObj.first.m : nextObj.entry.m) : null;
    const prevDay = prev?.ts ? e.formatDateDivider(prev.ts) : '';
    const nextDay = next?.ts ? e.formatDateDivider(next.ts) : '';
    const samePrev = !!(prev && prev.who === firstM.who && prevDay === day && (!firstM.ts || !prev.ts || Math.abs(firstM.ts - prev.ts) <= 180000));
    const sameNext = !!(next && next.who === m.who && nextDay === day && (!m.ts || !next.ts || Math.abs(next.ts - m.ts) <= 180000));
    const pos = !samePrev && !sameNext ? 'single' : !samePrev && sameNext ? 'first' : samePrev && sameNext ? 'mid' : 'last';
    const showTail = pos === 'single' || pos === 'last';

    if (isGrid) {
      const tiles = gEntry.items.map(it => buildMsgTimelineData(e, s, f, it.m, it.i, { samePrev, pos, showTail }, nowTs, mOpts, myFp));
      const lastTile = tiles[tiles.length - 1];
      items.push({
        type: 'media-grid',
        key: 'mg:' + (firstM.mid || idx),
        cols: gEntry.cols,
        tiles,
        m,
        idx,
        samePrev,
        pos,
        showTail,
        receiptState: lastTile ? lastTile.receiptState : null
      });
      return;
    }

    const builtItem = buildMsgTimelineData(e, s, f, m, idx, { samePrev, pos, showTail }, nowTs, mOpts, myFp);
    builtItem.forwardCard = (window.CFWChatSearchForward && typeof window.CFWChatSearchForward.parseForwardCard === 'function')
      ? window.CFWChatSearchForward.parseForwardCard(m)
      : null;
    items.push(builtItem);
  });
  return { items, matched: sliced.matched, hidden: sliced.hiddenBefore || 0, hiddenAfter: sliced.hiddenAfter || 0 };
});

const timeline = computed(() => timelineResult.value.items);
const matchedCount = computed(() => timelineResult.value.matched);
const hiddenTimelineCount = computed(() => timelineResult.value.hidden || 0);
const hiddenNewerCount = computed(() => timelineResult.value.hiddenAfter || 0);

const netBanner = computed(() => {
  void uiStore.tick;
  const hasNative = !!(typeof window !== 'undefined' && window.CfwNative && typeof window.CfwNative.wsConnect === 'function');
  const isOffline = hasNative
    ? !!(window.MobileNet && window.MobileNet.network && window.MobileNet.network.online === false)
    : (typeof navigator !== 'undefined' && navigator.onLine === false);
  if (isOffline) {
    return { kind: 'offline', text: '网络已离线 · 点此重试连接' };
  }
  if (isLocal.value || !state.value.me?.code) return null;
  const net = window.MobileNet;
  const open = !!(net?.signalWs?.readyState === 1 && net?.relayWs?.readyState === 1);
  if (open) return null;
  const ns = window.__mobileNetState || {};
  const inGrace = ns.wsId === state.value.activeWsId && ns.graceUntil > Date.now();
  if (ns.wsId === state.value.activeWsId && ns.phase === 'timeout') {
    return { kind: 'disconnected', text: ns.message || '服务器加载超时 · 点此重试' };
  }
  // 任一条通道仍在 OPEN 或刚断线 9.5 秒内静默自动重连时不弹刺眼红色断线条，避免 OEM 双 Wi-Fi 切换闪烁
  const anyAlive = !!(net && (net.signalWs?.readyState === 1 || net.relayWs?.readyState === 1));
  if (anyAlive) return null;
  const lastActivity = Math.max(net?._lastActivityAt || 0, net?.signalWs?._cfwLastPongAt || 0, net?.relayWs?._cfwLastPongAt || 0, net?.signalWs?._cfwOpenedAt || 0, net?.relayWs?._cfwOpenedAt || 0);
  const sinceActivity = lastActivity > 0 ? (Date.now() - lastActivity) : Infinity;
  const isExplicitSwitch = ns.wsId === state.value.activeWsId && ns.phase === 'switching';
  if (!isExplicitSwitch && sinceActivity < 2500) {
    return null;
  }
  const connecting = !!(net && (net.signalWs?.readyState === 0 || net.relayWs?.readyState === 0));
  if (inGrace || connecting || (ns.wsId === state.value.activeWsId && (ns.phase === 'switching' || ns.phase === 'connecting'))) {
    return { kind: 'connecting', text: (ns.wsId === state.value.activeWsId && ns.message) || '正在连接云端服务器…' };
  }
  if (sinceActivity < 9500) {
    return { kind: 'connecting', text: '正在自动重连云端服务器…' };
  }
  return { kind: 'disconnected', text: (ns.wsId === state.value.activeWsId && ns.message) || '云端连接已断开 · 点此一键重连' };
});

const queuedCount = computed(() => {
  void uiStore.tick;
  const f = activeFriend.value;
  if (!f) return 0;
  const wsId = state.value.activeWsId || 'local';
  const outbox = Array.isArray(state.value.outbox) ? state.value.outbox : [];
  return outbox.filter(t =>
    t &&
    (t.kind === 'message' || t.kind === 'attachment') &&
    !t.paused &&
    (!t.wsId || t.wsId === wsId) &&
    t.sessionId === f.id
  ).length;
});

function draftKey(wsId, fid) {
  return `${wsId || 'local'}:${fid || ''}`;
}
function saveDraft(wsId, fid, text) {
  if (!fid) return;
  const k = draftKey(wsId, fid);
  const val = String(text || '');
  if (val.trim()) uiStore.drafts[k] = val;
  else delete uiStore.drafts[k];
  eng()?.saveSessionDraft?.(fid, val, window.__mobileReplyTo || null, wsId);
}
function loadDraftFor(wsId, fid) {
  if (!fid) return '';
  const k = draftKey(wsId, fid);
  if (typeof uiStore.drafts[k] === 'string' && uiStore.drafts[k].trim()) return uiStore.drafts[k];
  const persisted = eng()?.getSessionDraft?.(fid, wsId);
  if (persisted && persisted.draft) {
    uiStore.drafts[k] = persisted.draft;
    return persisted.draft;
  }
  const sess = state.value.sessions?.[fid];
  return typeof sess?.draft === 'string' ? sess.draft : '';
}

let lastWsId = state.value.activeWsId || 'local';
let lastChatId = activeFriend.value?.id || null;
if (lastChatId) {
  draftText.value = loadDraftFor(lastWsId, lastChatId);
}

watch(
  () => [state.value.activeWsId || 'local', activeFriend.value?.id || null],
  ([nextWs, nextId], [prevWs, prevId]) => {
    if (prevId && (prevId !== nextId || prevWs !== nextWs)) {
      saveDraft(prevWs, prevId, draftText.value);
      const e = eng();
      if (e) {
        e.state.chatSearchOpen = false;
        e.state.chatSearchQuery = '';
        e.state.stickerOpen = false;
        e.exitBatchMode?.();
        bumpUI();
      }
    }
    lastWsId = nextWs;
    lastChatId = nextId;
    draftText.value = nextId ? loadDraftFor(nextWs, nextId) : '';
    nextTick(autoGrowComposer);
  }
);

watch(
  () => {
    void uiStore.tick;
    const fid = activeFriend.value?.id;
    return fid ? (uiStore.drafts[draftKey(state.value.activeWsId || 'local', fid)] || '') : '';
  },
  (val) => {
    if (activeFriend.value?.id && typeof val === 'string' && val && val !== draftText.value) {
      draftText.value = val;
      nextTick(autoGrowComposer);
    }
  }
);

const isNearBottom = ref(true);
const showScrollBottom = ref(false);
const unreadBelow = ref(0);
const highlightedMid = ref('');
let mentionFlashTimer = null;
const unreadMentions = computed(() => {
  void uiStore.tick;
  const fid = activeFriend.value?.id;
  if (!fid) return [];
  const msgs = state.value.sessions?.[fid]?.messages || [];
  const list = [];
  msgs.forEach((m, idx) => {
    if (m && !m.recall && !m.burned && m.mentionMe && m.mentionUnread) {
      list.push({ m, idx, midKey: m.mid || ('idx:' + idx) });
    }
  });
  return list;
});
function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

async function jumpToUnreadMention() {
  const fid = activeFriend.value?.id;
  const target = unreadMentions.value[0];
  if (!fid || !target) return;
  const msgs = state.value.sessions?.[fid]?.messages || [];
  if (window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.centerWindowOnIndex === 'function') {
    timelineWindow.value = window.CFWChatMediaPerf.centerWindowOnIndex(msgs.length, target.idx, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW });
  }
  await nextTick();
  const el = msgListEl.value;
  if (el) {
    const rows = el.querySelectorAll('.cfw-msg-row[data-mid]');
    for (const row of rows) {
      if (row.getAttribute('data-mid') === target.midKey) {
        if (typeof row.scrollIntoView === 'function') {
          row.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
        }
        break;
      }
    }
  }
  highlightedMid.value = '';
  await nextTick();
  highlightedMid.value = target.midKey;
  if (mentionFlashTimer) clearTimeout(mentionFlashTimer);
  mentionFlashTimer = setTimeout(() => {
    mentionFlashTimer = null;
    highlightedMid.value = '';
  }, 2200);
  eng()?.markGroupMentionRead?.(fid, target.m.mid || '', target.idx);
  bumpUI();
}
const imeHeightPx = ref(0);
const newMsgKeys = ref(new Set());
const newMsgTimers = new Map();
let imeSwitchTimer = null;
let stickBottomForLayout = false;
let stickBottomTimer = null;

function clearImeSwitchTimer() {
  if (imeSwitchTimer) { clearTimeout(imeSwitchTimer); imeSwitchTimer = null; }
}
function armStickBottomForLayout(ms = 360) {
  if (!isNearBottom.value) return;
  stickBottomForLayout = true;
  if (stickBottomTimer) clearTimeout(stickBottomTimer);
  stickBottomTimer = setTimeout(() => {
    stickBottomTimer = null;
    stickBottomForLayout = false;
  }, ms);
}
function onImeInsetsChange(ev) {
  const detail = ev?.detail || {};
  const h = Math.max(0, Number(detail.height) || 0);
  const visible = !!detail.visible || h > 0;
  const animating = !!detail.animating;
  imeHeightPx.value = h;
  const e = eng();
  if (visible && imeSwitchTimer && e?.state?.stickerOpen) {
    clearImeSwitchTimer();
    e.state.stickerOpen = false;
    bumpUI();
  }
  if (isNearBottom.value || stickBottomForLayout) {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => scrollToBottom(false));
    } else {
      scrollToBottom(false);
    }
  }
  if (!animating && stickBottomForLayout) {
    if (stickBottomTimer) { clearTimeout(stickBottomTimer); stickBottomTimer = null; }
    stickBottomForLayout = false;
  }
}

function markNewMessageKey(key) {
  if (!key) return;
  const next = new Set(newMsgKeys.value);
  next.add(key);
  newMsgKeys.value = next;
  if (newMsgTimers.has(key)) clearTimeout(newMsgTimers.get(key));
  newMsgTimers.set(key, setTimeout(() => {
    newMsgTimers.delete(key);
    const cleaned = new Set(newMsgKeys.value);
    cleaned.delete(key);
    newMsgKeys.value = cleaned;
  }, 420));
}

function checkAutoScrollPaging() {
  const el = msgListEl.value;
  if (!el || autoPagingLock || stickBottomForLayout || state.value.chatSearchOpen) return;
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
  if (el.scrollTop <= 48 && hiddenTimelineCount.value > 0) {
    autoPagingLock = true;
    loadEarlierTimeline();
    setTimeout(() => { autoPagingLock = false; }, 80);
  } else if (hiddenNewerCount.value > 0 && dist <= 48) {
    autoPagingLock = true;
    loadNewerTimeline();
    setTimeout(() => { autoPagingLock = false; }, 80);
  }
}

function onMsgScroll() {
  const el = msgListEl.value;
  if (!el) return;
  if (stickBottomForLayout) return;
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
  isNearBottom.value = dist < 96 && hiddenNewerCount.value === 0;
  window.__cfwMobileNearBottom = isNearBottom.value;
  showScrollBottom.value = dist > 160 || hiddenNewerCount.value > 0;
  if (isNearBottom.value) unreadBelow.value = 0;
  clearTimeout(msgScrollEndTimer);
  msgScrollEndTimer = setTimeout(checkAutoScrollPaging, 120);
}

function scrollToBottom(smooth = false) {
  const el = msgListEl.value;
  if (!el) return;
  const fid = activeFriend.value?.id;
  const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
  if (hiddenNewerCount.value > 0 && window.CFWChatMediaPerf) {
    timelineWindow.value = window.CFWChatMediaPerf.createWindowState(msgs.length, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW });
  }
  unreadBelow.value = 0;
  isNearBottom.value = true;
  window.__cfwMobileNearBottom = true;
  showScrollBottom.value = false;
  nextTick(() => {
    if (!msgListEl.value) return;
    if (smooth && !prefersReducedMotion() && typeof msgListEl.value.scrollTo === 'function') {
      msgListEl.value.scrollTo({ top: msgListEl.value.scrollHeight, behavior: 'smooth' });
    } else {
      msgListEl.value.scrollTop = msgListEl.value.scrollHeight;
    }
  });
}

watch(
  () => {
    const fid = activeFriend.value?.id || null;
    const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
    const last = msgs[msgs.length - 1];
    return [fid, msgs.length, last?.mid || '', last?.who || ''];
  },
  async ([fid, len, _mid, who], prev) => {
    const prevFid = prev ? prev[0] : null;
    const prevLen = prev ? prev[1] : 0;
    if (fid !== prevFid) {
      newMsgTimers.forEach(t => clearTimeout(t));
      newMsgTimers.clear();
      newMsgKeys.value = new Set();
      unreadBelow.value = 0;
      isNearBottom.value = true;
      showScrollBottom.value = false;
      const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
      timelineWindow.value = window.CFWChatMediaPerf
        ? window.CFWChatMediaPerf.createWindowState(msgs.length, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW })
        : null;
      await nextTick();
      scrollToBottom(false);
      return;
    }
    if (len > prevLen) {
      const msgs = fid ? (state.value.sessions?.[fid]?.messages || []) : [];
      for (let i = Math.max(0, prevLen); i < msgs.length; i++) {
        markNewMessageKey('m:' + (msgs[i]?.mid || i));
      }
      if (who === 'me' || isNearBottom.value) {
        if (window.CFWChatMediaPerf) {
          timelineWindow.value = window.CFWChatMediaPerf.normalizeWindowState(timelineWindow.value, msgs.length, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW });
        }
        await nextTick();
        scrollToBottom(false);
      } else {
        unreadBelow.value += (len - prevLen);
      }
    }
  },
  { immediate: true }
);

const voiceSec = ref(0);
let voiceTimer = null;
watch(() => uiStore.voiceRecording, (rec) => {
  if (voiceTimer) { clearInterval(voiceTimer); voiceTimer = null; }
  if (rec) {
    voiceSec.value = 0;
    voiceTimer = setInterval(() => { voiceSec.value++; }, 1000);
  } else {
    voiceSec.value = 0;
  }
}, { immediate: true });
const voiceElapsedText = computed(() => {
  const m = String(Math.floor(voiceSec.value / 60)).padStart(2, '0');
  const s = String(voiceSec.value % 60).padStart(2, '0');
  return `${m}:${s}`;
});

let msgResizeObserver = null;
onMounted(() => {
  if (typeof ResizeObserver === 'function' && msgListEl.value) {
    msgResizeObserver = new ResizeObserver(() => {
      if ((isNearBottom.value || stickBottomForLayout) && msgListEl.value) {
        msgListEl.value.scrollTop = msgListEl.value.scrollHeight;
      }
    });
    msgResizeObserver.observe(msgListEl.value);
  }
  window.addEventListener('cfw:ime', onImeInsetsChange);
  if (msgListEl.value && 'onscrollend' in msgListEl.value) {
    msgListEl.value.addEventListener('scrollend', checkAutoScrollPaging, { passive: true });
  }
  nextTick(() => scrollToBottom(false));
});
onBeforeUnmount(() => {
  if (lastChatId) saveDraft(lastWsId, lastChatId, draftText.value);
  window.removeEventListener('cfw:ime', onImeInsetsChange);
  if (msgListEl.value) {
    msgListEl.value.removeEventListener('scrollend', checkAutoScrollPaging);
  }
  clearTimeout(msgScrollEndTimer);
  clearImeSwitchTimer();
  if (stickBottomTimer) {
    clearTimeout(stickBottomTimer);
    stickBottomTimer = null;
  }
  if (mentionFlashTimer) {
    clearTimeout(mentionFlashTimer);
    mentionFlashTimer = null;
  }
  if (msgResizeObserver) {
    msgResizeObserver.disconnect();
    msgResizeObserver = null;
  }
  if (voiceTimer) {
    clearInterval(voiceTimer);
    voiceTimer = null;
  }
  newMsgTimers.forEach(t => clearTimeout(t));
  newMsgTimers.clear();
  closeBurnPreview();
});

function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function goBack() {
  const e = eng();
  if (!e) return;
  saveDraft(e.state.activeWsId || 'local', e.state.chatId, draftText.value);
  e.exitBatchMode?.();
  e.state.chatId = null;
  e.state.chatSearchOpen = false;
  e.state.chatSearchQuery = '';
  e.state.stickerOpen = false;
  window.__mobileReplyTo = null;
  bumpUI();
}
function tapReconnect() {
  const e = eng();
  if (e && typeof e.reconnectMobileNetwork === 'function') {
    e.reconnectMobileNetwork();
    e.showToast('正在尝试重新连接…');
  } else {
    window.MobileNet?.resume?.();
  }
  bumpUI();
}
function retryOutbox() {
  const fp = activeFriend.value?.fp;
  if (fp) eng()?.retryChatOutbox?.(fp);
}
function retryMessage(mid) {
  if (mid) eng()?.retryMobileMessage?.(mid);
}
function openChatInfo() { eng()?.openMobileChatInfoSheet(); }
function toggleSearch() {
  const s = eng().state;
  s.chatSearchOpen = !s.chatSearchOpen;
  if (!s.chatSearchOpen) s.chatSearchQuery = '';
  bumpUI();
  if (s.chatSearchOpen) nextTick(() => document.getElementById('chatSearchInput')?.focus());
}
const searchFilterOptions = [
  { id: 'all', zh: '全部', en: 'All' },
  { id: 'media', zh: '图片/视频', en: 'Media' },
  { id: 'file', zh: '文件', en: 'Files' },
  { id: 'voice', zh: '语音', en: 'Voice' },
  { id: 'link', zh: '链接', en: 'Links' }
];
function setSearchFilter(id) {
  eng().state.chatSearchFilter = id;
  bumpUI();
}
function closeSearch() {
  const s = eng().state;
  s.chatSearchOpen = false;
  s.chatSearchQuery = '';
  s.chatSearchFilter = 'all';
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
  if (batchMode.value) {
    ev.stopPropagation();
    toggleBatchItem(item);
    return;
  }
  if (item.m.recall || item.m.burned) return;
  const codeHead = ev.target.closest('.md-code-head');
  if (codeHead) {
    const block = codeHead.closest('.md-code-block');
    const codeText = block?.querySelector('code')?.textContent || '';
    if (codeText) {
      navigator.clipboard?.writeText?.(codeText).catch(() => {});
      eng()?.showToast?.(t('toast.copiedCode'));
    }
    return;
  }
  if (ev.target.closest('img,video,audio,a,button')) return;
  eng()?.openMobileMsgSheet(item.idx);
}
function dismissStickers() {
  clearImeSwitchTimer();
  const e = eng();
  if (e && e.state.stickerOpen) {
    armStickBottomForLayout(260);
    e.state.stickerOpen = false;
    bumpUI();
  }
}
function onComposerTap() {
  const e = eng();
  if (!e || !e.state.stickerOpen) return;
  const hasNativeIme = !!(typeof window !== 'undefined' && window.CfwNative && typeof window.CfwNative.setUnreadBadgeCount === 'function');
  if (!hasNativeIme) {
    dismissStickers();
    return;
  }
  armStickBottomForLayout(360);
  clearImeSwitchTimer();
  imeSwitchTimer = setTimeout(() => {
    imeSwitchTimer = null;
    const cur = eng();
    if (cur && cur.state.stickerOpen) {
      cur.state.stickerOpen = false;
      bumpUI();
    }
  }, 260);
}
function onComposerFocus() {
  if (isNearBottom.value) {
    armStickBottomForLayout(360);
    nextTick(() => scrollToBottom(false));
  }
  onComposerTap();
}
function onMsgListClick(ev) {
  if (!state.value.stickerOpen) return;
  if (ev.target.closest('.cfw-bubble, button, img, video, audio, a')) return;
  dismissStickers();
}
function toggleReaction(idx, em) { eng()?.reactMsg(idx, em); }
function hasReedit(m) {
  return Boolean(window.CFWChatInteractions && typeof window.CFWChatInteractions.hasActiveReedit === 'function' && window.CFWChatInteractions.hasActiveReedit(m, Date.now()));
}
function onReedit(idx) {
  const txt = eng()?.reeditMsg?.(idx);
  if (typeof txt === 'string' && txt.length) {
    draftText.value = txt;
    nextTick(() => composerInputRef.value?.focus?.());
  }
  bumpUI();
}
async function jumpToReply(replyTo) {
  const fid = activeFriend.value?.id;
  if (!fid || !replyTo || !replyTo.id) return;
  const msgs = state.value.sessions?.[fid]?.messages || [];
  const CI = window.CFWChatInteractions;
  const found = CI && typeof CI.findReplyTarget === 'function'
    ? CI.findReplyTarget(msgs, replyTo)
    : { status: 'missing', index: -1, msg: null };
  if (found.status === 'missing') { eng()?.showToast?.(i18nT('chat.replyMissing') || '原消息已删除'); return; }
  if (found.status === 'recalled') { eng()?.showToast?.(i18nT('chat.replyRecalled') || '原消息已撤回'); return; }
  if (found.status === 'burned') { eng()?.showToast?.(i18nT('chat.replyBurned') || '原消息已焚毁'); return; }
  if (window.CFWChatMediaPerf && typeof window.CFWChatMediaPerf.centerWindowOnIndex === 'function') {
    timelineWindow.value = window.CFWChatMediaPerf.centerWindowOnIndex(msgs.length, found.index, { pageSize: TIMELINE_PAGE, maxDomWindow: MAX_DOM_WINDOW });
  }
  await nextTick();
  const midKey = String(replyTo.id);
  const el = msgListEl.value;
  if (el) {
    const rows = el.querySelectorAll('.cfw-msg-row[data-mid]');
    for (const row of rows) {
      if (row.getAttribute('data-mid') === midKey) {
        if (typeof row.scrollIntoView === 'function') {
          row.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
        }
        break;
      }
    }
  }
  highlightedMid.value = '';
  await nextTick();
  highlightedMid.value = midKey;
  if (mentionFlashTimer) clearTimeout(mentionFlashTimer);
  mentionFlashTimer = setTimeout(() => { mentionFlashTimer = null; highlightedMid.value = ''; }, 2200);
}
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
function clearReply() {
  window.__mobileReplyTo = null;
  saveDraft(state.value.activeWsId || 'local', activeFriend.value?.id, draftText.value);
  bumpUI();
}
function pickFile() { document.getElementById('mobileFileInput')?.click(); }
function toggleStickers() {
  clearImeSwitchTimer();
  const e = eng();
  if (!e) return;
  armStickBottomForLayout(360);
  const opening = !e.state.stickerOpen;
  e.state.stickerOpen = opening;
  bumpUI();
  if (opening && (imeHeightPx.value > 0 || document.activeElement === composerInputRef.value)) {
    try { composerInputRef.value?.blur?.(); } catch {}
  }
  nextTick(() => {
    if (isNearBottom.value || stickBottomForLayout) scrollToBottom(false);
  });
}
function setStickerTab(tab) { eng().state.stickerTab = tab; bumpUI(); }
const activeVoiceId = ref('');
const voicePlaybackRate = ref(1);
const voiceAudioRoute = ref('speaker');
const voiceSlideCancelled = ref(false);
let voiceAudioEl = null;
let voicePressStartY = 0;
let voicePressStartedAt = 0;
let voiceHoldActive = false;
let voiceSuppressNextClick = false;
const voiceRateLabel = computed(() => window.CFWVoiceMessage ? window.CFWVoiceMessage.formatPlaybackRate(voicePlaybackRate.value) : `${voicePlaybackRate.value}x`);
function voiceWaveformOf(m) {
  const VM = window.CFWVoiceMessage;
  if (VM && m && m.voiceMeta && Array.isArray(m.voiceMeta.waveform) && m.voiceMeta.waveform.length) return m.voiceMeta.waveform.slice(0, 16);
  return VM ? VM.normalizeWaveform([], 16) : [30, 50, 70, 45, 80, 60, 40, 65, 55, 75, 35, 50];
}
function voiceDurationOf(m) {
  const VM = window.CFWVoiceMessage;
  const sec = (m && m.voiceMeta && m.voiceMeta.durationSec) || 2;
  return VM ? VM.formatVoiceDuration(sec) : `${sec}"`;
}
function toggleVoicePlay(item) {
  if (!item || !item.m || !item.m.audio) return;
  if (voiceAudioEl) {
    try { voiceAudioEl.pause(); } catch {}
    if (activeVoiceId.value === item.key) {
      activeVoiceId.value = '';
      voiceAudioEl = null;
      return;
    }
  }
  const el = new Audio(item.m.audio);
  el.playbackRate = voicePlaybackRate.value || 1;
  voiceAudioEl = el;
  activeVoiceId.value = item.key;
  el.onended = () => { if (activeVoiceId.value === item.key) { activeVoiceId.value = ''; voiceAudioEl = null; } };
  el.play().catch(() => { activeVoiceId.value = ''; voiceAudioEl = null; });
}
function cycleVoiceRate() {
  const VM = window.CFWVoiceMessage;
  voicePlaybackRate.value = VM ? VM.nextPlaybackRate(voicePlaybackRate.value) : (voicePlaybackRate.value === 1 ? 1.5 : voicePlaybackRate.value === 1.5 ? 2 : 1);
  if (voiceAudioEl) voiceAudioEl.playbackRate = voicePlaybackRate.value;
}
function toggleVoiceRoute() {
  const next = eng()?.toggleVoiceAudioRoute?.() || (voiceAudioRoute.value === 'speaker' ? 'earpiece' : 'speaker');
  voiceAudioRoute.value = next;
  eng()?.showToast?.(next === 'earpiece' ? tr('已切换听筒播放', 'Switched to earpiece') : tr('已切换扬声器播放', 'Switched to speaker'));
}
function onVoicePointerDown(ev) {
  if (uiStore.voiceRecording) return;
  voicePressStartY = ev.clientY || 0;
  voicePressStartedAt = Date.now();
  voiceSlideCancelled.value = false;
  voiceHoldActive = true;
}
function onVoicePointerMove(ev) {
  if (!voiceHoldActive && !uiStore.voiceRecording) return;
  const VM = window.CFWVoiceMessage;
  const st = VM ? VM.computeSlideCancelState(voicePressStartY, ev.clientY || 0) : { cancelled: (voicePressStartY - (ev.clientY || 0)) >= 64 };
  voiceSlideCancelled.value = !!st.cancelled;
}
function onVoicePointerUp() {
  if (!voiceHoldActive) return;
  voiceHoldActive = false;
  const heldMs = Date.now() - voicePressStartedAt;
  if (uiStore.voiceRecording && voiceSlideCancelled.value) {
    voiceSlideCancelled.value = false;
    voiceSuppressNextClick = true;
    cancelVoice();
    return;
  }
  if (uiStore.voiceRecording && heldMs >= 450) {
    voiceSlideCancelled.value = false;
    voiceSuppressNextClick = true;
    toggleVoice();
  }
}
function onVoicePointerCancel() {
  voiceHoldActive = false;
  voiceSlideCancelled.value = false;
}
function onVoiceClick() {
  if (voiceSuppressNextClick) { voiceSuppressNextClick = false; return; }
  toggleVoice();
}
function toggleVoice() { eng()?.toggleMobileVoiceRecord(); }
function cancelVoice() { voiceSlideCancelled.value = false; eng()?.cancelMobileVoiceRecord?.(); }
function formatFpForCompare(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^[0-9a-f]{64}$/i.test(s)) return s.replace(/(.{4})/g, '$1 ').trim();
  return s.length > 48 ? s.slice(0, 48) + '…' : s;
}
async function refreshPubAlertFingerprints() {
  const a = activeFriend.value?.pubAlert;
  if (!a) { pubAlertOldFp.value = ''; pubAlertNewFp.value = ''; return; }
  const fpOf = async key => {
    try {
      if (window.MobileNet && typeof window.MobileNet.fingerprintFromPub === 'function') {
        const v = await window.MobileNet.fingerprintFromPub(key);
        if (v) return String(v);
      }
    } catch {}
    return String(key || '');
  };
  pubAlertOldFp.value = formatFpForCompare(await fpOf(a.oldKey));
  pubAlertNewFp.value = formatFpForCompare(await fpOf(a.newKey));
}
watch(() => activeFriend.value?.pubAlert, () => { pubAlertExpanded.value = false; refreshPubAlertFingerprints(); }, { immediate: true });
function autoGrowComposer() {
  const el = composerInputRef.value;
  if (!el) return;
  el.style.height = 'auto';
  const raw = el.scrollHeight || 36;
  const next = Math.min(112, Math.max(36, raw));
  el.style.height = next + 'px';
  el.style.overflowY = raw > 112 ? 'auto' : 'hidden';
}
watch(draftText, () => {
  nextTick(autoGrowComposer);
}, { flush: 'post', immediate: true });
function onComposerKeydown(ev) {
  // 移动端回车默认换行；窄屏桌面浏览器支持 Ctrl/Cmd+Enter 发送。
  if (ev.key === 'Enter' && !ev.shiftKey && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    onSend(ev);
  }
}
function onMsgInput(ev) {
  draftText.value = ev.target.value;
  saveDraft(state.value.activeWsId || 'local', activeFriend.value?.id, draftText.value);
  if (ev.target.value.trim()) eng()?.sendTyping();
  nextTick(autoGrowComposer);
}
function triggerSendHaptic() {
  try {
    const prefs = eng()?.getMobileNotifyPrefs?.();
    if (prefs && prefs.notifyVibrate === false) return;
    window.__cfwLastSendHapticAt = Date.now();
    window.CfwNative?.haptic?.('send');
  } catch {}
}
function onSend(ev) {
  if (isGroupComposerLocked.value) {
    eng()?.showToast?.(groupLockNoticeText.value, true);
    return;
  }
  const inp = document.getElementById('messageInput');
  if (inp && !inp.value && draftText.value) inp.value = draftText.value;
  if ((inp?.value || draftText.value || '').trim()) triggerSendHaptic();
  eng()?.sendMessage(ev);
  draftText.value = '';
  if (activeFriend.value?.id) {
    delete uiStore.drafts[draftKey(state.value.activeWsId || 'local', activeFriend.value.id)];
    eng()?.clearSessionDraft?.(activeFriend.value.id, state.value.activeWsId || 'local');
  }
}
function insertEmoji(em) {
  const inp = document.getElementById('messageInput');
  if (!inp) return;
  const s = inp.selectionStart ?? inp.value.length;
  const e = inp.selectionEnd ?? inp.value.length;
  const next = inp.value.slice(0, s) + em + inp.value.slice(e);
  draftText.value = next;
  saveDraft(state.value.activeWsId || 'local', activeFriend.value?.id, next);
  inp.value = next;
  const caret = s + em.length;
  nextTick(() => {
    inp.focus();
    try { inp.setSelectionRange(caret, caret); } catch {}
  });
  eng()?.sendTyping();
}
function sendWhaleSticker(id) { triggerSendHaptic(); eng()?.sendMobileSticker(id); }
function sendCustomSticker(id) { triggerSendHaptic(); eng()?.sendMobileCustomSticker(id); }
function addCustomSticker() { document.getElementById('mobileStickerInput')?.click(); }
function delCustomSticker(id) {
  window.CFWStickers?.removeCustom(id);
  bumpUI();
  eng()?.showToast('已删除表情');
}
function acceptLocalPromote() {
  if (activeFriend.value?.fp) eng()?.acceptMobileLocalPromote?.(activeFriend.value.fp);
  bumpUI();
}
function rejectLocalPromote() {
  if (activeFriend.value?.fp) eng()?.rejectMobileLocalPromote?.(activeFriend.value.fp);
  bumpUI();
}
function cancelLocalPromote() {
  if (activeFriend.value?.id) eng()?.cancelMobileLocalPromote?.(activeFriend.value.id);
  bumpUI();
}
function resendLocalPromote() {
  const f = activeFriend.value;
  if (f) eng()?.promoteMobileFriendToLocal?.(f.fp || f.id);
  bumpUI();
}
function resendFriendAdd() {
  if (activeFriend.value?.id) eng()?.resendMobileFriendAdd?.(activeFriend.value.id);
  bumpUI();
}
async function removePeerContact() {
  if (activeFriend.value?.id) await eng()?.removeMobileContact?.(activeFriend.value.id);
  bumpUI();
}
function trustChangedKey() {
  if (activeFriend.value?.fp) eng()?.trustMobileChangedPeerKey?.(activeFriend.value.fp);
  bumpUI();
}
function dismissChangedKey() {
  if (activeFriend.value?.fp) eng()?.dismissMobileChangedPeerKey?.(activeFriend.value.fp);
  bumpUI();
}
function openGroupSettings() {
  const f = activeFriend.value;
  if (f?.group) eng()?.openGroupManage?.(f.groupId || f.id);
}
function openGroupDrive() {
  const f = activeFriend.value;
  if (f?.group) eng()?.openGroupCloudDrive?.(f.groupId || f.id);
}
async function manualSyncGroupLedger() {
  const f = activeFriend.value;
  if (!f?.group || groupSyncing.value) return;
  groupSyncing.value = true;
  try {
    await eng()?.syncGroupLedgerNow?.(f.groupId || f.id);
  } finally {
    groupSyncing.value = false;
    bumpUI();
  }
}
function dismissLedgerBanner() {
  const e = eng();
  if (e && e.state) e.state.lastLedgerSyncBanner = null;
  bumpUI();
}
function applyMention(cand) {
  if (!cand) return;
  const raw = draftText.value || '';
  const next = raw.replace(/(^|\s)@([^\s@]{0,20})$/, `$1${cand.insert}`);
  draftText.value = next;
  saveDraft(state.value.activeWsId || 'local', activeFriend.value?.id, next);
  nextTick(() => {
    const inp = document.getElementById('messageInput');
    if (inp) {
      inp.focus();
      try { inp.setSelectionRange(next.length, next.length); } catch {}
    }
  });
}
function pickBurnMedia() {
  const el = burnFileInputRef.value;
  if (el && typeof el.click === 'function') {
    el.value = '';
    el.click();
  }
}
async function onBurnFilePicked(ev) {
  const inp = ev?.target;
  const file = inp?.files?.[0];
  if (inp) inp.value = '';
  if (!file || !activeFriend.value) return;
  const kind = String(file.type || '').startsWith('video/') ? 'video' : 'audio';
  await eng()?.sendBurnMediaClip?.(activeFriend.value.id, file, kind);
  bumpUI();
}
async function onOpenBurnClip(clipMeta) {
  if (!clipMeta || clipMeta.burned) return;
  closeBurnPreview();
  const res = await eng()?.openBurnMediaClip?.(clipMeta);
  if (res && res.ok && res.blobUrl) {
    burnPreview.value = res;
  }
  bumpUI();
}
function closeBurnPreview() {
  if (burnPreview.value?.blobUrl) {
    try { URL.revokeObjectURL(burnPreview.value.blobUrl); } catch {}
  }
  burnPreview.value = null;
}
async function onDownloadSharedDrive(driveFile) {
  if (!driveFile || !driveFile.fileId) return;
  await eng()?.downloadGroupDriveFile?.(driveFile.fileId, driveFile.keyB64 || '', driveFile.ivB64 || '', driveFile.name || '');
}
</script>
