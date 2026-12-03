#!/usr/bin/env node
// Chat for World · 空核挂件（CFW_CORE_MODE=shell）、官方评分板（/scoreboard）与加密核准入回归门禁
//
// 纯 Node 22+（零第三方依赖），端到端验证真实 server/node-server.mjs + shared/mod-client.js + shared/invite-link.js：
//   T-01  空核挂件模式（CFW_CORE_MODE=shell）：/health 声明 shell & capabilities.im=false；
//         /registry/identity、/signal/ws、/relay/send、/mux/ws、/app 全部返回 403 shell_core_no_im；
//         /console、/plugins/manifest、/scoreboard、/admin/scoreboard/upsert 正常工作
//   T-02  官方评分板（/scoreboard & /trust-wall/scoreboard & /scoreboard/announce & /admin/scoreboard/{upsert,remove}）：
//         未授权 announce 返回 401；合法 token announce + admin upsert 正确聚合、排序并标识 accessMode(encrypted|open)；
//         CFWModClient.fetchScoreboard() 与 inspectRegistrationRequirements() 精准识别 shell 与评分板节点
//   T-03  加密核模式（CFW_ACCESS_MODE=encrypted）：
//         /health 公开披露 accessMode=encrypted & encryptedGate=true，绝不泄漏明文 accessKey；
//         无凭证注册 -> 403 encrypted_access_required；错误 proof -> 403 invalid_access_proof；
//         GET /access/challenge + CFWModClient.buildEncryptedAccessPayload（支持 string & {x25519,ed25519} pub）-> 200 成功；
//         重放同一 nonce -> 403 access_challenge_expired
//   T-04  加密核签名入服票据（/admin/access/tickets & revoke）：
//         签发 maxUses=1 票据 -> 第 1 次注册 200，第 2 次 403 access_ticket_exhausted；
//         篡改票据 -> 403 invalid_access_ticket；吊销票据 -> 403 access_ticket_revoked
//   T-05  shared/invite-link.js 扩展（key / ticket / computeAccessChallengeProof）与双端 & /console 静态接入契约
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_SERVER = path.join(ROOT, 'server', 'node-server.mjs');
const CFWModClient = require(path.join(ROOT, 'shared', 'mod-client.js'));
const CFWInviteLink = require(path.join(ROOT, 'shared', 'invite-link.js'));

const ADMIN_TOKEN = 'shell-enc-admin-secret-token-2026';
const ANNOUNCE_TOKEN = 'scoreboard-announce-token-2026';
const ACCESS_KEY = 'cfw-secret-room-key-alpha-99';

