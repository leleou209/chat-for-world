import { createApp } from 'vue';
import './styles/theme.css';

import App from './App.vue';
import { bumpUI, closeUiModal, openUiDialog, openUiModal, resolveUiDialog, setComposerDraft, showInAppBanner, showUiToast, uiStore } from './store';

function mountUI() {
  const host = document.getElementById('f7-app-root');
  if (!host) return;
  window.__CFW_F7_ACTIVE__ = true;
  window.__cfwF7Sync = () => bumpUI();
  window.__cfwF7Modal = (type, payload) => {
    if (!type) closeUiModal();
    else openUiModal(type, payload);
  };
  window.__cfwF7Toast = (text, isError) => showUiToast(text, isError);
  window.__cfwF7InAppBanner = (payload) => showInAppBanner(payload);
  window.__cfwF7Lightbox = (src) => { uiStore.lightboxSrc = src || null; };
  window.__cfwF7VoiceRec = (on) => { uiStore.voiceRecording = !!on; };
  window.__cfwSetComposerDraft = (wsId, chatId, text) => setComposerDraft(wsId, chatId, text);
  window.__cfwF7Confirm = (message, opts = {}) => openUiDialog({ kind: 'confirm', title: opts.title || '确认操作', message, confirmText: opts.confirmText || '确定', cancelText: opts.cancelText || '取消', danger: !!opts.danger });
  window.__cfwF7Prompt = (title, defaultValue = '', opts = {}) => openUiDialog({ kind: 'prompt', title: String(title || '请输入'), message: opts.message || '', defaultValue: String(defaultValue ?? ''), placeholder: opts.placeholder || '', confirmText: opts.confirmText || '确定', cancelText: opts.cancelText || '取消' });
  window.__cfwF7CancelDialog = () => {
    if (uiStore.dialog) {
      resolveUiDialog(uiStore.dialog.kind === 'prompt' ? null : false);
      return true;
    }
    return false;
  };

  const app = createApp(App);
  app.mount(host);
  bumpUI();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountUI);
} else {
  mountUI();
}
