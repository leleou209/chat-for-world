// 真实无头浏览器（Chrome/Edge CDP）交互式验收桌面端 client/renderer/index.html 全流程：
// 1. 首启仅建本地账户（零云端请求）
// 2. 刷新页面验证纯本地账户持久恢复、不退回向导
// 3. 点左侧「＋」打开独立云端接入弹窗 -> 严格断言 #cjCloudNick 为空（绝不预填 localNick）-> 注册新加坡独立马甲
// 4. 切回本地账户 -> 再以另一个独立马甲注册官方 Cloudflare 服 -> 验证刷新后 3 个工作区全量持久化
// 5. 验证文件管理例外规则（云端只看本工作区文件，本地看全机全部文件）与无 JS 异常
// 6. 自动清理测试账号恢复两台服务器干净态
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '../..');
const clientDir = path.join(root, 'client');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };

const staticServer = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  const rel = p === '/' ? 'renderer/index.html' : p.replace(/^\/+/, '');
  const full = path.join(clientDir, rel);
  if (!full.startsWith(clientDir) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});
await new Promise(r => staticServer.listen(8921, '127.0.0.1', r));

const browserCandidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const browserBin = browserCandidates.find(p => fs.existsSync(p));
assert.ok(browserBin, '未找到本机 Edge/Chrome 可执行文件');

