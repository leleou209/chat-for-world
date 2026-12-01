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
      'group.inviteMore': '邀请更多人',
      'group.kick': '移出群聊',
      'group.disband': '解散群聊',
      'group.stepDownHost': '结束主持',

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
      'lang.en': 'English'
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
      'group.inviteMore': 'Invite Members',
      'group.kick': 'Remove Member',
      'group.disband': 'Disband Group',
      'group.stepDownHost': 'Step Down as Host',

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
      'lang.en': 'English'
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
