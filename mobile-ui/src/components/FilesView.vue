<template>
  <div id="view-files" class="view active" data-view="files">
    <div class="cfw-page-inner">
      <!-- 紧凑双行顶栏 Row 1：搜索 + 视图切换 + 文件夹/联系人筛选弹窗按钮 -->
      <div class="cfw-card" style="padding:7px 10px;margin-bottom:9px;display:flex;align-items:center;gap:6px;border-radius:14px">
        <Search :size="16" style="color:var(--tg-muted);flex:none" />
        <input
          id="fileSearchInput"
          :value="state.fileQuery"
          :placeholder="tr('按文件名搜索…', 'Search files by name…')"
          style="flex:1;min-width:0;border:0;background:transparent;outline:none;color:var(--tg-ink);font-size:14px"
          @input="onSearch"
        />
        <button
          class="cfw-icon-btn"
          :class="{ active: state.fileViewMode === 'list' }"
          style="width:32px;height:32px;border-radius:9px"
          type="button"
          data-action="set-file-view"
          data-mode="list"
          :aria-label="tr('列表视图', 'List view')"
          :title="tr('列表视图', 'List view')"
          @click="setView('list')"
        >
          <List :size="16" />
        </button>
        <button
          class="cfw-icon-btn"
          :class="{ active: state.fileViewMode === 'grid' }"
          style="width:32px;height:32px;border-radius:9px"
          type="button"
          data-action="set-file-view"
          data-mode="grid"
          :aria-label="tr('网格视图', 'Grid view')"
          :title="tr('网格视图', 'Grid view')"
          @click="setView('grid')"
        >
          <LayoutGrid :size="16" />
        </button>
        <button
          class="cfw-icon-btn"
          :class="{ active: hasSecondaryFilter }"
          style="width:32px;height:32px;border-radius:9px"
          type="button"
          data-action="open-files-filter"
          :aria-label="tr('文件夹与好友筛选', 'Folders & Contact Filter')"
          :title="tr('管理文件夹 / 按好友筛选', 'Folders & Contact Filter')"
          @click="openFilterSheet"
        >
          <SlidersHorizontal :size="16" />
        </button>
      </div>

      <!-- 紧凑双行顶栏 Row 2：单一横向筛选条（类型 + 自定义文件夹） -->
      <div class="cfw-scroll-strip" style="margin-bottom:4px">
        <button
          v-for="tf in typeFilters"
          :key="tf.key"
          class="cfw-chip-btn"
          :class="{ active: state.fileFilter === tf.key }"
          type="button"
          :data-file-filter="tf.key"
          @click="setFilter(tf.key)"
        >
          {{ tf.label }}
        </button>
        <button
          v-for="fld in state.folders"
          :key="fld.id"
          class="cfw-chip-btn"
          :class="{ active: state.fileFilter === 'folder:' + fld.id }"
          type="button"
          :data-file-filter="'folder:' + fld.id"
          @click="setFilter('folder:' + fld.id)"
        >
          <Folder :size="12" /> {{ fld.name }}
        </button>
      </div>

      <!-- 单行轻量范围提示（铁律 6：本地看全机，云端看本区） -->
      <div class="cfw-files-caption">
        <span>{{ scopeCaption }}</span>
        <button v-if="state.fileFilter !== 'all'" class="cfw-link-btn" type="button" @click="setFilter('all')">{{ tr('重置筛选', 'Reset') }}</button>
      </div>

      <!-- 空态 -->
      <div v-if="!visibleFiles.length" class="cfw-empty-state qq-empty">
        <div class="cfw-empty-medallion">
          <span class="cfw-empty-ripple r1" aria-hidden="true"></span>
          <span class="cfw-empty-ripple r2" aria-hidden="true"></span>
          <img src="assets/empty-ocean-whale.jpg" alt="泡泡鲸" />
        </div>
        <p v-if="activeFolder">{{ tr(`文件夹「${activeFolder.name}」暂无文件 · 点文件旁的「⋯」即可归档进来`, `No files in "${activeFolder.name}" yet`) }}</p>
        <p v-else-if="isLocal">{{ tr('暂无本机文件 · 所有账户收发的图片与文件都会汇总于此', t('files.empty')) }}</p>
        <p v-else>{{ tr('当前云端账户暂无文件 · 聊天中收发的媒体将自动保存在本机', t('files.empty')) }}</p>
      </div>

      <!-- 网格视图（每项最多 2 颗按钮：1 主动作 + 1 ⋯ 溢出菜单） -->
      <div v-else-if="state.fileViewMode === 'grid'" class="cfw-file-grid file-grid">
        <article v-for="f in visibleFiles" :key="f.id" class="cfw-file-tile file-grid-tile">
          <div class="cfw-file-tile-media" @click="f.data && classify(f) === 'img' && preview(f.data)">
            <img v-if="classify(f) === 'img' && f.data" :src="f.data" :alt="f.name" />
            <Film v-else-if="classify(f) === 'video'" :size="28" />
            <Mic v-else-if="classify(f) === 'audio'" :size="28" />
            <FileText v-else :size="28" />
          </div>
          <div style="padding:8px 10px 4px">
            <div class="cfw-ellipsis" style="font-size:13px;font-weight:700">{{ f.name }}</div>
            <div class="cfw-ellipsis" style="font-size:11px;color:var(--tg-muted);margin-top:2px">
              {{ f.size || '' }}<template v-if="isLocal"> · {{ wsTag(f.workspaceId) }}</template>
            </div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 8px;gap:4px">
            <span v-if="folderName(f.folderId)" class="cfw-pill-tag neutral"><Folder :size="10" /> {{ folderName(f.folderId) }}</span>
            <span v-else></span>
            <div style="display:flex;gap:4px">
              <button
                v-if="primaryAction(f)"
                class="cfw-icon-btn soft"
                style="width:32px;height:32px;border-radius:8px"
                type="button"
                :data-action="primaryAction(f).action"
                :data-file-id="f.fileId || ''"
                :data-file-name="f.name"
                :aria-label="primaryAction(f).label"
                :title="primaryAction(f).label"
                @click="runPrimary(f)"
              >
                <component :is="primaryAction(f).icon" :size="15" />
              </button>
              <button
                class="cfw-icon-btn soft"
                style="width:32px;height:32px;border-radius:8px"
                type="button"
                data-action="open-file-more"
                :data-file-key="f.id"
                aria-label="更多文件操作"
                @click="openFileMore(f)"
              >
                <MoreHorizontal :size="15" />
              </button>
            </div>
          </div>
        </article>
      </div>

      <!-- 列表视图（每行最多 2 颗按钮：1 上下文主动作 + 1 ⋯ 溢出菜单） -->
      <div v-else class="cfw-inset-list file-list">
        <article v-for="f in visibleFiles" :key="f.id" class="cfw-list-row file-card" style="cursor:default">
          <img
            v-if="classify(f) === 'img' && f.data"
            :src="f.data"
            :alt="f.name"
            style="width:44px;height:44px;border-radius:11px;object-fit:cover;flex:none;cursor:zoom-in"
            @click="preview(f.data)"
          />
          <div v-else class="cfw-icon-btn" style="width:44px;height:44px;border-radius:12px;background:var(--tg-accent-soft);color:var(--tg-accent-ink)">
            <Film v-if="classify(f) === 'video'" :size="20" />
            <Mic v-else-if="classify(f) === 'audio'" :size="20" />
            <FileText v-else :size="20" />
          </div>

          <div class="cfw-row-main">
            <div class="cfw-row-title cfw-ellipsis">{{ f.name }}</div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px;font-size:11.5px;color:var(--tg-muted)">
              <span v-if="isLocal" class="cfw-pill-tag file-ws-tag">{{ wsTag(f.workspaceId) }}</span>
              <span v-if="folderName(f.folderId)" class="cfw-pill-tag neutral file-folder-tag"><Folder :size="10" /> {{ folderName(f.folderId) }}</span>
              <span v-if="f.status" class="cfw-pill-tag neutral">{{ f.status }}</span>
              <span>{{ f.size || '' }}</span>
            </div>
            <div v-if="showProgress(f)" class="cfw-progress">
              <div class="cfw-progress-bar" :style="{ width: Math.max(0, Math.min(100, Number(f.progress || 0))) + '%' }"></div>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:4px;flex:none">
            <button
              v-if="primaryAction(f)"
              class="cfw-icon-btn soft"
              style="width:34px;height:34px;border-radius:9px"
              type="button"
              :data-action="primaryAction(f).action"
              :data-file-id="f.fileId || ''"
              :data-file-name="f.name"
              :aria-label="primaryAction(f).label"
              :title="primaryAction(f).label"
              @click="runPrimary(f)"
            >
              <component :is="primaryAction(f).icon" :size="15" />
            </button>
            <button
              class="cfw-icon-btn soft"
              style="width:34px;height:34px;border-radius:9px"
              type="button"
              data-action="open-file-more"
              :data-file-key="f.id"
              aria-label="更多文件操作"
              @click="openFileMore(f)"
            >
              <MoreHorizontal :size="16" />
            </button>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Download, FileText, Film, Folder, LayoutGrid, List, Mic, MoreHorizontal, Pause, Play, RotateCw, Search, SlidersHorizontal } from 'lucide-vue-next';
