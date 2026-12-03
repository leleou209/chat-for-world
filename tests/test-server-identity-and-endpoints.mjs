#!/usr/bin/env node
// Chat for World · E2E 测试套件：一服一码（Ed25519 服务器身份验真）+ 评分板多入口合并 + 双端死入口治理
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const CFWUpdater = require(path.join(ROOT, 'shared', 'updater.js'));
const CFWServerIdentity = require(path.join(ROOT, 'shared', 'server-identity.js'));
const workerMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'worker.js')).href);
const accessGateMod = await import(pathToFileURL(path.join(ROOT, 'server', 'src', 'access-gate.js')).href);

// 极简内存 AdminDO 桩，支持 plugin/state 读写，与真实 Durable Object 语义一致
function createMemoryAdminEnv(extra = {}) {
  const store = new Map();
  const stub = {
    async fetch(input, init = {}) {
      const req = input instanceof Request ? input : new Request(input, init);
      const u = new URL(req.url);
      if (u.pathname === '/admin/plugin/state') {
        if (req.method === 'GET') {
          const ns = u.searchParams.get('ns') || 'default';
          return new Response(JSON.stringify({ ok: true, state: store.get(ns) ?? null }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
        if (req.method === 'POST' || req.method === 'PUT') {
          const body = await req.json();
          const ns = body.ns || u.searchParams.get('ns') || 'default';
          store.set(ns, body.state);
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          });
        }
      }
      if (u.pathname === '/admin/trust/state') {
        return new Response(JSON.stringify({ ok: true, state: { peers: {} } }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  };
  return {
    CFW_ROLE: 'center',
    CFW_MODULES: 'center,federation',
    CFW_NODE_ID: extra.nodeId || 'test-node',
    ADMIN_RESET_TOKEN: 'test-admin-secret-token-0123456789',
    ADMIN: {
      idFromName: () => 'global',
      get: () => stub
    },
    ...extra
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

console.log('=== test-server-identity-and-endpoints ===');

const chatEnv = createMemoryAdminEnv({ nodeId: 'chat-core-a', CFW_ACCESS_MODE: 'encrypted', CFW_ACCESS_KEY: '2547' });
const impostorEnv = createMemoryAdminEnv({ nodeId: 'impostor-core-b' });
const boardEnv = createMemoryAdminEnv({ nodeId: 'official-board', CFW_CORE_MODE: 'shell' });

let chatPubKey = '';
let chatFp = '';

// 1. Center node generates persistent Ed25519 identity & proves possession
await test('1. Center node exposes persistent Ed25519 identity in /health & /identity/prove (WebCrypto + Pure-JS)', async () => {
  const h1 = await workerMod.default.fetch(new Request('https://entry1.example.com/health'), chatEnv);
  assert.equal(h1.status, 200);
  const hd = await h1.json();
  assert.ok(CFWServerIdentity.isValidServerPubKey(hd.serverPubKey), 'GET /health must include valid serverPubKey');
  assert.match(hd.serverFp, /^CFW-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  chatPubKey = hd.serverPubKey;
  chatFp = hd.serverFp;

  // Same server accessed via a SECOND domain keeps the EXACT same serverPubKey!
  const nonce = CFWServerIdentity.randomNonceHex(16);
  const p2 = await workerMod.default.fetch(
    new Request(`https://entry2.example.com/identity/prove?nonce=${nonce}`),
    chatEnv
  );
  assert.equal(p2.status, 200);
  const proof = await p2.json();
  assert.equal(proof.serverPubKey, chatPubKey, 'Second domain on same server must produce identical serverPubKey');
  assert.equal(proof.host, 'entry2.example.com');

  // Verify with standard WebCrypto
  const v1 = await CFWServerIdentity.verifyServerIdentityProof(proof, {
    expectedPubKey: chatPubKey,
    expectedNonce: nonce,
    expectedHost: 'entry2.example.com'
  });
  assert.equal(v1.verified, true, `WebCrypto proof verification failed: ${JSON.stringify(v1)}`);

  // Verify explicitly via Pure-JS RFC 8032 fallback (for Electron 33 & older Android WebView)
  const vPure = await CFWServerIdentity.verifyServerIdentityProof(proof, {
    expectedPubKey: chatPubKey,
    expectedNonce: nonce,
    expectedHost: 'entry2.example.com',
    verifyEd25519Payload: async (pubX, sigB64, msgBytes) => {
      const toBytes = (s) => {
        const norm = s.replace(/-/g, '+').replace(/_/g, '/');
        return new Uint8Array(Buffer.from(norm, 'base64'));
      };
      const ok = await CFWUpdater.verifyEd25519PureJs(toBytes(pubX), msgBytes, toBytes(sigB64));
      return { verified: ok, reason: ok ? 'ok_pure_js' : 'signature_mismatch' };
    }
  });
  assert.equal(vPure.verified, true, 'Pure-JS Ed25519 verification must pass');
  assert.equal(vPure.reason, 'ok_pure_js');
});

// 2. Anti-spoofing & worker 404 isolation
await test('2. Impostor copying serverPubKey fails verification; CFW_ROLE=worker strictly returns 404', async () => {
  const nonce = CFWServerIdentity.randomNonceHex(16);
  const impRes = await workerMod.default.fetch(
    new Request(`https://evil.example.com/identity/prove?nonce=${nonce}`),
    impostorEnv
  );
  const impProof = await impRes.json();
  assert.notEqual(impProof.serverPubKey, chatPubKey);

  // Impostor tries to lie by replacing serverPubKey with victim's key
  const forged = { ...impProof, serverPubKey: chatPubKey };
  const checkForged = await CFWServerIdentity.verifyServerIdentityProof(forged, {
    expectedPubKey: chatPubKey,
    expectedNonce: nonce,
    expectedHost: 'evil.example.com'
  });
  assert.equal(checkForged.verified, false, 'Forged proof copying victim serverPubKey MUST fail');
  assert.equal(checkForged.mismatch, true);

  // Worker role strictly returns 404 on /identity/prove
  const wRes = await workerMod.default.fetch(
    new Request('https://worker.example.com/identity/prove?nonce=abcdef123456'),
    { CFW_ROLE: 'worker', CFW_MODULES: '' }
  );
  assert.equal(wRes.status, 404, 'CFW_ROLE=worker must return 404 on /identity/prove');
});

// 3. Scoreboard strict One-Server-One-Code + Multi-Endpoint merge
await test('3. Scoreboard strictly merges two domains of the SAME serverPubKey into 1 server with 2 endpoints', async () => {
  const adminHeaders = {
    'content-type': 'application/json',
    'x-admin-token': boardEnv.ADMIN_RESET_TOKEN
  };
  const r1 = await workerMod.default.fetch(
    new Request('https://board.example.com/admin/scoreboard/upsert', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        url: 'https://entry1.example.com',
        name: 'Chat Core A',
        serverPubKey: chatPubKey,
        serverFp: chatFp,
        accessMode: 'encrypted',
        score: 95
      })
    }),
    boardEnv
  );
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.count, 1);

  // Register a SECOND domain with the SAME serverPubKey -> MUST merge into 1 record with 2 endpoints!
  const r2 = await workerMod.default.fetch(
    new Request('https://board.example.com/admin/scoreboard/upsert', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        url: 'https://entry2.example.com',
        name: 'Chat Core A',
        serverPubKey: chatPubKey,
        accessMode: 'encrypted',
        score: 95
      })
    }),
    boardEnv
  );
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.merged, true, 'Second domain with same serverPubKey must merge');
  assert.equal(j2.count, 1, 'Scoreboard must keep strictly 1 server record per serverPubKey');
  assert.equal(j2.entry.endpoints.length, 2, 'Merged server record must list both endpoints');

  const pubSb = await (await workerMod.default.fetch(new Request('https://board.example.com/scoreboard'), boardEnv)).json();
  assert.equal(pubSb.count, 1);
  assert.equal(pubSb.servers[0].serverPubKey, chatPubKey);
  assert.equal(pubSb.servers[0].endpoints.length, 2);
});

