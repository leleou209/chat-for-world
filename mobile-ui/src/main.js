import { createApp } from 'vue';
import './styles/theme.css';

import App from './App.vue';
import { bumpUI, closeUiModal, openUiModal, showUiToast, uiStore } from './store';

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
  window.__cfwF7Lightbox = (src) => { uiStore.lightboxSrc = src || null; };
  window.__cfwF7VoiceRec = (on) => { uiStore.voiceRecording = !!on; };

  const app = createApp(App);
  app.mount(host);
  bumpUI();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountUI);
} else {
  mountUI();
}
