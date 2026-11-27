<template>
  <!-- 图片灯箱 -->
  <div v-if="uiStore.lightboxSrc" class="cfw-backdrop center" style="z-index:1100;background:rgba(8,15,28,.92)" @click="uiStore.lightboxSrc = null">
    <button class="cfw-icon-btn" style="position:absolute;top:16px;right:16px;background:rgba(255,255,255,.18);color:#fff" type="button" @click.stop="uiStore.lightboxSrc = null">
      <X :size="20" />
    </button>
    <img :src="uiStore.lightboxSrc" alt="图片预览" style="max-width:94vw;max-height:86dvh;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.5)" @click.stop />
  </div>

  <!-- 各类弹窗 / Sheet -->
  <div id="modalRoot" v-show="!!modal" class="cfw-backdrop" :class="{ hidden: !modal }" @click.self="close">
    <div v-if="modal" class="cfw-sheet" role="dialog" aria-modal="true">
      <div class="cfw-sheet-handle"></div>

      <!-- 1. 服务器与全局设置 -->
      <template v-if="modal.type === 'settings'">
        <div class="cfw-sheet-head">
          <h3>服务器与全局设置</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>

        <div class="cfw-segmented" style="margin-bottom:12px">
          <button class="cfw-seg-btn" :class="{ active: uiStore.theme === 'paper' }" type="button" data-action="set-theme" data-theme="paper" @click="setTheme('paper')">
            ☀ 纸白 · 日间
          </button>
          <button class="cfw-seg-btn" :class="{ active: uiStore.theme === 'deep' }" type="button" data-action="set-theme" data-theme="deep" @click="setTheme('deep')">
            🌙 深海 · 夜航
          </button>
        </div>

        <div v-if="joinedServers.length" class="cfw-info-list" style="margin-bottom:12px">
          <div v-for="s in joinedServers" :key="s.url" class="cfw-info-row">
            <span style="color:var(--cfw-ink)">
              <b>{{ s.cloudNick }}</b>
              <br /><small style="color:var(--cfw-muted)">{{ srvLabel(s.url) }}{{ s.bootstrapped ? ' · 已自举' : '' }}</small>
            </span>
            <span v-if="isCurServer(s.url)" class="cfw-pill-tag">当前</span>
            <button v-else class="cfw-btn sm" type="button" data-action="switch-ws" :data-ws-id="'cloud:' + normKey(s.url)" @click="switchServerWs(s.url)">切换</button>
          </div>
        </div>

        <div style="display:flex;gap:8px;margin-bottom:12px">
          <button class="cfw-btn sm" style="flex:1;color:var(--f7-theme-color)" type="button" data-action="preset-server" :data-server-url="singaporeApi" @click="fillPreset(singaporeApi)">
            新加坡 3核（国内直连）
          </button>
          <button class="cfw-btn sm" style="flex:1" type="button" data-action="preset-server" :data-server-url="defaultApi" @click="fillPreset(defaultApi)">
            官方服（需海外网）
          </button>
        </div>

        <form id="settingsForm" @submit.prevent="onJoinCloud">
          <div class="cfw-field">
            <label>服务器地址（仅支持 https://）</label>
            <input id="apiInput" value="" placeholder="https://..." inputmode="url" required />
          </div>
          <div class="cfw-field">
            <label>本服独立云端昵称（必填，不复用本地自称）</label>
            <input id="cloudJoinNick" value="" minlength="2" maxlength="16" placeholder="为该服务器另起一个云端马甲" required />
          </div>
          <div class="cfw-field">
            <label>加好友验证码（新注册选填）</label>
            <input id="cloudJoinVc" value="" placeholder="留空表示公开可添加" />
          </div>
          <div class="cfw-field">
            <label>12 位身份码凭证（仅登录已有账号时填写）</label>
            <input id="cloudJoinCred" value="" placeholder="新注册留空；登录已有号填 CFW..." />
          </div>
          <button class="cfw-btn primary full" type="submit" style="padding:11px">注册 / 登录并接入此云服</button>
        </form>

        <div style="display:flex;gap:8px;margin-top:12px;padding-top:12px;border-top:0.5px solid var(--cfw-border)">
          <button class="cfw-btn sm" style="flex:1" type="button" data-action="open-local-backup" @click="openBackup">本地迁移包</button>
          <button class="cfw-btn sm" style="flex:1" type="button" data-action="account-switch" @click="openAcctSwitch">多本地账户</button>
        </div>
      </template>

      <!-- 2. 添加联系人 -->
      <template v-else-if="modal.type === 'add-contact'">
        <div class="cfw-sheet-head">
          <h3>{{ isLocal ? '本地账户联系人说明' : '添加联系人' }}</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <template v-if="isLocal">
          <p style="font-size:13.5px;color:var(--cfw-muted);line-height:1.6;margin:0 0 12px">
            本地账户不连接任何云端注册表，也不会把您的本地昵称上传到服务器。如需添加新联系人：请先切换或接入一个云端服务器，在云端通过验证码加为好友，随后在好友资料页点击<b>「加入本地账户」</b>即可升级为本地 P2P 直连好友。
          </p>
          <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings">前往云端服务器管理</button>
        </template>
        <div v-else style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
          <button class="cfw-card" style="text-align:left;cursor:pointer" type="button" data-action="open-bootstrap" @click="openBootstrap">
            <b style="display:block;font-size:15px;margin-bottom:4px">自举</b>
            <small style="color:var(--cfw-muted)">公开云端昵称</small>
          </button>
          <button class="cfw-card" style="text-align:left;cursor:pointer" type="button" data-action="open-search" @click="openSearch">
            <b style="display:block;font-size:15px;margin-bottom:4px">搜索</b>
            <small style="color:var(--cfw-muted)">搜索当前服务器成员</small>
          </button>
        </div>
      </template>

      <!-- 3. 搜索成员 / 本地联系人查找 -->
      <template v-else-if="modal.type === 'search'">
        <div class="cfw-sheet-head">
          <h3>{{ isLocal ? '本地联系人查找' : '搜索成员' }}</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <template v-if="isLocal">
          <p style="font-size:12.5px;color:var(--cfw-muted);margin:0 0 10px">本地账户仅在已放行进入本机的联系人中查找，不向任何云服务器发请求。</p>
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
              <div class="cfw-avatar sm"><img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" /></div>
              <div class="cfw-row-main">
                <div class="cfw-row-title">{{ f.localNick || f.name }}</div>
                <div class="cfw-row-sub">本地 P2P 信任好友 · 点击进入聊天</div>
              </div>
            </button>
          </div>
          <div v-else style="text-align:center;padding:18px;color:var(--cfw-muted);font-size:13px">
            本地账户暂无联系人；可先从云端好友资料页「加入本地账户」
          </div>
        </template>
        <template v-else>
          <p style="font-size:12.5px;color:var(--cfw-muted);margin:0 0 10px">输入完整昵称，查询当前「{{ curServerLabel }}」中已自举的成员。</p>
          <form id="searchForm" style="display:flex;gap:8px;margin-bottom:12px" @submit.prevent="onSearchServer">
            <input id="searchNick" placeholder="完整昵称" required style="flex:1;padding:10px 12px;border-radius:12px;border:0.5px solid var(--cfw-border);background:var(--cfw-surface-soft);color:var(--cfw-ink);outline:none" />
            <button class="cfw-btn primary" type="submit">搜索</button>
          </form>
          <div id="searchResults">
            <div v-if="uiStore.searchLoading" style="text-align:center;padding:14px;color:var(--cfw-muted);font-size:13px">正在查询…</div>
            <div v-else-if="uiStore.searchError" style="text-align:center;padding:14px;color:#ef4444;font-size:13px">{{ uiStore.searchError }}</div>
            <div v-else-if="searchMatches.length" class="cfw-inset-list">
              <div v-for="(r, i) in searchMatches" :key="r.fp || i" class="cfw-list-row" style="cursor:default">
                <div class="cfw-avatar sm">{{ (r.nick || '?').slice(0, 1).toUpperCase() }}</div>
                <div class="cfw-row-main">
                  <div class="cfw-row-title">
                    {{ r.nick }}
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
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <p style="font-size:13px;color:var(--cfw-muted);line-height:1.55;margin:0 0 12px">
          {{ modal.payload.isRefresh ? '该联系人已在列表中；验证后将更新对方最新路由地址并保留全部历史聊天记录。' : '请输入对方自举时设置的加好友验证码；对方未设置验证码时可留空。' }}
        </p>
        <form id="friendAddForm" :data-search-index="modal.payload.index" @submit.prevent="onSubmitFriendAdd">
          <div class="cfw-field">
            <input id="friendVc" placeholder="对方提供的验证码（可留空）" autocomplete="one-time-code" />
          </div>
          <button class="cfw-btn primary full" type="submit" style="padding:11px">
            {{ modal.payload.isRefresh ? '验证并刷新路由' : '验证并添加' }}
          </button>
        </form>
        <div id="friendAddStatus" style="margin-top:8px;text-align:center;font-size:12.5px;color:var(--cfw-muted)" hidden></div>
      </template>

      <!-- 5. 云端自举 -->
      <template v-else-if="modal.type === 'bootstrap'">
        <div class="cfw-sheet-head">
          <h3>{{ state.me.bootstrapped ? '管理自举' : '云端自举' }}</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <form id="bootstrapForm" @submit.prevent="onSaveBootstrap">
          <div class="cfw-field">
            <label>本服云端昵称（独立马甲，勿与本地一致）</label>
            <input id="bootstrapNick" :value="curCloudNick" placeholder="输入本服专用昵称" maxlength="16" required />
          </div>
          <div class="cfw-field">
            <label>加好友验证码（选填）</label>
            <input id="bootstrapVc" :value="state.me.vc || ''" placeholder="留空表示公开可添加" />
          </div>
          <button class="cfw-btn primary full" type="submit" style="padding:11px">
            {{ state.me.bootstrapped ? '更新公开资料' : '保存自举状态' }}
          </button>
          <button v-if="state.me.bootstrapped" class="cfw-btn full" type="button" style="margin-top:8px" data-action="cancel-bootstrap" @click="onCancelBootstrap">
            取消自举
          </button>
        </form>
      </template>

      <!-- 6. 消息操作面板 -->
      <template v-else-if="modal.type === 'msg-sheet' && sheetMsg">
        <div class="cfw-sheet-head">
          <h3>消息操作</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <div style="padding:9px 12px;border-radius:12px;background:var(--cfw-surface-soft);font-size:12.5px;color:var(--cfw-muted);margin-bottom:10px">
          {{ sheetMsgPreview }}
        </div>
        <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-bottom:12px">
          <button
            v-for="em in safeReactions"
            :key="em"
            class="cfw-btn"
            style="font-size:20px;padding:7px 0"
            type="button"
            data-action="mob-react-em"
            :data-idx="modal.payload.idx"
            :data-emoji="em"
            @click="reactMsg(modal.payload.idx, em)"
          >{{ em }}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="cfw-btn full" type="button" data-action="mob-reply" :data-idx="modal.payload.idx" @click="replyMsg(modal.payload.idx)">↩ 引用回复</button>
          <button v-if="canCopySheetMsg" class="cfw-btn full" type="button" data-action="mob-copy" :data-idx="modal.payload.idx" @click="copyMsg(modal.payload.idx)">📋 复制文字</button>
          <button v-if="canEditSheetMsg" class="cfw-btn full" type="button" data-action="mob-edit" :data-idx="modal.payload.idx" @click="editMsg(modal.payload.idx)">✎ 编辑消息</button>
          <button v-if="sheetMsg.who === 'me'" class="cfw-btn danger full" type="button" data-action="mob-recall" :data-idx="modal.payload.idx" @click="recallMsg(modal.payload.idx)">↺ 撤回消息</button>
        </div>
      </template>

      <!-- 7. 会话信息面板 -->
      <template v-else-if="modal.type === 'chat-info' && activeChatFriend">
        <div class="cfw-sheet-head">
          <h3>{{ isLocal ? (activeChatFriend.localNick || activeChatFriend.name) : (activeChatFriend.cloudNick || activeChatFriend.name) }}</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:var(--cfw-muted)">{{ activeChatFriend.online ? (activeChatFriend.mode || '在线') : '离线' }} · 端到端加密会话</p>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="cfw-btn full" type="button" data-action="open-chat-contact" :data-contact-id="activeChatFriend.id" @click="openContact(activeChatFriend.id)">查看联系人档案</button>
          <button class="cfw-btn full" type="button" data-action="toggle-pin" :data-chat-id="activeChatFriend.id" @click="togglePin(activeChatFriend.id)">
            {{ activeChatSession?.pinned ? '取消置顶会话' : '置顶此会话' }}
          </button>
          <button class="cfw-btn danger full" type="button" data-action="clear-chat-msgs" :data-chat-id="activeChatFriend.id" @click="clearMsgs(activeChatFriend.id)">清空本机聊天记录</button>
        </div>
      </template>

      <!-- 8. 整理文件到文件夹 -->
      <template v-else-if="modal.type === 'move-file-folder' && moveTargetFile">
        <div class="cfw-sheet-head">
          <h3>整理文件到文件夹</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:var(--cfw-muted)">{{ moveTargetFile.name }}</p>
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
          >📁 {{ fld.name }}{{ moveTargetFile.folderId === fld.id ? ' · 当前' : '' }}</button>
          <button
            v-if="moveTargetFile.folderId"
            class="cfw-btn full"
            type="button"
            data-action="assign-file-folder"
            :data-file-key="moveTargetFile.id"
            data-folder-id=""
            @click="assignFolder(moveTargetFile.id, '')"
          >📤 移出当前文件夹</button>
          <button
            class="cfw-btn primary full"
            type="button"
            data-action="create-folder-and-move"
            :data-file-key="moveTargetFile.id"
            @click="createAndMove(moveTargetFile.id)"
          >＋ 新建文件夹并移入</button>
        </div>
      </template>

      <!-- 9. 当前账号设置 -->
      <template v-else-if="modal.type === 'cur-acct-settings'">
        <div class="cfw-sheet-head">
          <h3>{{ isLocal ? '本地账户设置' : '当前云端账户设置' }}</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <p style="margin:0 0 12px;font-size:12px;color:var(--cfw-muted);word-break:break-all">
          {{ state.me.code ? '路由号 ' + routeDisplay : '仅本地身份（未连云端）' }} · 指纹 {{ state.me.fp || '—' }}
        </p>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button v-if="state.me.credentialCode" class="cfw-btn full" type="button" data-action="copy-cred-code" @click="copyCred">
            复制 12 位身份码凭证：{{ state.me.credentialCode }}
          </button>
          <template v-if="!isLocal">
            <button class="cfw-btn full" type="button" data-action="open-bootstrap" @click="openBootstrap">修改云端昵称与自举验证码</button>
            <button class="cfw-btn full" type="button" data-action="open-devices" @click="openDevices">设备管理（2+2 槽位）</button>
            <button class="cfw-btn full" type="button" data-action="open-diagnostics" @click="openDiagnostics">连接诊断</button>
            <button class="cfw-btn danger full" type="button" data-action="remove-cloud-ws" :data-ws-id="state.activeWsId" @click="removeCloudWs">移除此云端服务器账户</button>
          </template>
          <button class="cfw-btn full" type="button" data-action="open-local-backup" @click="openBackup">本地密码迁移包（导出 / 离线导入）</button>
          <button class="cfw-btn full" type="button" data-action="account-switch" @click="openAcctSwitch">本机多本地账户隔离</button>
        </div>
      </template>

      <!-- 10. 本地密码迁移包 -->
      <template v-else-if="modal.type === 'local-backup'">
        <div class="cfw-sheet-head">
          <h3>本地密码迁移包</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <p style="margin:0 0 12px;font-size:12.5px;color:var(--cfw-muted);line-height:1.55">
          本地密码绝不发往服务器。导出文件含 X25519 私钥、指纹与好友列表，可在 Windows 与 Android 之间离线互导。
        </p>
        <form id="mobileBackupExportForm" @submit.prevent="onExportBackup" style="margin-bottom:14px">
          <div class="cfw-field">
            <label>导出加密密码（至少 8 位）</label>
            <input id="mobBackupExportPwd" type="password" minlength="8" placeholder="输入本地密码" required />
          </div>
          <button class="cfw-btn primary full" type="submit">导出迁移包（.cfwbackup.json）</button>
        </form>
        <div style="border-top:0.5px solid var(--cfw-border);padding-top:12px">
          <form id="mobileBackupImportForm" @submit.prevent="onImportBackup">
            <div class="cfw-field">
              <label>导入迁移包文件</label>
              <input id="mobBackupImportFile" type="file" accept=".json,.cfwbackup,application/json" required />
            </div>
            <div class="cfw-field">
              <label>导出时的本地密码</label>
              <input id="mobBackupImportPwd" type="password" minlength="8" placeholder="输入本地密码" required />
            </div>
            <button class="cfw-btn full" type="submit">离线导入并还原身份</button>
          </form>
        </div>
      </template>

      <!-- 11. 多本地账户隔离 -->
      <template v-else-if="modal.type === 'account-switch'">
        <div class="cfw-sheet-head">
          <h3>本机多账户隔离</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <div class="cfw-info-list" style="margin-bottom:12px">
          <div v-for="a in localAccounts" :key="a.id" class="cfw-info-row">
            <span style="color:var(--cfw-ink)"><b>{{ a.nick || a.label || a.id }}</b><br /><small style="color:var(--cfw-muted)">{{ a.fp || '尚未初始化密钥' }}</small></span>
            <span v-if="a.id === activeAccountId" class="cfw-pill-tag">当前</span>
            <button v-else class="cfw-btn sm" type="button" @click="switchLocalAcct(a.id)">切换</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <button class="cfw-btn primary full" type="button" @click="createLocalAcct">新建本地独立账户</button>
          <button class="cfw-btn danger full" type="button" @click="resetLocal">仅清除当前账户并重注册</button>
        </div>
      </template>

      <!-- 12. 设备管理 -->
      <template v-else-if="modal.type === 'devices'">
        <div class="cfw-sheet-head">
          <h3>设备管理</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <div v-if="uiStore.devicesLoading" style="text-align:center;padding:14px;color:var(--cfw-muted)">正在读取设备…</div>
        <div v-else-if="uiStore.devicesError" style="text-align:center;padding:14px;color:#ef4444">{{ uiStore.devicesError }}</div>
        <div v-else-if="uiStore.devices.length" class="cfw-info-list" style="margin-bottom:12px">
          <div v-for="d in uiStore.devices" :key="d.id" class="cfw-info-row">
            <span style="color:var(--cfw-ink)"><b>{{ d.label || d.platform }}</b><small v-if="d.id === state.me.deviceId"> · 当前</small></span>
            <div style="display:flex;gap:6px">
              <button class="cfw-btn sm" type="button" @click="renameDevice(d.id)">重命名</button>
              <button v-if="d.id !== state.me.deviceId" class="cfw-btn danger sm" type="button" @click="revokeDevice(d.id)">撤销</button>
            </div>
          </div>
        </div>
        <div v-else style="text-align:center;padding:14px;color:var(--cfw-muted)">暂无其它设备</div>
        <button class="cfw-btn full" type="button" @click="refreshDevices">刷新设备</button>
      </template>

      <!-- 13. 连接诊断 -->
      <template v-else-if="modal.type === 'diagnostics'">
        <div class="cfw-sheet-head">
          <h3>连接诊断</h3>
          <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" data-action="close-modal" @click="close"><X :size="15" /></button>
        </div>
        <div class="cfw-info-list" style="margin-bottom:12px">
          <div class="cfw-info-row"><span>信令 WebSocket</span><span>{{ diag.signal }}</span></div>
          <div class="cfw-info-row"><span>中转 WebSocket</span><span>{{ diag.relay }}</span></div>
          <div class="cfw-info-row"><span>网络状态</span><span>{{ diag.online ? '在线' : '离线' }}</span></div>
        </div>
        <button class="cfw-btn primary full" type="button" @click="resumeNet">重新连接</button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { X } from 'lucide-vue-next';