// 4. Scoreboard dead-endpoint probing, auto-promotion, compromised quarantine, auto-prune & manual endpoint remove
await test('4. Scoreboard dead-endpoint probe promotes alive entry, quarantines hijacked domain, prunes dead, and supports endpoint/remove', async () => {
  // Route entry1 -> dead (timeout), entry2 -> alive (real chatEnv)
  const mockFetchDead1 = async (url) => {
    const u = new URL(url);
    if (u.host === 'entry1.example.com') throw new Error('ETIMEDOUT');
    if (u.host === 'entry2.example.com') {
      return await workerMod.default.fetch(new Request(url), chatEnv);
    }
    throw new Error('unexpected url ' + url);
  };

  // Run 3 consecutive probes so entry1 reaches failStreak=3 ('dead')
  const baseNow = Date.now();
  let probeRes = null;
  for (let i = 0; i < 3; i++) {
    probeRes = await accessGateMod.probeScoreboardEndpoints(boardEnv, {
      fetchFn: mockFetchDead1,
      now: baseNow + i * 60000
    });
  }
  assert.equal(probeRes.ok, true);
  assert.equal(probeRes.results[0].primaryUrl, 'https://entry2.example.com', 'Primary URL must auto-promote to surviving alive entry2');
  const ep1 = probeRes.results[0].endpoints.find(e => e.url === 'https://entry1.example.com');
  const ep2 = probeRes.results[0].endpoints.find(e => e.url === 'https://entry2.example.com');
  assert.equal(ep1.status, 'dead');
  assert.equal(ep2.status, 'alive');

  // Hijacked domain test: entry1 now serves impostorEnv's DIFFERENT key -> MUST be marked 'compromised'!
  const mockFetchHijacked = async (url) => {
    const u = new URL(url);
    if (u.host === 'entry1.example.com') return await workerMod.default.fetch(new Request(url), impostorEnv);
    if (u.host === 'entry2.example.com') return await workerMod.default.fetch(new Request(url), chatEnv);
    throw new Error('unexpected');
  };
  const hijackRes = await accessGateMod.probeScoreboardEndpoints(boardEnv, {
    fetchFn: mockFetchHijacked,
    now: baseNow + 5 * 60000
  });
  const hijackedEp = hijackRes.results[0].endpoints.find(e => e.url === 'https://entry1.example.com');
  assert.equal(hijackedEp.status, 'compromised', 'Hijacked domain with mismatched Ed25519 key MUST be quarantined as compromised');
  assert.equal(hijackRes.results[0].primaryUrl, 'https://entry2.example.com');

  // Auto-prune after 8 days when alive entry2 exists
  const pruneRes = await accessGateMod.probeScoreboardEndpoints(boardEnv, {
    fetchFn: mockFetchHijacked,
    now: baseNow + 8 * 24 * 3600 * 1000,
    pruneDeadAfterMs: 7 * 24 * 3600 * 1000
  });
  assert.equal(pruneRes.prunedEndpoints, 1, 'Long-dead/compromised endpoint must auto-prune when alive alternative exists');

  // Re-add a 2nd entry and test manual POST /admin/scoreboard/endpoint/remove
  const adminHeaders = { 'content-type': 'application/json', 'x-admin-token': boardEnv.ADMIN_RESET_TOKEN };
  await workerMod.default.fetch(new Request('https://board.example.com/admin/scoreboard/upsert', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ url: 'https://dead-temp.example.com', serverPubKey: chatPubKey, name: 'Chat Core A' })
  }), boardEnv);

  const rmEp = await workerMod.default.fetch(new Request('https://board.example.com/admin/scoreboard/endpoint/remove', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ serverPubKey: chatPubKey, url: 'https://dead-temp.example.com' })
  }), boardEnv);
  assert.equal(rmEp.status, 200);
  const rmData = await rmEp.json();
  assert.equal(rmData.entry.endpoints.length, 1);
  assert.equal(rmData.entry.url, 'https://entry2.example.com');

  // Cannot remove the last remaining endpoint
  const rmLast = await workerMod.default.fetch(new Request('https://board.example.com/admin/scoreboard/endpoint/remove', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ serverPubKey: chatPubKey, url: 'https://entry2.example.com' })
  }), boardEnv);
  assert.equal(rmLast.status, 400);
});

