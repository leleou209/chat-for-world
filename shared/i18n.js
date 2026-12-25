// chat for world · 双端共享纯 JS 中英双语国际化字典与轻量 DOM 绑定器
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWi18n) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；默认简体中文（通俗易懂术语），支持一键切换英文。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWi18n = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STORAGE_KEY = 'cfw_ui_lang';
  const SUPPORTED_LANGS = Object.freeze(['zh-CN', 'en']);

  const DICTIONARIES = Object.freeze({
    'zh-CN': Object.freeze({
      // Navigation
      'nav.chat': '聊天',
      'nav.contacts': '联系人',
      'nav.space': '空间',
      'nav.files': '文件',
      'nav.settings': '设置',

      // Plain-language terminology replacements
      'term.publicSearch': '公开可被搜索',
      'term.setPrivate': '设为私密',
      'term.accountAddr': '账号地址',
      'term.promoteLocal': '加为直连好友',
      'term.recoveryKey': '本地恢复密码',

      // Group Chat & Liangshan Meeting
      'group.meetingActive': '梁山会议进行中',
      'group.meetingQuiet': '当前无会议主持',
      'group.cloudLedger': '云端协作账本',
      'group.ledgerSynced': '群账本已同步',
      'group.roleOwner': '群主',
      'group.roleAdmin': '管理员',
      'group.roleHost': '会议主持',
      'group.roleMember': '成员',
      'group.manage': '群管理',
      'group.announcement': '群公告',
      'group.welcomeTitle': '入群欢迎提示',
      'group.welcomeLabel': '入群欢迎语',
      'group.welcomePlaceholder': '可选：新成员入群时展示的欢迎语（最多 300 字）…',
      'group.newAnnouncementBadge': '新公告',
      'group.ackAnnouncement': '我知道了',
      'group.acknowledged': '已读',
      'group.announcementHistory': '历史公告',
      'group.noAnnouncementHistory': '暂无历史公告',
      'group.expandAnnouncement': '展开公告与历史',
      'group.collapseAnnouncement': '收起公告',
      'group.inviteMore': '邀请更多人',
      'group.kick': '移出群聊',
      'group.disband': '解散群聊',
      'group.stepDownHost': '结束主持',
      'group.mentionAll': '所有人',
      'group.mentionAllHint': '通知全部群成员',
      'group.mentionBadge': '[有人@我]',
      'group.mentionJump': '@ 我',
      'group.mentionJumpTitle': '定位到未读 @我的消息',
      'group.notifyModeTitle': '群消息提醒',
      'group.notifyAll': '接收全部',
      'group.notifyAllDesc': '所有新消息均弹出通知并响铃',
      'group.notifyMentionsOnly': '免打扰（仅@我）',
      'group.notifyMentionsOnlyDesc': '普通消息静默不打扰，被 @我 或 @所有人 时仍穿透强提醒',
      'group.notifyNone': '彻底静音',
      'group.notifyNoneDesc': '屏蔽全部群消息通知，包括 @我 与 @所有人',

      // Mod Socket
      'mod.cloudDrive': '加密云盘',
      'mod.aiBot': 'AI 助手',
      'mod.aiBotWarning': '提示：发送给 AI 助手的内容将由当前服务器转发至模型服务，不适用端到端加密。',
      'mod.burnMedia': '阅后即焚媒体',
      'mod.offlineMailbox': '离线信箱',
      'mod.inviteCode': '邀请码准入',
      'mod.emailGate': '邮箱验证准入',
      'mod.halfTierCaution': '该服务器启用了扩展插件，隐私等级提示下调半档，请按需使用。',
      'mod.webApp': '网页版入口',

      // Step-2 UX: QR & Invite Links
      'qr.myCard': '我的名片二维码',
      'qr.scanOrPaste': '扫码或粘贴邀请链接',
      'qr.copyLink': '复制邀请链接',
      'qr.copied': '已复制到剪贴板',
      'qr.invalidLink': '无法识别的邀请链接，请检查后重试',
      'qr.shareServer': '分享服务器二维码',
      'qr.shareGroup': '分享群聊二维码',
      'qr.scanPhoto': '从图片识别二维码',
      'qr.scanUnsupported': '当前设备不支持本地扫码，请直接粘贴邀请链接',

      // Step-2 UX: Disappearing / Burn-after-reading
      'burn.off': '关闭阅后即焚',
      'burn.label': '阅后即焚',
      'burn.countdown': '{seconds} 秒后销毁',
      'burn.burned': '此消息已阅后即焚',

      // Step-2 UX: Message Editing & History
      'msg.edit': '编辑',
      'msg.edited': '已编辑',
      'msg.loadEarlier': '加载更早消息',
      'msg.editSave': '保存修改',
      'msg.editCancel': '取消',

      // Language Switcher
      'lang.label': '界面语言',
      'lang.zh': '简体中文',
      'lang.en': 'English',

      // Group Mute
      'group.mute': '禁言',
      'group.unmute': '解除禁言',
      'group.mutedBadge': '已禁言',
      'group.mutedNotice': '你已被禁言，暂时无法发送消息',
      'group.mutedUntil': '禁言至 {time}',
      'group.mute10m': '禁言 10 分钟',
      'group.mute1h': '禁言 1 小时',
      'group.mute24h': '禁言 24 小时',
      'group.muteForever': '永久禁言',
      'group.muteSuccess': '已对 {name} 设置禁言',
      'group.unmuteSuccess': '已解除 {name} 的禁言',

      // Multi-Select Batch Actions
      'batch.select': '多选',
      'batch.cancel': '取消多选',
      'batch.selected': '已选 {count} 条',
      'batch.delete': '批量删除',
      'batch.mergeForward': '合并转发',
      'batch.exportMedia': '导出媒体',
      'batch.forwardTitle': '选择转发目标',
      'batch.deleted': '已删除 {count} 条消息',
      'batch.forwarded': '已合并转发 {count} 条消息',
      'batch.noMedia': '所选消息中无可导出的媒体',
      'batch.selectAll': '全选',
      'batch.confirmDelete': '确定删除选中的 {count} 条消息吗？',

      // 30-Second First-Run Onboarding
      'onboard.title': '30 秒快速上手',
      'onboard.skip': '跳过引导',
      'onboard.next': '下一步',
      'onboard.prev': '上一步',
      'onboard.done': '开始使用',
      'onboard.step1Title': '你的加密身份与名片',
      'onboard.step1Body': '密钥仅保存在本机设备。点击顶部名片二维码或复制邀请链接，即可安全添加好友。',
      'onboard.step2Title': '端到端加密聊天与群聊',
      'onboard.step2Body': '单聊与群聊默认端到端加密，支持阅后即焚、Markdown 代码块、多选合并转发与梁山会议多主持模式。',
      'onboard.step3Title': '自由切换服务器与扩展插件',
      'onboard.step3Body': '可随时加入或切换社区服务器，按需使用加密云盘、离线信箱或本地直连账号。',
      'onboard.replay': '重新查看新手引导',

      // Chat UI
      'chat.placeholder': '输入消息，支持 Markdown 与代码块…',
      'chat.send': '发送',
      'chat.empty': '暂无消息，发一句打个招呼吧',
      'chat.search': '搜索聊天记录',
      'chat.typing': '正在输入…',
      'chat.reply': '回复',
      'chat.forward': '转发',
      'chat.recall': '撤回',
      'chat.recalled': '消息已撤回',
      'chat.recalledSelf': '你撤回了一条消息',
      'chat.reedit': '重新编辑',
      'chat.recallExpired': '超过 2 分钟无法撤回',
      'chat.editExpired': '超过 15 分钟无法编辑',
      'chat.replyMissing': '原消息已删除',
      'chat.replyRecalled': '原消息已撤回',
      'chat.replyBurned': '原消息已焚毁',
      'chat.copyText': '复制文本',
      'chat.sendFile': '发送文件',
      'chat.sendImage': '发送图片',
      'chat.voiceRecord': '按住说话',
      'chat.noActiveChat': '从左侧选择一个会话开始加密聊天',
      'receipt.sending': '发送中…',
      'receipt.failed': '发送失败 · 点击重发',
      'receipt.sent': '已发出 · 等待对方确认',
      'receipt.delivered': '已送达（对方已解密签收）',
      'receipt.read': '对方已读',
      'settings.readReceipts': '发送已读回执',
      'settings.readReceiptsHint': '开启后阅读消息会向对方发送双勾已读状态；关闭后仍发送端到端送达回执',

      // Contacts UI
      'contacts.search': '搜索联系人或群聊',
      'contacts.add': '添加好友 / 群聊',
      'contacts.friends': '好友',
      'contacts.groups': '群聊',
      'contacts.all': '全部',
      'contacts.empty': '暂无联系人，点击右上角添加好友或扫码',
      'contacts.newGroup': '发起群聊',
      'contacts.requests': '好友申请',
      'contacts.remark': '设置备注',
      'contacts.remove': '删除联系人',

      // Space & Files UI
      'space.title': '加密空间',
      'space.publish': '发布动态',
      'space.empty': '空间暂无动态',
      'space.placeholder': '分享此刻的想法…',
      'files.title': '文件与加密云盘',
      'files.empty': '暂无传输或保存的文件',
      'files.upload': '上传加密文件',
      'files.download': '解密并下载',
      'files.size': '大小',

      // Settings, Cloud & Local Account
      'settings.title': '设置',
      'settings.appearance': '外观与主题',
      'settings.security': '隐私与安全',
      'settings.account': '账号与身份',
      'settings.keepalive': '后台保活与通知',
      'settings.server': '服务器与插件',
      'settings.backup': '导出加密备份',
      'settings.restore': '恢复加密备份',
      'settings.clearCache': '清理本地缓存',
      'settings.about': '关于与版本',
      'cloud.join': '加入服务器',
      'cloud.switch': '切换服务器',
      'cloud.connected': '已连接服务器',
      'cloud.disconnected': '未连接服务器',
      'local.account': '本地直连账号',
      'local.switchLocal': '切换至本地模式',

      // Common Actions, Modals & Toasts
      'common.confirm': '确定',
      'common.cancel': '取消',
      'common.save': '保存',
      'common.close': '关闭',
      'common.copy': '复制',
      'common.delete': '删除',
      'common.edit': '编辑',
      'common.search': '搜索',
      'common.refresh': '刷新',
      'common.retry': '重试',
      'common.online': '在线',
      'common.offline': '离线',
      'common.loading': '加载中…',
      'toast.saved': '设置已保存',
      'toast.copied': '已复制',
      'toast.copiedCode': '代码已复制',
      'toast.networkError': '网络连接失败，请稍后重试',
      'toast.actionFailed': '操作失败：{reason}',

      // Version & Remote Updates
      'update.title': '关于与更新',
      'update.current': '当前版本',
      'update.protocol': '协议版本',
      'update.latest': '最新版本',
      'update.checkBtn': '检查更新',
      'update.checking': '正在检查更新…',
      'update.upToDate': '已是最新版本（v{ver}）',
      'update.available': '发现新版本 v{ver}',
      'update.downloadBtn': '下载并校验安装',
      'update.downloading': '正在下载 {pct}%…',
      'update.verifying': '正在校验 SHA-256 完整性…',
      'update.readyInstall': '校验通过，正在调起安装…',
      'update.openReleasePage': '打开发布页下载',
      'update.verifiedBadge': 'Ed25519 官方签名已验证',
      'update.unverifiedWarn': '未检测到官方签名清单，仅提供发布页链接，不自动安装',
      'update.privacyHint': '隐私保护：纯本地模式下绝不自动联网检查，仅在手动点击或连服时查询。',
      'update.sourceMirror': '来源：{src}',
      'update.minVersionBanner': '当前服务器要求客户端版本 ≥ v{min}（当前 v{cur}），建议尽快升级',
      'update.checkFailed': '检查更新失败：{reason}',
      'update.installPermHint': '请先在系统设置中允许安装未知来源应用，再点安装。',

      // Desktop System Integration (T5-06)
      'desktop.startupSection': '系统启动与托盘',
      'desktop.autoLaunch': '开机自动启动',
      'desktop.autoLaunchDesc': '登录系统后自动运行 Chat for World，保持端到端加密通道在线。',
      'desktop.startMinimized': '启动时最小化到托盘',
      'desktop.startMinimizedDesc': '启动时不弹出主窗口，静默驻留系统托盘（需已完成本机建号）。',
      'desktop.screenshotShortcut': '全局截图快捷发送（Alt+Shift+A）',
      'desktop.screenshotShortcutDesc': '按下快捷键调起系统原生截图，截完返回窗口自动弹出图片预览确认发送。',
      'desktop.dropHint': '松开鼠标即可预览并发送文件（支持多文件与图片）',
      'desktop.previewPasteTitle': '发送剪贴板截图',
      'desktop.previewScreenshotTitle': '发送屏幕截图',
      'desktop.previewFilesTitle': '发送文件预览',
      'desktop.previewCaptionPlaceholder': '可选：输入附言说明（留空则仅发送文件）…',
      'desktop.previewSendBtn': '确认发送',
      'desktop.previewAddMore': '继续添加文件',
      'media.sendOriginal': '发送原图（默认智能轻压缩 ≤1920px）',
      'media.compressBadge': '默认轻压缩省流量',
      'chat.loadEarlierCount': '向上加载更早消息（还有 {count} 条）',
      'chat.loadNewerCount': '下方还有 {count} 条较新消息 · 点击定位最新'
    }),

    'en': Object.freeze({
      // Navigation
      'nav.chat': 'Chats',
      'nav.contacts': 'Contacts',
      'nav.space': 'Space',
      'nav.files': 'Files',
      'nav.settings': 'Settings',

      // Plain-language terminology replacements
      'term.publicSearch': 'Publicly Discoverable',
      'term.setPrivate': 'Set Private',
      'term.accountAddr': 'Account Address',
      'term.promoteLocal': 'Add as Direct Friend',
      'term.recoveryKey': 'Local Recovery Password',

      // Group Chat & Liangshan Meeting
      'group.meetingActive': 'Liangshan Meeting Active',
      'group.meetingQuiet': 'No Active Meeting Host',
      'group.cloudLedger': 'Cloud Sync Ledger',
      'group.ledgerSynced': 'Group Ledger Synced',
      'group.roleOwner': 'Owner',
      'group.roleAdmin': 'Admin',
      'group.roleHost': 'Meeting Host',
      'group.roleMember': 'Member',
      'group.manage': 'Manage Group',
      'group.announcement': 'Announcement',
      'group.welcomeTitle': 'Welcome to Group',
      'group.welcomeLabel': 'Welcome Message',
      'group.welcomePlaceholder': 'Optional welcome message shown to new members (max 300 chars)…',
      'group.newAnnouncementBadge': 'New',
      'group.ackAnnouncement': 'Got it',
      'group.acknowledged': 'Read',
      'group.announcementHistory': 'Announcement History',
      'group.noAnnouncementHistory': 'No past announcements',
      'group.expandAnnouncement': 'Expand announcement & history',
      'group.collapseAnnouncement': 'Collapse announcement',
      'group.inviteMore': 'Invite Members',
      'group.kick': 'Remove Member',
      'group.disband': 'Disband Group',
      'group.stepDownHost': 'Step Down as Host',
      'group.mentionAll': 'All',
      'group.mentionAllHint': 'Notify all group members',
      'group.mentionBadge': '[Mentioned]',
      'group.mentionJump': '@ Me',
      'group.mentionJumpTitle': 'Jump to unread @mention',
      'group.notifyModeTitle': 'Group Notifications',
      'group.notifyAll': 'All Messages',
      'group.notifyAllDesc': 'Notify and ring for every new message',
      'group.notifyMentionsOnly': 'Muted (@mentions only)',
      'group.notifyMentionsOnlyDesc': 'Silence normal messages; @me and @all still notify and ring',
      'group.notifyNone': 'Mute All',
      'group.notifyNoneDesc': 'Silence all group notifications, including @mentions',

      // Mod Socket
      'mod.cloudDrive': 'Encrypted Cloud Drive',
      'mod.aiBot': 'AI Assistant',
      'mod.aiBotWarning': 'Note: Messages sent to the AI Assistant are forwarded by this server to the model provider and are not end-to-end encrypted.',
      'mod.burnMedia': 'Disappearing Media',
      'mod.offlineMailbox': 'Offline Mailbox',
      'mod.inviteCode': 'Invite Code Access',
      'mod.emailGate': 'Email Verification Gate',
      'mod.halfTierCaution': 'This server runs optional extension mods; privacy tier is noted half a step lower.',
      'mod.webApp': 'Web App',

      // Step-2 UX: QR & Invite Links
      'qr.myCard': 'My QR Card',
      'qr.scanOrPaste': 'Scan QR or Paste Invite Link',
      'qr.copyLink': 'Copy Invite Link',
      'qr.copied': 'Copied to Clipboard',
      'qr.invalidLink': 'Invalid invite link. Please check and try again.',
      'qr.shareServer': 'Share Server QR',
      'qr.shareGroup': 'Share Group QR',
      'qr.scanPhoto': 'Scan QR from Image',
      'qr.scanUnsupported': 'QR scanning is not supported on this device. Please paste the invite link instead.',

      // Step-2 UX: Disappearing / Burn-after-reading
      'burn.off': 'Disappearing Off',
      'burn.label': 'Disappearing',
      'burn.countdown': 'Burns in {seconds}s',
      'burn.burned': 'This message has burned',

      // Step-2 UX: Message Editing & History
      'msg.edit': 'Edit',
      'msg.edited': 'Edited',
      'msg.loadEarlier': 'Load Earlier Messages',
      'msg.editSave': 'Save',
      'msg.editCancel': 'Cancel',

      // Language Switcher
      'lang.label': 'Language',
      'lang.zh': '简体中文',
      'lang.en': 'English',

      // Group Mute
      'group.mute': 'Mute',
      'group.unmute': 'Unmute',
      'group.mutedBadge': 'Muted',
      'group.mutedNotice': 'You are muted and cannot send messages right now',
      'group.mutedUntil': 'Muted until {time}',
      'group.mute10m': 'Mute 10 min',
      'group.mute1h': 'Mute 1 hour',
      'group.mute24h': 'Mute 24 hours',
      'group.muteForever': 'Mute Indefinitely',
      'group.muteSuccess': 'Muted {name}',
      'group.unmuteSuccess': 'Unmuted {name}',

      // Multi-Select Batch Actions
      'batch.select': 'Select',
      'batch.cancel': 'Cancel Selection',
      'batch.selected': '{count} selected',
      'batch.delete': 'Delete Selected',
      'batch.mergeForward': 'Merge & Forward',
      'batch.exportMedia': 'Export Media',
      'batch.forwardTitle': 'Forward To',
      'batch.deleted': 'Deleted {count} messages',
      'batch.forwarded': 'Forwarded {count} messages',
      'batch.noMedia': 'No exportable media in selected messages',
      'batch.selectAll': 'Select All',
      'batch.confirmDelete': 'Delete {count} selected messages?',

      // 30-Second First-Run Onboarding
      'onboard.title': '30-Second Quick Start',
      'onboard.skip': 'Skip',
      'onboard.next': 'Next',
      'onboard.prev': 'Back',
      'onboard.done': 'Get Started',
      'onboard.step1Title': 'Your Encrypted Identity & Card',
      'onboard.step1Body': 'Your keys stay on this device. Share your QR card or invite link from the header to add friends securely.',
      'onboard.step2Title': 'E2E Chats & Encrypted Groups',
      'onboard.step2Body': 'Direct and group chats are end-to-end encrypted with disappearing messages, Markdown code blocks, batch actions, and Liangshan Meeting mode.',
      'onboard.step3Title': 'Flexible Servers & Optional Mods',
      'onboard.step3Body': 'Join or switch community servers anytime, and optionally use Encrypted Cloud Drive, Offline Mailbox, or Local Direct accounts.',
      'onboard.replay': 'Replay Quick Start Guide',

      // Chat UI
      'chat.placeholder': 'Type a message (Markdown & code blocks supported)…',
      'chat.send': 'Send',
      'chat.empty': 'No messages yet. Say hello!',
      'chat.search': 'Search messages',
      'chat.typing': 'Typing…',
      'chat.reply': 'Reply',
      'chat.forward': 'Forward',
      'chat.recall': 'Recall',
      'chat.recalled': 'Message recalled',
      'chat.recalledSelf': 'You recalled a message',
      'chat.reedit': 'Re-edit',
      'chat.recallExpired': 'Cannot recall after 2 minutes',
      'chat.editExpired': 'Cannot edit after 15 minutes',
      'chat.replyMissing': 'Original message was deleted',
      'chat.replyRecalled': 'Original message was recalled',
      'chat.replyBurned': 'Original message has burned',
      'chat.copyText': 'Copy Text',
      'chat.sendFile': 'Send File',
      'chat.sendImage': 'Send Image',
      'chat.voiceRecord': 'Hold to Talk',
      'chat.noActiveChat': 'Select a conversation to start encrypted messaging',
      'receipt.sending': 'Sending…',
      'receipt.failed': 'Send failed · Tap to retry',
      'receipt.sent': 'Sent · Awaiting peer confirmation',
      'receipt.delivered': 'Delivered (decrypted by peer)',
      'receipt.read': 'Read',
      'settings.readReceipts': 'Send Read Receipts',
      'settings.readReceiptsHint': 'Notify peers with double-check read receipts when you view messages; delivery receipts remain active',

      // Contacts UI
      'contacts.search': 'Search contacts or groups',
      'contacts.add': 'Add Friend / Group',
      'contacts.friends': 'Friends',
      'contacts.groups': 'Groups',
      'contacts.all': 'All',
      'contacts.empty': 'No contacts yet. Add a friend or scan a QR code.',
      'contacts.newGroup': 'New Group',
      'contacts.requests': 'Friend Requests',
      'contacts.remark': 'Set Alias',
      'contacts.remove': 'Remove Contact',

      // Space & Files UI
      'space.title': 'Encrypted Space',
      'space.publish': 'New Post',
      'space.empty': 'No posts in Space yet',
      'space.placeholder': 'Share what is on your mind…',
      'files.title': 'Files & Encrypted Drive',
      'files.empty': 'No shared or saved files yet',
      'files.upload': 'Upload Encrypted File',
      'files.download': 'Decrypt & Download',
      'files.size': 'Size',

      // Settings, Cloud & Local Account
      'settings.title': 'Settings',
      'settings.appearance': 'Appearance & Theme',
      'settings.security': 'Privacy & Security',
      'settings.account': 'Account & Identity',
      'settings.keepalive': 'Background Keepalive & Notifications',
      'settings.server': 'Servers & Mods',
      'settings.backup': 'Export Encrypted Backup',
      'settings.restore': 'Restore Encrypted Backup',
      'settings.clearCache': 'Clear Local Cache',
      'settings.about': 'About & Version',
      'cloud.join': 'Join Server',
      'cloud.switch': 'Switch Server',
      'cloud.connected': 'Connected',
      'cloud.disconnected': 'Disconnected',
      'local.account': 'Local Direct Account',
      'local.switchLocal': 'Switch to Local Mode',

      // Common Actions, Modals & Toasts
      'common.confirm': 'Confirm',
      'common.cancel': 'Cancel',
      'common.save': 'Save',
      'common.close': 'Close',
      'common.copy': 'Copy',
      'common.delete': 'Delete',
      'common.edit': 'Edit',
      'common.search': 'Search',
      'common.refresh': 'Refresh',
      'common.retry': 'Retry',
      'common.online': 'Online',
      'common.offline': 'Offline',
      'common.loading': 'Loading…',
      'toast.saved': 'Settings saved',
      'toast.copied': 'Copied',
      'toast.copiedCode': 'Code copied',
      'toast.networkError': 'Network error. Please try again.',
      'toast.actionFailed': 'Action failed: {reason}',

      // Version & Remote Updates
      'update.title': 'About & Updates',
      'update.current': 'Current Version',
      'update.protocol': 'Protocol Version',
      'update.latest': 'Latest Version',
      'update.checkBtn': 'Check for Updates',
      'update.checking': 'Checking for updates…',
      'update.upToDate': 'You are up to date (v{ver})',
      'update.available': 'New version v{ver} available',
      'update.downloadBtn': 'Download & Verify Install',
      'update.downloading': 'Downloading {pct}%…',
      'update.verifying': 'Verifying SHA-256 integrity…',
      'update.readyInstall': 'Verified! Launching installer…',
      'update.openReleasePage': 'Open Releases Page',
      'update.verifiedBadge': 'Ed25519 Official Signature Verified',
      'update.unverifiedWarn': 'No signed official manifest found. Opening releases page only; auto-install blocked.',
      'update.privacyHint': 'Privacy: Pure local mode never checks online automatically. Checks run only on click or via connected server.',
      'update.sourceMirror': 'Source: {src}',
      'update.minVersionBanner': 'This server requires client ≥ v{min} (current v{cur}). Please upgrade soon.',
      'update.checkFailed': 'Update check failed: {reason}',
      'update.installPermHint': 'Please grant "Install unknown apps" permission in system settings, then tap Install again.',

      // Desktop System Integration (T5-06)
      'desktop.startupSection': 'System Startup & Tray',
      'desktop.autoLaunch': 'Launch at System Startup',
      'desktop.autoLaunchDesc': 'Automatically start Chat for World when you log in to keep your E2EE channel online.',
      'desktop.startMinimized': 'Start Minimized to Tray',
      'desktop.startMinimizedDesc': 'Start silently in the system tray without showing the main window (after local setup).',
      'desktop.screenshotShortcut': 'Global Screenshot Shortcut (Alt+Shift+A)',
      'desktop.screenshotShortcutDesc': 'Press the shortcut to capture with the native OS tool and auto-open the send preview.',
      'desktop.dropHint': 'Drop files here to preview and send (multiple files & images supported)',
      'desktop.previewPasteTitle': 'Send Clipboard Image',
      'desktop.previewScreenshotTitle': 'Send Screenshot',
      'desktop.previewFilesTitle': 'Preview Files to Send',
      'desktop.previewCaptionPlaceholder': 'Optional caption (leave blank to send files only)…',
      'desktop.previewSendBtn': 'Confirm & Send',
      'desktop.previewAddMore': 'Add More Files',
      'media.sendOriginal': 'Send Original (default: smart compress ≤1920px)',
      'media.compressBadge': 'Smart compression enabled',
      'chat.loadEarlierCount': 'Load earlier ({count} more)',
      'chat.loadNewerCount': '{count} newer messages below · Jump to latest'
    })
  });

  const listeners = new Set();
  let currentLang = null;

  function normalizeLang(raw) {
    const s = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!s) return 'zh-CN';
    if (s === 'en' || s.startsWith('en-') || s.startsWith('en_') || s === 'english') {
      return 'en';
    }
    if (s === 'zh' || s.startsWith('zh-') || s.startsWith('zh_') || s === 'chinese') {
      return 'zh-CN';
    }
    return 'zh-CN';
  }

  function readStoredLang() {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
        const saved = globalThis.localStorage.getItem(STORAGE_KEY);
        if (saved) return normalizeLang(saved);
      }
    } catch (_) {
      // Ignore storage access errors (sandboxed WebView / Node / private mode)
    }
    return 'zh-CN';
  }

  function writeStoredLang(lang) {
    try {
      if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
        globalThis.localStorage.setItem(STORAGE_KEY, lang);
      }
    } catch (_) {
      // Ignore storage write errors
    }
  }

  function getLang() {
    if (!currentLang) {
      currentLang = readStoredLang();
    }
    return currentLang;
  }

  function setLang(lang) {
    const normalized = normalizeLang(lang);
    const prev = getLang();
    currentLang = normalized;
    writeStoredLang(normalized);
    if (prev !== normalized) {
      listeners.forEach(function (fn) {
        try {
          fn(normalized, prev);
        } catch (_) {
          // Keep notifying remaining listeners
        }
      });
    }
    return normalized;
  }

  function onLangChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.add(fn);
    return function unsubscribe() {
      listeners.delete(fn);
    };
  }

  function t(key, params = {}, langOverride = null) {
    const k = String(key == null ? '' : key);
    const lang = langOverride ? normalizeLang(langOverride) : getLang();
    const dict = DICTIONARIES[lang] || DICTIONARIES['zh-CN'];
    let template;
    if (Object.prototype.hasOwnProperty.call(dict, k)) {
      template = dict[k];
    } else if (Object.prototype.hasOwnProperty.call(DICTIONARIES['zh-CN'], k)) {
      template = DICTIONARIES['zh-CN'][k];
    } else {
      template = k;
    }

    if (!params || typeof params !== 'object') return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      if (Object.prototype.hasOwnProperty.call(params, name) && params[name] !== undefined && params[name] !== null) {
        return String(params[name]);
      }
      return match;
    });
  }

  function applyI18nDom(root) {
    const target = root || (typeof document !== 'undefined' ? document : null);
    if (!target || typeof target.querySelectorAll !== 'function') return;

    const lang = getLang();
    if (typeof document !== 'undefined' && target === document && document.documentElement) {
      document.documentElement.lang = lang;
    }

    const textNodes = target.querySelectorAll('[data-i18n]');
    for (let i = 0; i < textNodes.length; i++) {
      const el = textNodes[i];
      const key = el.getAttribute('data-i18n');
      if (!key) continue;
      let params = {};
      const rawParams = el.getAttribute('data-i18n-params');
      if (rawParams) {
        try { params = JSON.parse(rawParams); } catch (_) { params = {}; }
      }
      el.textContent = t(key, params, lang);
    }

    const phNodes = target.querySelectorAll('[data-i18n-placeholder]');
    for (let i = 0; i < phNodes.length; i++) {
      const el = phNodes[i];
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) el.setAttribute('placeholder', t(key, {}, lang));
    }

    const titleNodes = target.querySelectorAll('[data-i18n-title]');
    for (let i = 0; i < titleNodes.length; i++) {
      const el = titleNodes[i];
      const key = el.getAttribute('data-i18n-title');
      if (key) el.setAttribute('title', t(key, {}, lang));
    }
  }

  return Object.freeze({
    STORAGE_KEY,
    SUPPORTED_LANGS,
    DICTIONARIES,
    normalizeLang,
    getLang,
    setLang,
    onLangChange,
    t,
    applyI18nDom
  });
});