const gates = [];
async function gate(name, fn) {
  try {
    await fn();
    gates.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    gates.push({ name, ok: false, error: err && err.message ? err.message : String(err) });
    console.log(`FAIL  ${name}\n      ${String((err && err.stack) || err).split('\n').slice(0, 6).join('\n      ')}`);
  }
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
      SESSION_SECRET: 'shell-enc-session-secret-32bytes!!',
      ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let stdoutBuf = '';
  let stderrBuf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`node-server start timeout\nSTDOUT: ${stdoutBuf}\nSTDERR: ${stderrBuf}`));
    }, 15000);
    proc.stdout.on('data', chunk => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.includes('CFW_LINUX_SERVER_READY')) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', chunk => {
      stderrBuf += chunk.toString('utf8');
    });
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`node-server exited early (${code})\nSTDOUT: ${stdoutBuf}\nSTDERR: ${stderrBuf}`));
    });
  });

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    stop: async () => {
      if (proc.exitCode !== null) return;
      proc.kill('SIGTERM');
      await new Promise(resolve => {
        const t = setTimeout(() => {
          try { proc.kill('SIGKILL'); } catch {}
          resolve();
        }, 3000);
        proc.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  };
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, ok: res.ok, data, text };
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-shell-enc-'));
const serversToStop = [];

try {
  // 启动空核挂件服务器（CFW_CORE_MODE=shell）
  const shellPort = await getFreePort();
  const shellSrv = await startNodeServer(shellPort, path.join(tmpRoot, 'shell'), {
    CFW_CORE_MODE: 'shell',
    CFW_NODE_NAME: 'Official Scoreboard Shell',
    SCOREBOARD_ANNOUNCE_TOKEN: ANNOUNCE_TOKEN
  });
  serversToStop.push(shellSrv);

  // 启动加密核聊天服务器（CFW_ACCESS_MODE=encrypted）
  const encPort = await getFreePort();
  const encSrv = await startNodeServer(encPort, path.join(tmpRoot, 'encrypted'), {
    CFW_CORE_MODE: 'full',
    CFW_ACCESS_MODE: 'encrypted',
    CFW_ACCESS_KEY: ACCESS_KEY,
    CFW_NODE_NAME: 'Encrypted Private Core'
  });
  serversToStop.push(encSrv);

  // T-01: 空核挂件模式（CFW_CORE_MODE=shell）
  await gate('T-01 Shell core (/health & IM routes blocked 403 & framework alive)', async () => {
    const h = await fetchJson(`${shellSrv.baseUrl}/health`);
    assert.equal(h.status, 200);
    assert.equal(h.data.coreMode, 'shell');
    assert.equal(h.data.capabilities.im, false);
    assert.equal(h.data.capabilities.scoreboard, true);
    assert.equal(h.data.scoreboardEnabled, true);

    // IM 路由全部拒绝并返回 shell_core_no_im
    const reg = await fetchJson(`${shellSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-shell-1', pub: 'pub-shell-1' })
    });
    assert.equal(reg.status, 403);
    assert.equal(reg.data.error, 'shell_core_no_im');

    const relay = await fetchJson(`${shellSrv.baseUrl}/relay/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(relay.status, 403);
    assert.equal(relay.data.error, 'shell_core_no_im');

    const sig = await fetchJson(`${shellSrv.baseUrl}/signal/ws`);
    assert.equal(sig.status, 403);
    assert.equal(sig.data.error, 'shell_core_no_im');

    const mux = await fetchJson(`${shellSrv.baseUrl}/mux/ws`);
    assert.equal(mux.status, 403);
    assert.equal(mux.data.error, 'shell_core_no_im');

    const webApp = await fetchJson(`${shellSrv.baseUrl}/app`);
    assert.equal(webApp.status, 403);
    assert.equal(webApp.data.error, 'shell_core_no_im');

    // 框架路由（/console、/plugins/manifest、/scoreboard）保持可用
    const consoleRes = await fetch(`${shellSrv.baseUrl}/console`);
    assert.equal(consoleRes.status, 200);
    const mf = await fetchJson(`${shellSrv.baseUrl}/plugins/manifest`);
    assert.equal(mf.status, 200);
    assert.equal(mf.data.ok, true);

    // CFWModClient.inspectRegistrationRequirements 准确识别 shell 模式
    const reqInfo = await CFWModClient.inspectRegistrationRequirements(shellSrv.baseUrl, { force: true });
    assert.equal(reqInfo.ok, true);
    assert.equal(reqInfo.coreMode, 'shell');
    assert.equal(reqInfo.scoreboardEnabled, true);
  });

  // T-02: 官方评分板（/scoreboard, /trust-wall/scoreboard, /scoreboard/announce, /admin/scoreboard/*）
  await gate('T-02 Official scoreboard announce, admin upsert/remove & CFWModClient.fetchScoreboard', async () => {
    // 无 token 上报必须 401
    const unauth = await fetchJson(`${shellSrv.baseUrl}/scoreboard/announce`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Rogue', url: 'https://rogue.example.com' })
    });
    assert.equal(unauth.status, 401);

    // 携带合法 x-scoreboard-token 上报加密核节点
    const ann1 = await fetchJson(`${shellSrv.baseUrl}/scoreboard/announce`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-scoreboard-token': ANNOUNCE_TOKEN },
      body: JSON.stringify({
        name: 'Alpha Encrypted Hub',
        url: 'https://alpha-enc.example.com',
        cores: 3,
        accessMode: 'encrypted',
        score: 96,
        status: 'verified'
      })
    });
    assert.equal(ann1.status, 200);
    assert.equal(ann1.data.ok, true);

    // 通过 /admin/scoreboard/upsert 登记开放核节点
    const ups = await fetchJson(`${shellSrv.baseUrl}/admin/scoreboard/upsert`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({
        name: 'Beta Open Hub',
        url: 'https://beta-open.example.com',
        cores: 2,
        accessMode: 'open',
        score: 88,
        status: 'verified'
      })
    });
    assert.equal(ups.status, 200);
    assert.equal(ups.data.ok, true);

    // 拉取公开评分板并校验排序与字段
    const sb = await CFWModClient.fetchScoreboard(shellSrv.baseUrl);
    assert.equal(sb.ok, true);
    assert.equal(sb.coreMode, 'shell');
    assert.equal(sb.servers.length, 2);
    assert.equal(sb.servers[0].name, 'Alpha Encrypted Hub');
    assert.equal(sb.servers[0].accessMode, 'encrypted');
    assert.equal(sb.servers[0].score, 96);
    assert.equal(sb.servers[1].name, 'Beta Open Hub');
    assert.equal(sb.servers[1].accessMode, 'open');

    // 兼容别名 /trust-wall/scoreboard
    const aliasRes = await fetchJson(`${shellSrv.baseUrl}/trust-wall/scoreboard`);
    assert.equal(aliasRes.status, 200);
    assert.equal(aliasRes.data.servers.length, 2);

    // 管理员移除节点
    const rem = await fetchJson(`${shellSrv.baseUrl}/admin/scoreboard/remove`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ url: 'https://beta-open.example.com' })
    });
    assert.equal(rem.status, 200);
    const sbAfter = await CFWModClient.fetchScoreboard(shellSrv.baseUrl);
    assert.equal(sbAfter.servers.length, 1);
    assert.equal(sbAfter.servers[0].url, 'https://alpha-enc.example.com');
  });

  // T-03: 加密核零明文 HMAC-SHA256 挑战认证（支持 string 与 object pub，防重放）
  await gate('T-03 Encrypted core zero-plaintext HMAC challenge, object pub & anti-replay', async () => {
    const h = await fetchJson(`${encSrv.baseUrl}/health`);
    assert.equal(h.status, 200);
    assert.equal(h.data.coreMode, 'full');
    assert.equal(h.data.accessMode, 'encrypted');
    assert.equal(h.data.encryptedGate, true);
    assert.equal(h.data.capabilities.encryptedAccess, true);
    assert.equal(h.text.includes(ACCESS_KEY), false, '/health must never leak plaintext accessKey');

    const reqInfo = await CFWModClient.inspectRegistrationRequirements(encSrv.baseUrl, { force: true });
    assert.equal(reqInfo.ok, true);
    assert.equal(reqInfo.accessMode, 'encrypted');
    assert.equal(reqInfo.encryptedGate, true);

    // 1) 无凭证注册 -> 403 encrypted_access_required
    const noAuth = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-noauth-01', pub: { x25519: 'x-noauth', ed25519: 'e-noauth' } })
    });
    assert.equal(noAuth.status, 403);
    assert.equal(noAuth.data.error, 'encrypted_access_required');

    // 2) 错误密钥挑战 -> 403 invalid_access_proof
    const pubObj = { x25519: 'x25519-alice-pub', ed25519: 'ed25519-alice-pub' };
    const wrongPayload = await CFWModClient.buildEncryptedAccessPayload(encSrv.baseUrl, pubObj, 'wrong-secret-key');
    assert.equal(wrongPayload.ok, true);
    const badRes = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-alice-01', pub: pubObj, ...wrongPayload.payload })
    });
    assert.equal(badRes.status, 403);
    assert.equal(badRes.data.error, 'invalid_access_proof');

    // 3) 正确密钥零明文 HMAC-SHA256 挑战（使用对象形态 pub）-> 200 注册成功
    const goodPayload = await CFWModClient.buildEncryptedAccessPayload(encSrv.baseUrl, pubObj, ACCESS_KEY);
    assert.equal(goodPayload.ok, true);
    assert.equal(goodPayload.mode, 'challenge');
    assert.equal(JSON.stringify(goodPayload.payload).includes(ACCESS_KEY), false, 'Challenge payload must not include plaintext accessKey');
    const okRes = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-alice-02', pub: pubObj, ...goodPayload.payload })
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.ok, true);
    assert.ok(okRes.data.code, 'Expected route ID (code) on encrypted registration');

    // 4) 重放相同 nonce -> 403 access_challenge_expired
    const replayRes = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-alice-03', pub: pubObj, ...goodPayload.payload })
    });
    assert.equal(replayRes.status, 403);
    assert.equal(replayRes.data.error, 'access_challenge_expired');
  });

  // T-04: 签名入服票据（限次、防篡改、吊销）
  await gate('T-04 Encrypted core signed tickets (maxUses=1, tamper rejection, revoke)', async () => {
    // 签发 1 次有效票据
    const issue1 = await fetchJson(`${encSrv.baseUrl}/admin/access/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ label: 'one-shot-invite', maxUses: 1, ttlHours: 24 })
    });
    assert.equal(issue1.status, 200);
    assert.equal(issue1.data.ok, true);
    const ticket1 = issue1.data.ticket;
    assert.ok(ticket1 && ticket1.startsWith('cfwt1.'), 'Signed ticket must start with cfwt1.');

    // 篡改票据 -> 403 invalid_access_ticket
    const tampered = ticket1.slice(0, -4) + 'AAAA';
    const tampRes = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-tamp-01', pub: 'pub-tamp-01', accessTicket: tampered })
    });
    assert.equal(tampRes.status, 403);
    assert.equal(tampRes.data.error, 'invalid_access_ticket');

    // 第 1 次合法使用（经 CFWModClient.buildEncryptedAccessPayload 路由到 ticket 分支）-> 200
    const tkPayload = await CFWModClient.buildEncryptedAccessPayload(encSrv.baseUrl, 'pub-bob-01', ticket1);
    assert.equal(tkPayload.mode, 'ticket');
    const use1 = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-bob-01', pub: 'pub-bob-01', ...tkPayload.payload })
    });
    assert.equal(use1.status, 200);
    assert.equal(use1.data.ok, true);

    // 第 2 次复用已耗尽票据 -> 403 access_ticket_exhausted
    const use2 = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-bob-02', pub: 'pub-bob-02', accessTicket: ticket1 })
    });
    assert.equal(use2.status, 403);
    assert.equal(use2.data.error, 'access_ticket_exhausted');

    // 签发第 2 张票据并吊销 -> 403 access_ticket_revoked
    const issue2 = await fetchJson(`${encSrv.baseUrl}/admin/access/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ label: 'to-revoke', maxUses: 5, ttlHours: 24 })
    });
    assert.equal(issue2.status, 200);
    const tid2 = issue2.data.ticketId;
    assert.ok(tid2);
    const rev = await fetchJson(`${encSrv.baseUrl}/admin/access/tickets/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ ticketId: tid2 })
    });
    assert.equal(rev.status, 200);
    const afterRev = await fetchJson(`${encSrv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-rev-01', pub: 'pub-rev-01', accessTicket: issue2.data.ticket })
    });
    assert.equal(afterRev.status, 403);
    assert.equal(afterRev.data.error, 'access_ticket_revoked');
  });

  // T-05: 邀请链接协议扩展（key / ticket / HMAC proof）与双端 + /console 静态接线校验
  await gate('T-05 Invite links (key/ticket), proof parity & Desktop/Mobile/Console wiring', async () => {
    const keyLink = CFWInviteLink.buildServerJoinLink({
      server: 'https://enc.example.com',
      name: 'PrivateRoom',
      key: 'my-secret-key-123'
    });
    const parsedKey = CFWInviteLink.parseInviteLink(keyLink);
    assert.equal(parsedKey.ok, true);
    assert.equal(parsedKey.kind, 'join');
    assert.equal(parsedKey.key, 'my-secret-key-123');

    const tkLink = CFWInviteLink.buildServerJoinLink({
      server: 'https://enc.example.com',
      ticket: 'cfwt1.abcDEF123.sigXYZ789'
    });
    const parsedTk = CFWInviteLink.parseInviteLink(tkLink);
    assert.equal(parsedTk.ok, true);
    assert.equal(parsedTk.ticket, 'cfwt1.abcDEF123.sigXYZ789');

    // InviteLink 与 ModClient 计算的 HMAC-SHA256 证明严格一致（含对象 pub）
    const p1 = await CFWInviteLink.computeAccessChallengeProof('k1', 'n1', { x25519: 'x1', ed25519: 'e1' });
    const p2 = await CFWModClient.computeAccessChallengeProof('k1', 'n1', { x25519: 'x1', ed25519: 'e1' });
    assert.equal(p1, p2);
    assert.match(p1, /^[0-9a-f]{64}$/);

    // /console、Desktop、Mobile 静态接线验证
    const consoleJs = fs.readFileSync(path.join(ROOT, 'server', 'src', 'console-html.js'), 'utf8');
    assert.ok(consoleJs.includes('gov-sec-access-gate'), 'console-html.js missing access gate UI');
    assert.ok(consoleJs.includes('/admin/scoreboard/upsert'), 'console-html.js missing scoreboard admin wiring');

    const deskApp = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
    assert.ok(deskApp.includes('cjAccessSecret'), 'Desktop app.js missing encrypted access input');
    assert.ok(deskApp.includes('loadDesktopJoinScoreboard'), 'Desktop app.js missing scoreboard loader');
    assert.ok(deskApp.includes('🔒 加密核'), 'Desktop app.js missing encrypted server badge');

    const mobApp = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
    assert.ok(mobApp.includes('buildEncryptedAccessPayload'), 'Mobile app.js missing encrypted payload builder');
    assert.ok(mobApp.includes('fetchServerScoreboard'), 'Mobile app.js missing scoreboard fetcher');

    const mobUi = fs.readFileSync(path.join(ROOT, 'mobile', 'ui', 'f7-ui.js'), 'utf8');
    assert.ok(mobUi.includes('cloudJoinAccessSecret'), 'Mobile f7-ui.js missing encrypted access input');
    assert.ok(mobUi.includes('空核挂件'), 'Mobile f7-ui.js missing shell core widget UI');
  });
  // T-06: 跨实例/跨 isolate 挑战持久化 + 空核守卫 + mod-client 超时保护
  const enc2Port = await getFreePort();
  const enc2Srv = await startNodeServer(enc2Port, path.join(tmpRoot, 'encrypted'), {
    CFW_CORE_MODE: 'full',
    CFW_ACCESS_MODE: 'encrypted',
    CFW_ACCESS_KEY: ACCESS_KEY,
    CFW_NODE_NAME: 'Encrypted Core 2 (shared AdminDO)'
  });
  serversToStop.push(enc2Srv);

  await gate('T-06 Cross-instance challenge persistence & shell guard & mod-client timeout', async () => {
    // A 实例发挑战（写入共享 AdminDO 持久层）；Linux 进程内 AdminDO 带内存快照，
    // 因此这里重启 B 实例以模拟新 isolate/新实例从持久层载入挑战（CF 上 DO 天然持久，无需重启）。
    const ch = await fetchJson(`${encSrv.baseUrl}/access/challenge`);
    assert.equal(ch.status, 200);
    assert.ok(ch.data.nonce);
    await new Promise(resolve => setTimeout(resolve, 350)); // 等 A 的 80ms 防抖落盘
    await enc2Srv.stop().catch(() => {});
    const enc3Srv = await startNodeServer(enc2Port, path.join(tmpRoot, 'encrypted'), {
      CFW_CORE_MODE: 'full',
      CFW_ACCESS_MODE: 'encrypted',
      CFW_ACCESS_KEY: ACCESS_KEY,
      CFW_NODE_NAME: 'Encrypted Core 3 (restarted isolate)'
    });
    serversToStop.push(enc3Srv);
    const pub = { x25519: 'x-pub-cross' };
    const proof = await CFWModClient.computeAccessChallengeProof(ACCESS_KEY, ch.data.nonce, pub);
    const regB = await fetchJson(`${enc3Srv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-cross-instance-1', pub, accessChallenge: { nonce: ch.data.nonce, proof } })
    });
    assert.equal(regB.status, 200, `跨实例注册应成功：${regB.text}`);

    // 同一 nonce 重放仍必须 403
    const replay = await fetchJson(`${enc3Srv.baseUrl}/registry/identity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fp: 'fp-cross-instance-2', pub, accessChallenge: { nonce: ch.data.nonce, proof } })
    });
    assert.equal(replay.status, 403);
    assert.equal(replay.data.error, 'access_challenge_expired');

    // 空核 /access/challenge 不生成 nonce，且不允许切加密核
    const sh = await fetchJson(`${shellSrv.baseUrl}/access/challenge`);
    assert.equal(sh.status, 200);
    assert.equal(sh.data.nonce, null);
    assert.equal(sh.data.encryptedGate, false);
    const sw = await fetchJson(`${shellSrv.baseUrl}/admin/access`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN },
      body: JSON.stringify({ accessMode: 'encrypted' })
    });
    assert.equal(sw.status, 400);
    assert.equal(sw.data.error, 'shell_core_no_im_access_gate');

    // mod-client 超时保护：注入不理会 signal 的挂死 fetch，也必须在预算内结束（不无限挂起）
    const t0 = Date.now();
    const timeoutRes = await CFWModClient.fetchScoreboard('http://127.0.0.1:9', { fetchImpl: () => new Promise(() => {}), timeoutMs: 250 });
    assert.ok(Date.now() - t0 < 2500, '超时保护应在预算内返回');
    assert.equal(timeoutRes.ok, false);
  });
} finally {
  for (const s of serversToStop) {
    await s.stop().catch(() => {});
  }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}

const failed = gates.filter(g => !g.ok);
console.log(`\nSummary: ${gates.length - failed.length}/${gates.length} passed`);
if (failed.length) process.exit(1);
