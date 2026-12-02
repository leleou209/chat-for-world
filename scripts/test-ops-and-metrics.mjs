#!/usr/bin/env node
// chat for world · 运维与指标回归门禁（Sprint 5 · Cell 4）
//
// 纯 Node 22+（零第三方依赖），覆盖：
//   T-01  CFW_TRUSTED_PROXIES CIDR 解析契约（精确 IP + IPv4 CIDR + ::ffff: 映射剥离）
//   T-02  CFW_PEERS `#upstream` / `#peer` 解析（endpoint 去片段、role 正确）
//   T-03  Prometheus GET /metrics 鉴权与格式（无 Token 401 / 管理员 200 / 不泄漏明文密钥）
//   T-04  /console 英文切换与脱敏诊断钩子（#btnLangToggle / #btnCopyDiag）
//   T-05  init:env / deploy:linux DX 脚手架与 doctor 无私有 Host 警告
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_SERVER = path.join(ROOT, 'server', 'node-server.mjs');
const CONSOLE_HTML = path.join(ROOT, 'admin-console', 'index.html');
const PACKAGE_JSON = path.join(ROOT, 'package.json');
const CFW_CLI = path.join(ROOT, 'scripts', 'cfw.mjs');

const ADMIN_TOKEN = 'ops-metrics-admin-secret-token';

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

