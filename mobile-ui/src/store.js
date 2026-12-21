import { reactive } from 'vue';

export const uiStore = reactive({
  tick: 0,
  theme: 'paper', // 'paper' | 'deep'
  lang: (typeof window !== 'undefined' && window.CFWi18n && typeof window.CFWi18n.getLang === 'function') ? window.CFWi18n.getLang() : 'zh-CN',
  width: typeof window !== 'undefined' ? window.innerWidth : 390,
  modal: null,
  dialog: null, // { kind: 'confirm' | 'prompt', title, message, defaultValue, placeholder, confirmText, cancelText, danger }
  panelOpen: false,
  toast: null, // 单条替换胶囊，绝不堆叠遮挡导航或正文
  inAppBanner: null, // 前台非当前会话新消息顶部横幅（点击直达会话）
  lightboxSrc: null,
  searchLoading: false,
  searchError: '',
  devices: [],
  devicesLoading: false,
  devicesError: '',
  localSearchQuery: '',
  voiceRecording: false,
  replyTo: null,
  drafts: {}
});

let toastTimer = null;
let bannerTimer = null;
let dialogResolver = null;

export function eng() {
  return window.CFWEngine || null;
}

export function bumpUI() {
  uiStore.tick++;
  const e = eng();
  if (e) {
    uiStore.theme = e.getMobileTheme();
    uiStore.lang = e.state?.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
    uiStore.replyTo = window.__mobileReplyTo || null;
    const wsId = e.state?.activeWsId || 'local';
    const sessMap = e.state?.sessions || {};
    for (const [cid, s] of Object.entries(sessMap)) {
      const k = `${wsId}:${cid}`;
      const d = s && typeof s.draft === 'string' && s.draft.trim() ? s.draft : '';
      if (d) uiStore.drafts[k] = d;
      else if (uiStore.drafts[k] !== undefined) delete uiStore.drafts[k];
    }
  } else if (typeof window !== 'undefined' && window.CFWi18n && typeof window.CFWi18n.getLang === 'function') {
    uiStore.lang = window.CFWi18n.getLang();
  }
}

export function currentLang() {
  void uiStore.tick;
  return uiStore.lang || eng()?.state?.uiLang || window.CFWi18n?.getLang?.() || 'zh-CN';
}

export function isEn() {
  return currentLang() === 'en';
}

export function t(key, params = {}) {
  const lang = currentLang();
  if (typeof window !== 'undefined' && window.CFWi18n && typeof window.CFWi18n.t === 'function') {
    return window.CFWi18n.t(key, params, lang);
  }
  return key;
}

export function tr(zh, en) {
  return isEn() ? en : zh;
}

export function showUiToast(text, isError = false) {
  clearTimeout(toastTimer);
  const id = Date.now() + Math.random();
  uiStore.toast = { id, text: String(text || ''), isError: !!isError };
  toastTimer = setTimeout(() => {
    if (uiStore.toast && uiStore.toast.id === id) uiStore.toast = null;
  }, isError ? 3000 : 1900);
}

export function clearUiToast() {
  clearTimeout(toastTimer);
  uiStore.toast = null;
}

export function showInAppBanner(payload) {
  if (!payload || !payload.title) return;
  clearTimeout(bannerTimer);
  const id = Date.now() + Math.random();
  uiStore.inAppBanner = {
    id,
    chatId: String(payload.chatId || ''),
    wsId: payload.wsId || null,
    title: String(payload.title || '新消息'),
    body: String(payload.body || '收到一条新加密消息'),
    kind: payload.kind || 'msg'
  };
  bannerTimer = setTimeout(() => {
    if (uiStore.inAppBanner && uiStore.inAppBanner.id === id) uiStore.inAppBanner = null;
  }, 4200);
}

export function clearInAppBanner() {
  clearTimeout(bannerTimer);
  uiStore.inAppBanner = null;
}

export function setComposerDraft(wsId, chatId, text) {
  if (!chatId) return;
  const k = `${wsId || 'local'}:${chatId}`;
  const val = String(text || '');
  if (val.trim()) uiStore.drafts[k] = val;
  else delete uiStore.drafts[k];
  eng()?.saveSessionDraft?.(chatId, val, window.__mobileReplyTo !== undefined ? window.__mobileReplyTo : undefined, wsId);
  bumpUI();
}

export function openUiModal(type, payload = {}) {
  if (uiStore.toast && !uiStore.toast.isError) clearUiToast();
  if (type === 'account-drawer') {
    uiStore.panelOpen = true;
    return;
  }
  uiStore.modal = { type, payload: payload || {} };
  uiStore.searchError = '';
  uiStore.localSearchQuery = '';
  if (type === 'devices') loadDevices();
  bumpUI();
}

export function closeUiModal() {
  uiStore.modal = null;
  uiStore.panelOpen = false;
  bumpUI();
}

export function openUiDialog(options = {}) {
  if (dialogResolver) {
    const prev = dialogResolver;
    dialogResolver = null;
    prev(uiStore.dialog?.kind === 'prompt' ? null : false);
  }
  return new Promise((resolve) => {
    dialogResolver = resolve;
    uiStore.dialog = {
      kind: options.kind === 'prompt' ? 'prompt' : 'confirm',
      title: String(options.title || (options.kind === 'prompt' ? '请输入' : '确认操作')),
      message: String(options.message || ''),
      defaultValue: String(options.defaultValue ?? ''),
      placeholder: String(options.placeholder || ''),
      confirmText: String(options.confirmText || '确定'),
      cancelText: String(options.cancelText || '取消'),
      danger: !!options.danger
    };
  });
}

export function resolveUiDialog(value) {
  const resolve = dialogResolver;
  dialogResolver = null;
  uiStore.dialog = null;
  if (resolve) resolve(value);
}

export async function loadDevices() {
  const e = eng();
  if (!e || !e.state.me.code) return;
  uiStore.devicesLoading = true;
  uiStore.devicesError = '';
  try {
    const data = await e.fetchMobileDevices();
    uiStore.devices = Array.isArray(data) ? data : [];
  } catch (err) {
    if (err && (err.cfwSuperseded || err.code === 'WORKSPACE_SWITCHED')) return;
    uiStore.devicesError = (err && (err.code === 'REQUEST_TIMEOUT' || err.name === 'AbortError'))
      ? '加载设备列表超时，请点击重试'
      : (err?.message || '读取设备失败');
  } finally {
    uiStore.devicesLoading = false;
  }
}

// Telegram 6 色确定性渐变头像色板
const AVATAR_GRADIENTS = [
  'linear-gradient(135deg, #ff885e 0%, #ff516a 100%)',
  'linear-gradient(135deg, #ffcd6a 0%, #ffa85c 100%)',
  'linear-gradient(135deg, #82b1ff 0%, #665fff 100%)',
  'linear-gradient(135deg, #a0de7e 0%, #54cb68 100%)',
  'linear-gradient(135deg, #53edd6 0%, #28c9b7 100%)',
  'linear-gradient(135deg, #72d5fd 0%, #2a9ef1 100%)'
];

export function avatarGradient(seed) {
  const str = String(seed || '0');
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  return AVATAR_GRADIENTS[Math.abs(hash) % AVATAR_GRADIENTS.length];
}

if (typeof window !== 'undefined') {
  let rafId = 0;
  window.addEventListener('resize', () => {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      uiStore.width = window.innerWidth;
    });
  });
  window.addEventListener('online', () => bumpUI());
  window.addEventListener('offline', () => bumpUI());
}
