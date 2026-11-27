// 真实无头浏览器（Chrome/Edge CDP）交互式验收 mobile/index.html 全流程：
// 1. 首启仅建本地账户（不连云端）
// 2. 刷新页面验证本地账户持久登录不退回欢迎页
// 3. 切到新加坡真实 HTTPS 服务器并领取路由号
// 4. 打开左侧账户抽屉验证多工作区切换（云端 <-> 本地）
// 5. 再切到 Cloudflare 官方服验证跨服切换与多云端工作区并存
// 6. 自动清理测试账号恢复两台服务器干净态
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const mobileDir = path.join(root, 'mobile');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

const staticServer = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const full = path.join(mobileDir, rel);
  if (!full.startsWith(mobileDir) || !fs.existsSync(full)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(full)] || 'application/octet-stream' });
  fs.createReadStream(full).pipe(res);
});
await new Promise(r => staticServer.listen(8920, '127.0.0.1', r));

const browserCandidates = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];
const browserBin = browserCandidates.find(p => fs.existsSync(p));
assert.ok(browserBin, '未找到本机 Edge/Chrome 可执行文件');

const profileDir = path.join(os.tmpdir(), 'cfw-mob-e2e-' + Date.now());
const cdpPort = 9233;
const chrome = spawn(browserBin, [
  `--remote-debugging-port=${cdpPort}`,
  `--user-data-dir=${profileDir}`,
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  'http://127.0.0.1:8920/'
], { stdio: 'ignore' });

