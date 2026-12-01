<template>
  <nav class="cfw-tabbar bottom-nav" aria-label="主导航">
    <button
      v-for="nav in NAV_PAGES"
      :key="nav.id"
      class="cfw-tab-item nav-item"
      :class="{ active: activePage === nav.id }"
      type="button"
      :data-nav="nav.id"
      @click="goPage(nav.id)"
    >
      <component :is="iconMap[nav.icon] || MessageCircle" :size="compact ? 20 : 21" :stroke-width="activePage === nav.id ? 2.2 : 1.8" />
      <span>{{ tabLabel(nav) }}</span>
      <span v-if="nav.id === 'chat' && totalUnread > 0" class="cfw-tab-badge nav-badge">
        {{ totalUnread > 99 ? '99+' : totalUnread }}
      </span>
    </button>
  </nav>
</template>

<script setup>
import { computed } from 'vue';
import { Folder, MessageCircle, Sparkles, Users } from 'lucide-vue-next';
import { NAV_PAGES } from '../config/uiSchema';
import { eng, t, uiStore } from '../store';

defineProps({
  activePage: { type: String, default: 'chat' },
  totalUnread: { type: Number, default: 0 },
  compact: { type: Boolean, default: false }
});

const iconMap = {
  chat: MessageCircle,
  contacts: Users,
  space: Sparkles,
  files: Folder
};

function tabLabel(nav) {
  const key = 'nav.' + nav.id;
  const translated = t(key);
  if (translated && translated !== key) return translated;
  return nav.label;
}

function goPage(p) { eng()?.setPage(p); }
</script>
