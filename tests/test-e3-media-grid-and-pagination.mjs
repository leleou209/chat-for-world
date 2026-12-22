#!/usr/bin/env node
// chat for world · E3 长列表窗口化分页 + 多图宫格 + 发图轻压缩 + 极小模糊缩略图回归门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const P = require('../shared/chat-media-perf.js');

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 5).join('\n      ')}`);
  }
}

await gate('shared/chat-media-perf：万级消息分页切片与 200 条滑动窗口裁剪', async () => {
  const msgs = Array.from({ length: 10000 }, (_, i) => ({
    mid: `m:${i}`,
    who: i % 2 === 0 ? 'me' : 'them',
    text: i === 4200 ? 'needle-hit' : `msg-${i}`,
    ts: 1700000000000 + i * 1000
  }));

  const t0 = performance.now();
  let win = P.createWindowState(msgs.length);
  assert.equal(win.startIdx, 9950);
  assert.equal(win.endIdx, 10000);
  assert.equal(win.hiddenBefore, 9950);
  assert.equal(win.hiddenAfter, 0);

  const s0 = P.sliceWindowEntries(msgs, win);
  assert.equal(s0.entries.length, 50);
  assert.equal(s0.entries[0].i, 9950);
  assert.equal(s0.entries[49].i, 9999);

  // 连续上滑 3 页到达 200 条上限：[9800, 10000]
  for (let k = 0; k < 3; k++) win = P.shiftWindowOlder(win, msgs.length);
  assert.equal(win.startIdx, 9800);
  assert.equal(win.endIdx, 10000);
  assert.equal(win.endIdx - win.startIdx, 200);
  assert.equal(win.hiddenAfter, 0);

  // 第 4 页继续上滑触发滑动裁剪：[9750, 9950]，总渲染条数严格锁定 <= 200
  win = P.shiftWindowOlder(win, msgs.length);
  assert.equal(win.startIdx, 9750);
  assert.equal(win.endIdx, 9950);
  assert.equal(win.endIdx - win.startIdx, 200);
  assert.equal(win.hiddenBefore, 9750);
  assert.equal(win.hiddenAfter, 50);

  // 下滑回到最新页：[9800, 10000]
  win = P.shiftWindowNewer(win, msgs.length);
  assert.equal(win.startIdx, 9800);
  assert.equal(win.endIdx, 10000);
  assert.equal(win.hiddenAfter, 0);

  // 指定索引跳转窗口居中
  const centered = P.centerWindowOnIndex(msgs.length, 4200);
  assert.ok(centered.startIdx <= 4200 && centered.endIdx > 4200);
  assert.ok((centered.endIdx - centered.startIdx) <= P.MAX_DOM_WINDOW);

  // 搜索模式检索 10,000 条
  const searched = P.sliceWindowEntries(msgs, win, { query: 'needle-hit' });
  assert.equal(searched.entries.length, 1);
  assert.equal(searched.entries[0].i, 4200);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 100, `万级分页切片耗时过高: ${elapsedMs.toFixed(2)}ms`);
});

await gate('shared/chat-media-perf：多图 2/3/4/9 宫格聚合、上限拆分与隔离边界', async () => {
  assert.equal(P.computeGridColumns(1), 1);
  assert.equal(P.computeGridColumns(2), 2);
  assert.equal(P.computeGridColumns(3), 3);
  assert.equal(P.computeGridColumns(4), 2);
  assert.equal(P.computeGridColumns(9), 3);

  const mkImg = (id, overrides = {}) => ({
    m: {
      mid: id,
      who: 'me',
      text: '[图片]',
      img: 'data:image/jpeg;base64,/9j/4AAQ',
      ts: 1700000000000,
      ...overrides
    },
    i: Number(id.replace(/\D/g, '')) || 0
  });

  // 11 张连续图片拆成 9 + 2 两组宫格
  const eleven = Array.from({ length: 11 }, (_, idx) => mkImg(`m${idx}`, { ts: 1700000000000 + idx * 500 }));
  const grouped11 = P.groupConsecutiveMediaEntries(eleven);
  assert.equal(grouped11.length, 2);
  assert.equal(grouped11[0].kind, 'media-grid');
  assert.equal(grouped11[0].items.length, 9);
  assert.equal(grouped11[0].cols, 3);
  assert.equal(grouped11[1].kind, 'media-grid');
  assert.equal(grouped11[1].items.length, 2);
  assert.equal(grouped11[1].cols, 2);

  // 不同发送者 / 超时跨度 / 携带正文 / 多选模式均不合并
  const mixed = [
    mkImg('m1', { who: 'me', ts: 1700000000000 }),
    mkImg('m2', { who: 'them', ts: 1700000001000 }),
    mkImg('m3', { who: 'them', ts: 1700000500000 }),
    mkImg('m4', { who: 'them', ts: 1700000501000, text: '附带说明' })
  ];
  const groupedMixed = P.groupConsecutiveMediaEntries(mixed);
  assert.equal(groupedMixed.length, 4);
  assert.ok(groupedMixed.every(g => g.kind === 'single'));

  const batchDisabled = P.groupConsecutiveMediaEntries(eleven.slice(0, 4), { batchMode: true });
  assert.equal(batchDisabled.length, 4);
  assert.ok(batchDisabled.every(g => g.kind === 'single'));
});

await gate('shared/chat-media-perf：Canvas 轻压缩降体积、发送原图跳过与 <1.5KB 极小模糊缩略图', async () => {
  const scaled = P.computeScaledDimensions(4000, 3000, 1920);
  assert.deepEqual(scaled, { width: 1920, height: 1440, scaled: true });
  const unscaled = P.computeScaledDimensions(800, 600, 1920);
  assert.deepEqual(unscaled, { width: 800, height: 600, scaled: false });
  assert.equal(P.shouldKeepCompressed(5_000_000, 420_000, 4000, 3000, 1920), true);
  assert.equal(P.shouldKeepCompressed(12_000, 11_900, 600, 400, 1920), false);
  assert.equal(P.computeAspectRatioStyle({ width: 1920, height: 1080 }), 1.7778);
  assert.equal(P.computeAspectRatioStyle({ width: 100, height: 1000 }), 0.45);
  assert.equal(P.computeAspectRatioStyle({ width: 5000, height: 500 }), 2.2);

  // 在沙箱内模拟 Image + Canvas，验证 compressImageInCanvas 与 generateTinyBlurThumbnail
  const bigPayload = 'A'.repeat(40000);
  const fakeOrig = `data:image/png;base64,${bigPayload}`;
  const smallPayload = Buffer.alloc(600, 7).toString('base64');
  const tinyPayload = Buffer.alloc(420, 3).toString('base64');

  const canvasSizes = [];
  class FakeImage {
    set src(v) {
      this._src = v;
      this.naturalWidth = 3840;
      this.naturalHeight = 2160;
      this.width = 3840;
      this.height = 2160;
      if (this.onload) this.onload();
    }
  }
  const sandbox = {
    Image: FakeImage,
    document: {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        const c = {
          width: 0,
          height: 0,
          getContext() { return { drawImage() {} }; },
          toDataURL(mime, q) {
            canvasSizes.push({ w: c.width, h: c.height, mime, q });
            if (c.width <= 24 && c.height <= 24) return `data:image/jpeg;base64,${tinyPayload}`;
            return `data:${mime || 'image/jpeg'};base64,${smallPayload}`;
          }
        };
        return c;
      }
    },
    Uint8Array, Math, Number, String, Boolean, Object, Array, Promise, Error, Date
  };
  vm.createContext(sandbox);
  vm.runInContext(read('shared/chat-media-perf.js'), sandbox);
  const SP = sandbox.CFWChatMediaPerf;

  const compressed = await SP.compressImageInCanvas(fakeOrig, { maxDim: 1920, quality: 0.82, preferWebp: true });
  assert.equal(compressed.compressed, true);
  assert.equal(compressed.width, 1920);
  assert.equal(compressed.height, 1080);
  assert.ok(compressed.bytes < compressed.originalBytes * 0.1, '压缩后体积应显著下降');

  const original = await SP.compressImageInCanvas(fakeOrig, { sendOriginal: true });
  assert.equal(original.compressed, false);
  assert.equal(original.dataUrl, fakeOrig);

  const tiny = await SP.generateTinyBlurThumbnail(compressed.dataUrl);
  assert.ok(tiny && tiny.tiny === true);
  assert.equal(tiny.mime, 'image/jpeg');
  assert.equal(tiny.width, 3840);
  assert.equal(tiny.height, 2160);
  assert.ok(tiny.size < 1536, `极小模糊图应 < 1.5KB，实际 ${tiny.size}`);
  assert.ok(canvasSizes.some(s => s.w === 24 && s.h === 14), '应按 24px 长边等比缩放生成占位缩略图');
});

await gate('桌面/移动 net.js：tiny blur 缩略图元数据校验与越界拒收', async () => {
  for (const [relPath, globalName] of [
    ['client/renderer/js/net.js', 'NET'],
    ['mobile/net.js', 'MobileNet']
  ]) {
    const win = { addEventListener() {}, removeEventListener() {} };
    const ctx = {
      window: win,
      document: { visibilityState: 'visible', addEventListener() {} },
      navigator: { onLine: true },
      crypto: webcrypto,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
      WebSocket: { CLOSED: 3, CLOSING: 2 },
      AbortController,
      setTimeout, clearTimeout, Promise, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder,
      atob: v => Buffer.from(String(v), 'base64').toString('binary'),
      btoa: v => Buffer.from(String(v), 'binary').toString('base64'),
      console
    };
    vm.runInNewContext(read(relPath), ctx, { filename: relPath });
    const N = ctx.window[globalName];
    const baseMeta = {
      fileId: 'f:e3-thumb-test-1',
      kind: 'img',
      name: 'photo.jpg',
      mime: 'image/jpeg',
      size: 102400,
      totalChunks: 3,
      chunkSize: 48000,
      thumbnail: {
        mime: 'image/jpeg',
        dataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
        thumbDataUrl: 'data:image/jpeg;base64,/9j/4AAQ',
        size: 512,
        width: 1920,
        height: 1080,
        tiny: true
      }
    };
    assert.equal(N.validateAttachmentMeta(baseMeta), null, `${relPath} 应接受合法 tiny blur 缩略图`);
    assert.ok(N.validateAttachmentMeta({
      ...baseMeta,
      thumbnail: { ...baseMeta.thumbnail, width: 0 }
    }), `${relPath} 应拒绝非法宽高`);
    assert.ok(N.validateAttachmentMeta({
      ...baseMeta,
      thumbnail: { ...baseMeta.thumbnail, thumbDataUrl: 'data:image/svg+xml;base64,AAAA' }
    }), `${relPath} 应拒绝非法 thumbDataUrl`);
  }
});

await gate('桌面端 app.js：万级消息仅渲染 50 条窗口、上滑裁剪 <=200、宫格与模糊占位符渲染', async () => {
  const deskSrc = read('client/renderer/js/app.js');
  const deskHtml = read('client/renderer/index.html');
  assert.ok(deskHtml.includes('js/chat-media-perf.js'), '桌面端 index.html 必须加载 chat-media-perf.js');
  assert.ok(deskHtml.includes('id="mediaPreviewOriginalChk"'), '桌面端预览弹窗必须含发送原图复选框');

  function makeEl(tag = 'div') {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: '',
      _innerHTML: '',
      textContent: '',
      style: {},
      dataset: {},
      children: [],
      classList: {
        _set: new Set(),
        toggle(c, force) { if (force === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (force) this._set.add(c); else this._set.delete(c); },
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); }
      },
      scrollTop: 0,
      scrollHeight: 1200,
      clientHeight: 500,
      appendChild(node) { this.children.push(node); },
      addEventListener() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { top: 0, bottom: 50 }; }
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return this._innerHTML; },
      set(v) { this._innerHTML = String(v ?? ''); if (!this._innerHTML) this.children = []; }
    });
    return el;
  }
  const box = makeEl('div');
  const countEl = makeEl('span');
  const els = { messages: box, chatSearchCount: countEl };

  const startFn = deskSrc.indexOf('function renderMessages(');
  const endFn = deskSrc.indexOf('let MIDSEQ=0;');
  const winBlockStart = deskSrc.indexOf('/* ---------- 2. Long-Conversation Windowed Pagination');
  const winBlockEnd = deskSrc.indexOf('/* ---------- 3. Burn-After-Read');
  assert.ok(startFn > 0 && endFn > startFn && winBlockStart > 0 && winBlockEnd > winBlockStart);

  const longMsgs = Array.from({ length: 10000 }, (_, i) => ({
    mid: `m-${i}`,
    who: i % 2 === 0 ? 'me' : 'them',
    text: `hello-${i}`,
    t: '12:00',
    ts: 1700000000000 + i * 1000
  }));

  const sandbox = {
    window: { CFWChatMediaPerf: P, __desktopChatSearch: '' },
    CFWChatMediaPerf: P,
    $: id => els[id] || null,
    document: { createElement: tag => makeEl(tag) },
    requestAnimationFrame: () => {},
    setTimeout,
    clearTimeout,
    Date, Math, Number, String, Boolean, Array, Object, Set, Map, JSON,
    current: 'alice',
    me: { fp: 'fp-me', space: {} },
    sessions: { alice: { msgs: longMsgs } },
    friend: () => ({ id: 'alice', name: 'Alice', group: false }),
    bindMessagesScroll() {},
    captureMessagesScrollAnchor() { return null; },
    restoreMessagesScrollAnchor() { return false; },
    isMessagesAtBottom() { return true; },
    updateScrollBottomBtn() {},
    updateDesktopMentionJumpBtn() {},
    desktopDayKey() { return '2026-12-22'; },
    desktopDateLabel() { return ''; },
    formatGapTime() { return ''; },
    avatarHTML() { return '<i>av</i>'; },
    currentDisplayNick() { return 'Me'; },
    avatarOf() { return {}; },
    esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    tDesk: (_k, fb) => fb,
    safeMediaUrl: u => (typeof u === 'string' && /^data:image\//.test(u) ? u : ''),
    safeDownloadUrl: () => '',
    attachmentThumbnailData: meta => meta?.thumbnail?.thumbDataUrl || meta?.thumbnail?.dataUrl || null,
    scheduleDesktopProgressiveImagePull() {},
    getDesktopMentionRenderOpts: () => ({}),
    rcpt: () => '',
    rcptStateOf: () => 'delivered',
    MSG_TAIL_SVG: '',
    chatPinnedToBottom: true,
    chatScrollUnread: 0
  };
  vm.createContext(sandbox);
  vm.runInContext(deskSrc.slice(winBlockStart, winBlockEnd), sandbox);
  vm.runInContext(deskSrc.slice(startFn, endFn), sandbox);

  sandbox.renderMessages({ scrollMode: 'bottom' });
  const msgNodes0 = box.children.filter(c => String(c.className).includes('msg-row'));
  assert.equal(msgNodes0.length, 50, '万级消息首屏必须仅渲染 50 条 DOM');
  assert.ok(box.children.some(c => String(c.className).includes('load-earlier-btn')), '首屏应展示加载更早按钮');

  // 连续上滑 5 次，窗口超过 200 条后必须裁剪在 200 以内并渲染 load-newer-btn
  for (let k = 0; k < 5; k++) sandbox.loadEarlierMsgs();
  const msgNodes5 = box.children.filter(c => String(c.className).includes('msg-row'));
  assert.equal(msgNodes5.length, 200, '滑过 200 条后 DOM 节点必须裁剪锁定为 200');
  assert.ok(box.children.some(c => String(c.className).includes('load-newer-btn')), '裁剪后应展示下方较新消息入口');

  // 多图宫格 + 极小模糊缩略图渲染验证
  sandbox.sessions.bob = {
    msgs: [
      { mid: 'g1', who: 'me', text: '[图片]', img: 'data:image/jpeg;base64,/9j/4AAQ', ts: 1700000001000, t: '12:01', attachment: { kind: 'img', transferState: 'complete' } },
      { mid: 'g2', who: 'me', text: '[图片]', img: 'data:image/jpeg;base64,/9j/4AAQ', ts: 1700000002000, t: '12:01', attachment: { kind: 'img', transferState: 'complete' } },
      { mid: 'g3', who: 'me', text: '[图片]', img: 'data:image/jpeg;base64,/9j/4AAQ', ts: 1700000003000, t: '12:01', attachment: { kind: 'img', transferState: 'complete' } },
      { mid: 'b1', who: 'them', text: '[图片]', ts: 1700000099000, t: '12:05', attachment: { fileId: 'f:blur-1', kind: 'img', transferState: 'ready', thumbnail: { mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/4AAQ', thumbDataUrl: 'data:image/jpeg;base64,/9j/4AAQ', width: 1600, height: 900, tiny: true } } }
    ]
  };
  sandbox.current = 'bob';
  sandbox.renderMessages({ scrollMode: 'bottom' });
  const bobNodes = box.children.filter(c => String(c.className).includes('msg-row'));
  assert.equal(bobNodes.length, 2, '3 张连发图应聚合成 1 个宫格气泡 + 1 个模糊占位气泡');
  assert.ok(bobNodes[0].innerHTML.includes('msg-media-grid cols-3'), '3 张连图必须使用 cols-3 宫格');
  assert.ok(bobNodes[1].innerHTML.includes('msg-thumb-blur') && bobNodes[1].innerHTML.includes('aspect-ratio:1.7778'), '极小模糊占位必须防塌陷保留宽高比');
});

await gate('移动端双层架构（mobile/app.js + ChatDetailPane.vue + ModalsLayer.vue + theme.css）接线核验', async () => {
  const mobHtml = read('mobile/index.html');
  const mobApp = read('mobile/app.js');
  const chatVue = read('mobile-ui/src/components/ChatDetailPane.vue');
  const modalsVue = read('mobile-ui/src/components/ModalsLayer.vue');
  const themeCss = read('mobile-ui/src/styles/theme.css');

  assert.ok(mobHtml.includes('src="chat-media-perf.js"'), 'mobile/index.html 必须引入 chat-media-perf.js');
  assert.ok(mobApp.includes('compressImageInCanvas') && mobApp.includes('generateTinyBlurThumbnail'), 'mobile/app.js 必须接入压缩与极小模糊缩略图');
  assert.ok(mobApp.includes('scheduleMobileProgressiveImagePull') && mobApp.includes('confirmMobileMediaSend'), 'mobile/app.js 必须导出渐进拉图与发送预览');
  assert.ok(chatVue.includes('cfw-media-grid') && chatVue.includes('is-blur-thumb') && chatVue.includes('hiddenNewerCount') && chatVue.includes('scrollend'), 'ChatDetailPane.vue 必须支持宫格、模糊占位、窗口化与 scrollend 自动翻页');
  assert.ok(modalsVue.includes("modal.type === 'media-send-preview'") && modalsVue.includes('media.sendOriginal'), 'ModalsLayer.vue 必须含发图预览与原图选项');
  assert.ok(themeCss.includes('content-visibility: auto') && themeCss.includes('.cfw-media-grid'), 'theme.css 必须包含 content-visibility 与多图宫格样式');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nSummary: ${gates.length - failed.length}/${gates.length} gates passed`);
if (failed.length) {
  for (const f of failed) console.log(`  FAILED: ${f.name} — ${f.error}`);
  process.exit(1);
}
console.log('PASS  [E3 媒体体验与万级长列表性能] 分页窗口化/多图宫格/轻压缩/极小模糊缩略图全部通过');
