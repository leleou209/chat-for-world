<template>
  <div id="view-chat" class="view active" data-view="chat" style="height:100%;display:flex;flex-direction:column">
    <!-- 平板 >=820px 真双栏主从聊天 -->
    <div v-if="isTabletSplit" class="chat-split cfw-split-chat">
      <div class="chat-split-list cfw-split-left">
        <div class="cfw-search-row">
          <button class="cfw-search-pill" type="button" data-action="open-search" @click="openSearch">
            <Search :size="15" /> 搜索{{ isLocal ? '本地联系人' : '当前服务器成员' }}
          </button>
          <button class="cfw-icon-btn primary" type="button" data-action="add-contact" aria-label="添加" @click="openAdd">
            <Plus :size="18" />
          </button>
        </div>

        <div v-if="sessions.length" class="cfw-inset-list session-list">
          <button
            v-for="f in sessions"
            :key="f.id"
            class="cfw-list-row session-card"
            :class="{ pinned: sessionOf(f.id).pinned, selected: state.chatId === f.id }"
            type="button"
            :data-chat="f.id"
            @click="openChat(f.id)"
          >
            <div class="cfw-avatar">
              <img v-if="f.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(f)) }}</span>
            </div>
            <div class="cfw-row-main">
              <div class="cfw-row-top">
                <span class="cfw-row-title">
                  {{ displayName(f) }}
                  <span v-if="sessionOf(f.id).pinned" class="cfw-pill-tag">置顶</span>
                  <span v-if="f.group" class="cfw-pill-tag neutral">群</span>
                </span>
                <span class="cfw-row-time">{{ sessionOf(f.id).time || '' }}</span>
              </div>
              <div class="cfw-row-sub">
                <span style="overflow:hidden;text-overflow:ellipsis">{{ sessionOf(f.id).last || '' }}</span>
                <span v-if="sessionOf(f.id).unread" class="cfw-unread-pill">{{ sessionOf(f.id).unread }}</span>
              </div>
            </div>
          </button>
        </div>

        <div v-else class="cfw-empty-state qq-empty">
          <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
          <p v-if="isLocal">当前为本地账户 · 仅 P2P 直连<br />点左上头像可接入云服，或从云端好友「加入本地账户」</p>
          <p v-else>暂无会话 · 点击右上「＋」搜索或自举添加好友</p>
        </div>
      </div>

      <div class="chat-split-detail cfw-split-right">
        <template v-if="activeFriend">
          <div class="cfw-chat-wrap chat-detail">
            <div class="cfw-chat-head sub-head">
              <button class="cfw-chat-head-info" type="button" data-action="open-chat-info" @click="openChatInfo">
                <div class="cfw-avatar sm">
                  <img v-if="activeFriend.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
                  <span v-else>{{ initialOf(displayName(activeFriend)) }}</span>
                </div>
                <div class="sub-head-meta" style="min-width:0;flex:1">
                  <h2>{{ displayName(activeFriend) }}</h2>
                  <p>
                    <span class="cfw-status-dot online-dot" :class="{ online: activeFriend.online || activeFriend.typing, on: activeFriend.online || activeFriend.typing }"></span>
                    {{ subText }}
                  </p>
                </div>
              </button>
              <button class="cfw-icon-btn" type="button" data-action="toggle-chat-search" aria-label="搜索消息" @click="toggleSearch">
                <Search :size="16" />
              </button>
              <button class="cfw-icon-btn" :class="{ dimmed: callDim }" type="button" data-action="call-voice" aria-label="语音通话" @click="startCall('voice')">
                <Phone :size="16" />
              </button>
              <button class="cfw-icon-btn" :class="{ dimmed: callDim }" type="button" data-action="call-video" aria-label="视频通话" @click="startCall('video')">
                <Video :size="16" />
              </button>
            </div>

            <div v-if="state.chatSearchOpen" class="cfw-chat-search chat-search-bar">
              <Search :size="15" style="color:var(--cfw-muted)" />
              <input id="chatSearchInput" :value="state.chatSearchQuery" placeholder="搜索本会话消息…" @input="onSearchInput" />
              <span>{{ state.chatSearchQuery ? matchedCount + ' 条匹配' : '' }}</span>
              <button class="cfw-icon-btn" style="width:26px;height:26px" type="button" data-action="close-chat-search" @click="closeSearch">
                <X :size="14" />
              </button>
            </div>

            <div ref="msgListEl" class="cfw-msg-scroll message-list">
              <template v-if="timeline.length">
                <template v-for="(item, k) in timeline" :key="k">
                  <div v-if="item.type === 'date'" class="cfw-date-divider date-divider">{{ item.label }}</div>
                  <div v-else class="cfw-msg-row message" :class="{ me: item.m.who === 'me' }">
                    <div v-if="item.m.who !== 'me'" class="cfw-avatar sm">
                      <img v-if="activeFriend.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
                      <span v-else>{{ initialOf(displayName(activeFriend)) }}</span>
                    </div>
                    <div class="cfw-msg-col">
                      <div
                        class="cfw-bubble message-bubble"
                        :class="{ 'sticker-only': item.stickerOnly, 'media-only': item.mediaOnly }"
                        :data-msg-sheet="item.m.recall ? undefined : item.idx"
                        @click="onBubbleClick($event, item)"
                      >
                        <template v-if="item.m.recall">
                          <i style="opacity:.65">此消息已撤回</i>
                        </template>
                        <template v-else>
                          <div v-if="item.m.replyTo && item.m.replyTo.preview" class="cfw-quote-box">
                            <div style="font-weight:700;font-size:11px">{{ item.m.replyTo.nick || '回复' }}</div>
                            <div style="opacity:.85">{{ String(item.m.replyTo.preview).slice(0, 60) }}</div>
                          </div>
                          <div v-if="item.m.audio" style="display:flex;align-items:center;gap:6px">
                            <Mic :size="15" />
                            <audio controls preload="metadata" :src="item.m.audio" style="height:32px;max-width:210px"></audio>
                          </div>
                          <img v-if="item.whaleSticker" class="sticker-img" :src="item.whaleSticker.src" :alt="item.whaleSticker.label" />
                          <img v-else-if="item.m.sticker && item.m.img" class="sticker-img" :src="item.m.img" alt="表情包" data-action="preview-image" @click.stop="previewImg(item.m.img)" />
                          <video v-else-if="item.isVideo && item.m.fileData" class="msg-media-img" :src="item.m.fileData" controls preload="metadata"></video>
                          <img v-else-if="item.displayImg" class="msg-media-img" :src="item.displayImg" alt="图片" data-action="preview-image" @click.stop="onMediaClick(item)" />
                          <span v-else-if="item.mediaPlaceholder" style="font-size:12.5px;opacity:.85;cursor:pointer" @click.stop="onMediaClick(item)">{{ item.mediaPlaceholder }}</span>
                          <button v-if="item.m.file" class="cfw-btn sm" type="button" style="margin-top:4px" @click.stop="downloadFile(item.m)">
                            <FileText :size="14" /> {{ item.m.file.name || '文件' }} · {{ item.m.file.size || '' }}
                          </button>
                          <span v-if="item.showText">{{ item.m.text }}<small v-if="item.m.edited" style="opacity:.65;margin-left:4px">(已编辑)</small></span>
                          <div v-if="item.reactions.length" class="cfw-react-row">
                            <span v-for="r in item.reactions" :key="r.em" class="cfw-react-pill">{{ r.em }} {{ r.count }}</span>
                          </div>
                        </template>
                      </div>
                      <div class="cfw-msg-meta">
                        <span>{{ item.m.time || '' }}</span>
                        <span v-if="item.m.who === 'me'">{{ receiptText(item.m) }}</span>
                        <button v-if="!item.m.recall" class="cfw-more-dots" type="button" data-action="mob-msg-sheet" :data-idx="item.idx" @click.stop="openMsgSheet(item.idx)">···</button>
                      </div>
                    </div>
                  </div>
                </template>
              </template>
              <div v-else class="cfw-empty-state" style="margin:auto">
                <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
                <p>{{ state.chatSearchQuery ? '没有匹配的消息' : '还没有消息，发一句打个招呼吧' }}</p>
              </div>
            </div>

            <div v-if="uiStore.replyTo" class="cfw-reply-bar">
              <span>回复 <b>{{ uiStore.replyTo.nick }}</b>：{{ uiStore.replyTo.preview }}</span>
              <button class="cfw-icon-btn" style="width:24px;height:24px" type="button" data-action="mob-reply-clear" @click="clearReply"><X :size="13" /></button>
            </div>

            <form id="composer" class="cfw-composer" @submit.prevent="onSend">
              <button class="cfw-icon-btn" type="button" data-action="pick-file" aria-label="发送图片或文件" @click="pickFile"><Plus :size="18" /></button>
              <button class="cfw-icon-btn" :class="{ active: state.stickerOpen }" type="button" data-action="toggle-stickers" aria-label="表情包" @click="toggleStickers"><Smile :size="18" /></button>
              <button id="mobVoiceRecBtn" class="cfw-icon-btn" :class="{ recording: uiStore.voiceRecording }" type="button" data-action="mob-voice-rec" aria-label="语音消息" @click="toggleVoice"><Mic :size="18" /></button>
              <input id="messageInput" autocomplete="off" placeholder="输入加密消息…" @input="onMsgInput" />
              <button class="cfw-icon-btn primary" type="submit" aria-label="发送"><ArrowUp :size="18" /></button>
            </form>

            <div v-if="state.stickerOpen && stickers" class="cfw-sticker-drawer sticker-drawer">
              <div class="cfw-sticker-tabs">
                <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'whale' }" type="button" data-action="sticker-tab" data-tab="whale" @click="setStickerTab('whale')">🐳 泡泡鲸</button>
                <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'emoji' }" type="button" data-action="sticker-tab" data-tab="emoji" @click="setStickerTab('emoji')">😀 常用表情</button>
                <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'custom' }" type="button" data-action="sticker-tab" data-tab="custom" @click="setStickerTab('custom')">★ 我的收藏</button>
              </div>
              <div v-if="state.stickerTab === 'emoji'" class="cfw-emoji-grid">
                <button v-for="em in stickers.EMOJIS" :key="em" class="cfw-icon-btn" style="background:transparent;font-size:20px" type="button" data-action="insert-emoji" :data-emoji="em" @click="insertEmoji(em)">{{ em }}</button>
              </div>
              <div v-else-if="state.stickerTab === 'whale'" class="cfw-sticker-grid">
                <button v-for="st in stickers.WHALE_STICKERS" :key="st.id" class="cfw-sticker-cell" type="button" data-action="send-whale-sticker" :data-sticker-id="st.id" @click="sendWhaleSticker(st.id)">
                  <img :src="st.src" :alt="st.label" />
                  <small>{{ st.label }}</small>
                </button>
              </div>
              <div v-else class="cfw-sticker-grid">
                <button class="cfw-sticker-cell" style="border-style:dashed;justify-content:center;min-height:84px;color:var(--f7-theme-color);font-weight:700;font-size:12px" type="button" data-action="add-custom-sticker" @click="addCustomSticker">＋ 添加表情</button>
                <div v-for="st in customStickers" :key="st.id" class="cfw-sticker-cell" role="button" tabindex="0" data-action="send-custom-sticker" :data-custom-id="st.id" @click="sendCustomSticker(st.id)">
                  <button class="cfw-sticker-del" type="button" data-action="del-custom-sticker" :data-custom-id="st.id" aria-label="删除" @click.stop="delCustomSticker(st.id)">×</button>
                  <img :src="st.src" :alt="st.label" />
                  <small>{{ st.label }}</small>
                </div>
              </div>
            </div>
          </div>
        </template>
        <div v-else class="cfw-empty-state" style="margin:auto">
          <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
          <p>从左侧选择一个会话开始端到端加密聊天</p>
        </div>
      </div>
    </div>

    <!-- 手机端：聊天详情全屏推入 -->
    <template v-else-if="activeFriend">
      <div class="cfw-chat-wrap chat-detail">
        <div class="cfw-chat-head sub-head">
          <button class="cfw-icon-btn" type="button" data-action="chat-back" aria-label="返回" @click="goBack">
            <ChevronLeft :size="20" />
          </button>
          <button class="cfw-chat-head-info" type="button" data-action="open-chat-info" @click="openChatInfo">
            <div class="cfw-avatar sm">
              <img v-if="activeFriend.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
              <span v-else>{{ initialOf(displayName(activeFriend)) }}</span>
            </div>
            <div class="sub-head-meta" style="min-width:0;flex:1">
              <h2>{{ displayName(activeFriend) }}</h2>
              <p>
                <span class="cfw-status-dot online-dot" :class="{ online: activeFriend.online || activeFriend.typing, on: activeFriend.online || activeFriend.typing }"></span>
                {{ subText }}
              </p>
            </div>
          </button>
          <button class="cfw-icon-btn" type="button" data-action="toggle-chat-search" aria-label="搜索消息" @click="toggleSearch">
            <Search :size="16" />
          </button>
          <button class="cfw-icon-btn" :class="{ dimmed: callDim }" type="button" data-action="call-voice" aria-label="语音通话" @click="startCall('voice')">
            <Phone :size="16" />
          </button>
          <button class="cfw-icon-btn" :class="{ dimmed: callDim }" type="button" data-action="call-video" aria-label="视频通话" @click="startCall('video')">
            <Video :size="16" />
          </button>
        </div>

        <div v-if="state.chatSearchOpen" class="cfw-chat-search chat-search-bar">
          <Search :size="15" style="color:var(--cfw-muted)" />
          <input id="chatSearchInput" :value="state.chatSearchQuery" placeholder="搜索本会话消息…" @input="onSearchInput" />
          <span>{{ state.chatSearchQuery ? matchedCount + ' 条匹配' : '' }}</span>
          <button class="cfw-icon-btn" style="width:26px;height:26px" type="button" data-action="close-chat-search" @click="closeSearch">
            <X :size="14" />
          </button>
        </div>

        <div ref="msgListEl" class="cfw-msg-scroll message-list">
          <template v-if="timeline.length">
            <template v-for="(item, k) in timeline" :key="k">
              <div v-if="item.type === 'date'" class="cfw-date-divider date-divider">{{ item.label }}</div>
              <div v-else class="cfw-msg-row message" :class="{ me: item.m.who === 'me' }">
                <div v-if="item.m.who !== 'me'" class="cfw-avatar sm">
                  <img v-if="activeFriend.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
                  <span v-else>{{ initialOf(displayName(activeFriend)) }}</span>
                </div>
                <div class="cfw-msg-col">
                  <div
                    class="cfw-bubble message-bubble"
                    :class="{ 'sticker-only': item.stickerOnly, 'media-only': item.mediaOnly }"
                    :data-msg-sheet="item.m.recall ? undefined : item.idx"
                    @click="onBubbleClick($event, item)"
                  >
                    <template v-if="item.m.recall">
                      <i style="opacity:.65">此消息已撤回</i>
                    </template>
                    <template v-else>
                      <div v-if="item.m.replyTo && item.m.replyTo.preview" class="cfw-quote-box">
                        <div style="font-weight:700;font-size:11px">{{ item.m.replyTo.nick || '回复' }}</div>
                        <div style="opacity:.85">{{ String(item.m.replyTo.preview).slice(0, 60) }}</div>
                      </div>
                      <div v-if="item.m.audio" style="display:flex;align-items:center;gap:6px">
                        <Mic :size="15" />
                        <audio controls preload="metadata" :src="item.m.audio" style="height:32px;max-width:210px"></audio>
                      </div>
                      <img v-if="item.whaleSticker" class="sticker-img" :src="item.whaleSticker.src" :alt="item.whaleSticker.label" />
                      <img v-else-if="item.m.sticker && item.m.img" class="sticker-img" :src="item.m.img" alt="表情包" data-action="preview-image" @click.stop="previewImg(item.m.img)" />
                      <video v-else-if="item.isVideo && item.m.fileData" class="msg-media-img" :src="item.m.fileData" controls preload="metadata"></video>
                      <img v-else-if="item.displayImg" class="msg-media-img" :src="item.displayImg" alt="图片" data-action="preview-image" @click.stop="onMediaClick(item)" />
                      <span v-else-if="item.mediaPlaceholder" style="font-size:12.5px;opacity:.85;cursor:pointer" @click.stop="onMediaClick(item)">{{ item.mediaPlaceholder }}</span>
                      <button v-if="item.m.file" class="cfw-btn sm" type="button" style="margin-top:4px" @click.stop="downloadFile(item.m)">
                        <FileText :size="14" /> {{ item.m.file.name || '文件' }} · {{ item.m.file.size || '' }}
                      </button>
                      <span v-if="item.showText">{{ item.m.text }}<small v-if="item.m.edited" style="opacity:.65;margin-left:4px">(已编辑)</small></span>
                      <div v-if="item.reactions.length" class="cfw-react-row">
                        <span v-for="r in item.reactions" :key="r.em" class="cfw-react-pill">{{ r.em }} {{ r.count }}</span>
                      </div>
                    </template>
                  </div>
                  <div class="cfw-msg-meta">
                    <span>{{ item.m.time || '' }}</span>
                    <span v-if="item.m.who === 'me'">{{ receiptText(item.m) }}</span>
                    <button v-if="!item.m.recall" class="cfw-more-dots" type="button" data-action="mob-msg-sheet" :data-idx="item.idx" @click.stop="openMsgSheet(item.idx)">···</button>
                  </div>
                </div>
              </div>
            </template>
          </template>
          <div v-else class="cfw-empty-state" style="margin:auto">
            <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
            <p>{{ state.chatSearchQuery ? '没有匹配的消息' : '还没有消息，发一句打个招呼吧' }}</p>
          </div>
        </div>

        <div v-if="uiStore.replyTo" class="cfw-reply-bar">
          <span>回复 <b>{{ uiStore.replyTo.nick }}</b>：{{ uiStore.replyTo.preview }}</span>
          <button class="cfw-icon-btn" style="width:24px;height:24px" type="button" data-action="mob-reply-clear" @click="clearReply"><X :size="13" /></button>
        </div>

        <form id="composer" class="cfw-composer" @submit.prevent="onSend">
          <button class="cfw-icon-btn" type="button" data-action="pick-file" aria-label="发送图片或文件" @click="pickFile"><Plus :size="18" /></button>
          <button class="cfw-icon-btn" :class="{ active: state.stickerOpen }" type="button" data-action="toggle-stickers" aria-label="表情包" @click="toggleStickers"><Smile :size="18" /></button>
          <button id="mobVoiceRecBtn" class="cfw-icon-btn" :class="{ recording: uiStore.voiceRecording }" type="button" data-action="mob-voice-rec" aria-label="语音消息" @click="toggleVoice"><Mic :size="18" /></button>
          <input id="messageInput" autocomplete="off" placeholder="输入加密消息…" @input="onMsgInput" />
          <button class="cfw-icon-btn primary" type="submit" aria-label="发送"><ArrowUp :size="18" /></button>
        </form>

        <div v-if="state.stickerOpen && stickers" class="cfw-sticker-drawer sticker-drawer">
          <div class="cfw-sticker-tabs">
            <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'whale' }" type="button" data-action="sticker-tab" data-tab="whale" @click="setStickerTab('whale')">🐳 泡泡鲸</button>
            <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'emoji' }" type="button" data-action="sticker-tab" data-tab="emoji" @click="setStickerTab('emoji')">😀 常用表情</button>
            <button class="cfw-chip-btn" :class="{ active: state.stickerTab === 'custom' }" type="button" data-action="sticker-tab" data-tab="custom" @click="setStickerTab('custom')">★ 我的收藏</button>
          </div>
          <div v-if="state.stickerTab === 'emoji'" class="cfw-emoji-grid">
            <button v-for="em in stickers.EMOJIS" :key="em" class="cfw-icon-btn" style="background:transparent;font-size:20px" type="button" data-action="insert-emoji" :data-emoji="em" @click="insertEmoji(em)">{{ em }}</button>
          </div>
          <div v-else-if="state.stickerTab === 'whale'" class="cfw-sticker-grid">
            <button v-for="st in stickers.WHALE_STICKERS" :key="st.id" class="cfw-sticker-cell" type="button" data-action="send-whale-sticker" :data-sticker-id="st.id" @click="sendWhaleSticker(st.id)">
              <img :src="st.src" :alt="st.label" />
              <small>{{ st.label }}</small>
            </button>
          </div>
          <div v-else class="cfw-sticker-grid">
            <button class="cfw-sticker-cell" style="border-style:dashed;justify-content:center;min-height:84px;color:var(--f7-theme-color);font-weight:700;font-size:12px" type="button" data-action="add-custom-sticker" @click="addCustomSticker">＋ 添加表情</button>
            <div v-for="st in customStickers" :key="st.id" class="cfw-sticker-cell" role="button" tabindex="0" data-action="send-custom-sticker" :data-custom-id="st.id" @click="sendCustomSticker(st.id)">
              <button class="cfw-sticker-del" type="button" data-action="del-custom-sticker" :data-custom-id="st.id" aria-label="删除" @click.stop="delCustomSticker(st.id)">×</button>
              <img :src="st.src" :alt="st.label" />
              <small>{{ st.label }}</small>
            </div>
          </div>
        </div>
      </div>
    </template>

    <!-- 手机端：会话列表 -->
    <div v-else class="cfw-page-inner" style="width:100%;box-sizing:border-box">
      <div class="cfw-search-row">
        <button class="cfw-search-pill" type="button" data-action="open-search" @click="openSearch">
          <Search :size="15" /> 搜索{{ isLocal ? '本地联系人' : '当前服务器成员' }}
        </button>
        <button class="cfw-icon-btn primary" type="button" data-action="add-contact" aria-label="添加" @click="openAdd">
          <Plus :size="18" />
        </button>
      </div>

      <div v-if="sessions.length" class="cfw-inset-list session-list">
        <button
          v-for="f in sessions"
          :key="f.id"
          class="cfw-list-row session-card"
          :class="{ pinned: sessionOf(f.id).pinned }"
          type="button"
          :data-chat="f.id"
          @click="openChat(f.id)"
        >
          <div class="cfw-avatar">
            <img v-if="f.whale" src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
            <span v-else>{{ initialOf(displayName(f)) }}</span>
          </div>
          <div class="cfw-row-main">
            <div class="cfw-row-top">
              <span class="cfw-row-title">
                {{ displayName(f) }}
                <span v-if="sessionOf(f.id).pinned" class="cfw-pill-tag">置顶</span>
                <span v-if="f.group" class="cfw-pill-tag neutral">群</span>
              </span>
              <span class="cfw-row-time">{{ sessionOf(f.id).time || '' }}</span>
            </div>
            <div class="cfw-row-sub">
              <span style="overflow:hidden;text-overflow:ellipsis">{{ sessionOf(f.id).last || '' }}</span>
              <span v-if="sessionOf(f.id).unread" class="cfw-unread-pill">{{ sessionOf(f.id).unread }}</span>
            </div>
          </div>
        </button>
      </div>

      <div v-else class="cfw-empty-state qq-empty">
        <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
        <p v-if="isLocal">当前为本地账户 · 仅 P2P 直连<br />点左上头像可接入云服，或从云端好友「加入本地账户」</p>
        <p v-else>暂无会话 · 点击右上「＋」搜索或自举添加好友</p>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { ArrowUp, ChevronLeft, FileText, Mic, Phone, Plus, Search, Smile, Video, X } from 'lucide-vue-next';
