<template>
  <!-- 图片灯箱（高于弹窗 12000，含双击缩放 + 保存至相册） -->
  <Transition name="fade">
    <div v-if="uiStore.lightboxSrc" class="cfw-backdrop center" style="z-index:13500;background:rgba(8,14,24,.94)" @click="closeLightbox">
      <button class="cfw-icon-btn" style="position:absolute;top:calc(14px + env(safe-area-inset-top));right:14px;background:rgba(255,255,255,.16);color:#fff" type="button" aria-label="关闭预览" @click.stop="closeLightbox">
        <X :size="20" />
      </button>
      <img
        :src="uiStore.lightboxSrc"
        alt="图片预览"
        :style="{ maxWidth: '94vw', maxHeight: '80dvh', borderRadius: '14px', boxShadow: '0 12px 40px rgba(0,0,0,.5)', transform: `scale(${lightboxZoom})`, transition: 'transform 0.2s ease', cursor: lightboxZoom > 1 ? 'zoom-out' : 'zoom-in' }"
        @click.stop="lightboxZoom = lightboxZoom > 1 ? 1 : 2.1"
      />
      <button
        class="cfw-btn"
        style="position:absolute;bottom:calc(22px + env(safe-area-inset-bottom));background:rgba(255,255,255,.16);color:#fff;border-color:rgba(255,255,255,.22);border-radius:999px;padding:10px 22px"
        type="button"
        @click.stop="saveLightbox"
      >
        <Download :size="16" /> 保存图片
      </button>
    </div>
  </Transition>

  <!-- 各类弹窗 / Bottom Sheet（100% Lucide 矢量图标 + 平滑进退场） -->
  <div id="modalRoot" v-show="!!modal" class="cfw-backdrop" :class="{ hidden: !modal }" @click.self="close">
    <Transition name="sheet">
      <div v-if="modal" class="cfw-sheet" role="dialog" aria-modal="true">
        <div class="cfw-sheet-handle"></div>

        <!-- 1. 服务器与全局设置（Harness 风格厂商卡片中枢，绝不直接裸露大表单） -->
        <template v-if="modal.type === 'settings'">
          <div class="cfw-sheet-head">
            <h3>服务器与全局设置</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-segmented" style="margin-bottom:14px">
            <button class="cfw-seg-btn" :class="{ active: uiStore.theme === 'paper' }" type="button" data-action="set-theme" data-theme="paper" @click="setTheme('paper')">
              <Sun :size="15" /> 浅海 · 白昼
            </button>
            <button class="cfw-seg-btn" :class="{ active: uiStore.theme === 'deep' }" type="button" data-action="set-theme" data-theme="deep" @click="setTheme('deep')">
              <Moon :size="15" /> 深海 · 夜航
            </button>
          </div>

          <div class="cfw-section-title" style="margin:2px 2px 4px">已接入的云端服务器</div>
          <p style="margin:0 2px 10px;font-size:12px;color:var(--tg-muted);line-height:1.5">
            管理马甲、设备与诊断直接在对应厂商卡片上进行；每个云服与本地账户严格隔离。
          </p>

          <div v-if="joinedServers.length" class="cfw-provider-grid">
            <article v-for="s in joinedServers" :key="s.url" class="cfw-provider-card" :class="{ active: isCurServer(s.url) }">
              <div class="cfw-provider-top">
                <div class="cfw-provider-ic"><Server :size="17" /></div>
                <div class="cfw-provider-meta">
                  <div class="cfw-provider-name">
                    <span class="cfw-ellipsis">{{ s.cloudNick }}</span>
                    <span class="cfw-pill-tag" :class="{ neutral: !isCurServer(s.url) }">{{ isCurServer(s.url) ? '当前在线' : '已接入' }}</span>
                  </div>
                  <div class="cfw-provider-sub cfw-ellipsis">{{ srvLabel(s.url) }}{{ s.bootstrapped ? ' · 已自举' : '' }}</div>
                </div>
              </div>
              <div class="cfw-provider-ops">
                <button v-if="!isCurServer(s.url)" class="cfw-btn primary sm" type="button" data-action="switch-ws" :data-ws-id="'cloud:' + normKey(s.url)" @click="switchServerWs(s.url)">切换</button>
                <button class="cfw-btn sm" type="button" data-action="edit-server-provider" :data-server-url="s.url" @click="editProviderBootstrap(s.url)"><Pencil :size="13" /> 马甲</button>
                <button class="cfw-btn sm" type="button" data-action="devices-server-provider" :data-server-url="s.url" @click="openProviderDevices(s.url)"><Smartphone :size="13" /> 设备</button>
                <button class="cfw-btn sm" type="button" data-action="diag-server-provider" :data-server-url="s.url" @click="openProviderDiag(s.url)"><Activity :size="13" /> 诊断</button>
                <button class="cfw-btn danger sm" style="margin-left:auto" type="button" aria-label="移除服务器" data-action="remove-cloud-ws" :data-ws-id="'cloud:' + normKey(s.url)" @click="removeProviderWs(s.url)"><Trash2 :size="13" /></button>
              </div>
            </article>
          </div>
          <div v-else class="cfw-provider-card" style="margin-bottom:2px">
            <div class="cfw-provider-top">
              <div class="cfw-provider-ic"><Globe :size="17" /></div>
              <div class="cfw-provider-meta">
                <div class="cfw-provider-name">
                  <span>尚未接入任何云服务器</span>
                  <span class="cfw-pill-tag neutral">纯本地模式</span>
                </div>
                <div class="cfw-provider-sub">仅本地 P2P 直连，零云端串联；点击下方按钮新增云服。</div>
              </div>
            </div>
          </div>

          <button class="cfw-btn primary full" style="padding:12px;margin-top:12px" type="button" data-action="open-cloud-join" @click="openCloudJoin">
            <Plus :size="16" /> 增加云服务器
          </button>

          <div style="display:flex;gap:8px;margin-top:12px;padding-top:12px;border-top:0.5px solid var(--tg-sep)">
            <button class="cfw-btn sm" style="flex:1" type="button" data-action="open-local-backup" @click="openBackup"><HardDriveDownload :size="14" /> 本地迁移包</button>
            <button class="cfw-btn sm" style="flex:1" type="button" data-action="account-switch" @click="openAcctSwitch"><Users :size="14" /> 多本地账户</button>
          </div>
        </template>

        <!-- 1b. 增加云服务器（独立弹窗表单 + 折叠高级选项，铁律 3 严格空白） -->
        <template v-else-if="modal.type === 'cloud-join'">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button class="cfw-icon-btn" style="width:32px;height:32px" type="button" aria-label="返回服务器管理" @click="openSettings"><ChevronLeft :size="18" /></button>
              <h3>增加云服务器</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted);line-height:1.55">
            每个云服务器拥有独立的云端马甲、联系人与空间，绝不复用本地昵称。可先点选下方预设节点快速填入地址。
          </p>

          <div style="display:flex;gap:8px;margin-bottom:12px">
            <button class="cfw-btn sm" style="flex:1;color:var(--tg-accent-ink);white-space:nowrap" type="button" data-action="preset-server" :data-server-url="singaporeApi" @click="fillPreset(singaporeApi)">
              <Globe :size="14" /> 新加坡（国内直连）
            </button>
            <button class="cfw-btn sm" style="flex:1;white-space:nowrap" type="button" data-action="preset-server" :data-server-url="defaultApi" @click="fillPreset(defaultApi)">
              <Server :size="14" /> 官方服（海外）
            </button>
          </div>

          <form id="settingsForm" @submit.prevent="onJoinCloud">
            <div class="cfw-field">
              <label for="apiInput">服务器地址</label>
              <input id="apiInput" :value="modal.payload?.prefillUrl || ''" placeholder="https://..." inputmode="url" required />
            </div>
            <div class="cfw-field">
              <label for="cloudJoinNick">云端昵称（本服独立马甲）</label>
              <input id="cloudJoinNick" value="" minlength="2" maxlength="16" placeholder="2–16 字符，不复用本地自称" required />
            </div>
            <details class="cfw-adv-disclosure">
              <summary>高级选项：加好友验证码 / 12 位身份码凭证登录</summary>
              <div class="cfw-adv-body">
                <div class="cfw-field">
                  <label for="cloudJoinVc">加好友验证码（选填）</label>
                  <input id="cloudJoinVc" value="" placeholder="留空表示公开可添加" />
                </div>
                <div class="cfw-field" style="margin-bottom:0">
                  <label for="cloudJoinCred">12 位身份码凭证（登录已有号时填写）</label>
                  <input id="cloudJoinCred" value="" placeholder="新注册留空；登录已有号填 CFW..." />
                </div>
              </div>
            </details>
            <button class="cfw-btn primary full" type="submit" style="padding:12px;margin-top:12px">注册 / 登录并接入此云服</button>
          </form>
        </template>

        <!-- 2. 添加联系人 -->
        <template v-else-if="modal.type === 'add-contact'">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? '本地账户联系人说明' : '添加联系人' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <template v-if="isLocal">
            <p style="font-size:13.5px;color:var(--tg-muted);line-height:1.6;margin:0 0 14px">
              本地账户不连接任何云端注册表，也不会把您的本地昵称上传到服务器。如需添加新联系人：请先切换或接入一个云端服务器，在云端通过验证码加为好友，随后在好友资料页点击<b>「加入本地账户」</b>即可升级为本地 P2P 直连好友。
            </p>
            <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings">前往云端服务器管理</button>
          </template>
          <div v-else style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <button class="cfw-card" style="text-align:left;cursor:pointer" type="button" data-action="open-bootstrap" @click="openBootstrap">
              <Radio :size="20" style="color:var(--tg-accent-ink);margin-bottom:6px" />
              <b style="display:block;font-size:15px;margin-bottom:3px">云端自举</b>
              <small style="color:var(--tg-muted)">公开云端昵称</small>
            </button>
            <button class="cfw-card" style="text-align:left;cursor:pointer" type="button" data-action="open-search" @click="openSearch">
              <Search :size="20" style="color:var(--tg-accent-ink);margin-bottom:6px" />
              <b style="display:block;font-size:15px;margin-bottom:3px">搜索成员</b>
              <small style="color:var(--tg-muted)">查找当前服务器</small>
            </button>
            <button class="cfw-card" style="grid-column:1 / -1;text-align:left;cursor:pointer;display:flex;align-items:center;gap:12px" type="button" data-action="create-group" @click="openCreateGroup">
              <Users :size="20" style="color:var(--tg-accent-ink);flex:none" />
              <span>
                <b style="display:block;font-size:15px;margin-bottom:2px">创建加密群聊</b>
                <small style="color:var(--tg-muted)">选择当前工作区好友建群并发送群验证码邀请</small>
              </span>
            </button>
          </div>
        </template>

        <!-- 2b. 创建群聊 -->
        <template v-else-if="modal.type === 'create-group'">
          <div class="cfw-sheet-head">
            <h3>创建加密群聊</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <form id="createGroupForm" @submit.prevent="onCreateGroup">
            <div class="cfw-field">
              <label for="groupNameInput">群聊名称</label>
              <input id="groupNameInput" v-model="groupNameDraft" maxlength="24" placeholder="例如：核心讨论组（留空使用默认群名）" />
            </div>
            <div class="cfw-field">
              <label>邀请当前工作区成员（{{ groupMemberIds.length }} 已选）</label>
              <div v-if="groupCandidates.length" class="cfw-inset-list" style="max-height:200px;overflow-y:auto">
                <label
                  v-for="f in groupCandidates"
                  :key="f.id"
                  class="cfw-list-row"
                  style="cursor:pointer"
                >
                  <input type="checkbox" :value="f.id" v-model="groupMemberIds" style="width:18px;height:18px;accent-color:var(--tg-accent);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title cfw-ellipsis">{{ isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name) }}</div>
                    <div class="cfw-row-sub">{{ f.online ? '在线' : '离线' }}</div>
                  </div>
                </label>
              </div>
              <p v-else style="font-size:12.5px;color:var(--tg-muted);margin:6px 0 0">当前工作区暂无可邀请好友，你仍可先创建空群稍后邀请。</p>
            </div>
            <button class="cfw-btn primary full" type="submit" data-action="submit-create-group">创建群聊</button>
          </form>
        </template>

        <!-- 2c. 收到群聊邀请 -->
        <template v-else-if="modal.type === 'group-invite'">
          <div class="cfw-sheet-head">
            <h3>加入加密群聊</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="dismissGroupInvite"><X :size="18" /></button>
          </div>
          <p style="font-size:13.5px;color:var(--tg-muted);line-height:1.6;margin:0 0 12px">
            「{{ state.pendingGroupInvite?.fromName || '好友' }}」邀请你加入群聊 <b>{{ state.pendingGroupInvite?.group?.name || '' }}</b>。请输入群验证码完成加入。
          </p>
          <form id="groupInviteForm" @submit.prevent="onAcceptGroupInvite">
            <div class="cfw-field">
              <label for="mobileGroupInviteCode">群验证码</label>
              <input id="mobileGroupInviteCode" v-model="groupInviteCode" placeholder="输入 6 位群验证码" required />
            </div>
            <div style="display:flex;gap:8px">
              <button class="cfw-btn ghost" style="flex:1" type="button" @click="dismissGroupInvite">忽略</button>
              <button class="cfw-btn primary" style="flex:2" type="submit" data-action="accept-group-invite">验证并加入</button>
            </div>
          </form>
        </template>

        <!-- 3. 搜索成员 / 本地联系人查找 -->
        <template v-else-if="modal.type === 'search'">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? '本地联系人查找' : '搜索成员' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <template v-if="isLocal">
            <p style="font-size:12.5px;color:var(--tg-muted);margin:0 0 10px">本地账户仅在已放行进入本机的联系人中查找，不向任何云服务器发请求。</p>
            <div class="cfw-field" v-if="localRealFriends.length">
              <input id="localSearchFilter" v-model="uiStore.localSearchQuery" placeholder="输入昵称过滤本地联系人…" />
            </div>
            <div v-if="filteredLocalFriends.length" id="localSearchList" class="cfw-inset-list">
              <button
                v-for="f in filteredLocalFriends"
                :key="f.id"
                class="cfw-list-row"
                type="button"
                :data-chat="f.id"
                :data-local-name="(f.localNick || f.name || '').toLowerCase()"
                @click="pickLocalFriend(f.id)"
              >
                <div class="cfw-avatar sm"><img src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" /></div>
                <div class="cfw-row-main">
                  <div class="cfw-row-title cfw-ellipsis">{{ f.localNick || f.name }}</div>
                  <div class="cfw-row-sub">本地 P2P 信任好友 · 点击进入聊天</div>
                </div>
              </button>
            </div>
            <div v-else style="text-align:center;padding:18px;color:var(--tg-muted);font-size:13px">
              本地账户暂无联系人；可先从云端好友资料页「加入本地账户」
            </div>
          </template>
          <template v-else>
            <p style="font-size:12.5px;color:var(--tg-muted);margin:0 0 10px">输入完整昵称，查询当前「{{ curServerLabel }}」中已自举的成员。</p>
            <form id="searchForm" style="display:flex;gap:8px;margin-bottom:12px" @submit.prevent="onSearchServer">
              <input id="searchNick" placeholder="完整昵称" required style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid var(--tg-sep);background:var(--tg-surface-soft);color:var(--tg-ink);outline:none" />
              <button class="cfw-btn primary" type="submit">搜索</button>
            </form>
            <div id="searchResults">
              <div v-if="uiStore.searchLoading" style="text-align:center;padding:14px;color:var(--tg-muted);font-size:13px">正在查询…</div>
              <div v-else-if="uiStore.searchError" style="text-align:center;padding:14px;color:var(--tg-danger);font-size:13px">{{ uiStore.searchError }}</div>
              <div v-else-if="searchMatches.length" class="cfw-inset-list">
                <div v-for="(r, i) in searchMatches" :key="r.fp || i" class="cfw-list-row" style="cursor:default">
                  <div class="cfw-avatar sm" :style="{ background: avatarGradient(r.fp || r.nick) }">{{ (r.nick || '?').slice(0, 1).toUpperCase() }}</div>
                  <div class="cfw-row-main">
                    <div class="cfw-row-title-wrap">
                      <span class="cfw-row-title cfw-ellipsis">{{ r.nick }}</span>
                      <span class="cfw-status-dot" :class="{ online: r.online }"></span>
                    </div>
                    <div class="cfw-row-sub">
                      {{ r.online ? '在线' : '离线' }} · {{ isSelfMatch(r) ? '当前本机马甲' : (isAddedMatch(r) ? '已在联系人中' : '验证后建立好友档案') }}
                    </div>
                  </div>
                  <button
                    class="cfw-btn sm"
                    :class="{ primary: !isSelfMatch(r) }"
                    type="button"
                    data-action="add-search-result"
                    :data-search-index="i"
                    :disabled="isSelfMatch(r)"
                    @click="pickSearchResult(i)"
                  >{{ isSelfMatch(r) ? '我自己' : (isAddedMatch(r) ? '刷新路由' : '添加好友') }}</button>
                </div>
              </div>
            </div>
          </template>
        </template>

        <!-- 4. 好友申请验证码 -->
        <template v-else-if="modal.type === 'friend-request'">
          <div class="cfw-sheet-head">
            <h3>{{ modal.payload.isRefresh ? '刷新联系人路由：' : '添加 ' }}{{ modal.payload.nick || '联系人' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="font-size:13px;color:var(--tg-muted);line-height:1.55;margin:0 0 12px">
            {{ modal.payload.isRefresh ? '该联系人已在列表中；验证后将更新对方最新路由地址并保留全部历史聊天记录。' : '请输入对方自举时设置的加好友验证码；对方未设置验证码时可留空。' }}
          </p>
          <form id="friendAddForm" :data-search-index="modal.payload.index" @submit.prevent="onSubmitFriendAdd">
            <div class="cfw-field">
              <input id="friendVc" placeholder="对方提供的验证码（可留空）" autocomplete="one-time-code" />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">
              {{ modal.payload.isRefresh ? '验证并刷新路由' : '验证并添加' }}
            </button>
          </form>
          <div id="friendAddStatus" style="margin-top:8px;text-align:center;font-size:12.5px;color:var(--tg-muted)" hidden></div>
        </template>

        <!-- 5. 云端自举（受控 ref 防后台刷新覆写） -->
        <template v-else-if="modal.type === 'bootstrap'">
          <div class="cfw-sheet-head">
            <h3>{{ state.me.bootstrapped ? '管理自举' : '云端自举' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <form id="bootstrapForm" @submit.prevent="onSaveBootstrap">
            <div class="cfw-field">
              <label for="bootstrapNick">本服云端昵称（独立马甲，勿与本地一致）</label>
              <input id="bootstrapNick" v-model="bootNick" placeholder="输入本服专用昵称" maxlength="16" required />
            </div>
            <div class="cfw-field">
              <label for="bootstrapVc">加好友验证码（选填）</label>
              <input id="bootstrapVc" v-model="bootVc" placeholder="留空表示公开可添加" />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">
              {{ state.me.bootstrapped ? '更新公开资料' : '保存自举状态' }}
            </button>
            <button v-if="state.me.bootstrapped" class="cfw-btn full" type="button" style="margin-top:8px" data-action="cancel-bootstrap" @click="onCancelBootstrap">
              取消自举
            </button>
          </form>
        </template>

        <!-- 6. 消息操作面板（全 Lucide 图标） -->
        <template v-else-if="modal.type === 'msg-sheet' && sheetMsg">
          <div class="cfw-sheet-head">
            <h3>消息操作</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div style="padding:10px 12px;border-radius:12px;background:var(--tg-surface-soft);font-size:13px;color:var(--tg-muted);margin-bottom:12px;word-break:break-word">
            {{ sheetMsgPreview }}
          </div>
          <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-bottom:14px">
            <button
              v-for="em in safeReactions"
              :key="em"
              class="cfw-btn"
              style="font-size:21px;padding:7px 0"
              type="button"
              data-action="mob-react-em"
              :data-idx="modal.payload.idx"
              :data-emoji="em"
              @click="reactMsg(modal.payload.idx, em)"
            >{{ em }}</button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn full" type="button" data-action="mob-reply" :data-idx="modal.payload.idx" @click="replyMsg(modal.payload.idx)">
              <Reply :size="16" /> 引用回复
            </button>
            <button v-if="canCopySheetMsg" class="cfw-btn full" type="button" data-action="mob-copy" :data-idx="modal.payload.idx" @click="copyMsg(modal.payload.idx)">
              <Copy :size="16" /> 复制文字
            </button>
            <button v-if="canEditSheetMsg" class="cfw-btn full" type="button" data-action="mob-edit" :data-idx="modal.payload.idx" @click="editMsg(modal.payload.idx)">
              <Pencil :size="16" /> 编辑消息
            </button>
            <button v-if="sheetMsg.who === 'me'" class="cfw-btn danger full" type="button" data-action="mob-recall" :data-idx="modal.payload.idx" @click="recallMsg(modal.payload.idx)">
              <Undo2 :size="16" /> 撤回消息
            </button>
          </div>
        </template>

        <!-- 7. 会话信息面板 -->
        <template v-else-if="modal.type === 'chat-info' && activeChatFriend">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? (activeChatFriend.localNick || activeChatFriend.name) : (activeChatFriend.cloudNick || activeChatFriend.name) }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:13px;color:var(--tg-muted)">{{ activeChatFriend.online ? (activeChatFriend.mode || '在线') : '离线' }} · 端到端加密会话</p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn full" type="button" data-action="open-chat-contact" :data-contact-id="activeChatFriend.id" @click="openContact(activeChatFriend.id)">
              <User :size="16" /> 查看联系人档案
            </button>
            <button class="cfw-btn full" type="button" data-action="toggle-pin" :data-chat-id="activeChatFriend.id" @click="togglePin(activeChatFriend.id)">
              <Pin :size="16" /> {{ activeChatSession?.pinned ? '取消置顶会话' : '置顶此会话' }}
            </button>
            <button class="cfw-btn danger full" type="button" data-action="clear-chat-msgs" :data-chat-id="activeChatFriend.id" @click="clearMsgs(activeChatFriend.id)">
              <Trash2 :size="16" /> 清空本机聊天记录
            </button>
          </div>
        </template>

        <!-- 8. 整理文件到文件夹（全 Lucide 图标） -->
        <template v-else-if="modal.type === 'move-file-folder' && moveTargetFile">
          <div class="cfw-sheet-head">
            <h3>整理文件到文件夹</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:13px;color:var(--tg-muted);word-break:break-all">{{ moveTargetFile.name }}</p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button
              v-for="fld in state.folders"
              :key="fld.id"
              class="cfw-btn full"
              type="button"
              data-action="assign-file-folder"
              :data-file-key="moveTargetFile.id"
              :data-folder-id="fld.id"
              @click="assignFolder(moveTargetFile.id, fld.id)"
            >
              <Folder :size="16" /> {{ fld.name }}{{ moveTargetFile.folderId === fld.id ? ' · 当前' : '' }}
            </button>
            <button
              v-if="moveTargetFile.folderId"
              class="cfw-btn full"
              type="button"
              data-action="assign-file-folder"
              :data-file-key="moveTargetFile.id"
              data-folder-id=""
              @click="assignFolder(moveTargetFile.id, '')"
            >
              <FolderOutput :size="16" /> 移出当前文件夹
            </button>
            <button
              class="cfw-btn primary full"
              type="button"
              data-action="create-folder-and-move"
              :data-file-key="moveTargetFile.id"
              @click="createAndMove(moveTargetFile.id)"
            >
              <FolderPlus :size="16" /> 新建文件夹并移入
            </button>
          </div>
        </template>

        <!-- 9. 当前账号设置 -->
        <template v-else-if="modal.type === 'cur-acct-settings'">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? '本地账户设置' : '当前云端账户设置' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12px;color:var(--tg-muted);word-break:break-all">
            {{ state.me.code ? '路由号 ' + routeDisplay : '仅本地身份（未连云端）' }} · 指纹 {{ state.me.fp || '—' }}
          </p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button v-if="state.me.credentialCode" class="cfw-btn full" type="button" data-action="copy-cred-code" @click="copyCred">
              <KeyRound :size="15" /> 复制 12 位身份码凭证：{{ state.me.credentialCode }}
            </button>
            <template v-if="!isLocal">
              <button class="cfw-btn full" type="button" data-action="open-bootstrap" @click="openBootstrap"><Radio :size="15" /> 修改云端昵称与自举验证码</button>
              <button class="cfw-btn full" type="button" data-action="open-devices" @click="openDevices"><Smartphone :size="15" /> 设备管理（2+2 槽位）</button>
              <button class="cfw-btn full" type="button" data-action="open-diagnostics" @click="openDiagnostics"><Activity :size="15" /> 连接诊断</button>
              <button class="cfw-btn danger full" type="button" data-action="remove-cloud-ws" :data-ws-id="state.activeWsId" @click="removeCloudWs"><Trash2 :size="15" /> 移除此云端服务器账户</button>
            </template>
            <button class="cfw-btn full" type="button" data-action="open-local-backup" @click="openBackup"><HardDriveDownload :size="15" /> 本地密码迁移包（导出 / 离线导入）</button>
            <button class="cfw-btn full" type="button" data-action="account-switch" @click="openAcctSwitch"><Users :size="15" /> 本机多本地账户隔离</button>
          </div>
        </template>

        <!-- 10. 本地密码迁移包（分段选择导出/导入，不堆叠双大表单） -->
        <template v-else-if="modal.type === 'local-backup'">
          <div class="cfw-sheet-head">
            <h3>本地密码迁移包</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted);line-height:1.55">
            本地密码绝不发往服务器。导出文件含 X25519 私钥、指纹与好友列表，可在 Windows 与 Android 之间离线互导。
          </p>
          <div class="cfw-segmented" style="margin-bottom:14px">
            <button class="cfw-seg-btn" :class="{ active: backupTab === 'export' }" type="button" data-action="backup-tab-export" @click="backupTab = 'export'">导出迁移包</button>
            <button class="cfw-seg-btn" :class="{ active: backupTab === 'import' }" type="button" data-action="backup-tab-import" @click="backupTab = 'import'">离线导入迁移包</button>
          </div>
          <form v-if="backupTab === 'export'" id="mobileBackupExportForm" @submit.prevent="onExportBackup">
            <div class="cfw-field">
              <label for="mobBackupExportPwd">导出加密密码（至少 8 位）</label>
              <input id="mobBackupExportPwd" type="password" minlength="8" placeholder="输入本地密码" required />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">导出迁移包（.cfwbackup.json）</button>
          </form>
          <form v-else id="mobileBackupImportForm" @submit.prevent="onImportBackup">
            <div class="cfw-field">
              <label for="mobBackupImportFile">导入迁移包文件</label>
              <input id="mobBackupImportFile" type="file" accept=".json,.cfwbackup,application/json" required />
            </div>
            <div class="cfw-field">
              <label for="mobBackupImportPwd">导出时的本地密码</label>
              <input id="mobBackupImportPwd" type="password" minlength="8" placeholder="输入本地密码" required />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">离线导入并还原身份</button>
          </form>
        </template>

        <!-- 11. 多本地账户隔离 -->
        <template v-else-if="modal.type === 'account-switch'">
          <div class="cfw-sheet-head">
            <h3>本机多账户隔离</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-info-list" style="margin-bottom:12px">
            <div v-for="a in localAccounts" :key="a.id" class="cfw-info-row">
              <span style="color:var(--tg-ink)"><b>{{ a.nick || a.label || a.id }}</b><br /><small style="color:var(--tg-muted)">{{ a.fp || '尚未初始化密钥' }}</small></span>
              <span v-if="a.id === activeAccountId" class="cfw-pill-tag">当前</span>
              <button v-else class="cfw-btn sm" type="button" @click="switchLocalAcct(a.id)">切换</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn primary full" type="button" @click="createLocalAcct">新建本地独立账户</button>
            <button class="cfw-btn danger full" type="button" @click="resetLocal">仅清除当前账户并重注册</button>
          </div>
        </template>

        <!-- 12. 设备管理（补齐 2+2 说明 + 平台/ID/活跃时间） -->
        <template v-else-if="modal.type === 'devices'">
          <div class="cfw-sheet-head">
            <h3>设备管理</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted)">同一账号最多登录 2 台 Windows 与 2 台 Android 设备，撤销后下次上线需重新登记。</p>
          <div v-if="uiStore.devicesLoading" style="text-align:center;padding:14px;color:var(--tg-muted)">正在读取设备…</div>
          <div v-else-if="uiStore.devicesError" style="text-align:center;padding:14px;color:var(--tg-danger)">{{ uiStore.devicesError }}</div>
          <div v-else-if="uiStore.devices.length" class="cfw-info-list" style="margin-bottom:12px">
            <div v-for="d in uiStore.devices" :key="d.id" class="cfw-info-row">
              <span style="color:var(--tg-ink);text-align:left">
                <b>{{ d.label || (d.platform === 'android' ? 'Android' : 'Windows') }}</b>
                <small v-if="d.id === state.me.deviceId" style="color:var(--tg-accent-ink)"> · 当前</small>
                <br /><small style="color:var(--tg-muted)">{{ d.platform === 'android' ? 'Android' : 'Windows' }} · {{ seenText(d.lastSeen) }}</small>
              </span>
              <div style="display:flex;gap:6px;flex:none">
                <button class="cfw-btn sm" type="button" @click="renameDevice(d.id)">重命名</button>
                <button v-if="d.id !== state.me.deviceId" class="cfw-btn danger sm" type="button" @click="revokeDevice(d.id)">撤销</button>
              </div>
            </div>
          </div>
          <div v-else style="text-align:center;padding:14px;color:var(--tg-muted)">暂无其它设备</div>
          <button class="cfw-btn full" type="button" @click="refreshDevices">刷新设备</button>
        </template>

        <!-- 13. 连接诊断（补齐联系人 P2P / 中继状态列表） -->
        <template v-else-if="modal.type === 'diagnostics'">
          <div class="cfw-sheet-head">
            <h3>连接诊断</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-info-list" style="margin-bottom:12px">
            <div class="cfw-info-row"><span>信令 WebSocket</span><span>{{ diag.signal }}</span></div>
            <div class="cfw-info-row"><span>中转 WebSocket</span><span>{{ diag.relay }}</span></div>
            <div class="cfw-info-row"><span>网络状态</span><span>{{ diag.online ? '在线' : '离线' }}</span></div>
          </div>
          <div class="cfw-section-title" style="margin-top:4px">联系人连接（{{ diag.peers.length }}）</div>
          <div v-if="diag.peers.length" class="cfw-info-list" style="margin-bottom:12px">
            <div v-for="p in diag.peers" :key="p.fp" class="cfw-info-row">
              <span style="font-family:monospace;font-size:11.5px">{{ p.fp.slice(0, 17) }}…</span>
              <span>{{ p.state }}</span>
            </div>
          </div>
          <div v-else style="text-align:center;padding:12px;color:var(--tg-muted);font-size:12.5px;margin-bottom:12px">还没有建立联系人连接</div>
          <button class="cfw-btn primary full" type="button" @click="resumeNet">重新连接</button>
        </template>
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { Activity, ChevronLeft, Copy, Download, Folder, FolderOutput, FolderPlus, Globe, HardDriveDownload, KeyRound, Moon, Pencil, Pin, Plus, Radio, Reply, Search, Server, Smartphone, Sun, Trash2, Undo2, User, Users, X } from 'lucide-vue-next';
import { avatarGradient, bumpUI, closeUiModal, eng, loadDevices, uiStore } from '../store';

const modal = computed(() => uiStore.modal);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const singaporeApi = computed(() => eng()?.SINGAPORE_API || '');
const defaultApi = computed(() => eng()?.DEFAULT_API || '');
const joinedServers = computed(() => (state.value.servers || []).filter(s => s && s.code && s.cloudNick));
const curServerLabel = computed(() => eng()?.friendlyServerLabel(eng()?.getApi()) || '');
const searchMatches = computed(() => { void uiStore.tick; return state.value.searchMatches || []; });
const safeReactions = ['👍', '❤️', '😂', '😮', '🔥', '🎉'];

const lightboxZoom = ref(1);
watch(() => uiStore.lightboxSrc, () => { lightboxZoom.value = 1; });

const bootNick = ref('');
const bootVc = ref('');
const backupTab = ref('export');
const groupNameDraft = ref('');
const groupMemberIds = ref([]);
const groupInviteCode = ref('');
const groupCandidates = computed(() => (state.value.friends || []).filter(f => f && !f.group && f.real && f.fp));
watch(() => modal.value?.type, (t) => {
  if (t === 'bootstrap') {
    const wss = eng()?.ensureMobileWorkspaces();
    const cur = wss?.[state.value.activeWsId];
    bootNick.value = (cur && cur.kind === 'cloud' && cur.cloudNick) || '';
    bootVc.value = state.value.me?.vc || '';
  } else if (t === 'local-backup') {
    backupTab.value = 'export';
  } else if (t === 'create-group') {
    groupNameDraft.value = '';
    groupMemberIds.value = [];
  } else if (t === 'group-invite') {
    groupInviteCode.value = '';
  }
});

const localRealFriends = computed(() => (state.value.friends || []).filter(f => f && f.real));
const filteredLocalFriends = computed(() => {
  const q = uiStore.localSearchQuery.trim().toLowerCase();
  return q ? localRealFriends.value.filter(f => (f.localNick || f.name || '').toLowerCase().includes(q)) : localRealFriends.value;
});
const activeChatFriend = computed(() => (state.value.friends || []).find(f => f.id === state.value.chatId) || null);
const activeChatSession = computed(() => state.value.sessions[state.value.chatId] || null);
const sheetMsg = computed(() => {
  if (!modal.value || modal.value.type !== 'msg-sheet') return null;
  return activeChatSession.value?.messages?.[Number(modal.value.payload?.idx)] || null;
});
const sheetMsgPreview = computed(() => {
  const m = sheetMsg.value;
  if (!m) return '';
  return String(m.text || (m.img ? '[图片]' : m.audio ? '[语音]' : m.file ? '[文件]' : '消息')).slice(0, 90);
});
const canCopySheetMsg = computed(() => {
  const m = sheetMsg.value;
  return !!(m && m.text && m.text !== '[图片]' && m.text !== '[语音]' && !String(m.text).startsWith('[文件]'));
});
const canEditSheetMsg = computed(() => {
  const m = sheetMsg.value;
  return !!(m && m.who === 'me' && canCopySheetMsg.value && !m.img && !m.audio && !m.file);
});
const moveTargetFile = computed(() => {
  if (!modal.value || modal.value.type !== 'move-file-folder') return null;
  const k = String(modal.value.payload?.fileKey || '');
  return (state.value.files || []).find(x => String(x.id) === k || String(x.fileId || '') === k) || null;
});
const routeDisplay = computed(() => eng()?.displayRouteId(state.value.me.code) || '');
const localAccounts = computed(() => eng()?.readAccountRegistry?.().accounts || []);
const activeAccountId = computed(() => eng()?.activeAccountId || 'default');
const diag = computed(() => {
  void uiStore.tick;
  const sock = s => !s ? '未启动' : (['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][s.readyState] || '未知');
  const peers = Object.entries(window.MobileNet?.peers || {}).map(([fp, p]) => ({
    fp,
    state: p.dc?.readyState === 'open' ? 'P2P 直连' : p.status === 'relay' ? '服务器中转' : (p.pc?.connectionState || p.status || '等待')
  }));
  return {
    signal: sock(window.MobileNet?.signalWs),
    relay: sock(window.MobileNet?.relayWs),
    online: navigator.onLine,
    peers
  };
});

function close() { closeUiModal(); }
function closeLightbox() { uiStore.lightboxSrc = null; }
function saveLightbox() { eng()?.saveImageToGallery?.(uiStore.lightboxSrc); }
function seenText(ts) { return eng()?.deviceSeenText?.(ts) || '—'; }
function srvLabel(u) { return eng()?.friendlyServerLabel(u) || u; }
function normKey(u) { return eng()?.normServerKey(u) || u; }
function isCurServer(u) { return state.value.activeWsId === 'cloud:' + normKey(u); }
function setTheme(t) { eng()?.applyMobileTheme(t); }
function switchServerWs(u) { close(); eng()?.switchMobileWorkspace('cloud:' + normKey(u)); }
function openCloudJoin() { eng()?.openCloudJoin(); }
function editProviderBootstrap(u) { eng()?.openCloudProviderBootstrap(u); }
function openProviderDevices(u) { eng()?.openCloudProviderDevices(u); }
function openProviderDiag(u) { eng()?.openCloudProviderDiagnostics(u); }
function removeProviderWs(u) { eng()?.removeMobileCloudWorkspace('cloud:' + normKey(u)); }
function fillPreset(u) {
  const inp = document.getElementById('apiInput');
  const nick = document.getElementById('cloudJoinNick');
  if (inp) inp.value = u;
  if (nick) {
    nick.focus();
    setTimeout(() => nick.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120);
  }
}
function onJoinCloud(ev) { eng()?.joinMobileCloudServer(ev); }
function openBackup() { eng()?.openLocalBackup(); }
function openAcctSwitch() { eng()?.openAccountSwitch(); }
function openSettings() { eng()?.openSettings(); }
function openBootstrap() { eng()?.openBootstrap(); }
function openSearch() { eng()?.openSearch(); }
function openCreateGroup() { eng()?.openCreateGroup(); }
function onCreateGroup() { eng()?.createMobileGroup(groupNameDraft.value, groupMemberIds.value); }
function onAcceptGroupInvite() { eng()?.acceptMobileGroupInvite(groupInviteCode.value); }
function dismissGroupInvite() { eng()?.dismissMobileGroupInvite(); }
function openDevices() { eng()?.openDevices(); }
function openDiagnostics() { eng()?.openDiagnostics(); }
function pickLocalFriend(id) { close(); eng()?.openChatSession(id); }
async function onSearchServer() {
  uiStore.searchLoading = true;
  uiStore.searchError = '';
  try {
    await eng()?.searchServerData(document.getElementById('searchNick')?.value || '');
  } catch (err) {
    uiStore.searchError = err?.message || '查询失败';
  } finally {
    uiStore.searchLoading = false;
    bumpUI();
  }
}
function isSelfMatch(r) { return !!(state.value.me.fp && r.fp === state.value.me.fp); }
function isAddedMatch(r) { return (state.value.friends || []).some(f => f.real && f.fp === r.fp); }
function pickSearchResult(i) { eng()?.openFriendRequest(i); }
function onSubmitFriendAdd(ev) { eng()?.sendFriendRequest(ev); }
function onSaveBootstrap(ev) { eng()?.saveBootstrap(ev); }
function onCancelBootstrap() { eng()?.cancelBootstrap(); }
function reactMsg(idx, em) { eng()?.reactMsg(idx, em); }
function replyMsg(idx) { eng()?.replyMsg(idx); }
function copyMsg(idx) { eng()?.copyMsg(idx); }
function editMsg(idx) { eng()?.editMsg(idx); }
function recallMsg(idx) { eng()?.recallMsg(idx); }
function openContact(id) { close(); eng().state.contactId = id; eng()?.setPage('contacts'); }
function togglePin(id) { close(); eng()?.toggleMobilePin(id); }
function clearMsgs(id) { eng()?.clearChatSession(id); }
function assignFolder(fileKey, folderId) { eng()?.assignFileFolder(fileKey, folderId); }
function createAndMove(fileKey) { eng()?.createFolderAndMove(fileKey); }
function copyCred() {
  if (state.value.me.credentialCode) {
    navigator.clipboard?.writeText?.(state.value.me.credentialCode).catch(() => {});
    eng()?.showToast('已复制 12 位身份码凭证');
  }
}
function removeCloudWs() { eng()?.removeMobileCloudWorkspace(state.value.activeWsId); }
function onExportBackup(ev) { eng()?.exportMobileLocalBackup(ev); }
function onImportBackup(ev) { eng()?.importMobileLocalBackup(ev); }
function switchLocalAcct(id) { eng()?.switchMobileAccount(id); }
function createLocalAcct() { eng()?.createMobileAccount(); }
function resetLocal() { eng()?.resetLocalData(); }
function renameDevice(id) { eng()?.renameMobileDevice(id).then(() => loadDevices()); }
function revokeDevice(id) { eng()?.revokeMobileDevice(id).then(() => loadDevices()); }
function refreshDevices() { loadDevices(); }
function resumeNet() { window.MobileNet?.resume?.(); close(); eng()?.showToast('已请求重新连接'); }
</script>
