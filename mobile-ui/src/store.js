import { reactive } from 'vue';

export const uiStore = reactive({
  tick: 0,
  theme: 'paper', // 'paper' | 'deep'
  width: typeof window !== 'undefined' ? window.innerWidth : 390,
  modal: null, // { type: string, payload?: any }
  panelOpen: false,
  toasts: [],
  lightboxSrc: null,
  searchLoading: false,
  searchError: '',
  devices: [],
  devicesLoading: false,
  devicesError: '',
  localSearchQuery: '',
  friendAddStatus: '',
  friendAddBusy: false,
  joinBusy: false,
  bootstrapBusy: false,
  voiceRecording: false,
  replyTo: null
});

export function eng() {
  return window.CFWEngine || null;
}

export function bumpUI() {
  uiStore.tick++;
  const e = eng();
  if (e) {
    uiStore.theme = e.getMobileTheme();
    uiStore.replyTo = window.__mobileReplyTo || null;
  }
}

export function showUiToast(text, isError = false) {
  const id = Date.now() + Math.random();
  uiStore.toasts.push({ id, text: String(text || ''), isError: !!isError });
  if (uiStore.toasts.length > 2) uiStore.toasts.shift();
  setTimeout(() => {
    const idx = uiStore.toasts.findIndex(t => t.id === id);
    if (idx >= 0) uiStore.toasts.splice(idx, 1);
  }, 2600);
}

export function openUiModal(type, payload = {}) {
  if (type === 'account-drawer') {
    uiStore.panelOpen = true;
    return;
  }
  uiStore.modal = { type, payload };
  uiStore.friendAddStatus = '';
  uiStore.friendAddBusy = false;
  uiStore.joinBusy = false;
  uiStore.bootstrapBusy = false;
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

export async function loadDevices() {
  const e = eng();
  if (!e || !e.state.me.code) return;
  uiStore.devicesLoading = true;
  uiStore.devicesError = '';
  try {
    const data = await e.fetchMobileDevices();
    uiStore.devices = Array.isArray(data) ? data : [];
  } catch (err) {
    uiStore.devicesError = err?.message || '读取设备失败';
  } finally {
    uiStore.devicesLoading = false;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    uiStore.width = window.innerWidth;
  });
}
