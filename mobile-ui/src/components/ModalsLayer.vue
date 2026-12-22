<template>
  <!-- 图片灯箱（高于弹窗 12000，含双指捏合缩放、平移、下滑关闭、双击缩放 + 兼容 Android 返回键） -->
  <Transition name="fade">
    <div
      v-if="uiStore.lightboxSrc"
      id="imgLightbox"
      class="cfw-backdrop center cfw-lightbox"
      :class="{ open: !!uiStore.lightboxSrc }"
      :style="lightboxBackdropStyle"
      @click="onLbBackdropClick"
      @touchstart.passive="onLbTouchStart"
      @touchmove="onLbTouchMove"
      @touchend.passive="onLbTouchEnd"
      @touchcancel.passive="onLbTouchEnd"
    >
      <button class="cfw-icon-btn cfw-lightbox-close" type="button" aria-label="关闭预览" @click.stop="closeLightbox">
        <X :size="22" />
      </button>
      <img
        :src="uiStore.lightboxSrc"
        alt="图片预览"
        class="cfw-lightbox-img"
        :style="lightboxImgStyle"
        draggable="false"
        @click.stop
        @dblclick.stop="onLbImgDblClick"
      />
      <button
        class="cfw-btn"
        style="position:absolute;bottom:calc(22px + env(safe-area-inset-bottom));z-index:2;background:rgba(255,255,255,.16);color:#fff;border-color:rgba(255,255,255,.22);border-radius:999px;padding:10px 22px"
        type="button"
        @click.stop="saveLightbox"
      >
        <Download :size="16" /> 保存图片
      </button>
    </div>
  </Transition>

  <!-- 主弹窗 / Bottom Sheet 层（Telegram 级弹簧滑入 + 背景虚化过渡，保留 #modalRoot.hidden 供 E2E 门禁检测） -->
  <div id="modalRoot" class="cfw-backdrop cfw-modal-backdrop" :class="{ hidden: !modal, open: !!modal }" @click.self="close">
    <Transition name="sheet-panel">
      <div v-if="modal" class="cfw-sheet" role="dialog" aria-modal="true">
      <div class="cfw-sheet-handle"></div>

        <!-- 1. 统一设置中枢（清晰拆分为两大域：本机与通用设置 vs 当前云端服务器设置） -->
        <template v-if="modal.type === 'settings'">
          <div class="cfw-sheet-head" style="margin-bottom:10px">
            <h3>{{ tr('设置中心', 'Settings') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>

          <!-- 两大权威域切换器：本机与通用 vs 当前云端服务器 -->
          <div class="cfw-settings-scope-tabs" role="tablist" :aria-label="tr('设置分组', 'Settings Scope')">
            <button
              class="cfw-settings-scope-tab"
              :class="{ active: settingsTab === 'local' }"
              type="button"
              role="tab"
              :aria-selected="settingsTab === 'local'"
              data-settings-tab="local"
              @click="settingsTab = 'local'"
            >
              <Smartphone :size="15" />
              <span>{{ tr('本机与通用', 'Local & General') }}</span>
            </button>
            <button
              class="cfw-settings-scope-tab"
              :class="{ active: settingsTab === 'cloud' }"
              type="button"
              role="tab"
              :aria-selected="settingsTab === 'cloud'"
              data-settings-tab="cloud"
              @click="settingsTab = 'cloud'"
            >
              <Cloud :size="15" />
              <span>{{ tr('当前云端服务器', 'Cloud Server') }}</span>
              <span class="cfw-scope-dot" :class="isLocal ? 'is-local' : activeServerConnStatus.kind" aria-hidden="true"></span>
            </button>
          </div>

          <!-- ==================== 域 A：本机与通用设置 ==================== -->
          <div v-show="settingsTab === 'local'" class="cfw-settings-panel" data-settings-panel="local">
            <div class="cfw-settings-scope-banner local">
              <Smartphone :size="15" style="flex:none" />
              <span>{{ tr('本机与通用设置 · 仅保存于当前设备，不会同步至任何云服务器', 'Local & General · Saved on this device only, never synced to servers') }}</span>
            </div>

            <!-- A1. 语言与外观主题 -->
            <section class="cfw-settings-domain">
              <div class="cfw-section-title" style="margin:6px 2px 6px">{{ tr('语言与外观主题', 'Language & Appearance') }}</div>
              <div class="lang-seg" role="radiogroup" :aria-label="tr('界面语言', 'Language')">
                <button
                  class="lang-seg-btn"
                  :class="{ active: uiLang === 'zh-CN' }"
                  type="button"
                  data-action="set-lang"
                  data-lang="zh-CN"
                  @click="setLang('zh-CN')"
                >{{ i18nT('lang.zh') }}</button>
                <button
                  class="lang-seg-btn"
                  :class="{ active: uiLang === 'en' }"
                  type="button"
                  data-action="set-lang"
                  data-lang="en"
                  @click="setLang('en')"
                >{{ i18nT('lang.en') }}</button>
              </div>

              <div class="cfw-style-grid">
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'paper' }" type="button" data-action="set-theme" data-theme="paper" @click="setTheme('paper')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#dceaf5,#2481cc)"></span>
                  <span>{{ tr('浅海 · 白昼', 'Ocean Day') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'deep' }" type="button" data-action="set-theme" data-theme="deep" @click="setTheme('deep')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#0e1621,#2b5278)"></span>
                  <span>{{ tr('深海 · 夜航', 'Deep Night') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'forest' }" type="button" data-action="set-theme" data-theme="forest" @click="setTheme('forest')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#d7ede2,#16805a)"></span>
                  <span>{{ tr('翠林 · 青岚', 'Forest') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'sunset' }" type="button" data-action="set-theme" data-theme="sunset" @click="setTheme('sunset')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#fce7d6,#d96b27)"></span>
                  <span>{{ tr('暖阳 · 琥珀', 'Amber') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'sakura' }" type="button" data-action="set-theme" data-theme="sakura" @click="setTheme('sakura')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#fbe2ee,#c84b82)"></span>
                  <span>{{ tr('樱落 · 微光', 'Sakura') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: uiStore.theme === 'graphite' }" type="button" data-action="set-theme" data-theme="graphite" @click="setTheme('graphite')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#101214,#6373e8)"></span>
                  <span>{{ tr('极简 · 石墨', 'Graphite') }}</span>
                </button>
              </div>

              <div class="cfw-section-title" style="margin:6px 2px 8px">{{ tr('聊天背景与自定义壁纸（仅存本机）', 'Chat Wallpaper (On-device Only)') }}</div>
              <div class="cfw-style-grid">
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'wave' }" type="button" @click="pickWallpaper('wave')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#dceaf5,#ddf0ec)"></span>
                  <span>{{ tr('默认波纹', 'Wave') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'minimal' }" type="button" @click="pickWallpaper('minimal')">
                  <span class="cfw-style-swatch" style="background:#eef2f7"></span>
                  <span>{{ tr('极简纯色', 'Minimal') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'dots' }" type="button" @click="pickWallpaper('dots')">
                  <span class="cfw-style-swatch" style="background:radial-gradient(#64748b 1.2px,#f1f5f9 1.2px);background-size:6px 6px"></span>
                  <span>{{ tr('星点网格', 'Dots') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'aurora' }" type="button" @click="pickWallpaper('aurora')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(135deg,#0f2027,#2c5364)"></span>
                  <span>{{ tr('极光流光', 'Aurora') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'dusk' }" type="button" @click="pickWallpaper('dusk')">
                  <span class="cfw-style-swatch" style="background:linear-gradient(145deg,#fbd3e9,#f9e2c8,#cfe2f3)"></span>
                  <span>{{ tr('暮色云霞', 'Dusk') }}</span>
                </button>
                <button class="cfw-style-card" :class="{ active: mobileWallpaper.id === 'custom' }" type="button" @click="onCustomWallpaperCardClick">
                  <span
                    class="cfw-style-swatch"
                    :style="mobileWallpaper.hasCustom ? { backgroundImage: 'var(--tg-chat-custom-bg)', backgroundSize: 'cover', backgroundPosition: 'center' } : { background: 'linear-gradient(135deg,#38bdf8,#818cf8)' }"
                  ></span>
                  <span>{{ tr('自定义图片', 'Custom Photo') }}</span>
                </button>
              </div>
              <div class="cfw-inset-list" style="margin-bottom:10px">
                <div class="cfw-setting-row">
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:13.5px">{{ tr(`背景柔暗度（${mobileWallpaper.dim}%）`, `Wallpaper Dimming (${mobileWallpaper.dim}%)`) }}</div>
                    <input type="range" min="0" max="65" :value="mobileWallpaper.dim" style="width:100%" @input="onMobileWpDim($event.target.value)" />
                  </div>
                  <div v-if="mobileWallpaper.hasCustom" style="display:flex;gap:6px;flex:none">
                    <button class="cfw-btn primary sm" type="button" @click="openMobileWallpaperPicker">{{ tr('换图', 'Change') }}</button>
                    <button class="cfw-btn sm" type="button" @click="resetMobileWallpaper">{{ tr('重置', 'Reset') }}</button>
                  </div>
                </div>
              </div>
            </section>

            <!-- A2. 本机身份与备份 -->
            <section class="cfw-settings-domain">
              <div class="cfw-section-title" style="margin:12px 2px 8px">{{ tr('本机身份与备份', 'Local Identity & Backup') }}</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">
                <button class="cfw-btn sm" style="padding:10px 8px" type="button" data-action="open-qr-share" @click="openQrShare('friend')">
                  <QrCode :size="15" /> {{ i18nT('qr.myCard') }}
                </button>
                <button class="cfw-btn primary sm" style="padding:10px 8px" type="button" data-action="open-qr-import" @click="openQrImport()">
                  <ScanLine :size="15" /> {{ i18nT('qr.scanOrPaste') }}
                </button>
              </div>
              <div class="cfw-inset-list">
                <div v-if="isLocal" class="cfw-setting-row">
                  <span class="cfw-avatar sm local-av" style="flex:none">
                    <img v-if="localWsAvatar" :src="localWsAvatar" :alt="tr('本机头像', 'Local Avatar')" />
                    <img v-else src="assets/mascot-whale-hero.jpg" :alt="tr('默认头像', 'Default Avatar')" />
                  </span>
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14px">{{ tr('本机账户头像', 'Local Account Avatar') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('自动居中裁切为正方形，仅存本机', 'Auto-cropped square, stored locally only') }}</div>
                  </div>
                  <div style="display:flex;gap:6px;flex:none">
                    <button class="cfw-btn primary sm" type="button" @click="openMobileAvatarPicker">{{ tr('选图', 'Pick') }}</button>
                    <button v-if="localWsAvatar" class="cfw-btn sm" type="button" @click="resetMobileAvatar">{{ tr('恢复', 'Reset') }}</button>
                  </div>
                </div>
                <div v-if="isLocal" class="cfw-av-preset-row">
                  <button
                    v-for="av in MOBILE_AVATAR_PRESETS"
                    :key="av.id"
                    type="button"
                    class="cfw-av-preset-btn"
                    :class="{ active: localWsAvatar === av.src }"
                    :title="tr(av.zh, av.en)"
                    @click="pickMobilePresetAvatar(av.src)"
                  >
                    <img :src="av.src" :alt="tr(av.zh, av.en)" />
                  </button>
                </div>
                <button class="cfw-list-row" type="button" data-action="open-local-backup" @click="openBackup('export')">
                  <HardDriveDownload :size="18" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14.5px">{{ tr('本地密码迁移包（导出 / 离线导入）', i18nT('settings.backup') + ' / ' + i18nT('settings.restore')) }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('密码绝不上云，离线跨设备还原身份', 'Password stays offline; restore keys across devices') }}</div>
                  </div>
                  <ChevronRight :size="16" style="color:var(--tg-muted)" />
                </button>
                <button class="cfw-list-row" type="button" data-action="account-switch" @click="openAcctSwitch">
                  <Users :size="18" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14.5px">{{ tr('本机独立身份库（多本地账户）', i18nT('settings.account')) }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('密钥、好友与聊天记录完全隔离', 'Isolated keys, contacts, and chat history per account') }}</div>
                  </div>
                  <ChevronRight :size="16" style="color:var(--tg-muted)" />
                </button>
                <button class="cfw-list-row" type="button" data-action="open-blocked-peers" @click="openBlockedPeers">
                  <Ban :size="18" style="color:var(--tg-danger);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14.5px">{{ tr('黑名单管理（查看与解除拉黑）', 'Blocked List (view & unblock)') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('纯本机生效，按指纹/昵称拦截消息、好友请求与来电', 'Local-only; drop messages, friend requests and calls by fingerprint/nickname') }}</div>
                  </div>
                  <ChevronRight :size="16" style="color:var(--tg-muted)" />
                </button>
              </div>
            </section>

            <!-- A3. 后台保活与通知 -->
            <section class="cfw-settings-domain">
              <div class="cfw-section-title" style="margin:12px 2px 8px">{{ i18nT('settings.keepalive') }}</div>
              <div class="cfw-inset-list" style="margin-bottom:8px">
                <template v-if="androidStatus">
                  <div class="cfw-setting-row">
                    <Bell :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('系统通知权限', 'System Notifications') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('允许锁屏与后台弹出新消息横幅和提示音', 'Allow lock-screen banners and background message alerts') }}</div>
                    </div>
                    <button
                      v-if="!androidStatus.notifGranted"
                      class="cfw-btn primary sm"
                      type="button"
                      data-action="req-notif-perm"
                      @click="requestNotifPerm"
                    >{{ tr('去开启', 'Enable') }}</button>
                    <button
                      v-else
                      class="cfw-status-chip ok"
                      type="button"
                      @click="openNotifSettings"
                    >{{ tr('已开启', 'Enabled') }}</button>
                  </div>

                  <div class="cfw-setting-row">
                    <Radio :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">
                        {{ tr('后台常驻保活', 'Background Keepalive') }}
                        <span class="cfw-status-chip" :class="androidStatus.keepAliveRunning ? 'ok' : 'warn'" style="margin-left:4px">
                          {{ androidStatus.keepAliveRunning ? tr('运行中', 'Running') : tr('未启动', 'Stopped') }}
                        </span>
                      </div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('前台服务 + 22s 心跳，切后台和息屏不掉线', 'Foreground service + 22s heartbeat to stay online in background') }}</div>
                    </div>
                    <button
                      class="cfw-switch"
                      :class="{ on: notifyPrefs.keepAliveEnabled }"
                      type="button"
                      role="switch"
                      :aria-checked="notifyPrefs.keepAliveEnabled"
                      data-action="toggle-keepalive"
                      @click="togglePref('keepAliveEnabled')"
                    ></button>
                  </div>

                  <div class="cfw-setting-row">
                    <BatteryCharging :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('忽略电池优化白名单', 'Battery Optimization Whitelist') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ oemBatteryHint }}</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;flex:none">
                      <button
                        v-if="!androidStatus.batteryIgnored"
                        class="cfw-btn primary sm"
                        type="button"
                        data-action="req-battery-whitelist"
                        @click="requestBatteryWhitelist"
                      >{{ tr('一键放行', 'Allow') }}</button>
                      <button
                        v-else
                        class="cfw-status-chip ok"
                        type="button"
                        @click="openOemBgSettings"
                      >{{ tr('已放行', 'Allowed') }}</button>
                      <button
                        class="cfw-btn sm"
                        type="button"
                        data-action="open-oem-bg-settings"
                        @click="openOemBgSettings"
                      >{{ tr('系统后台', 'OEM') }}</button>
                    </div>
                  </div>

                  <div class="cfw-setting-row">
                    <Smartphone :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('开机自动恢复保活', 'Auto-Start on Boot') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('重启手机后自动拉起加密保活服务（可选）', 'Restore encrypted keepalive service after reboot (optional)') }}</div>
                    </div>
                    <button
                      class="cfw-switch"
                      :class="{ on: !!androidStatus.bootAutoStart }"
                      type="button"
                      role="switch"
                      :aria-checked="!!androidStatus.bootAutoStart"
                      data-action="toggle-boot-autostart"
                      @click="toggleBootAutoStart"
                    ></button>
                  </div>

                  <div v-if="supportsPrivacyScreen" class="cfw-setting-row">
                    <Shield :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('防截屏与多任务隐私屏（FLAG_SECURE）', 'Privacy Screen (FLAG_SECURE)') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('开启后最近任务预览与截屏仅显示空白，敏感聊天不被偷窥。', 'Blur/hide recents preview and block screenshots for sensitive chats.') }}</div>
                    </div>
                    <button
                      class="cfw-switch"
                      :class="{ on: privacyScreenOn }"
                      type="button"
                      role="switch"
                      :aria-checked="privacyScreenOn"
                      data-action="toggle-privacy-screen"
                      @click="togglePrivacyScreen"
                    ></button>
                  </div>

                  <div v-if="supportsNotifyPrivacyMode" class="cfw-setting-row">
                    <Shield :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('锁屏通知隐私摘要', 'Lockscreen Notification Privacy') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('开启后锁屏仅显示「收到 1 条新加密消息」，不暴露发件人与内容。', 'Hide sender and message preview on lockscreen ("1 new encrypted message").') }}</div>
                    </div>
                    <button
                      class="cfw-switch"
                      :class="{ on: notifyPrivacyModeOn }"
                      type="button"
                      role="switch"
                      :aria-checked="notifyPrivacyModeOn"
                      data-action="toggle-notify-privacy-mode"
                      @click="toggleNotifyPrivacyMode"
                    ></button>
                  </div>

                  <div v-if="supportsAppLock" class="cfw-setting-row" style="flex-direction:column;align-items:stretch;gap:8px">
                    <div style="display:flex;align-items:center;gap:11px">
                      <Lock :size="17" style="color:var(--tg-accent-ink);flex:none" />
                      <div class="cfw-row-main">
                        <div class="cfw-row-title" style="font-size:14px">{{ tr('生物识别 / 凭据应用锁', 'Biometric & Device App Lock') }}</div>
                        <div class="cfw-row-sub" style="font-size:12px">{{ tr('切后台自动叠加防窥遮罩，超时返回需指纹、面容或系统锁屏密码解锁（不中断保活通道）。', 'Hides screen on background and requires biometric/device PIN after timeout without interrupting keepalive.') }}</div>
                      </div>
                    </div>
                    <div class="cfw-segmented" style="margin-bottom:0" role="radiogroup" :aria-label="tr('应用锁', 'App Lock')">
                      <button
                        v-for="opt in appLockOptions"
                        :key="opt.key"
                        class="cfw-seg-btn"
                        :class="{ active: appLockMode === opt.key }"
                        type="button"
                        style="font-size:12px;padding:6px 4px"
                        :data-action="'set-app-lock-' + opt.key"
                        @click="setAppLock(opt.key)"
                      >{{ opt.label }}</button>
                    </div>
                  </div>

                  <div v-if="supportsKeepAliveMode" class="cfw-setting-row">
                    <Radio :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('后台保活模式', 'Keepalive Mode') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('省电推荐：允许系统适度休眠；高实时：更积极保活，耗电略增。', 'Balanced lets the system sleep more; High-realtime stays online at slightly higher battery cost.') }}</div>
                    </div>
                    <div class="cfw-segmented" style="flex:none;min-width:132px">
                      <button class="cfw-seg-btn" :class="{ active: keepAliveMode === 'balanced' }" type="button" @click="setKaMode('balanced')">{{ tr('省电推荐', 'Balanced') }}</button>
                      <button class="cfw-seg-btn" :class="{ active: keepAliveMode === 'high' }" type="button" @click="setKaMode('high')">{{ tr('高实时', 'High') }}</button>
                    </div>
                  </div>

                  <div v-if="supportsUnifiedPush" class="cfw-setting-row" style="flex-direction:column;align-items:stretch;gap:8px">
                    <div style="display:flex;align-items:center;gap:11px">
                      <Radio :size="17" style="color:var(--tg-accent-ink);flex:none" />
                      <div class="cfw-row-main">
                        <div class="cfw-row-title" style="font-size:14px">
                          {{ tr('UnifiedPush 零明文唤醒（可选）', 'UnifiedPush Wake (Optional)') }}
                          <span class="cfw-status-chip" :class="unifiedPushStatus.enabled ? (unifiedPushStatus.hasEndpoint ? 'ok' : 'warn') : ''" style="margin-left:4px">
                            {{ unifiedPushStatus.enabled
                              ? (unifiedPushStatus.hasEndpoint ? tr('已就绪', 'Ready') : tr('等待分发器', 'Pending'))
                              : tr('默认关闭', 'Off') }}
                          </span>
                        </div>
                        <div class="cfw-row-sub" style="font-size:12px">
                          {{ tr('默认关闭。搭配 ntfy / Sunup 等开源分发器，离线仅发送空唤醒 {"t":"wake"}，绝不外泄任何发送者或内容。', 'Off by default. With open-source distributors (ntfy/Sunup), offline wake sends only {"t":"wake"} with zero metadata.') }}
                        </div>
                      </div>
                      <button
                        class="cfw-switch"
                        :class="{ on: !!unifiedPushStatus.enabled }"
                        type="button"
                        role="switch"
                        :aria-checked="!!unifiedPushStatus.enabled"
                        data-action="toggle-unified-push"
                        @click="toggleUnifiedPush"
                      ></button>
                    </div>
                    <div v-if="unifiedPushStatus.distributors.length > 0" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-left:28px">
                      <span style="font-size:12px;color:var(--tg-muted)">{{ tr('开源分发器', 'Distributor') }}</span>
                      <select
                        v-if="unifiedPushStatus.distributors.length > 1"
                        class="cfw-input"
                        style="width:auto;min-width:140px;padding:4px 8px;font-size:12px"
                        :value="unifiedPushStatus.distributor || unifiedPushStatus.distributors[0].pkg"
                        @change="selectUnifiedPushDistributor($event.target.value)"
                      >
                        <option v-for="d in unifiedPushStatus.distributors" :key="d.pkg" :value="d.pkg">{{ d.label }}</option>
                      </select>
                      <span v-else style="font-size:12px;color:var(--tg-text)">{{ unifiedPushStatus.distributors[0].label }}</span>
                    </div>
                  </div>
                </template>

                <div class="cfw-setting-row">
                  <Bell :size="17" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14px">{{ tr('新消息提醒', 'Message Alerts') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('前台悬浮横幅 + 后台系统通知提醒', 'In-app banners + background system notifications') }}</div>
                  </div>
                  <button
                    class="cfw-switch"
                    :class="{ on: notifyPrefs.notifyEnabled }"
                    type="button"
                    role="switch"
                    :aria-checked="notifyPrefs.notifyEnabled"
                    @click="togglePref('notifyEnabled')"
                  ></button>
                </div>

                <div class="cfw-setting-row">
                  <Shield :size="17" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14px">{{ tr('通知显示消息内容', 'Show Message Preview') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('关闭后仅显示「收到一条新加密消息」', 'When off, notifications only show "New encrypted message"') }}</div>
                  </div>
                  <button
                    class="cfw-switch"
                    :class="{ on: notifyPrefs.notifyPreview }"
                    type="button"
                    role="switch"
                    :aria-checked="notifyPrefs.notifyPreview"
                    @click="togglePref('notifyPreview')"
                  ></button>
                </div>

                <div class="cfw-setting-row">
                  <Volume2 :size="17" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14px">{{ tr('提示音与震动反馈', 'Sound & Vibration') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('收到新消息时播放轻提示音与触感震动', 'Play alert tone and haptic feedback on new messages') }}</div>
                  </div>
                  <button
                    class="cfw-switch"
                    :class="{ on: notifyPrefs.notifySound && notifyPrefs.notifyVibrate }"
                    type="button"
                    role="switch"
                    :aria-checked="notifyPrefs.notifySound && notifyPrefs.notifyVibrate"
                    @click="toggleSoundAndVibrate"
                  ></button>
                </div>

                <div class="cfw-setting-row">
                  <CheckCheck :size="17" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14px">{{ i18nT('settings.readReceipts') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ i18nT('settings.readReceiptsHint') }}</div>
                  </div>
                  <button
                    class="cfw-switch"
                    :class="{ on: notifyPrefs.sendReadReceipts !== false }"
                    type="button"
                    role="switch"
                    :aria-checked="notifyPrefs.sendReadReceipts !== false"
                    data-action="toggle-read-receipts"
                    @click="togglePref('sendReadReceipts')"
                  ></button>
                </div>
              </div>

              <!-- 手机视频通话默认清晰度与帧率 -->
              <div class="cfw-section-title" style="margin:10px 2px 8px">{{ tr('视频通话清晰度与抗丢包', 'Video Call Quality & FEC') }}</div>
              <div class="cfw-segmented" style="margin-bottom:4px">
                <button
                  v-for="p in callQualityPresets"
                  :key="p.key"
                  class="cfw-seg-btn"
                  :class="{ active: callVideoPreset === p.key }"
                  type="button"
                  style="font-size:12px;padding:7px 4px"
                  @click="setCallVideoPreset(p.key)"
                >{{ p.label }}</button>
              </div>
              <p style="margin:4px 4px 10px;font-size:11.5px;color:var(--tg-muted)">
                {{ tr('默认开启 Opus 带内前向纠错（FEC）、硬件 H264 优先与弱网丢包自适应降档保流畅。', 'Opus in-band FEC, hardware H264, and adaptive bitrate are enabled by default.') }}
              </p>
            </section>

            <!-- A4. 隐私与关于 -->
            <section class="cfw-settings-domain">
              <div class="cfw-section-title" style="margin:10px 2px 8px">{{ tr('隐私与关于', 'Privacy & About') }}</div>
              <div class="cfw-update-privacy-box" style="margin-bottom:8px">
                <ShieldCheck :size="15" style="flex:none;margin-top:1px" />
                <span>{{ tr('零明文留存架构：你的 X25519 私钥与本地聊天记录始终只保存在本机设备中，服务器核心仅负责盲中继密文。', 'Zero-plaintext core: your X25519 private keys and local chat history stay strictly on this device.') }}</span>
              </div>
              <div class="cfw-inset-list" style="margin-bottom:6px">
                <button class="cfw-list-row" type="button" data-action="replay-onboarding" @click="replayOnboarding">
                  <Sparkles :size="18" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('onboard.replay') }}</div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('3 步回顾身份隔离、本地恢复与 Android 保活技巧', '3-step recap: identity isolation, backup & Android keepalive') }}</div>
                  </div>
                  <ChevronRight :size="16" style="color:var(--tg-muted)" />
                </button>
                <button class="cfw-list-row" type="button" data-action="open-about-updates" @click="openAboutUpdatesModal">
                  <Info :size="18" style="color:var(--tg-accent-ink);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title" style="font-size:14.5px;display:flex;align-items:center;gap:6px">
                      <span>{{ i18nT('update.title') }}</span>
                      <span v-if="hasUpdateBadge" class="cfw-update-dot" aria-hidden="true"></span>
                    </div>
                    <div class="cfw-row-sub" style="font-size:12px">{{ tr('查看版本、签名校验与双源安全更新', 'Version info, signed manifest & safe updates') }}</div>
                  </div>
                  <span class="cfw-update-ver-pill">v{{ appVersionInfo.external }}</span>
                  <ChevronRight :size="16" style="color:var(--tg-muted);flex:none" />
                </button>
              </div>
            </section>
          </div>

          <!-- ==================== 域 B：当前云端服务器设置 ==================== -->
          <div v-show="settingsTab === 'cloud'" class="cfw-settings-panel" data-settings-panel="cloud">
            <div class="cfw-settings-scope-banner cloud">
              <Server :size="15" style="flex:none" />
              <span>{{ tr('当前云端服务器设置 · 仅作用于所连云服务器，与本机设置彻底分离', 'Cloud Server Settings · Scoped to your active cloud server, separate from local settings') }}</span>
            </div>

            <!-- 情形 1：当前已连接到某个云端服务器 -->
            <template v-if="!isLocal && activeCloudServer">
              <!-- B1. 当前所连服务器信息 -->
              <section class="cfw-settings-domain">
                <div class="cfw-section-title" style="margin:6px 2px 8px">{{ tr('当前所连服务器信息', 'Connected Server') }}</div>
                <div class="cfw-provider-card active" style="margin-bottom:10px">
                  <div class="cfw-provider-top">
                    <div class="cfw-provider-ic"><Server :size="17" /></div>
                    <div class="cfw-provider-meta">
                      <div class="cfw-provider-name">
                        <span class="cfw-ellipsis">{{ srvLabel(activeCloudServer.url) }}</span>
                        <span class="cfw-status-chip" :class="activeServerConnStatus.chipClass">{{ activeServerConnStatus.label }}</span>
                      </div>
                      <div class="cfw-provider-sub cfw-ellipsis">{{ activeCloudServer.url }}</div>
                    </div>
                  </div>

                  <div class="cfw-info-list" style="background:var(--tg-surface);border-radius:11px">
                    <div class="cfw-info-row">
                      <span>{{ i18nT('term.accountAddr') }}</span>
                      <span style="font-family:monospace;font-weight:700">{{ activeCloudServer.code ? formatRoute(activeCloudServer.code) : '—' }}</span>
                    </div>
                    <div v-if="activeCloudServer.credentialCode" class="cfw-info-row">
                      <span>{{ tr('12 位登录凭证', '12-Char Credential') }}</span>
                      <span style="display:inline-flex;align-items:center;gap:4px">
                        <span style="font-family:monospace;font-size:12px">{{ revealCred ? activeCloudServer.credentialCode : maskedCred(activeCloudServer.credentialCode) }}</span>
                        <button class="cfw-icon-btn soft" style="width:26px;height:26px;border-radius:7px" type="button" :aria-label="revealCred ? tr('隐藏凭证', 'Hide') : tr('显示凭证', 'Reveal')" @click="revealCred = !revealCred">
                          <EyeOff v-if="revealCred" :size="13" />
                          <Eye v-else :size="13" />
                        </button>
                        <button class="cfw-icon-btn soft" style="width:26px;height:26px;border-radius:7px" type="button" data-action="copy-cred-code" :aria-label="tr('复制凭证', 'Copy credential')" @click="copyCredValue(activeCloudServer.credentialCode)">
                          <Copy :size="13" />
                        </button>
                      </span>
                    </div>
                  </div>

                  <div class="cfw-provider-ops">
                    <button class="cfw-btn sm" style="flex:1" type="button" data-action="diag-server-provider" :data-server-url="activeCloudServer.url" @click="openProviderDiag(activeCloudServer.url)">
                      <Activity :size="14" /> {{ tr('连接诊断', 'Diagnostics') }}
                    </button>
                    <button class="cfw-btn sm" style="flex:1" type="button" data-action="devices-server-provider" :data-server-url="activeCloudServer.url" @click="openProviderDevices(activeCloudServer.url)">
                      <Smartphone :size="14" /> {{ tr('设备管理', 'Devices') }}
                    </button>
                    <button class="cfw-btn sm" type="button" data-action="share-server-qr" @click="openQrShare('server', { server: activeCloudServer.url })">
                      <QrCode :size="14" /> {{ tr('分享', 'Share') }}
                    </button>
                  </div>
                </div>
              </section>

              <!-- B2. 本服独立马甲与本服头像 -->
              <section class="cfw-settings-domain">
                <div class="cfw-section-title" style="margin:10px 2px 8px">{{ tr('本服独立马甲', 'Server-Specific Identity') }}</div>
                <div class="cfw-inset-list" style="margin-bottom:10px">
                  <button class="cfw-list-row" type="button" data-action="edit-server-provider" :data-server-url="activeCloudServer.url" @click="editProviderBootstrap(activeCloudServer.url)">
                    <User :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14.5px;display:flex;align-items:center;gap:6px">
                        <span class="cfw-ellipsis">{{ activeCloudServer.cloudNick }}</span>
                        <span class="cfw-pill-tag" :class="{ neutral: !activeCloudServer.bootstrapped }">
                          {{ activeCloudServer.bootstrapped ? tr('公开可搜', 'Discoverable') : tr('私密', 'Private') }}
                        </span>
                      </div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('修改本服昵称、公开名片与加好友验证码（不影响本地身份）', 'Edit server alias, discoverability & verification code') }}</div>
                    </div>
                    <ChevronRight :size="16" style="color:var(--tg-muted)" />
                  </button>
                  <div class="cfw-setting-row">
                    <span class="cfw-avatar sm" :style="mobileCustomAvatar ? {} : { background: avatarGradient('cloud:' + normKey(activeCloudServer.url)) }" style="flex:none">
                      <img v-if="mobileCustomAvatar" :src="mobileCustomAvatar" :alt="tr('本服头像', 'Server Avatar')" />
                      <span v-else>{{ (activeCloudServer.cloudNick || '云').slice(0, 1).toUpperCase() }}</span>
                    </span>
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:14px">{{ tr('本服独立头像', 'Server Avatar') }}</div>
                      <div class="cfw-row-sub" style="font-size:12px">{{ tr('仅作用于当前云端服务器，与本机及其他服隔离', 'Scoped only to this server, isolated from local & other servers') }}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex:none">
                      <button class="cfw-btn primary sm" type="button" @click="openMobileAvatarPicker">{{ tr('选图', 'Pick') }}</button>
                      <button v-if="mobileCustomAvatar" class="cfw-btn sm" type="button" @click="resetMobileAvatar">{{ tr('恢复', 'Reset') }}</button>
                    </div>
                  </div>
                </div>
              </section>

              <!-- B3. 本服已启用插件 / Mods -->
              <section class="cfw-settings-domain">
                <div class="cfw-section-title" style="margin:10px 2px 8px">
                  <span>{{ tr('本服已启用插件 / Mods', 'Active Server Mods') }}</span>
                  <button class="cfw-btn ghost sm" style="padding:2px 6px;font-size:11.5px" type="button" :disabled="modsRefreshing" @click="refreshCurServerMods">
                    <RefreshCw :size="12" :class="{ 'cfw-spin': modsRefreshing }" /> {{ tr('刷新', 'Refresh') }}
                  </button>
                </div>
                <div v-if="activeServerMods.length" class="cfw-mod-list" style="margin-bottom:8px">
                  <div v-for="mod in activeServerMods" :key="mod.id" class="cfw-mod-chip" :class="{ yellow: mod.yellow }">
                    <Puzzle :size="14" style="flex:none" />
                    <div class="cfw-row-main">
                      <div class="cfw-row-title" style="font-size:13px">{{ mod.label }}</div>
                      <div class="cfw-row-sub" style="font-size:11.5px">{{ mod.desc }}</div>
                    </div>
                    <span class="cfw-pill-tag" :class="mod.yellow ? 'warn' : 'neutral'">
                      {{ mod.yellow ? tr('云扩展', 'Cloud Ext') : tr('已启用', 'Active') }}
                    </span>
                  </div>
                </div>
                <div v-else class="cfw-provider-card" style="margin-bottom:8px;padding:10px 12px">
                  <div class="cfw-provider-top">
                    <ShieldCheck :size="17" style="color:var(--tg-accent-ink);flex:none" />
                    <div class="cfw-provider-meta">
                      <div class="cfw-provider-name" style="font-size:13.5px">{{ tr('核心纯净模式', 'Core Minimal Mode') }}</div>
                      <div class="cfw-provider-sub">{{ tr('当前服务器未启用额外云端扩展插件，仅提供端到端加密信令与盲中继。', 'No extension mods enabled on this server — pure E2E signaling & blind relay.') }}</div>
                    </div>
                  </div>
                </div>
                <div v-if="activeServerHalfTierNotice" class="cfw-gate-notice warn" style="margin-bottom:10px">
                  <strong>⚠️ {{ tr('扩展插件隐私提示', 'Extension Mod Privacy Notice') }}</strong>
                  <p>{{ i18nT('mod.halfTierCaution') }}</p>
                </div>
              </section>
            </template>

            <!-- 情形 2：纯本地模式 → 一键接入引导卡片 -->
            <template v-else>
              <section class="cfw-settings-domain">
                <div class="cfw-cloud-guide-card" data-testid="local-mode-cloud-guide">
                  <div class="cfw-cloud-guide-head">
                    <div class="cfw-provider-ic" style="width:42px;height:42px;border-radius:13px"><Globe :size="20" /></div>
                    <div style="min-width:0;flex:1">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <strong style="font-size:15px">{{ tr('当前处于纯本地模式', 'Currently in Pure Local Mode') }}</strong>
                        <span class="cfw-pill-tag neutral">{{ tr('仅 P2P 直连', 'P2P Direct Only') }}</span>
                      </div>
                      <div style="font-size:12px;color:var(--tg-muted);margin-top:2px">{{ tr('零云端依赖 · 本地身份与密钥完全隔离', 'Zero cloud dependency · Local identity stays isolated') }}</div>
                    </div>
                  </div>
                  <p class="cfw-cloud-guide-desc">
                    {{ tr('接入任意社区或自建云服务器后，即可获得本服独立马甲、离线消息送达、加密群聊与按需扩展插件，同时完全不影响你的本机身份。', 'Join any community or self-hosted server to unlock an isolated cloud alias, offline message delivery, encrypted groups, and optional mods — without touching your local identity.') }}
                  </p>
                  <div style="display:flex;flex-direction:column;gap:8px">
                    <button class="cfw-btn primary full" style="padding:11px" type="button" data-action="open-cloud-join" @click="openCloudJoin('settings')">
                      <Plus :size="16" /> {{ tr('一键接入云服务器', 'Join a Cloud Server') }}
                    </button>
                    <button class="cfw-btn full" style="padding:10px" type="button" @click="openQrImport()">
                      <ScanLine :size="15" /> {{ tr('扫码 / 粘贴服务器邀请链接', 'Scan / Paste Server Invite Link') }}
                    </button>
                  </div>
                </div>
              </section>
            </template>

            <!-- B4. 接入 / 切换服务器（无论当前在云服还是纯本地，均可快速切服或新增） -->
            <section class="cfw-settings-domain">
              <div class="cfw-section-title" style="margin:12px 2px 8px">{{ tr('接入 / 切换服务器', 'Switch or Join Server') }}</div>
              <div v-if="joinedServers.length" class="cfw-inset-list" style="margin-bottom:10px">
                <div
                  v-for="s in joinedServers"
                  :key="s.url"
                  class="cfw-server-compact-row"
                  :class="{ active: isCurServer(s.url) }"
                >
                  <div class="cfw-provider-ic"><Server :size="16" /></div>
                  <div class="cfw-provider-meta">
                    <div class="cfw-provider-name">
                      <span class="cfw-ellipsis">{{ s.cloudNick }}</span>
                      <span class="cfw-pill-tag" :class="{ neutral: !isCurServer(s.url) }">
                        {{ isCurServer(s.url) ? tr('当前', 'Active') : tr('已接入', 'Joined') }}
                      </span>
                    </div>
                    <div class="cfw-provider-sub cfw-ellipsis">{{ srvLabel(s.url) }}{{ s.bootstrapped ? tr(' · 公开可搜', ' · Discoverable') : '' }}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;flex:none">
                    <button
                      v-if="!isCurServer(s.url)"
                      class="cfw-btn primary sm"
                      type="button"
                      data-action="switch-ws"
                      :data-ws-id="'cloud:' + normKey(s.url)"
                      @click="switchServerWs(s.url)"
                    >{{ tr('切换', 'Switch') }}</button>
                    <button
                      class="cfw-btn sm"
                      type="button"
                      data-action="open-server-detail"
                      :data-server-url="s.url"
                      @click="openServerDetail(s.url, 'settings')"
                    >{{ tr('管理', 'Manage') }} <ChevronRight :size="13" /></button>
                  </div>
                </div>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px">
                <button
                  v-if="!isLocal"
                  class="cfw-btn primary full"
                  style="padding:11px"
                  type="button"
                  data-action="open-cloud-join"
                  @click="openCloudJoin('settings')"
                >
                  <Plus :size="16" /> {{ tr('接入新的云服务器', i18nT('cloud.join')) }}
                </button>
                <button
                  v-if="!isLocal"
                  class="cfw-btn full"
                  type="button"
                  data-action="switch-ws"
                  data-ws-id="local"
                  @click="switchToLocalMode"
                >
                  <Smartphone :size="15" /> {{ i18nT('local.switchLocal') }}
                </button>
                <button
                  v-if="!isLocal && activeCloudServer"
                  class="cfw-btn danger full"
                  type="button"
                  data-action="remove-cloud-ws"
                  :data-ws-id="'cloud:' + normKey(activeCloudServer.url)"
                  @click="removeProviderWs(activeCloudServer.url)"
                >
                  <Trash2 :size="15" /> {{ tr('移除当前云服务器', 'Remove Current Server') }}
                </button>
              </div>
            </section>
          </div>
        </template>

        <!-- 1c. 关于与安全更新（Ed25519 + SHA-256 + 隐私零静默联网） -->
        <template v-else-if="modal.type === 'about-updates'">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button
                v-if="modal.payload?.returnTo === 'settings'"
                class="cfw-icon-btn"
                style="width:32px;height:32px"
                type="button"
                aria-label="返回"
                @click="openSettings"
              >
                <ChevronLeft :size="18" />
              </button>
              <h3>{{ i18nT('update.title') }}</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-info-list" style="margin-bottom:10px">
            <div class="cfw-info-row">
              <span>{{ i18nT('update.current') }}</span>
              <span><strong>v{{ appVersionInfo.external }}</strong></span>
            </div>
            <div class="cfw-info-row">
              <span>{{ i18nT('update.protocol') }}</span>
              <span>v{{ appVersionInfo.protocol }}</span>
            </div>
            <div v-if="updateResult && updateResult.ok && updateResult.latestVersion" class="cfw-info-row">
              <span>{{ i18nT('update.latest') }}</span>
              <span><strong>v{{ updateResult.latestVersion }}</strong></span>
            </div>
            <div v-if="updateResult && updateResult.sourceLabel" class="cfw-info-row">
              <span>{{ tr('更新来源', 'Source') }}</span>
              <span style="font-size:12px">{{ i18nT('update.sourceMirror', { src: updateResult.sourceLabel }) }}</span>
            </div>
          </div>

          <div class="cfw-update-privacy-box">
            <Shield :size="15" style="flex:none;margin-top:1px" />
            <span>{{ i18nT('update.privacyHint') }}</span>
          </div>

          <div v-if="updateState.compatWarning" class="cfw-update-notice warn">
            <AlertTriangle :size="15" style="flex:none;margin-top:1px" />
            <span>{{ i18nT('update.minVersionBanner', { min: updateState.compatWarning.minClientVersion || appVersionInfo.external, cur: updateState.compatWarning.localVersion || appVersionInfo.external }) }}</span>
          </div>

          <button
            class="cfw-btn primary full"
            style="margin-bottom:12px"
            type="button"
            data-action="check-mobile-updates"
            :disabled="updateState.checking || isUpdateBusy"
            @click="onCheckMobileUpdates"
          >
            <RefreshCw :size="15" :class="{ 'cfw-spin': updateState.checking }" />
            {{ updateState.checking ? i18nT('update.checking') : i18nT('update.checkBtn') }}
          </button>

          <div v-if="updateResult" class="cfw-update-result-card">
            <template v-if="!updateResult.ok">
              <div class="cfw-update-notice danger" style="margin-bottom:10px">
                <AlertTriangle :size="15" style="flex:none;margin-top:1px" />
                <span>{{ i18nT('update.checkFailed', { reason: updateResult.error || 'network' }) }}</span>
              </div>
              <button class="cfw-btn full" type="button" data-action="open-release-page" @click="onOpenReleasePage()">
                <ExternalLink :size="15" /> {{ i18nT('update.openReleasePage') }}
              </button>
            </template>

            <template v-else-if="!updateResult.hasUpdate">
              <div class="cfw-update-status-row ok">
                <ShieldCheck :size="17" style="flex:none" />
                <span>{{ i18nT('update.upToDate', { ver: appVersionInfo.external }) }}</span>
              </div>
              <div v-if="updateResult.verified" class="cfw-update-badge verified" style="margin-top:8px">
                <ShieldCheck :size="13" /> {{ i18nT('update.verifiedBadge') }}
              </div>
            </template>

            <template v-else>
              <div class="cfw-update-avail-head">
                <strong>{{ i18nT('update.available', { ver: updateResult.latestVersion }) }}</strong>
                <span v-if="updateResult.verified" class="cfw-update-badge verified">
                  <ShieldCheck :size="13" /> {{ i18nT('update.verifiedBadge') }}
                </span>
              </div>

              <div v-if="!updateResult.verified" class="cfw-update-notice warn" style="margin:8px 0">
                <AlertTriangle :size="15" style="flex:none;margin-top:1px" />
                <span>{{ i18nT('update.unverifiedWarn') }}</span>
              </div>

              <div v-if="updateReleaseNotes" class="cfw-update-notes">{{ updateReleaseNotes }}</div>

              <div v-if="updateProgress" class="cfw-update-progress-box">
                <div class="cfw-update-progress-meta">
                  <span>{{ updateProgressLabel }}</span>
                  <span v-if="updateProgress.stage === 'downloading' && updateProgress.total > 0">
                    {{ formatBytes(updateProgress.received) }} / {{ formatBytes(updateProgress.total) }}
                  </span>
                </div>
                <div
                  v-if="updateProgress.stage === 'downloading' || updateProgress.stage === 'verifying' || updateProgress.stage === 'installing'"
                  class="cfw-update-progress"
                >
                  <div class="cfw-update-progress-bar" :style="{ width: Math.max(4, Math.min(100, updateProgress.pct || 0)) + '%' }"></div>
                </div>
                <div v-if="updateProgress.stage === 'need_permission'" style="margin-top:8px">
                  <button class="cfw-btn primary sm full" type="button" data-action="open-install-perm" @click="onOpenInstallPerm">
                    <Settings :size="14" /> {{ tr('前往开启「允许安装未知应用」', 'Open "Install Unknown Apps" Settings') }}
                  </button>
                </div>
              </div>

              <div class="cfw-update-backup-guard">
                <span>🛡️ {{ tr('升级前建议先导出本地加密备份，保护私钥与聊天记录万无一失', 'Export a local encrypted backup before updating to keep keys & chats safe.') }}</span>
                <button class="cfw-btn sm" type="button" data-action="pre-update-backup" @click="eng()?.openLocalBackup?.()">
                  {{ tr('先导出加密备份', 'Export Backup First') }}
                </button>
              </div>

              <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px">
                <button
                  v-if="updateResult.verified && updateResult.asset && appVersionInfo.isAndroidNative"
                  class="cfw-btn primary full"
                  type="button"
                  data-action="start-apk-install"
                  :disabled="isUpdateBusy"
                  @click="onStartUpdateInstall"
                >
                  <Download :size="15" /> {{ i18nT('update.downloadBtn') }}
                </button>
                <button
                  class="cfw-btn full"
                  :class="{ primary: !(updateResult.verified && updateResult.asset && appVersionInfo.isAndroidNative) }"
                  type="button"
                  data-action="open-release-page"
                  @click="onOpenReleasePage(updateResult.htmlUrl)"
                >
                  <ExternalLink :size="15" /> {{ i18nT('update.openReleasePage') }}
                </button>
              </div>
            </template>
          </div>
        </template>

        <!-- 1a. 单台云服务器专属管理页（绝不静默劫持全局工作区） -->
        <template v-else-if="modal.type === 'server-detail' && detailServer">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button v-if="modal.payload?.returnTo" class="cfw-icon-btn" style="width:32px;height:32px" type="button" aria-label="返回" @click="onServerDetailBack">
                <ChevronLeft :size="18" />
              </button>
              <h3 class="cfw-ellipsis">{{ srvLabel(detailServer.url) }}</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-provider-card" :class="{ active: isCurServer(detailServer.url) }" style="margin-bottom:12px">
            <div class="cfw-provider-top">
              <div class="cfw-avatar sm" :style="detailServerAvatar ? {} : { background: avatarGradient('cloud:' + normKey(detailServer.url)) }">
                <img v-if="detailServerAvatar" :src="detailServerAvatar" alt="工作区头像" />
                <span v-else>{{ (detailServer.cloudNick || '云').slice(0, 1).toUpperCase() }}</span>
              </div>
              <div class="cfw-provider-meta">
                <div class="cfw-provider-name">
                  <span class="cfw-ellipsis">{{ detailServer.cloudNick }}</span>
                  <span class="cfw-pill-tag" :class="{ neutral: !isCurServer(detailServer.url) }">
                    {{ isCurServer(detailServer.url) ? '当前在线' : '已接入' }}
                  </span>
                  <span v-if="detailServer.accessMode === 'encrypted' || detailServer.encryptedGate" class="cfw-pill-tag" style="background:rgba(217,119,6,.14);color:#b45309">
                    🔒 {{ tr('加密核', 'Encrypted') }}
                  </span>
                  <span v-else-if="detailServer.accessMode === 'open'" class="cfw-pill-tag neutral">
                    🌐 {{ tr('开放核', 'Open') }}
                  </span>
                </div>
                <div class="cfw-provider-sub cfw-ellipsis">
                  {{ detailServer.code ? (i18nT('term.accountAddr') + ' ' + formatRoute(detailServer.code)) : srvLabel(detailServer.url) }}
                </div>
              </div>
            </div>
            <div v-if="detailBlacklist" class="cfw-inline-action-strip danger" style="border-radius:10px;margin-bottom:8px;border:0">
              <span class="cfw-inline-strip-text">此服务器已被 30 天高危黑名单封锁（禁止打开与发消息）。你仍可离线导出本地备份或移除此工作区。</span>
            </div>
            <div v-if="detailBlacklist" style="display:flex;gap:8px">
              <button class="cfw-btn sm" style="flex:1" type="button" @click="openBackup('export')">离线导出备份</button>
              <button class="cfw-btn sm danger" style="flex:1" type="button" @click="removeProviderWs(detailServer.url)">移除高危服</button>
            </div>
            <button
              v-else-if="!isCurServer(detailServer.url)"
              class="cfw-btn primary full"
              type="button"
              data-action="switch-ws"
              :data-ws-id="detailServer.wsId || ('cloud:' + normKey(detailServer.url))"
              @click="switchServerWs(detailServer.url)"
            >
              切换至此服务器
            </button>
          </div>

          <!-- 一服一码多入口与死入口管理 -->
          <div class="cfw-card" style="margin-bottom:12px;padding:12px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px">
              <div>
                <div style="font-size:13.5px;font-weight:700">
                  {{ tr('服务器入口', 'Server Entrypoints') }}（{{ detailEndpoints.length }}）
                </div>
                <div style="font-size:11.5px;color:var(--tg-muted);font-family:monospace">
                  {{ detailServer.serverFp ? (tr('节点指纹 ', 'ID ') + detailServer.serverFp) : tr('历史工作区 · 添加新入口时自动核验补锁 Ed25519 节点指纹', 'Legacy workspace · Verifies & pins Ed25519 ID on new entry') }}
                </div>
              </div>
              <button
                v-if="detailDeadEndpointCount > 0 && detailEndpoints.length > 1"
                class="cfw-btn sm"
                type="button"
                @click="onPruneDeadEndpoints"
              >
                {{ tr('清理死入口', 'Prune Dead') }}
              </button>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px">
              <div
                v-for="(ep, idx) in detailEndpoints"
                :key="ep.url"
                style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:10px;background:var(--tg-bg);border:1px solid var(--tg-sep)"
              >
                <div style="min-width:0;flex:1">
                  <div style="font-size:12.5px;font-weight:600;word-break:break-all">
                    {{ ep.status === 'mismatch' ? '🔴' : (ep.status === 'dead' ? '⚪' : (ep.status === 'cooldown' ? '🟡' : '🟢')) }}
                    {{ tr('入口', 'Entry') }} {{ idx + 1 }} · {{ srvLabel(ep.url) }}
                    <span v-if="ep.active" class="cfw-pill-tag" style="margin-left:4px;font-size:10.5px">{{ tr('当前', 'Active') }}</span>
                  </div>
                  <div style="font-size:11px;color:var(--tg-muted);word-break:break-all">
                    {{ ep.url }}
                    <span v-if="ep.status === 'mismatch'" style="color:#dc2626"> · {{ tr('节点指纹不匹配（已熔断）', 'ID mismatch (blocked)') }}</span>
                    <span v-else-if="ep.status === 'dead'" style="color:#b45309"> · {{ tr('连续失联', 'Dead') }} ({{ ep.failCount }})</span>
                    <span v-else-if="ep.status === 'cooldown'" style="color:#d97706"> · {{ tr('暂不可达', 'Unreachable') }} ({{ ep.failCount }})</span>
                  </div>
                </div>
                <div style="display:flex;gap:4px;flex:none">
                  <button
                    v-if="!ep.active && ep.status !== 'mismatch'"
                    class="cfw-btn sm primary"
                    type="button"
                    :disabled="endpointBusy"
                    @click="onSwitchDetailEndpoint(ep.url)"
                  >{{ tr('切换', 'Use') }}</button>
                  <button
                    v-if="detailEndpoints.length > 1"
                    class="cfw-btn sm danger"
                    type="button"
                    :disabled="endpointBusy"
                    @click="onRemoveDetailEndpoint(ep.url)"
                  >{{ tr('移除', 'Remove') }}</button>
                </div>
              </div>
            </div>
            <div style="display:flex;gap:6px">
              <input
                v-model="newEndpointInput"
                type="url"
                style="flex:1;min-width:0;font-size:12.5px;padding:7px 10px;border-radius:10px;border:1px solid var(--tg-sep);background:var(--tg-bg);color:var(--tg-ink)"
                :placeholder="tr('输入同服新域名，如 https://chat.254755.xyz', 'Add new entry URL, e.g. https://...')"
              />
              <button
                class="cfw-btn sm primary"
                type="button"
                :disabled="endpointBusy || !newEndpointInput.trim()"
                @click="onAddDetailEndpoint"
              >
                {{ endpointBusy ? tr('验真中…', 'Verifying…') : tr('验真切换', 'Verify & Add') }}
              </button>
            </div>
            <div v-if="endpointFeedback" style="margin-top:6px;font-size:11.5px;color:#dc2626">{{ endpointFeedback }}</div>
          </div>

          <div class="cfw-inset-list" style="margin-bottom:12px">
            <button class="cfw-list-row" type="button" data-action="edit-server-provider" :data-server-url="detailServer.url" @click="editProviderBootstrap(detailServer.url)">
              <Radio :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ uiLang === 'en' ? 'Publicly Discoverable Card' : '公开可搜名片' }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ detailServer.bootstrapped ? (uiLang === 'en' ? 'Discoverable · Edit nick & verification code' : '已公开可被搜索 · 可改昵称与验证码') : (uiLang === 'en' ? 'Private · Tap to enable' : '私密状态 · 点击公开名片') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="share-server-qr" @click="openQrShare('server', { server: detailServer.url })">
              <QrCode :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('qr.shareServer') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ uiLang === 'en' ? 'Generate QR & cfw://join link' : '生成二维码与一键加入链接' }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>

            <div v-if="detailServer.credentialCode" class="cfw-list-row" style="cursor:default">
              <KeyRound :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14px">{{ tr('12 位登录凭证', '12-Char Login Credential') }}</div>
                <div class="cfw-row-sub" style="font-family:monospace;font-size:12.5px">
                  {{ revealCred ? detailServer.credentialCode : maskedCred(detailServer.credentialCode) }}
                </div>
              </div>
              <div style="display:flex;gap:4px;flex:none">
                <button class="cfw-icon-btn soft" style="width:32px;height:32px;border-radius:8px" type="button" :aria-label="revealCred ? tr('隐藏凭证', 'Hide credential') : tr('显示凭证', 'Show credential')" @click="revealCred = !revealCred">
                  <EyeOff v-if="revealCred" :size="15" />
                  <Eye v-else :size="15" />
                </button>
                <button class="cfw-icon-btn soft" style="width:32px;height:32px;border-radius:8px" type="button" data-action="copy-cred-code" :aria-label="tr('复制 12 位登录凭证', 'Copy 12-char credential')" @click="copyCredValue(detailServer.credentialCode)">
                  <Copy :size="15" />
                </button>
              </div>
            </div>

            <button class="cfw-list-row" type="button" data-action="devices-server-provider" :data-server-url="detailServer.url" @click="openProviderDevices(detailServer.url)">
              <Smartphone :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ tr('设备管理（2+2）', 'Device Management (2+2)') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('最多 2 台 Windows 与 2 台 Android', 'Up to 2 Windows & 2 Android devices') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>

            <button class="cfw-list-row" type="button" data-action="diag-server-provider" :data-server-url="detailServer.url" @click="openProviderDiag(detailServer.url)">
              <Activity :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ tr('连接诊断', 'Connection Diagnostics') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('信令 / 中转状态与联系人链路', 'Signaling, relay status & peer routes') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
          </div>

          <button
            class="cfw-btn danger full"
            type="button"
            data-action="remove-cloud-ws"
            :data-ws-id="'cloud:' + normKey(detailServer.url)"
            @click="removeProviderWs(detailServer.url)"
          >
            <Trash2 :size="15" /> {{ tr('移除此服务器', 'Remove This Server') }}
          </button>
        </template>

        <!-- 1b. 增加云服务器（独立弹窗表单 + 折叠高级选项 + 正确返回栈 + 铁律 3 严格空白） -->
        <template v-else-if="modal.type === 'cloud-join'">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button class="cfw-icon-btn" style="width:32px;height:32px" type="button" :aria-label="tr('返回', 'Back')" @click="onCloudJoinBack"><ChevronLeft :size="18" /></button>
              <h3>{{ tr('加入云服务器', 'Join Cloud Server') }}</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 10px;font-size:12.5px;color:var(--tg-muted);line-height:1.5">
            {{ tr('每个云服务器拥有独立马甲与联系人，绝不与本机身份混用。可从下方评分墙选择服务器，或直接输入自建服务器地址。', 'Each cloud server has an isolated alias and contact list, separate from your local identity. Pick from the trust directory below or enter any server URL.') }}
          </p>

          <!-- 大服联合评分墙 · 服务器搜索器 -->
          <div class="cfw-trust-wall-box">
            <div class="cfw-trust-wall-bar">
              <Search :size="15" style="color:var(--tg-muted);flex:none" />
              <input v-model="wallQuery" type="text" placeholder="搜索服务器名 / 域名 / 功能件（如 turn-relay）…" @input="onWallQueryInput" />
              <button class="cfw-icon-btn" style="width:30px;height:30px" type="button" aria-label="刷新评分墙" @click="refreshTrustWall">
                <RefreshCw :size="14" :class="{ 'cfw-spin': wallLoading }" />
              </button>
            </div>
            <div class="cfw-trust-wall-list">
              <div
                v-for="s in filteredWallServers"
                :key="s.nodeId + ':' + s.endpoint"
                class="cfw-trust-card"
                :class="['st-' + (s.status || 'unverified'), { blocked: s.status === 'high-risk' || isServerBlocked(s) }]"
              >
                <div class="cfw-trust-card-top">
                  <strong class="cfw-ellipsis">{{ s.name || s.nodeId }}</strong>
                  <div style="display:flex;align-items:center;gap:4px;flex:none">
                    <span v-if="s.accessMode === 'encrypted' || s.encryptedGate" class="cfw-pill-tag" style="background:rgba(217,119,6,.16);color:#b45309">🔒 加密核</span>
                    <span v-else-if="s.accessMode === 'open'" class="cfw-pill-tag neutral">🌐 开放核</span>
                    <span class="cfw-trust-badge" :class="'st-' + (s.status || 'unverified')">{{ trustStatusLabel(s) }}</span>
                  </div>
                </div>
                <div class="cfw-trust-meta">
                  <span>{{ s.cores || 1 }}核 · {{ s.unitType || 'cluster' }}</span>
                  <span v-if="s.status !== 'unverified'">{{ s.safetyGrade || 'A' }} · {{ s.trustScore ?? 80 }}分</span>
                  <span v-if="s.serverFp" style="font-family:monospace">{{ s.serverFp }}</span>
                  <span v-if="(s.endpoints || []).length > 1">{{ (s.endpoints || []).length }} 个入口</span>
                  <span v-if="s.sponsoredBy">担保：{{ s.sponsoredBy }}</span>
                  <span v-if="s.introducedBy">引荐：{{ s.introducedBy }}</span>
                  <span v-if="s.totalBigNodes > 1">大服复核 {{ s.greenCount || 0 }}/{{ s.totalBigNodes }}</span>
                </div>
                <div v-if="(s.endpoints || []).length > 1" style="display:flex;flex-wrap:wrap;gap:4px;margin:6px 0">
                  <button
                    v-for="(ep, epIdx) in s.endpoints"
                    :key="ep.url"
                    type="button"
                    class="cfw-trust-tag"
                    style="cursor:pointer;border:1px solid var(--tg-sep)"
                    :style="{ opacity: (ep.status === 'dead' || ep.status === 'compromised') ? 0.45 : 1 }"
                    :disabled="ep.status === 'compromised'"
                    @click="selectWallServer({ ...s, endpoint: ep.url })"
                  >
                    {{ ep.status === 'compromised' ? '🔴' : (ep.status === 'dead' ? '⚪' : (ep.status === 'degraded' ? '🟡' : '🟢')) }}
                    入口{{ epIdx + 1 }}: {{ srvLabel(ep.url) }}
                  </button>
                </div>
                <div v-if="(s.modules || []).length" class="cfw-trust-tags">
                  <span v-for="m in s.modules.slice(0, 5)" :key="m" class="cfw-trust-tag">{{ m }}</span>
                </div>
                <div v-if="(s.yellowPlugins || []).length" class="cfw-trust-note" style="color:#d97706">
                  含云端记忆/暂存降分插件（{{ s.yellowPlugins.join(', ') }}）{{ s.approvalState === 'pending_stability_and_admin' ? ' · 待稳定性检测与大服审批' : '' }}
                </div>
                <div v-else-if="s.status === 'unverified'" class="cfw-trust-note">
                  已共网可转发，但未向大服申请核验网络结构（接入时会二次确认并记录检索）。
                </div>
                <div v-else-if="s.status === 'high-risk'" class="cfw-trust-note danger">
                  已被大服驱逐并列入 30 天 IP/域名黑名单：{{ s.highRisk?.reason || '高危违规' }}
                </div>
                <div class="cfw-trust-actions">
                  <button
                    class="cfw-btn sm primary"
                    type="button"
                    :disabled="s.status === 'high-risk' || isServerBlocked(s) || !s.endpoint"
                    @click="selectWallServer(s)"
                  >
                    {{ s.status === 'high-risk' || isServerBlocked(s) ? '已封锁（禁入）' : '选用此服' }}
                  </button>
                  <button
                    v-if="s.status !== 'high-risk' && !isServerBlocked(s)"
                    class="cfw-btn sm"
                    type="button"
                    @click="reportWallServer(s)"
                  >危险预警</button>
                </div>
              </div>
              <div v-if="!filteredWallServers.length" style="padding:12px;text-align:center;font-size:12px;color:var(--tg-muted)">
                未在评分墙匹配到节点，可在下方手动输入私有服 HTTPS 地址。
              </div>
            </div>
          </div>

          <div v-if="singaporeApi || defaultApi" style="display:flex;gap:8px;margin-bottom:10px">
            <button v-if="singaporeApi" class="cfw-btn sm" style="flex:1;color:var(--tg-accent-ink);white-space:nowrap" type="button" data-action="preset-server" :data-server-url="singaporeApi" @click="fillPreset(singaporeApi)">
              <Globe :size="14" /> {{ tr('预设节点', 'Preset Server') }}
            </button>
            <button v-if="defaultApi" class="cfw-btn sm" style="flex:1;white-space:nowrap" type="button" data-action="preset-server" :data-server-url="defaultApi" @click="fillPreset(defaultApi)">
              <Server :size="14" /> {{ tr('默认服务', 'Default Server') }}
            </button>
          </div>
          <p v-else style="margin:0 0 10px;font-size:12px;color:var(--tg-muted);line-height:1.45">
            {{ tr('填写自建服务器 https:// 地址，或扫描 / 粘贴 cfw://join 邀请二维码一键接入。', 'Enter your self-hosted https:// server URL, or scan / paste a cfw://join invite QR code.') }}
          </p>

          <form id="settingsForm" @submit.prevent="onJoinCloud">
            <div class="cfw-field">
              <div style="display:flex;align-items:center;justify-content:space-between">
                <label for="apiInput">服务器地址</label>
                <button
                  v-if="joinApiUrl && /^https?:\/\//i.test(joinApiUrl)"
                  class="cfw-btn ghost sm"
                  style="padding:2px 6px;font-size:11.5px"
                  type="button"
                  :disabled="joinGatesLoading"
                  @click="inspectJoinServerGates(joinApiUrl)"
                >
                  <RefreshCw :size="12" :class="{ 'cfw-spin': joinGatesLoading }" /> 检测准入规则
                </button>
              </div>
              <input id="apiInput" v-model="joinApiUrl" placeholder="https://..." inputmode="url" required @input="onJoinApiInput" />
            </div>

            <!-- 来自 cfw://join 链接的预填服务器提示 -->
            <div v-if="modal.payload?.prefillName" class="cfw-gate-notice info">
              <strong>🔗 {{ uiLang === 'en' ? 'Server Invite Pre-filled' : '已从邀请链接自动填入服务器' }}：{{ modal.payload.prefillName }}</strong>
            </div>

            <!-- 服务器核心模式与准入属性徽标（空核挂件 / 加密核 / 开放核） -->
            <div v-if="joinGates && joinGates.ok && joinGates.coreMode === 'shell'" class="cfw-gate-card" style="border-color:rgba(14,165,233,.45);background:rgba(14,165,233,.06)">
              <div class="cfw-gate-title">
                <span>🧩 {{ tr('空核挂件 · 官方评分板', 'Shell Core Widget · Official Scoreboard') }}</span>
                <span class="cfw-pill-tag" style="background:rgba(14,165,233,.16);color:#0369a1">{{ tr('无聊天会话', 'No IM') }}</span>
              </div>
              <p style="margin:0 0 8px;font-size:12px;color:var(--tg-muted);line-height:1.45">
                {{ tr('此节点为空核挂件，仅维持外挂框架与评分板，不提供账号注册或聊天。请在下方评分板中点选已连接的聊天服务器：', 'This shell core hosts plugins and the official scoreboard only (no chat accounts). Pick a connected chat server below:') }}
              </p>
              <div v-if="joinScoreboardLoading" style="font-size:12px;color:var(--tg-muted);padding:6px 0">{{ tr('正在加载评分板服务器列表…', 'Loading scoreboard servers…') }}</div>
              <div v-else-if="joinScoreboardServers.length" style="display:flex;flex-direction:column;gap:8px">
                <div v-for="srv in joinScoreboardServers" :key="srv.url || srv.id" class="cfw-trust-card" style="margin:0">
                  <div class="cfw-trust-card-top">
                    <strong class="cfw-ellipsis">{{ srv.name || srv.url }}</strong>
                    <span class="cfw-pill-tag" :style="srv.accessMode === 'encrypted' ? 'background:rgba(217,119,6,.16);color:#b45309' : ''">
                      {{ srv.accessMode === 'encrypted' ? '🔒 加密核' : '🌐 开放核' }}
                    </span>
                  </div>
                  <div class="cfw-trust-meta">
                    <span>{{ srv.cores || 1 }}核</span>
                    <span>⭐ {{ srv.score ?? 80 }}分</span>
                    <span class="cfw-ellipsis">{{ srv.url }}</span>
                  </div>
                  <div class="cfw-trust-actions">
                    <button class="cfw-btn sm primary" type="button" :disabled="!srv.url" @click="pickScoreboardServer(srv)">
                      {{ tr('选用此聊天服', 'Use This Server') }}
                    </button>
                  </div>
                </div>
              </div>
              <div v-else style="font-size:12px;color:var(--tg-muted);padding:4px 0">{{ tr('该评分板暂未登记聊天服务器。', 'No chat servers listed on this scoreboard yet.') }}</div>
            </div>

            <div v-else-if="joinGates && joinGates.ok" class="cfw-gate-notice info" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <strong v-if="joinGates.encryptedGate" style="color:#b45309">🔒 {{ tr('加密核 · 限制注册（需入服密钥或签名票据）', 'Encrypted Core · Restricted Registration') }}</strong>
              <strong v-else>🌐 {{ tr('开放核 · 公开注册', 'Open Core · Public Registration') }}</strong>
              <button v-if="joinGates.scoreboardEnabled" class="cfw-btn sm" type="button" @click="loadJoinScoreboard(joinApiUrl)">
                📊 {{ tr('查看评分板', 'Scoreboard') }}
              </button>
            </div>
            <div v-if="joinGates?.coreMode !== 'shell' && joinScoreboardServers.length" class="cfw-gate-card">
              <div class="cfw-gate-title">
                <span>📊 {{ tr('评分板服务器列表', 'Scoreboard Directory') }}</span>
                <span class="cfw-pill-tag">{{ joinScoreboardServers.length }}</span>
              </div>
              <div style="display:flex;flex-direction:column;gap:6px">
                <div v-for="srv in joinScoreboardServers" :key="'sb-' + (srv.url || srv.id)" class="cfw-trust-card" style="margin:0">
                  <div class="cfw-trust-card-top">
                    <strong class="cfw-ellipsis">{{ srv.name || srv.url }}</strong>
                    <span class="cfw-pill-tag" :style="srv.accessMode === 'encrypted' ? 'background:rgba(217,119,6,.16);color:#b45309' : ''">
                      {{ srv.accessMode === 'encrypted' ? '🔒 加密核' : '🌐 开放核' }}
                    </span>
                  </div>
                  <div class="cfw-trust-meta">
                    <span>{{ srv.cores || 1 }}核</span>
                    <span>⭐ {{ srv.score ?? 80 }}分</span>
                    <span class="cfw-ellipsis">{{ srv.url }}</span>
                  </div>
                  <div class="cfw-trust-actions">
                    <button class="cfw-btn sm primary" type="button" :disabled="!srv.url" @click="pickScoreboardServer(srv)">
                      {{ tr('选用此聊天服', 'Use This Server') }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 加密核零明文准入卡片（HMAC-SHA256 挑战认证或签名票据） -->
            <div v-if="joinGates?.coreMode !== 'shell' && ((joinGates && joinGates.encryptedGate) || joinAccessSecret)" class="cfw-gate-card" style="border-color:rgba(217,119,6,.45)">
              <div class="cfw-gate-title">
                <span>🔒 {{ tr('加密核入服凭证', 'Encrypted Core Access') }}</span>
                <span class="cfw-pill-tag" style="background:rgba(217,119,6,.16);color:#b45309">{{ tr('零明文挑战认证', 'Zero-Plaintext HMAC') }}</span>
              </div>
              <div class="cfw-field" style="margin-bottom:4px">
                <label for="cloudJoinAccessSecret">{{ joinGates && joinGates.encryptedGate ? tr('入服密钥或签名票据（必填）', 'Access Key or Signed Ticket (Required)') : tr('入服密钥或签名票据（已从链接预填）', 'Access Key or Ticket (Pre-filled)') }}</label>
                <input id="cloudJoinAccessSecret" v-model="joinAccessSecret" :placeholder="tr('输入服主发放的入服密钥，或 cfwt1.... 签名票据', 'Enter server access key or cfwt1.... ticket')" :required="!!(joinGates && joinGates.encryptedGate)" />
              </div>
              <div style="font-size:11.5px;color:var(--tg-muted);line-height:1.4">
                {{ tr('密钥仅在本地完成 HMAC-SHA256 挑战计算，绝不明文发送给服务器。', 'Keys are hashed locally via HMAC-SHA256 challenge-response and never sent in plaintext.') }}
              </div>
            </div>

            <!-- 降半档提醒（黄色数据扩展 Mod） -->
            <div v-if="joinGates && joinGates.halfTierNotice && joinGates.halfTierNotice.hasYellowMods" class="cfw-gate-notice warn">
              <strong>⚠️ 降半档提醒 · 含云端存储/隐私边界扩展</strong>
              <p>{{ joinGates.halfTierNotice.message || ('该服务器启用了：' + (joinGates.halfTierNotice.yellowPlugins || []).join('、')) }}</p>
            </div>

            <!-- 动态邀请码准入（quota-guard.inviteOnly 或 cfw://join 预填 invite） -->
            <div v-if="(joinGates && joinGates.inviteOnly) || joinInviteCode" class="cfw-gate-card">
              <div class="cfw-gate-title">🎟️ {{ i18nT('mod.inviteCode') }}</div>
              <div class="cfw-field" style="margin-bottom:0">
                <label for="cloudJoinInviteCode">{{ joinGates && joinGates.inviteOnly ? '服务器邀请码（必填）' : '服务器邀请码（已从链接预填）' }}</label>
                <input id="cloudJoinInviteCode" v-model="joinInviteCode" placeholder="请输入服主发放的邀请码" :required="!!(joinGates && joinGates.inviteOnly)" />
              </div>
            </div>

            <!-- 动态邮箱准入 / OTP 验证码（email-gate） -->
            <div v-if="joinGates && joinGates.emailGate && joinGates.emailGate.enabled" class="cfw-gate-card">
              <div class="cfw-gate-title">
                <span>📧 邮箱准入门控</span>
                <span v-if="joinGates.emailGate.hashOnly" class="cfw-pill-tag">🔒 仅存单向哈希 · 零明文</span>
              </div>
              <p v-if="(joinGates.emailGate.allowedDomains || []).length" style="margin:0 0 8px;font-size:11.5px;color:var(--tg-muted)">
                允许域名：{{ joinGates.emailGate.allowedDomains.join(' / ') }}
              </p>
              <div class="cfw-field" style="margin-bottom:8px">
                <label for="cloudJoinEmail">准入邮箱</label>
                <div style="display:flex;gap:6px">
                  <input id="cloudJoinEmail" v-model="joinEmail" type="email" placeholder="name@example.com" style="flex:1" />
                  <button
                    class="cfw-btn sm"
                    type="button"
                    :disabled="joinEmailBusy || !joinEmail.trim()"
                    @click="onRequestEmailOtp"
                  >
                    {{ joinEmailBusy ? '处理中…' : (joinGates.emailGate.requiresOtp ? '发验证码' : '验证白名单') }}
                  </button>
                </div>
              </div>
              <div v-if="joinGates.emailGate.requiresOtp" class="cfw-field" style="margin-bottom:6px">
                <label for="cloudJoinEmailOtp">邮箱 OTP 验证码</label>
                <div style="display:flex;gap:6px">
                  <input id="cloudJoinEmailOtp" v-model="joinEmailOtp" placeholder="输入 6 位验证码" inputmode="numeric" style="flex:1" />
                  <button
                    class="cfw-btn primary sm"
                    type="button"
                    :disabled="joinEmailBusy || !joinEmailOtp.trim()"
                    @click="onVerifyEmailOtp"
                  >验证获取票据</button>
                </div>
              </div>
              <input id="cloudJoinEmailTicket" type="hidden" :value="joinEmailTicket" />
              <div v-if="joinEmailTicket" class="cfw-gate-verified">✅ 邮箱准入票据已验证就绪</div>
              <div v-else-if="joinEmailStatus" style="font-size:11.5px;color:var(--tg-muted);margin-top:4px">{{ joinEmailStatus }}</div>
            </div>

            <template v-if="joinGates?.coreMode !== 'shell'">
              <div class="cfw-field">
                <label for="cloudJoinNick">{{ tr('云端昵称（本服独立马甲）', 'Cloud Nickname (Isolated to This Server)') }}</label>
                <input id="cloudJoinNick" value="" minlength="2" maxlength="16" :placeholder="tr('2–16 字符，不复用本地自称', '2–16 chars, separate from local alias')" required />
              </div>
              <details class="cfw-adv-disclosure">
                <summary>{{ tr('高级选项：加好友验证码 / 12 位登录凭证', 'Advanced: Friend Verification Code / 12-Char Login Credential') }}</summary>
                <div class="cfw-adv-body">
                  <div class="cfw-field">
                    <label for="cloudJoinVc">{{ tr('加好友验证码（选填）', 'Friend Verification Code (Optional)') }}</label>
                    <input id="cloudJoinVc" value="" :placeholder="tr('留空表示公开可添加', 'Leave blank to allow public requests')" />
                  </div>
                  <div class="cfw-field" style="margin-bottom:0">
                    <label for="cloudJoinCred">{{ tr('12 位登录凭证（登录已有号时填写）', '12-Char Credential (Existing Account Only)') }}</label>
                    <input id="cloudJoinCred" value="" :placeholder="tr('新注册留空；登录已有号填 CFW...', 'Leave blank for new registration; enter CFW... to sign in')" />
                  </div>
                </div>
              </details>
              <button class="cfw-btn primary full" type="submit" style="padding:12px;margin-top:12px">{{ tr('注册 / 登录并接入此云服', 'Register / Sign In & Join Server') }}</button>
            </template>
          </form>
        </template>

        <!-- 1c. 本地身份详情卡（精简，不与设置中心重复堆叠） -->
        <template v-else-if="modal.type === 'local-identity' || modal.type === 'cur-acct-settings'">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button v-if="modal.payload?.returnTo === 'drawer'" class="cfw-icon-btn" style="width:32px;height:32px" type="button" :aria-label="tr('返回', 'Back')" @click="backToDrawer">
                <ChevronLeft :size="18" />
              </button>
              <h3>{{ tr('本地账户身份', 'Local Account Identity') }}</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-provider-card active" style="margin-bottom:12px">
            <div class="cfw-provider-top">
              <div class="cfw-avatar sm local-av">
                <img :src="localWsAvatar || 'assets/mascot-whale-hero.jpg'" alt="泡泡鲸" />
              </div>
              <div class="cfw-provider-meta">
                <div class="cfw-provider-name">
                  <span class="cfw-ellipsis">{{ state.me.localNick || state.me.name || tr('本地账户', 'Local Account') }}</span>
                  <span class="cfw-pill-tag">{{ tr('仅 P2P', 'P2P Only') }}</span>
                </div>
                <div class="cfw-provider-sub">{{ tr('本地自称与密码永不上传云端服务器', 'Local alias & recovery password never leave this device') }}</div>
              </div>
            </div>
          </div>
          <div class="cfw-info-list" style="margin-bottom:14px">
            <div class="cfw-info-row">
              <span>{{ tr('本地自称', 'Local Alias') }}</span>
              <span>{{ state.me.localNick || state.me.name || '—' }}</span>
            </div>
            <div class="cfw-info-row">
              <span>{{ tr('本地指纹（fp）', 'Fingerprint (fp)') }}</span>
              <button
                type="button"
                style="border:0;background:transparent;padding:0;font-family:monospace;font-size:12px;color:var(--tg-accent-ink);cursor:pointer;text-align:right;word-break:break-all"
                data-action="copy-fp"
                :data-fp="state.me.fp || ''"
                @click="copyFp(state.me.fp)"
              >
                {{ state.me.fp || '—' }}
              </button>
            </div>
          </div>
          <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings('local')">
            <Settings :size="15" /> {{ tr('前往设置中心（本机 / 云端服务器）', 'Open Settings (Local & Cloud Server)') }}
          </button>
        </template>

        <!-- 2. 聊天列表右上统一新建菜单 -->
        <template v-else-if="modal.type === 'quick-compose'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('快速操作', 'Quick Actions') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-inset-list">
            <button class="cfw-list-row" type="button" data-action="add-contact" @click="openAddContact">
              <UserPlus :size="18" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('contacts.add') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ isLocal ? tr('查看本地直连好友说明或接入云服', 'Local P2P guide or connect to a cloud server') : tr('公开可搜名片或搜索服务器成员', 'Manage discoverable card or search server members') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="open-qr-share" @click="openQrShare('friend')">
              <QrCode :size="18" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('qr.myCard') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('分享我的名片、服务器或群聊二维码', 'Share friend, server, or group QR') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="open-qr-import" @click="openQrImport()">
              <ScanLine :size="18" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('qr.scanOrPaste') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('一键识别 cfw:// 邀请链接或扫码图片', 'Paste cfw:// link or scan QR photo') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="open-search" @click="openSearch">
              <Search :size="18" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ isLocal ? tr('查找本地联系人', 'Find Local Contacts') : tr('搜索服务器成员', 'Search Server Members') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ isLocal ? tr('仅在已放行的本地信任好友中查找', 'Search trusted local P2P contacts only') : tr('按完整昵称查询当前服务器已公开成员', 'Search discoverable members on current server') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="create-group" @click="openCreateGroup">
              <Users :size="18" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('contacts.newGroup') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('选择当前工作区好友建群并发送验证码邀请', 'Select contacts to create an E2E encrypted group') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
          </div>
        </template>

        <!-- 2a. 添加联系人 -->
        <template v-else-if="modal.type === 'add-contact'">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? (uiLang === 'en' ? 'Local Contacts Info' : '本地账户联系人说明') : (uiLang === 'en' ? 'Add Contact' : '添加联系人') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <!-- 来自 cfw://friend 邀请链接的预填好友名片 -->
          <div v-if="modal.payload && (modal.payload.prefillNick || modal.payload.prefillCode)" class="cfw-gate-card" style="margin-bottom:12px">
            <div class="cfw-gate-title">
              <span>🪪 {{ uiLang === 'en' ? 'Friend Invite Pre-filled' : '已解析好友邀请名片' }}</span>
              <span v-if="modal.payload.prefillVc" class="cfw-pill-tag">{{ uiLang === 'en' ? 'Code included' : '含验证码' }}</span>
            </div>
            <div style="font-size:13px;color:var(--tg-ink);margin-bottom:8px;line-height:1.5">
              <div v-if="modal.payload.prefillNick"><b>{{ uiLang === 'en' ? 'Nickname' : '昵称' }}：</b>{{ modal.payload.prefillNick }}</div>
              <div v-if="modal.payload.prefillVc"><b>{{ uiLang === 'en' ? 'Verify Code' : '验证码' }}：</b><code>{{ modal.payload.prefillVc }}</code></div>
              <div v-if="modal.payload.prefillServer" class="cfw-ellipsis"><b>{{ uiLang === 'en' ? 'Server' : '服务器' }}：</b>{{ srvLabel(modal.payload.prefillServer) }}</div>
            </div>
            <button
              class="cfw-btn primary full"
              type="button"
              :disabled="prefillFriendBusy"
              @click="applyPrefilledFriendInvite"
            >
              {{ prefillFriendBusy ? (uiLang === 'en' ? 'Searching…' : '正在查找好友…') : (isLocal && modal.payload.prefillServer ? (uiLang === 'en' ? 'Join Server to Add Friend' : '先接入该服务器再加好友') : (uiLang === 'en' ? 'Search & Add Friend' : '一键查找并添加好友')) }}
            </button>
          </div>

          <template v-if="isLocal">
            <p style="font-size:13.5px;color:var(--tg-muted);line-height:1.6;margin:0 0 14px">
              本地账户不连接任何云端注册表，也不会把您的本地昵称上传到服务器。如需添加新联系人：请先切换或接入一个云端服务器，在云端通过验证码加为好友，随后在好友资料页点击<b>「{{ i18nT('term.promoteLocal') }}」</b>即可升级为本地 P2P 直连好友。
            </p>
            <button class="cfw-btn primary full" type="button" data-action="open-settings" @click="openSettings">前往云端服务器管理</button>
          </template>
          <div v-else>
            <!-- 已开启自举时的深色动态鲸鱼徽标：一眼可见状态 + 点击一键解除自举 -->
            <div v-if="state.me.bootstrapped" class="cfw-boot-dark-banner" data-testid="boot-active-dark-banner">
              <div class="cfw-boot-dark-emblem" aria-hidden="true">
                <span class="cfw-water-ripple dark r1"></span>
                <span class="cfw-water-ripple dark r2"></span>
                <span class="cfw-water-ripple dark r3"></span>
                <svg class="cfw-boot-whale-svg" viewBox="0 0 36 36" fill="none">
                  <g class="cfw-whale-swim">
                    <g class="cfw-whale-spout">
                      <path d="M14.6 11.4c-.2-2.8-2-4.6-4-4" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>
                      <path d="M14.6 11.4c.2-3 2.2-4.8 4.2-4.1" stroke="#bae6fd" stroke-width="1.5" stroke-linecap="round"/>
                      <circle cx="9.4" cy="5.8" r="1.05" fill="#e0f2fe"/>
                      <circle cx="19.9" cy="5.6" r="0.95" fill="#e0f2fe"/>
                    </g>
                    <g class="cfw-whale-tail">
                      <path d="M22.6 19.8c2.8-.4 4.6-2.2 5.8-5.4 1.4-.4 2.8.4 3 2 .1 1.4-1.2 2.8-2.8 3.4 1.7.6 3 1.8 2.6 3.4-.6 1-2.2 1-3.6-.2-1.4-1.2-3-1-5-.8Z" fill="currentColor"/>
                    </g>
                    <g class="cfw-whale-body">
                      <path d="M5.5 21.2c0-6 5.1-9.4 11.3-9 4.8.3 7.6 3.4 8.2 7.4l-.4 3c-2.4 3-6.4 4.4-11 4.4-5.2 0-8.1-2.3-8.1-5.8Z" fill="currentColor"/>
                      <path d="M8.2 24c2.8 1.6 7.2 1.9 11.4.8" stroke="rgba(224,242,254,0.52)" stroke-width="1.35" stroke-linecap="round"/>
                      <path d="M6.4 22.4c1.6 1 3.8 1 5.4.2" stroke="rgba(15,23,42,0.42)" stroke-width="1.15" stroke-linecap="round"/>
                      <path d="M15.2 22.8c.8 2.2 3 2.8 4.2 1.5-1-.9-2.5-1.7-4.2-1.5Z" fill="rgba(15,23,42,0.22)"/>
                    </g>
                    <g class="cfw-whale-eye">
                      <circle cx="11.2" cy="18.8" r="1.65" fill="#0f172a"/>
                      <circle cx="11.75" cy="18.25" r="0.58" fill="#ffffff"/>
                    </g>
                  </g>
                </svg>
              </div>
              <div class="cfw-boot-dark-info">
                <div class="cfw-boot-dark-title">{{ i18nT('term.publicSearch') }}</div>
                <div class="cfw-boot-dark-sub cfw-ellipsis">当前马甲「{{ state.me.name || '当前账户' }}」公开可被搜索</div>
              </div>
              <button
                class="cfw-boot-dark-off"
                type="button"
                data-action="cancel-bootstrap"
                @click="onCancelBootstrap"
              >{{ i18nT('term.setPrivate') }}</button>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
              <button class="cfw-card" style="text-align:left;cursor:pointer" type="button" data-action="open-bootstrap" @click="openBootstrap">
                <Radio :size="20" style="color:var(--tg-accent-ink);margin-bottom:6px" />
                <b style="display:block;font-size:15px;margin-bottom:3px">{{ state.me.bootstrapped ? (uiLang === 'en' ? 'Manage Public Card' : '管理公开名片') : (uiLang === 'en' ? 'Publicly Discoverable' : '公开可搜名片') }}</b>
                <small style="color:var(--tg-muted)">{{ state.me.bootstrapped ? '修改昵称或验证码' : '允许他人通过昵称找到我' }}</small>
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
          </div>
        </template>

        <!-- 2b. 创建群聊 -->
        <template v-else-if="modal.type === 'create-group'">
          <div class="cfw-sheet-head">
            <h3>{{ i18nT('contacts.newGroup') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <form id="createGroupForm" @submit.prevent="onCreateGroup">
            <div class="cfw-field">
              <label for="groupNameInput">{{ tr('群聊名称', 'Group Name') }}</label>
              <input id="groupNameInput" v-model="groupNameDraft" maxlength="24" :placeholder="tr('例如：核心讨论组（留空使用默认群名）', 'e.g. Core Team (optional)')" />
            </div>
            <div class="cfw-field">
              <label>{{ i18nT('group.inviteMore') }}（{{ groupMemberIds.length }}）</label>
              <div v-if="groupCandidates.length" class="cfw-inset-list" style="max-height:200px;overflow-y:auto">
                <label v-for="f in groupCandidates" :key="f.id" class="cfw-list-row" style="cursor:pointer">
                  <input type="checkbox" :value="f.id" v-model="groupMemberIds" style="width:18px;height:18px;accent-color:var(--tg-accent);flex:none" />
                  <div class="cfw-row-main">
                    <div class="cfw-row-title cfw-ellipsis">{{ isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name) }}</div>
                    <div class="cfw-row-sub">{{ f.online ? i18nT('common.online') : i18nT('common.offline') }}</div>
                  </div>
                </label>
              </div>
              <p v-else style="font-size:12.5px;color:var(--tg-muted);margin:6px 0 0">{{ tr('当前工作区暂无可邀请好友，你仍可先创建空群稍后邀请。', 'No contacts to invite yet; you can still create the group and invite later.') }}</p>
            </div>
            <button class="cfw-btn primary full" type="submit" data-action="submit-create-group">{{ i18nT('contacts.newGroup') }}</button>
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
                <div class="cfw-avatar sm">
                  <img :src="f.space?.avatarImg || 'assets/mascot-whale-hero.jpg'" :alt="f.localNick || f.name || '泡泡鲸'" />
                </div>
                <div class="cfw-row-main">
                  <div class="cfw-row-title cfw-ellipsis">{{ f.localNick || f.name }}</div>
                  <div class="cfw-row-sub">本地 P2P 信任好友 · 点击进入聊天</div>
                </div>
              </button>
            </div>
            <div v-else style="text-align:center;padding:18px;color:var(--tg-muted);font-size:13px">
              本地账户暂无联系人；可先从云端好友资料页「加入本地」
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
              <input id="friendVc" v-model="friendVcDraft" placeholder="对方提供的验证码（可留空）" autocomplete="one-time-code" />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">
              {{ modal.payload.isRefresh ? '验证并刷新账号地址' : '验证并添加' }}
            </button>
          </form>
          <div id="friendAddStatus" style="margin-top:8px;text-align:center;font-size:12.5px;color:var(--tg-muted)" hidden></div>
        </template>

        <!-- 5. 公开可搜名片（原云端自举） -->
        <template v-else-if="modal.type === 'bootstrap'">
          <div class="cfw-sheet-head">
            <h3>{{ state.me.bootstrapped ? (uiLang === 'en' ? 'Manage Public Card' : '管理公开名片') : (uiLang === 'en' ? 'Publicly Discoverable Card' : '公开可搜名片') }}</h3>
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
              {{ state.me.bootstrapped ? '更新公开名片' : '开启公开可搜' }}
            </button>
            <button v-if="state.me.bootstrapped" class="cfw-btn full" type="button" style="margin-top:8px" data-action="cancel-bootstrap" @click="onCancelBootstrap">
              {{ i18nT('term.setPrivate') }}
            </button>
          </form>
        </template>

        <!-- 6. 空间独立发布动态弹窗 -->
        <template v-else-if="modal.type === 'space-compose'">
          <div class="cfw-sheet-head">
            <h3>{{ i18nT('space.publish') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-field" style="margin-bottom:10px">
            <textarea
              id="spacePostInput"
              v-model="spacePostDraft"
              rows="4"
              maxlength="280"
              :placeholder="i18nT('space.placeholder')"
            ></textarea>
          </div>
          <div v-if="state.spaceDraftImg" style="display:flex;align-items:center;gap:10px;margin-bottom:12px">
            <img :src="state.spaceDraftImg" alt="配图" style="width:68px;height:68px;border-radius:11px;object-fit:cover;border:0.5px solid var(--tg-sep)" />
            <button class="cfw-btn sm" type="button" data-action="clear-space-img" @click="clearSpaceImg">{{ tr('移除配图', 'Remove Photo') }}</button>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <button class="cfw-btn sm" type="button" data-action="pick-space-img" @click="pickSpaceImg">
              <ImagePlus :size="15" /> {{ tr('添加配图', 'Add Photo') }}
            </button>
            <button class="cfw-btn primary" style="padding:10px 18px" type="button" data-action="publish-space-post" @click="publishSpacePost">
              <Send :size="14" /> {{ i18nT('space.publish') }}
            </button>
          </div>
        </template>

        <!-- 6b. 空间独立资料编辑弹窗（铁律 1 严格隔离） -->
        <template v-else-if="modal.type === 'space-profile'">
          <div class="cfw-sheet-head">
            <h3>编辑空间资料</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-inset-list" style="margin-bottom:12px">
            <div class="cfw-setting-row">
              <span
                class="cfw-avatar sm"
                :class="{ 'local-av': isLocal }"
                :style="{ flex: 'none', ...(!mobileCustomAvatar && !isLocal ? { background: avatarGradient(state.activeWsId || 'cloud') } : {}) }"
              >
                <img v-if="mobileCustomAvatar" :src="mobileCustomAvatar" alt="自定义头像" />
                <img v-else-if="isLocal" src="assets/mascot-whale-hero.jpg" alt="默认头像" />
                <span v-else>{{ String(spaceEditNick || state.me?.name || '?').trim().slice(0, 1).toUpperCase() }}</span>
              </span>
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14px">空间头像</div>
                <div class="cfw-row-sub" style="font-size:12px">仅作用于当前工作区，自动居中裁切</div>
              </div>
              <div style="display:flex;gap:6px;flex:none">
                <button class="cfw-btn primary sm" type="button" @click="openMobileAvatarPicker">更换头像</button>
                <button v-if="mobileCustomAvatar" class="cfw-btn sm" type="button" @click="resetMobileAvatar">恢复默认</button>
              </div>
            </div>
          </div>
          <form :key="state.activeWsId" @submit.prevent="onSaveSpaceProfile">
            <div class="cfw-field">
              <label for="spaceNick">{{ isLocal ? '本地自称（仅存本机，不上传）' : '本服云端昵称（同步服务器目录）' }}</label>
              <input id="spaceNick" v-model="spaceEditNick" maxlength="16" required />
            </div>
            <div class="cfw-field">
              <label for="spaceSign">个性签名</label>
              <textarea id="spaceSign" v-model="spaceEditSign" rows="3" maxlength="80" placeholder="写一句签名…"></textarea>
            </div>
            <button class="cfw-btn primary full" type="submit" data-action="save-space" style="padding:12px">
              <Check :size="15" /> 保存修改
            </button>
          </form>
        </template>

        <!-- 6c. 空间动态 ⋯ 操作菜单 -->
        <template v-else-if="modal.type === 'post-more'">
          <div class="cfw-sheet-head">
            <h3>动态操作</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button v-if="modal.payload?.text" class="cfw-btn full" type="button" @click="copyPostText(modal.payload.text)">
              <Copy :size="15" /> 复制正文
            </button>
            <button class="cfw-btn danger full" type="button" data-action="delete-space-post" :data-post-idx="modal.payload?.idx" @click="deletePost(modal.payload?.idx)">
              <Trash2 :size="15" /> 删除动态
            </button>
          </div>
        </template>

        <!-- 7. 联系人 ⋯ 溢出菜单（会话文件 / 刷新路由 / 危险移除） -->
        <template v-else-if="modal.type === 'contact-more' && moreContact">
          <div class="cfw-sheet-head">
            <h3>{{ isLocal ? (moreContact.localNick || moreContact.name) : (moreContact.cloudNick || moreContact.name) }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn full" type="button" :data-file-session="moreContact.id" @click="openContactFiles(moreContact.id)">
              <FolderOpen :size="16" /> {{ contactOverflowLabels.files }}
            </button>
            <button
              v-if="!moreContact.group"
              class="cfw-btn full"
              type="button"
              data-action="refresh-contact"
              :data-contact-id="moreContact.id"
              @click="refreshContact(moreContact.id)"
            >
              <RefreshCw :size="15" /> {{ isLocal ? contactOverflowLabels.refreshLocal : contactOverflowLabels.refreshCloud }}
            </button>
            <button
              class="cfw-btn danger full"
              type="button"
              data-action="remove-contact"
              :data-contact-id="moreContact.id"
              @click="removeContact(moreContact.id)"
            >
              <Trash2 :size="15" /> {{ contactOverflowLabels.remove }}
            </button>
          </div>
        </template>

        <!-- 7b. 会话内联系人档案弹窗（保留 state.chatId 不销毁！） -->
        <template v-else-if="modal.type === 'contact-profile' && profileContact">
          <div class="cfw-sheet-head">
            <div style="display:flex;align-items:center;gap:6px;min-width:0">
              <button v-if="modal.payload?.returnTo === 'chat-info'" class="cfw-icon-btn" style="width:32px;height:32px" type="button" aria-label="返回会话信息" @click="backToChatInfo">
                <ChevronLeft :size="18" />
              </button>
              <h3>联系人档案</h3>
            </div>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <ContactDetailContent :contact="profileContact" :in-modal-chat="true" @return-chat="close" />
        </template>

        <!-- 8. 文件筛选与文件夹管理 Sheet -->
        <template v-else-if="modal.type === 'files-filter'">
          <div class="cfw-sheet-head">
            <h3>文件夹与好友筛选</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-section-title" style="margin-top:0">
            <span>自定义文件夹（{{ (state.folders || []).length }}）</span>
            <button class="cfw-btn primary sm" type="button" data-action="create-folder" @click="createFolder">
              <FolderPlus :size="13" /> 新建文件夹
            </button>
          </div>
          <div v-if="(state.folders || []).length" class="cfw-inset-list" style="margin-bottom:12px">
            <div v-for="fld in state.folders" :key="fld.id" class="cfw-list-row" style="cursor:default">
              <button
                type="button"
                style="display:flex;align-items:center;gap:10px;flex:1;min-width:0;border:0;background:transparent;text-align:left;cursor:pointer;color:var(--tg-ink);padding:0"
                :data-file-filter="'folder:' + fld.id"
                @click="pickFileFilter('folder:' + fld.id)"
              >
                <Folder :size="17" style="color:var(--tg-accent-ink);flex:none" />
                <span class="cfw-ellipsis" style="font-size:14px;font-weight:600">{{ fld.name }}</span>
                <span class="cfw-pill-tag neutral">{{ folderCount(fld.id) }}</span>
              </button>
              <button
                class="cfw-icon-btn soft"
                style="width:30px;height:30px;border-radius:8px;color:var(--tg-danger)"
                type="button"
                data-action="delete-folder"
                :data-folder-id="fld.id"
                aria-label="删除文件夹"
                @click="deleteFolder(fld.id)"
              >
                <Trash2 :size="14" />
              </button>
            </div>
          </div>
          <div v-else style="font-size:12.5px;color:var(--tg-muted);padding:8px 4px 12px">还没有自定义文件夹，点右上角新建一个即可归类文件。</div>

          <div class="cfw-section-title">按联系人会话筛选</div>
          <div v-if="fileSessionFriends.length" style="display:flex;flex-wrap:wrap;gap:7px">
            <button class="cfw-chip-btn" :class="{ active: state.fileFilter === 'all' }" type="button" data-file-filter="all" @click="pickFileFilter('all')">全部会话</button>
            <button
              v-for="f in fileSessionFriends"
              :key="f.id"
              class="cfw-chip-btn"
              :class="{ active: state.fileFilter === f.id }"
              type="button"
              :data-file-filter="f.id"
              @click="pickFileFilter(f.id)"
            >
              {{ isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name) }}
            </button>
          </div>
          <div v-else style="font-size:12.5px;color:var(--tg-muted);padding:4px">暂无活跃会话</div>
        </template>

        <!-- 8b. 单文件 ⋯ 溢出菜单 -->
        <template v-else-if="modal.type === 'file-more' && fileMoreTarget">
          <div class="cfw-sheet-head">
            <h3 class="cfw-ellipsis">{{ fileMoreTarget.name }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted)">
            {{ fileMoreTarget.size || '' }}{{ fileMoreTarget.status ? ' · ' + fileMoreTarget.status : '' }}
          </p>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn full" type="button" data-action="move-file-folder" :data-file-key="fileMoreTarget.id" @click="openMoveFolder(fileMoreTarget.id)">
              <FolderInput :size="16" /> 整理到文件夹
            </button>
            <button v-if="fileMoreTarget.data" class="cfw-btn full" type="button" data-action="download-file" :data-file-id="fileMoreTarget.fileId || ''" :data-file-name="fileMoreTarget.name" @click="downloadMoreFile(fileMoreTarget)">
              <Download :size="16" /> 下载 / 保存文件
            </button>
            <button v-else-if="canPullMoreFile(fileMoreTarget)" class="cfw-btn full" type="button" data-action="pull-attachment" :data-file-id="fileMoreTarget.fileId" @click="pullMoreFile(fileMoreTarget.fileId)">
              <Download :size="16" /> 拉取原文件
            </button>
            <button v-if="fileMoreTarget.data" class="cfw-btn full" type="button" data-action="share-file" :data-file-id="fileMoreTarget.fileId || ''" @click="shareMoreFile(fileMoreTarget.fileId)">
              <Share2 :size="16" /> 系统分享
            </button>
            <button v-if="hasFileChatSession(fileMoreTarget)" class="cfw-btn full" type="button" @click="locateFileChat(fileMoreTarget.session)">
              <MessageCircle :size="16" /> 定位到会话
            </button>
            <button v-if="hasFileTx(fileMoreTarget)" class="cfw-btn danger full" type="button" data-action="cancel-attachment" :data-file-id="fileMoreTarget.fileId" @click="cancelMoreFileTx(fileMoreTarget.fileId)">
              <X :size="16" /> 取消传输
            </button>
          </div>
        </template>

        <!-- 8c. 整理文件到文件夹 -->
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

        <!-- 9. 消息操作面板 -->
        <template v-else-if="modal.type === 'msg-sheet' && sheetMsg">
          <div class="cfw-sheet-head">
            <h3>{{ msgEditingMode ? (uiLang === 'en' ? 'Edit Message' : '编辑消息') : (uiLang === 'en' ? 'Message Actions' : '消息操作') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>
          <template v-if="msgEditingMode">
            <form @submit.prevent="submitInlineMsgEdit">
              <div class="cfw-field" style="margin-bottom:12px">
                <textarea
                  ref="msgEditInputEl"
                  v-model="msgEditDraft"
                  rows="3"
                  maxlength="4000"
                  :placeholder="uiLang === 'en' ? 'Enter updated message…' : '输入修改后的消息内容…'"
                  required
                ></textarea>
              </div>
              <div style="display:flex;gap:8px">
                <button class="cfw-btn" style="flex:1" type="button" @click="msgEditingMode = false">{{ i18nT('msg.editCancel') }}</button>
                <button class="cfw-btn primary" style="flex:1.4" type="submit" data-action="mob-edit-save">{{ i18nT('msg.editSave') }}</button>
              </div>
            </form>
          </template>
          <template v-else>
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
                <Reply :size="16" /> {{ tr('引用回复', i18nT('chat.reply')) }}
              </button>
              <button v-if="canCopySheetMsg" class="cfw-btn full" type="button" data-action="mob-copy" :data-idx="modal.payload.idx" @click="copyMsg(modal.payload.idx)">
                <Copy :size="16" /> {{ i18nT('chat.copyText') }}
              </button>
              <button v-if="canEditSheetMsg" class="cfw-btn full" type="button" data-action="mob-edit" :data-idx="modal.payload.idx" @click="startInlineMsgEdit">
                <Pencil :size="16" /> ✏️ {{ tr('编辑消息', i18nT('msg.edit')) }}
              </button>
              <button class="cfw-btn full" type="button" data-action="mob-batch-select" :data-idx="modal.payload.idx" @click="enterBatchFromSheet">
                <CheckSquare :size="16" /> ☑️ {{ i18nT('batch.select') }}
              </button>
              <button v-if="canRecallSheetMsg" class="cfw-btn danger full" type="button" data-action="mob-recall" :data-idx="modal.payload.idx" @click="recallMsg(modal.payload.idx)">
                <Undo2 :size="16" /> {{ tr('撤回消息', i18nT('chat.recall')) }}
              </button>
            </div>
          </template>
        </template>

        <!-- 9b. 批量合并转发目标选择弹窗 -->
        <template v-else-if="modal.type === 'batch-forward'">
          <div class="cfw-sheet-head">
            <h3>{{ i18nT('batch.forwardTitle') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted)">
            {{ i18nT('batch.selected', { count: batchSelectedCount }) }} · {{ tr('将以端到端加密聊天记录形式按时间顺序合并转发', 'Selected messages will be sent chronologically as an E2E merged transcript') }}
          </p>
          <div v-if="batchForwardTargets.length" class="cfw-inset-list" style="max-height:320px;overflow-y:auto">
            <button
              v-for="f in batchForwardTargets"
              :key="f.id"
              class="cfw-list-row"
              type="button"
              data-action="batch-forward-target"
              :data-target-id="f.id"
              @click="submitBatchForward(f.id)"
            >
              <div class="cfw-avatar sm" :style="((!f.group && f.space?.avatarImg) || f.whale) ? {} : { background: avatarGradient(f.id) }">
                <img v-if="!f.group && f.space?.avatarImg" :src="f.space.avatarImg" :alt="f.name" />
                <img v-else-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
                <span v-else>{{ String((isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name)) || '?').slice(0, 1).toUpperCase() }}</span>
              </div>
              <div class="cfw-row-main">
                <div class="cfw-row-title-wrap">
                  <span class="cfw-row-title cfw-ellipsis">{{ isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name) }}</span>
                  <span v-if="f.group" class="cfw-pill-tag neutral">{{ tr('群', 'Group') }}</span>
                </div>
                <div class="cfw-row-sub">{{ f.group ? tr('加密群聊', 'Encrypted Group') : (f.online ? i18nT('common.online') : i18nT('common.offline')) }}</div>
              </div>
              <Send :size="16" style="color:var(--tg-accent-ink);flex:none" />
            </button>
          </div>
          <div v-else class="cfw-empty-state" style="padding:20px 10px">
            <p style="margin:0;font-size:13px;color:var(--tg-muted)">{{ tr('当前工作区暂无可转发的联系人或群聊', 'No contacts or groups available to forward to') }}</p>
          </div>
        </template>

        <!-- 9b-1. 移动端发送图片/文件预览确认与压缩选项弹窗 -->
        <template v-else-if="modal.type === 'media-send-preview'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('发送媒体预览', 'Preview Media to Send') }} ({{ mediaPreviewQueue.items.length }})</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="cancelMediaSendPreview"><X :size="18" /></button>
          </div>
          <div v-if="mediaPreviewQueue.items.length" class="cfw-media-preview-grid">
            <div v-for="it in mediaPreviewQueue.items" :key="it.id" class="cfw-media-preview-item">
              <img v-if="it.isImg && it.previewUrl" :src="it.previewUrl" :alt="it.name" />
              <div v-else class="cfw-media-preview-file">
                <FileText :size="18" style="color:var(--tg-accent-ink)" />
                <span class="cfw-ellipsis">{{ it.name }}</span>
              </div>
              <button class="cfw-media-preview-rm" type="button" aria-label="移除" @click="removeMediaSendItem(it.id)">
                <X :size="12" />
              </button>
            </div>
          </div>
          <div v-else style="text-align:center;padding:20px 10px;color:var(--tg-muted);font-size:13px">
            {{ tr('当前暂无待发送文件', 'No files queued') }}
          </div>
          <label v-if="mediaPreviewHasImage" class="cfw-media-compress-opt">
            <input type="checkbox" :checked="mediaPreviewSendOriginal" @change="toggleMediaSendOriginal($event.target.checked)" />
            <span>{{ i18nT('media.sendOriginal') }}</span>
          </label>
          <div style="display:flex;gap:8px;margin-top:12px">
            <button class="cfw-btn" style="flex:1" type="button" @click="cancelMediaSendPreview">{{ i18nT('common.cancel') }}</button>
            <button class="cfw-btn primary" style="flex:2" type="button" :disabled="!mediaPreviewQueue.items.length" @click="confirmMediaSendPreview">
              <Send :size="15" /> {{ i18nT('desktop.previewSendBtn') }} ({{ mediaPreviewQueue.items.length }})
            </button>
          </div>
        </template>

        <!-- 9b-2. Android 系统分享目标选择弹窗（T5-03） -->
        <template v-else-if="modal.type === 'share-target'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('发送给好友或群聊', 'Share to Chat') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-share-target" :aria-label="i18nT('common.close')" @click="cancelShareTarget"><X :size="18" /></button>
          </div>

          <div v-if="pendingShareData" class="cfw-card" style="padding:10px 12px;margin-bottom:10px;background:var(--tg-surface-2, rgba(17,168,232,.07))">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;font-size:12px;color:var(--tg-muted)">
              <Share2 :size="14" style="color:var(--tg-accent-ink)" />
              <span>{{ tr('来自系统分享 · 端到端加密传输', 'System Share · E2E Encrypted') }}</span>
            </div>
            <div v-if="pendingShareData.text" style="font-size:13px;line-height:1.45;word-break:break-word;max-height:76px;overflow-y:auto;padding:6px 8px;border-radius:8px;background:var(--tg-bg, #fff)">
              {{ pendingShareData.text.length > 260 ? (pendingShareData.text.slice(0, 260) + '…') : pendingShareData.text }}
            </div>
            <div v-if="pendingShareFiles.length" style="display:flex;flex-direction:column;gap:5px;margin-top:6px">
              <div
                v-for="sf in pendingShareFiles"
                :key="sf.fileRef"
                style="display:flex;align-items:center;gap:8px;font-size:12.5px;padding:6px 8px;border-radius:8px;background:var(--tg-bg, #fff)"
              >
                <ImagePlus v-if="String(sf.mime || '').startsWith('image/')" :size="15" style="color:var(--tg-accent-ink);flex:none" />
                <FileText v-else :size="15" style="color:var(--tg-accent-ink);flex:none" />
                <span class="cfw-ellipsis" style="flex:1">{{ sf.name }}</span>
                <small style="color:var(--tg-muted);flex:none">{{ formatBytes(sf.size) }}</small>
              </div>
            </div>
            <p v-if="pendingShareData.skippedCount > 0" style="margin:6px 0 0;font-size:11.5px;color:var(--tg-warn, #d97706)">
              {{ tr(`已自动过滤 ${pendingShareData.skippedCount} 个不支持或超出 16 MB 上限的项目`, `Skipped ${pendingShareData.skippedCount} unsupported or oversized (>16 MB) item(s)`) }}
            </p>
          </div>

          <div v-if="batchForwardTargets.length > 5" class="cfw-field" style="margin-bottom:8px">
            <input
              v-model="shareTargetQuery"
              :placeholder="tr('搜索好友或群聊…', 'Search contacts or groups…')"
              autocomplete="off"
            />
          </div>

          <div v-if="filteredShareTargets.length" class="cfw-inset-list" style="max-height:300px;overflow-y:auto">
            <div
              v-for="f in filteredShareTargets"
              :key="f.id"
              class="cfw-list-row"
              role="button"
              tabindex="0"
              data-action="share-send-target"
              :data-target-id="f.id"
              @click="submitShareTarget(f.id, 'send')"
            >
              <div class="cfw-avatar sm" :style="((!f.group && f.space?.avatarImg) || f.whale) ? {} : { background: avatarGradient(f.id) }">
                <img v-if="!f.group && f.space?.avatarImg" :src="f.space.avatarImg" :alt="f.name" />
                <img v-else-if="f.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
                <span v-else>{{ String((isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name)) || '?').slice(0, 1).toUpperCase() }}</span>
              </div>
              <div class="cfw-row-main">
                <div class="cfw-row-title-wrap">
                  <span class="cfw-row-title cfw-ellipsis">{{ isLocal ? (f.localNick || f.name) : (f.cloudNick || f.name) }}</span>
                  <span v-if="f.group" class="cfw-pill-tag neutral">{{ tr('群', 'Group') }}</span>
                </div>
                <div class="cfw-row-sub">{{ f.group ? tr('加密群聊', 'Encrypted Group') : (f.online ? i18nT('common.online') : i18nT('common.offline')) }}</div>
              </div>
              <button
                v-if="pendingShareData && pendingShareData.text && !pendingShareFiles.length"
                class="cfw-btn sm"
                type="button"
                style="flex:none;padding:4px 9px;font-size:11.5px"
                data-action="share-fill-target"
                :data-target-id="f.id"
                :disabled="shareSubmitting"
                @click.stop="submitShareTarget(f.id, 'draft')"
              >
                <Pencil :size="12" /> {{ tr('填入', 'Draft') }}
              </button>
              <Send :size="16" style="color:var(--tg-accent-ink);flex:none" />
            </div>
          </div>
          <div v-else class="cfw-empty-state" style="padding:20px 10px">
            <p style="margin:0;font-size:13px;color:var(--tg-muted)">{{ tr('当前工作区暂无可发送的好友或群聊', 'No contacts or groups available') }}</p>
          </div>
          <button class="cfw-btn full" style="margin-top:10px" type="button" @click="cancelShareTarget">
            {{ i18nT('common.cancel') }}
          </button>
        </template>

        <!-- 9c. 30 秒交互式新手引导弹窗（3 步含 Android 后台保活指引） -->
        <template v-else-if="modal.type === 'onboarding'">
          <div class="cfw-sheet-head" style="margin-bottom:8px">
            <h3>🐳 {{ i18nT('onboard.title') }}</h3>
            <button class="cfw-btn ghost sm" type="button" data-action="onboard-skip" @click="finishOnboarding">
              {{ i18nT('onboard.skip') }}
            </button>
          </div>

          <div class="onboard-card" data-testid="onboarding-card">
            <div class="onboard-steps-dots" aria-hidden="true">
              <span v-for="s in 3" :key="s" class="onboard-dot" :class="{ active: onboardStep === s, done: onboardStep > s }"></span>
            </div>

            <!-- Step 1: 本地身份 vs 云端服务器隔离 -->
            <div v-if="onboardStep === 1" class="onboard-step-body">
              <div class="onboard-icon-badge">🛡️</div>
              <h4 class="onboard-step-title">{{ tr('1. 本地身份与云端服务器彻底隔离', '1. Local Identity vs. Cloud Isolation') }}</h4>
              <p class="onboard-step-desc">
                {{ tr('你的 X25519 私钥和本地自称仅保存在本机，永不上传任何服务器。每个加入的云端服务器都拥有独立的马甲昵称与联系人列表，互不串号。', 'Your X25519 keys and local alias stay strictly on this device. Every cloud server you join uses an isolated alias and contact list.') }}
              </p>
              <div class="onboard-tip-box">
                <strong>💡 {{ i18nT('onboard.step1Title') }}</strong>
                <span>{{ i18nT('onboard.step1Body') }}</span>
              </div>
            </div>

            <!-- Step 2: 本地恢复密码与端到端加密 -->
            <div v-else-if="onboardStep === 2" class="onboard-step-body">
              <div class="onboard-icon-badge">🔐</div>
              <h4 class="onboard-step-title">{{ tr('2. 本地恢复密码与端到端加密', '2. Local Recovery Password & E2E Chats') }}</h4>
              <p class="onboard-step-desc">
                {{ tr('单聊与群聊默认端到端加密，支持会话内定时自动销毁新消息（阅后即焚）、Markdown 代码块、多选合并转发与主持人同步模式。', 'Direct and group chats are end-to-end encrypted with auto-deleting new messages, Markdown code blocks, batch actions, and Host Sync mode.') }}
              </p>
              <div class="onboard-tip-box">
                <strong>📦 {{ i18nT('term.recoveryKey') }}</strong>
                <span>{{ tr('随时可在「设置 → 本地密码迁移包」导出离线加密备份（.cfwbackup.json），换机离线一键还原身份与好友。', 'Export an offline encrypted backup (.cfwbackup.json) anytime in Settings to restore your identity and contacts on another device.') }}</span>
              </div>
            </div>

            <!-- Step 3: 快速上手 + Android 后台保活白名单小贴士 -->
            <div v-else class="onboard-step-body">
              <div class="onboard-icon-badge">🔋</div>
              <h4 class="onboard-step-title">{{ tr('3. 快速上手与 Android 后台保活', '3. Quick Start & Android Keepalive Tips') }}</h4>
              <p class="onboard-step-desc">
                {{ i18nT('onboard.step3Body') }}
              </p>
              <div class="onboard-tip-box keepalive">
                <strong>📱 {{ tr('Android 后台收信不掉线小贴士', 'Android Background Keepalive Tip') }}</strong>
                <span>{{ tr('建议在「设置 → 后台保活与通知」中开启「忽略电池优化白名单」，并在小米/vivo/华为/OPPO/三星系统管家中允许后台高耗电与自启动，防止息屏断连。', 'Enable Battery Optimization Whitelist in Settings → Background Keepalive, and allow unrestricted background activity in your OEM power settings so messages arrive reliably.') }}</span>
                <div v-if="androidStatus" style="display:flex;gap:6px;margin-top:8px">
                  <button v-if="!androidStatus.batteryIgnored" class="cfw-btn primary sm" type="button" @click="requestBatteryWhitelist">{{ tr('一键放行白名单', 'Allow Whitelist') }}</button>
                  <button class="cfw-btn sm" type="button" @click="openOemBgSettings">{{ tr('厂商后台设置', 'OEM Settings') }}</button>
                </div>
              </div>
            </div>

            <div class="onboard-nav-row">
              <button
                v-if="onboardStep > 1"
                class="cfw-btn"
                style="flex:1"
                type="button"
                data-action="onboard-prev"
                @click="onboardStep--"
              >{{ i18nT('onboard.prev') }}</button>
              <button
                v-if="onboardStep < 3"
                class="cfw-btn primary"
                style="flex:1.5"
                type="button"
                data-action="onboard-next"
                @click="onboardStep++"
              >{{ i18nT('onboard.next') }} ({{ onboardStep }}/3)</button>
              <button
                v-else
                class="cfw-btn primary"
                style="flex:1.5"
                type="button"
                data-action="onboard-done"
                @click="finishOnboarding"
              >✨ {{ i18nT('onboard.done') }}</button>
            </div>
          </div>
        </template>

        <!-- 10. 会话设置面板（含定时自动销毁新消息 + 清晰分隔的清空记录/销毁会话；不销毁 state.chatId） -->
        <template v-else-if="modal.type === 'chat-info' && activeChatFriend">
          <div class="cfw-sheet-head" style="margin-bottom:10px">
            <h3>{{ tr('会话设置', 'Chat Settings') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>

          <!-- 会话摘要卡片 -->
          <div class="cfw-provider-card" style="margin-bottom:12px;padding:10px 12px">
            <div class="cfw-provider-top">
              <div class="cfw-avatar sm" :style="((!activeChatFriend.group && activeChatFriend.space?.avatarImg) || activeChatFriend.whale) ? {} : { background: avatarGradient(activeChatFriend.id) }">
                <img v-if="!activeChatFriend.group && activeChatFriend.space?.avatarImg" :src="activeChatFriend.space.avatarImg" :alt="activeChatDisplayName" />
                <img v-else-if="activeChatFriend.whale" src="assets/mascot-whale-hero.jpg" alt="泡泡鲸" />
                <span v-else>{{ activeChatDisplayName.slice(0, 1).toUpperCase() }}</span>
              </div>
              <div class="cfw-provider-meta">
                <div class="cfw-provider-name">
                  <span class="cfw-ellipsis">{{ activeChatDisplayName }}</span>
                  <span v-if="activeChatBurnSec > 0" class="cfw-pill-tag warn">🔥 {{ formatBurnLabel(activeChatBurnSec) }}</span>
                </div>
                <div class="cfw-provider-sub cfw-ellipsis">
                  {{ activeChatSubtitle }}
                </div>
              </div>
            </div>
          </div>

          <!-- 常规会话操作 -->
          <div class="cfw-inset-list" style="margin-bottom:14px">
            <button v-if="activeChatFriend.group" class="cfw-list-row" type="button" @click="openGroupManageFromInfo(activeChatFriend)">
              <Settings :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ tr('群设置与成员角色管理', 'Group Settings & Roles') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('群公告、成员名册、主持人与禁言设置', 'Announcements, member roster, hosts & mute controls') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button v-if="activeChatFriend.group" class="cfw-list-row" type="button" data-action="share-group-qr" @click="openQrShare('group', { gid: activeChatFriend.groupId || activeChatFriend.id })">
              <QrCode :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('qr.shareGroup') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button v-if="activeChatFriend.group && hasCloudDriveMod" class="cfw-list-row" type="button" @click="openGroupDriveFromInfo(activeChatFriend)">
              <Cloud :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ i18nT('mod.cloudDrive') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button v-if="!activeChatFriend.group" class="cfw-list-row" type="button" data-action="open-chat-contact" :data-contact-id="activeChatFriend.id" @click="peekChatContact(activeChatFriend.id)">
              <User :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ tr('查看联系人档案', 'View Contact Profile') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button class="cfw-list-row" type="button" data-action="toggle-pin" :data-chat-id="activeChatFriend.id" @click="togglePin(activeChatFriend.id)">
              <Pin :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ activeChatSession?.pinned ? tr('取消置顶会话', 'Unpin Chat') : tr('置顶此会话', 'Pin Chat') }}</div>
              </div>
              <ChevronRight :size="16" style="color:var(--tg-muted)" />
            </button>
            <button v-if="!activeChatFriend.group" class="cfw-list-row" type="button" data-action="toggle-chat-mute" :data-chat-id="activeChatFriend.id" @click="toggleChatMute(activeChatFriend.id)">
              <BellOff :size="17" style="color:var(--tg-accent-ink);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ tr('静音此会话（免打扰）', 'Mute This Chat') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">
                  {{ activeChatFriend.muted ? tr('已静音 · 新消息不再提醒，未读仍累计', 'Muted · alerts off, unread still counted') : tr('开启后该会话新消息不再弹出提醒', 'Silence alerts for new messages in this chat') }}
                </div>
              </div>
              <span class="cfw-switch" :class="{ on: !!activeChatFriend.muted }"></span>
            </button>
            <button
              v-if="!activeChatFriend.group && activeChatFriend.real"
              class="cfw-list-row danger-row"
              type="button"
              :data-fp="activeChatFriend.fp"
              @click="toggleBlockActiveContact"
            >
              <Ban :size="17" style="color:var(--tg-danger);flex:none" />
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:14.5px">{{ isContactBlocked(activeChatFriend) ? tr('解除拉黑此联系人', 'Unblock This Contact') : tr('拉黑此联系人', 'Block This Contact') }}</div>
                <div class="cfw-row-sub" style="font-size:12px">{{ tr('纯本机生效，绝不上传云端；拉黑后其消息、好友请求与来电都会被静默丢弃。', 'Local-only, never uploaded. Messages, friend requests and calls from this contact are silently dropped.') }}</div>
              </div>
            </button>
          </div>

          <!-- 群消息免打扰模式（仅本机生效：接收全部 / 免打扰仅@我 / 彻底静音） -->
          <section v-if="activeChatFriend.group" class="cfw-mute-mode-card" data-testid="group-mute-mode-selector">
            <div class="cfw-mute-mode-head">
              <div class="cfw-mute-mode-title">
                <BellOff :size="16" style="color:var(--tg-accent-ink);flex:none" />
                <strong>{{ i18nT('group.notifyModeTitle') }}</strong>
              </div>
              <span class="cfw-pill-tag" :class="getFriendMuteMode(activeChatFriend) === 'all' ? '' : 'neutral'">
                {{ muteModeBadgeLabel(getFriendMuteMode(activeChatFriend)) }}
              </span>
            </div>
            <p class="cfw-mute-mode-help">{{ muteModeDescLabel(getFriendMuteMode(activeChatFriend)) }}</p>
            <div class="cfw-mute-mode-grid" role="radiogroup" :aria-label="i18nT('group.notifyModeTitle')">
              <button
                v-for="opt in groupMuteModeOptions"
                :key="opt.mode"
                class="cfw-mute-mode-btn"
                :class="{ active: getFriendMuteMode(activeChatFriend) === opt.mode }"
                type="button"
                role="radio"
                :aria-checked="getFriendMuteMode(activeChatFriend) === opt.mode"
                :data-mute-mode="opt.mode"
                @click="selectGroupMuteMode(activeChatFriend.id, opt.mode)"
              >{{ opt.label }}</button>
            </div>
          </section>

          <!-- 定时自动销毁新消息（阅后即焚）专属设置区 -->
          <section class="cfw-burn-settings-card" data-testid="chat-burn-settings-card">
            <div class="cfw-burn-settings-head">
              <div class="cfw-burn-settings-title">
                <Flame :size="16" style="color:#dc2626;flex:none" />
                <strong>{{ tr('定时自动销毁新消息（阅后即焚）', 'Auto-Delete New Messages (Disappearing)') }}</strong>
              </div>
              <span class="cfw-pill-tag" :class="activeChatBurnSec > 0 ? 'warn' : 'neutral'">
                {{ activeChatBurnSec > 0 ? formatBurnLabel(activeChatBurnSec) : tr('已关闭', 'Off') }}
              </span>
            </div>
            <p class="cfw-burn-settings-help">
              {{ tr('开启后，此后发出的新消息会在倒计时结束后自动在双端抹除；不会删除历史记录。', 'Once enabled, new messages sent afterward auto-erase on both sides after the timer expires; existing history is untouched.') }}
            </p>
            <div class="cfw-burn-preset-grid" role="radiogroup" :aria-label="tr('定时自动销毁新消息时长', 'Auto-delete timer duration')">
              <button
                v-for="opt in chatBurnPresetOptions"
                :key="opt.sec"
                class="cfw-burn-preset-btn"
                :class="{ active: activeChatBurnSec === opt.sec }"
                type="button"
                role="radio"
                :aria-checked="activeChatBurnSec === opt.sec"
                :data-burn-sec="opt.sec"
                @click="selectChatBurnSec(opt.sec, activeChatFriend.id)"
              >{{ opt.label }}</button>
            </div>
          </section>

          <!-- 清晰分隔的立即清空记录 / 销毁本会话危险区 -->
          <section class="cfw-chat-danger-card" data-testid="chat-danger-actions">
            <div class="cfw-chat-danger-head">
              <strong>{{ tr('清理与销毁本会话', 'Clear History or Destroy Chat') }}</strong>
              <p>{{ tr('立即抹除本机已有聊天记录，与上方「定时自动销毁新消息」完全独立。', 'Immediately removes existing local history — completely separate from the auto-delete timer above.') }}</p>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <button class="cfw-btn danger full" type="button" data-action="clear-chat-msgs" :data-chat-id="activeChatFriend.id" @click="clearMsgs(activeChatFriend.id)">
                <Trash2 :size="15" /> {{ tr('清空本机聊天记录', 'Clear Local Chat History') }}
              </button>
              <button class="cfw-btn danger-solid full" type="button" data-action="destroy-chat-session" :data-chat-id="activeChatFriend.id" @click="destroyChat(activeChatFriend.id)">
                <Trash2 :size="15" /> {{ tr('立即销毁本会话', 'Destroy This Chat Session') }}
              </button>
            </div>
          </section>
        </template>

        <!-- 10b. 群设置与成员角色管理弹窗 -->
        <template v-else-if="modal.type === 'group-manage' && managedGroup">
          <div class="cfw-sheet-head">
            <h3>{{ tr('群设置与成员角色管理', 'Group Settings & Roles') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>

          <!-- 会议状态 & 云端账本卡片 -->
          <div class="cfw-gm-status-card" :class="'mode-' + managedGroupMeeting.mode">
            <div class="cfw-gm-status-top">
              <strong>{{ managedGroupMeeting.label }}</strong>
              <button class="cfw-btn sm" type="button" @click="syncManagedGroupNow">
                <RefreshCw :size="13" /> {{ tr('同步账本', 'Sync Ledger') }}
              </button>
            </div>
            <div class="cfw-gm-status-sub">
              <span>{{ tr('账本模式：', 'Ledger Mode: ') }}{{ managedGroup.ledgerMode === 'cloud' ? tr('☁️ 云端密文账本常驻（服务端零明文）', '☁️ ' + i18nT('group.cloudLedger')) : tr('👥 纯端到端主持人同步模式（多主持离线收敛）', '👥 E2E Host Sync Mode (Multi-Host)') }}</span>
            </div>
            <div class="cfw-gm-vc-row">
              <span>{{ tr('入群验证码：', 'Join Code: ') }}<b style="font-family:monospace;letter-spacing:1px">{{ managedGroup.vc || '—' }}</b></span>
              <button class="cfw-btn ghost sm" style="padding:3px 8px" type="button" @click="copyGroupVc(managedGroup.vc)">
                <Copy :size="13" /> {{ i18nT('common.copy') }}
              </button>
            </div>
          </div>

          <!-- 主持人端侧披露提示 -->
          <div v-if="isSelfManagedHost" class="cfw-gate-notice info" style="margin-bottom:12px">
            <strong>🎙️ {{ tr('主持人责任与网络提示', 'Host Role Notice') }}</strong>
            <p>{{ tr(`你当前具有本群主持身份（${managedSelfRoleLabel}）。本机在线时将参与开会主持与加密账本同步；本地 P2P 模式下直连端点仅对群内受信任成员可见。非群主/管理员的主持人可随时点击下方「结束主持」。`, `You are a host (${managedSelfRoleLabel}) in this group. When online, your device helps sync the encrypted group ledger.`) }}</p>
          </div>

          <!-- 群名与公告编辑（群主/管理员可编辑，普通成员只读） -->
          <form v-if="canManageTargetGroup && !managedGroup.disbanded" class="cfw-gm-form" @submit.prevent="saveManagedGroupInfo">
            <div class="cfw-field">
              <label for="gmGroupName">{{ tr('群聊名称', 'Group Name') }}</label>
              <input id="gmGroupName" v-model="gmNameDraft" maxlength="32" required />
            </div>
            <div class="cfw-field">
              <label for="gmGroupAnn">{{ i18nT('group.announcement') }}（{{ tr('最多 300 字', 'max 300 chars') }}）</label>
              <textarea id="gmGroupAnn" v-model="gmAnnDraft" rows="2" maxlength="300" :placeholder="tr('写一句群公告…', 'Write a group announcement…')"></textarea>
            </div>
            <div class="cfw-field">
              <label for="gmGroupWelcome">{{ i18nT('group.welcomeLabel') }}（{{ tr('可选，最多 300 字', 'optional, max 300 chars') }}）</label>
              <textarea id="gmGroupWelcome" v-model="gmWelcomeDraft" rows="2" maxlength="300" :placeholder="i18nT('group.welcomePlaceholder')"></textarea>
            </div>
            <button class="cfw-btn primary full" type="submit" style="margin-bottom:12px">{{ tr('保存群资料并同步全群', i18nT('common.save')) }}</button>
          </form>
          <div v-else class="cfw-info-list" style="margin-bottom:12px">
            <div class="cfw-info-row"><span>{{ tr('群名称', 'Group Name') }}</span><span>{{ managedGroup.name }}</span></div>
            <div class="cfw-info-row"><span>{{ i18nT('group.announcement') }}</span><span>{{ managedGroup.announcement || tr('暂无群公告', 'None') }}</span></div>
            <div v-if="managedGroup.welcomeText" class="cfw-info-row"><span>{{ i18nT('group.welcomeLabel') }}</span><span>{{ managedGroup.welcomeText }}</span></div>
          </div>

          <!-- 邀请更多好友（群主/管理员） -->
          <div v-if="canManageTargetGroup && !managedGroup.disbanded && invitableGroupFriends.length" style="margin-bottom:14px">
            <div class="cfw-section-title" style="margin-top:0">
              <span>{{ i18nT('group.inviteMore') }}（{{ gmInviteFps.length }}）</span>
              <button class="cfw-btn primary sm" type="button" :disabled="!gmInviteFps.length" @click="submitGroupExtraInvites">{{ tr('发送邀请', 'Invite') }}</button>
            </div>
            <div class="cfw-inset-list" style="max-height:130px;overflow-y:auto">
              <label v-for="fr in invitableGroupFriends" :key="fr.fp" class="cfw-list-row" style="cursor:pointer;padding:8px 12px">
                <input type="checkbox" :value="fr.fp" v-model="gmInviteFps" style="width:17px;height:17px;accent-color:var(--tg-accent);flex:none" />
                <span class="cfw-ellipsis" style="font-size:13.5px;flex:1">{{ isLocal ? (fr.localNick || fr.name) : (fr.cloudNick || fr.name) }}</span>
                <small style="color:var(--tg-muted)">{{ fr.online ? i18nT('common.online') : i18nT('common.offline') }}</small>
              </label>
            </div>
          </div>

          <!-- 完整成员名册与角色管理 + 成员禁言 -->
          <div class="cfw-section-title" style="margin-top:4px">
            <span>{{ tr(`群成员名册（${managedGroupRoster.length} 人）`, `Members (${managedGroupRoster.length})`) }}</span>
            <span style="font-size:11.5px;font-weight:500">🛡️ {{ i18nT('group.roleAdmin') }} {{ managedAdminCount }}/3 · 🎙️ {{ i18nT('group.roleHost') }}</span>
          </div>
          <div class="cfw-inset-list" style="margin-bottom:14px">
            <div v-for="mem in managedGroupRoster" :key="mem.fp" class="cfw-gm-member-row">
              <div class="cfw-gm-member-top">
                <div class="cfw-row-main">
                  <div class="cfw-row-title-wrap">
                    <span class="cfw-row-title cfw-ellipsis" style="font-size:14px">
                      {{ mem.nick || mem.fp.slice(0, 10) }}{{ mem.isMe ? tr('（我）', ' (You)') : '' }}
                    </span>
                    <span class="cfw-role-pill" :class="'role-' + mem.role">{{ mem.roleLabel }}</span>
                    <span v-if="mem.muted" class="mute-pill" data-testid="member-muted-badge">
                      🔇 {{ i18nT('group.mutedBadge') }}<template v-if="mem.muteUntilLabel"> · {{ mem.muteUntilLabel }}</template>
                    </span>
                  </div>
                  <div class="cfw-row-sub" style="font-size:11.5px">
                    <span class="cfw-status-dot" :class="{ online: mem.online }" style="margin-right:4px"></span>
                    {{ mem.online ? i18nT('common.online') : i18nT('common.offline') }} · {{ mem.fp.slice(0, 11) }}…
                  </div>
                </div>
              </div>
              <div v-if="!managedGroup.disbanded && (mem.canToggleAdmin || mem.canToggleHost || mem.canStepDownHost || mem.canMute || mem.canKick)" class="cfw-gm-member-acts">
                <button
                  v-if="mem.canToggleAdmin"
                  class="cfw-btn sm"
                  type="button"
                  :disabled="mem.role !== 'admin' && managedAdminCount >= 3"
                  @click="toggleMemberAdmin(mem)"
                >{{ mem.role === 'admin' ? tr('撤管理员', 'Remove Admin') : (managedAdminCount >= 3 ? tr('管理员已满(3/3)', 'Max Admins (3/3)') : tr('设管理员', 'Make Admin')) }}</button>
                <button
                  v-if="mem.canToggleHost"
                  class="cfw-btn sm"
                  type="button"
                  @click="toggleMemberHost(mem)"
                >{{ mem.role === 'host' ? tr('撤主持人', 'Remove Host') : tr('设主持人', 'Make Host') }}</button>
                <button
                  v-if="mem.canStepDownHost"
                  class="cfw-btn sm"
                  type="button"
                  @click="stepDownSelfHost"
                >{{ i18nT('group.stepDownHost') }}</button>
                <template v-if="mem.canMute">
                  <button
                    v-if="mem.muted"
                    class="cfw-btn primary sm"
                    type="button"
                    data-action="unmute-member"
                    :data-fp="mem.fp"
                    @click="muteTargetMember(mem, null)"
                  >🔊 {{ i18nT('group.unmute') }}</button>
                  <template v-else>
                    <button class="cfw-btn sm" type="button" data-action="mute-member-10m" :data-fp="mem.fp" @click="muteTargetMember(mem, 600)">🔇 {{ tr('10分', '10m') }}</button>
                    <button class="cfw-btn sm" type="button" data-action="mute-member-1h" :data-fp="mem.fp" @click="muteTargetMember(mem, 3600)">🔇 {{ tr('1时', '1h') }}</button>
                    <button class="cfw-btn sm" type="button" data-action="mute-member-forever" :data-fp="mem.fp" @click="muteTargetMember(mem, 0)">🔇 {{ tr('永久', '∞') }}</button>
                  </template>
                </template>
                <button
                  v-if="mem.canKick"
                  class="cfw-btn danger sm"
                  type="button"
                  @click="kickTargetMember(mem)"
                >{{ i18nT('group.kick') }}</button>
              </div>
            </div>
          </div>

          <!-- 本群消息免打扰模式（本地设置：接收全部 / 仅@我 / 彻底静音） -->
          <section class="cfw-mute-mode-card" style="margin-bottom:12px" data-testid="gm-mute-mode-selector">
            <div class="cfw-mute-mode-head">
              <div class="cfw-mute-mode-title">
                <BellOff :size="16" style="color:var(--tg-accent-ink);flex:none" />
                <strong>{{ i18nT('group.notifyModeTitle') }}</strong>
              </div>
              <span class="cfw-pill-tag" :class="getFriendMuteMode(managedGroup) === 'all' ? '' : 'neutral'">
                {{ muteModeBadgeLabel(getFriendMuteMode(managedGroup)) }}
              </span>
            </div>
            <p class="cfw-mute-mode-help">{{ muteModeDescLabel(getFriendMuteMode(managedGroup)) }}</p>
            <div class="cfw-mute-mode-grid" role="radiogroup" :aria-label="i18nT('group.notifyModeTitle')">
              <button
                v-for="opt in groupMuteModeOptions"
                :key="opt.mode"
                class="cfw-mute-mode-btn"
                :class="{ active: getFriendMuteMode(managedGroup) === opt.mode }"
                type="button"
                role="radio"
                :aria-checked="getFriendMuteMode(managedGroup) === opt.mode"
                :data-gm-mute-mode="opt.mode"
                @click="selectGroupMuteMode(managedGroup.id, opt.mode)"
              >{{ opt.label }}</button>
            </div>
          </section>

          <!-- 本群定时自动销毁新消息（阅后即焚） -->
          <section class="cfw-burn-settings-card" style="margin-bottom:12px">
            <div class="cfw-burn-settings-head">
              <div class="cfw-burn-settings-title">
                <Flame :size="16" style="color:#dc2626;flex:none" />
                <strong>{{ tr('定时自动销毁新消息（阅后即焚）', 'Auto-Delete New Messages (Disappearing)') }}</strong>
              </div>
              <span class="cfw-pill-tag" :class="managedGroupBurnSec > 0 ? 'warn' : 'neutral'">
                {{ managedGroupBurnSec > 0 ? formatBurnLabel(managedGroupBurnSec) : tr('已关闭', 'Off') }}
              </span>
            </div>
            <p class="cfw-burn-settings-help">
              {{ tr('开启后，此后发出的新消息会在倒计时结束后自动在双端抹除；不会删除历史记录。', 'Once enabled, new messages sent afterward auto-erase on both sides after the timer expires; existing history is untouched.') }}
            </p>
            <div class="cfw-burn-preset-grid" role="radiogroup" :aria-label="tr('定时自动销毁新消息时长', 'Auto-delete timer duration')">
              <button
                v-for="opt in chatBurnPresetOptions"
                :key="opt.sec"
                class="cfw-burn-preset-btn"
                :class="{ active: managedGroupBurnSec === opt.sec }"
                type="button"
                role="radio"
                :aria-checked="managedGroupBurnSec === opt.sec"
                :data-burn-sec="opt.sec"
                @click="selectChatBurnSec(opt.sec, managedGroup.id)"
              >{{ opt.label }}</button>
            </div>
          </section>

          <!-- 群底部清理与销毁危险动作 -->
          <section class="cfw-chat-danger-card">
            <div class="cfw-chat-danger-head">
              <strong>{{ tr('清理记录 / 销毁或退出群聊', 'Clear History / Destroy or Leave Group') }}</strong>
              <p>{{ tr('立即抹除本机已有聊天记录，与上方「定时自动销毁新消息」互不影响。', 'Immediately removes local history — separate from the auto-delete timer above.') }}</p>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px">
              <button class="cfw-btn danger full" type="button" data-action="clear-chat-msgs" :data-chat-id="managedGroup.id" @click="clearMsgs(managedGroup.id)">
                <Trash2 :size="15" /> {{ tr('清空本机聊天记录', 'Clear Local Chat History') }}
              </button>
              <button class="cfw-btn danger-solid full" type="button" data-action="destroy-chat-session" :data-chat-id="managedGroup.id" @click="destroyChat(managedGroup.id)">
                <Trash2 :size="15" /> {{ tr('立即销毁本会话', 'Destroy This Chat Session') }}
              </button>
              <button v-if="isSelfManagedOwner && !managedGroup.disbanded" class="cfw-btn danger full" type="button" @click="onDisbandManagedGroup">
                <Trash2 :size="15" /> {{ i18nT('group.disband') }}
              </button>
              <button v-else class="cfw-btn danger full" type="button" @click="onLeaveManagedGroup">
                <Trash2 :size="15" /> {{ tr('退出并删除群聊', 'Leave & Delete Group') }}
              </button>
            </div>
          </section>
        </template>

        <!-- 10c. 群文件加密云盘弹窗（cloud-drive · AES-256-GCM 端侧加密） -->
        <template v-else-if="modal.type === 'cloud-drive'">
          <div class="cfw-sheet-head">
            <h3 class="cfw-ellipsis">☁️ {{ modal.payload?.title || '群加密云盘' }}</h3>
            <div style="display:flex;align-items:center;gap:4px">
              <button class="cfw-icon-btn" style="width:32px;height:32px" type="button" aria-label="刷新云盘" @click="loadDriveFiles">
                <RefreshCw :size="15" :class="{ 'cfw-spin': driveLoading }" />
              </button>
              <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
            </div>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted);line-height:1.5">
            所有文件均在上传前于本机完成 Web Crypto AES-256-GCM 加密，服务器仅存密文与摘要，绝不接触明文与密钥。
          </p>
          <button class="cfw-btn primary full" style="margin-bottom:12px" type="button" :disabled="driveUploading" @click="openDriveFilePicker">
            <Plus :size="16" /> {{ driveUploading ? '正在端侧加密并上传…' : '上传加密文件至云盘' }}
          </button>
          <div v-if="driveLoading" style="text-align:center;padding:18px;color:var(--tg-muted);font-size:13px">正在加载加密云盘文件…</div>
          <div v-else-if="driveFiles.length" class="cfw-inset-list">
            <div v-for="df in driveFiles" :key="df.id" class="cfw-gm-member-row">
              <div class="cfw-gm-member-top">
                <div class="cfw-row-main">
                  <div class="cfw-row-title-wrap">
                    <span class="cfw-row-title cfw-ellipsis" style="font-size:14px">{{ df.name || '未命名加密文件' }}</span>
                    <span v-if="df.hasLocalKey" class="cfw-pill-tag">本机有密钥</span>
                  </div>
                  <div class="cfw-row-sub" style="font-size:11.5px">
                    {{ formatBytes(df.size || df.cipherBytesLength || 0) }} · {{ seenText(df.uploadedAt || df.createdAt) }}
                  </div>
                </div>
              </div>
              <div class="cfw-gm-member-acts">
                <button class="cfw-btn primary sm" type="button" @click="onDownloadDriveItem(df)">
                  <Download :size="13" /> 解密下载
                </button>
                <button class="cfw-btn danger sm" type="button" @click="onDeleteDriveItem(df)">
                  <Trash2 :size="13" /> 删除
                </button>
              </div>
            </div>
          </div>
          <div v-else style="text-align:center;padding:22px 12px;color:var(--tg-muted);font-size:13px">
            当前云盘暂无文件，点击上方按钮端侧加密上传。
          </div>
        </template>

        <!-- 11. 本地密码迁移包（自动响应 payload.tab === 'import'） -->
        <template v-else-if="modal.type === 'local-backup'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('本地密码迁移包', i18nT('settings.backup')) }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted);line-height:1.55">
            {{ tr('本地密码绝不发往服务器。导出文件含 X25519 私钥、指纹与好友列表，可在 Windows 与 Android 之间离线互导。', 'Your local recovery password is never sent to any server. Export contains your encrypted X25519 keys & contacts for offline transfer between Windows and Android.') }}
          </p>
          <div class="cfw-segmented" style="margin-bottom:14px">
            <button class="cfw-seg-btn" :class="{ active: backupTab === 'export' }" type="button" data-action="backup-tab-export" @click="backupTab = 'export'">{{ i18nT('settings.backup') }}</button>
            <button class="cfw-seg-btn" :class="{ active: backupTab === 'import' }" type="button" data-action="backup-tab-import" @click="backupTab = 'import'">{{ i18nT('settings.restore') }}</button>
          </div>
          <form v-if="backupTab === 'export'" id="mobileBackupExportForm" @submit.prevent="onExportBackup">
            <div class="cfw-field">
              <label for="mobBackupExportPwd">{{ i18nT('term.recoveryKey') }}（{{ tr('至少 8 位', 'min 8 chars') }}）</label>
              <input id="mobBackupExportPwd" type="password" minlength="8" :placeholder="tr('输入本地密码', 'Enter recovery password')" required />
            </div>
            <div class="cfw-setting-row" style="margin-bottom:10px">
              <div class="cfw-row-main">
                <div class="cfw-row-title" style="font-size:13.5px">{{ tr('包含本机聊天记录、群聊名册与黑名单（完整迁移包 v2）', 'Include chat history, groups & blocklist (Full v2)') }}</div>
                <div class="cfw-row-sub" style="font-size:11.5px">{{ tr('大于 256KB 的图片/文件原图会被剥离以防爆内存，文本记录与群名册完整保留；关闭则导出精简 v1。', 'Raw media over 256KB is stripped to avoid memory spikes; text records and group roster are kept. Turn off for a compact v1.') }}</div>
              </div>
              <input type="checkbox" id="mobBackupIncludeHistory" class="cfw-check" checked />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">{{ i18nT('settings.backup') }}（.cfwbackup.json）</button>
          </form>
          <form v-else id="mobileBackupImportForm" @submit.prevent="onImportBackup">
            <div class="cfw-field">
              <label for="mobBackupImportFile">{{ tr('导入迁移包文件', 'Backup File') }}</label>
              <input id="mobBackupImportFile" type="file" accept=".json,.cfwbackup,application/json" required />
            </div>
            <div class="cfw-field">
              <label for="mobBackupImportPwd">{{ i18nT('term.recoveryKey') }}</label>
              <input id="mobBackupImportPwd" type="password" minlength="8" :placeholder="tr('输入本地密码', 'Enter recovery password')" required />
            </div>
            <button class="cfw-btn primary full" type="submit" style="padding:12px">{{ i18nT('settings.restore') }}</button>
            <p style="margin:8px 2px 0;font-size:11.5px;color:var(--tg-muted);line-height:1.5">
              {{ tr('兼容 v1 与 v2 迁移包；v2 会自动恢复本机聊天记录、群聊名册与黑名单。', 'Accepts v1 and v2 backups; v2 restores local chat history, group roster and blocklist automatically.') }}
            </p>
          </form>
        </template>

        <!-- 12. 多本地账户隔离 -->
        <template v-else-if="modal.type === 'account-switch'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('本机多账户隔离', i18nT('settings.account')) }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <div class="cfw-info-list" style="margin-bottom:12px">
            <div v-for="a in localAccounts" :key="a.id" class="cfw-info-row">
              <span style="color:var(--tg-ink)"><b>{{ a.nick || a.label || a.id }}</b><br /><small style="color:var(--tg-muted)">{{ a.fp || tr('尚未初始化密钥', 'Keys not initialized') }}</small></span>
              <span v-if="a.id === activeAccountId" class="cfw-pill-tag">{{ tr('当前', 'Active') }}</span>
              <button v-else class="cfw-btn sm" type="button" @click="switchLocalAcct(a.id)">{{ tr('切换', 'Switch') }}</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <button class="cfw-btn primary full" type="button" @click="createLocalAcct">{{ tr('新建本地独立账户', 'New Local Account') }}</button>
            <button class="cfw-btn danger full" type="button" @click="resetLocal">{{ tr('仅清除当前账户并重注册', 'Reset Current Local Account') }}</button>
          </div>
        </template>

        <!-- 12b. 本机黑名单管理（纯本地，绝不上云） -->
        <template v-else-if="modal.type === 'blocked-peers'">
          <div class="cfw-sheet-head">
            <h3>{{ tr('黑名单管理', 'Blocked List') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" :aria-label="i18nT('common.close')" @click="close"><X :size="18" /></button>
          </div>
          <p style="margin:0 0 12px;font-size:12.5px;color:var(--tg-muted)">{{ tr('拉黑只保存在本机，不会同步到任何云端工作区；对应联系人发来的消息、好友请求与来电都会被静默丢弃。', 'Blocking is stored only on this device and never synced to any cloud workspace; messages, friend requests and calls from the contact are silently dropped.') }}</p>
          <div v-if="blockedPeers.length" class="cfw-info-list" style="margin-bottom:12px">
            <div v-for="(b, i) in blockedPeers" :key="b.fp || b.cloudNick || i" class="cfw-info-row">
              <span style="color:var(--tg-ink);text-align:left;min-width:0">
                <b class="cfw-ellipsis">{{ b.cloudNick || b.name || tr('未知联系人', 'Unknown contact') }}</b>
                <br /><small style="color:var(--tg-muted);word-break:break-all">{{ b.fp || '—' }}</small>
              </span>
              <button class="cfw-btn sm" type="button" @click="unblockPeer(b)">{{ tr('解除拉黑', 'Unblock') }}</button>
            </div>
          </div>
          <div v-else style="text-align:center;padding:18px;color:var(--tg-muted);font-size:13px">{{ tr('黑名单为空', 'Blocked list is empty') }}</div>
        </template>

        <!-- 13. 设备管理（2+2） -->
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

        <!-- 14. 连接诊断（中文状态 + 解析联系人名称） -->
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
              <span style="text-align:left;color:var(--tg-ink)">
                <b>{{ p.name }}</b>
                <br /><small style="font-family:monospace;font-size:11px;color:var(--tg-muted)">{{ p.fp.slice(0, 14) }}…</small>
              </span>
              <span>{{ p.state }}</span>
            </div>
          </div>
          <div v-else style="text-align:center;padding:12px;color:var(--tg-muted);font-size:12.5px;margin-bottom:12px">还没有建立联系人连接</div>
          <button class="cfw-btn primary full" type="button" @click="resumeNet">重新连接</button>
        </template>

        <!-- 15. 分享二维码名片 / 服务器 / 群聊 -->
        <template v-else-if="modal.type === 'qr-share'">
          <div class="cfw-sheet-head">
            <h3>{{ uiLang === 'en' ? 'Share QR & Invite Link' : '分享二维码与邀请链接' }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-segmented" style="margin-bottom:12px">
            <button class="cfw-seg-btn" :class="{ active: qrShareMode === 'friend' }" type="button" data-qr-mode="friend" @click="qrShareMode = 'friend'">
              {{ uiLang === 'en' ? 'My Card' : '我的名片' }}
            </button>
            <button class="cfw-seg-btn" :class="{ active: qrShareMode === 'server' }" type="button" data-qr-mode="server" @click="qrShareMode = 'server'">
              {{ uiLang === 'en' ? 'Server' : '当前服务器' }}
            </button>
            <button class="cfw-seg-btn" :class="{ active: qrShareMode === 'group' }" type="button" data-qr-mode="group" @click="qrShareMode = 'group'">
              {{ uiLang === 'en' ? 'Group' : '当前群聊' }}
            </button>
          </div>

          <template v-if="qrShareData && qrShareData.ok">
            <div class="qr-card-stage">
              <!-- SVG 仅来自本机纯 JS CFWQrSvg.renderQrSvg，无任何外部或用户原始 HTML -->
              <div class="qr-svg-frame" v-html="qrShareData.svg"></div>
              <strong class="qr-card-title">{{ qrShareData.title }}</strong>
              <small v-if="qrShareData.subtitle" class="qr-card-sub cfw-ellipsis">{{ qrShareData.subtitle }}</small>
            </div>

            <div class="cfw-field" style="margin-top:12px;margin-bottom:10px">
              <label>cfw:// {{ uiLang === 'en' ? 'One-Tap Link' : '一键直达链接' }}</label>
              <input :value="qrShareData.uri" readonly @focus="$event.target.select()" />
            </div>

            <div style="display:flex;flex-direction:column;gap:8px">
              <button class="cfw-btn primary full" type="button" data-action="copy-qr-cfw" @click="copyQrText(qrShareData.uri)">
                <Copy :size="15" /> {{ i18nT('qr.copyLink') }}
              </button>
              <button v-if="qrShareData.webLink" class="cfw-btn full" type="button" data-action="copy-qr-web" @click="copyQrText(qrShareData.webLink)">
                <Globe :size="15" /> {{ uiLang === 'en' ? 'Copy Web Fallback Link' : '复制网页版回退链接' }}
              </button>
            </div>
          </template>
          <div v-else class="cfw-empty-state" style="padding:20px 10px">
            <p style="margin:0;color:var(--tg-muted);font-size:13.5px">{{ (qrShareData && qrShareData.error) || (uiLang === 'en' ? 'Unavailable in current workspace' : '当前工作区暂不可生成此二维码') }}</p>
          </div>
        </template>

        <!-- 16. 扫码 / 粘贴邀请链接导入 -->
        <template v-else-if="modal.type === 'qr-import'">
          <div class="cfw-sheet-head">
            <h3>{{ i18nT('qr.scanOrPaste') }}</h3>
            <button class="cfw-icon-btn" style="width:34px;height:34px" type="button" data-action="close-modal" aria-label="关闭" @click="close"><X :size="18" /></button>
          </div>

          <div class="cfw-field" style="margin-bottom:10px">
            <label for="qrImportTextarea">{{ uiLang === 'en' ? 'Paste cfw:// or #cfw= link' : '粘贴 cfw:// 邀请链接或网页分享链接' }}</label>
            <textarea
              id="qrImportTextarea"
              v-model="qrImportInput"
              rows="3"
              placeholder="cfw://join?server=https://... 或 cfw://friend?... 或 cfw://group?..."
            ></textarea>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
            <button class="cfw-btn primary" style="width:100%" type="button" data-action="start-qr-camera" :disabled="qrScanBusy" @click="startQrCamera">
              <Camera :size="15" /> {{ uiLang === 'en' ? 'Open Camera to Scan' : '打开摄像头实时扫码' }}
            </button>
            <button class="cfw-btn" style="width:100%" type="button" data-action="pick-qr-photo" :disabled="qrScanBusy" @click="openQrPhotoPicker">
              <ImagePlus :size="15" /> {{ qrScanBusy ? (uiLang === 'en' ? 'Scanning…' : '识别中…') : i18nT('qr.scanPhoto') }}
            </button>
          </div>

          <div v-if="qrCamActive" class="cfw-qr-cam-preview">
            <video ref="qrCamVideoRef" autoplay playsinline muted></video>
            <button class="cfw-qr-cam-close" type="button" :aria-label="i18nT('common.close')" @click="stopQrCamera"><X :size="16" /></button>
            <div class="cfw-qr-cam-hint">{{ uiLang === 'en' ? 'Align a cfw:// QR code in the frame' : '将 cfw:// 二维码对准取景框' }}</div>
          </div>

          <div v-if="qrScanMessage" class="cfw-gate-notice warn" style="margin-bottom:10px">
            <p>{{ qrScanMessage }}</p>
          </div>

          <div v-if="qrImportPreview" class="cfw-gate-card" style="margin-bottom:12px">
            <template v-if="qrImportPreview.ok">
              <div class="cfw-gate-title">
                <span>✅ {{ qrKindLabel(qrImportPreview.kind) }}</span>
                <span class="cfw-pill-tag">{{ qrImportPreview.kind }}</span>
              </div>
              <div style="font-size:12.5px;color:var(--tg-muted);line-height:1.55;word-break:break-all">
                <div v-if="qrImportPreview.server"><b>{{ uiLang === 'en' ? 'Server' : '服务器' }}：</b>{{ qrImportPreview.server }}</div>
                <div v-if="qrImportPreview.name"><b>{{ uiLang === 'en' ? 'Name' : '名称' }}：</b>{{ qrImportPreview.name }}</div>
                <div v-if="qrImportPreview.nick"><b>{{ uiLang === 'en' ? 'Nickname' : '昵称' }}：</b>{{ qrImportPreview.nick }}</div>
                <div v-if="qrImportPreview.gid"><b>{{ uiLang === 'en' ? 'Group ID' : '群标识' }}：</b>{{ qrImportPreview.gid }}</div>
                <div v-if="qrImportPreview.vc"><b>{{ uiLang === 'en' ? 'Code' : '验证码' }}：</b>{{ qrImportPreview.vc }}</div>
                <div v-if="qrImportPreview.invite"><b>{{ uiLang === 'en' ? 'Invite' : '邀请码' }}：</b>{{ qrImportPreview.invite }}</div>
              </div>
            </template>
            <div v-else style="font-size:12.5px;color:var(--tg-danger)">
              {{ qrImportPreview.error || i18nT('qr.invalidLink') }}
            </div>
          </div>

          <button
            class="cfw-btn primary full"
            type="button"
            data-action="apply-qr-import"
            :disabled="!qrImportPreview || !qrImportPreview.ok"
            @click="applyQrImportNow"
          >
            {{ uiLang === 'en' ? 'Apply Now' : '立即执行' }}
          </button>
        </template>
      </div>
    </Transition>
  </div>

  <!-- 应用内非阻塞 Confirm / Prompt 轻弹窗（叠加在常规弹窗之上，不破坏底层状态） -->
  <Transition name="sheet">
    <div v-if="uiStore.dialog" class="cfw-backdrop" style="z-index:12800" @click.self="cancelDialog">
      <div class="cfw-sheet cfw-dialog-sheet" role="alertdialog" aria-modal="true">
        <div class="cfw-sheet-handle"></div>
        <div class="cfw-sheet-head" style="margin-bottom:8px">
          <h3>{{ uiStore.dialog.title }}</h3>
          <button class="cfw-icon-btn" style="width:32px;height:32px" type="button" data-action="dialog-cancel" aria-label="取消" @click="cancelDialog">
            <X :size="17" />
          </button>
        </div>
        <p v-if="uiStore.dialog.message" style="margin:0 0 14px;font-size:14px;color:var(--tg-muted);line-height:1.55">
          {{ uiStore.dialog.message }}
        </p>
        <form @submit.prevent="confirmDialog">
          <div v-if="uiStore.dialog.kind === 'prompt'" class="cfw-field" style="margin-bottom:14px">
            <input
              id="cfwDialogInput"
              ref="dialogInputEl"
              v-model="dialogInputVal"
              :placeholder="uiStore.dialog.placeholder"
              autocomplete="off"
            />
          </div>
          <div style="display:flex;gap:8px">
            <button class="cfw-btn" style="flex:1" type="button" data-action="dialog-cancel" @click="cancelDialog">
              {{ uiStore.dialog.cancelText }}
            </button>
            <button
              class="cfw-btn"
              :class="uiStore.dialog.danger ? 'danger' : 'primary'"
              style="flex:1.3"
              type="submit"
              data-action="dialog-confirm"
            >
              {{ uiStore.dialog.confirmText }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Transition>

  <!-- 持久化顶层文件选择器（常驻根部，独立于 v-if="modal" 与 v-for，避免 Vue3 ref 数组崩溃及跨弹窗生命周期销毁） -->
  <input ref="mobileWpInputRef" type="file" accept="image/*" style="display:none" @change="onMobileWallpaperPicked" />
  <input ref="mobileAvInputRef" type="file" accept="image/*" style="display:none" @change="onMobileAvatarPicked" />
  <input ref="driveFileInputRef" type="file" style="display:none" @change="onDriveFilePicked" />
  <input ref="qrScanInputRef" type="file" accept="image/*" style="display:none" @change="onQrImagePicked" />
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import {
  Activity, AlertTriangle, BatteryCharging, Ban, Bell, BellOff, Camera, Check, CheckCheck, CheckSquare, ChevronLeft, ChevronRight, Cloud, Copy, Download, ExternalLink, Eye, EyeOff, FileText, Flame, Folder, FolderInput,
  FolderOpen, FolderOutput, FolderPlus, Globe, HardDriveDownload, ImagePlus, Info, KeyRound, Lock, MessageCircle,
  Moon, Pencil, Pin, Plus, Puzzle, QrCode, Radio, RefreshCw, Reply, ScanLine, Search, Send, Server, Settings, Share2, Shield, ShieldCheck,
  Smartphone, Sparkles, Sun, Trash2, Undo2, User, UserPlus, Users, Volume2, X
} from 'lucide-vue-next';
import { CONTACT_ACTION_TIERS } from '../config/uiSchema';
import { avatarGradient, bumpUI, closeUiModal, eng, loadDevices, openUiModal, resolveUiDialog, tr, uiStore } from '../store';
import ContactDetailContent from './ContactDetailContent.vue';

const modal = computed(() => uiStore.modal);
const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const uiLang = computed(() => {
  void uiStore.tick;
  return state.value.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
});
function i18nT(key, params = {}) {
  return window.CFWi18n?.t ? window.CFWi18n.t(key, params, uiLang.value) : key;
}
function setLang(lang) {
  eng()?.setMobileLang?.(lang);
  bumpUI();
}
const isLocal = computed(() => state.value.activeWsId === 'local');
const detailBlacklist = computed(() => {
  void uiStore.tick;
  const u = detailServer.value?.url;
  return u ? eng()?.findMobileBlacklistedEntry?.(u) : null;
});
const singaporeApi = computed(() => eng()?.SINGAPORE_API || '');
const defaultApi = computed(() => eng()?.DEFAULT_API || '');
const joinedServers = computed(() => (state.value.servers || []).filter(s => s && s.code && s.cloudNick));
const curServerLabel = computed(() => eng()?.friendlyServerLabel(eng()?.getApi()) || '');
const searchMatches = computed(() => { void uiStore.tick; return state.value.searchMatches || []; });
const safeReactions = ['👍', '❤️', '😂', '😮', '🔥', '🎉'];
const settingsTab = ref('local');
const modsRefreshing = ref(false);
const activeCloudServer = computed(() => {
  void uiStore.tick;
  if (isLocal.value) return null;
  const wsId = String(state.value.activeWsId || '');
  const targetKey = wsId.startsWith('cloud:') ? wsId.slice(6) : normKey(eng()?.getApi?.() || '');
  const hit = joinedServers.value.find(s => normKey(s.url) === targetKey);
  if (hit) return hit;
  const wss = eng()?.ensureMobileWorkspaces?.() || {};
  const ws = wss[wsId];
  if (ws && ws.kind === 'cloud') {
    return {
      url: ws.serverUrl || eng()?.getApi?.() || '',
      cloudNick: ws.cloudNick || state.value.me?.name || '',
      code: ws.code || state.value.me?.code || '',
      credentialCode: ws.credentialCode || state.value.me?.credentialCode || '',
      bootstrapped: !!(ws.bootstrapped || state.value.me?.bootstrapped)
    };
  }
  return null;
});
const activeServerConnStatus = computed(() => {
  void uiStore.tick;
  if (isLocal.value) return { kind: 'is-local', chipClass: 'neutral', label: tr('纯本地', 'Local') };
  const net = window.MobileNet;
  const open = !!(net && (net.signalWs?.readyState === 1 || net.relayWs?.readyState === 1));
  if (open) return { kind: 'online', chipClass: 'ok', label: tr('已连接', 'Connected') };
  const connecting = !!(net && (net.signalWs?.readyState === 0 || net.relayWs?.readyState === 0));
  if (connecting) return { kind: 'connecting', chipClass: 'warn', label: tr('连接中', 'Connecting') };
  return { kind: 'offline', chipClass: 'warn', label: tr('未连接', 'Disconnected') };
});
const MOD_META_MAP = {
  'cloud-drive': { zh: '加密云盘', en: 'Encrypted Cloud Drive', zhDesc: '端侧 AES-256-GCM 加密文件存储', enDesc: 'Client-side AES-256-GCM encrypted file storage' },
  'offline-mailbox': { zh: '离线信箱与群账本', en: 'Offline Mailbox & Group Ledger', zhDesc: '密文离线投递与 24h 群账本同步', enDesc: 'Ciphertext offline delivery & 24h group sync' },
  'media-relay': { zh: '阅后即焚媒体中转', en: 'Disappearing Media Relay', zhDesc: '一次读取即销毁的加密音视频中转', enDesc: 'Burn-on-fetch encrypted media & TURN relay' },
  'ai-bot': { zh: 'AI 助手', en: 'AI Assistant', zhDesc: '显式 @bot 触发，内容将转发至模型服务', enDesc: 'Explicit @bot trigger; forwarded to model provider' },
  'quota-guard': { zh: '邀请码与配额准入', en: 'Invite Code & Quota Gate', zhDesc: '服务器注册邀请码与容量治理', enDesc: 'Server invite-only registration & quota guard' },
  'email-gate': { zh: '邮箱验证准入', en: 'Email Verification Gate', zhDesc: '仅存单向哈希的邮箱准入校验', enDesc: 'Hash-only email allowlist / OTP registration gate' },
  'web-app': { zh: '无痕网页版入口', en: 'Ephemeral Web App', zhDesc: '支持 /app 零落盘无痕浏览器访问', enDesc: 'Zero-storage browser access via /app' }
};
const activeServerMods = computed(() => {
  void uiStore.tick;
  if (isLocal.value) return [];
  const mf = state.value.modManifest;
  if (!mf || !Array.isArray(mf.enabledIds)) return [];
  const yellowSet = new Set(Array.isArray(mf.yellowPlugins) ? mf.yellowPlugins : []);
  const pluginMap = new Map((Array.isArray(mf.plugins) ? mf.plugins : []).map(p => [p?.id, p]));
  return mf.enabledIds.map(id => {
    const meta = MOD_META_MAP[id];
    const raw = pluginMap.get(id);
    return {
      id,
      label: meta ? tr(meta.zh, meta.en) : (raw?.name || id),
      desc: meta ? tr(meta.zhDesc, meta.enDesc) : (raw?.description || tr('服务器扩展插件', 'Server extension mod')),
      yellow: yellowSet.has(id)
    };
  });
});
const activeServerHalfTierNotice = computed(() => {
  void uiStore.tick;
  if (isLocal.value) return false;
  const h = state.value.halfTierNotice || state.value.modManifest?.halfTierNotice;
  return !!(h && h.hasYellowMods);
});
async function refreshCurServerMods() {
  if (isLocal.value || modsRefreshing.value) return;
  modsRefreshing.value = true;
  try {
    await eng()?.refreshMobileModManifest?.('', true);
  } finally {
    modsRefreshing.value = false;
    bumpUI();
  }
}
function switchToLocalMode() {
  close();
  eng()?.switchMobileWorkspace?.('local');
}

const chatBurnPresetOptions = computed(() => {
  void uiStore.tick;
  return [
    { sec: 0, label: tr('关闭', 'Off') },
    { sec: 10, label: tr('10秒', '10s') },
    { sec: 60, label: tr('1分钟', '1m') },
    { sec: 300, label: tr('5分钟', '5m') },
    { sec: 3600, label: tr('1小时', '1h') },
    { sec: 86400, label: tr('24小时', '24h') }
  ];
});
function formatBurnLabel(sec) {
  const n = Number(sec) || 0;
  if (n <= 0) return tr('关闭', 'Off');
  if (n >= 86400) return tr(`${Math.round(n / 86400) * 24}小时`, `${Math.round(n / 86400) * 24}h`);
  if (n >= 3600) return tr(`${Math.round(n / 3600)}小时`, `${Math.round(n / 3600)}h`);
  if (n >= 60) return tr(`${Math.round(n / 60)}分钟`, `${Math.round(n / 60)}m`);
  return tr(`${n}秒`, `${n}s`);
}
const activeChatDisplayName = computed(() => {
  const f = activeChatFriend.value;
  if (!f) return '';
  return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name);
});
const activeChatBurnSec = computed(() => {
  void uiStore.tick;
  const fid = activeChatFriend.value?.id;
  const sess = fid ? state.value.sessions?.[fid] : null;
  if (sess && sess.burnSec !== undefined && sess.burnSec !== null) return Number(sess.burnSec) || 0;
  return Number(state.value.composerBurnSec) || 0;
});
const managedGroupBurnSec = computed(() => {
  void uiStore.tick;
  const fid = managedGroup.value?.id;
  const sess = fid ? state.value.sessions?.[fid] : null;
  if (sess && sess.burnSec !== undefined && sess.burnSec !== null) return Number(sess.burnSec) || 0;
  return Number(state.value.composerBurnSec) || 0;
});
function selectChatBurnSec(sec, chatId) {
  eng()?.setComposerBurnSec?.(sec, chatId || state.value.chatId);
  const n = Number(sec) || 0;
  eng()?.showToast?.(
    n > 0
      ? tr(`已开启定时自动销毁：新消息将在 ${formatBurnLabel(n)} 后双端抹除`, `Auto-delete set to ${formatBurnLabel(n)} for new messages`)
      : tr('已关闭定时自动销毁新消息', 'Auto-delete new messages turned off')
  );
  bumpUI();
}
function destroyChat(id) {
  eng()?.destroyChatSession?.(id);
}

const contactOverflowLabels = computed(() => {
  const ov = CONTACT_ACTION_TIERS.overflow || [];
  const dg = CONTACT_ACTION_TIERS.danger || [];
  const refresh = ov.find(x => x.id === 'refresh-route');
  return {
    files: ov.find(x => x.id === 'files')?.label || '会话文件',
    refreshLocal: refresh?.label || '重连 P2P',
    refreshCloud: refresh?.cloudLabel || '刷新路由',
    remove: dg.find(x => x.id === 'remove')?.label || '移除联系人'
  };
});

const lbScale = ref(1);
const lbPanX = ref(0);
const lbPanY = ref(0);
const lbSwipeY = ref(0);
const lbDragging = ref(false);
let lbMode = '';
let lbStartX = 0, lbStartY = 0;
let lbPanStartX = 0, lbPanStartY = 0;
let lbPinchDist = 1, lbPinchScale = 1;
let lbMoved = false, lbGestured = false;
let lbLastTapAt = 0, lbLastTapX = 0, lbLastTapY = 0, lbLastTouchAt = 0;

function resetLightboxGesture() {
  lbScale.value = 1;
  lbPanX.value = 0;
  lbPanY.value = 0;
  lbSwipeY.value = 0;
  lbDragging.value = false;
  lbMode = '';
  lbMoved = false;
  lbGestured = false;
  lbLastTapAt = 0;
}
watch(() => uiStore.lightboxSrc, () => { resetLightboxGesture(); });

const lightboxBackdropStyle = computed(() => {
  const alpha = Math.max(0.24, 0.94 - (Math.max(0, lbSwipeY.value) / 340) * 0.7);
  return { background: `rgba(8, 14, 24, ${alpha.toFixed(3)})` };
});
const lightboxImgStyle = computed(() => ({
  transform: `translate3d(${lbPanX.value}px, ${lbPanY.value + lbSwipeY.value}px, 0) scale(${lbScale.value})`,
  transition: lbDragging.value ? 'none' : 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)',
  cursor: lbScale.value > 1 ? 'grab' : 'zoom-in'
}));

function toggleLightboxZoom() {
  if (lbScale.value > 1.05) {
    lbScale.value = 1;
    lbPanX.value = 0;
    lbPanY.value = 0;
  } else {
    lbScale.value = 2.2;
    lbPanX.value = 0;
    lbPanY.value = 0;
  }
}
function onLbTouchStart(e) {
  if (e.target.closest('button')) return;
  if (e.touches.length === 2) {
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    lbMode = 'pinch';
    lbDragging.value = true;
    lbGestured = true;
    lbPinchDist = Math.hypot(dx, dy) || 1;
    lbPinchScale = lbScale.value;
    lbSwipeY.value = 0;
  } else if (e.touches.length === 1) {
    const t = e.touches[0];
    lbStartX = t.clientX;
    lbStartY = t.clientY;
    lbMoved = false;
    lbDragging.value = true;
    if (lbScale.value > 1.02) {
      lbMode = 'pan';
      lbPanStartX = lbPanX.value;
      lbPanStartY = lbPanY.value;
    } else {
      lbMode = 'swipe';
    }
  }
}
function onLbTouchMove(e) {
  if (e.target.closest('button')) return;
  if (lbMode === 'pinch' && e.touches.length === 2) {
    e.preventDefault();
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    const next = Math.max(1, Math.min(4, lbPinchScale * ((Math.hypot(dx, dy) || 1) / lbPinchDist)));
    lbScale.value = next;
    if (next <= 1.01) { lbPanX.value = 0; lbPanY.value = 0; }
  } else if (lbMode === 'pan' && e.touches.length === 1 && lbScale.value > 1.02) {
    e.preventDefault();
    const dx = e.touches[0].clientX - lbStartX;
    const dy = e.touches[0].clientY - lbStartY;
    if (Math.hypot(dx, dy) > 6) { lbMoved = true; lbGestured = true; }
    const maxX = (window.innerWidth * (lbScale.value - 1)) / 2 + 80;
    const maxY = (window.innerHeight * (lbScale.value - 1)) / 2 + 80;
    lbPanX.value = Math.max(-maxX, Math.min(maxX, lbPanStartX + dx));
    lbPanY.value = Math.max(-maxY, Math.min(maxY, lbPanStartY + dy));
  } else if (lbMode === 'swipe' && e.touches.length === 1 && lbScale.value <= 1.02) {
    const dx = e.touches[0].clientX - lbStartX;
    const dy = e.touches[0].clientY - lbStartY;
    if (Math.hypot(dx, dy) > 6) lbMoved = true;
    if (dy > 0 && Math.abs(dy) >= Math.abs(dx)) {
      e.preventDefault();
      lbGestured = true;
      lbSwipeY.value = dy;
    }
  }
}
function onLbTouchEnd(e) {
  if (e.touches && e.touches.length > 0) {
    if (e.touches.length === 1 && lbMode === 'pinch') {
      lbMode = lbScale.value > 1.02 ? 'pan' : '';
      lbStartX = e.touches[0].clientX;
      lbStartY = e.touches[0].clientY;
      lbPanStartX = lbPanX.value;
      lbPanStartY = lbPanY.value;
    }
    return;
  }
  lbDragging.value = false;
  if (lbMode === 'swipe') {
    if (lbSwipeY.value > 90) {
      lbSwipeY.value = 0;
      lbMode = '';
      lbLastTouchAt = Date.now();
      closeLightbox();
      return;
    }
    lbSwipeY.value = 0;
  }
  if (lbScale.value <= 1.03) {
    lbScale.value = 1;
    lbPanX.value = 0;
    lbPanY.value = 0;
  }
  if (!lbMoved && !lbGestured) {
    const now = Date.now();
    const t = e.changedTouches?.[0];
    const tapX = t ? t.clientX : lbStartX;
    const tapY = t ? t.clientY : lbStartY;
    if (now - lbLastTapAt < 280 && Math.hypot(tapX - lbLastTapX, tapY - lbLastTapY) < 32) {
      lbLastTapAt = 0;
      lbLastTouchAt = now;
      toggleLightboxZoom();
    } else {
      lbLastTapAt = now;
      lbLastTapX = tapX;
      lbLastTapY = tapY;
    }
  } else {
    lbLastTouchAt = Date.now();
  }
  lbMode = '';
  setTimeout(() => { lbGestured = false; }, 60);
}
function onLbBackdropClick(e) {
  if (lbGestured || Date.now() - lbLastTouchAt < 350) return;
  if (e.target.closest('img, button')) return;
  closeLightbox();
}
function onLbImgDblClick() {
  if (Date.now() - lbLastTouchAt < 400) return;
  toggleLightboxZoom();
}

const bootNick = ref('');
const bootVc = ref('');
const backupTab = ref('export');
const groupNameDraft = ref('');
const groupMemberIds = ref([]);
const groupInviteCode = ref('');
const spacePostDraft = ref('');
const spaceEditNick = ref('');
const spaceEditSign = ref('');
const revealCred = ref(false);

// Cloud Join 动态准入门控状态
const joinApiUrl = ref('');
const joinGates = ref(null);
const joinGatesLoading = ref(false);
const joinInviteCode = ref('');
const joinAccessSecret = ref('');
const joinScoreboardServers = ref([]);
const joinScoreboardLoading = ref(false);
const joinEmail = ref('');
const joinEmailOtp = ref('');
const joinEmailTicket = ref('');
const joinEmailBusy = ref(false);
const joinEmailStatus = ref('');
let joinGatesTimer = null;

// Group Governance 表单状态
const gmNameDraft = ref('');
const gmAnnDraft = ref('');
const gmWelcomeDraft = ref('');
const gmInviteFps = ref([]);

// Cloud Drive 状态
const driveFileInputRef = ref(null);
const driveFiles = ref([]);
const driveLoading = ref(false);
const driveUploading = ref(false);

// Step-2 UX: QR Share / QR Import / Prefilled Friend / Inline Msg Edit 状态
const qrShareMode = ref('friend');
const qrImportInput = ref('');
const qrScanInputRef = ref(null);
const qrScanBusy = ref(false);
const qrScanMessage = ref('');
const qrCamVideoRef = ref(null);
const qrCamStream = ref(null);
const qrCamActive = ref(false);
let qrCamRafId = null;
const privacyScreenOn = ref(!!(typeof eng()?.getMobilePrivacyScreenPref === 'function' && eng().getMobilePrivacyScreenPref()));
const notifyPrivacyModeOn = ref(typeof eng()?.getMobileNotifyPrivacyMode === 'function' ? !!eng().getMobileNotifyPrivacyMode() : true);
const keepAliveMode = ref(eng()?.getMobileKeepAliveMode?.() || 'balanced');
const appLockMode = ref(eng()?.getMobileAppLockMode?.() || 'off');
const friendVcDraft = ref('');
const prefillFriendBusy = ref(false);
const msgEditingMode = ref(false);
const msgEditDraft = ref('');
const msgEditInputEl = ref(null);
const onboardStep = ref(1);

const nativeBridge = computed(() => window.CfwNative || window.CFWNative || null);
const supportsPrivacyScreen = computed(() => !!(nativeBridge.value && typeof nativeBridge.value.setPrivacyScreen === 'function'));
const supportsNotifyPrivacyMode = computed(() => !!(nativeBridge.value && typeof nativeBridge.value.setNotifyPrivacyMode === 'function'));
const supportsKeepAliveMode = computed(() => !!(nativeBridge.value && typeof nativeBridge.value.setKeepAliveMode === 'function'));
const supportsAppLock = computed(() => !!(nativeBridge.value && typeof nativeBridge.value.setAppLockMode === 'function'));
const supportsUnifiedPush = computed(() => !!(nativeBridge.value && typeof nativeBridge.value.setUnifiedPushEnabled === 'function'));
const unifiedPushStatus = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileUnifiedPushStatus?.() || {
    supported: false, enabled: false, distributor: '', distributors: [], endpoint: '', hasEndpoint: false, error: ''
  };
});
const appLockOptions = computed(() => {
  void uiStore.tick;
  return [
    { key: 'off', label: tr('关闭', 'Off') },
    { key: 'immediate', label: tr('立即', 'Immediate') },
    { key: '1m', label: tr('1 分钟', '1 min') },
    { key: '5m', label: tr('5 分钟', '5 min') }
  ];
});
const blockedPeers = computed(() => { void uiStore.tick; return eng()?.getMobileBlockedPeers?.() || []; });

const batchSelectedCount = computed(() => {
  void uiStore.tick;
  return Array.isArray(state.value.batchSelectedMids) ? state.value.batchSelectedMids.length : 0;
});
const batchForwardTargets = computed(() => {
  void uiStore.tick;
  return (state.value.friends || []).filter(f => f && !f.removedByPeer);
});
const shareTargetQuery = ref('');
const shareSubmitting = ref(false);
const pendingShareData = computed(() => {
  void uiStore.tick;
  if (modal.value?.type !== 'share-target') return null;
  return modal.value?.payload?.share || state.value.pendingShare || null;
});
const pendingShareFiles = computed(() => Array.isArray(pendingShareData.value?.files) ? pendingShareData.value.files : []);
const filteredShareTargets = computed(() => {
  const q = shareTargetQuery.value.trim().toLowerCase();
  const list = batchForwardTargets.value;
  if (!q) return list;
  return list.filter(f => {
    const label = String((isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.name)) || '').toLowerCase();
    return label.includes(q);
  });
});

const qrShareData = computed(() => {
  void uiStore.tick;
  if (modal.value?.type !== 'qr-share') return null;
  const opts = {};
  if (modal.value?.payload?.server) opts.server = modal.value.payload.server;
  if (modal.value?.payload?.gid) opts.gid = modal.value.payload.gid;
  return eng()?.buildShareQr?.(qrShareMode.value, opts) || null;
});

const qrImportPreview = computed(() => {
  const raw = String(qrImportInput.value || '').trim();
  if (!raw) return null;
  if (window.CFWInviteLink && typeof window.CFWInviteLink.parseInviteLink === 'function') {
    return window.CFWInviteLink.parseInviteLink(raw);
  }
  return { ok: false, error: i18nT('qr.invalidLink') };
});

const dialogInputEl = ref(null);
const dialogInputVal = ref('');
watch(() => uiStore.dialog, (d) => {
  if (!d) return;
  dialogInputVal.value = d.defaultValue || '';
  if (d.kind === 'prompt') nextTick(() => { dialogInputEl.value?.focus(); dialogInputEl.value?.select?.(); });
});

const groupCandidates = computed(() => (state.value.friends || []).filter(f => f && !f.group && f.real && f.fp));

watch(() => modal.value, (m) => {
  const t = m?.type;
  revealCred.value = false;
  if (t === 'settings') {
    const reqTab = m?.payload?.tab;
    settingsTab.value = (reqTab === 'cloud' || reqTab === 'local') ? reqTab : 'local';
    if (!isLocal.value) {
      eng()?.refreshMobileModManifest?.('', false)?.catch?.(() => {});
    }
  } else if (t === 'bootstrap') {
    const wss = eng()?.ensureMobileWorkspaces();
    const cur = wss?.[state.value.activeWsId];
    bootNick.value = (cur && cur.kind === 'cloud' && cur.cloudNick) || '';
    bootVc.value = state.value.me?.vc || '';
  } else if (t === 'local-backup') {
    backupTab.value = m?.payload?.tab === 'import' ? 'import' : 'export';
  } else if (t === 'create-group') {
    groupNameDraft.value = '';
    groupMemberIds.value = [];
  } else if (t === 'group-invite') {
    groupInviteCode.value = String(m?.payload?.vc || m?.payload?.group?.vc || state.value.pendingGroupInvite?.group?.vc || '');
  } else if (t === 'friend-request') {
    friendVcDraft.value = String(m?.payload?.prefillVc || '');
  } else if (t === 'msg-sheet') {
    msgEditingMode.value = false;
    msgEditDraft.value = '';
  } else if (t === 'qr-share') {
    const reqMode = String(m?.payload?.mode || 'friend');
    qrShareMode.value = (reqMode === 'server' || reqMode === 'group') ? reqMode : 'friend';
  } else if (t === 'qr-import') {
    qrImportInput.value = String(m?.payload?.prefillText || '');
    qrScanMessage.value = '';
  } else if (t === 'space-compose') {
    spacePostDraft.value = '';
  } else if (t === 'space-profile') {
    spaceEditNick.value = state.value.me?.name || '';
    spaceEditSign.value = state.value.me?.sign || '';
  } else if (t === 'cloud-join') {
    joinApiUrl.value = String(m?.payload?.prefillUrl || '');
    joinGates.value = null;
    joinInviteCode.value = String(m?.payload?.prefillInvite || '');
    joinAccessSecret.value = String(m?.payload?.prefillAccessSecret || '');
    joinScoreboardServers.value = [];
    joinScoreboardLoading.value = false;
    joinEmail.value = '';
    joinEmailOtp.value = '';
    joinEmailTicket.value = '';
    joinEmailStatus.value = '';
    if (/^https?:\/\//i.test(joinApiUrl.value.trim())) {
      inspectJoinServerGates(joinApiUrl.value.trim());
    }
  } else if (t === 'group-manage') {
    const g = (state.value.friends || []).find(f => f && f.group && (f.groupId === m?.payload?.gid || f.id === m?.payload?.gid));
    gmNameDraft.value = g?.name || '';
    gmAnnDraft.value = g?.announcement || '';
    gmWelcomeDraft.value = g?.welcomeText || '';
    gmInviteFps.value = [];
  } else if (t === 'cloud-drive') {
    loadDriveFiles();
  } else if (t === 'onboarding') {
    onboardStep.value = Math.max(1, Math.min(3, Number(m?.payload?.step) || 1));
  } else if (t === 'share-target') {
    shareTargetQuery.value = '';
    shareSubmitting.value = false;
  }
});

const detailServer = computed(() => {
  void uiStore.tick;
  if (modal.value?.type !== 'server-detail') return null;
  const targetUrl = modal.value?.payload?.url || '';
  const targetKey = normKey(targetUrl);
  const ws = eng()?.findMobileCloudWorkspace?.(modal.value?.payload?.wsId || targetUrl)
    || (eng()?.ensureMobileWorkspaces?.() || {})['cloud:' + targetKey];
  if (ws && ws.kind === 'cloud') {
    return {
      wsId: ws.id,
      url: ws.serverUrl,
      serverPubKey: ws.serverPubKey || '',
      serverFp: ws.serverFp || '',
      endpoints: Array.isArray(ws.endpoints) && ws.endpoints.length ? ws.endpoints : (ws.serverUrl ? [ws.serverUrl] : []),
      endpointStates: ws.endpointStates || {},
      cloudNick: ws.cloudNick,
      code: ws.code,
      credentialCode: ws.credentialCode,
      bootstrapped: !!ws.bootstrapped,
      accessMode: ws.accessMode || '',
      encryptedGate: !!ws.encryptedGate
    };
  }
  const hit = joinedServers.value.find(s => normKey(s.url) === targetKey);
  if (hit) return hit;
  return null;
});

const newEndpointInput = ref('');
const endpointBusy = ref(false);
const endpointFeedback = ref('');
const detailEndpoints = computed(() => {
  void uiStore.tick;
  const ds = detailServer.value;
  if (!ds) return [];
  const rawList = Array.isArray(ds.endpoints) && ds.endpoints.length ? ds.endpoints : (ds.url ? [ds.url] : []);
  const states = ds.endpointStates || {};
  const activeKey = normKey(ds.url || '');
  return rawList.map(u => {
    const url = typeof u === 'string' ? u : (u && u.url);
    const st = states[url] || {};
    return {
      url,
      active: normKey(url) === activeKey,
      status: st.status || 'unknown',
      failCount: Number(st.failCount) || 0,
      lastError: st.lastError || ''
    };
  }).filter(x => x.url);
});
const detailDeadEndpointCount = computed(() => detailEndpoints.value.filter(e => e.status === 'dead' || e.status === 'mismatch').length);

async function onAddDetailEndpoint() {
  const ds = detailServer.value;
  const nextUrl = newEndpointInput.value.trim();
  if (!ds || !nextUrl || endpointBusy.value) return;
  endpointBusy.value = true;
  endpointFeedback.value = '';
  try {
    const res = await eng()?.addOrSwitchMobileWorkspaceEndpoint?.(ds.wsId || ds.url, nextUrl, { makeActive: true });
    if (!res || !res.ok) {
      endpointFeedback.value = (res && res.error) || tr('添加入口失败', 'Failed to add entry');
      return;
    }
    newEndpointInput.value = '';
    if (modal.value && modal.value.payload) modal.value.payload.url = res.activeUrl || nextUrl;
    bumpUI();
  } finally {
    endpointBusy.value = false;
  }
}
async function onSwitchDetailEndpoint(targetUrl) {
  const ds = detailServer.value;
  if (!ds || !targetUrl || endpointBusy.value) return;
  endpointBusy.value = true;
  endpointFeedback.value = '';
  try {
    const res = await eng()?.switchMobileWorkspaceEndpoint?.(ds.wsId || ds.url, targetUrl);
    if (!res || !res.ok) {
      endpointFeedback.value = (res && res.error) || tr('切换入口失败', 'Failed to switch entry');
      return;
    }
    if (modal.value && modal.value.payload) modal.value.payload.url = res.activeUrl || targetUrl;
    bumpUI();
  } finally {
    endpointBusy.value = false;
  }
}
function onRemoveDetailEndpoint(targetUrl) {
  const ds = detailServer.value;
  if (!ds || !targetUrl) return;
  endpointFeedback.value = '';
  const res = eng()?.removeMobileWorkspaceEndpoint?.(ds.wsId || ds.url, targetUrl);
  if (!res || !res.ok) {
    endpointFeedback.value = (res && res.error) || tr('移除入口失败', 'Failed to remove entry');
    return;
  }
  if (modal.value && modal.value.payload && res.activeUrl) modal.value.payload.url = res.activeUrl;
  bumpUI();
}
function onPruneDeadEndpoints() {
  const ds = detailServer.value;
  if (!ds) return;
  eng()?.pruneMobileWorkspaceDeadEndpoints?.(ds.wsId || ds.url);
  bumpUI();
}

const localRealFriends = computed(() => (state.value.friends || []).filter(f => f && f.real));
const filteredLocalFriends = computed(() => {
  const q = uiStore.localSearchQuery.trim().toLowerCase();
  return q ? localRealFriends.value.filter(f => (f.localNick || f.name || '').toLowerCase().includes(q)) : localRealFriends.value;
});
const activeChatFriend = computed(() => (state.value.friends || []).find(f => f.id === state.value.chatId) || null);
// 会话设置副标题：群聊的 mode 已自带加密形态（如「主持人同步模式 · 端到端加密」），
// 不能再追加「端到端加密会话」造成重复；群聊英文同步给出对应文案。1v1 保留连接态 + 加密会话说明。
const activeChatSubtitle = computed(() => {
  const f = activeChatFriend.value;
  if (!f) return '';
  const e2e = tr('端到端加密会话', 'End-to-End Encrypted Chat');
  const mode = String(f.mode || '').trim();
  if (f.group) {
    if (/云端账本/.test(mode)) return tr('云端账本常驻 · 端到端加密', 'Cloud Ledger · E2E Encrypted');
    if (/主持人同步/.test(mode)) return tr('主持人同步模式 · 端到端加密', 'Host Sync · E2E Encrypted');
    return mode ? `${mode} · ${e2e}` : e2e;
  }
  // 1v1：mode 若已包含加密说明则不重复，否则按在线态拼接。
  if (mode && /(端到端加密|E2E)/i.test(mode)) return mode;
  const status = f.online ? (mode || i18nT('common.online')) : i18nT('common.offline');
  return `${status} · ${e2e}`;
});
const activeChatSession = computed(() => state.value.sessions[state.value.chatId] || null);
const moreContact = computed(() => {
  if (modal.value?.type !== 'contact-more') return null;
  const id = modal.value?.payload?.contactId;
  return (state.value.friends || []).find(f => f.id === id) || null;
});
const profileContact = computed(() => {
  if (modal.value?.type !== 'contact-profile') return null;
  const id = modal.value?.payload?.contactId;
  const hit = (state.value.friends || []).find(f => f.id === id) || null;
  return hit ? { ...hit } : null;
});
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
  return !!(m && m.who === 'me' && !m.recall && !m.burned && canCopySheetMsg.value && !m.img && !m.audio && !m.file);
});
const canRecallSheetMsg = computed(() => {
  const m = sheetMsg.value;
  if (!m || m.recall) return false;
  if (m.who === 'me') return true;
  const f = activeChatFriend.value;
  const GP = window.CFWGroupProtocol;
  return !!(f && f.group && GP && GP.canManageGroup(f, state.value.me?.fp));
});
const hasCloudDriveMod = computed(() => { void uiStore.tick; return !!eng()?.hasActiveMod?.('cloud-drive'); });

const managedGroup = computed(() => {
  void uiStore.tick;
  if (modal.value?.type !== 'group-manage') return null;
  const gid = modal.value?.payload?.gid || state.value.chatId;
  const hit = (state.value.friends || []).find(f => f && f.group && (f.groupId === gid || f.id === gid)) || null;
  return hit ? { ...hit } : null;
});
const managedGroupMeeting = computed(() => {
  void uiStore.tick;
  const g = managedGroup.value;
  if (!g) return { mode: 'quiet', canSend: false, onlineHosts: [], label: '' };
  return eng()?.getGroupMeetingState?.(g) || { mode: 'meeting', canSend: true, onlineHosts: [], label: '开会中' };
});
const managedSelfRole = computed(() => {
  const g = managedGroup.value;
  const GP = window.CFWGroupProtocol;
  if (!g || !GP) return g?.ownerFp === state.value.me?.fp ? 'owner' : 'member';
  return GP.getMemberRole(g, state.value.me?.fp) || 'member';
});
const isSelfManagedOwner = computed(() => managedSelfRole.value === 'owner');
const isSelfManagedHost = computed(() => ['owner', 'admin', 'host'].includes(managedSelfRole.value));
const canManageTargetGroup = computed(() => managedSelfRole.value === 'owner' || managedSelfRole.value === 'admin');
const managedSelfRoleLabel = computed(() => {
  if (managedSelfRole.value === 'owner') return i18nT('group.roleOwner');
  if (managedSelfRole.value === 'admin') return i18nT('group.roleAdmin');
  if (managedSelfRole.value === 'host') return i18nT('group.roleHost');
  return i18nT('group.roleMember');
});
const managedAdminCount = computed(() => Array.isArray(managedGroup.value?.admins) ? managedGroup.value.admins.length : 0);
const managedGroupRoster = computed(() => {
  void uiStore.tick;
  const g = managedGroup.value;
  if (!g || !g.roster) return [];
  const GP = window.CFWGroupProtocol;
  const myFp = state.value.me?.fp;
  const myRole = managedSelfRole.value;
  const onlineCodes = state.value.onlineRosterCodes || {};
  const roleOrder = { owner: 0, admin: 1, host: 2, member: 3 };
  return Object.values(g.roster)
    .filter(rec => rec && rec.fp)
    .map(rec => {
      const role = GP ? (GP.getMemberRole(g, rec.fp) || 'member') : (rec.fp === g.ownerFp ? 'owner' : 'member');
      const roleLabel = role === 'owner'
        ? `👑 ${i18nT('group.roleOwner')}`
        : role === 'admin'
          ? `🛡️ ${i18nT('group.roleAdmin')}`
          : role === 'host'
            ? `🎙️ ${i18nT('group.roleHost')}`
            : i18nT('group.roleMember');
      const isMe = rec.fp === myFp;
      const fHit = (state.value.friends || []).find(x => x && !x.group && x.fp === rec.fp);
      const online = isMe || !!(fHit && fHit.online) || !!(rec.code && onlineCodes[String(rec.code).trim()]);
      const muteState = GP && typeof GP.isMemberMuted === 'function' ? GP.isMemberMuted(g, rec.fp) : { muted: false, until: null, remainingSec: 0 };
      const muteUntilLabel = muteState.muted
        ? (muteState.until === 0 ? tr('永久', '∞') : new Date(muteState.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
        : '';
      const canMute = !isMe && (myRole === 'owner' || (myRole === 'admin' && role !== 'owner' && role !== 'admin'));
      return {
        fp: rec.fp,
        nick: rec.nick || (fHit && (isLocal.value ? (fHit.localNick || fHit.name) : (fHit.cloudNick || fHit.name))) || rec.fp.slice(0, 10),
        role,
        roleLabel,
        isMe,
        online,
        muted: !!muteState.muted,
        muteUntilLabel,
        canMute,
        canToggleAdmin: myRole === 'owner' && !isMe && role !== 'owner',
        canToggleHost: (myRole === 'owner' || myRole === 'admin') && !isMe && role !== 'owner' && role !== 'admin',
        canStepDownHost: isMe && role === 'host',
        canKick: !isMe && (myRole === 'owner' || (myRole === 'admin' && role !== 'owner' && role !== 'admin'))
      };
    })
    .sort((a, b) => (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9));
});
const invitableGroupFriends = computed(() => {
  const g = managedGroup.value;
  if (!g) return [];
  const roster = g.roster || {};
  return (state.value.friends || []).filter(f => f && !f.group && f.real && f.fp && !roster[f.fp]);
});
const moveTargetFile = computed(() => {
  if (!modal.value || modal.value.type !== 'move-file-folder') return null;
  const k = String(modal.value.payload?.fileKey || '');
  return (state.value.files || []).find(x => String(x.id) === k || String(x.fileId || '') === k) || null;
});
const fileMoreTarget = computed(() => {
  if (!modal.value || modal.value.type !== 'file-more') return null;
  const k = String(modal.value.payload?.fileKey || '');
  return (state.value.files || []).find(x => String(x.id) === k || String(x.fileId || '') === k) || null;
});
const wsScopedFiles = computed(() => {
  void uiStore.tick;
  return isLocal.value ? (state.value.files || []) : (state.value.files || []).filter(f => f.workspaceId === state.value.activeWsId);
});
const fileSessionFriends = computed(() => (state.value.friends || []).filter(f => state.value.sessions[f.id]));
const localAccounts = computed(() => eng()?.readAccountRegistry?.().accounts || []);
const activeAccountId = computed(() => eng()?.activeAccountId || 'default');

const diag = computed(() => {
  void uiStore.tick;
  const sock = s => {
    if (!s) return '未启动';
    const map = ['连接中 (CONNECTING)', '已连接 (OPEN)', '正在关闭 (CLOSING)', '已断开 (CLOSED)'];
    return map[s.readyState] || '未知';
  };
  const wss = eng()?.ensureMobileWorkspaces() || {};
  const allKnownFriends = [
    ...(state.value.friends || []),
    ...(wss.local?.friends || [])
  ];
  const nameOfFp = (fp) => {
    const f = allKnownFriends.find(x => x && x.fp === fp);
    if (!f) return '未知节点';
    return isLocal.value ? (f.localNick || f.name) : (f.cloudNick || f.localNick || f.name);
  };
  const peers = Object.entries(window.MobileNet?.peers || {}).map(([fp, p]) => ({
    fp,
    name: nameOfFp(fp),
    state: p.dc?.readyState === 'open' ? 'P2P 直连' : p.status === 'relay' ? '服务器中转' : (p.pc?.connectionState || p.status || '等待')
  }));
  const hasNative = !!(typeof window !== 'undefined' && window.CfwNative && typeof window.CfwNative.wsConnect === 'function');
  const online = hasNative
    ? !(window.MobileNet && window.MobileNet.network && window.MobileNet.network.online === false)
    : (typeof navigator === 'undefined' || navigator.onLine !== false);
  return {
    signal: sock(window.MobileNet?.signalWs),
    relay: sock(window.MobileNet?.relayWs),
    online,
    peers
  };
});

function close() { closeUiModal(); }
function closeLightbox() { uiStore.lightboxSrc = null; }
function saveLightbox() { eng()?.saveImageToGallery?.(uiStore.lightboxSrc); }
function seenText(ts) { return eng()?.deviceSeenText?.(ts) || '—'; }
function srvLabel(u) { return eng()?.friendlyServerLabel(u) || u; }
function normKey(u) { return eng()?.normServerKey(u) || u; }
function formatRoute(code) { return eng()?.displayRouteId?.(code) || code || ''; }
function isCurServer(u) { return state.value.activeWsId === 'cloud:' + normKey(u); }
function maskedCred(code) {
  const s = String(code || '');
  return s.length > 4 ? `${s.slice(0, 4)}-••••-••••` : '••••-••••-••••';
}
function setTheme(t) { eng()?.applyMobileTheme(t); bumpUI(); }

const mobileWpInputRef = ref(null);
const mobileAvInputRef = ref(null);
const mobileWallpaper = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileWallpaper?.() || { id: 'wave', hasCustom: false, dim: 22 };
});
const mobileCustomAvatar = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileWorkspaceAvatar?.() || '';
});
const localWsAvatar = computed(() => {
  void uiStore.tick;
  const wss = eng()?.ensureMobileWorkspaces?.();
  return wss?.local?.space?.avatarImg || (isLocal.value ? mobileCustomAvatar.value : '') || '';
});
const detailServerAvatar = computed(() => {
  void uiStore.tick;
  const srv = detailServer.value;
  if (!srv) return '';
  const wsId = 'cloud:' + normKey(srv.url);
  const wss = eng()?.ensureMobileWorkspaces?.() || {};
  return wss[wsId]?.space?.avatarImg || (state.value.activeWsId === wsId ? mobileCustomAvatar.value : '') || '';
});
function pickWallpaper(id) {
  eng()?.applyMobileWallpaper?.(id);
  bumpUI();
}
function onCustomWallpaperCardClick() {
  if (mobileWallpaper.value.hasCustom) {
    pickWallpaper('custom');
  } else {
    openMobileWallpaperPicker();
  }
}
function onMobileWpDim(val) {
  eng()?.setMobileWallpaperDim?.(val);
  bumpUI();
}
function openMobileWallpaperPicker() {
  const raw = mobileWpInputRef.value;
  const el = Array.isArray(raw) ? raw[0] : raw;
  if (el && typeof el.click === 'function') {
    el.value = '';
    el.click();
  }
}
function openMobileAvatarPicker() {
  const raw = mobileAvInputRef.value;
  const el = Array.isArray(raw) ? raw[0] : raw;
  if (el && typeof el.click === 'function') {
    el.value = '';
    el.click();
  }
}
function compressPickedImg(file, maxEdgeOrOpts = 1280, qualityArg = 0.8) {
  const opts = (maxEdgeOrOpts && typeof maxEdgeOrOpts === 'object')
    ? maxEdgeOrOpts
    : { maxEdge: Number(maxEdgeOrOpts) || 1280, square: false, quality: Number(qualityArg) || 0.8 };
  const maxEdge = opts.maxEdge || 1280;
  const square = !!opts.square;
  const quality = Number.isFinite(opts.quality) ? opts.quality : 0.8;

  const decodeAndCompress = (src, onDone) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => {
      try { onDone?.(); } catch (_) {}
      reject(new Error('图片格式不支持'));
    };
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width || 0;
        const h = img.naturalHeight || img.height || 0;
        if (!w || !h) {
          reject(new Error('图片尺寸无效'));
          return;
        }
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        if (!ctx) {
          reject(new Error('画布不可用'));
          return;
        }
        if (square) {
          const side = Math.min(w, h);
          const sx = Math.floor((w - side) / 2);
          const sy = Math.floor((h - side) / 2);
          const out = Math.max(1, Math.min(maxEdge, side));
          c.width = out;
          c.height = out;
          ctx.drawImage(img, sx, sy, side, side, 0, 0, out, out);
        } else {
          const scale = Math.min(1, maxEdge / Math.max(w, h));
          c.width = Math.max(1, Math.round(w * scale));
          c.height = Math.max(1, Math.round(h * scale));
          ctx.drawImage(img, 0, 0, c.width, c.height);
        }
        resolve(c.toDataURL('image/jpeg', quality));
      } catch (err) {
        reject(err);
      } finally {
        try { onDone?.(); } catch (_) {}
      }
    };
    img.src = src;
  });

  const viaFileReader = () => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      decodeAndCompress(String(reader.result || ''), null).then(resolve, reject);
    };
    reader.readAsDataURL(file);
  });

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    let objUrl = '';
    try {
      objUrl = URL.createObjectURL(file);
    } catch (_) {
      objUrl = '';
    }
    if (objUrl) {
      return decodeAndCompress(objUrl, () => {
        try { URL.revokeObjectURL(objUrl); } catch (_) {}
      }).catch(() => viaFileReader());
    }
  }
  return viaFileReader();
}
async function onMobileWallpaperPicked(ev) {
  const inputEl = ev?.target;
  const file = inputEl?.files?.[0];
  if (!file) {
    if (inputEl) inputEl.value = '';
    return;
  }
  try {
    let dataUrl = await compressPickedImg(file, { maxEdge: 1280, square: false, quality: 0.78 });
    let saved = eng()?.setMobileCustomWallpaper?.(dataUrl);
    if (saved === false) {
      dataUrl = await compressPickedImg(file, { maxEdge: 800, square: false, quality: 0.65 });
      saved = eng()?.setMobileCustomWallpaper?.(dataUrl);
    }
    if (saved === false) {
      eng()?.showToast?.('图片压缩后仍超出本机存储空间，请换一张较小的图片', true);
    }
    bumpUI();
  } catch (e) {
    eng()?.showToast?.('设置自定义背景失败，请确认所选文件为图片', true);
  } finally {
    if (inputEl) inputEl.value = '';
  }
}
function resetMobileWallpaper() {
  eng()?.clearMobileCustomWallpaper?.();
  bumpUI();
}
async function onMobileAvatarPicked(ev) {
  const inputEl = ev?.target;
  const file = inputEl?.files?.[0];
  if (!file) {
    if (inputEl) inputEl.value = '';
    return;
  }
  try {
    const dataUrl = await compressPickedImg(file, { maxEdge: 256, square: true, quality: 0.85 });
    const saved = eng()?.setMobileWorkspaceAvatar?.(dataUrl);
    if (saved === false) {
      eng()?.showToast?.('头像保存失败，请重试', true);
    }
    bumpUI();
  } catch (e) {
    eng()?.showToast?.('上传头像失败，请确认所选文件为图片', true);
  } finally {
    if (inputEl) inputEl.value = '';
  }
}
const MOBILE_AVATAR_PRESETS = [
  { id: 'whale', src: 'assets/av-whale.jpg', zh: '原版泡泡鲸', en: 'Classic Whale' },
  { id: 'hat', src: 'assets/av-hat.jpg', zh: '毛线帽鲸', en: 'Beanie Whale' },
  { id: 'kite', src: 'assets/av-kite.jpg', zh: '放风筝鲸', en: 'Kite Whale' },
  { id: 'scarf', src: 'assets/av-scarf.jpg', zh: '红围巾鲸', en: 'Scarf Whale' },
  { id: 'hp', src: 'assets/av-hp.jpg', zh: '耳机乐手鲸', en: 'Music Whale' },
  { id: 'sprout', src: 'assets/av-sprout.jpg', zh: '头顶小芽鲸', en: 'Sprout Whale' },
];
function pickMobilePresetAvatar(src) {
  eng()?.setMobileWorkspaceAvatar?.(src);
  bumpUI();
}
function resetMobileAvatar() {
  eng()?.clearMobileWorkspaceAvatar?.();
  bumpUI();
}

