// G3-I04 & G3-I05 验证：「本-云-云-本」本地身份交换协议（id-exchange）与双端好友档案两层展示
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const desktop = fs.readFileSync(path.join(root, 'client', 'renderer', 'js', 'app.js'), 'utf8');
const mobile = fs.readFileSync(path.join(root, 'mobile', 'app.js'), 'utf8');

const checks = [];
function test(id, name, fn) {
  fn();
  checks.push({ id, name, ok: true });
}

test('T-01', '桌面端与移动端均实现 id-exchange 加密通道本地身份交换并校验 fp 一致性', () => {
  assert.ok(desktop.includes("t:'id-exchange'"), 'desktop must emit id-exchange');
  assert.ok(desktop.includes("obj.t==='id-exchange'"), 'desktop must handle id-exchange');
  assert.ok(desktop.includes('obj.fp!==fp'), 'desktop must reject spoofed fp in id-exchange');
  assert.ok(desktop.includes('sendLocalIdExchange(fp,false)'), 'desktop must reply once without loop');

  assert.ok(mobile.includes("t:'id-exchange'"), 'mobile must emit id-exchange');
  assert.ok(mobile.includes("object.t==='id-exchange'"), 'mobile must handle id-exchange');
  assert.ok(mobile.includes('object.fp!==fp'), 'mobile must reject spoofed fp in id-exchange');
  assert.ok(mobile.includes('sendMobileLocalIdExchange(fp,false)'), 'mobile must reply once without loop');
});

test('T-02', '桌面端与移动端好友档案均分「本地身份层」与「云端绑定层」两层展示', () => {
  for (const [label, src] of [['desktop', desktop], ['mobile', mobile]]) {
    assert.ok(src.includes('本地身份层'), `${label} missing 本地身份层`);
    assert.ok(src.includes('云端绑定层'), `${label} missing 云端绑定层`);
    assert.ok(src.includes('本地自称'), `${label} missing 本地自称`);
    assert.ok(src.includes('云端昵称'), `${label} missing 云端昵称`);
    assert.ok(src.includes('所属服务器'), `${label} missing 所属服务器`);
    assert.ok(src.includes('localExchanged'), `${label} missing localExchanged status`);
  }
});

console.log(JSON.stringify({ ok: true, total: checks.length, passed: checks.length, checks }, null, 2));
