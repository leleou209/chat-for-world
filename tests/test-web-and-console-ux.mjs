#!/usr/bin/env node
// chat for world · /app（无痕云 App）与 /console（中心管理台）安全 & 体验回归门禁
// Sprint 4 · Cell 4（小P-C）
//
// 覆盖目标（纯 Node 22+ 原生、零第三方依赖）：
// 1. 源码静态断言：动态导入 server/src/web-app-html.js 渲染导出并做内嵌脚本语法校验；
//    内存隐私底线（不得落盘 privateJwk / sessionToken）、移动端无默认侧栏死锁、
//    Panic Wipe 二次确认、错误人话映射与中英双语；admin-console/index.html 的引导门、
//    令牌来源说明、通用危险操作确认、窄屏断点与溢出修复、核心自动化钩子 ID。
// 2. 实时 HTTP 冒烟：隔离临时 DATA_DIR + 随机空闲端口拉起 server/node-server.mjs，
//    验证 GET /app、GET /console 与 POST /registry/bootstrap 重复昵称 409，测完必定关闭并清理。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generateEphemeralX25519, deriveSharedKeyBytes, computeAuthProof } from '../server/src/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_APP_PATH = path.join(ROOT, 'server', 'src', 'web-app-html.js');
const CONSOLE_PATH = path.join(ROOT, 'admin-console', 'index.html');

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

/* ----------------------------- 通用工具 ----------------------------- */

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

// 抽取所有内联 <script>（无 src）源码，用于 new Function 语法校验。
function inlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    if (m[2].trim()) out.push(m[2]);
  }
  return out;
}

function assertInlineScriptsParse(label, html) {
  const scripts = inlineScripts(html);
  assert.ok(scripts.length > 0, `${label} 必须包含至少一个内联 <script>`);
  for (let i = 0; i < scripts.length; i++) {
    assert.doesNotThrow(
      () => new Function(scripts[i]),
      `${label} 第 ${i + 1} 个内联 <script> 无法通过 new Function 语法校验`
    );
  }
  return scripts.length;
}

// 判断 CSS 中是否存在针对某选择器、且带溢出换行修复（overflow / word-break / min-width:0）的规则。
function hasCssOverflowFix(css, selector) {
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    if (!m[1].includes(selector)) continue;
    if (/overflow|word-break|overflow-wrap|min-width\s*:\s*0\b|min\(\s*100%|calc\(\s*100vw/.test(m[2])) return true;
  }
  return false;
}

async function startNodeServer(port, dataDir) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'server', 'node-server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      CFW_ENV: 'production',
      CFW_INIT_CORES: '1',
      CFW_PLUGINS: 'web-app',
      ADMIN_RESET_TOKEN: 'web-console-ux-admin-secret',
      SESSION_SECRET: 'web-console-ux-session-secret-32bytes'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`服务端启动超时\nstdout=${stdoutBuf}\nstderr=${stderrBuf}`)),
      10000
    );
    proc.stdout.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.includes('CFW_LINUX_SERVER_READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', chunk => { stderrBuf += chunk.toString('utf8'); });
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`服务端提前退出 code=${code}\nstdout=${stdoutBuf}\nstderr=${stderrBuf}`));
    });
  });
  return proc;
}

function stopNodeServer(proc) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  try { proc.kill('SIGTERM'); } catch {}
  setTimeout(() => {
    try { if (proc.exitCode === null) proc.kill('SIGKILL'); } catch {}
  }, 1500);
}

/* ----------------------------- 主流程 ----------------------------- */

const webAppModule = await import(pathToFileURL(WEB_APP_PATH).href);
let webHtml = webAppModule.WEB_APP_HTML ?? webAppModule.default;
if (typeof webHtml === 'function') webHtml = webHtml();
const consoleHtml = fs.readFileSync(CONSOLE_PATH, 'utf8');

