import assert from 'node:assert/strict';
import { RegistryDO, SignalDO, RelayDO } from '../server/src/dos.js';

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

// G4-K04b 起夹具里的注册表必须代表一台服务器：没有台号的实例按设计不再发放路由号。
function state(id = 'user-1') { return { id, storage: new MemoryStorage() }; }
async function json(response) { return { status: response.status, body: await response.json() }; }
function request(path, method = 'POST', value) {
  const init = { method, headers: { 'content-type': 'application/json' } };
  if (value !== undefined) init.body = JSON.stringify(value);
  return new Request(`https://schema.test${path}`, init);
}

const registry = new RegistryDO(state(), {});
let result = await json(await registry.fetch(request('/registry/identity', 'POST', {})));
assert.equal(result.status, 400);
assert.match(result.body.error, /fp required/);

const created = await json(await registry.fetch(request('/registry/identity', 'POST', { fp: 'schema-fp', pub: { x25519: 'schema-fp' } })));
assert.equal(created.status, 200);
result = await json(await registry.fetch(request('/registry/bootstrap', 'POST', { code: created.body.code, nick: 'x' })));
assert.equal(result.status, 400);
assert.match(result.body.error, /nick length/);

result = await json(await registry.fetch(request('/registry/search', 'GET')));
assert.equal(result.status, 400);
assert.match(result.body.error, /nick required/);

for (const Router of [SignalDO, RelayDO]) {
  const router = new Router(state(), {});
  result = await json(await router.fetch(request(Router === SignalDO ? '/signal/send' : '/relay/send', 'POST', { to: '', from: '', data: null })));
  assert.equal(result.status, 400);
  assert.match(result.body.error, /invalid to\/from\/data/);

  result = await json(await router.fetch(request(Router === SignalDO ? '/signal/send' : '/relay/send', 'POST', { to: 'target', from: 'source', data: { blob: 'x'.repeat(130000) } })));
  assert.equal(result.status, 413);
  assert.match(result.body.error, /too large/);
}

const malformed = await json(await registry.fetch(new Request('https://schema.test/registry/identity', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{not-json'
})));
assert.equal(malformed.status, 400);
assert.match(malformed.body.error, /Unexpected|JSON|json/i);

console.log(JSON.stringify({
  ok: true,
  registry: ['missing identity fp', 'invalid bootstrap nickname', 'missing search nickname'],
  routers: ['invalid send envelope', 'oversized send envelope'],
  malformedJson: true
}, null, 2));
