#!/usr/bin/env node
// chat for world · 三级热组合 Mod 平台 + 中心 Web 控制台 + 骨干共用高速路 + 底层 1v1 友邻/多大核上联 Valley-Free 全套自动化验收
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { persistentNamespaceFor } from '../server/node-storage.mjs';
import { signSessionToken, deriveSharedKeyBytes, computeAuthProof } from '../server/src/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN_TOK = 'mod-suite-admin-secret';
const SESS_TOK = 'mod-suite-session-secret';
const CLUSTER_TOK = 'mod-suite-cluster-secret';
const FED_TOK = 'mod-suite-fed-secret';

const tempDirs = [];
const httpServers = [];
const childProcs = [];

function mkTmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

function makeEnv({ nodeId, role = 'center', cores = 1, modules = '', envMode = 'test', isLinux = false } = {}) {
  const dir = mkTmp(`cfw-mr-${nodeId}-`);
  const env = {
    ADMIN_RESET_TOKEN: ADMIN_TOK,
    SESSION_SECRET: SESS_TOK,
    CLUSTER_INTERNAL_TOKEN: CLUSTER_TOK,
    FEDERATION_SECRET: FED_TOK,
    CFW_ENV: envMode,
    CFW_NODE_ID: nodeId,
    CFW_ROLE: role,
    CFW_CORES: String(cores),
    CFW_SELF_RANK: '1',
    CFW_TIER: role === 'worker' ? 'leaf' : 'root',
    CFW_REGION: 'sg',
    CFW_MODULES: modules,
    CFW_PLUGINS: 'quota-guard,offline-mailbox,cloud-drive,media-relay,ai-bot'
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
  }
  return { env, dir };
}

async function startWorkerHttpServer(opts) {
  const { env, dir } = makeEnv(opts);
  let failAll = false;
  const srv = http.createServer(async (req, res) => {
    if (failAll) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'simulated-node-down' }));
      return;
    }
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const bodyBuf = Buffer.concat(chunks);
    const url = `http://127.0.0.1:${srv.address().port}${req.url || '/'}`;
    const init = { method: req.method, headers: req.headers };
    if (req.method !== 'GET' && req.method !== 'HEAD' && bodyBuf.length) init.body = bodyBuf;
    const response = await worker.fetch(new Request(url, init), env);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  httpServers.push(srv);
  const url = `http://127.0.0.1:${srv.address().port}`;
  env.CFW_PUBLIC_URL = url;
  return {
    env,
    dir,
    url,
    nodeId: opts.nodeId,
    setFail(v) { failAll = v; }
  };
}