async function startNodeServer(port, dataDir, extraEnv = {}) {
  const proc = spawn(process.execPath, [NODE_SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      CFW_ENV: 'production',
      CFW_INIT_CORES: '1',
      CFW_PLUGINS: '',
      ADMIN_RESET_TOKEN: ADMIN_TOKEN,
      SESSION_SECRET: 'ops-metrics-session-secret-32bytes!!',
      ...extraEnv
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

/* ── T-01 CFW_TRUSTED_PROXIES CIDR & 防伪造 ── */
await gate('T-01 CFW_TRUSTED_PROXIES CIDR 解析契约（精确 IP / CIDR / ::ffff: 剥离）', async () => {
  const src = fs.readFileSync(NODE_SERVER, 'utf8');
  assert.match(src, /CFW_TRUSTED_PROXIES/, 'node-server.mjs 必须读取 CFW_TRUSTED_PROXIES');
  assert.match(src, /isTrustedProxy/, '必须实现 isTrustedProxy(remoteIp) 判定函数');
  assert.match(src, /::ffff:/, '必须自动剥离 ::ffff: IPv4 映射前缀（支持 ::ffff:172.18.0.5）');
  assert.match(src, /\/(12|8|16)|CIDR|cidr|prefix/i, '必须支持 IPv4 CIDR 网段（如 172.16.0.0/12 覆盖 172.18.0.5）');
  assert.match(src, /x-forwarded-for|x-real-ip/i, '受信代理才允许采信 X-Forwarded-For / X-Real-IP');
});

/* ── 启动隔离临时节点（T-01 启动验证 + T-02 + T-03 共用） ── */
const port = await getFreePort();
const baseUrl = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-ops-metrics-'));
let serverProc = null;
let serverUp = false;

await gate('T-01b 以 CFW_TRUSTED_PROXIES=127.0.0.1,172.16.0.0/12 启动临时节点并通过健康检查', async () => {
  serverProc = await startNodeServer(port, dataDir, {
    CFW_TRUSTED_PROXIES: '127.0.0.1,172.16.0.0/12',
    CFW_PEERS: 'hub-a=https://hub-a.example.net#upstream,peer-b=https://peer-b.example.net#peer'
  });
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200, `GET /health 应为 200，实际 ${res.status}`);
  serverUp = true;
});

if (serverUp) {
  /* ── T-02 CFW_PEERS #upstream 解析 ── */
  await gate('T-02 CFW_PEERS #upstream / #peer 解析（endpoint 去片段且 role 正确）', async () => {
    const res = await fetch(`${baseUrl}/federation/peers`, {
      headers: { 'x-admin-token': ADMIN_TOKEN }
    });
    assert.equal(res.status, 200, `GET /federation/peers 应为 200，实际 ${res.status}`);
    const body = await res.json();
    assert.equal(body.ok, true, `peers 查询未成功：${JSON.stringify(body)}`);
    const peers = Array.isArray(body.peers) ? body.peers : [];
    const hub = peers.find(p => p.peerId === 'hub-a');
    const peer = peers.find(p => p.peerId === 'peer-b');
    assert.ok(hub, '缺少种子友邻 hub-a');
    assert.ok(peer, '缺少种子友邻 peer-b');
    assert.equal(String(hub.endpoint).replace(/\/+$/, ''), 'https://hub-a.example.net', 'hub-a endpoint 必须剥离 #upstream 片段');
    assert.ok(!String(hub.endpoint).includes('#'), 'hub-a endpoint 不得残留 #upstream 片段');
    assert.equal(hub.role, 'upstream', 'hub-a role 必须为 upstream');
    assert.equal(String(peer.endpoint).replace(/\/+$/, ''), 'https://peer-b.example.net', 'peer-b endpoint 必须保持干净');
    assert.equal(peer.role, 'peer', 'peer-b role 必须为 peer');
  });

  /* ── T-03 Prometheus /metrics 鉴权与格式 ── */
  await gate('T-03 GET /metrics 无 Token 401 / 管理员 200 且格式合规不泄密', async () => {
    const anon = await fetch(`${baseUrl}/metrics`);
    assert.equal(anon.status, 401, `匿名访问 /metrics 必须 401，实际 ${anon.status}`);

    const wrong = await fetch(`${baseUrl}/metrics`, {
      headers: { 'x-admin-token': 'definitely-not-the-token' }
    });
    assert.equal(wrong.status, 401, `错误 Token 访问 /metrics 必须 401，实际 ${wrong.status}`);

    const okRes = await fetch(`${baseUrl}/metrics`, {
      headers: { 'x-admin-token': ADMIN_TOKEN }
    });
    assert.equal(okRes.status, 200, `管理员访问 /metrics 必须 200，实际 ${okRes.status}`);
    const contentType = okRes.headers.get('content-type') || '';
    assert.match(contentType, /text\/plain/i, `Content-Type 应为 text/plain，实际 ${contentType}`);
    const text = await okRes.text();
    for (const metric of ['cfw_info', 'cfw_mods_enabled_total', 'cfw_shards_total']) {
      assert.ok(text.includes(metric), `指标输出必须包含 ${metric}`);
    }
    assert.ok(!text.includes(ADMIN_TOKEN), '/metrics 严禁泄漏 ADMIN_RESET_TOKEN 明文');
  });
}

await gate('清理临时节点进程', async () => {
  stopNodeServer(serverProc);
  await sleep(150);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
});

/* ── T-04 /console 英文切换与脱敏诊断钩子 ── */
await gate('T-04 /console 含 #btnLangToggle 与 #btnCopyDiag 钩子', async () => {
  const html = fs.readFileSync(CONSOLE_HTML, 'utf8');
  assert.match(html, /id\s*=\s*["']btnLangToggle["']/, '缺少语言切换钩子 #btnLangToggle');
  assert.match(html, /id\s*=\s*["']btnCopyDiag["']/, '缺少脱敏诊断复制钩子 #btnCopyDiag');
});

/* ── T-05 init:env / deploy:linux DX 与 doctor 无私有警告 ── */
await gate('T-05 init:env / deploy:linux 脚手架与 doctor 可选跳过', async () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, 'utf8'));
  assert.ok(pkg.scripts && pkg.scripts['init:env'], 'package.json 缺少脚本 init:env');
  assert.ok(pkg.scripts && pkg.scripts['deploy:linux'], 'package.json 缺少脚本 deploy:linux');
  assert.ok(pkg.scripts && pkg.scripts['deploy:sg'], '必须保留 deploy:sg 兼容别名');

  const cli = fs.readFileSync(CFW_CLI, 'utf8');
  assert.match(cli, /init-env/, 'scripts/cfw.mjs 缺少 init-env 子命令');
  assert.match(cli, /CFW_SSH_HOST/, 'scripts/cfw.mjs 必须支持 CFW_SSH_HOST');
  assert.match(cli, /resolveRemoteHost/, 'scripts/cfw.mjs 缺少通用 Linux 部署主机解析');

  // 行为校验：未配置 CFW_SSH_HOST 时不得再对普通外部贡献者报 Host 'sg' 警告。
  const res = spawn(process.execPath, [CFW_CLI, 'doctor'], {
    cwd: ROOT,
    env: { ...process.env, CFW_SSH_HOST: '', CFW_SG_HOST: '' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  res.stdout.on('data', c => { stdout += c.toString('utf8'); });
  res.stderr.on('data', c => { stderr += c.toString('utf8'); });
  await new Promise(resolve => res.on('exit', resolve));
  // 只关心部署目标检查项：未配置 CFW_SSH_HOST 时必须 SKIP，且不得出现私有 Host 'sg' 警告。
  // 不约束整体退出码，避免无关的环境漂移（如 sync 状态）干扰本条 DX 断言。
  assert.doesNotMatch(stdout + stderr, /Host 'sg' not found/, '未配置 CFW_SSH_HOST 时不得报 Host \'sg\' 警告');
  assert.match(stdout, /SKIP/, '未配置部署目标时 doctor 应标记 SKIP (optional)');
});

const failed = gates.filter(g => !g.ok);
console.log(`\nops-and-metrics: ${gates.length - failed.length}/${gates.length} passed`);
process.exit(failed.length ? 1 : 0);
