#!/usr/bin/env node
// chat for world · Phase-1 官方治理与准入 Mod 全套自动化验收
// 覆盖：
// 1. visibility: 'server-only' 硬隔离（/plugins/auto-scaler/* 与 /plugins/account-reaper/* 严返 404，/health 绝不泄露宿主机硬件信息）
// 2. auto-scaler（占用 >50% 自动扩 10% 分片 + 冷却期保护 + Linux 内存墙/负载与温度墙阻断 + 自设内核上限 + CF 预算墙 + 定时巡检）
// 3. account-reaper（未自举幽灵号 vs 已自举休眠号分层清理 + 白名单保护 + 409 二次确认 + 释放 NickIndex 锁 + 满载分片低于 80 自动回池）
// 4. quota-guard 真实注册邀请码门控（/registry/identity 无邀请码 403，合法邀请码 200）
// 5. email-gate（纯哈希零明文白名单 + 域后缀 + OTP 6位验证码 5次焚毁 + 一次性票据防重放 + 一邮限号 + 评分墙 yellowPlugins 披露）
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { signSessionToken } from '../server/src/auth.js';
import { detectYellowPlugins } from '../server/src/trust-wall.js';

const ADMIN_TOK = 'phase1-admin-secret';
const SESS_TOK = 'phase1-session-secret';
const ADMIN_H = { 'x-admin-token': ADMIN_TOK };
const tempDirs = [];

function makeTestEnv({ isLinux = true, hostMetricsFn = null, emailHook = null, plugins = 'quota-guard,media-relay' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `cfw-p1-${isLinux ? 'linux' : 'cf'}-`));
  tempDirs.push(dir);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_TOK,
    CFW_ENV: 'test',
    CFW_NODE_ID: isLinux ? 'p1-linux-center' : 'p1-cf-center',
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_PLUGINS: plugins,
    CFW_CORES: '4'
  };
  for (const [name, Cls] of [
    ['REGISTRY', RegistryDO], ['ADMIN', AdminDO], ['NICKINDEX', NickIndexDO],
    ['ALIAS', AliasDO], ['SIGNAL', SignalDO], ['RELAY', RelayDO]
  ]) {
    env[name] = persistentNamespaceFor(Cls, name, dir, env);
  }
  if (isLinux) {
    const blobs = new Map();
    env.__LINUX_BLOB_STORE = {
      async put(k, dataB64, meta) { blobs.set(k, { dataB64, meta }); return { ok: true, backend: 'linux-disk' }; },
      async get(k) { return blobs.get(k) || null; },
      async delete(k) { return blobs.delete(k); }
    };
    env.__LINUX_HOST_METRICS = {
      sample: hostMetricsFn || (() => ({
        platform: 'linux-node',
        memory: { source: 'cgroup', totalMb: 4096, usedMb: 1200, freeMb: 2896, processRssMb: 96, ratio: 0.293 },
        load: { cpus: 4, load1m: 0.6, loadPerCore: 0.15, eventLoopLagMs: 2.1, tempC: 48, energyUj: null },
        sampledAt: Date.now()
      }))
    };
  }
  if (emailHook) env.__EMAIL_SEND_HOOK = emailHook;
  return { env, dir };
}

async function req(env, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://p1.test${p}`, init), env);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function randomKeyPair() {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const fp = crypto.createHash('sha256').update(Buffer.from(pubJwk.x, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
  return { fp, pub: { x25519: pubJwk.x }, deviceId: 'win:' + crypto.randomBytes(6).toString('hex') };
}

let regSeq = 0;
async function registerUser(env, extra = {}) {
  const id = randomKeyPair();
  const n = (++regSeq) % 250 + 1;
  const r = await req(env, '/registry/identity', {
    method: 'POST',
    headers: { 'cf-connecting-ip': `198.51.100.${n}` },
    body: { fp: id.fp, pub: id.pub, deviceId: id.deviceId, platform: 'windows', ...extra }
  });
  return { ...r, ...id };
}