/* ── 1. server/src/web-app-html.js 静态断言 ── */
await gate('W-01 web-app HTML 渲染导出为有效 HTML', async () => {
  assert.equal(typeof webHtml, 'string', 'web-app 模块必须导出 HTML 字符串（或返回字符串的渲染函数）');
  const trimmed = webHtml.trim();
  assert.match(trimmed, /^<!doctype html>/i, '渲染结果必须以 <!doctype html> 开头');
  assert.match(webHtml, /<html\b/i);
  assert.match(webHtml, /<\/html>\s*$/i);
});

await gate('W-02 web-app 内嵌 <script> 全部通过 new Function 语法校验', async () => {
  const count = assertInlineScriptsParse('web-app', webHtml);
  assert.ok(count >= 1);
});

await gate('W-03 web-app 内存隐私底线：不落盘 privateJwk / sessionToken', async () => {
  assert.doesNotMatch(
    webHtml,
    /sessionStorage\.setItem\s*\(\s*[^)]*(privateJwk|sessionToken)/i,
    '严禁用 sessionStorage.setItem 落盘 privateJwk / sessionToken'
  );
  assert.doesNotMatch(
    webHtml,
    /localStorage\.setItem\s*\(\s*[^)]*(privateJwk|sessionToken)/i,
    '严禁用 localStorage.setItem 落盘 privateJwk / sessionToken'
  );
  assert.doesNotMatch(webHtml, /\bdocument\.cookie\b/, '无痕网页端严禁触碰 document.cookie');
  assert.match(webHtml, /sessionStorage\.setItem\(\s*SESSION_KEY/, '非敏感 UI 偏好应仅经 SESSION_KEY 白名单持久化');
});

await gate('W-04 web-app 移动端无默认侧栏死锁', async () => {
  assert.doesNotMatch(
    webHtml,
    /<aside\b[^>]*\bclass\s*=\s*["'][^"']*\bsidebar\b[^"']*\bopen\b[^"']*["']/i,
    '不得存在默认展开的 <aside class="sidebar open">（窄屏死锁根源）'
  );
  assert.match(webHtml, /id\s*=\s*["']btnCloseSidebar["']/, '必须提供侧栏关闭按钮 btnCloseSidebar');
  assert.match(
    webHtml,
    /id\s*=\s*["']sidebar-?[Bb]ackdrop["']/,
    '必须提供侧栏遮罩（sidebarBackdrop / sidebar-backdrop）'
  );
  assert.doesNotMatch(webHtml, /maximum-scale\s*=\s*1/, '视口不得禁用用户缩放（禁止 maximum-scale=1）');
});

await gate('W-05 web-app Panic Wipe 必须二次确认、不得绕过', async () => {
  assert.match(webHtml, /id\s*=\s*["']wipeModal["']/, '必须包含 wipeModal 确认弹窗');
  assert.match(webHtml, /function\s+openWipeModal\b/, '清除按钮必须先打开确认弹窗，而不是直接销毁');
  assert.match(
    webHtml,
    /\$\(['"]btnPanicWipe['"]\)\.addEventListener\(['"]click['"],\s*openWipeModal\)/,
    'Panic 按钮必须经 openWipeModal 二次确认'
  );
  assert.match(webHtml, /id\s*=\s*["']btnWipeConfirm["']/, '确认弹窗必须提供 btnWipeConfirm');
  assert.match(
    webHtml,
    /\$\(['"]btnWipeConfirm['"]\)[\s\S]{0,200}?panicWipe\(\)/,
    '只有点击确认按钮才允许执行销毁'
  );
  assert.doesNotMatch(
    webHtml,
    /on(?:click|change)\s*=\s*["'][^"']*\b(?:wipeAll|panicWipe|destroy)[A-Za-z]*\s*\(/i,
    '不得存在绕过确认、内联直接触发销毁的按钮行为'
  );
});

await gate('W-06 web-app 错误人话映射与中英双语', async () => {
  assert.ok(
    /nick already in use/i.test(webHtml) || /humanizeServerError/.test(webHtml),
    '必须包含 nick already in use 的友好映射或 humanizeServerError 统一入口'
  );
  assert.match(webHtml, /I18N\s*=\s*\{/, '必须保留结构化 i18n 字典');
  assert.match(webHtml, /\bzh\s*:/, 'i18n 字典必须含中文键');
  assert.match(webHtml, /\ben\s*:/, 'i18n 字典必须含英文键');
  assert.match(webHtml, /[\u4e00-\u9fff]/, '界面必须包含中文文案');
  assert.match(webHtml, /[A-Za-z]{3,}/, '界面必须包含英文文案');
});

/* ── 2. admin-console/index.html 静态断言 ── */
await gate('C-01 console 内嵌 <script> 通过 new Function 语法校验', async () => {
  const count = assertInlineScriptsParse('console', consoleHtml);
  assert.ok(count >= 1);
});

await gate('C-02 console 引导门与 ADMIN_RESET_TOKEN 令牌来源说明', async () => {
  assert.match(consoleHtml, /id\s*=\s*["']connectGate["']/, '必须包含 #connectGate 引导门');
  assert.match(consoleHtml, /ADMIN_RESET_TOKEN/, '必须说明 Admin Token 来源于 ADMIN_RESET_TOKEN');
});

await gate('C-03 console 通用危险操作确认函数 confirmAction', async () => {
  assert.match(consoleHtml, /(?:function\s+confirmAction\b|(?:const|let|var)\s+confirmAction\s*=)/, '必须定义通用 confirmAction 确认函数');
  assert.match(consoleHtml, /confirmAction\s*\(/, 'confirmAction 必须被实际调用（危险操作须经确认）');
});

await gate('C-04 console 窄屏断点与网格/Toast 溢出修复', async () => {
  assert.match(consoleHtml, /@media\s*\(max-width:\s*640px\)/, '必须包含 @media (max-width: 640px) 窄屏断点');
  assert.ok(hasCssOverflowFix(consoleHtml, '.mod-grid'), '.mod-grid 必须有溢出换行/裁切修复规则');
  assert.ok(hasCssOverflowFix(consoleHtml, '.cmd-grid'), '.cmd-grid 必须有溢出换行/裁切修复规则');
  assert.ok(hasCssOverflowFix(consoleHtml, '.toast'), '.toast 必须有溢出换行/裁切修复规则');
});

await gate('C-05 console 核心自动化钩子 ID 保留', async () => {
  const hooks = [
    ['#apiUrl', /id\s*=\s*["']apiUrl["']/],
    ['#adminToken', /id\s*=\s*["']adminToken["']/],
    ['#connectBtn / #btnConnect', /id\s*=\s*["'](?:connectBtn|btnConnect)["']/],
    ['#tabsBar', /id\s*=\s*["']tabsBar["']/]
  ];
  for (const [label, re] of hooks) {
    assert.match(consoleHtml, re, `缺少核心自动化钩子 ${label}`);
  }
});

/* ── 3. 实时 HTTP 冒烟 ── */
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-web-console-ux-'));
let serverProc = null;

async function httpJson(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, contentType: res.headers.get('content-type') || '', text, json };
}

async function createAuthedUser(deviceId, platform) {
  const kp = await generateEphemeralX25519();
  const fpDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kp.pubX));
  const fp = [...new Uint8Array(fpDigest)].slice(0, 8)
    .map(b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');

  const regRes = await fetch(`${baseUrl}/registry/identity`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fp, pub: { x25519: kp.pubX }, deviceId, platform, deviceLabel: deviceId })
  });
  assert.equal(regRes.status, 200, `注册失败：${regRes.status}`);
  const reg = await regRes.json();
  assert.equal(reg.ok, true, `注册未成功：${JSON.stringify(reg)}`);
  const code = reg.code;

  const chRes = await fetch(`${baseUrl}/registry/auth/challenge`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceId })
  });
  assert.equal(chRes.status, 200, `challenge 失败：${chRes.status}`);
  const ch = await chRes.json();

  const shared = await deriveSharedKeyBytes(kp.privJwk, ch.serverEphemPub);
  const proof = await computeAuthProof(shared, {
    challengeId: ch.challengeId, code: ch.code, deviceId, nonce: ch.nonce
  });
  const verRes = await fetch(`${baseUrl}/registry/auth/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: ch.code, challengeId: ch.challengeId, deviceId, proof })
  });
  assert.equal(verRes.status, 200, `verify 失败：${verRes.status}`);
  const ver = await verRes.json();
  return { code, token: ver.token };
}

try {
  serverProc = await startNodeServer(port, dataDir);

  await gate('H-00 GET / 返回产品介绍页（零存储 + CSP + 内嵌脚本可解析 + worker 404）', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200, `GET / 状态应为 200，实际 ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
    assert.match(res.headers.get('content-security-policy') || '', /default-src 'none'/i);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const html = await res.text();
    assert.match(html, /Chat for World/);
    assert.doesNotMatch(html, /\b(localStorage|sessionStorage|document\.cookie|indexedDB)\b/i, '介绍页严禁使用任何浏览器持久化存储');
    const scriptCount = assertInlineScriptsParse('landing', html);
    assert.ok(scriptCount >= 1, '介绍页应包含可解析的内嵌脚本');

    const headRes = await fetch(`${baseUrl}/`, { method: 'HEAD' });
    assert.equal(headRes.status, 200, `HEAD / 应返回 200，实际 ${headRes.status}`);

    const workerMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'worker.js')).href);
    const workerRes = await workerMod.default.fetch(
      new Request('https://worker.example.com/', { method: 'GET' }),
      { CFW_ROLE: 'worker', CFW_MODULES: '' }
    );
    assert.equal(workerRes.status, 404, `纯 worker 节点 GET / 必须严格返回 404，实际 ${workerRes.status}`);
  });

  await gate('H-01 GET /app 启用 web-app 时返回无痕页面', async () => {
    const res = await fetch(`${baseUrl}/app`);
    assert.equal(res.status, 200, `GET /app 状态应为 200，实际 ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
    const html = await res.text();
    assert.match(html, /wipeModal/, '/app 必须包含 wipeModal');
    assert.match(html, /btnCloseSidebar/, '/app 必须包含 btnCloseSidebar');
  });

  await gate('H-02 GET /console 返回管理台引导页', async () => {
    const res = await fetch(`${baseUrl}/console`);
    assert.equal(res.status, 200, `GET /console 状态应为 200，实际 ${res.status}`);
    assert.match(res.headers.get('content-type') || '', /text\/html/i);
    const html = await res.text();
    assert.match(html, /connectGate/, '/console 必须包含 connectGate');
    assert.match(html, /ADMIN_RESET_TOKEN/, '/console 必须说明 ADMIN_RESET_TOKEN 令牌来源');
  });

  await gate('H-03 POST /registry/bootstrap 重复昵称如实返回 409', async () => {
    const alice = await createAuthedUser('win:webux-alice-01', 'windows');
    const bob = await createAuthedUser('android:webux-bob-01', 'android');
    const nick = 'DupNick';

    const first = await httpJson('/registry/bootstrap', {
      method: 'POST', token: alice.token, body: { code: alice.code, nick }
    });
    assert.equal(first.status, 200, `首个自举应成功，实际 ${first.status}: ${first.text}`);

    const second = await httpJson('/registry/bootstrap', {
      method: 'POST', token: bob.token, body: { code: bob.code, nick }
    });
    assert.equal(second.status, 409, `重复昵称应返回 409，实际 ${second.status}: ${second.text}`);
    assert.match(
      String((second.json && second.json.error) || ''),
      /nick already in use/i,
      '409 响应必须携带 nick already in use 供前端人话映射'
    );
  });
} finally {
  stopNodeServer(serverProc);
  await sleep(150);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
}

const failed = gates.filter(g => !g.ok);
console.log(`\nweb-and-console-ux: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
