// 100% 本地端到端验收：启动本机独立微服务器（server/node-server.mjs）+ 双无头浏览器移动端（Alice & Bob）
// 绝不触碰公网生产服务器，完整覆盖移动端联系人全链路：
// 1. 纯本地账户搜索/添加隔离
// 2. 双端接入本机服务器 → 搜索添加好友 → 双向实时建链并互发加密消息
// 3. 联系人筛选 Tab（全部/好友/群聊）无幽灵详情卡泄露
// 4. 服务器清空重置（模拟旧路由号失效）→ Bob 自动重建领取新路由号 → Alice 搜索点「刷新路由」无损保留聊天记录并秒通新消息
// 5. 对方主动重加触发 onMobileFriendAdd 时自动刷新已有好友路由号且不丢失聊天记录
// 6. 「加入本地账户」后按钮即时切换为「已在本地 ✓ · 去直连」；本地查找弹窗点击直接关闭弹窗并进入会话
// 7. 「移除联系人」仅从当前工作区删除，不影响本地账户工作区
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..');
const mobileDir = path.join(root, 'mobile');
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

// 2) 启动完全隔离的本地微服务器（零公网依赖）
const localDataDir = path.join(os.tmpdir(), 'cfw-local-contacts-srv-' + Date.now());
const localApiPort = 18900 + Math.floor(Math.random() * 500);
const LOCAL_ADMIN = 'local-contacts-admin-token';
const LOCAL_SESSION = 'local-contacts-session-secret-0123456789';
const srvProc = spawn(process.execPath, [path.join(root, 'server', 'node-server.mjs')], {
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: String(localApiPort),
    DATA_DIR: localDataDir,
    CFW_ENV: 'production',
    CFW_NODE_ID: 'local-qa',
    CFW_INIT_CORES: '3',
    ADMIN_RESET_TOKEN: LOCAL_ADMIN,
    SESSION_SECRET: LOCAL_SESSION
  },
  stdio: ['ignore', 'pipe', 'pipe']
});
const LOCAL_API = `http://127.0.0.1:${localApiPort}`;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`${LOCAL_API}/health`);
    if (r.ok) break;
  } catch {}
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

async function launchMobileClient(label, cdpPort) {
  const profileDir = path.join(os.tmpdir(), `cfw-mob-contacts-${label}-${Date.now()}`);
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
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await new Promise(r => setTimeout(r, 600));
  return { label, proc, ws, send, evalJs, pageErrors, profileDir };
}

