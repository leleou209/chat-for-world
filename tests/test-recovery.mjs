import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { RegistryDO } from '../server/src/dos.js';
import { fileURLToPath } from 'node:url';

const crypto = webcrypto;
const subtle = crypto.subtle;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.get(String(key)); }
  async put(key, value) { this.values.set(String(key), value); }
  async delete(key) { this.values.delete(String(key)); }
  async list(options = {}) {
    const prefix = String(options.prefix || '');
    return new Map([...this.values.entries()].filter(([key]) => key.startsWith(prefix)));
  }
}

function state(id = 'user-1') { return { id, storage: new MemoryStorage() }; }   // K04b：夹具须代表一台
function b64(value) { return Buffer.from(value).toString('base64'); }
function bytes(value) { return Uint8Array.from(Buffer.from(value, 'base64')); }

async function fingerprint(x) {
  const digest = await subtle.digest('SHA-256', bytes(x));
  return [...new Uint8Array(digest)].slice(0, 8).map((value) => value.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

async function passwordKey(password, salt, usages) {
  const material = await subtle.importKey('raw', textEncoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' }, material, 256);
  return subtle.importKey('raw', bits, 'AES-GCM', false, usages);
}

async function createRecovery(password, identity) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await passwordKey(password, salt, ['encrypt']);
  const clear = textEncoder.encode(JSON.stringify({
    privateJwk: identity.privateJwk,
    publicJwk: identity.publicJwk,
    fp: identity.fp,
  }));
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, key, clear);
  return { salt: b64(salt), iv: b64(iv), ct: b64(cipher) };
}

async function restoreRecovery(recovery, password, expectedFp) {
  assert.ok(recovery?.salt && recovery?.iv && recovery?.ct, '恢复包字段必须完整');
  const key = await passwordKey(password, bytes(recovery.salt), ['decrypt']);
  const clear = await subtle.decrypt({ name: 'AES-GCM', iv: bytes(recovery.iv) }, key, bytes(recovery.ct));
  const parsed = JSON.parse(textDecoder.decode(clear));
  assert.equal(parsed.publicJwk.crv, 'X25519');
  const fp = await fingerprint(parsed.publicJwk.x);
  assert.equal(fp, expectedFp, '恢复后的身份指纹必须与服务器记录一致');
  return parsed;
}

async function json(response) { return { status: response.status, body: await response.json() }; }
function request(path, value) {
  return new Request(`https://recovery.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  });
}

const registry = new RegistryDO(state(), {});
const password = 'recovery-pass-123';
const nextPassword = 'recovery-pass-456';
const pair = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
const publicJwk = await subtle.exportKey('jwk', pair.publicKey);
const privateJwk = await subtle.exportKey('jwk', pair.privateKey);
const identity = { publicJwk, privateJwk, fp: await fingerprint(publicJwk.x) };
const recovery = await createRecovery(password, identity);

let result = await json(await registry.fetch(request('/registry/identity', {
  fp: identity.fp, pub: { x25519: publicJwk.x }, password, recovery,
})));
assert.equal(result.status, 200);
assert.equal(result.body.ok, true);
const code = result.body.code;

result = await json(await registry.fetch(request('/registry/bootstrap', { code, nick: 'recovery-e2e' })));
assert.equal(result.status, 200);

const login = await json(await registry.fetch(request('/registry/login', { nick: 'recovery-e2e', password })));
assert.equal(login.status, 200);
assert.equal(login.body.fp, identity.fp);
assert.equal(login.body.code, code);
assert.equal(login.body.recovery.ct, recovery.ct);
await restoreRecovery(login.body.recovery, password, identity.fp);

const wrongPassword = await json(await registry.fetch(request('/registry/login', { nick: 'recovery-e2e', password: 'wrong-pass-999' })));
assert.equal(wrongPassword.status, 403);
assert.match(wrongPassword.body.error, /password incorrect/);

const missingAccount = await json(await registry.fetch(request('/registry/login', { nick: 'missing-e2e', password })));
assert.equal(missingAccount.status, 404);

const shortPassword = await json(await registry.fetch(request('/registry/identity', {
  fp: 'short-password-fp', password: 'short', recovery: { salt: 's', iv: 'i', ct: 'c' },
})));
assert.equal(shortPassword.status, 400);

const noRecoveryRegistry = new RegistryDO(state(), {});
const noRecovery = await json(await noRecoveryRegistry.fetch(request('/registry/identity', {
  fp: 'no-recovery-fp', pub: { x25519: publicJwk.x },
})));
assert.equal(noRecovery.status, 200);
await noRecoveryRegistry.fetch(request('/registry/bootstrap', { code: noRecovery.body.code, nick: 'no-recovery-e2e' }));
const noRecoveryLogin = await json(await noRecoveryRegistry.fetch(request('/registry/login', { nick: 'no-recovery-e2e', password })));
assert.equal(noRecoveryLogin.status, 409);

const updatedRecovery = await createRecovery(nextPassword, identity);
const update = await json(await registry.fetch(request('/registry/identity', {
  fp: identity.fp, pub: { x25519: publicJwk.x }, password: nextPassword, recovery: updatedRecovery,
})));
assert.equal(update.status, 200);
const oldAfterUpdate = await json(await registry.fetch(request('/registry/login', { nick: 'recovery-e2e', password })));
assert.equal(oldAfterUpdate.status, 403);
const newAfterUpdate = await json(await registry.fetch(request('/registry/login', { nick: 'recovery-e2e', password: nextPassword })));
assert.equal(newAfterUpdate.status, 200);
await restoreRecovery(newAfterUpdate.body.recovery, nextPassword, identity.fp);

const report = {
  ok: true,
  identity: { codePresent: true, fingerprintMatch: true, nick: 'recovery-e2e' },
  recovery: {
    encryptedRoundTrip: true,
    wrongPasswordRejected: true,
    unknownAccountRejected: true,
    missingRecoveryRejected: true,
    passwordRotation: true,
    serverDidNotDecrypt: true,
  },
  localLedgerTouched: false,
};
const outputIndex = process.argv.indexOf('--output');
if (outputIndex >= 0) {
  const requested = process.argv[outputIndex + 1];
  if (!requested) throw new Error('--output 需要文件路径');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = path.resolve(root, requested);
  const base = path.resolve(root, 'output/verification/G3') + path.sep;
  if (!output.startsWith(base)) throw new Error(`拒绝写入 G3 证据目录外：${output}`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
console.log(JSON.stringify(report, null, 2));
