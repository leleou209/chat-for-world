import '../../../shared/ui-schema.js';

const schema = (typeof globalThis !== 'undefined' && globalThis.CFWUiSchema) || {};

export const NAV_PAGES = schema.NAV_PAGES || [
  { id: 'chat', label: '聊天', icon: 'chat' },
  { id: 'contacts', label: '通讯录', icon: 'contacts' },
  { id: 'space', label: '空间', icon: 'space' },
  { id: 'files', label: '文件', icon: 'files' }
];

export const ACCOUNT_MENU_GROUPS = schema.ACCOUNT_MENU_GROUPS || [];
export const SETTINGS_DOMAINS = schema.SETTINGS_DOMAINS || [];
export const CONTACT_ACTION_TIERS = schema.CONTACT_ACTION_TIERS || { primary: [], overflow: [], danger: [] };
export const CONTACT_DETAIL_TIERS = schema.CONTACT_DETAIL_TIERS || { summary: [], advanced: [] };
export const SPACE_UNIT_MODES = schema.SPACE_UNIT_MODES || {};
export const FILE_ACTION_TIERS = schema.FILE_ACTION_TIERS || { primary: [], overflow: [] };

export default schema;