const profileDir = path.join(os.tmpdir(), 'cfw-desk-e2e-' + Date.now());
const cdpPort = 9234;
const chrome = spawn(browserBin, [
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${profileDir}`,
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  'about:blank'
], { stdio: 'ignore' });

async function waitForCdp() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const page = list.find(t => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('CDP timeout');
}

// 模拟 Electron preload 注入的 window.cfw（用真实 WebCrypto 密钥 + localStorage 模拟 safeStorage 与 appstore 磁盘持久层）
const preloadMockScript = `
(() => {
  const ID_KEY = '__mock_cfw_id__';
  const STORE_KEY = '__mock_cfw_appstore__';
  const toB64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
  const fromB64u = s => {
    const n = String(s||'').replace(/-/g,'+').replace(/_/g,'/');
    const bin = atob(n + '='.repeat((4 - n.length % 4) % 4));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  };
  let xPrivMem = null;
  async function ensureKeys() {
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem(ID_KEY) || 'null'); } catch {}
    if (!rec || !rec.fp || !rec.pub || !rec.xPrivJwk) {
      const xPair = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      const xPubRaw = await crypto.subtle.exportKey('raw', xPair.publicKey);
      const xPrivJwk = await crypto.subtle.exportKey('jwk', xPair.privateKey);
      const dig = await crypto.subtle.digest('SHA-256', xPubRaw);
      const fp = [...new Uint8Array(dig)].slice(0,8).map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join(':');
      xPrivMem = xPair.privateKey;
      rec = {
        fp,
        pub: { x25519: toB64u(xPubRaw) },
        xPrivJwk,
        deviceId: 'win:' + crypto.randomUUID(),
        platform: 'windows',
        deviceLabel: 'E2E电脑',
        encrypted: true,
        code: null,
        nick: null
      };
      localStorage.setItem(ID_KEY, JSON.stringify(rec));
    } else if (!xPrivMem && rec.xPrivJwk) {
      xPrivMem = await crypto.subtle.importKey('jwk', rec.xPrivJwk, { name: 'X25519' }, true, ['deriveBits']);
    }
    return rec;
  }
  window.cfw = {
    identity: {
      get: async () => await ensureKeys(),
      set: async (patch) => {
        const cur = await ensureKeys();
        const next = Object.assign({}, cur, patch || {});
        localStorage.setItem(ID_KEY, JSON.stringify(next));
        return next;
      },
      reset: async () => { localStorage.removeItem(ID_KEY); }
    },
    crypto: {
      shared: async (peerPubB64u) => {
        await ensureKeys();
        const peerPub = await crypto.subtle.importKey('raw', fromB64u(peerPubB64u), { name: 'X25519' }, false, []);
        const bits = await crypto.subtle.deriveBits({ name: 'X25519', public: peerPub }, xPrivMem, 256);
        const hashed = await crypto.subtle.digest('SHA-256', bits);
        return btoa(String.fromCharCode(...new Uint8Array(hashed)));
      }
    },
    appstore: {
      load: async () => {
        let data = null;
        try { data = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
        return { ok: true, data };
      },
      save: async (slim) => {
        localStorage.setItem(STORE_KEY, JSON.stringify(slim));
        return { ok: true };
      },
      clear: async () => { localStorage.removeItem(STORE_KEY); return { ok: true }; }
    },
    window: { minimize() {}, maximize() {}, close() {} }
  };
})();
`;

let ws;
try {
  const wsUrl = await waitForCdp();
  ws = new WebSocket(wsUrl);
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
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ': ' + JSON.stringify(r.exceptionDetails.exception));
    return r.result ? r.result.value : undefined;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: preloadMockScript });
  await send('Page.navigate', { url: 'http://127.0.0.1:8921/renderer/index.html' });
  const waitReady = async () => {
    for (let i = 0; i < 60; i++) {
      const ok = await evalJs(`typeof wz1Check === 'function' && typeof CFWWorkspaces === 'object'`).catch(() => false);
      if (ok) return;
      await new Promise(r => setTimeout(r, 250));
    }
    throw new Error('Desktop scripts failed to load. pageErrors=' + JSON.stringify(pageErrors));
  };
  await waitReady();

  // 1) 首启创建纯本地账户（绝不发云端请求）
  const step1 = await evalJs(`(async () => {
    document.getElementById('wzNick').value = 'LocalDeskPrivate';
    document.getElementById('wzPassword').value = 'desktoppass123';
    document.getElementById('wzPasswordConfirm').value = 'desktoppass123';
    wz1Check();
    await wzFinish();
    await new Promise(r => setTimeout(r, 300));
    return {
      wizHidden: document.getElementById('wizard').classList.contains('hidden'),
      appHidden: document.getElementById('screen-app').classList.contains('hidden'),
      localNick: me.localNick,
      code: me.code,
      activeId: wsStore.activeId,
      serversLen: me.servers.length,
      chromeName: document.getElementById('chromeAcctName').textContent,
      chromeMeta: document.getElementById('chromeMeta').textContent
    };
  })()`);
  assert.equal(step1.wizHidden, true, '桌面端本地建号后向导应隐藏');
  assert.equal(step1.appHidden, false, '桌面端应进入主界面');
  assert.equal(step1.localNick, 'LocalDeskPrivate');
  assert.equal(step1.code, null, '纯本地账户不得偷偷获取云端路由号');
  assert.equal(step1.activeId, 'local');
  assert.equal(step1.serversLen, 0, '首启不得预挂云端服务器');
  assert.equal(step1.chromeName, 'LocalDeskPrivate');
  assert.ok(step1.chromeMeta.includes('本地账户'), `顶栏应显示本地账户，实际=${step1.chromeMeta}`);
  console.log('PASS  [Desktop Step 1 纯本地向导]', JSON.stringify(step1));

  // 2) 刷新页面验证纯本地账户不退回向导（修复原 info.code 强门禁 Bug）
  await send('Page.reload');
  await waitReady();
  await new Promise(r => setTimeout(r, 400));
  const step2 = await evalJs(`({
    wizHidden: document.getElementById('wizard').classList.contains('hidden'),
    appHidden: document.getElementById('screen-app').classList.contains('hidden'),
    localNick: me && me.localNick,
    activeId: wsStore && wsStore.activeId,
    code: me && me.code
  })`);
  assert.equal(step2.wizHidden, true, '刷新后纯本地账户绝不得退回向导');
  assert.equal(step2.appHidden, false);
  assert.equal(step2.localNick, 'LocalDeskPrivate');
  assert.equal(step2.activeId, 'local');
  console.log('PASS  [Desktop Step 2 刷新持久恢复纯本地账户]', JSON.stringify(step2));

  // 3) 点左侧「＋」打开独立云端接入弹窗：断言 #cjCloudNick 为空，并注册测试服 A 独立马甲
  const testSgUrl = (process.env.CFW_TEST_SG_URL || 'https://staging.cfw.example.com').replace(/\/+$/, '');
  const testCfUrl = (process.env.CFW_TEST_CF_URL || 'https://cfw.example.com').replace(/\/+$/, '');
  const step3 = await evalJs(`(async () => {
    openCloudJoinModal();
    await new Promise(r => setTimeout(r, 100));
    const initialCloudNick = document.getElementById('cjCloudNick').value;
    document.getElementById('cjServerUrl').value = ${JSON.stringify(testSgUrl)};
    document.getElementById('cjCloudNick').value = 'DeskSgMask';
    document.getElementById('cjCloudVc').value = '654321';
    await submitCloudJoin();
    return {
      initialCloudNick,
      api: API,
      code: me.code,
      cred: !!me.credentialCode,
      bootstrapped: me.bootstrapped,
      localNick: me.localNick,
      activeId: wsStore.activeId,
      chromeName: document.getElementById('chromeAcctName').textContent,
      wsCount: CFWWorkspaces.listWorkspaces(wsStore).length,
      toasts: [...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)
    };
  })()`);
  assert.equal(step3.initialCloudNick, '', '铁律 1+3：桌面端新增云端弹窗昵称必须空白，绝不预填 localNick');
  assert.equal(step3.api, testSgUrl);
  assert.ok(step3.code && /^\d{7,}$/.test(step3.code), `应从新加坡服领取真实路由号，实际=${step3.code} toasts=${JSON.stringify(step3.toasts)}`);
  assert.equal(step3.cred, true, '应签发 12 位身份码凭证');
  assert.equal(step3.bootstrapped, true, `桌面端接入云服后应完成 X25519 鉴权并自举成功，toasts=${JSON.stringify(step3.toasts)}`);
  assert.equal(step3.localNick, 'LocalDeskPrivate', '注册云端马甲不得修改 localNick');
  assert.equal(step3.chromeName, 'DeskSgMask', '顶栏应显示当前云端马甲而非本地昵称');
  console.log('PASS  [Desktop Step 3 独立空白表单注册新加坡服]', JSON.stringify(step3));

  // 4) 注入文件记录验证文件管理例外规则 + 切回本地 + 再注册官方 Cloudflare 服 + 刷新验证 3 工作区完整留存
  const step4 = await evalJs(`(async () => {
    // 给新加坡工作区塞一条模拟文件消息
    sessions['u:sg-peer'] = { unread: 0, lastT: Date.now(), msgs: [{ who: 'me', t: '12:00', text: '', file: { name: 'sg-secret.pdf', size: '10 KB' } }] };
    const sgFilesInSg = collectFileRows().map(r => r.name);

    // 切回本地账户，本地应看到 sg-secret.pdf + 本地自己的文件
    switchDesktopWorkspace('local');
    sessions['u:local-peer'] = { unread: 0, lastT: Date.now(), msgs: [{ who: 'me', t: '12:01', text: '', file: { name: 'local-only.txt', size: '2 KB' } }] };
    const allFilesInLocal = collectFileRows().map(r => r.name);

    // 再用独立马甲接入第二个测试云服
    openCloudJoinModal();
    const secondInitialNick = document.getElementById('cjCloudNick').value;
    document.getElementById('cjServerUrl').value = ${JSON.stringify(testCfUrl)};
    document.getElementById('cjCloudNick').value = 'DeskCfMask';
    await submitCloudJoin();
    const filesInCf = collectFileRows().map(r => r.name);
    saveNow();
    return {
      sgFilesInSg,
      allFilesInLocal,
      secondInitialNick,
      filesInCf,
      cfCode: me.code,
      localNick: me.localNick,
      wsCount: CFWWorkspaces.listWorkspaces(wsStore).length
    };
  })()`);
  assert.deepEqual(step4.sgFilesInSg, ['sg-secret.pdf'], '新加坡云端工作区只能看到本服文件');
  assert.ok(step4.allFilesInLocal.includes('sg-secret.pdf') && step4.allFilesInLocal.includes('local-only.txt'), '铁律 6：本地账户文件管理必须能看到全机所有工作区的文件');
  assert.equal(step4.secondInitialNick, '', '再次打开云端接入表单必须仍为空白');
  assert.equal(step4.filesInCf.length, 0, '铁律 6：新接入的官方云端工作区不得看到本地或新加坡的文件');
  assert.ok(step4.cfCode && /^\d{7,}$/.test(step4.cfCode));
  assert.equal(step4.localNick, 'LocalDeskPrivate');
  assert.equal(step4.wsCount, 3);
  console.log('PASS  [Desktop Step 4 文件隔离例外 & 多云服注册]', JSON.stringify(step4));

  // 5) 刷新页面验证全部 3 个工作区持久化恢复
  await send('Page.reload');
  await waitReady();
  await new Promise(r => setTimeout(r, 400));
  const step5 = await evalJs(`(() => {
    const list = CFWWorkspaces.listWorkspaces(wsStore).map(w => ({ id: w.id, kind: w.kind, cloudNick: w.cloudNick || null, hasCode: !!w.code }));
    return { localNick: me.localNick, activeId: wsStore.activeId, list };
  })()`);
  assert.equal(step5.localNick, 'LocalDeskPrivate');
  assert.equal(step5.list.length, 3, '铁律 5：桌面端刷新后 3 个工作区必须完整持久化恢复');
  assert.ok(step5.list.some(w => w.cloudNick === 'DeskSgMask' && w.hasCode));
  assert.ok(step5.list.some(w => w.cloudNick === 'DeskCfMask' && w.hasCode));
  assert.equal(pageErrors.length, 0, `桌面端存在未捕获 JS 异常: ${JSON.stringify(pageErrors)}`);
  console.log('PASS  [Desktop Step 5 刷新后 3 工作区全量持久化]', JSON.stringify(step5));

  // 6) 清理测试账号，保持公网服务器干净（通过环境变量注入测试服地址与密钥）
  const prodSecFile = process.env.CFW_PROD_SECRETS_FILE || '';
  const linuxSecFile = process.env.CFW_LINUX_SECRETS_FILE || '';
  const prodSec = prodSecFile && fs.existsSync(prodSecFile) ? JSON.parse(fs.readFileSync(prodSecFile, 'utf8')) : { ADMIN_RESET_TOKEN: process.env.CFW_TEST_CF_ADMIN_TOKEN || '' };
  const linuxSec = linuxSecFile && fs.existsSync(linuxSecFile) ? JSON.parse(fs.readFileSync(linuxSecFile, 'utf8')) : { sg: { ADMIN_RESET_TOKEN: process.env.CFW_TEST_SG_ADMIN_TOKEN || '' } };
  const cleanupTargets = [
    [process.env.CFW_TEST_CF_URL || '', prodSec.ADMIN_RESET_TOKEN],
    [process.env.CFW_TEST_SG_URL || '', linuxSec.sg && linuxSec.sg.ADMIN_RESET_TOKEN]
  ].filter(([base, tok]) => base && tok);
  for (const [base, tok] of cleanupTargets) {
    await fetch(base + '/admin/reset', { method: 'POST', headers: { 'x-admin-token': tok, 'x-admin-confirm': 'reset-production' } });
    for (const rank of [1, 2, 3]) {
      await fetch(base + '/admin/cluster', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': tok }, body: JSON.stringify({ action: 'join', rank }) });
    }
  }
  console.log('ALL_REAL_BROWSER_DESKTOP_UI_TESTS_PASSED');
} finally {
  try { ws && ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { staticServer.closeAllConnections?.(); } catch {}
  try { staticServer.close(); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
process.exit(0);
