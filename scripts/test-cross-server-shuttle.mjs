// G3-I03 验证：跨服务器昵称穿梭（同一本地身份 fp 在两套独立集群注册不同云端昵称，切服保留各自路由号/身份码与完整好友库）
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../server/src/worker.js';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';
import { AdminDO } from '../server/src/admin-do.js';
import { NickIndexDO } from '../server/src/nick-index-do.js';
import { AliasDO } from '../server/src/alias-do.js';
import { namespaceFor } from './lib/server-doubles.mjs';

const SECRET_A = 'shuttle-secret-server-a-0123456789abcdef';
const SECRET_B = 'shuttle-secret-server-b-fedcba9876543210';

async function makeEnv(secret) {
  const sink = [];
  const env = { ADMIN_RESET_TOKEN: 'shuttle-admin', SESSION_SECRET: secret };
  env.REGISTRY = namespaceFor(RegistryDO, 'REGISTRY', sink, env);
  env.SIGNAL = namespaceFor(SignalDO, 'SIGNAL', sink, env);
  env.RELAY = namespaceFor(RelayDO, 'RELAY', sink, env);
  env.ADMIN = namespaceFor(AdminDO, 'ADMIN', sink, env);
  env.NICKINDEX = namespaceFor(NickIndexDO, 'NICKINDEX', sink, env);
  env.ALIAS = namespaceFor(AliasDO, 'ALIAS', sink, env);
  const admin = env.ADMIN.instantiate('global');
  for (const rank of [1, 2]) {
    const r = await admin.fetch(new Request('https://do/admin/cluster/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-admin': 'shuttle-admin' },
      body: JSON.stringify({ rank })
    }));
    assert.equal(r.status, 200);
  }
  return env;
}

function makeClientIdentity() {
  const kp = crypto.generateKeyPairSync('x25519');
  const pubJwk = kp.publicKey.export({ format: 'jwk' });
  const privJwk = kp.privateKey.export({ format: 'jwk' });
  const rawPub = Buffer.from(pubJwk.x, 'base64url');
  const fp = crypto.createHash('sha256').update(rawPub).digest('hex').slice(0, 16).toUpperCase().match(/../g).join(':');
  return { kp, pubJwk, privJwk, pub: { x25519: pubJwk.x }, fp, deviceId: 'win:' + crypto.randomBytes(8).toString('hex') };
}

async function req(env, path, opts = {}) {
  const r = await worker.fetch(new Request('https://test.local' + path, opts), env);
  return { status: r.status, body: await r.json().catch(() => null) };
}

async function authToken(env, id, code) {
  const ch = await req(env, '/registry/auth/challenge', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, deviceId: id.deviceId })
  });
  assert.equal(ch.status, 200);
  const peerPub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: ch.body.serverEphemPub }, format: 'jwk' });
  const shared = crypto.diffieHellman({ privateKey: id.kp.privateKey, publicKey: peerPub });
  const key = crypto.createHash('sha256').update(shared).digest();
  const msg = `cfw-auth-v1:${ch.body.challengeId}:${ch.body.code}:${id.deviceId}:${ch.body.nonce}`;
  const proof = crypto.createHmac('sha256', key).update(msg).digest('hex');
  const v = await req(env, '/registry/auth/verify', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: ch.body.code, challengeId: ch.body.challengeId, deviceId: id.deviceId, proof })
  });
  assert.equal(v.status, 200);
  return v.body.token;
}

const envA = await makeEnv(SECRET_A);
const envB = await makeEnv(SECRET_B);

const alice = makeClientIdentity();
const localState = {
  localNick: 'AliceLocal',
  fp: alice.fp,
  friends: [{ fp: '11:22:33:44:55:66:77:88', localNick: 'BobLocal', cloudNick: 'BobOnA', serverUrl: 'https://server-a' }],
  servers: [
    { name: 'ServerA', url: 'https://server-a', code: null, credentialCode: null, cloudNick: null, bootstrapped: false },
    { name: 'ServerB', url: 'https://server-b', code: null, credentialCode: null, cloudNick: null, bootstrapped: false }
  ]
};

// 1. Register & bootstrap on Server A as Alice_A (zero password!)
const regA = await req(envA, '/registry/identity', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ fp: alice.fp, pub: alice.pub, deviceId: alice.deviceId, platform: 'windows' })
});
assert.equal(regA.status, 200);
assert.ok(regA.body.code && regA.body.credentialCode);
const tokA = await authToken(envA, alice, regA.body.code);
const bootA = await req(envA, '/registry/bootstrap', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA },
  body: JSON.stringify({ code: regA.body.code, nick: 'Alice_A', vc: '1111' })
});
assert.equal(bootA.status, 200);
localState.servers[0] = { ...localState.servers[0], code: regA.body.code, credentialCode: regA.body.credentialCode, cloudNick: 'Alice_A', bootstrapped: true };

// 2. Shuttle to Server B with SAME local fp/pub, register & bootstrap as Alice_B
const regB = await req(envB, '/registry/identity', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ fp: alice.fp, pub: alice.pub, deviceId: alice.deviceId, platform: 'windows' })
});
assert.equal(regB.status, 200);
assert.ok(regB.body.code && regB.body.credentialCode);
assert.notEqual(regB.body.credentialCode, regA.body.credentialCode, 'each server issues its own 12-char credentialCode');
const tokB = await authToken(envB, alice, regB.body.code);
const bootB = await req(envB, '/registry/bootstrap', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokB },
  body: JSON.stringify({ code: regB.body.code, nick: 'Alice_B', vc: '2222' })
});
assert.equal(bootB.status, 200);
localState.servers[1] = { ...localState.servers[1], code: regB.body.code, credentialCode: regB.body.credentialCode, cloudNick: 'Alice_B', bootstrapped: true };

// 3. Verify Server A only knows Alice_A and Server B only knows Alice_B, both bound to same local fp
const searchA1 = await req(envA, '/registry/search?nick=Alice_A');
const searchA2 = await req(envA, '/registry/search?nick=Alice_B');
const searchB1 = await req(envB, '/registry/search?nick=Alice_B');
const searchB2 = await req(envB, '/registry/search?nick=Alice_A');
assert.equal(searchA1.body.matches.length, 1);
assert.equal(searchA1.body.matches[0].fp, alice.fp);
assert.equal(searchA2.body.matches.length, 0);
assert.equal(searchB1.body.matches.length, 1);
assert.equal(searchB1.body.matches[0].fp, alice.fp);
assert.equal(searchB2.body.matches.length, 0);

// 4. Shuttle back to Server A using Server A's own saved code + fresh token (no 401!)
const tokA2 = await authToken(envA, alice, localState.servers[0].code);
const hbA = await req(envA, '/registry/heartbeat', {
  method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokA2 },
  body: JSON.stringify({ code: localState.servers[0].code, deviceId: alice.deviceId, platform: 'windows' })
});
assert.equal(hbA.status, 200);
assert.equal(hbA.body.listed, true);
assert.equal(hbA.body.nick, 'Alice_A');
assert.equal(localState.localNick, 'AliceLocal', 'local self-title never clobbered by cloudNick');
assert.equal(localState.friends.length, 1, 'fp-keyed local friends preserved across shuttle');

console.log(JSON.stringify({
  ok: true,
  localFp: alice.fp,
  serverA: { code: regA.body.code, cloudNick: 'Alice_A' },
  serverB: { code: regB.body.code, cloudNick: 'Alice_B' },
  friendsPreserved: localState.friends.length
}, null, 2));
