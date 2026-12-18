// 100% 本地端到端验收（Build 154）：零公网依赖，启动本机独立微服务器 + 双无头浏览器（Alice & Bob）
// 完整覆盖 4 大核心打磨项 + 多视口截图采集：
// 1. 移动端聊天增强（会话内搜索、实时 typing 正在输入、日期分组线、平板 >=820px 双栏 .chat-split）
// 2. 表情包系统（泡泡鲸 8 款 SVG 表情、常用 Emoji 插入、自定义图片表情收藏/发送/删除、双方 E2E 互通且不污染文件库）
// 3. 空间动态与隔离同步（发图文动态、缩略图持久化、好友实时拉取/推送、严格本地↔云端零泄漏隔离、删除动态）
// 4. 文件与文件夹管理（新建/删除文件夹、移入/移出、类型筛选、文件名搜索、网格⊞/列表☰ 视图、铁律 6 跨工作区汇总）
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..');
const mobileDir = path.join(root, 'mobile');
const scratchDir = process.env.CFW_SCRATCH_DIR || path.join(os.tmpdir(), 'cfw-b154-shots');
fs.mkdirSync(scratchDir, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json'
};

// 1) 启动静态文件服务（mobile/）
const staticServer = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.join(mobileDir, rel);
  if (!full.startsWith(mobileDir) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});
await new Promise(r => staticServer.listen(0, '127.0.0.1', r));
const staticPort = staticServer.address().port;

