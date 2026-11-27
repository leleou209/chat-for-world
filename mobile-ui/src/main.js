import { createApp } from 'vue';
import Framework7 from 'framework7/lite-bundle';
import Framework7Vue, { registerComponents } from 'framework7-vue/bundle';
import 'framework7/css/bundle';
import './styles/theme.css';

import App from './App.vue';
import { bumpUI, closeUiModal, openUiModal, showUiToast, uiStore } from './store';

Framework7.use(Framework7Vue);

function mountF7UI() {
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
  registerComponents(app);
  app.mount(host);
  bumpUI();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountF7UI);
} else {
  mountF7UI();
}
