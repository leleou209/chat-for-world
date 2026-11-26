// G3-I06 验证：双端本地多账户隔离（桌面 profiles 隔离 + 移动端每账户独立密钥/状态/附件库命名空间）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const root = path.resolve(import.meta.dirname, '..');

// 1. Mobile multi-account scope isolation via real mobile/net.js
const memStore = new Map();
const nativeSecrets = new Map();
const sandbox = {
  window: {},
  addEventListener() {},
  navigator: { onLine: true },
  document: { visibilityState: 'visible', addEventListener() {} },
  localStorage: {
    getItem: k => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: k => memStore.delete(k)
  },
  CfwNative: {
    loadSecret: k => (nativeSecrets.has(k) ? nativeSecrets.get(k) : null),
    saveSecret: (k, v) => { nativeSecrets.set(k, String(v)); return true; },
    removeSecret: k => nativeSecrets.delete(k)
  },
  crypto: crypto.webcrypto,
  TextEncoder, TextDecoder, Uint8Array, BigInt,
  atob: s => Buffer.from(s, 'base64').toString('binary'),
  btoa: s => Buffer.from(s, 'binary').toString('base64'),
  setTimeout, clearTimeout, console
};
sandbox.window = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(root, 'mobile', 'net.js'), 'utf8'), sandbox, { filename: 'mobile/net.js' });
const MobileNet = sandbox.window.MobileNet;

// Account A (default)
MobileNet.setAccountScope('default');
const idA = await MobileNet.ensureIdentity();
assert.ok(idA.fp && idA.privateJwk.d);

// Account B (acct-work)
MobileNet.setAccountScope('acct-work');
const idB = await MobileNet.ensureIdentity();
assert.ok(idB.fp && idB.privateJwk.d);
assert.notEqual(idB.fp, idA.fp, 'Account B must generate an independent X25519 keypair & fp');
assert.notEqual(idB.privateJwk.d, idA.privateJwk.d, 'Account B private key must be isolated from Account A');

// Switch back to Account A -> exact same identity restored from native Keystore slot
MobileNet.setAccountScope('default');
const idA2 = await MobileNet.ensureIdentity();
assert.equal(idA2.fp, idA.fp, 'Switching back to Account A must restore exact fp');
assert.equal(idA2.privateJwk.d, idA.privateJwk.d, 'Switching back to Account A must restore exact private key');

// Verify separate Keystore keys were used and match Android MainActivity validName([A-Za-z0-9._-]{1,64})
assert.ok(nativeSecrets.has('cfw-mobile-identity-v1'), 'default account uses legacy Keystore slot');
assert.ok(nativeSecrets.has('cfw-mobile-identity-v1.acct-work'), 'second account uses isolated Keystore slot');
for (const k of nativeSecrets.keys()) {
  assert.match(k, /^[A-Za-z0-9._-]{1,64}$/, `Keystore slot ${k} must pass Android validName()`);
}

// 2. Verify mobile/app.js isolates STATE_KEY, FP_KEY, and ATTACH_DB by activeAccountId
const mobileApp = fs.readFileSync(path.join(root, 'mobile', 'app.js'), 'utf8');
assert.ok(mobileApp.includes('cfw-mobile-state::'), 'mobile/app.js must isolate state key per account');
assert.ok(mobileApp.includes('cfw-mobile-attachments-v1::'), 'mobile/app.js must isolate IndexedDB per account');
assert.ok(mobileApp.includes('MobileNet.setAccountScope(activeAccountId)'), 'mobile/app.js must scope MobileNet at startup');

// 3. Verify desktop main.js handles PORTABLE_EXECUTABLE_FILE for portable profile switching
const desktopMain = fs.readFileSync(path.join(root, 'client', 'main.js'), 'utf8');
assert.ok(desktopMain.includes('PORTABLE_EXECUTABLE_FILE'), 'desktop main.js must relaunch portable exe cleanly');

console.log(JSON.stringify({
  ok: true,
  accountAFp: idA.fp,
  accountBFp: idB.fp,
  keystoreSlots: [...nativeSecrets.keys()],
  checks: ['mobile-keystore-isolation', 'mobile-state-and-idb-isolation', 'desktop-portable-relaunch']
}, null, 2));
