// chat for world · S1 服务端 worker.js 模块化瘦身门禁（<900 行 / 零 node:* / 导出契约完整）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, {
  RegistryDO,
  SignalDO,
  RelayDO,
  AdminDO,
  NickIndexDO,
  AliasDO,
  validatePushWakeEndpoint,
  dispatchUnifiedPushWake
} from '../server/src/worker.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const workerSrc = fs.readFileSync(path.join(ROOT, 'server', 'src', 'worker.js'), 'utf8');
const workerLines = workerSrc.split(/\r?\n/).length;

assert.ok(workerLines < 900, `worker.js should be modularized under 900 lines (got ${workerLines})`);

const extracted = [
  'routes-release-mirror.js',
  'routes-registry.js',
  'routes-admin.js',
  'routes-relay-mux.js'
];
for (const mod of extracted) {
  const full = path.join(ROOT, 'server', 'src', mod);
  assert.ok(fs.existsSync(full), `Missing extracted module: server/src/${mod}`);
  const src = fs.readFileSync(full, 'utf8');
  assert.ok(!/from\s*['"]node:/.test(src), `Forbidden node:* import in server/src/${mod}`);
}

assert.equal(typeof worker.fetch, 'function');
assert.equal(typeof worker.scheduled, 'function');
assert.equal(typeof RegistryDO, 'function');
assert.equal(typeof SignalDO, 'function');
assert.equal(typeof RelayDO, 'function');
assert.equal(typeof AdminDO, 'function');
assert.equal(typeof NickIndexDO, 'function');
assert.equal(typeof AliasDO, 'function');
assert.equal(typeof validatePushWakeEndpoint, 'function');
assert.equal(typeof dispatchUnifiedPushWake, 'function');

console.log(JSON.stringify({ ok: true, workerLines, extracted }, null, 2));