const notifyPrefs = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileNotifyPrefs?.() || { notifyEnabled: true, notifyPreview: true, notifySound: true, notifyVibrate: true, keepAliveEnabled: true, sendReadReceipts: true };
});
const androidStatus = computed(() => {
  void uiStore.tick;
  return eng()?.getAndroidSystemStatus?.() || null;
});
const oemBatteryHint = computed(() => {
  void uiStore.tick;
  const mfg = String(androidStatus.value?.manufacturer || '').toLowerCase();
  if (mfg.includes('vivo') || mfg.includes('iqoo')) return tr('vivo/OriginOS 建议同时在「厂商管理」允许后台高耗电', 'vivo/OriginOS: also allow high background power in OEM settings');
  if (mfg.includes('xiaomi') || mfg.includes('redmi') || mfg.includes('poco')) return tr('小米/澎湃 OS 建议在「厂商管理」开启自启动与无限制省电', 'Xiaomi/HyperOS: enable Autostart & No restrictions in OEM settings');
  if (mfg.includes('oppo') || mfg.includes('oneplus') || mfg.includes('realme')) return tr('ColorOS 建议在「厂商管理」允许完全后台行为与自启动', 'ColorOS: allow background activity & Autostart in OEM settings');
  if (mfg.includes('huawei') || mfg.includes('honor')) return tr('华为/荣耀建议在「厂商管理」设为手动并允许后台活动', 'Huawei/Honor: switch to Manual launch & allow background activity');
  if (mfg.includes('samsung')) return tr('三星 One UI 建议在「厂商管理」将应用移出深度休眠列表', 'Samsung One UI: remove app from Deep Sleeping Apps in OEM settings');
  return tr('全安卓通用：放行后可防止息屏休眠切断加密长连接', 'Prevents Doze mode from dropping your encrypted background connection');
});
function togglePref(key) {
  const cur = !!notifyPrefs.value[key];
  eng()?.setMobileNotifyPref?.(key, !cur);
  eng()?.syncMobileKeepAliveStatus?.();
  bumpUI();
}
function toggleBootAutoStart() {
  const next = !androidStatus.value?.bootAutoStart;
  window.CfwNative?.setBootAutoStartEnabled?.(next);
  bumpUI();
}
function toggleSoundAndVibrate() {
  const next = !(notifyPrefs.value.notifySound && notifyPrefs.value.notifyVibrate);
  eng()?.setMobileNotifyPref?.('notifySound', next);
  eng()?.setMobileNotifyPref?.('notifyVibrate', next);
  if (next) eng()?.mobileHaptic?.('send');
  bumpUI();
}
function requestNotifPerm() { window.CfwNative?.requestNotificationPermission?.(); }
function openNotifSettings() { window.CfwNative?.openNotificationSettings?.(); }
function requestBatteryWhitelist() { window.CfwNative?.requestIgnoreBatteryOptimizations?.(); }
function openBatteryDetails() { window.CfwNative?.openAppBatterySettings?.(); }
function openOemBgSettings() {
  if (typeof window.CfwNative?.openOemBackgroundSettings === 'function') window.CfwNative.openOemBackgroundSettings();
  else openBatteryDetails();
}
const callQualityPresets = computed(() => {
  void uiStore.tick;
  return [
    { key: 'sd', label: tr('省流 480p', 'SD 480p') },
    { key: 'hd', label: tr('高清 720p', 'HD 720p') },
    { key: 'fhd', label: tr('超清 1080p', 'FHD 1080p') },
    { key: 'hfr', label: tr('高帧 60fps', '60fps') }
  ];
});
const callVideoPreset = computed(() => {
  void uiStore.tick;
  return window.CFWCall?.getVideoPreset?.() || 'hd';
});
function setCallVideoPreset(k) {
  window.CFWCall?.setVideoPreset?.(k);
  const hit = callQualityPresets.value.find(x => x.key === k);
  eng()?.showToast?.(tr(`默认视频画质已设为：${hit ? hit.label : k}`, `Video quality set to: ${hit ? hit.label : k}`));
  bumpUI();
}