// 5. Client CFWServerIdentity one-server-one-code merge + dead-endpoint failover + prune
await test('5. Client CFWServerIdentity merges same-code entry, skips dead/mismatch in failover, and prunes dead entries', () => {
  const ws = {
    id: 'cloud:https://old.example.com',
    kind: 'cloud',
    url: 'https://old.example.com',
    serverPubKey: chatPubKey,
    serverFp: chatFp,
    endpoints: ['https://old.example.com'],
    endpointStates: {}
  };

  // Same serverPubKey -> merges cleanly as 2nd entry
  const m1 = CFWServerIdentity.mergeEndpointIntoWorkspace(ws, 'https://new.example.com', {
    verifiedPubKey: chatPubKey,
    verifiedFp: chatFp,
    makeActive: false
  });
  assert.equal(m1.ok, true);
  assert.equal(ws.endpoints.length, 2);

  // Different serverPubKey -> strictly rejected
  const mBad = CFWServerIdentity.mergeEndpointIntoWorkspace(ws, 'https://evil.example.com', {
    verifiedPubKey: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    makeActive: true
  });
  assert.equal(mBad.ok, false);
  assert.equal(mBad.mismatch, true);

  // Mark old entry failed 3 times -> dead; failover picks new.example.com
  CFWServerIdentity.recordEndpointHealth(ws, 'https://old.example.com', { ok: false, error: 'timeout' });
  CFWServerIdentity.recordEndpointHealth(ws, 'https://old.example.com', { ok: false, error: 'timeout' });
  CFWServerIdentity.recordEndpointHealth(ws, 'https://old.example.com', { ok: false, error: 'timeout' });
  assert.equal(ws.endpointStates['https://old.example.com'].status, 'dead');

  const next = CFWServerIdentity.pickNextFallbackEndpoint(ws, 'https://old.example.com');
  assert.equal(next, 'https://new.example.com');

  // Prune dead endpoints keeps new.example.com and switches active URL
  const pruned = CFWServerIdentity.pruneDeadEndpointsFromWorkspace(ws);
  assert.equal(pruned.removed, 1);
  assert.deepEqual(ws.endpoints, ['https://new.example.com']);
  assert.equal(ws.url, 'https://new.example.com');

  // Cannot remove last remaining endpoint
  const rmLast = CFWServerIdentity.removeEndpointFromWorkspace(ws, 'https://new.example.com');
  assert.equal(rmLast.ok, false);
  assert.equal(rmLast.reason, 'cannot_remove_last_endpoint');
});

console.log(`\nResult: ${passed}/${passed + failed} passed | ${failed} failed`);
process.exit(failed ? 1 : 0);
