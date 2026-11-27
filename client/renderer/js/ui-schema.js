// chat for world · 双端共享声明式 UI 信息架构与菜单配置层（Build 161）
// 原则：菜单化 + 配置化 + 梯度展现 + 单一权威源 + 单位页面化
// 同时兼容 Electron 桌面端（UMD/全局 CFWUiSchema）与 Mobile Vue/Vite（ES Module / CommonJS）。
(function (root, factory) {
  const schema = factory();
  if (typeof module === 'object' && module.exports) module.exports = schema;
  if (root) root.CFWUiSchema = schema;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const NAV_PAGES = Object.freeze([
    { id: 'chat', label: '聊天', icon: 'chat' },
    { id: 'contacts', label: '通讯录', icon: 'contacts' },
    { id: 'space', label: '空间', icon: 'space' },
    { id: 'files', label: '文件', icon: 'files' }
  ]);

  // 桌面端顶栏账户菜单 & 移动端抽屉菜单统一作用域分层（严禁把同一功能堆叠到 3–4 处）
  const ACCOUNT_MENU_GROUPS = Object.freeze([
    {
      id: 'workspace',
      title: '当前工作区',
      items: [
        { id: 'ws-identity', label: '当前身份与指纹', scope: 'all', icon: 'user' },
        { id: 'ws-bootstrap', label: '云端名片与公开自举', scope: 'cloud', icon: 'radio' },
        { id: 'ws-create-group', label: '创建加密群聊', scope: 'all', icon: 'users' },
        { id: 'ws-favorites', label: '星标收藏', scope: 'all', icon: 'star', desktopOnly: true },
        { id: 'ws-diagnostics', label: '连接诊断', scope: 'cloud', icon: 'activity' }
      ]
    },
    {
      id: 'device',
      title: '本机身份与数据',
      items: [
        { id: 'local-backup', label: '本地加密迁移包', scope: 'all', icon: 'backup' },
        { id: 'local-accounts', label: '本机独立身份库', scope: 'all', icon: 'switch-account' }
      ]
    },
    {
      id: 'global',
      title: '全局设置',
      items: [
        { id: 'open-settings', label: '服务器与全局设置', scope: 'all', icon: 'sliders' }
      ]
    }
  ]);

  // 唯一设置中枢三大权威域（Single Source of Truth）
  const SETTINGS_DOMAINS = Object.freeze([
    {
      id: 'servers',
      title: '云端服务器管理',
      summary: '点厂商卡片进入专属管理页；不静默切换当前工作区',
      actions: ['view-detail', 'switch-explicit', 'add-cloud']
    },
    {
      id: 'local-data',
      title: '本地数据与安全',
      summary: '本地密码迁移包 · 本机独立身份库',
      actions: ['local-backup', 'local-accounts']
    },
    {
      id: 'appearance',
      title: '外观与通用',
      summary: '浅海白昼 / 深海夜航 · 界面缩放',
      actions: ['theme', 'zoom']
    }
  ]);

  // 联系人详情操作梯度：主动作最多 3 颗，低频与危险动作一律进 ⋯ 菜单
  const CONTACT_ACTION_TIERS = Object.freeze({
    primary: [
      { id: 'message', label: '发消息', icon: 'chat', emphasis: 'primary', when: 'always' },
      { id: 'space', label: '空间', icon: 'space', emphasis: 'secondary', when: 'person' },
      { id: 'promote-local', label: '加入本地', altLabel: '已在本地', icon: 'shield', emphasis: 'accent', when: 'cloud-person' }
    ],
    overflow: [
      { id: 'files', label: '会话文件', icon: 'folder', when: 'always' },
      { id: 'refresh-route', label: '重连 P2P', cloudLabel: '刷新在线状态', icon: 'refresh', when: 'person' }
    ],
    danger: [
      { id: 'remove', label: '移除联系人', icon: 'trash', confirm: true, when: 'always' }
    ]
  });

  // 联系人档案字段梯度：首屏只看人类可读摘要，双层协议与 fp 默认进折叠区
  const CONTACT_DETAIL_TIERS = Object.freeze({
    summary: ['name', 'status', 'sign', 'space-entry'],
    advanced: [
      { group: 'local-layer', title: '本地身份层', fields: ['localNick', 'fp'] },
      { group: 'cloud-layer', title: '云端绑定层', fields: ['cloudNick', 'serverLabel', 'onlineMode'] }
    ]
  });

  // 空间三态严格解耦：浏览态 / 独立发布弹窗 / 独立资料编辑弹窗
  const SPACE_UNIT_MODES = Object.freeze({
    browse: { inlineComposer: false, inlineProfileForm: false, friendSingleCover: true },
    composeModal: { id: 'space-compose', fields: ['text', 'image'] },
    profileModal: { id: 'space-profile', fields: ['avatar', 'nick', 'sign'] }
  });

  // 文件单行动作梯度：最多 1 个上下文主动作 + 1 个 ⋯ 溢出菜单
  const FILE_ACTION_TIERS = Object.freeze({
    primary: ['download-or-pull', 'resume-or-retry', 'pause'],
    overflow: ['move-folder', 'share', 'locate-chat', 'cancel-transfer']
  });

  return Object.freeze({
    version: '161',
    NAV_PAGES,
    ACCOUNT_MENU_GROUPS,
    SETTINGS_DOMAINS,
    CONTACT_ACTION_TIERS,
    CONTACT_DETAIL_TIERS,
    SPACE_UNIT_MODES,
    FILE_ACTION_TIERS
  });
});