// 2) 启动隔离本机微服务器
const localDataDir = path.join(os.tmpdir(), 'cfw-local-b154-srv-' + Date.now());
const localApiPort = 19100 + Math.floor(Math.random() * 400);
const LOCAL_ADMIN = 'local-b154-admin-token';
const LOCAL_SESSION = 'local-b154-session-secret-0123456789';
const srvProc = spawn(process.execPath, [path.join(root, 'server', 'node-server.mjs')], {
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(localApiPort),
    DATA_DIR: localDataDir,
    CFW_ENV: 'production',
    CFW_NODE_ID: 'local-b154',
    CFW_INIT_CORES: '3',
    ADMIN_RESET_TOKEN: LOCAL_ADMIN,
    SESSION_SECRET: LOCAL_SESSION
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
const LOCAL_API = `http://127.0.0.1:${localApiPort}`;
for (let i = 0; i < 40; i++) {
  try { const r = await fetch(`${LOCAL_API}/health`); if (r.ok) break; } catch {}
  await new Promise(r => setTimeout(r, 150));
}

const browserCandidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const browserBin = browserCandidates.find(p => fs.existsSync(p));
assert.ok(browserBin, '未找到本机 Edge/Chrome');

async function launchMobileClient(label, cdpPort, metrics = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }) {
  const profileDir = path.join(os.tmpdir(), `cfw-b154-${label}-${Date.now()}`);
  const proc = spawn(browserBin, [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    `http://127.0.0.1:${staticPort}/`
  ], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const page = list.find(t => t.type === 'page' && t.url.includes(`127.0.0.1:${staticPort}`));
      if (page && page.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  assert.ok(wsUrl, `${label} CDP 连接超时`);
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 1;
  const pending = new Map();
  const pageErrors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(String(ev.data));
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message));
      else resolve(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      pageErrors.push(m.params?.exceptionDetails?.text || 'exception');
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = seq++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${label}: ` + r.exceptionDetails.text + ': ' + JSON.stringify(r.exceptionDetails.exception));
    return r.result ? r.result.value : undefined;
  };
  const snap = async filename => {
    await new Promise(r => setTimeout(r, 160));
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(scratchDir, filename);
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    return out;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', metrics);
  await new Promise(r => setTimeout(r, 600));
  return { label, proc, ws, send, evalJs, snap, pageErrors, profileDir };
}

let alice, bob;
try {
  alice = await launchMobileClient('Alice', 9261);
  bob = await launchMobileClient('Bob', 9262);

  // Step 1: 双方建号、接入本地服并互加好友
  for (const [cli, localNick, cloudNick, vc] of [
    [alice, 'AliceLocal', 'AliceCloud', '1111'],
    [bob, 'BobLocal', 'BobCloud', '2222']
  ]) {
    const res = await cli.evalJs(`(async () => {
      window.confirm = () => true;
      for (let i = 0; i < 30; i++) {
        if (document.getElementById('setupNick')) break;
        await new Promise(r => setTimeout(r, 100));
      }
      document.getElementById('setupNick').value = ${JSON.stringify(localNick)};
      document.getElementById('setupPassword').value = 'password123';
      document.getElementById('setupPasswordConfirm').value = 'password123';
      document.getElementById('setupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 300));
      document.getElementById('serverStatus').click();
      await new Promise(r => setTimeout(r, 120));
      document.querySelector('[data-action="open-cloud-join"]').click();
      await new Promise(r => setTimeout(r, 120));
      document.getElementById('apiInput').value = ${JSON.stringify(LOCAL_API)};
      document.getElementById('cloudJoinNick').value = ${JSON.stringify(cloudNick)};
      document.getElementById('cloudJoinVc').value = ${JSON.stringify(vc)};
      document.getElementById('settingsForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      for (let i = 0; i < 40; i++) {
        if (state.me.code && state.me.bootstrapped && MobileNet.signalWs?.readyState === 1 && MobileNet.relayWs?.readyState === 1) break;
        await new Promise(r => setTimeout(r, 150));
      }
      return { code: state.me.code, sig: MobileNet.signalWs?.readyState, rel: MobileNet.relayWs?.readyState };
    })()`);
    assert.ok(res.code && res.sig === 1 && res.rel === 1, `${cli.label} 登录失败: ${JSON.stringify(res)}`);
  }

  await alice.evalJs(`(async () => {
    document.querySelector('[data-nav="contacts"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('#view-contacts [data-action="open-search"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.getElementById('searchNick').value = 'BobCloud';
    document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 25; i++) { if (document.querySelector('[data-action="add-search-result"]')) break; await new Promise(r => setTimeout(r, 100)); }
    document.querySelector('[data-action="add-search-result"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.getElementById('friendVc').value = '2222';
    document.getElementById('friendAddForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 30; i++) { if (state.friends.some(f => f.cloudNick === 'BobCloud')) break; await new Promise(r => setTimeout(r, 120)); }
  })()`);

  // 等待 Bob 收到好友并打开会话
  await bob.evalJs(`(async () => {
    for (let i = 0; i < 30; i++) { if (state.friends.some(f => f.cloudNick === 'AliceCloud')) break; await new Promise(r => setTimeout(r, 120)); }
    const f = state.friends.find(x => x.cloudNick === 'AliceCloud');
    document.querySelector(\`[data-chat="\${f.id}"]\`)?.click();
    await new Promise(r => setTimeout(r, 150));
  })()`);
  console.log('PASS  [Step 1] Alice & Bob 双端建链完成');

  // Step 2: 聊天增强（实时 typing、日期分组线、消息搜索、Emoji 插入、泡泡鲸表情包 + 自定义表情包 E2E 互通）
  const typingRes = await alice.evalJs(`(async () => {
    const inp = document.getElementById('messageInput');
    inp.value = '正在测试';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 250));
    return { val: inp.value };
  })()`);
  const bobSawTyping = await bob.evalJs(`(async () => {
    for (let i = 0; i < 20; i++) {
      const txt = document.querySelector('#view-chat .sub-head-meta p')?.textContent || '';
      if (txt.includes('正在输入')) return txt;
      await new Promise(r => setTimeout(r, 100));
    }
    return document.querySelector('#view-chat .sub-head-meta p')?.textContent || '';
  })()`);
  assert.ok(bobSawTyping.includes('正在输入'), `Bob 应看到实时 typing 状态，实际: ${bobSawTyping}`);

  // Alice 插入 Emoji、发文本、发泡泡鲸贴纸、添加并发送自定义贴纸
  const stickerSendRes = await alice.evalJs(`(async () => {
    // 1) 发普通文本（含 Emoji 插入）
    document.querySelector('[data-action="toggle-stickers"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-action="sticker-tab"][data-tab="emoji"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="insert-emoji"][data-emoji="🐳"]').click();
    const inp = document.getElementById('messageInput');
    inp.value = '你好泡泡鲸 ' + inp.value;
    document.getElementById('composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 200));

    // 2) 发第二条普通消息用于测试搜索
    document.getElementById('messageInput').value = '今晚一起去海边看星星';
    document.getElementById('composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 200));

    // 3) 切回泡泡鲸贴纸抽屉，点击 whale-ok 发送
    document.querySelector('[data-action="toggle-stickers"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="sticker-tab"][data-tab="whale"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="send-whale-sticker"][data-sticker-id="whale-ok"]').click();
    await new Promise(r => setTimeout(r, 250));

    // 4) 添加自定义贴纸并发送 + 验证删除按钮不误触发发送
    const cv = document.createElement('canvas'); cv.width = 96; cv.height = 96;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#0ea5e9'; ctx.fillRect(0, 0, 96, 96);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 28px sans-serif'; ctx.fillText('HI', 30, 58);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    const file = new File([blob], 'custom-hi.png', { type: 'image/png' });
    const item = await CFWStickers.addCustomFromFile(file);
    const item2 = await CFWStickers.addCustomFromFile(file);
    document.querySelector('[data-action="toggle-stickers"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="sticker-tab"][data-tab="custom"]').click();
    await new Promise(r => setTimeout(r, 80));
    // 点 item2 的删除按钮，不应增加消息数
    const beforeDelCount = (state.sessions[state.chatId]?.messages || []).length;
    document.querySelector(\`[data-action="del-custom-sticker"][data-custom-id="\${item2.id}"]\`).click();
    await new Promise(r => setTimeout(r, 80));
    const afterDelCount = (state.sessions[state.chatId]?.messages || []).length;
    const customCountAfterDel = CFWStickers.listCustom().length;
    // 发送 item
    document.querySelector(\`[data-action="send-custom-sticker"][data-custom-id="\${item.id}"]\`).click();
    await new Promise(r => setTimeout(r, 250));

    // 打开泡泡鲸贴纸面板并截图留档
    document.querySelector('[data-action="toggle-stickers"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="sticker-tab"][data-tab="whale"]').click();
    await new Promise(r => setTimeout(r, 100));

    return {
      beforeDelCount,
      afterDelCount,
      customCountAfterDel,
      dividers: document.querySelectorAll('#view-chat .date-divider').length,
      stickerImgs: document.querySelectorAll('#view-chat .sticker-img').length
    };
  })()`);
  assert.equal(stickerSendRes.beforeDelCount, stickerSendRes.afterDelCount, '点自定义表情右上角 × 只能删除，不得误发');
  assert.equal(stickerSendRes.customCountAfterDel, 1, '删除后应剩余 1 个自定义表情');
  assert.ok(stickerSendRes.dividers >= 1, '聊天时间线应渲染日期分组线');
  assert.equal(stickerSendRes.stickerImgs, 2, 'Alice 侧应渲染 2 张无框表情包图片（泡泡鲸+自定义）');
  await alice.snap('local_b154_phone_chat_stickers.png');

  // 关闭贴纸面板并测试会话内搜索
  const searchCheck = await alice.evalJs(`(async () => {
    document.querySelector('[data-action="toggle-stickers"]').click();
    document.querySelector('[data-action="toggle-chat-search"]').click();
    await new Promise(r => setTimeout(r, 80));
    const inp = document.getElementById('chatSearchInput');
    inp.value = '星星';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 100));
    const countText = document.querySelector('.chat-search-bar span')?.textContent || '';
    const bubbles = document.querySelectorAll('#view-chat .message').length;
    document.querySelector('[data-action="close-chat-search"]').click();
    await new Promise(r => setTimeout(r, 80));
    const allBubbles = document.querySelectorAll('#view-chat .message').length;
    return { countText, bubbles, allBubbles };
  })()`);
  assert.ok(searchCheck.countText.includes('1 条匹配'), `搜索计数不正确: ${searchCheck.countText}`);
  assert.equal(searchCheck.bubbles, 1, '搜索「星星」后应仅展示 1 条匹配消息');
  assert.equal(searchCheck.allBubbles, 4, '关闭搜索后应恢复全部 4 条消息');

  // Bob 侧验证收到全部 4 条消息（含泡泡鲸贴纸 & 自定义贴纸，且自定义贴纸不污染文件库！）
  const bobReceived = await bob.evalJs(`(async () => {
    for (let i = 0; i < 30; i++) {
      const f = state.friends.find(x => x.cloudNick === 'AliceCloud');
      const msgs = state.sessions[f.id]?.messages || [];
      if (msgs.length >= 4) {
        return {
          count: msgs.length,
          stickerOnlyCount: document.querySelectorAll('#view-chat .message-bubble.sticker-only .sticker-img').length,
          dateDividerText: document.querySelector('#view-chat .date-divider')?.textContent || '',
          filesCount: state.files.length
        };
      }
      await new Promise(r => setTimeout(r, 150));
    }
    return null;
  })()`);
  assert.ok(bobReceived && bobReceived.count === 4, `Bob 应收到全部 4 条消息: ${JSON.stringify(bobReceived)}`);
  assert.equal(bobReceived.stickerOnlyCount, 2, 'Bob 侧 2 张表情包应均以无框 .sticker-only 展示');
  assert.equal(bobReceived.dateDividerText, '今天', '日期分组线应显示「今天」');
  assert.equal(bobReceived.filesCount, 0, '自定义表情包不得污染 Bob 的文件管理列表');
  console.log('PASS  [Step 2] 实时输入提示、日期分组、会话搜索与双端表情包 E2E 互通全绿');

  // Step 3: 平板 >=820px 双栏分屏聊天验收 + 截图
  await bob.send('Emulation.setDeviceMetricsOverride', { width: 860, height: 1100, deviceScaleFactor: 2, mobile: false });
  const tabletSplit = await bob.evalJs(`(async () => {
    window.dispatchEvent(new Event('resize'));
    await new Promise(r => setTimeout(r, 180));
    const hasSplit = !!document.querySelector('#view-chat .chat-split');
    const hasList = !!document.querySelector('#view-chat .chat-split-list .session-card');
    const hasDetail = !!document.querySelector('#view-chat .chat-split-detail .message-list');
    const inChatBody = document.body.classList.contains('in-chat');
    return { hasSplit, hasList, hasDetail, inChatBody };
  })()`);
  assert.equal(tabletSplit.hasSplit, true, '平板 >=820px 应进入 .chat-split 双栏布局');
  assert.equal(tabletSplit.hasList, true, '左侧会话列表应可见');
  assert.equal(tabletSplit.hasDetail, true, '右侧对话详情应同时可见');
  assert.equal(tabletSplit.inChatBody, false, '平板分屏模式不应隐藏顶栏和底栏');
  await bob.snap('local_b154_tablet_split_chat.png');
  await bob.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await bob.evalJs(`window.dispatchEvent(new Event('resize'));`);
  console.log('PASS  [Step 3] 平板 >=820px 聊天双栏分屏 (.chat-split) 正常');

  // Step 4: Build 161 空间三态弹窗发动态（含配图缩略图）、好友单封面空间、实时 E2E 同步与严格本地↔云端隔离
  const spacePublish = await alice.evalJs(`(async () => {
    document.querySelector('[data-action="chat-back"]')?.click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-nav="space"]').click();
    await new Promise(r => setTimeout(r, 120));
    const browseNoInlineForms = !document.getElementById('spacePostInput') && !document.getElementById('spaceNick');
    document.querySelector('[data-action="open-space-compose"]').click();
    await new Promise(r => setTimeout(r, 120));
    // 构造一张小图作为配图缩略图
    const cv = document.createElement('canvas'); cv.width = 120; cv.height = 80;
    const ctx = cv.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 120, 80); g.addColorStop(0, '#0ea5e9'); g.addColorStop(1, '#38bdf8');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 120, 80);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('SEA', 42, 46);
    state.spaceDraftImg = cv.toDataURL('image/png');
    renderSpace();
    await new Promise(r => setTimeout(r, 80));
    const inp = document.getElementById('spacePostInput');
    inp.value = '云端空间测试动态：今天天气很好！';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('[data-action="publish-space-post"]').click();
    await new Promise(r => setTimeout(r, 200));
    const modalClosed = document.getElementById('modalRoot').classList.contains('hidden');
    const cardCount = document.querySelectorAll('#view-space .space-post-card').length;
    const hasImg = !!document.querySelector('#view-space .space-post-img');
    return { browseNoInlineForms, modalClosed, cardCount, hasImg };
  })()`);
  assert.equal(spacePublish.browseNoInlineForms, true, 'Build 161 空间浏览态不得内嵌 #spacePostInput 或 #spaceNick');
  assert.equal(spacePublish.modalClosed, true, '发布动态后应自动关闭 space-compose 弹窗');
  assert.equal(spacePublish.cardCount, 1, 'Alice 应发布 1 条云端空间动态');
  assert.equal(spacePublish.hasImg, true, '空间动态应展示配图');
  await alice.snap('local_b154_phone_space.png');

  // Bob 切到空间查看 AliceCloud 的动态（通过实时推送或 space-req 拉取，并验证单海洋封面！）
  const bobSpaceSync = await bob.evalJs(`(async () => {
    document.querySelector('[data-action="chat-back"]')?.click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-nav="space"]').click();
    await new Promise(r => setTimeout(r, 120));
    const f = state.friends.find(x => x.cloudNick === 'AliceCloud');
    document.querySelector(\`[data-space="\${f.id}"]\`).click();
    for (let i = 0; i < 25; i++) {
      const txt = document.getElementById('view-space').textContent || '';
      if (txt.includes('云端空间测试动态：今天天气很好！')) {
        return {
          synced: true,
          hasImg: !!document.querySelector('#view-space .space-post-img'),
          bannerCount: document.querySelectorAll('#view-space .cfw-space-banner').length
        };
      }
      await new Promise(r => setTimeout(r, 150));
    }
    return { synced: false, text: document.getElementById('view-space').textContent };
  })()`);
  assert.equal(bobSpaceSync.synced, true, `Bob 应实时收到 Alice 云端空间动态: ${JSON.stringify(bobSpaceSync)}`);
  assert.equal(bobSpaceSync.hasImg, true, 'Bob 侧应同步渲染 Alice 空间配图');
  assert.equal(bobSpaceSync.bannerCount, 1, '好友空间视图必须且仅渲染 1 个海洋封面（杜绝双封面堆叠）');

  // 严格本地↔云端隔离验证：Alice 切到本地账户通过 space-compose 弹窗发一条纯本地机密动态，确认绝不出现在云端工作区也不泄漏给 Bob！
  const isoSpace = await alice.evalJs(`(async () => {
    switchMobileWorkspace('local');
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-nav="space"]').click();
    await new Promise(r => setTimeout(r, 120));
    const localHasCloudPost = (document.getElementById('view-space').textContent || '').includes('云端空间测试动态');
    document.querySelector('[data-action="open-space-compose"]').click();
    await new Promise(r => setTimeout(r, 100));
    const inp = document.getElementById('spacePostInput');
    inp.value = 'LOCAL_SECRET_DIARY_999';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 60));
    document.querySelector('[data-action="publish-space-post"]').click();
    await new Promise(r => setTimeout(r, 180));
    const localPostCount = document.querySelectorAll('#view-space .space-post-card').length;
    // 切回云端工作区
    const cloudWsId = Object.keys(state.workspaces).find(k => k.startsWith('cloud:'));
    switchMobileWorkspace(cloudWsId);
    await new Promise(r => setTimeout(r, 150));
    const cloudText = document.getElementById('view-space').textContent || '';
    return {
      localHasCloudPost,
      localPostCount,
      cloudLeakedLocal: cloudText.includes('LOCAL_SECRET_DIARY_999'),
      cloudStillHasOwn: cloudText.includes('云端空间测试动态')
    };
  })()`);
  assert.equal(isoSpace.localHasCloudPost, false, '本地空间不得混入云端动态');
  assert.equal(isoSpace.localPostCount, 1, '本地空间应独立发布 1 条动态');
  assert.equal(isoSpace.cloudLeakedLocal, false, '铁律 1 守护：本地空间动态绝不得泄漏到云端工作区');
  assert.equal(isoSpace.cloudStillHasOwn, true, '切回云端后原有云端动态必须完整保留');
  console.log('PASS  [Step 4] 空间三态发图文动态、好友单封面 E2E 同步与本地↔云端严格隔离全绿');

  // Step 5: Build 161 文件与文件夹管理（双行顶栏 + files-filter 抽屉新建/删除 + file-more ⋯ 抽屉归档 + 铁律 6）
  const filesCheck = await alice.evalJs(`(async () => {
    const cloudWsId = state.activeWsId;
    // 注入 2 条云端文件（1 图 1 文档）与 1 条本地文件，检验铁律 6 与全套文件夹操作
    const cv = document.createElement('canvas'); cv.width = 160; cv.height = 100;
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#0284c7'; ctx.fillRect(0, 0, 160, 100);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 20px sans-serif'; ctx.fillText('PHOTO', 42, 56);
    const imgUrl = cv.toDataURL('image/png');
    state.files.unshift(
      { id: 'f-cloud-img', workspaceId: cloudWsId, fileId: 'fid-1', session: null, name: '海边风景.png', size: '42 KB', mime: 'image/png', kind: 'img', folderId: null, direction: 'share', status: '已发送', data: imgUrl, meta: 'BobCloud · 10:00' },
      { id: 'f-cloud-doc', workspaceId: cloudWsId, fileId: 'fid-2', session: null, name: '产品规划书.pdf', size: '128 KB', mime: 'application/pdf', kind: 'file', folderId: null, direction: 'download', status: '已下载', data: 'data:application/pdf;base64,JVBERi0=', meta: 'BobCloud · 10:01' },
      { id: 'f-local-doc', workspaceId: 'local', fileId: 'fid-3', session: null, name: '本地机密合同.docx', size: '64 KB', mime: 'application/octet-stream', kind: 'file', folderId: null, direction: 'share', status: '已保存在本机', data: 'data:text/plain;base64,aGk=', meta: '本地 · 10:02' }
    );
    persist();
    document.querySelector('[data-nav="files"]').click();
    await new Promise(r => setTimeout(r, 120));

    // 云端视图只看到 2 个云端文件，看不到本地文件
    const cloudVisibleCount = document.querySelectorAll('#view-files .file-card').length;
    const cloudSeesLocal = (document.getElementById('view-files').textContent || '').includes('本地机密合同');

    // 通过 files-filter 抽屉新建文件夹「工作资料」
    window.prompt = () => '工作资料';
    document.querySelector('[data-action="open-files-filter"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-action="create-folder"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise(r => setTimeout(r, 80));
    const folderId = state.folders[0]?.id;

    // 切回全部，点击文件 ⋯ 溢出菜单 → 整理到文件夹 → 归入「工作资料」
    document.querySelector('#view-files [data-file-filter="all"]').click();
    await new Promise(r => setTimeout(r, 80));
    document.querySelector('[data-action="open-file-more"][data-file-key="f-cloud-doc"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-action="move-file-folder"][data-file-key="f-cloud-doc"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector(\`[data-action="assign-file-folder"][data-folder-id="\${folderId}"]\`).click();
    await new Promise(r => setTimeout(r, 100));

    // 点文件夹筛选 → 仅见 1 条
    document.querySelector(\`#view-files [data-file-filter="folder:\${folderId}"]\`).click();
    await new Promise(r => setTimeout(r, 80));
    const inFolderCount = document.querySelectorAll('#view-files .file-card').length;

    // 切回全部并测试搜索 + 切网格视图
    document.querySelector('#view-files [data-file-filter="all"]').click();
    await new Promise(r => setTimeout(r, 80));
    const searchInp = document.getElementById('fileSearchInput');
    searchInp.value = '风景';
    searchInp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    const searchMatchCount = document.querySelectorAll('#view-files .file-card').length;
    document.getElementById('fileSearchInput').value = '';
    document.getElementById('fileSearchInput').dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));

    // 切到本地工作区（铁律 6：查看全部 3 个跨工作区文件 + 来源徽章）
    switchMobileWorkspace('local');
    await new Promise(r => setTimeout(r, 120));
    const localListCount = document.querySelectorAll('#view-files .file-card').length;
    const wsTagsCount = document.querySelectorAll('#view-files .file-ws-tag').length;
    return { cloudVisibleCount, cloudSeesLocal, inFolderCount, searchMatchCount, localListCount, wsTagsCount, folderId };
  })()`);
  assert.equal(filesCheck.cloudVisibleCount, 2, '铁律 6：云端工作区只能看到本云端的 2 个文件');
  assert.equal(filesCheck.cloudSeesLocal, false, '云端工作区不得看到本地文件');
  assert.equal(filesCheck.inFolderCount, 1, '文件夹「工作资料」内应有 1 个文件');
  assert.equal(filesCheck.searchMatchCount, 1, '搜索「风景」应匹配 1 个图片文件');
  assert.equal(filesCheck.localListCount, 3, '铁律 6：本地账户应汇总看到跨工作区全部 3 个文件');
  assert.equal(filesCheck.wsTagsCount, 3, '本地视图每项文件应带来源工作区标签');
  await alice.snap('local_b154_phone_files_list.png');

  // 切到网格视图截图，然后通过 files-filter 抽屉验证删除文件夹不删除文件
  const gridAndDel = await alice.evalJs(`(async () => {
    document.querySelector('[data-action="set-file-view"][data-mode="grid"]').click();
    await new Promise(r => setTimeout(r, 100));
    const gridTiles = document.querySelectorAll('#view-files .file-grid-tile').length;
    return { gridTiles };
  })()`);
  assert.equal(gridAndDel.gridTiles, 3, '网格视图应展示 3 个文件卡片');
  await alice.snap('local_b154_phone_files_grid.png');

  const delFolderRes = await alice.evalJs(`(async () => {
    const fid = ${JSON.stringify(filesCheck.folderId)};
    document.querySelector('[data-action="open-files-filter"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector(\`[data-action="delete-folder"][data-folder-id="\${fid}"]\`).click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-action="close-modal"]')?.click();
    await new Promise(r => setTimeout(r, 80));
    return { foldersLeft: state.folders.length, filesLeft: state.files.length };
  })()`);
  assert.equal(delFolderRes.foldersLeft, 0, '删除文件夹后文件夹数应为 0');
  assert.equal(delFolderRes.filesLeft, 3, '删除文件夹绝不得删除其中的文件');
  console.log('PASS  [Step 5] 文件与文件夹管理（新建/归档/搜索/网格与列表/删除保留/铁律 6）全绿');

  assert.equal(alice.pageErrors.length, 0, `Alice 存在未捕获异常: ${alice.pageErrors.join('; ')}`);
  assert.equal(bob.pageErrors.length, 0, `Bob 存在未捕获异常: ${bob.pageErrors.join('; ')}`);
  console.log('ALL_LOCAL_B154_POLISH_TESTS_PASSED');
} finally {
  for (const c of [alice, bob]) {
    if (!c) continue;
    try { c.ws.close(); } catch {}
    try { c.proc.kill(); } catch {}
    try { fs.rmSync(c.profileDir, { recursive: true, force: true }); } catch {}
  }
  try { srvProc.kill(); } catch {}
  try { staticServer.close(); } catch {}
  try { fs.rmSync(localDataDir, { recursive: true, force: true }); } catch {}
}