async function reqJson(baseOrEnv, p, { method = 'GET', headers = {}, body } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...headers } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  let res;
  if (typeof baseOrEnv === 'string') {
    res = await fetch(`${baseOrEnv}${p}`, init);
  } else {
    res = await worker.fetch(new Request(`https://unit.test${p}`, init), baseOrEnv);
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, headers: res.headers, data, text };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(err => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForLine(proc, needle, timeoutMs = 10000) {
  return await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${needle}; got: ${buf}`)), timeoutMs);
    const onData = chunk => {
      buf += chunk.toString('utf8');
      if (buf.includes(needle)) {
        clearTimeout(timer);
        proc.stdout.off('data', onData);
        resolve(buf);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', c => { buf += c.toString('utf8'); });
    proc.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`process exited (${code}) before ${needle}: ${buf}`));
    });
  });
}

async function main() {
  const adminH = { 'x-admin-token': ADMIN_TOK };
  console.log('=== Mod Platform, Built-in /console, Backbone Highway & Core Peer Valley-Free E2E ===');

  /* ── 1. Center /console 200 vs Worker 404 (Console + Admin + Federation 严格隔离) ── */
  {
    const { env: centerEnv } = makeEnv({ nodeId: 'center-1', role: 'center', cores: 2 });
    const { env: workerEnv } = makeEnv({ nodeId: 'worker-sub-2', role: 'worker', cores: 1, modules: 'center,federation,trust-wall' });

    const cConsole = await reqJson(centerEnv, '/console');
    assert.equal(cConsole.status, 200);
    assert.ok(cConsole.headers.get('content-type').includes('text/html'));
    assert.ok(cConsole.headers.get('content-security-policy'), 'console must emit CSP header');
    assert.ok(!cConsole.text.includes('local-lab-admin-token'), 'console must NEVER hardcode admin token');
    assert.ok(cConsole.text.includes('Mods 热装卸台'));

    const wConsole = await reqJson(workerEnv, '/console');
    assert.equal(wConsole.status, 404, 'worker sub-core must return 404 for /console');
    const wMods = await reqJson(workerEnv, '/admin/mods', { headers: adminH });
    assert.equal(wMods.status, 404, 'worker sub-core must return 404 for /admin/mods');
    const wFed = await reqJson(workerEnv, '/federation/peers', { headers: adminH });
    assert.equal(wFed.status, 404, 'multi-core worker sub-core must NEVER expose external /federation/*');

    // Center standalone defaults to silent island mode with built-in federation ready
    const hCenter = await reqJson(centerEnv, '/health');
    assert.equal(hCenter.status, 200);
    assert.equal(hCenter.data.capabilities.console, true);
    assert.equal(hCenter.data.cluster.mode, 'island');
    assert.equal(hCenter.data.cluster.peerCount, 0);
    assert.equal(hCenter.data.cluster.valleyFree, true);
    console.log('PASS  [1/6] /console (200 Center / 404 Worker), Worker federation hard-block & Island default');
  }

  /* ── 2. Level 0 Lock + Level 1 Dry-Run Impact + Soft-Disable preserving AdminDO snapshot ── */
  {
    const { env } = makeEnv({ nodeId: 'big-center', role: 'center', cores: 2 });

    // Mount 9 remote sub-cores so effectiveCores >= 10 (big server eligible!)
    await reqJson(env, '/admin/topology/node', {
      method: 'POST', headers: adminH,
      body: { rank: 1, nodeId: 'big-center', label: '主控核', kind: 'local', tier: 'root', region: 'sg' }
    });
    for (let r = 2; r <= 10; r++) {
      await reqJson(env, '/admin/topology/node', {
        method: 'POST', headers: adminH,
        body: {
          rank: r, nodeId: `leaf-${r}`, label: `子叶#${r}`, kind: 'remote', tier: 'leaf',
          region: 'uk', parentRank: 1, publicEndpoint: `https://leaf-${r}.example.com`
        }
      });
    }

    // Level 0 core-im cannot be disabled
    const l0 = await reqJson(env, '/admin/mods/toggle', {
      method: 'POST', headers: adminH, body: { id: 'core-im', enabled: false, confirm: true }
    });
    assert.equal(l0.status, 403);
    assert.equal(l0.data.error, 'core_mod_locked');

    // Level 1 dry-run impact preview reports exact mounted remote cores & big-server loss!
    const imp = await reqJson(env, '/admin/mods/impact', {
      method: 'POST', headers: adminH, body: { id: 'cluster-topology' }
    });
    assert.equal(imp.status, 200);
    assert.equal(imp.data.preservesSnapshot, true);
    assert.equal(imp.data.severity, 'high');
    assert.equal(imp.data.metrics.remoteNodes, 9);
    assert.equal(imp.data.metrics.currentEffectiveCores, 10);
    assert.equal(imp.data.metrics.afterDisableEffectiveCores, 2);
    assert.equal(imp.data.metrics.losesBigServerQualification, true);
    assert.ok(imp.data.metrics.orphanedLeafRanks.length === 9);

    // Toggling off WITHOUT confirm: true -> 409 confirmation_required
    const needConfirm = await reqJson(env, '/admin/mods/toggle', {
      method: 'POST', headers: adminH, body: { id: 'cluster-topology', enabled: false }
    });
    assert.equal(needConfirm.status, 409);
    assert.equal(needConfirm.data.error, 'confirmation_required');
    assert.equal(needConfirm.data.impact.metrics.remoteNodes, 9);

    // Toggling off WITH confirm: true -> soft-disabled, blocks /cluster/forward with 503, preserves snapshot!
    const offRes = await reqJson(env, '/admin/mods/toggle', {
      method: 'POST', headers: adminH, body: { id: 'cluster-topology', enabled: false, confirm: true }
    });
    assert.equal(offRes.status, 200);
    assert.equal(offRes.data.enabled, false);

    const fwdBlocked = await reqJson(env, '/cluster/forward', {
      method: 'POST',
      headers: { 'x-cluster-token': CLUSTER_TOK },
      body: { targetRank: 2, kind: 'relay', subPath: '/send', payload: { to: '2000001' } }
    });
    assert.equal(fwdBlocked.status, 503);
    assert.equal(fwdBlocked.data.error, 'cluster-topology-mod-disabled');
    assert.equal(fwdBlocked.data.snapshotPreserved, true);

    // Snapshot is still completely intact in GET /admin/topology!
    const topoWhileOff = await reqJson(env, '/admin/topology', { headers: adminH });
    assert.equal(topoWhileOff.status, 200);
    assert.equal(topoWhileOff.data.modEnabled, false);
    assert.equal(Object.keys(topoWhileOff.data.topology.nodes).length, 10);

    // Re-enable -> immediately restored!
    const onRes = await reqJson(env, '/admin/mods/toggle', {
      method: 'POST', headers: adminH, body: { id: 'cluster-topology', enabled: true }
    });
    assert.equal(onRes.status, 200);
    assert.equal(onRes.data.enabled, true);
    const topoBack = await reqJson(env, '/admin/topology', { headers: adminH });
    assert.equal(topoBack.data.modEnabled, true);
    assert.equal(topoBack.data.capacity.effectiveCores, 10);
    console.log('PASS  [2/6] Level 0 lock + Level 1 dry-run impact + soft-disable preserves AdminDO snapshot');
  }

  /* ── 3. Cloudflare Zero-Redeploy Remote Interface Mod (HMAC-SHA256 + Toggle + Reload) ── */
  {
    const remoteSecret = 'cf-remote-hmac-secret-2026';
    const seenHeaders = [];
    const remoteSrv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const ch of req) chunks.push(ch);
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const ts = String(req.headers['x-cfw-mod-timestamp'] || '');
      const sig = String(req.headers['x-cfw-mod-signature'] || '');
      const modId = String(req.headers['x-cfw-mod-id'] || '');
      const u = new URL(req.url, 'http://127.0.0.1');
      const base = `${ts}.${req.method}.${u.pathname}${u.search}.${rawBody}`;
      const expected = crypto.createHmac('sha256', remoteSecret).update(base).digest('hex');
      seenHeaders.push({ modId, ts, sigOk: sig === expected, userCode: req.headers['x-cfw-user-code'] || null, hasAuth: !!req.headers.authorization });
      if (sig !== expected) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'bad-hmac' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, remoteEcho: true, path: u.pathname, userCode: req.headers['x-cfw-user-code'] || null }));
    });
    await new Promise(r => remoteSrv.listen(0, '127.0.0.1', r));
    httpServers.push(remoteSrv);
    const remoteUrl = `http://127.0.0.1:${remoteSrv.address().port}`;

    const { env: cfEnv } = makeEnv({ nodeId: 'cf-center', role: 'center', isLinux: false });
    const reg = await reqJson(cfEnv, '/admin/mods/remote', {
      method: 'POST', headers: adminH,
      body: {
        action: 'upsert',
        id: 'cf-remote-echo',
        name: 'CF 远程回声 Mod',
        endpoint: remoteUrl,
        secret: remoteSecret,
        trustLevel: 'yellow',
        description: '零重部署外部接口 Mod',
        enabled: true
      }
    });
    assert.equal(reg.status, 200);
    assert.equal(reg.data.mod.hasSecret, true);
    assert.equal(reg.data.mod.secret, undefined, 'raw secret must never be returned');

    const userTok = (await signSessionToken({ code: '1000001', fp: 'AA:BB:CC:DD' }, SESS_TOK)).token;
    const callRes = await reqJson(cfEnv, '/plugins/cf-remote-echo/ping?x=1', {
      method: 'POST',
      headers: { authorization: `Bearer ${userTok}` },
      body: { hello: 'world' }
    });
    assert.equal(callRes.status, 200);
    assert.equal(callRes.data.remoteEcho, true);
    assert.equal(seenHeaders[0].sigOk, true, 'HMAC-SHA256 signature must verify');
    assert.equal(seenHeaders[0].userCode, '1000001', 'verified user code passed via X-CFW-User-Code');
    assert.equal(seenHeaders[0].hasAuth, false, 'raw Bearer token must NOT leak to remote mod');

    // CF reload returns cloudflare-state-refresh
    const cfReload = await reqJson(cfEnv, '/admin/mods/reload', { method: 'POST', headers: adminH, body: {} });
    assert.equal(cfReload.status, 200);
    assert.equal(cfReload.data.mode, 'cloudflare-state-refresh');

    // /health discloses active custom mod transparently
    const cfHealth = await reqJson(cfEnv, '/health');
    assert.ok(cfHealth.data.activeCustomMods.some(m => m.id === 'cf-remote-echo' && m.source === 'remote-interface'));
    assert.ok(cfHealth.data.yellowPlugins.includes('cf-remote-echo'));
    console.log('PASS  [3/6] Cloudflare zero-redeploy Remote Interface Mod (HMAC-SHA256, token strip, Trust Wall disclosure)');
  }

  /* ── 4. REAL Linux node-server.mjs Live Hot-Reload + Sandbox + Fault Isolation WITHOUT Dropping /mux/ws ── */
  {
    const port = await getFreePort();
    const dataDir = mkTmp('cfw-live-node-data-');
    const modsDir = path.join(dataDir, 'mods');
    fs.mkdirSync(modsDir, { recursive: true });

    const proc = spawn(process.execPath, [path.join(ROOT, 'server', 'node-server.mjs')], {
      env: {
        ...process.env,
        PORT: String(port),
        HOST: '127.0.0.1',
        DATA_DIR: dataDir,
        CFW_MODS_DIR: modsDir,
        CFW_NODE_ID: 'linux-hot-node',
        CFW_ROLE: 'center',
        CFW_ENV: 'test',
        ADMIN_RESET_TOKEN: ADMIN_TOK,
        SESSION_SECRET: SESS_TOK
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    childProcs.push(proc);
    await waitForLine(proc, 'CFW_LINUX_SERVER_READY', 12000);
    const base = `http://127.0.0.1:${port}`;

    // Register real user & open a live /mux/ws connection!
    const kp = crypto.generateKeyPairSync('x25519');
    const pubJwk = kp.publicKey.export({ format: 'jwk' });
    const privJwk = kp.privateKey.export({ format: 'jwk' });
    const fp = crypto.createHash('sha256').update(Buffer.from(pubJwk.x, 'base64url')).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
    const deviceId = 'win:hotreload001';
    const idRes = await reqJson(base, '/registry/identity', {
      method: 'POST',
      body: { fp, pub: { x25519: pubJwk.x }, deviceId, platform: 'windows' }
    });
    assert.equal(idRes.status, 200);
    const code = idRes.json ? idRes.json.code : idRes.data.code;
    const ch = await reqJson(base, '/registry/auth/challenge', { method: 'POST', body: { code, deviceId } });
    const shared = await deriveSharedKeyBytes(privJwk, ch.data.serverEphemPub);
    const proof = await computeAuthProof(shared, { challengeId: ch.data.challengeId, code, deviceId, nonce: ch.data.nonce });
    const ver = await reqJson(base, '/registry/auth/verify', {
      method: 'POST', body: { code, challengeId: ch.data.challengeId, deviceId, proof }
    });
    const sessionTok = ver.data.token;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/mux/ws?code=${encodeURIComponent(code)}&deviceId=${encodeURIComponent(deviceId)}&token=${encodeURIComponent(sessionTok)}`);
    let wsClosed = false;
    const wsMessages = [];
    ws.addEventListener('close', () => { wsClosed = true; });
    ws.addEventListener('message', ev => { try { wsMessages.push(JSON.parse(ev.data)); } catch {} });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('ws open timeout')), 5000);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
      ws.addEventListener('error', e => { clearTimeout(t); reject(e); });
    });

    // Drop a local mod (v1) + a sandbox-probing / crashing mod while server is live!
    const helloDir = path.join(modsDir, 'live-hello');
    fs.mkdirSync(helloDir, { recursive: true });
    fs.writeFileSync(path.join(helloDir, 'mod.json'), JSON.stringify({
      id: 'live-hello',
      name: '实时热重载测试件',
      version: '1.0.0',
      entry: 'index.mjs',
      trustLevel: 'yellow',
      routes: ['/plugins/live-hello/ping', '/plugins/live-hello/probe-sandbox', '/plugins/live-hello/crash']
    }, null, 2));
    fs.writeFileSync(path.join(helloDir, 'index.mjs'), `
      export default {
        async handle(req, ctx) {
          if (ctx.subPath === '/ping') {
            const c = ((await ctx.kv.get('hits')) || { n: 0 }).n + 1;
            await ctx.kv.put('hits', { n: c });
            return ctx.json({ ok: true, ver: 'v1', hits: c });
          }
          if (ctx.subPath === '/probe-sandbox') {
            let badKvRejected = false;
            try { await ctx.kv.get('../registry'); } catch { badKvRejected = true; }
            let badBlobRejected = false;
            try { await ctx.blob.get('../cloud-drive/secret'); } catch { badBlobRejected = true; }
            return ctx.json({
              ok: true,
              hasEnv: ctx.env !== undefined,
              hasAdminToken: JSON.stringify(Object.keys(ctx)).includes('ADMIN_RESET_TOKEN'),
              badKvRejected,
              badBlobRejected
            });
          }
          if (ctx.subPath === '/crash') {
            throw new Error('intentional mod crash');
          }
          return ctx.json({ ok: false, error: 'unknown' }, 404);
        }
      };
    `);

    // Hot-reload! Newly discovered mod MUST default to disabled!
    const rl1 = await reqJson(base, '/admin/mods/reload', { method: 'POST', headers: adminH, body: {} });
    assert.equal(rl1.status, 200);
    assert.equal(rl1.data.mode, 'linux-local-hot-reload');
    assert.ok(rl1.data.added.includes('live-hello'));
    const disabledCall = await reqJson(base, '/plugins/live-hello/ping');
    assert.equal(disabledCall.status, 403, 'newly discovered local mod must default to disabled');

    // Enable -> invoke v1 + verify sandbox isolation + verify crash isolation!
    await reqJson(base, '/admin/mods/toggle', { method: 'POST', headers: adminH, body: { id: 'live-hello', enabled: true } });
    const ping1 = await reqJson(base, '/plugins/live-hello/ping');
    assert.equal(ping1.status, 200);
    assert.equal(ping1.data.ver, 'v1');
    assert.equal(ping1.data.hits, 1);

    const sb = await reqJson(base, '/plugins/live-hello/probe-sandbox');
    assert.equal(sb.status, 200);
    assert.equal(sb.data.hasEnv, false, 'mod must NEVER receive raw env');
    assert.equal(sb.data.badKvRejected, true, 'mod must NOT escape KV namespace');
    assert.equal(sb.data.badBlobRejected, true, 'mod must NOT escape Blob prefix');

    const crashRes = await reqJson(base, '/plugins/live-hello/crash');
    assert.equal(crashRes.status, 502, 'throwing mod must return 502 mod_runtime_error');
    assert.equal(crashRes.data.error, 'mod_runtime_error');

    // Live hot-swap code on disk to v2 WITHOUT restarting process!
    fs.writeFileSync(path.join(helloDir, 'index.mjs'), `
      export default {
        async handle(req, ctx) {
          if (ctx.subPath === '/ping') {
            const c = ((await ctx.kv.get('hits')) || { n: 0 }).n + 1;
            await ctx.kv.put('hits', { n: c });
            return ctx.json({ ok: true, ver: 'v2-hotswapped', hits: c });
          }
          return ctx.json({ ok: false, error: 'unknown' }, 404);
        }
      };
    `);
    const rl2 = await reqJson(base, '/admin/mods/reload', { method: 'POST', headers: adminH, body: {} });
    assert.equal(rl2.status, 200);
    assert.ok(rl2.data.updated.includes('live-hello'));
    const ping2 = await reqJson(base, '/plugins/live-hello/ping');
    assert.equal(ping2.status, 200);
    assert.equal(ping2.data.ver, 'v2-hotswapped');
    assert.equal(ping2.data.hits, 2, 'KV state preserved across hot-swap');

    // Confirm /health exposes SHA-256 of active local mod AND /mux/ws stayed open the ENTIRE time!
    const liveHealth = await reqJson(base, '/health');
    const exposedMod = liveHealth.data.activeCustomMods.find(m => m.id === 'live-hello');
    assert.ok(exposedMod && /^[0-9a-f]{64}$/.test(exposedMod.sha256), '/health must expose SHA-256 of active local mod');

    assert.equal(wsClosed, false, '/mux/ws MUST stay open across mod discovery, crash, and hot-swap!');
    const beforeCount = wsMessages.length;
    ws.send(JSON.stringify({ t: 'ping' }));
    await new Promise(r => setTimeout(r, 250));
    assert.equal(wsClosed, false);
    assert.ok(wsMessages.length > beforeCount, '/mux/ws still alive and answering pong after mod hot-reload');
    ws.close();
    await new Promise(r => setTimeout(r, 80));
    console.log('PASS  [4/6] Live Linux node-server.mjs hot-reload (v1->v2), sandbox & crash isolation with ZERO /mux/ws drops');
  }

  /* ── 5. Gray-Zone 1v1 Peer Mesh (4 single-core servers S1-S2-S3-S4, ZERO big cores!) ── */
  {
    const s1 = await startWorkerHttpServer({ nodeId: 'gray-s1', role: 'center', cores: 1 });
    const s2 = await startWorkerHttpServer({ nodeId: 'gray-s2', role: 'center', cores: 1 });
    const s3 = await startWorkerHttpServer({ nodeId: 'gray-s3', role: 'center', cores: 1 });
    const s4 = await startWorkerHttpServer({ nodeId: 'gray-s4', role: 'center', cores: 1 });

    // Mutual 1v1 handshakes forming chain: s1 <-> s2 <-> s3 <-> s4
    for (const [a, b] of [[s1, s2], [s2, s3], [s3, s4]]) {
      const hs = await reqJson(a.url, '/federation/handshake/request', {
        method: 'POST', headers: adminH,
        body: { peerId: b.nodeId, endpoint: b.url, role: 'peer', myEndpoint: a.url }
      });
      assert.equal(hs.status, 200, `handshake ${a.nodeId}<->${b.nodeId} failed: ${JSON.stringify(hs.data)}`);
      assert.equal(hs.data.peer.handshakeState, 'mutual');
    }
    // 3 rounds of gossip converge 3-hop chain
    for (let round = 0; round < 3; round++) {
      for (const n of [s1, s2, s3, s4]) {
        await reqJson(n.url, '/federation/sync-routes', { method: 'POST', headers: adminH, body: {} });
      }
    }
    const r14 = await reqJson(s1.url, '/federation/routes?target=gray-s4', { headers: adminH });
    assert.equal(r14.status, 200);
    assert.equal(r14.data.reachable, true);
    assert.equal(r14.data.hops, 3);
    assert.equal(r14.data.nextHop, 'gray-s2');

    const tok1 = (await signSessionToken({ code: '1000011', fp: 'FP:11' }, SESS_TOK)).token;
    const tok4 = (await signSessionToken({ code: '1000044', fp: 'FP:44' }, SESS_TOK)).token;
    const send14 = await reqJson(s1.url, '/federation/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${tok1}` },
      body: { fromCode: '1000011', fromFp: 'FP:11', targetNode: 'gray-s4', targetCode: '1000044', ciphertext: 'E2E_GRAY_ZONE_MSG', iv: 'iv4' }
    });
    assert.equal(send14.status, 200);
    assert.equal(send14.data.action, 'delivered');
    assert.deepEqual(send14.data.path, ['gray-s1', 'gray-s2', 'gray-s3', 'gray-s4']);

    const inbox4 = await reqJson(s4.url, '/federation/user-inbox?code=1000044&drain=1', {
      headers: { authorization: `Bearer ${tok4}` }
    });
    assert.equal(inbox4.data.items.length, 1);
    assert.equal(inbox4.data.items[0].ciphertext, 'E2E_GRAY_ZONE_MSG');
    console.log('PASS  [5/6] Gray-Zone 1v1 mutual handshakes & 3-hop pure 1-core routing (S1->S2->S3->S4)');
  }

  /* ── 6. Multi-Upstream Big-Core Attachment + Failover + Valley-Free (No-Transit) Iron Law ── */
  {
    const tiny = await startWorkerHttpServer({ nodeId: 'tiny-1c', role: 'center', cores: 1 });
    const bigA = await startWorkerHttpServer({ nodeId: 'big-core-a', role: 'center', cores: 16 });
    const bigB = await startWorkerHttpServer({ nodeId: 'big-core-b', role: 'center', cores: 16 });
    const onlyA = await startWorkerHttpServer({ nodeId: 'only-under-a', role: 'center', cores: 1 });
    const onlyB = await startWorkerHttpServer({ nodeId: 'only-under-b', role: 'center', cores: 1 });
    const destX = await startWorkerHttpServer({ nodeId: 'shared-dest-x', role: 'center', cores: 2 });

    // Wire BigCoreA <-> OnlyA & DestX; BigCoreB <-> OnlyB & DestX
    const linkPeers = async (u, v, roleU = 'peer', roleV = 'peer') => {
      await reqJson(u.url, '/federation/peers', { method: 'POST', headers: adminH, body: { action: 'upsert', peerId: v.nodeId, endpoint: v.url, role: roleU } });
      await reqJson(v.url, '/federation/peers', { method: 'POST', headers: adminH, body: { action: 'upsert', peerId: u.nodeId, endpoint: u.url, role: roleV } });
    };
    await linkPeers(bigA, onlyA);
    await linkPeers(destX, bigA, 'upstream', 'peer');
    await linkPeers(bigB, onlyB);
    await linkPeers(destX, bigB, 'upstream', 'peer');
    // Tiny attaches to BOTH BigCoreA and BigCoreB as role:'upstream'!
    await linkPeers(tiny, bigA, 'upstream', 'peer');
    await linkPeers(tiny, bigB, 'upstream', 'peer');

    for (let i = 0; i < 3; i++) {
      for (const n of [onlyA, onlyB, destX, bigA, bigB, tiny]) {
        await reqJson(n.url, '/federation/sync-routes', { method: 'POST', headers: adminH, body: {} });
      }
    }

    // 6a. Valley-Free Control Plane: BigCoreB MUST NOT learn 'only-under-a' via Tiny!
    const bToOnlyA = await reqJson(bigB.url, '/federation/routes?target=only-under-a', { headers: adminH });
    assert.equal(bToOnlyA.data.reachable, false, 'Valley-Free Control Plane violated: BigCoreB learned OnlyA via Tiny!');
    const aToOnlyB = await reqJson(bigA.url, '/federation/routes?target=only-under-b', { headers: adminH });
    assert.equal(aToOnlyB.data.reachable, false, 'Valley-Free Control Plane violated: BigCoreA learned OnlyB via Tiny!');

    // 6b. Valley-Free Data Plane: Direct forced forward from BigCoreA -> Tiny -> OnlyB MUST be rejected with 403 valley-free-no-transit!
    const transitAttempt = await reqJson(tiny.url, '/federation/forward', {
      method: 'POST',
      headers: { 'x-federation-token': FED_TOK, 'x-peer-from': 'big-core-a' },
      body: {
        msgId: 'vf-test-001',
        originNode: 'only-under-a',
        targetNode: 'only-under-b',
        targetCode: '1000099',
        ciphertext: 'TRY_TRANSIT_ACROSS_TINY',
        ttl: 5,
        path: ['only-under-a', 'big-core-a']
      }
    });
    assert.equal(transitAttempt.status, 403, `expected 403 valley-free-no-transit, got ${transitAttempt.status} ${JSON.stringify(transitAttempt.data)}`);
    assert.equal(transitAttempt.data.reason, 'valley-free-no-transit');

    const tinyPeers = await reqJson(tiny.url, '/federation/peers', { headers: adminH });
    assert.equal(tinyPeers.data.clusterMode, 'multi-upstream');
    assert.ok(tinyPeers.data.stats.droppedValleyFree >= 1);

    // 6c. Multi-Upstream Automatic Failover: Tiny's own user sends to DestX -> BigCoreA goes DOWN -> auto-fails over to BigCoreB!
    const rTinyX = await reqJson(tiny.url, '/federation/routes?target=shared-dest-x', { headers: adminH });
    assert.equal(rTinyX.data.reachable, true);
    assert.equal(rTinyX.data.nextHop, 'big-core-a');
    bigA.setFail(true);

    const tokTiny = (await signSessionToken({ code: '1000077', fp: 'FP:77' }, SESS_TOK)).token;
    const failoverSend = await reqJson(tiny.url, '/federation/send', {
      method: 'POST',
      headers: { authorization: `Bearer ${tokTiny}` },
      body: { fromCode: '1000077', fromFp: 'FP:77', targetNode: 'shared-dest-x', targetCode: '1000088', ciphertext: 'FAILOVER_VIA_BIG_B', iv: 'ivx' }
    });
    assert.equal(failoverSend.status, 200, `multi-upstream failover failed: ${JSON.stringify(failoverSend.data)}`);
    assert.equal(failoverSend.data.action, 'delivered');
    assert.equal(failoverSend.data.via, 'big-core-b', 'must automatically fail over to second upstream big-core-b');
    console.log('PASS  [6/6] Multi-Upstream Big-Core failover + Valley-Free control & data plane iron law');
  }

  console.log('\nALL 6/6 MOD PLATFORM & ROUTING E2E SUITES PASSED!');
}

try {
  await main();
} finally {
  for (const p of childProcs) {
    try { p.kill('SIGTERM'); } catch {}
  }
  for (const s of httpServers) {
    try { s.close(); } catch {}
  }
  for (const d of tempDirs) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
}