import { bumpUI, eng, openUiModal, t, tr, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');

const typeFilters = computed(() => [
  { key: 'all', label: t('contacts.all') },
  { key: 'img', label: tr('图片', 'Images') },
  { key: 'video', label: tr('视频', 'Videos') },
  { key: 'doc', label: tr('文档', 'Docs') },
  { key: 'downloads', label: tr('下载', 'Downloads') },
  { key: 'shares', label: tr('我的共享', 'Shared') }
]);

const wsScoped = computed(() => {
  void uiStore.tick;
  return isLocal.value ? (state.value.files || []) : (state.value.files || []).filter(f => f.workspaceId === state.value.activeWsId);
});

const activeFolder = computed(() => {
  const flt = String(state.value.fileFilter || '');
  if (!flt.startsWith('folder:')) return null;
  const fid = flt.slice(7);
  return (state.value.folders || []).find(x => x.id === fid) || null;
});

const activeFriendFilter = computed(() => {
  const flt = String(state.value.fileFilter || '');
  if (['all', 'img', 'video', 'doc', 'audio', 'downloads', 'shares'].includes(flt) || flt.startsWith('folder:')) return null;
  return (state.value.friends || []).find(f => f.id === flt) || null;
});

const hasSecondaryFilter = computed(() => !!activeFolder.value || !!activeFriendFilter.value);

const visibleFiles = computed(() => {
  const e = eng();
  const flt = String(state.value.fileFilter || 'all');
  const q = String(state.value.fileQuery || '').trim().toLowerCase();
  const byFilter = wsScoped.value.filter(f => {
    if (flt === 'all') return true;
    if (['img', 'video', 'doc', 'audio'].includes(flt)) return e?.classifyMobileFile(f) === flt;
    if (flt === 'downloads') return f.direction === 'download';
    if (flt === 'shares') return f.direction === 'share';
    if (flt.startsWith('folder:')) return f.folderId === flt.slice(7);
    return f.session === flt;
  });
  return q ? byFilter.filter(f => String(f.name || '').toLowerCase().includes(q) || String(f.meta || '').toLowerCase().includes(q)) : byFilter;
});

const scopeCaption = computed(() => {
  const base = isLocal.value ? tr('本地全局文件库（跨全部账户）', 'Local File Library (All Workspaces)') : tr('当前云端工作区文件', 'Current Workspace Files');
  if (activeFolder.value) return tr(`文件夹「${activeFolder.value.name}」 · ${visibleFiles.value.length} 项`, `Folder "${activeFolder.value.name}" · ${visibleFiles.value.length} items`);
  if (activeFriendFilter.value) {
    const fn = isLocal.value ? (activeFriendFilter.value.localNick || activeFriendFilter.value.name) : (activeFriendFilter.value.cloudNick || activeFriendFilter.value.name);
    return tr(`来自「${fn}」 · ${visibleFiles.value.length} 项`, `From "${fn}" · ${visibleFiles.value.length} items`);
  }
  return tr(`${base} · 共 ${visibleFiles.value.length} 项`, `${base} · ${visibleFiles.value.length} items`);
});

function classify(f) { return eng()?.classifyMobileFile(f) || 'doc'; }
function wsTag(wsId) { return eng()?.fileWorkspaceTag(wsId) || '本地'; }
function folderName(fid) { return (state.value.folders || []).find(x => x.id === fid)?.name || ''; }
function canPullFile(f) { return !f.data && !!f.fileId && (String(f.status || '').includes('等待下载') || String(f.status || '').includes('失败')); }
function showProgress(f) { return /(下载中|共享中|暂停|排队|等待对方)/.test(String(f.status || '')); }
function txInfo(f) {
  if (!f.fileId) return null;
  const e = eng();
  const task = e?.mobileAttachmentTask?.(f.fileId);
  const rawTx = window.MobileNet?.attachmentTx?.[f.fileId];
  const tx = rawTx && !rawTx.cancelled && rawTx.state !== 'complete' && rawTx.state !== 'cancelled' ? rawTx : null;
  if (!task && !tx) return null;
  return { paused: !!(task?.paused || tx?.state === 'paused'), failed: String(f.status || '').includes('失败') };
}
function primaryAction(f) {
  const tx = txInfo(f);
  if (tx) {
    if (tx.failed) return { type: 'retry', action: 'retry-attachment', label: '重试传输', icon: RotateCw };
    if (tx.paused) return { type: 'resume', action: 'resume-attachment', label: '继续传输', icon: Play };
    return { type: 'pause', action: 'pause-attachment', label: '暂停传输', icon: Pause };
  }
  if (f.data) return { type: 'download', action: 'download-file', label: '下载文件', icon: Download };
  if (canPullFile(f)) return { type: 'pull', action: 'pull-attachment', label: '拉取原文件', icon: Download };
  return null;
}
function runPrimary(f) {
  const act = primaryAction(f);
  if (!act) return;
  if (act.type === 'retry') eng()?.retryMobileAttachment?.(f.fileId);
  else if (act.type === 'resume') eng()?.resumeMobileAttachment?.(f.fileId);
  else if (act.type === 'pause') eng()?.pauseMobileAttachment?.(f.fileId);
  else if (act.type === 'download') eng()?.downloadMobileFile(f.fileId || '', f.name);
  else if (act.type === 'pull') eng()?.pullAttachment(f.fileId);
}
function setView(m) { eng().state.fileViewMode = m; bumpUI(); }
function setFilter(k) { eng().state.fileFilter = k; bumpUI(); }
function onSearch(ev) { eng().state.fileQuery = ev.target.value; bumpUI(); }
function openFilterSheet() { openUiModal('files-filter'); }
function openFileMore(f) { openUiModal('file-more', { fileKey: f.id }); }
function preview(src) { uiStore.lightboxSrc = src; }
</script>
