import assert from 'node:assert/strict';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';

const DAY = 24 * 60 * 60 * 1000;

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

async function body(response) {
  return response.json();
}

async function seedIdentity(registry, fp, nick, lastSeen) {
  const created = await body(await registry.identity({ fp, pub: { x25519: fp }, password: 'test-password', recovery: { salt: `salt-${fp}`, iv: 'iv', ct: 'ct' } }));
  assert.equal(created.ok, true);
  const bootstrapped = await body(await registry.bootstrap({ code: created.code, nick }));
  assert.equal(bootstrapped.ok, true);
  const user = await registry.userByCode(created.code);
  user.lastSeen = lastSeen;
  await registry.saveUser(user);
  return { code: created.code, fp, nick };
}

const now = Date.now();
const cutoff = now - 180 * DAY;
const registryState = state();
const registry = new RegistryDO(registryState, {});
const stale = await seedIdentity(registry, 'fp-prune-stale', 'e2e-stale', cutoff - DAY);
const current = await seedIdentity(registry, 'fp-prune-current', 'e2e-current', now);

const dryRun = await registry.prune({ before: cutoff, dryRun: true, namespace: 'e2e-' });
assert.deepEqual(await body(dryRun), {
  ok: true, dryRun: true, cutoff, unbootstrappedBefore: null, namespace: 'e2e-',
  matched: 1, ghostMatched: 0, dormantMatched: 1, skippedProtected: 0, deleted: 0
});
assert.ok(await registry.userByCode(stale.code), 'dry-run must keep stale account');

const applied = await registry.prune({ before: cutoff, dryRun: false, namespace: 'e2e-' });
// K04b 起清退会重算本机计数并在回执里带 `accounts`。这里独立数一遍库里的条数来核对，
// 而不是拿回执自己的数字当期望值（那是自指断言，永远绿）。
assert.deepEqual(await body(applied), {
  ok: true, dryRun: false, cutoff, unbootstrappedBefore: null, namespace: 'e2e-',
  matched: 1, ghostMatched: 0, dormantMatched: 1, skippedProtected: 0,
  deleted: 1, ghostDeleted: 0, dormantDeleted: 1,
  accounts: (await registry.state.storage.list({ prefix: 'user:' })).size,
  deletedAccounts: [{ code: stale.code, nick: stale.nick, fp: stale.fp, reason: 'dormant_bootstrapped' }]
});
assert.equal(await registry.userByCode(stale.code), undefined, 'stale user record must be removed');
assert.equal(await registry.userByFp(stale.fp), null, 'stale fingerprint index must be removed');
assert.equal(await registry.userByNick(stale.nick), null, 'stale nickname index must be removed');
assert.ok(await registry.userByCode(current.code), 'current account must remain');

const reRegistered = await body(await registry.identity({ fp: stale.fp, pub: { x25519: stale.fp } }));
assert.equal(reRegistered.ok, true);
assert.equal(reRegistered.existed, false, 'purged fingerprint can be registered again');

for (const Router of [SignalDO, RelayDO]) {
  const routerState = state();
  const router = new Router(routerState, {});
  await routerState.storage.put('pend:target', [
    { from: 'old', data: { t: 'probe' }, queuedAt: cutoff - DAY },
    { from: 'new', data: { t: 'probe' }, queuedAt: now }
  ]);
  const routerDryRun = await body(await router.prune({ before: cutoff, dryRun: true }));
  assert.equal(routerDryRun.matched, 1);
  assert.equal(routerDryRun.deleted, 0);
  const routerApplied = await body(await router.prune({ before: cutoff, dryRun: false }));
  assert.equal(routerApplied.deleted, 1);
  assert.deepEqual(await routerState.storage.get('pend:target'), [{ from: 'new', data: { t: 'probe' }, queuedAt: now }]);
}

console.log(JSON.stringify({
  ok: true,
  cutoff,
  registry: { dryRunMatched: 1, deleted: 1, reRegistered: true, currentPreserved: true },
  routerMetadata: { signalDeleted: 1, relayDeleted: 1, freshEntryPreserved: true },
  localLedgerTouched: false
}, null, 2));