import { bumpUI, eng, uiStore } from '../store';

const msgListEl = ref(null);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const isTabletSplit = computed(() => uiStore.width >= 820);
const stickers = computed(() => { uiStore.tick; return window.CFWStickers || null; });
const customStickers = computed(() => { uiStore.tick; return stickers.value ? stickers.value.listCustom() : []; });

const sessions = computed(() => {
  uiStore.tick;
  const s = state.value;
  return (s.friends || [])
    .filter(f => s.sessions[f.id])
    .sort((a, b) => ((s.sessions[b.id]?.pinned ? 1 : 0) - (s.sessions[a.id]?.pinned ? 1 : 0)) || (Number(s.sessions[b.id]?.lastTs || 0) - Number(s.sessions[a.id]?.lastTs || 0)));
});

const activeFriend = computed(() => {
  void uiStore.tick;
  const s = state.value;
  const hit = (s.friends || []).find(f => f.id === s.chatId) || null;
  return hit ? { ...hit } : null;
});

const callDim = computed(() => !isLocal.value && !(activeFriend.value && activeFriend.value.selfDevice));
const subText = computed(() => {
  const f = activeFriend.value;
  if (!f) return '';
  if (f.typing) return '正在输入…';
  if (f.group) return `群聊 · ${(f.members || []).length + 1} 人`;
  return f.mode || '端到端加密';
});

