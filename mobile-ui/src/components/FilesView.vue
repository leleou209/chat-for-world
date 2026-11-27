<template>
  <div id="view-files" class="view active" data-view="files">
    <div class="cfw-page-inner">
      <!-- 搜索 + 列表/网格切换 -->
      <div class="cfw-card" style="padding:7px 10px;margin-bottom:10px;display:flex;align-items:center;gap:8px;border-radius:14px">
        <Search :size="16" style="color:var(--cfw-muted);flex:none" />
        <input
          id="fileSearchInput"
          :value="state.fileQuery"
          placeholder="按文件名搜索…"
          style="flex:1;min-width:0;border:0;background:transparent;outline:none;color:var(--cfw-ink);font-size:13.5px"
          @input="onSearch"
        />
        <button
          class="cfw-icon-btn"
          :class="{ active: state.fileViewMode === 'list' }"
          style="width:32px;height:32px;border-radius:9px"
          type="button"
          data-action="set-file-view"
          data-mode="list"
          title="列表视图"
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
          title="网格视图"
          @click="setView('grid')"
        >
          <LayoutGrid :size="16" />
        </button>
      </div>

      <!-- 类型筛选条 -->
      <div class="cfw-scroll-strip">
        <button
          v-for="t in typeFilters"
          :key="t.key"
          class="cfw-chip-btn"
          :class="{ active: state.fileFilter === t.key }"
          type="button"
          :data-file-filter="t.key"
          @click="setFilter(t.key)"
        >
          {{ t.label }}
        </button>
        <button
          v-for="f in sessionFriends"
          :key="f.id"
          class="cfw-chip-btn"
          :class="{ active: state.fileFilter === f.id }"
          type="button"
          :data-file-filter="f.id"
          @click="setFilter(f.id)"
        >
          {{ f.name }}
        </button>
      </div>

      <!-- 自定义文件夹条 -->
      <div class="cfw-scroll-strip">
        <button class="cfw-chip-btn" type="button" data-action="create-folder" @click="createFolder">
          <FolderPlus :size="14" /> 新建文件夹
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
          <Folder :size="13" /> {{ fld.name }} <span style="opacity:.7">{{ folderCount(fld.id) }}</span>
        </button>
      </div>

      <!-- 汇总范围栏 -->
      <div class="cfw-section-title" style="margin-top:4px">
        <span>{{ isLocal ? '本地全局文件库（跨全部账户）' : '当前云端工作区文件' }} · 共 {{ visibleFiles.length }} 项</span>
        <button
          v-if="activeFolder"
          class="cfw-btn danger sm"
          type="button"
          data-action="delete-folder"
          :data-folder-id="activeFolder.id"
          @click="deleteFolder(activeFolder.id)"
        >
          <Trash2 :size="12" /> 删除此文件夹
        </button>
      </div>

      <!-- 空态 -->
      <div v-if="!visibleFiles.length" class="cfw-empty-state qq-empty">
        <img src="assets/mascot-bubble-whale.png" alt="泡泡鲸" />
        <p v-if="activeFolder">文件夹「{{ activeFolder.name }}」暂无文件 · 点文件旁的文件夹按钮即可归档进来</p>
        <p v-else-if="isLocal">暂无本机文件 · 所有账户收发的图片与文件都会汇总于此</p>
        <p v-else>当前云端账户暂无文件 · 聊天中收发的媒体将自动保存在本机</p>
      </div>

      <!-- 网格视图 -->
      <div v-else-if="state.fileViewMode === 'grid'" class="cfw-file-grid file-grid">
        <article v-for="f in visibleFiles" :key="f.id" class="cfw-file-tile file-grid-tile">
          <div class="cfw-file-tile-media" @click="f.data && classify(f) === 'img' && preview(f.data)">
            <img v-if="classify(f) === 'img' && f.data" :src="f.data" :alt="f.name" />
            <Film v-else-if="classify(f) === 'video'" :size="28" />
            <Mic v-else-if="classify(f) === 'audio'" :size="28" />
            <FileText v-else :size="28" />
          </div>
          <div style="padding:8px 10px 4px">
            <div style="font-size:12.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">{{ f.name }}</div>
            <div style="font-size:10.5px;color:var(--cfw-muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
              {{ f.size || '' }}<template v-if="isLocal"> · {{ wsTag(f.workspaceId) }}</template>
            </div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 8px;gap:4px">
            <span v-if="folderName(f.folderId)" class="cfw-pill-tag neutral"><Folder :size="10" /> {{ folderName(f.folderId) }}</span>
            <span v-else></span>
            <div style="display:flex;gap:4px">
              <button class="cfw-icon-btn" style="width:28px;height:28px;border-radius:8px" type="button" data-action="move-file-folder" :data-file-key="f.id" title="移至文件夹" @click="moveFolder(f.id)">
                <FolderInput :size="14" />
              </button>
              <button v-if="f.data" class="cfw-icon-btn" style="width:28px;height:28px;border-radius:8px" type="button" data-action="download-file" :data-file-id="f.fileId || ''" :data-file-name="f.name" @click="download(f)">
                <Download :size="14" />
              </button>
            </div>
          </div>
        </article>
      </div>

      <!-- 列表视图 -->
      <div v-else class="cfw-inset-list file-list">
        <article v-for="f in visibleFiles" :key="f.id" class="cfw-list-row file-card" style="cursor:default">
          <img
            v-if="classify(f) === 'img' && f.data"
            :src="f.data"
            :alt="f.name"
            style="width:42px;height:42px;border-radius:10px;object-fit:cover;flex:none;cursor:zoom-in"
            @click="preview(f.data)"
          />
          <div v-else class="cfw-icon-btn" style="width:42px;height:42px;border-radius:11px;background:var(--cfw-accent-soft);color:var(--f7-theme-color)">
            <Film v-if="classify(f) === 'video'" :size="19" />
            <Mic v-else-if="classify(f) === 'audio'" :size="19" />
            <FileText v-else :size="19" />
          </div>

          <div class="cfw-row-main">
            <div class="cfw-row-title" style="display:block">{{ f.name }}</div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;margin-top:4px;font-size:11px;color:var(--cfw-muted)">
              <span v-if="isLocal" class="cfw-pill-tag file-ws-tag">{{ wsTag(f.workspaceId) }}</span>
              <span v-if="folderName(f.folderId)" class="cfw-pill-tag neutral file-folder-tag"><Folder :size="10" /> {{ folderName(f.folderId) }}</span>
              <span v-if="f.status" class="cfw-pill-tag neutral">{{ f.status }}</span>
              <span>{{ f.size || '' }}</span>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:5px;flex:none">
            <button class="cfw-icon-btn" style="width:32px;height:32px;border-radius:9px" type="button" data-action="move-file-folder" :data-file-key="f.id" title="移至文件夹" @click="moveFolder(f.id)">
              <FolderInput :size="15" />
            </button>
            <button v-if="f.data" class="cfw-icon-btn" style="width:32px;height:32px;border-radius:9px" type="button" data-action="download-file" :data-file-id="f.fileId || ''" :data-file-name="f.name" @click="download(f)">
              <Download :size="15" />
            </button>
            <button v-else-if="f.fileId && (String(f.status || '').includes('等待下载') || String(f.status || '').includes('失败'))" class="cfw-icon-btn" style="width:32px;height:32px;border-radius:9px" type="button" data-action="pull-attachment" :data-file-id="f.fileId" @click="pull(f.fileId)">
              <Download :size="15" />
            </button>
            <button v-if="f.data" class="cfw-icon-btn" style="width:32px;height:32px;border-radius:9px" type="button" data-action="share-file" :data-file-id="f.fileId || ''" @click="share(f.fileId)">
              <Share2 :size="15" />
            </button>
          </div>
        </article>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Download, FileText, Film, Folder, FolderInput, FolderPlus, LayoutGrid, List, Mic, Search, Share2, Trash2 } from 'lucide-vue-next';