import { bumpUI, closeUiModal, eng, loadDevices, uiStore } from '../store';

const modal = computed(() => uiStore.modal);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');
const singaporeApi = computed(() => eng()?.SINGAPORE_API || '');
const defaultApi = computed(() => eng()?.DEFAULT_API || '');
const joinedServers = computed(() => (state.value.servers || []).filter(s => s && s.code && s.cloudNick));
const curServerLabel = computed(() => eng()?.friendlyServerLabel(eng()?.getApi()) || '');
const searchMatches = computed(() => { uiStore.tick; return state.value.searchMatches || []; });
const safeReactions = ['👍', '❤️', '😂', '😮', '🔥', '🎉'];

const curCloudNick = computed(() => {
  const wss = eng()?.ensureMobileWorkspaces();
  const cur = wss?.[state.value.activeWsId];
  return (cur && cur.kind === 'cloud' && cur.cloudNick) || '';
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
  uiStore.tick;
  const sock = s => !s ? '未启动' : (['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][s.readyState] || '未知');
  return {
    signal: sock(window.MobileNet?.signalWs),
    relay: sock(window.MobileNet?.relayWs),
    online: navigator.onLine
  };
});

function close() { closeUiModal(); }
function srvLabel(u) { return eng()?.friendlyServerLabel(u) || u; }
function normKey(u) { return eng()?.normServerKey(u) || u; }
function isCurServer(u) { return state.value.activeWsId === 'cloud:' + normKey(u); }
function setTheme(t) { eng()?.applyMobileTheme(t); }
function switchServerWs(u) { close(); eng()?.switchMobileWorkspace('cloud:' + normKey(u)); }
function fillPreset(u) {
  const inp = document.getElementById('apiInput');
  const nick = document.getElementById('cloudJoinNick');
  if (inp) inp.value = u;
  if (nick) nick.focus();
}
function onJoinCloud(ev) { eng()?.joinMobileCloudServer(ev); }
function openBackup() { eng()?.openLocalBackup(); }
function openAcctSwitch() { eng()?.openAccountSwitch(); }
function openSettings() { eng()?.openSettings(); }
function openBootstrap() { eng()?.openBootstrap(); }
function openSearch() { eng()?.openSearch(); }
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
