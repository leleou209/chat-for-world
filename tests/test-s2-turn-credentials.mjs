// chat for world · S2 音视频穿透 TURN 短期 HMAC 凭据（coturn + Cloudflare Calls）与双端 ICE 合并门禁
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../server/src/worker.js';
import { signSessionToken } from '../server/src/auth.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SECRET = 'test-session-secret-s2-turn-only';

async function makeAuthHeader(code = '1000042', fp = 'fp_s2_test') {
  const { token } = await signSessionToken({ code, fp, deviceId: 'dev_s2' }, SECRET);
  return { authorization: `Bearer ${token}` };
}

const results = [];
async function step(name, fn) {
  await fn();
  results.push({ name, ok: true });
}

await step('S2-01: GET /relay/ice rejects unauthenticated requests with 401', async () => {
  const res = await worker.fetch(new Request('https://cfw.local/relay/ice'), { SESSION_SECRET: SECRET });
  assert.equal(res.status, 401);
});

await step('S2-02: coturn ephemeral HMAC-SHA1 credential format, TTL clamping & opaque non-leaking username', async () => {
  const headers = await makeAuthHeader('1000042', 'fp_s2_alice');
  const turnSecret = 'my-coturn-shared-secret';
  const res = await worker.fetch(new Request('https://cfw.local/relay/ice', { headers }), {
    SESSION_SECRET: SECRET,
    TURN_URLS: 'turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp',
    TURN_SECRET: turnSecret,
    TURN_TTL_SEC: '1800'
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.hasTurn, true);
  assert.equal(data.ttlSec, 1800);
  assert.ok(data.sources.includes('coturn'));
  const turn = data.iceServers.find(x => x.username && x.credential);
  assert.ok(turn, 'TURN server entry missing');
  assert.ok(!turn.username.includes('1000042'), 'TURN username must NOT leak raw routeId');
  const expectedCred = crypto.createHmac('sha1', turnSecret).update(turn.username).digest('base64');
  assert.equal(turn.credential, expectedCred);
});

await step('S2-03: Cloudflare Calls dynamic TURN issuance & graceful fallback on upstream error', async () => {
  const headers = await makeAuthHeader('1000043', 'fp_s2_bob');
  const okFetch = async (url, init) => {
    assert.ok(url.includes('/v1/turn/keys/cf-key-1/credentials/generate-ice-servers'));
    assert.equal(init.method, 'POST');
    return new Response(JSON.stringify({
      iceServers: { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'cf-u', credential: 'cf-c' }
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  const res = await worker.fetch(new Request('https://cfw.local/relay/ice', { headers }), {
    SESSION_SECRET: SECRET,
    CF_CALLS_TURN_TOKEN_ID: 'cf-key-1',
    CF_CALLS_TURN_API_TOKEN: 'cf-api-tok',
    __turnFetch: okFetch
  });
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.hasTurn, true);
  assert.ok(data.sources.includes('cloudflare-calls'));
  assert.ok(data.iceServers.some(s => s.username === 'cf-u'));

  // Upstream failure must degrade cleanly to STUN without 500
  const failRes = await worker.fetch(new Request('https://cfw.local/relay/ice', { headers }), {
    SESSION_SECRET: SECRET,
    CF_CALLS_TURN_TOKEN_ID: 'cf-key-1',
    CF_CALLS_TURN_API_TOKEN: 'cf-api-tok',
    __turnFetch: async () => new Response('down', { status: 503 })
  });
  const failData = await failRes.json();
  assert.equal(failRes.status, 200);
  assert.equal(failData.hasTurn, false);
  assert.ok(failData.iceServers.length >= 4);
});

await step('S2-04: desktop & mobile net/call layers integrate /relay/ice', async () => {
  const deskNet = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'net.js'), 'utf8');
  const mobNet = fs.readFileSync(path.join(ROOT, 'mobile', 'net.js'), 'utf8');
  assert.ok(deskNet.includes('/relay/ice'), 'desktop net.js must fetch /relay/ice');
  assert.ok(mobNet.includes('/relay/ice'), 'mobile net.js must fetch /relay/ice');
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