async function main() {
  console.log('=== Phase-1 Official Governance & Admission Mods E2E ===');

  /* ── 1. server-only 严格隔离 & /health 零硬件泄漏 ── */
  {
    const { env } = makeTestEnv({ isLinux: true, plugins: 'quota-guard,media-relay,auto-scaler,account-reaper' });

    const rScalerPub = await req(env, '/plugins/auto-scaler/status');
    assert.equal(rScalerPub.status, 404, 'server-only auto-scaler must return 404 on /plugins/*');
    const rReaperPub = await req(env, '/plugins/account-reaper/status');
    assert.equal(rReaperPub.status, 404, 'server-only account-reaper must return 404 on /plugins/*');

    const h = await req(env, '/health');
    assert.equal(h.status, 200);
    assert.ok(!h.data.plugins.includes('auto-scaler'), '/health must NOT expose server-only auto-scaler');
    assert.ok(!h.data.plugins.includes('account-reaper'), '/health must NOT expose server-only account-reaper');
    assert.equal(JSON.stringify(h.data).includes('processRssMb'), false, '/health must NOT leak host memory telemetry');

    const mods = await req(env, '/admin/mods', { headers: ADMIN_H });
    assert.equal(mods.status, 200);
    const asMod = mods.data.mods.find(m => m.id === 'auto-scaler');
    const arMod = mods.data.mods.find(m => m.id === 'account-reaper');
    assert.equal(asMod.visibility, 'server-only');
    assert.equal(arMod.visibility, 'server-only');
    console.log('PASS  [1/5] server-only 404 isolation & zero hardware telemetry leak in /health');
  }

  /* ── 2. auto-scaler: >50% 触发 +10% 扩容 + 冷却 + Linux 内存墙/温度墙 + CF 预算墙 ── */
  {
    let metrics = {
      platform: 'linux-node',
      memory: { source: 'cgroup', totalMb: 4096, usedMb: 1200, freeMb: 2896, processRssMb: 96, ratio: 0.293 },
      load: { cpus: 4, load1m: 0.5, loadPerCore: 0.125, eventLoopLagMs: 1.5, tempC: 45, energyUj: null },
      sampledAt: Date.now()
    };
    const { env } = makeTestEnv({ isLinux: true, hostMetricsFn: () => metrics, plugins: 'quota-guard,media-relay,auto-scaler' });

    // Seed 1 active shard (rank 1) with 55 accounts (> 50% threshold!)
    await req(env, '/admin/cluster', { method: 'POST', headers: ADMIN_H, body: { action: 'join', rank: 1 } });
    for (let i = 0; i < 55; i++) {
      const reg = await registerUser(env);
      assert.equal(reg.status, 200);
    }

    // Dry-run evaluate -> shouldScale: true, delta: 1 (ceil(1 * 10%) = 1)
    const ev1 = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'evaluate', payload: {} }
    });
    assert.equal(ev1.status, 200);
    assert.equal(ev1.data.shouldScale, true);
    assert.equal(ev1.data.delta, 1);

    // Tick -> creates rank 2, dropping utilization from 55% to 27.5%!
    const t1 = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'tick', payload: {} }
    });
    assert.equal(t1.status, 200);
    assert.equal(t1.data.scaled, true);
    assert.deepEqual(t1.data.addedRanks, [2]);

    // Immediate second tick -> blocked by cooldown!
    const tCool = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'tick', payload: {} }
    });
    assert.equal(tCool.data.scaled, false);
    assert.equal(tCool.data.reason, 'cooldown_active');

    // Push utilization back >50% (add 50 more users -> 105 / 200 = 52.5%) then trip Memory Wall!
    for (let i = 0; i < 50; i++) await registerUser(env);
    metrics = {
      ...metrics,
      memory: { source: 'cgroup', totalMb: 2048, usedMb: 1700, freeMb: 348, processRssMb: 512, ratio: 0.83 }
    };
    const tMemWall = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'tick', payload: { ignoreCooldown: true } }
    });
    assert.equal(tMemWall.data.scaled, false);
    assert.equal(tMemWall.data.blocked, true);
    assert.ok(tMemWall.data.walls.reasons.includes('memory_wall'), 'must block on Linux memory wall');

    // Recover memory, trip Thermal/Load Wall (tempC = 86°C)!
    metrics = {
      platform: 'linux-node',
      memory: { source: 'cgroup', totalMb: 4096, usedMb: 1200, freeMb: 2896, processRssMb: 100, ratio: 0.29 },
      load: { cpus: 4, load1m: 1.0, loadPerCore: 0.25, eventLoopLagMs: 5, tempC: 86, energyUj: null },
      sampledAt: Date.now()
    };
    const tTempWall = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'tick', payload: { ignoreCooldown: true } }
    });
    assert.equal(tTempWall.data.scaled, false);
    assert.equal(tTempWall.data.blocked, true);
    assert.ok(tTempWall.data.walls.reasons.includes('power_thermal_wall'), 'must block on Linux thermal/power wall');

    // Cloudflare Budget Wall test
    const { env: cfEnv } = makeTestEnv({ isLinux: false, plugins: 'quota-guard,media-relay,auto-scaler' });
    await req(cfEnv, '/admin/mods/toggle', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', enabled: true, config: { maxShards: 1 } }
    });
    await req(cfEnv, '/admin/cluster', { method: 'POST', headers: ADMIN_H, body: { action: 'join', rank: 1 } });
    for (let i = 0; i < 55; i++) await registerUser(cfEnv);
    const cfWall = await req(cfEnv, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'auto-scaler', action: 'tick', payload: {} }
    });
    assert.equal(cfWall.data.scaled, false);
    assert.equal(cfWall.data.blocked, true);
    assert.ok(cfWall.data.walls.reasons.includes('budget_wall'), 'CF must block on budget_wall');
    console.log('PASS  [2/5] auto-scaler (>50% -> +10%, cooldown, Linux memory & thermal walls, CF budget wall)');
  }

  /* ── 3. account-reaper: 幽灵号/休眠号分层 + 白名单 + 409 确认 + 释放昵称锁 + 满载分片自动回池 ── */
  {
    const { env } = makeTestEnv({ isLinux: true, plugins: 'quota-guard,media-relay,account-reaper' });
    await req(env, '/admin/cluster', { method: 'POST', headers: ADMIN_H, body: { action: 'join', rank: 1 } });

    // Create 3 users:
    // uGhost: unbootstrapped, aged 40 days
    // uDormant: bootstrapped with nick 'oldnick', aged 200 days
    // uProtected: bootstrapped with nick 'vipnick', aged 200 days, protected!
    const uGhost = await registerUser(env);
    const uDormant = await registerUser(env);
    const uProtected = await registerUser(env);

    const tokD = (await signSessionToken({ code: uDormant.data.code, fp: uDormant.fp }, SESS_TOK)).token;
    const tokP = (await signSessionToken({ code: uProtected.data.code, fp: uProtected.fp }, SESS_TOK)).token;
    const bD = await req(env, '/registry/bootstrap', {
      method: 'POST', headers: { authorization: `Bearer ${tokD}` },
      body: { code: uDormant.data.code, nick: 'oldnick', vc: '1234' }
    });
    assert.equal(bD.status, 200);
    const bP = await req(env, '/registry/bootstrap', {
      method: 'POST', headers: { authorization: `Bearer ${tokP}` },
      body: { code: uProtected.data.code, nick: 'vipnick', vc: '5678' }
    });
    assert.equal(bP.status, 200);

    // Backdate lastSeen directly in user-1 storage to simulate 40d ghost and 200d dormant accounts
    const regDo = env.REGISTRY.instantiate('user-1');
    const now = Date.now();
    const ageUser = async (code, daysAgo) => {
      const rec = await regDo.state.storage.get('user:' + code);
      rec.lastSeen = now - daysAgo * 86400 * 1000;
      await regDo.state.storage.put('user:' + code, rec);
    };
    await ageUser(uGhost.data.code, 40);
    await ageUser(uDormant.data.code, 200);
    await ageUser(uProtected.data.code, 200);

    // Mark rank 1 as 'full' in AdminDO to test automatic reopen after reaping!
    const adminInst = env.ADMIN.instantiate('global');
    await adminInst.fetch(new Request('https://internal/admin/report-full', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-admin': ADMIN_TOK },
      body: JSON.stringify({ rank: 1 })
    }));

    // Protect uProtected
    await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'account-reaper', action: 'protect', payload: { op: 'add', code: uProtected.data.code } }
    });

    // Dry-run preview
    const dry = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'account-reaper', action: 'dry-run', payload: { ghostDays: 30, dormantDays: 180 } }
    });
    assert.equal(dry.status, 200);
    assert.equal(dry.data.totalMatched, 2);
    assert.equal(dry.data.ghostMatched, 1);
    assert.equal(dry.data.dormantMatched, 1);
    assert.equal(dry.data.skippedProtected, 1);

    // Reap without confirm: true -> 409 confirmation_required
    const noConf = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'account-reaper', action: 'reap', payload: { ghostDays: 30, dormantDays: 180 } }
    });
    assert.equal(noConf.status, 409);
    assert.equal(noConf.data.error, 'confirmation_required');

    // Reap with confirm: true -> deletes ghost + dormant, keeps protected, releases 'oldnick', reopens full rank 1!
    const reaped = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'account-reaper', action: 'reap', payload: { ghostDays: 30, dormantDays: 180, confirm: true } }
    });
    assert.equal(reaped.status, 200);
    assert.equal(reaped.data.totalDeleted, 2);
    assert.equal(reaped.data.nicksReleased, 1);
    assert.ok(reaped.data.reopenedRanks.includes(1), 'full shard rank 1 must reopen to active after dropping below watermark');

    // Verify 'oldnick' can now be claimed cleanly by a brand-new user (NickIndex lock was released!)
    const uFresh = await registerUser(env);
    assert.equal(uFresh.status, 200);
    const tokF = (await signSessionToken({ code: uFresh.data.code, fp: uFresh.fp }, SESS_TOK)).token;
    const reclaim = await req(env, '/registry/bootstrap', {
      method: 'POST', headers: { authorization: `Bearer ${tokF}` },
      body: { code: uFresh.data.code, nick: 'oldnick', vc: '9999' }
    });
    assert.equal(reclaim.status, 200, 'released nickname must be immediately re-claimable');
    console.log('PASS  [3/5] account-reaper (tiered ghost/dormant, protect, 409 confirm, NickIndex release & shard reopen)');
  }

  /* ── 4. quota-guard 真实注册邀请码门控 (/registry/identity) ── */
  {
    const { env } = makeTestEnv({ isLinux: true, plugins: 'quota-guard,media-relay' });
    await req(env, '/admin/mods/toggle', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'quota-guard', enabled: true, config: { inviteOnly: true, inviteCodes: ['OPEN-2026'] } }
    });
    const blocked = await registerUser(env);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.error, 'invite_code_required');
    const badCode = await registerUser(env, { inviteCode: 'NOPE' });
    assert.equal(badCode.status, 403);
    const ok = await registerUser(env, { inviteCode: 'OPEN-2026' });
    assert.equal(ok.status, 200);
    console.log('PASS  [4/5] quota-guard real /registry/identity invite-code registration gate');
  }

  /* ── 5. email-gate 全能模式（纯哈希零明文白名单 + 域后缀 + OTP 验证码 + 防重放 + 一邮限号 + 评分墙披露）── */
  {
    const sentEmails = [];
    const { env } = makeTestEnv({
      isLinux: true,
      plugins: 'quota-guard,media-relay,email-gate',
      emailHook: async payload => { sentEmails.push(payload); return { ok: true, provider: 'test-hook' }; }
    });

    // Trust Wall / /health disclosure check
    const h = await req(env, '/health');
    assert.ok(h.data.yellowPlugins.includes('email-gate'), '/health yellowPlugins must disclose enabled email-gate');
    assert.ok(detectYellowPlugins(h.data.modules).includes('email-gate'), 'trust-wall must flag email-gate as yellow');

    // Configure allowlist+otp + hashOnly: true + allowedDomains + maxAccountsPerEmail: 1
    await req(env, '/admin/mods/toggle', {
      method: 'POST', headers: ADMIN_H,
      body: {
        id: 'email-gate',
        enabled: true,
        config: { mode: 'allowlist+otp', hashOnly: true, allowedDomains: ['uni.edu'], maxAccountsPerEmail: 1 }
      }
    });

    // Import one explicit email in hashOnly mode
    const imp = await req(env, '/admin/mods/action', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'email-gate', action: 'allowlist-add', payload: { text: 'Alice.Test@Example.com' } }
    });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.added, 1);

    // Verify ZERO plaintext email stored in AdminDO KV!
    const adminInst = env.ADMIN.instantiate('global');
    const rawKv = await adminInst.state.storage.get('plugin:email-gate');
    assert.ok(rawKv && !JSON.stringify(rawKv).toLowerCase().includes('alice.test@example.com'), 'hashOnly mode must NEVER store plaintext email in KV');

    // Registration without ticket -> 403
    const noTicket = await registerUser(env);
    assert.equal(noTicket.status, 403);
    assert.equal(noTicket.data.error, 'email_verification_required');

    // Outsider email rejected on request-otp
    const outsiderOtp = await req(env, '/plugins/email-gate/request-otp', {
      method: 'POST', body: { email: 'stranger@evil.org' }
    });
    assert.equal(outsiderOtp.status, 403);

    // Allowed email requests OTP -> receives 6-digit code
    const reqOtp = await req(env, '/plugins/email-gate/request-otp', {
      method: 'POST', body: { email: 'alice.test@example.com' }
    });
    assert.equal(reqOtp.status, 200);
    assert.equal(sentEmails.length, 1);
    const otpCode = sentEmails[0].otp;
    assert.ok(/^\d{6}$/.test(otpCode));

    // Wrong OTP rejected, valid OTP issues single-use regTicket
    const badOtp = await req(env, '/plugins/email-gate/verify-otp', {
      method: 'POST', body: { email: 'alice.test@example.com', otp: '000000' === otpCode ? '111111' : '000000' }
    });
    assert.equal(badOtp.status, 403);
    const goodOtp = await req(env, '/plugins/email-gate/verify-otp', {
      method: 'POST', body: { email: 'alice.test@example.com', otp: otpCode }
    });
    assert.equal(goodOtp.status, 200);
    const ticket = goodOtp.data.regTicket;
    assert.ok(ticket && ticket.length >= 24);

    // First registration with ticket succeeds!
    const reg1 = await registerUser(env, { emailTicket: ticket });
    assert.equal(reg1.status, 200);

    // Replay same ticket -> 403!
    const replay = await registerUser(env, { emailTicket: ticket });
    assert.equal(replay.status, 403);

    // Requesting a 2nd account with same email -> blocked by maxAccountsPerEmail=1!
    const secondOtp = await req(env, '/plugins/email-gate/request-otp', {
      method: 'POST', body: { email: 'alice.test@example.com' }
    });
    assert.equal(secondOtp.status, 409, 'duplicate email over maxAccountsPerEmail must return 409');

    // Allowed domain (@uni.edu) works in allowlist-only mode too
    await req(env, '/admin/mods/toggle', {
      method: 'POST', headers: ADMIN_H,
      body: { id: 'email-gate', enabled: true, config: { mode: 'allowlist', hashOnly: true, allowedDomains: ['uni.edu'], maxAccountsPerEmail: 1 } }
    });
    const domCheck = await req(env, '/plugins/email-gate/check-allowlist', {
      method: 'POST', body: { email: 'student@uni.edu' }
    });
    assert.equal(domCheck.status, 200);
    const domReg = await registerUser(env, { emailTicket: domCheck.data.regTicket });
    assert.equal(domReg.status, 200);
    console.log('PASS  [5/5] email-gate (hashOnly zero-plaintext, domain allowlist, OTP, single-use replay guard, 1-acct/email, Trust Wall)');
  }

  console.log('\nALL 5/5 PHASE-1 OFFICIAL MODS E2E TESTS PASSED!');
}

try {
  await main();
} finally {
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