import { bumpUI, eng, uiStore } from '../store';

const state = computed(() => { void uiStore.tick; return { ...(eng()?.state || {}) }; });
const isLocal = computed(() => state.value.activeWsId === 'local');

const typeFilters = [
  { key: 'all', label: '全部' },
  { key: 'img', label: '图片' },
  { key: 'video', label: '视频' },
  { key: 'doc', label: '文档' },
  { key: 'downloads', label: '下载' },
  { key: 'shares', label: '我的共享' }
];

const sessionFriends = computed(() => (state.value.friends || []).filter(f => state.value.sessions[f.id]));
const wsScoped = computed(() => {
  uiStore.tick;
  return isLocal.value ? (state.value.files || []) : (state.value.files || []).filter(f => f.workspaceId === state.value.activeWsId);
});

const activeFolder = computed(() => {
  const flt = String(state.value.fileFilter || '');
  if (!flt.startsWith('folder:')) return null;
  const fid = flt.slice(7);
  return (state.value.folders || []).find(x => x.id === fid) || null;
});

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

function classify(f) { return eng()?.classifyMobileFile(f) || 'doc'; }
function wsTag(wsId) { return eng()?.fileWorkspaceTag(wsId) || '本地'; }
function folderName(fid) { return (state.value.folders || []).find(x => x.id === fid)?.name || ''; }
function folderCount(fid) { return wsScoped.value.filter(x => x.folderId === fid).length; }
function setView(m) { eng().state.fileViewMode = m; bumpUI(); }
function setFilter(k) { eng().state.fileFilter = k; bumpUI(); }
function onSearch(ev) { eng().state.fileQuery = ev.target.value; bumpUI(); }
function createFolder() { eng()?.createMobileFolder(); }
function deleteFolder(id) { eng()?.deleteMobileFolder(id); }
function moveFolder(id) { eng()?.openMoveFileFolderModal(id); }
function download(f) { eng()?.downloadMobileFile(f.fileId || '', f.name); }
function pull(fid) { eng()?.pullAttachment(fid); }
function share(fid) { eng()?.shareMobileAttachment(fid); }
function preview(src) { uiStore.lightboxSrc = src; }
</script>