const timelineResult = computed(() => {
  uiStore.tick;
  const e = eng();
  const s = state.value;
  const f = activeFriend.value;
  if (!f || !e) return { items: [], matched: 0 };
  const msgs = s.sessions[f.id]?.messages || [];
  const q = s.chatSearchOpen ? String(s.chatSearchQuery || '').trim().toLowerCase() : '';
  const items = [];
  let lastDay = '';
  let matched = 0;
  msgs.forEach((m, idx) => {
    if (q && !String(m.text || '').toLowerCase().includes(q)) return;
    matched++;
    const day = m.ts ? e.formatDateDivider(m.ts) : '';
    if (day && day !== lastDay) {
      lastDay = day;
      items.push({ type: 'date', label: day });
    }
    const whaleSticker = m.stickerId && window.CFWStickers ? window.CFWStickers.getById(m.stickerId) : null;
    const stickerOnly = !m.recall && !m.replyTo && !m.file && !!(whaleSticker || (m.sticker && m.img));
    const mediaAtt = m.attachment && (m.attachment.kind === 'img' || m.attachment.kind === 'video') ? m.attachment : null;
    const isVideo = !!(m.attachment && m.attachment.kind === 'video');
    const thumb = mediaAtt ? e.mobileAttachmentThumbnailData(mediaAtt) : null;
    const displayImg = !stickerOnly && !isVideo ? (m.img || thumb || null) : (!m.fileData && thumb ? thumb : null);
    const mediaOnly = !stickerOnly && !m.recall && !m.replyTo && !m.file && !!(displayImg || (isVideo && m.fileData)) && (!m.text || m.text === '[图片]' || m.text === '[表情包]' || String(m.text).startsWith('[视频]'));
    const txt = String(m.text || '');
    const showText = !!txt && !whaleSticker && !(m.sticker && txt === '[表情包]') && !((m.img || (mediaAtt && mediaAtt.kind === 'img')) && txt === '[图片]') && !(isVideo && txt.startsWith('[视频]')) && !(m.file && txt.startsWith('[文件]')) && txt !== '[语音]';
    const mediaPlaceholder = !displayImg && !m.fileData && mediaAtt ? (mediaAtt.transferState === 'failed' ? '媒体传输失败 · 点击重试' : (isVideo ? '视频 · 点击加载' : '图片 · 点击查看原图')) : '';
    const reactions = m.reactions ? Object.entries(m.reactions).filter(([, arr]) => Array.isArray(arr) && arr.length).map(([em, arr]) => ({ em, count: arr.length })) : [];
    items.push({ type: 'msg', m, idx, whaleSticker, stickerOnly, mediaOnly, isVideo, displayImg, mediaPlaceholder, showText, reactions, mediaAtt });
  });
  return { items, matched };
});