const wallQuery = ref('');
const wallLoading = ref(false);
watch(() => modal.value?.type, (t) => {
  if (t === 'cloud-join') {
    wallQuery.value = '';
    refreshTrustWall();
  }
});
const trustWall = computed(() => {
  void uiStore.tick;
  return eng()?.getMobileTrustWall?.() || { servers: [], blacklist: [] };
});
const filteredWallServers = computed(() => {
  const q = wallQuery.value.trim().toLowerCase();
  const list = trustWall.value.servers || [];
  if (!q) return list;
  return list.filter(s =>
    String(s.name || '').toLowerCase().includes(q)
    || String(s.nodeId || '').toLowerCase().includes(q)
    || String(s.endpoint || '').toLowerCase().includes(q)
    || (Array.isArray(s.modules) && s.modules.some(m => String(m).toLowerCase().includes(q)))
  );
});
async function refreshTrustWall() {
  wallLoading.value = true;
  try { await eng()?.fetchMobileTrustWall?.(); } finally { wallLoading.value = false; bumpUI(); }
}
function isServerBlocked(s) {
  return !!eng()?.findMobileBlacklistedEntry?.(s?.endpoint || '', s?.nodeId || '');
}
function trustStatusLabel(s) {
  if (!s) return '陌生未核验';
  if (s.status === 'high-risk' || isServerBlocked(s)) return '高危封锁';
  if (s.status === 'warning') return '预警降档';
  if (s.status === 'newborn') return '新生观察';
  if (s.status === 'verified') return '大服认证';
  return '陌生未核验';
}
function onWallQueryInput() {
  const q = wallQuery.value.trim();
  if (/^https?:\/\//i.test(q)) {
    const hit = (trustWall.value.servers || []).find(s => s && s.endpoint && eng()?.normServerKey(s.endpoint) === eng()?.normServerKey(q));
    if (!hit || hit.status === 'unverified') eng()?.reportMobileTrustSighting?.(q, 'search', hit?.nodeId || '');
  }
}
function selectWallServer(s) {
  if (!s || !s.endpoint) return;
  if (s.status === 'high-risk' || isServerBlocked(s)) {
    eng()?.showToast?.('该服务器已被大服联合网列入 30 天高危黑名单，禁止加入', true);
    return;
  }
  if (s.status === 'unverified' || !s.verifiedStructure) {
    eng()?.reportMobileTrustSighting?.(s.endpoint, 'search', s.nodeId || '');
  }
  fillPreset(s.endpoint);
}
async function reportWallServer(s) {
  const reason = await eng()?.askMobilePrompt?.('提交危险预警（仅触发降档复检，不会直接拉红）', '', { placeholder: '请简述异常原因（如响应异常、频繁断连）' });
  if (reason === null) return;
  await eng()?.submitMobileTrustWarning?.(s.nodeId, s.endpoint, reason || '用户提交危险预警');
  bumpUI();
}
function switchServerWs(u) { close(); eng()?.switchMobileWorkspace('cloud:' + normKey(u)); }
function openServerDetail(url, returnTo = 'settings') { eng()?.openServerDetail(url, returnTo); }
function onServerDetailBack() {
  const ret = modal.value?.payload?.returnTo;
  if (ret === 'settings') eng()?.openSettings('cloud');
  else if (ret === 'drawer') backToDrawer();
  else close();
}
function backToDrawer() {
  close();
  eng()?.openAccountDrawer();
}
function openCloudJoin(returnTo = null) { eng()?.openCloudJoin('', returnTo); }
function onCloudJoinBack() {
  const ret = modal.value?.payload?.returnTo;
  if (ret === 'settings') eng()?.openSettings('cloud');
  else if (ret === 'drawer') backToDrawer();
  else close();
}
function editProviderBootstrap(u) { eng()?.openCloudProviderBootstrap(u); }
function openProviderDevices(u) { eng()?.openCloudProviderDevices(u); }
function openProviderDiag(u) { eng()?.openCloudProviderDiagnostics(u); }
function removeProviderWs(u) { eng()?.removeMobileCloudWorkspace('cloud:' + normKey(u)); }
function fillPreset(u) {
  joinApiUrl.value = u || '';
  const inp = document.getElementById('apiInput');
  const nick = document.getElementById('cloudJoinNick');
  if (inp) inp.value = u;
  if (u && /^https?:\/\//i.test(u)) inspectJoinServerGates(u);
  if (nick) {
    nick.focus();
    setTimeout(() => nick.scrollIntoView({ block: 'center', behavior: 'smooth' }), 120);
  }
}
function onJoinApiInput() {
  clearTimeout(joinGatesTimer);
  joinEmailTicket.value = '';
  joinEmailStatus.value = '';
  const u = joinApiUrl.value.trim();
  if (!/^https?:\/\/[^/\s]+/i.test(u)) {
    joinGates.value = null;
    return;
  }
  joinGatesTimer = setTimeout(() => inspectJoinServerGates(u), 500);
}
async function loadJoinScoreboard(rawUrl) {
  const u = String(rawUrl || joinApiUrl.value || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) return;
  joinScoreboardLoading.value = true;
  try {
    const res = await eng()?.fetchServerScoreboard?.(u);
    joinScoreboardServers.value = (res && Array.isArray(res.servers)) ? res.servers : [];
    if (res && res.ok && joinGates.value && joinGates.value.coreMode !== 'shell' && joinScoreboardServers.value.length) {
      eng()?.showToast?.(`已拉取评分板（${joinScoreboardServers.value.length} 台服务器）`);
    }
  } catch {
    joinScoreboardServers.value = [];
  } finally {
    joinScoreboardLoading.value = false;
  }
}
function pickScoreboardServer(srv) {
  if (!srv || !srv.url) return;
  joinScoreboardServers.value = [];
  fillPreset(srv.url);
}
async function inspectJoinServerGates(rawUrl) {
  const u = String(rawUrl || joinApiUrl.value || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(u)) return;
  joinGatesLoading.value = true;
  joinScoreboardServers.value = [];
  try {
    const res = await eng()?.inspectServerGates?.(u);
    if (joinApiUrl.value.trim().replace(/\/+$/, '') === u) {
      joinGates.value = res || null;
      if (res && res.coreMode === 'shell') {
        loadJoinScoreboard(u);
      }
    }
  } catch {
    joinGates.value = null;
  } finally {
    joinGatesLoading.value = false;
  }
}
async function onRequestEmailOtp() {
  const u = joinApiUrl.value.trim().replace(/\/+$/, '');
  const email = joinEmail.value.trim();
  if (!u || !email) return;
  joinEmailBusy.value = true;
  joinEmailStatus.value = '';
  try {
    const gate = joinGates.value?.emailGate;
    if (gate && gate.requiresOtp) {
      const res = await eng()?.requestEmailGateOtp?.(u, email);
      if (res && res.ok) {
        joinEmailStatus.value = res.devOtp ? `验证码已发送（测试码：${res.devOtp}）` : '验证码已发送至邮箱，请查收并输入';
        eng()?.showToast?.('邮箱验证码已发送');
      } else {
        joinEmailStatus.value = (res && res.error) || '发送验证码失败';
        eng()?.showToast?.(joinEmailStatus.value, true);
      }
    } else {
      const res = await eng()?.checkEmailGateAllowlist?.(u, email);
      if (res && res.ok && (res.allowed !== false)) {
        if (res.regTicket || res.emailTicket) joinEmailTicket.value = String(res.regTicket || res.emailTicket);
        joinEmailStatus.value = '邮箱已通过白名单校验';
        eng()?.showToast?.('邮箱白名单校验通过');
      } else {
        joinEmailStatus.value = (res && res.error) || '该邮箱不在服务器白名单内';
        eng()?.showToast?.(joinEmailStatus.value, true);
      }
    }
  } finally {
    joinEmailBusy.value = false;
  }
}
async function onVerifyEmailOtp() {
  const u = joinApiUrl.value.trim().replace(/\/+$/, '');
  const email = joinEmail.value.trim();
  const otp = joinEmailOtp.value.trim();
  if (!u || !email || !otp) return;
  joinEmailBusy.value = true;
  try {
    const res = await eng()?.verifyEmailGateOtp?.(u, email, otp);
    const ticket = res && (res.regTicket || res.emailTicket || res.ticket);
    if (res && res.ok && ticket) {
      joinEmailTicket.value = String(ticket);
      joinEmailStatus.value = '';
      eng()?.showToast?.('邮箱准入验证成功');
    } else {
      joinEmailStatus.value = (res && res.error) || '验证码校验失败';
      eng()?.showToast?.(joinEmailStatus.value, true);
    }
  } finally {
    joinEmailBusy.value = false;
  }
}
function onJoinCloud(ev) {
  eng()?.joinMobileCloudServer(ev, {
    inviteCode: joinInviteCode.value.trim(),
    emailTicket: joinEmailTicket.value.trim(),
    accessSecret: joinAccessSecret.value.trim()
  });
}

// 群治理与成员角色方法
function openGroupManageFromInfo(g) {
  if (g) eng()?.openGroupManage?.(g.groupId || g.id);
}
function openGroupDriveFromInfo(g) {
  if (g) eng()?.openGroupCloudDrive?.(g.groupId || g.id);
}
function saveManagedGroupInfo() {
  const g = managedGroup.value;
  if (!g) return;
  eng()?.updateGroupInfo?.(g.groupId || g.id, { name: gmNameDraft.value, announcement: gmAnnDraft.value, welcomeText: gmWelcomeDraft.value });
  bumpUI();
}
function submitGroupExtraInvites() {
  const g = managedGroup.value;
  if (!g || !gmInviteFps.value.length) return;
  eng()?.inviteToExistingGroup?.(g.groupId || g.id, gmInviteFps.value);
  gmInviteFps.value = [];
  bumpUI();
}
function toggleMemberAdmin(mem) {
  const g = managedGroup.value;
  if (!g || !mem) return;
  eng()?.setGroupMemberRole?.(g.groupId || g.id, mem.fp, { admin: mem.role !== 'admin' });
  bumpUI();
}
function toggleMemberHost(mem) {
  const g = managedGroup.value;
  if (!g || !mem) return;
  eng()?.setGroupMemberRole?.(g.groupId || g.id, mem.fp, { host: mem.role !== 'host' });
  bumpUI();
}
function stepDownSelfHost() {
  const g = managedGroup.value;
  if (!g || !state.value.me?.fp) return;
  eng()?.setGroupMemberRole?.(g.groupId || g.id, state.value.me.fp, { host: false });
  bumpUI();
}
function muteTargetMember(mem, durationSec) {
  const g = managedGroup.value;
  if (!g || !mem) return;
  eng()?.setGroupMemberMute?.(g.groupId || g.id, mem.fp, durationSec);
  bumpUI();
}
function enterBatchFromSheet() {
  const m = sheetMsg.value;
  const idx = Number(modal.value?.payload?.idx);
  const key = (m && m.mid) ? String(m.mid) : ('idx:' + idx);
  eng()?.enterBatchMode?.(key);
  bumpUI();
}
async function submitBatchForward(targetChatId) {
  if (!targetChatId) return;
  await eng()?.batchMergeForward?.(targetChatId);
  bumpUI();
}
function cancelShareTarget() {
  shareSubmitting.value = false;
  eng()?.cancelPendingShare?.();
  bumpUI();
}
async function submitShareTarget(targetChatId, mode = 'send') {
  if (!targetChatId || shareSubmitting.value) return;
  shareSubmitting.value = true;
  try {
    await eng()?.submitPendingShareToTarget?.(targetChatId, { mode });
  } finally {
    shareSubmitting.value = false;
    bumpUI();
  }
}
const mediaPreviewSendOriginal = ref(false);
const mediaPreviewQueue = computed(() => {
  void uiStore.tick;
  const q = eng()?.getMobileMediaSendQueue?.();
  return q && Array.isArray(q.items) ? q : { items: [], sendOriginal: false };
});
const mediaPreviewHasImage = computed(() => mediaPreviewQueue.value.items.some(it => it && it.isImg));
watch(() => modal.value?.type, (t) => {
  if (t === 'media-send-preview') {
    mediaPreviewSendOriginal.value = Boolean(eng()?.getMobileMediaSendQueue?.()?.sendOriginal);
  }
});
function toggleMediaSendOriginal(val) {
  mediaPreviewSendOriginal.value = Boolean(val);
  eng()?.setMobileMediaSendOriginal?.(Boolean(val));
}
function removeMediaSendItem(id) {
  eng()?.removeMobileMediaSendItem?.(id);
  bumpUI();
}
function cancelMediaSendPreview() {
  eng()?.clearMobileMediaSendQueue?.();
  close();
}
async function confirmMediaSendPreview() {
  await eng()?.confirmMobileMediaSend?.();
  bumpUI();
}
function replayOnboarding() {
  eng()?.openOnboardingModal?.(true);
  bumpUI();
}
function finishOnboarding() {
  eng()?.completeOnboarding?.();
  bumpUI();
}

// ==================== 关于与双源安全更新 ====================
const appVersionInfo = computed(() => {
  void uiStore.tick;
  if (typeof eng()?.getAppVersionInfo === 'function') return eng().getAppVersionInfo();
  const v = window.CFWVersion || {};
  return {
    external: String(v.external || v.version || '0.20'),
    protocol: Number(v.protocol) || 2,
    versionCode: Number(v.versionCode) || 2000,
    isAndroidNative: !!(window.CfwNative && typeof window.CfwNative.downloadAndInstallApk === 'function'),
    repo: String(v.repo || 'leleou209/chat-for-world')
  };
});
const updateState = computed(() => {
  void uiStore.tick;
  const raw = state.value.updateState;
  return raw
    ? { ...raw }
    : { checking: false, result: null, progress: null, compatWarning: null, compatDismissed: false };
});
const updateResult = computed(() => updateState.value.result || null);
const updateProgress = computed(() => updateState.value.progress || null);
const hasUpdateBadge = computed(() => !!(updateResult.value?.hasUpdate || updateState.value.compatWarning));
const isUpdateBusy = computed(() => {
  const st = updateProgress.value?.stage;
  return st === 'downloading' || st === 'verifying';
});
const updateReleaseNotes = computed(() => {
  const notes = updateResult.value?.notes;
  if (!notes) return '';
  if (typeof notes === 'string') return notes.trim();
  const lang = uiLang.value === 'en' ? 'en' : 'zh-CN';
  return String(notes[lang] || notes['zh-CN'] || notes.en || '').trim();
});
const updateProgressLabel = computed(() => {
  const p = updateProgress.value;
  if (!p) return '';
  if (p.stage === 'downloading') return i18nT('update.downloading', { pct: p.pct || 0 });
  if (p.stage === 'verifying') return i18nT('update.verifying');
  if (p.stage === 'installing') return i18nT('update.readyInstall');
  if (p.stage === 'need_permission') return i18nT('update.installPermHint');
  if (p.stage === 'error') {
    const reason = p.message === 'sha256_mismatch'
      ? tr('SHA-256 校验不通过，已立即删除异常文件', 'SHA-256 mismatch; tampered file deleted')
      : (p.message || 'download_failed');
    return i18nT('update.checkFailed', { reason });
  }
  return '';
});
function openAboutUpdatesModal() {
  eng()?.openAboutUpdates?.('settings');
  bumpUI();
}
async function onCheckMobileUpdates() {
  await eng()?.checkMobileUpdates?.();
  bumpUI();
}
async function onStartUpdateInstall() {
  await eng()?.startMobileUpdateInstall?.();
  bumpUI();
}
function onOpenInstallPerm() {
  eng()?.openMobileInstallPermission?.();
}
function onOpenReleasePage(url) {
  eng()?.openExternalReleaseUrl?.(url);
}
async function kickTargetMember(mem) {
  const g = managedGroup.value;
  if (!g || !mem) return;
  const ok = await eng()?.askMobileConfirm?.(`确定将「${mem.nick}」移出群聊？`, { title: '移出群成员', confirmText: '移出', danger: true });
  if (!ok) return;
  await eng()?.kickGroupMember?.(g.groupId || g.id, mem.fp);
  bumpUI();
}
async function onDisbandManagedGroup() {
  const g = managedGroup.value;
  if (!g) return;
  await eng()?.disbandMobileGroup?.(g.groupId || g.id);
  bumpUI();
}
async function onLeaveManagedGroup() {
  const g = managedGroup.value;
  if (!g) return;
  await eng()?.removeMobileContact?.(g.id);
  close();
}
async function syncManagedGroupNow() {
  const g = managedGroup.value;
  if (!g) return;
  await eng()?.syncGroupLedgerNow?.(g.groupId || g.id);
  bumpUI();
}
function copyGroupVc(vc) {
  if (!vc) return;
  navigator.clipboard?.writeText?.(String(vc)).catch(() => {});
  eng()?.showToast?.('已复制入群验证码');
}

// 群加密云盘方法
function formatBytes(n) {
  const b = Number(n) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / (1024 * 1024)).toFixed(2) + ' MB';
}
async function loadDriveFiles() {
  const roomId = modal.value?.payload?.roomId || state.value.chatId || 'default';
  driveLoading.value = true;
  try {
    const res = await eng()?.listGroupDriveFiles?.(roomId);
    driveFiles.value = Array.isArray(res?.files) ? res.files : [];
  } finally {
    driveLoading.value = false;
  }
}
function openDriveFilePicker() {
  const el = driveFileInputRef.value;
  if (el && typeof el.click === 'function') {
    el.value = '';
    el.click();
  }
}
async function onDriveFilePicked(ev) {
  const inp = ev?.target;
  const file = inp?.files?.[0];
  if (inp) inp.value = '';
  if (!file) return;
  const roomId = modal.value?.payload?.roomId || state.value.chatId || 'default';
  driveUploading.value = true;
  try {
    const res = await eng()?.uploadGroupDriveFile?.(roomId, file);
    if (res && res.ok) await loadDriveFiles();
  } finally {
    driveUploading.value = false;
  }
}
async function onDownloadDriveItem(df) {
  if (!df || !df.id) return;
  await eng()?.downloadGroupDriveFile?.(df.id, '', df.iv || '', df.name || '');
}
async function onDeleteDriveItem(df) {
  if (!df || !df.id) return;
  const ok = await eng()?.askMobileConfirm?.(`确定从云盘删除加密文件「${df.name || df.id}」？`, { title: '删除云盘文件', confirmText: '删除', danger: true });
  if (!ok) return;
  const res = await eng()?.deleteGroupDriveFile?.(df.id);
  if (res && res.ok) await loadDriveFiles();
}
function openBackup(tab = 'export') { eng()?.openLocalBackup(tab); }
function openAcctSwitch() { eng()?.openAccountSwitch(); }
function openSettings(tab = null) { eng()?.openSettings(tab); }
function openAddContact() { eng()?.openAddContact(); }
function openBootstrap() { eng()?.openBootstrap(); }
function openSearch() { eng()?.openSearch(); }
function openCreateGroup() { eng()?.openCreateGroup(); }
function onCreateGroup() { eng()?.createMobileGroup(groupNameDraft.value, groupMemberIds.value); }
function onAcceptGroupInvite() { eng()?.acceptMobileGroupInvite(groupInviteCode.value); }
function dismissGroupInvite() { eng()?.dismissMobileGroupInvite(); }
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
function pickSpaceImg() { document.getElementById('mobileSpaceImgInput')?.click(); }
function clearSpaceImg() { eng().state.spaceDraftImg = null; bumpUI(); }
function publishSpacePost() {
  const ok = eng()?.publishSpacePost();
  if (ok !== false) {
    spacePostDraft.value = '';
    close();
  }
}
async function onSaveSpaceProfile() {
  const ok = await eng()?.saveSpace();
  if (ok !== false) close();
}
function copyPostText(txt) {
  if (txt) {
    navigator.clipboard?.writeText?.(String(txt)).catch(() => {});
    eng()?.showToast('已复制动态正文');
  }
  close();
}
async function deletePost(idx) {
  await eng()?.deleteSpacePost(idx);
  close();
}
function openContactFiles(id) {
  close();
  eng().state.fileFilter = id;
  eng()?.setPage('files');
}
function refreshContact(id) { close(); eng()?.refreshMobileContact(id); }
async function removeContact(id) {
  await eng()?.removeMobileContact(id);
  close();
}
function folderCount(fid) { return wsScopedFiles.value.filter(x => x.folderId === fid).length; }
function pickFileFilter(flt) { eng().state.fileFilter = flt; close(); bumpUI(); }
function createFolder() { eng()?.createMobileFolder(); }
function deleteFolder(id) { eng()?.deleteMobileFolder(id); }
function openMoveFolder(id) { eng()?.openMoveFileFolderModal(id); }
function canPullMoreFile(f) { return !f.data && !!f.fileId && (String(f.status || '').includes('等待下载') || String(f.status || '').includes('失败')); }
function hasFileTx(f) {
  if (!f.fileId) return false;
  const task = eng()?.mobileAttachmentTask?.(f.fileId);
  const rawTx = window.MobileNet?.attachmentTx?.[f.fileId];
  const tx = rawTx && !rawTx.cancelled && rawTx.state !== 'complete' && rawTx.state !== 'cancelled' ? rawTx : null;
  return !!(task || tx);
}
function hasFileChatSession(f) { return !!(f.session && state.value.sessions?.[f.session]); }
function downloadMoreFile(f) { close(); eng()?.downloadMobileFile(f.fileId || '', f.name); }
function pullMoreFile(fid) { close(); eng()?.pullAttachment(fid); }
function shareMoreFile(fid) { close(); eng()?.shareMobileAttachment(fid); }
function locateFileChat(sessionId) { close(); eng()?.openChatSession(sessionId); }
function cancelMoreFileTx(fid) { close(); eng()?.cancelMobileAttachment?.(fid); }

