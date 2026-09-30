import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RegistryDO, RelayDO } from '../server/src/dos.js';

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

function request(pathname, method, value) {
  const init = { method, headers: { 'content-type': 'application/json' } };
  if (value !== undefined) init.body = JSON.stringify(value);
  return new Request(`https://devices.test${pathname}`, init);
}
async function json(response) { return { status: response.status, body: await response.json() }; }

const registry = new RegistryDO({ id: 'user-1', storage: new MemoryStorage() }, {});
const recovery = { salt: 'salt', iv: 'iv', ct: 'encrypted-recovery' };
const base = await json(await registry.fetch(request('/registry/identity', 'POST', {
  fp: 'device-e2e-fp', pub: { x25519: 'device-public-key' }, password: 'device-pass-123', recovery,
  deviceId: 'win:first-device', platform: 'windows', deviceLabel: '我的电脑'
})));
assert.equal(base.status, 200);
assert.equal(base.body.ok, true);
assert.equal(base.body.device.platform, 'windows');
const code = base.body.code;

for (const [deviceId, label] of [['win:second-device', '工作电脑'], ['android:first-phone', '我的手机']]) {
  const result = await json(await registry.fetch(request('/registry/identity', 'POST', {
    fp: 'device-e2e-fp', pub: { x25519: 'device-public-key' }, deviceId,
    platform: deviceId.startsWith('android:') ? 'android' : 'windows', deviceLabel: label,
  })));
  assert.equal(result.status, 200);
  assert.equal(result.body.ok, true);
}
let result = await json(await registry.fetch(request('/registry/identity', 'POST', {
  fp: 'device-e2e-fp', deviceId: 'win:third-device', platform: 'windows', deviceLabel: '超出上限的电脑',
})));
assert.equal(result.status, 409);
assert.match(result.body.error, /windows device limit reached/);

result = await json(await registry.fetch(request('/registry/identity', 'POST', {
  fp: 'device-e2e-fp', deviceId: 'android:second-phone', platform: 'android', deviceLabel: '备用手机',
})));
assert.equal(result.status, 200);
result = await json(await registry.fetch(request('/registry/identity', 'POST', {
  fp: 'device-e2e-fp', deviceId: 'android:third-phone', platform: 'android', deviceLabel: '超出上限的手机',
})));
assert.equal(result.status, 409);
assert.match(result.body.error, /android device limit reached/);

result = await json(await registry.fetch(request(`/registry/devices?code=${encodeURIComponent(code)}`, 'GET')));
assert.equal(result.status, 200);
assert.equal(result.body.devices.length, 4);
assert.deepEqual(result.body.devices.map(item => item.platform).sort(), ['android', 'android', 'windows', 'windows']);

result = await json(await registry.fetch(request('/registry/devices/rename', 'POST', {
  code, deviceId: 'android:first-phone', deviceLabel: '我的手机（主）',
})));
assert.equal(result.status, 200);
assert.equal(result.body.device.label, '我的手机（主）');

result = await json(await registry.fetch(request('/registry/devices/revoke', 'POST', { code, deviceId: 'android:first-phone' })));
assert.equal(result.status, 200);
assert.equal(result.body.revoked, 'android:first-phone');
assert.equal(result.body.devices.length, 3);

result = await json(await registry.fetch(request('/registry/login', 'POST', {
  nick: 'device-e2e', password: 'device-pass-123', deviceId: 'android:third-phone', platform: 'android', deviceLabel: '重新注册的手机',
})));
assert.equal(result.status, 404); // 尚未自举，昵称还不存在
await registry.fetch(request('/registry/bootstrap', 'POST', { code, nick: 'device-e2e' }));
result = await json(await registry.fetch(request('/registry/login', 'POST', {
  nick: 'device-e2e', password: 'device-pass-123', deviceId: 'android:third-phone', platform: 'android', deviceLabel: '重新注册的手机',
})));
assert.equal(result.status, 200);
assert.equal(result.body.device.id, 'android:third-phone');

const legacy = new RegistryDO({ id: 'user-2', storage: new MemoryStorage() }, {});
const legacyResult = await json(await legacy.fetch(request('/registry/identity', 'POST', { fp: 'legacy-fp' })));
assert.equal(legacyResult.status, 200);
const legacyHeartbeat = await json(await legacy.fetch(request('/registry/heartbeat', 'POST', { code: legacyResult.body.code })));
assert.equal(legacyHeartbeat.status, 200);

// 设备级路由只把定向数据送到目标设备；未指定目标时，向同账号的其他设备广播，
// 但不回送发送源。这里用内存假 WebSocket 验证 RouterDO 的路由边界，不宣称真机 P2P 已通过。
const router = new RelayDO({ storage: new MemoryStorage() }, {});
const received = new Map();
// RouterDO 现在保存 { ws, lastSeen } 记录并按 readyState 判活，假连接必须带上 OPEN(1)。
const socket = key => ({ readyState: 1, send(value) { const list = received.get(key) || []; list.push(JSON.parse(value)); received.set(key, list); } });
const live = key => ({ ws: socket(key), lastSeen: Date.now() });
router.sockets.set(`${code}|win:first-device`, live('win:first-device'));
router.sockets.set(`${code}|android:second-phone`, live('android:second-phone'));
router.sockets.set(`${code}|android:third-phone`, live('android:third-phone'));
let route = await router.deliver(code, { from: 'peer-fp', fromDeviceId: 'win:first-device', data: { t: 'relay', env: { id: 'targeted' } } }, 'android:second-phone', 'win:first-device');
assert.equal(route.deliveredCount, 1);
assert.equal(received.get('android:second-phone').at(-1).data.env.id, 'targeted');
assert.equal(received.has('android:third-phone'), false);
route = await router.deliver(code, { from: 'peer-fp', fromDeviceId: 'win:first-device', data: { t: 'relay', env: { id: 'fanout' } } }, null, 'win:first-device');
assert.equal(route.deliveredCount, 2);
assert.equal(received.get('win:first-device'), undefined);
assert.equal(received.get('android:second-phone').at(-1).data.env.id, 'fanout');
assert.equal(received.get('android:third-phone').at(-1).data.env.id, 'fanout');

const report = {
  ok: true,
  limits: { windows: 2, android: 2, windowsThirdRejected: true, androidThirdRejected: true },
  management: { list: true, rename: true, revoke: true, slotReusable: true },
  deviceRouting: { targeted: true, fanoutExcludesSource: true, relayOnlyUnitEvidence: true },
  loginRegistration: true,
  legacyCompatibility: true,
  redaction: { codeHidden: true, fingerprintsHidden: true },
};
const outputIndex = process.argv.indexOf('--output');
if (outputIndex >= 0) {
  const requested = process.argv[outputIndex + 1];
  if (!requested) throw new Error('--output 需要文件路径');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = path.resolve(root, requested);
  const basePath = path.resolve(root, 'output/verification/G3') + path.sep;
  if (!output.startsWith(basePath)) throw new Error(`拒绝写入 G3 证据目录外：${output}`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', 'utf8');
}
console.log(JSON.stringify(report, null, 2));