const timeline = computed(() => timelineResult.value.items);
const matchedCount = computed(() => timelineResult.value.matched);

watch(() => [activeFriend.value?.id, timeline.value.length], async () => {
  await nextTick();
  if (msgListEl.value) msgListEl.value.scrollTop = msgListEl.value.scrollHeight;
});

function sessionOf(id) { return state.value.sessions[id] || {}; }
function displayName(f) { return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name); }
function initialOf(n) { return String(n || '?').trim().slice(0, 1).toUpperCase(); }
function receiptText(m) {
  if (m.read || m.receipt === 'read') return '✓✓';
  if (m.receipt === 'delivered') return '✓';
  return '○';
}
function openSearch() { eng()?.openSearch(); }
function openAdd() { eng()?.openAddContact(); }
function openChat(id) { eng()?.openChatSession(id); }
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
function onSearchInput(ev) {
  eng().state.chatSearchQuery = ev.target.value;
  bumpUI();
}
function startCall(mode) {
  const f = activeFriend.value;
  if (!f || !f.real || !f.fp) return eng()?.showToast('仅真实联系人支持音视频通话', true);
  if (!window.CFWCall) return eng()?.showToast('通话引擎未就绪', true);
  return mode === 'video' ? window.CFWCall.startVideo(f.fp) : window.CFWCall.startVoice(f.fp);
}
function onBubbleClick(ev, item) {
  if (item.m.recall) return;
  if (ev.target.closest('img,video,audio,a,button')) return;
  eng()?.openMobileMsgSheet(item.idx);
}
function openMsgSheet(idx) { eng()?.openMobileMsgSheet(idx); }
function previewImg(src) { uiStore.lightboxSrc = src; }
function onMediaClick(item) {
  const a = item.mediaAtt;
  if (item.m.who === 'them' && a && a.fileId && !item.m.img && !item.m.fileData) {
    eng()?.pullAttachment(a.fileId);
    return;
  }
  if (item.displayImg) uiStore.lightboxSrc = item.displayImg;
}
function downloadFile(m) {
  eng()?.downloadMobileFile(m.attachment?.fileId || '', m.file?.name || '文件');
}
function clearReply() { window.__mobileReplyTo = null; bumpUI(); }
function pickFile() { document.getElementById('mobileFileInput')?.click(); }
function toggleStickers() { eng().state.stickerOpen = !eng().state.stickerOpen; bumpUI(); }
function setStickerTab(tab) { eng().state.stickerTab = tab; bumpUI(); }
function toggleVoice() { eng()?.toggleMobileVoiceRecord(); }
function onMsgInput(ev) {
  if (ev.target.value.trim()) eng()?.sendTyping();
}
function onSend(ev) { eng()?.sendMessage(ev); }
function insertEmoji(em) {
  const inp = document.getElementById('messageInput');
  if (!inp) return;
  const s = inp.selectionStart ?? inp.value.length;
  const e = inp.selectionEnd ?? inp.value.length;
  inp.value = inp.value.slice(0, s) + em + inp.value.slice(e);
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