function reactMsg(idx, em) { eng()?.reactMsg(idx, em); }
function replyMsg(idx) { eng()?.replyMsg(idx); }
function copyMsg(idx) { eng()?.copyMsg(idx); }
function editMsg(idx) { eng()?.editMsg(idx); }
function startInlineMsgEdit() {
  const m = sheetMsg.value;
  if (!m || m.who !== 'me' || m.recall || m.burned) return;
  msgEditDraft.value = String(m.text || '');
  msgEditingMode.value = true;
  nextTick(() => {
    const el = msgEditInputEl.value;
    if (el) {
      el.focus();
      try { el.setSelectionRange(msgEditDraft.value.length, msgEditDraft.value.length); } catch {}
    }
  });
}
async function submitInlineMsgEdit() {
  const m = sheetMsg.value;
  const chatId = state.value.chatId;
  const clean = String(msgEditDraft.value || '').trim();
  if (!m || !chatId || !clean) return;
  if (m.mid && typeof eng()?.editMobileMessage === 'function') {
    await eng().editMobileMessage(chatId, m.mid, clean);
  }
  msgEditingMode.value = false;
  close();
}
function recallMsg(idx) { eng()?.recallMsg(idx); }

// Step-2 UX: QR Share / Import & Prefilled Friend Helpers
function openQrShare(mode = 'friend', opts = {}) {
  eng()?.openQrShareModal?.(mode, opts);
}
function openQrImport(prefill = '') {
  eng()?.openQrImportModal?.(prefill);
}
function copyQrText(text) {
  if (!text) return;
  navigator.clipboard?.writeText?.(String(text)).catch(() => {});
  eng()?.showToast?.(i18nT('qr.copied'));
}
function openQrPhotoPicker() {
  const el = qrScanInputRef.value;
  if (el && typeof el.click === 'function') {
    el.value = '';
    el.click();
  }
}
async function onQrImagePicked(ev) {
  const inp = ev?.target;
  const file = inp?.files?.[0];
  if (inp) inp.value = '';
  if (!file) return;
  qrScanBusy.value = true;
  qrScanMessage.value = '';
  try {
    const res = await eng()?.scanQrImageFile?.(file);
    if (res && res.ok && res.value) {
      qrImportInput.value = res.value;
      qrScanMessage.value = '';
    } else {
      qrScanMessage.value = (res && res.error) || i18nT('qr.scanUnsupported');
    }
  } finally {
    qrScanBusy.value = false;
  }
}
function qrKindLabel(kind) {
  if (kind === 'join') return uiLang.value === 'en' ? 'Join Cloud Server' : '加入云服务器';
  if (kind === 'friend') return uiLang.value === 'en' ? 'Add Friend' : '添加好友';
  if (kind === 'group') return uiLang.value === 'en' ? 'Join Encrypted Group' : '加入加密群聊';
  return kind || '';
}
function applyQrImportNow() {
  const raw = String(qrImportInput.value || '').trim();
  if (!raw) return;
  eng()?.parseAndApplyInviteLink?.(raw);
}
async function applyPrefilledFriendInvite() {
  const p = modal.value?.payload || {};
  const nick = String(p.prefillNick || '').trim();
  const vc = String(p.prefillVc || '').trim();
  const srv = String(p.prefillServer || '').trim();
  if (isLocal.value) {
    if (srv) {
      eng()?.openCloudJoin?.(srv, null);
    } else {
      openSettings();
    }
    return;
  }
  if (!nick) {
    openSearch();
    return;
  }
  prefillFriendBusy.value = true;
  try {
    const matches = await eng()?.searchServerData?.(nick);
    if (Array.isArray(matches) && matches.length) {
      const idx = p.prefillFp ? Math.max(0, matches.findIndex(m => m && m.fp === p.prefillFp)) : 0;
      eng()?.openFriendRequest?.(idx, { prefillVc: vc });
    } else {
      eng()?.showToast?.(uiLang.value === 'en' ? `No discoverable user "${nick}" on this server` : `当前服务器未找到公开名片「${nick}」`, true);
      openSearch();
    }
  } catch (err) {
    eng()?.showToast?.(err?.message || '查询好友失败', true);
  } finally {
    prefillFriendBusy.value = false;
  }
}
function peekChatContact(id) { openUiModal('contact-profile', { contactId: id, returnTo: 'chat-info' }); }
function backToChatInfo() { eng()?.openMobileChatInfoSheet(); }
function togglePin(id) { close(); eng()?.toggleMobilePin(id); }
function toggleChatMute(id) { close(); eng()?.toggleMobileMute?.(id); }
const groupMuteModeOptions = computed(() => {
  void uiStore.tick;
  return [
    { mode: 'all', label: `🔔 ${i18nT('group.notifyAll')}` },
    { mode: 'mentions_only', label: `🔕 ${i18nT('group.notifyMentionsOnly')}` },
    { mode: 'none', label: `🔇 ${i18nT('group.notifyNone')}` }
  ];
});
function getFriendMuteMode(f) {
  void uiStore.tick;
  if (!f) return 'all';
  if (typeof eng()?.getMobileFriendMuteMode === 'function') return eng().getMobileFriendMuteMode(f);
  if (f.group) {
    if (f.muteMode === 'all' || f.muteMode === 'mentions_only' || f.muteMode === 'none') return f.muteMode;
    return f.muted ? 'mentions_only' : 'all';
  }
  return f.muted ? 'none' : 'all';
}
function muteModeBadgeLabel(mode) {
  if (mode === 'mentions_only') return i18nT('group.notifyMentionsOnly');
  if (mode === 'none') return i18nT('group.notifyNone');
  return i18nT('group.notifyAll');
}
function muteModeDescLabel(mode) {
  if (mode === 'mentions_only') return i18nT('group.notifyMentionsOnlyDesc');
  if (mode === 'none') return i18nT('group.notifyNoneDesc');
  return i18nT('group.notifyAllDesc');
}
function selectGroupMuteMode(id, mode) {
  if (!id) return;
  eng()?.setMobileMuteMode?.(id, mode);
  bumpUI();
}
function isContactBlocked(f) { void uiStore.tick; return !!eng()?.isMobileBlockedContact?.(f); }
function toggleBlockActiveContact() {
  const f = activeChatFriend.value;
  if (!f) return;
  if (isContactBlocked(f)) eng()?.unblockMobilePeer?.(f.fp || f.cloudNick || f.name);
  else eng()?.blockMobilePeer?.(f);
  bumpUI();
}
function openBlockedPeers() { openUiModal('blocked-peers'); }
function unblockPeer(b) { eng()?.unblockMobilePeer?.(b.fp || b.cloudNick || b.name); bumpUI(); }
function togglePrivacyScreen() {
  privacyScreenOn.value = !privacyScreenOn.value;
  eng()?.setMobilePrivacyScreen?.(privacyScreenOn.value);
}
function toggleNotifyPrivacyMode() {
  notifyPrivacyModeOn.value = !notifyPrivacyModeOn.value;
  eng()?.setMobileNotifyPrivacyMode?.(notifyPrivacyModeOn.value);
  bumpUI();
}
function setKaMode(mode) {
  const next = mode === 'high' ? 'high' : 'balanced';
  const ok = eng()?.setMobileKeepAliveMode?.(next);
  if (ok === false) {
    // 原生拒绝（或桥不可用）时按本地缓存/原生实际档位回滚，避免 UI 与实际不一致。
    keepAliveMode.value = (eng()?.getMobileKeepAliveMode?.()) || 'balanced';
    eng()?.showToast?.(tr('保活模式切换失败，已恢复当前档位', 'Keep-alive mode switch failed; restored current mode'), true);
    bumpUI();
    return;
  }
  keepAliveMode.value = next;
  bumpUI();
}
function setAppLock(mode) {
  const ok = eng()?.setMobileAppLockMode?.(mode);
  if (ok === false) {
    appLockMode.value = eng()?.getMobileAppLockMode?.() || 'off';
    eng()?.showToast?.(tr('请先在系统设置中配置指纹、面容或锁屏密码', 'Please set a device screen lock or biometric in system settings first'), true);
    bumpUI();
    return;
  }
  appLockMode.value = eng()?.getMobileAppLockMode?.() || mode || 'off';
  bumpUI();
}
function toggleUnifiedPush() {
  const cur = !!unifiedPushStatus.value.enabled;
  const dist = unifiedPushStatus.value.distributor || unifiedPushStatus.value.distributors?.[0]?.pkg || '';
  const ok = eng()?.setMobileUnifiedPushEnabled?.(!cur, dist);
  if (!cur && ok === false) {
    eng()?.showToast?.(tr('未检测到 UnifiedPush 分发器（请先安装 ntfy 或 Sunup 等开源分发器）', 'No UnifiedPush distributor found (install ntfy or Sunup first)'), true);
  }
  bumpUI();
}
function selectUnifiedPushDistributor(pkg) {
  if (!pkg) return;
  if (unifiedPushStatus.value.enabled) {
    eng()?.setMobileUnifiedPushEnabled?.(true, pkg);
  }
  bumpUI();
}
async function startQrCamera() {
  if (qrCamActive.value) { stopQrCamera(); return; }
  qrScanMessage.value = '';
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
    qrScanMessage.value = tr('当前环境不支持摄像头访问，请改用相册选图', 'Camera access is unsupported here; pick an image instead');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    qrCamStream.value = stream;
    qrCamActive.value = true;
    await nextTick();
    const video = qrCamVideoRef.value;
    if (video) { video.srcObject = stream; try { await video.play(); } catch {} }
    let detector = null;
    try {
      if (typeof window !== 'undefined' && 'BarcodeDetector' in window) detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch { detector = null; }
    if (detector) {
      const tick = async () => {
        if (!qrCamActive.value) return;
        try {
          const codes = await detector.detect(video);
          const hit = (codes || []).map(c => c && c.rawValue).find(v => typeof v === 'string' && v.trim());
          if (hit) {
            const val = hit.trim();
            stopQrCamera();
            if (/^cfw:\/\//i.test(val) || val.includes('#cfw=')) {
              qrImportInput.value = val;
              qrScanMessage.value = '';
              nextTick(() => applyQrImportNow());
            } else {
              qrScanMessage.value = tr('识别到的不是 cfw:// 邀请码，请重试', 'That QR code is not a cfw:// invite link');
            }
            return;
          }
        } catch {}
        qrCamRafId = requestAnimationFrame(() => tick());
      };
      qrCamRafId = requestAnimationFrame(() => tick());
    } else {
      qrScanMessage.value = tr('当前环境不支持 BarcodeDetector，已保留相册选图入口', 'BarcodeDetector is unavailable; the photo picker remains available');
      stopQrCamera();
    }
  } catch {
    qrScanMessage.value = tr('无法打开摄像头（权限被拒或设备不可用）', 'Cannot open camera (permission denied or unavailable)');
    stopQrCamera();
  }
}
function stopQrCamera() {
  qrCamActive.value = false;
  if (qrCamRafId) { cancelAnimationFrame(qrCamRafId); qrCamRafId = null; }
  if (qrCamStream.value) {
    try { qrCamStream.value.getTracks().forEach(track => { try { track.stop(); } catch {} }); } catch {}
    qrCamStream.value = null;
  }
  const v = qrCamVideoRef.value;
  if (v) v.srcObject = null;
}
watch(() => modal.value, (m, prev) => {
  if (!m) stopQrCamera();
  if (prev?.type === 'share-target' && m?.type !== 'share-target' && !shareSubmitting.value && eng()?.state?.pendingShare) {
    eng()?.cancelPendingShare?.();
  }
});
onBeforeUnmount(() => stopQrCamera());
function clearMsgs(id) { eng()?.clearChatSession(id); }
function assignFolder(fileKey, folderId) { eng()?.assignFileFolder(fileKey, folderId); }
function createAndMove(fileKey) { eng()?.createFolderAndMove(fileKey); }
function copyCredValue(code) {
  if (code) {
    navigator.clipboard?.writeText?.(String(code)).catch(() => {});
    eng()?.showToast('已复制 12 位节点指纹凭证');
  }
}
function copyFp(fp) {
  if (!fp) return;
  navigator.clipboard?.writeText?.(String(fp)).catch(() => {});
  eng()?.showToast('已复制本地指纹');
}
function onExportBackup(ev) { eng()?.exportMobileLocalBackup(ev); }
function onImportBackup(ev) { eng()?.importMobileLocalBackup(ev); }
function switchLocalAcct(id) { eng()?.switchMobileAccount(id); }
function createLocalAcct() { eng()?.createMobileAccount(); }
async function resetLocal() {
  const ok = await eng()?.askMobileConfirm?.('确定清除当前本地账户的全部密钥、好友与聊天记录并重新注册？', { title: '清除本地账户', confirmText: '确认清除', danger: true });
  if (ok === false) return;
  eng()?.resetLocalData();
}
function renameDevice(id) { eng()?.renameMobileDevice(id).then(() => loadDevices()); }
function revokeDevice(id) { eng()?.revokeMobileDevice(id).then(() => loadDevices()); }
function refreshDevices() { loadDevices(); }
function resumeNet() {
  const e = eng();
  if (e && typeof e.reconnectMobileNetwork === 'function') e.reconnectMobileNetwork();
  else window.MobileNet?.resume?.();
  close();
  e?.showToast('已请求重新连接');
}

function cancelDialog() {
  if (!uiStore.dialog) return;
  resolveUiDialog(uiStore.dialog.kind === 'prompt' ? null : false);
}
function confirmDialog() {
  if (!uiStore.dialog) return;
  resolveUiDialog(uiStore.dialog.kind === 'prompt' ? dialogInputVal.value : true);
}
</script>
