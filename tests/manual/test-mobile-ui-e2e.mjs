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

const root = path.resolve(import.meta.dirname, '../..');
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

  // 1) 首启创建纯本地账户（不连云端，零远端请求）
  const step1 = await evalJs(`(async () => {
    document.getElementById('setupNick').value = 'LocalPrivateNick';
    document.getElementById('setupPassword').value = 'password123';
    document.getElementById('setupPasswordConfirm').value = 'password123';
    document.getElementById('setupForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise(r => setTimeout(r, 500));
    return {
      authenticated: state.authenticated,
      activeWsId: state.activeWsId,
      localNick: state.me.localNick,
      code: state.me.code,
      header: document.getElementById('serverStatusText').textContent,
      navHidden: document.querySelector('.bottom-nav').classList.contains('hidden')
    };
  })()`);
  assert.equal(step1.authenticated, true, '本地账户应完成登录');
  assert.equal(step1.activeWsId, 'local', '应处于 local 工作区');
  assert.equal(step1.localNick, 'LocalPrivateNick', '本地昵称应正确保存');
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
  assert.equal(step2.localNick, 'LocalPrivateNick', '刷新后本地昵称必须保留');
  assert.equal(step2.hasWelcome, false, '刷新后不得退回欢迎页');
  console.log('PASS  [Step 2 刷新持久恢复]', JSON.stringify(step2));

  // 3) 打开云端服务器管理弹窗（Harness 厂商卡片中枢）：不直接裸露大表单，点「增加云服务器」弹出空白表单并注册测试服 A
  const testSgUrl = (process.env.CFW_TEST_SG_URL || 'https://staging.cfw.example.com').replace(/\/+$/, '');
  const testCfUrl = (process.env.CFW_TEST_CF_URL || 'https://cfw.example.com').replace(/\/+$/, '');
  const step3 = await evalJs(`(async () => {
    document.getElementById('serverStatus').click();
    await new Promise(r => setTimeout(r, 150));
    const hubHasInlineForm = !!document.getElementById('settingsForm');
    document.querySelector('[data-action="open-cloud-join"]').click();
    await new Promise(r => setTimeout(r, 150));
    const initialCloudNickValue = document.getElementById('cloudJoinNick').value;
    document.getElementById('apiInput').value = ${JSON.stringify(testSgUrl)};
    document.getElementById('cloudJoinNick').value = 'SgMaskOne';
    document.getElementById('cloudJoinVc').value = '123456';
    document.getElementById('settingsForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 40; i++) {
      if (state.me.code && state.me.bootstrapped) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return {
      hubHasInlineForm,
      initialCloudNickValue,
      api: API,
      code: state.me.code,
      cred: !!state.me.credentialCode,
      bootstrapped: state.me.bootstrapped,
      cloudNick: state.me.name,
      localNick: state.me.localNick,
      activeWsId: state.activeWsId,
      header: document.getElementById('serverStatusText').textContent,
      wsKeys: Object.keys(ensureMobileWorkspaces())
    };
  })()`);
  assert.equal(step3.hubHasInlineForm, false, '建构 160：打开服务器管理中枢不得直接裸露 #settingsForm 表单');
  assert.equal(step3.initialCloudNickValue, '', '铁律 1+3：新增云端表单的昵称输入框必须为空白，绝不得预填 localNick');
  assert.equal(step3.api, testSgUrl);
  assert.ok(step3.code && /^\d{7,}$/.test(step3.code), `应从测试服领取真实路由号，实际=${step3.code}`);
  assert.equal(step3.cred, true, '应签发 12 位身份码凭证');
  assert.equal(step3.cloudNick, 'SgMaskOne', '云端马甲应独立生效');
  assert.equal(step3.localNick, 'LocalPrivateNick', '注册云端马甲绝不得覆盖 localNick');
  assert.ok(step3.header && step3.header.length > 0, `顶栏应显示友好服务器名，实际=${step3.header}`);
  console.log('PASS  [Step 3 独立空白表单注册新加坡服]', JSON.stringify(step3));

  // 3.5) 事务化回滚测试（P0-2 回归守卫）：连接无效域名必须报错、弹窗不关、绝不产生坏工作区或假成功 Toast
  const stepBad = await evalJs(`(async () => {
    document.getElementById('toastRoot').innerHTML = '';
    document.getElementById('serverStatus').click();
    await new Promise(r => setTimeout(r, 120));
    document.querySelector('[data-action="open-cloud-join"]').click();
    await new Promise(r => setTimeout(r, 120));
    document.getElementById('apiInput').value = 'https://127.0.0.1:19999';
    document.getElementById('cloudJoinNick').value = 'BadMask';
    document.getElementById('settingsForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 20; i++) {
      if (document.querySelectorAll('#toastRoot .toast').length > 0) break;
      await new Promise(r => setTimeout(r, 200));
    }
    const modalStillOpen = !document.getElementById('modalRoot').classList.contains('hidden');
    const wsKeys = Object.keys(ensureMobileWorkspaces());
    const toasts = [...document.querySelectorAll('#toastRoot .toast')].map(t => t.textContent);
    closeModal();
    return { modalStillOpen, wsKeys, activeWsId: state.activeWsId, toasts };
  })()`);
  assert.equal(stepBad.modalStillOpen, true, 'P0-2：接入失败时弹窗必须保持打开以便修改地址');
  assert.equal(stepBad.wsKeys.length, 2, `P0-2：接入失败绝不得产生僵尸云端工作区，实际=${JSON.stringify(stepBad.wsKeys)}`);
  assert.ok(stepBad.toasts.some(t => t.includes('接入失败')), `P0-2：接入失败必须弹出真实错误提示，实际=${JSON.stringify(stepBad.toasts)}`);
  assert.ok(!stepBad.toasts.some(t => t.includes('BadMask')), `P0-2：接入失败绝不得弹出假成功提示，实际=${JSON.stringify(stepBad.toasts)}`);
  console.log('PASS  [Step 3.5 失败事务回滚与零僵尸工作区]', JSON.stringify(stepBad));

  // 4) 左侧抽屉切回本地账户，再以另一个独立马甲接入 Cloudflare 官方服，并验证刷新后 3 个工作区全部持久化保留
  const step4 = await evalJs(`(async () => {
    document.getElementById('accountButton').click();
    await new Promise(r => setTimeout(r, 150));
    const localBtn = document.querySelector('[data-action="switch-ws"][data-ws-id="local"]');
    const hasLocalBtn = !!localBtn;
    if (localBtn) localBtn.click();
    await new Promise(r => setTimeout(r, 150));
    const afterLocal = {
      activeWsId: state.activeWsId,
      displayName: state.me.name,
      header: document.getElementById('serverStatusText').textContent
    };

    document.getElementById('serverStatus').click();
    await new Promise(r => setTimeout(r, 150));
    document.querySelector('[data-action="open-cloud-join"]').click();
    await new Promise(r => setTimeout(r, 150));
    const secondInitialNick = document.getElementById('cloudJoinNick').value;
    document.getElementById('apiInput').value = ${JSON.stringify(testCfUrl)};
    document.getElementById('cloudJoinNick').value = 'CfMaskTwo';
    document.getElementById('settingsForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 40; i++) {
      if (state.me.code && API === ${JSON.stringify(testCfUrl)} && state.me.bootstrapped) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return {
      hasLocalBtn,
      afterLocal,
      secondInitialNick,
      cfApi: API,
      cfCode: state.me.code,
      cfNick: state.me.name,
      localNick: state.me.localNick,
      wsKeys: Object.keys(ensureMobileWorkspaces()),
      header: document.getElementById('serverStatusText').textContent
    };
  })()`);
  assert.equal(step4.hasLocalBtn, true, '左侧抽屉应显示本地账户切换入口');
  assert.equal(step4.afterLocal.activeWsId, 'local', '点击抽屉应切回本地账户');
  assert.equal(step4.afterLocal.displayName, 'LocalPrivateNick', '切回本地账户应恢复显示 localNick');
  assert.equal(step4.secondInitialNick, '', '再次打开新增云端表单仍必须空白');
  assert.ok(step4.cfCode && /^\d{7,}$/.test(step4.cfCode), `接入官方服应领取真实路由号，实际=${step4.cfCode}`);
  assert.equal(step4.cfNick, 'CfMaskTwo', '官方服应使用独立马甲');
  assert.equal(step4.localNick, 'LocalPrivateNick', '本地昵称仍必须完好无损');
  assert.equal(step4.wsKeys.length, 3, `应同时存在 Local + SG + CF 三个工作区，实际=${JSON.stringify(step4.wsKeys)}`);
  console.log('PASS  [Step 4 多服隔离马甲与本地切换]', JSON.stringify(step4));

  // 5) 刷新页面验证全部 3 个工作区（含各自独立 cloudNick、code）完整持久化不丢失
  await send('Page.reload');
  await new Promise(r => setTimeout(r, 800));
  const step5 = await evalJs(`(() => {
    const wss = ensureMobileWorkspaces();
    const summary = Object.values(wss).map(w => ({ id: w.id, kind: w.kind, cloudNick: w.cloudNick || null, hasCode: !!w.code }));
    return { activeWsId: state.activeWsId, localNick: state.me.localNick, summary };
  })()`);
  assert.equal(step5.localNick, 'LocalPrivateNick', '刷新后 localNick 必须不变');
  assert.equal(step5.summary.length, 3, '铁律 5：刷新后 3 个工作区必须完整保留');
  assert.ok(step5.summary.some(w => w.cloudNick === 'SgMaskOne' && w.hasCode), '新加坡工作区持久化完整');
  assert.ok(step5.summary.some(w => w.cloudNick === 'CfMaskTwo' && w.hasCode), '官方服工作区持久化完整');
  assert.equal(pageErrors.length, 0, `页面存在未捕获 JS 异常: ${JSON.stringify(pageErrors)}`);
  console.log('PASS  [Step 5 刷新后多工作区全量持久化]', JSON.stringify(step5));

  console.log('ALL_REAL_BROWSER_MOBILE_UI_TESTS_PASSED');
} finally {
  // 无论中途成功还是失败，均清理测试服上的测试账号（通过环境变量注入测试服地址与密钥）
  try {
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
  } catch {}
  try { ws && ws.close(); } catch {}
  try { chrome.kill(); } catch {}
  try { staticServer.closeAllConnections?.(); } catch {}
  try { staticServer.close(); } catch {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
}
process.exit(0);