let alice, bob;
try {
  alice = await launchMobileClient('Alice', 9251);
  bob = await launchMobileClient('Bob', 9252);

  // Step 1: 双方创建纯本地账户并接入本地微服务器
  for (const [cli, localNick, cloudNick, vc] of [
    [alice, 'AliceLocal', 'AliceCloud', '1111'],
    [bob, 'BobLocal', 'BobCloud', '2222']
  ]) {
    const res = await cli.evalJs(`(async () => {
      window.confirm = () => true;
      document.getElementById('setupNick').value = ${JSON.stringify(localNick)};
      document.getElementById('setupPassword').value = 'password123';
      document.getElementById('setupPasswordConfirm').value = 'password123';
      document.getElementById('setupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 350));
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
      return { code: state.me.code, fp: state.me.fp, nick: state.me.name, sig: MobileNet.signalWs?.readyState, rel: MobileNet.relayWs?.readyState };
    })()`);
    assert.ok(res.code && res.sig === 1 && res.rel === 1, `${cli.label} 接入本地服失败: ${JSON.stringify(res)}`);
  }
  console.log('PASS  [Step 1] Alice & Bob 均已接入本地微服务器并双 WS 在线');

  // Step 2: Alice 搜索并添加 Bob，验证 Bob 实时收到 onMobileFriendAdd，并互发首条加密消息
  const added = await alice.evalJs(`(async () => {
    document.querySelector('[data-nav="contacts"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('#view-contacts [data-action="open-search"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.getElementById('searchNick').value = 'BobCloud';
    document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 20; i++) {
      if (document.querySelector('[data-action="add-search-result"]')) break;
      await new Promise(r => setTimeout(r, 100));
    }
    document.querySelector('[data-action="add-search-result"]').click();
    await new Promise(r => setTimeout(r, 100));
    document.getElementById('friendVc').value = '2222';
    document.getElementById('friendAddForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 30; i++) {
      if (state.friends.some(f => f.cloudNick === 'BobCloud')) break;
      await new Promise(r => setTimeout(r, 150));
    }
    document.getElementById('messageInput').value = '第一条历史消息_before_reset';
    document.getElementById('composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 500));
    return {
      friends: state.friends.map(f => ({ id: f.id, cloudNick: f.cloudNick, code: f.code })),
      msgCount: state.sessions[state.chatId]?.messages?.length || 0
    };
  })()`);
  assert.equal(added.friends.length, 1);
  const bobOldCode = added.friends[0].code;

  const bobGotFirst = await bob.evalJs(`(async () => {
    for (let i = 0; i < 30; i++) {
      const f = state.friends.find(x => x.cloudNick === 'AliceCloud');
      const s = f && state.sessions[f.id];
      if (s && s.messages.some(m => m.text === '第一条历史消息_before_reset')) {
        return { friendCode: f.code, msgs: s.messages.map(m => m.text) };
      }
      await new Promise(r => setTimeout(r, 150));
    }
    return null;
  })()`);
  assert.ok(bobGotFirst, 'Bob 应实时收到 Alice 添加请求与首条加密消息');
  console.log('PASS  [Step 2] 双向加好友与首条 E2E 加密消息收发正常');

  // Step 3: Build 161 联系人筛选 Tab 与手机端独立详情子页 + 折叠技术细节检查
  const filterCheck = await alice.evalJs(`(async () => {
    document.querySelector('[data-action="chat-back"]')?.click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-nav="contacts"]').click();
    await new Promise(r => setTimeout(r, 120));
    const listHasNoBottomDetail = !document.querySelector('#contactDetailAnchor') && !document.querySelector('#view-contacts .detail-card');
    document.querySelector('[data-contact-filter="groups"]').click();
    await new Promise(r => setTimeout(r, 120));
    const groupHasDetail = !!document.querySelector('#view-contacts .detail-card');
    const groupEmpty = !!document.querySelector('#view-contacts .qq-empty');
    document.querySelector('[data-contact-filter="all"]').click();
    await new Promise(r => setTimeout(r, 120));
    // 点击联系人卡片进入手机端独立详情子页
    const f = state.friends.find(x => x.cloudNick === 'BobCloud');
    document.querySelector(\`[data-contact="\${f.id}"]\`).click();
    await new Promise(r => setTimeout(r, 120));
    const detailSubpageOpen = !!document.querySelector('#contactDetailAnchor') && !!document.querySelector('[data-action="contacts-back"]');
    const advEl = document.querySelector('#contactDetailAnchor details.cfw-adv-disclosure');
    const advCollapsedInitially = !!(advEl && !advEl.open);
    const localNickRow = advEl?.textContent || '';
    const hasCopyFpInAdv = !!advEl?.querySelector('[data-action="copy-fp"]');
    // 返回列表以便 Step 4 使用通讯录搜索栏
    document.querySelector('[data-action="contacts-back"]').click();
    await new Promise(r => setTimeout(r, 120));
    const returnedToList = !document.querySelector('#contactDetailAnchor') && !!document.querySelector('#view-contacts [data-action="open-search"]');
    return {
      listHasNoBottomDetail,
      groupHasDetail,
      groupEmpty,
      detailSubpageOpen,
      advCollapsedInitially,
      hasCopyFpInAdv,
      showsUnexchanged: localNickRow.includes('本地身份层') && localNickRow.includes('云端绑定层') && localNickRow.includes('未交换（加入本地账户后交换）'),
      returnedToList
    };
  })()`);
  assert.equal(filterCheck.listHasNoBottomDetail, true, 'Build 161 手机端(<780px)列表页不得把详情卡塞在底部');
  assert.equal(filterCheck.groupHasDetail, false, 'Bug #2 修复验证：群聊为空时绝不得残留好友详情卡');
  assert.equal(filterCheck.groupEmpty, true, '群聊为空时应展示空态提示');
  assert.equal(filterCheck.detailSubpageOpen, true, '点击联系人应进入带返回键的独立联系人档案子页');
  assert.equal(filterCheck.advCollapsedInitially, true, '双层身份技术细节应默认折叠在 details.cfw-adv-disclosure 内');
  assert.equal(filterCheck.hasCopyFpInAdv, true, 'copy-fp 应位于折叠技术详情内');
  assert.equal(filterCheck.showsUnexchanged, true, 'Bug #5 修复验证：未交换本地身份前本地自称应显示未交换');
  assert.equal(filterCheck.returnedToList, true, '点击 contacts-back 应干净返回通讯录列表');
  console.log('PASS  [Step 3] 联系人筛选 Tab、手机端独立档案子页与折叠两层身份展示正确');

  // Step 4: 模拟服务器清空重置 → 双方自动无旧码重建新路由号 → Alice 通过「刷新路由」更新 Bob 新路由号且保留历史消息！
  await fetch(`${LOCAL_API}/admin/reset`, {
    method: 'POST',
    headers: { 'x-admin-token': LOCAL_ADMIN, 'x-admin-confirm': 'reset-production' }
  });
  for (const rank of [1, 2, 3]) {
    await fetch(`${LOCAL_API}/admin/cluster`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': LOCAL_ADMIN },
      body: JSON.stringify({ action: 'join', rank })
    });
  }
  const bobNew = await bob.evalJs(`(async () => {
    const oldCode = state.me.code;
    await startMobileNetwork();
    for (let i = 0; i < 30; i++) {
      if (state.me.code && state.me.code !== oldCode && state.me.bootstrapped && MobileNet.relayWs?.readyState === 1) break;
      await new Promise(r => setTimeout(r, 150));
    }
    return { oldCode, newCode: state.me.code, bootstrapped: state.me.bootstrapped };
  })()`);
  assert.ok(bobNew.newCode && bobNew.newCode !== bobOldCode, `Bob 应自动重领新路由号: ${JSON.stringify(bobNew)}`);
  await alice.evalJs(`(async () => {
    const oldCode = state.me.code;
    await startMobileNetwork();
    for (let i = 0; i < 30; i++) {
      if (state.me.code && state.me.code !== oldCode && state.me.bootstrapped && MobileNet.relayWs?.readyState === 1) break;
      await new Promise(r => setTimeout(r, 150));
    }
  })()`);

  const refreshed = await alice.evalJs(`(async () => {
    document.querySelector('#view-contacts [data-action="open-search"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.getElementById('searchNick').value = 'BobCloud';
    document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 20; i++) {
      if (document.querySelector('[data-action="add-search-result"]')) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const btn = document.querySelector('[data-action="add-search-result"]');
    const btnLabel = btn?.textContent;
    const btnDisabled = !!btn?.disabled;
    btn.click();
    await new Promise(r => setTimeout(r, 120));
    document.getElementById('friendVc').value = '2222';
    document.getElementById('friendAddForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 30; i++) {
      const f = state.friends.find(x => x.cloudNick === 'BobCloud');
      if (f && f.code === ${JSON.stringify(bobNew.newCode)}) break;
      await new Promise(r => setTimeout(r, 150));
    }
    document.getElementById('messageInput').value = '刷新路由后续发消息_after_reset';
    document.getElementById('composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 500));
    const f = state.friends.find(x => x.cloudNick === 'BobCloud');
    return {
      btnLabel,
      btnDisabled,
      updatedCode: f?.code,
      msgs: (state.sessions[f.id]?.messages || []).map(m => m.text)
    };
  })()`);
  assert.equal(refreshed.btnLabel, '刷新路由', 'Bug #1 修复验证：已有好友搜索结果按钮应为可点的「刷新路由」');
  assert.equal(refreshed.btnDisabled, false, '刷新路由按钮不得禁用');
  assert.equal(refreshed.updatedCode, bobNew.newCode, '刷新后应拿到 Bob 新路由号');
  assert.ok(refreshed.msgs.includes('第一条历史消息_before_reset'), 'Bug #8 修复验证：刷新路由绝不得清空历史聊天记录');
  assert.ok(refreshed.msgs.includes('刷新路由后续发消息_after_reset'), '刷新后新消息应正常写入');

  const bobAfterRefresh = await bob.evalJs(`(async () => {
    for (let i = 0; i < 30; i++) {
      const f = state.friends.find(x => x.cloudNick === 'AliceCloud');
      const s = f && state.sessions[f.id];
      if (s && s.messages.some(m => m.text === '刷新路由后续发消息_after_reset')) {
        return { aliceCodeOnBob: f.code, msgs: s.messages.map(m => m.text) };
      }
      await new Promise(r => setTimeout(r, 150));
    }
    return null;
  })()`);
  assert.ok(bobAfterRefresh, 'Bob 应自动刷新 Alice 新路由号并实时收到续发消息');
  assert.ok(bobAfterRefresh.msgs.includes('第一条历史消息_before_reset'), 'Bob 侧历史聊天记录也必须完整保留');
  console.log('PASS  [Step 4] 服务器重置后双方旧号自愈 + 联系人「刷新路由」无损保留聊天记录并秒通');

  // Step 5: 独立档案子页升入本地 + 聊天列表本地搜索 + quick-compose 本地查找弹窗 + ⋯ 溢出菜单「移除联系人」隔离性
  const promoteAndRemove = await alice.evalJs(`(async () => {
    document.querySelector('[data-action="chat-back"]')?.click();
    await new Promise(r => setTimeout(r, 100));
    document.querySelector('[data-nav="contacts"]').click();
    await new Promise(r => setTimeout(r, 150));
    const f = state.friends.find(x => x.cloudNick === 'BobCloud');
    document.querySelector(\`[data-contact="\${f.id}"]\`).click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-action="promote-to-local"]').click();
    await new Promise(r => setTimeout(r, 200));
    const promotedBtnText = document.querySelector('[data-action="open-in-local"]')?.textContent || '';
    return { promotedBtnText };
  })()`);
  assert.ok(promoteAndRemove.promotedBtnText.includes('已在本地'), `Bug #4 修复验证：升入本地后按钮应即时变为「已在本地」，实际=${promoteAndRemove.promotedBtnText}`);

  // 截取手机端美化后的联系人详情页截图
  const shot = await alice.send('Page.captureScreenshot', { format: 'png' });
  const shotDir = process.env.CFW_SHOT_DIR || os.tmpdir();
  fs.mkdirSync(shotDir, { recursive: true });
  fs.writeFileSync(path.join(shotDir, 'local_b152_contacts.png'), Buffer.from(shot.data, 'base64'));

  const localAndRemove = await alice.evalJs(`(async () => {
    // 测试「已在本地」一键跳转本地工作区聊天，以及聊天列表本地筛选 + quick-compose 本地搜索弹窗点人关闭弹窗
    document.querySelector('[data-action="open-in-local"]').click();
    await new Promise(r => setTimeout(r, 150));
    const jumpedToLocalChat = state.activeWsId === 'local' && !!state.chatId;
    document.querySelector('[data-action="chat-back"]').click();
    await new Promise(r => setTimeout(r, 100));
    // 验证 Build 161 聊天列表本地搜索 #chatSessionSearch
    const sessSearch = document.getElementById('chatSessionSearch');
    sessSearch.value = 'BobCloud';
    sessSearch.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));
    const localChatMatchCount = document.querySelectorAll('#view-chat .session-card').length;
    sessSearch.value = '';
    sessSearch.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 80));

    // 通过右上角快捷新建菜单打开本地联系人查找弹窗并点击进入会话
    document.querySelector('#view-chat [data-action="add-contact"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-action="open-search"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('#localSearchList [data-chat]').click();
    await new Promise(r => setTimeout(r, 120));
    const modalClosedAfterLocalPick = document.getElementById('modalRoot').classList.contains('hidden') && !!state.chatId;

    // 切回云端工作区 -> 进入联系人独立档案子页 -> ⋯ 溢出菜单执行「移除联系人」，验证云端清空但本地账户好友完好无损
    const cloudId = Object.keys(ensureMobileWorkspaces()).find(k => k.startsWith('cloud:'));
    switchMobileWorkspace(cloudId);
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-nav="contacts"]').click();
    await new Promise(r => setTimeout(r, 120));
    const cf = state.friends.find(x => x.cloudNick === 'BobCloud');
    document.querySelector(\`[data-contact="\${cf.id}"]\`).click();
    await new Promise(r => setTimeout(r, 120));
    window.confirm = () => true;
    document.querySelector('#contactDetailAnchor [data-action="open-contact-more"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-action="remove-contact"]').click();
    await new Promise(r => setTimeout(r, 150));
    const cloudFriendsLeft = state.friends.length;
    const localFriendsLeft = ensureMobileWorkspaces().local.friends.length;
    return { jumpedToLocalChat, localChatMatchCount, modalClosedAfterLocalPick, cloudFriendsLeft, localFriendsLeft };
  })()`);
  assert.equal(localAndRemove.jumpedToLocalChat, true, '「已在本地」应一键切至本地聊天');
  assert.equal(localAndRemove.localChatMatchCount, 1, '聊天列表本地搜索 #chatSessionSearch 应正确筛选会话');
  assert.equal(localAndRemove.modalClosedAfterLocalPick, true, 'Bug #3 修复验证：本地搜索弹窗点人必须自动关闭弹窗并进会话');
  assert.equal(localAndRemove.cloudFriendsLeft, 0, 'Bug #6 修复验证：云端移除联系人应立即清空');
  assert.equal(localAndRemove.localFriendsLeft, 1, '移除云端联系人绝不得误删本地账户已放行好友');
  assert.equal(alice.pageErrors.length, 0, `Alice JS 异常: ${JSON.stringify(alice.pageErrors)}`);
  assert.equal(bob.pageErrors.length, 0, `Bob JS 异常: ${JSON.stringify(bob.pageErrors)}`);
  console.log('PASS  [Step 5] 升入本地即时状态、本地搜索关弹窗、移除联系人工作区隔离全绿');
  console.log('ALL_LOCAL_MOBILE_CONTACTS_TESTS_PASSED');
} finally {
  try { alice?.ws?.close(); } catch {}
  try { bob?.ws?.close(); } catch {}
  try { alice?.proc?.kill(); } catch {}
  try { bob?.proc?.kill(); } catch {}
  try { srvProc.kill(); } catch {}
  try { staticServer.closeAllConnections?.(); staticServer.close(); } catch {}
  try { fs.rmSync(localDataDir, { recursive: true, force: true }); } catch {}
  try { alice && fs.rmSync(alice.profileDir, { recursive: true, force: true }); } catch {}
  try { bob && fs.rmSync(bob.profileDir, { recursive: true, force: true }); } catch {}
}
process.exit(0);