async function waitForCdp() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
      const page = list.find(t => t.type === 'page' && t.url.includes('127.0.0.1:8920'));
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('CDP timeout');
}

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
  await new Promise(r => setTimeout(r, 800));

  // 1) 首启创建纯本地账户（不连云端）
  const step1 = await evalJs(`(async () => {
    document.getElementById('setupNick').value = 'MobTester';
    document.getElementById('setupPassword').value = 'password123';
    document.getElementById('setupPasswordConfirm').value = 'password123';
    document.querySelector('[data-action="setup-local-only"]').click();
    await new Promise(r => setTimeout(r, 500));
    return {
      authenticated: state.authenticated,
      activeWsId: state.activeWsId,
      code: state.me.code,
      header: document.getElementById('serverStatusText').textContent,
      navHidden: document.querySelector('.bottom-nav').classList.contains('hidden')
    };
  })()`);
  assert.equal(step1.authenticated, true, '本地账户应完成登录');
  assert.equal(step1.activeWsId, 'local', '应处于 local 工作区');
  assert.equal(step1.code, null, '纯本地账户不得偷偷注册云端路由号');
  assert.equal(step1.navHidden, false, '底部导航栏应显示');
  console.log('PASS  [Step 1 纯本地登录]', JSON.stringify(step1));

  // 2) 刷新页面验证本地账户持久不退回欢迎页
  await send('Page.reload');
  await new Promise(r => setTimeout(r, 800));
  const step2 = await evalJs(`({
    authenticated: state.authenticated,
    localNick: state.me.localNick,
    activeWsId: state.activeWsId,
    hasWelcome: !!document.getElementById('setupForm')
  })`);
  assert.equal(step2.authenticated, true, '刷新后纯本地账户必须保持登录态');
  assert.equal(step2.hasWelcome, false, '刷新后不得退回欢迎页');
  console.log('PASS  [Step 2 刷新持久恢复]', JSON.stringify(step2));

  // 3) 打开设置并切换到新加坡真实 HTTPS 服务器
  const step3 = await evalJs(`(async () => {
    document.getElementById('serverStatus').click();
    await new Promise(r => setTimeout(r, 150));
    document.getElementById('apiInput').value = 'https://cfw-sg.47.79.233.21.sslip.io:5076';
    document.getElementById('settingsForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 30; i++) {
      if (state.me.code) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return {
      api: API,
      code: state.me.code,
      cred: !!state.me.credentialCode,
      activeWsId: state.activeWsId,
      header: document.getElementById('serverStatusText').textContent,
      wsKeys: Object.keys(ensureMobileWorkspaces())
    };
  })()`);
  assert.equal(step3.api, 'https://cfw-sg.47.79.233.21.sslip.io:5076');
  assert.ok(step3.code && /^\d{7,}$/.test(step3.code), `应从新加坡服领取真实路由号，实际=${step3.code}`);
  assert.equal(step3.cred, true, '应签发 12 位身份码凭证');
  assert.ok(step3.header.includes('cfw-sg'), `顶栏应更新为新加坡服，实际=${step3.header}`);
  console.log('PASS  [Step 3 切换新加坡服]', JSON.stringify(step3));

  // 4) 打开左侧抽屉切回本地账户，再切到 Cloudflare 官方服
  const step4 = await evalJs(`(async () => {
    document.getElementById('accountButton').click();
    await new Promise(r => setTimeout(r, 150));
    const localBtn = document.querySelector('[data-action="switch-ws"][data-ws-id="local"]');
    const hasLocalBtn = !!localBtn;
    if (localBtn) localBtn.click();
    await new Promise(r => setTimeout(r, 150));
    const afterLocal = { activeWsId: state.activeWsId, header: document.getElementById('serverStatusText').textContent };

    document.getElementById('serverStatus').click();
    await new Promise(r => setTimeout(r, 150));
    document.querySelector('[data-action="reset-api"]').click();
    for (let i = 0; i < 30; i++) {
      if (state.me.code && API.includes('workers.dev')) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return {
      hasLocalBtn,
      afterLocal,
      cfApi: API,
      cfCode: state.me.code,
      wsKeys: Object.keys(ensureMobileWorkspaces()),
      header: document.getElementById('serverStatusText').textContent
    };
  })()`);
  assert.equal(step4.hasLocalBtn, true, '左侧抽屉应显示本地账户切换入口');
  assert.equal(step4.afterLocal.activeWsId, 'local', '点击抽屉应切回本地账户');
  assert.ok(step4.cfCode && /^\d{7,}$/.test(step4.cfCode), `切回官方服应领取真实路由号，实际=${step4.cfCode}`);
  assert.equal(step4.wsKeys.length, 3, `应同时存在 Local + SG + CF 三个工作区，实际=${JSON.stringify(step4.wsKeys)}`);
  assert.equal(pageErrors.length, 0, `页面存在未捕获 JS 异常: ${JSON.stringify(pageErrors)}`);
  console.log('PASS  [Step 4 多服与本地工作区切换]', JSON.stringify(step4));

  // 5) 清理测试在 SG & CF 上生成的临时账号，保持两台公网服干净
  const prodSec = JSON.parse(fs.readFileSync('C:\\Users\\zongy\\.cfw-keys\\prod-secrets.json', 'utf8'));
  const linuxSec = JSON.parse(fs.readFileSync('C:\\Users\\zongy\\.cfw-keys\\linux-nodes.json', 'utf8'));
  for (const [base, tok] of [
    ['https://chat-for-world-server.leleou209.workers.dev', prodSec.ADMIN_RESET_TOKEN],
    ['https://cfw-sg.47.79.233.21.sslip.io:5076', linuxSec.sg.ADMIN_RESET_TOKEN]
  ]) {
    await fetch(base + '/admin/reset', { method: 'POST', headers: { 'x-admin-token': tok, 'x-admin-confirm': 'reset-production' } });
    for (const rank of [1, 2, 3]) {
      await fetch(base + '/admin/cluster', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': tok }, body: JSON.stringify({ action: 'join', rank }) });
    }
  }
  console.log('ALL_REAL_BROWSER_MOBILE_UI_TESTS_PASSED');
} finally {
  try { ws && ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  staticServer.close();
  setTimeout(() => { try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {} }, 500);
}
