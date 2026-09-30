// chat for world · 路由号编解码门禁（G4-K02）
//
// 夹具按用户裁决覆盖 ≥3 个 rank（stage-plan §6.1b）：只测单台的话，分片路由这件事
// 从未被检验却依然会全绿。
//
// 每条拒绝用例都配一条**镜像的接受用例**：只测「坏输入被拒」不足以证明规则存在，
// 因为无条件拒绝一切也能让同样的断言全绿。
import assert from 'node:assert/strict';
import {
  USER_DIGITS, USER_MODULUS, MAX_TOTAL_DIGITS, RESERVED_USER_SLOTS,
  parseRouteId, formatRouteId, shardOf, shardIdFor, isValidRouteId, nickShardOf, displayRouteId,
  routingInstanceFor, LEGACY_INSTANCE
} from '../server/src/shard.js';

const gates = [];
function gate(name, fn) {
  try { fn(); gates.push({ name, ok: true }); console.log(`PASS  ${name}`); }
  catch (error) { gates.push({ name, ok: false }); console.log(`FAIL  ${name}\n      ${String(error && error.message || error).split('\n')[0]}`); }
}

/* ── S-01 用户给的两个原始例子，必须逐字对上 ───────────────────────── */
gate('S-01 原始例子：1111111→(1,111111)、14121212→(14,121212)', () => {
  assert.deepEqual(parseRouteId('1111111'), { server: 1, user: 111111, digits: '1111111' });
  assert.deepEqual(parseRouteId('14121212'), { server: 14, user: 121212, digits: '14121212' });
});

/* ── S-02 ≥3 个 rank 的往返一致 ─────────────────────────────────── */
gate('S-02 多 rank 往返一致（1/2/7/14/99/100/999/100000/999999 台）', () => {
  const servers = [1, 2, 7, 14, 99, 100, 999, 100000, 999999];
  // 注意：shardOf 收的是**完整路由号**，不是服务器号。直接 map 服务器号会得到一串 null，
  // 让下面的自检以「夹具没覆盖够 rank」的形式报出来——本用例初版就是这样写的。
  const codes = servers.flatMap(server => [1, 42, 500000, 999998].map(user => formatRouteId(server, user)));
  assert.equal(codes.filter(Boolean).length, codes.length, '夹具合成路由号时有失败的');
  const shards = new Set(codes.map(code => shardOf(code)));
  assert.ok(shards.size >= 3, `夹具只落到 ${shards.size} 个 rank，未满足 ≥3 的硬要求`);
  for (const server of servers) {
    for (const user of [1, 42, 500000, 999998]) {
      const code = formatRouteId(server, user);
      assert.ok(code, `合成失败 server=${server} user=${user}`);
      const parsed = parseRouteId(code);
      assert.equal(parsed.server, server, `服务器号丢失：${code}`);
      assert.equal(parsed.user, user, `用户位丢失：${code}`);
      assert.equal(shardOf(code), String(server));
      assert.equal(shardIdFor(code), `user-${server}`);
      // 总长恒为 服务器号位宽 + 6，不多不少
      assert.equal(code.length, String(server).length + USER_DIGITS, `总长不符 n+6：${code}`);
    }
  }
});

/* ── S-03 随机往返（覆盖字符串拆分不经浮点这条路径）────────────────── */
gate('S-03 1000 次随机合成/解析全等', () => {
  for (let i = 0; i < 1000; i++) {
    const server = 1 + Math.floor(Math.random() * 500000);
    let user = Math.floor(Math.random() * USER_MODULUS);
    if (RESERVED_USER_SLOTS.includes(user)) user = 123456;
    const code = formatRouteId(server, user);
    const parsed = parseRouteId(code);
    assert.equal(parsed.server, server);
    assert.equal(parsed.user, user);
  }
});

/* ── S-04 拒绝集合，每项都有镜像接受用例 ─────────────────────────── */
const rejected = {
  '6 位码（服务器号为空）': '588459',
  '5 位及以下': '12345',
  '空串': '',
  '服务器号为 0（用户位合法）': '0123456',
  '服务器号前导零': '007123456',
  '保留用户位 000000': '1000000',
  '保留用户位 999999': '1999999',
  '含字母': '1111a11',
  '含加号（旧号码格式）': '+861111111',
  '含连字符': '1-111111',
  '含小数点': '1.111111',
  '全角数字': '１１１１１１１',
  '上标数字': '¹¹¹¹¹¹¹',
  '零宽字符混入': '1\u200b111111',
  '超出实现护栏': '1'.repeat(MAX_TOTAL_DIGITS + 1) + '111111',
  'null': null,
  'undefined': undefined,
  '对象': { server: 1, user: 111111 },
  'NaN 数值': NaN,
};
const accepted = {
  '7 位最小合法码': '1111111',
  '用户位 500000（>100 完全合法）': '1500000',
  '用户位 999998（保留值的前一格）': '1999998',
  '用户位 000001（保留值的后一格）': '1000001',
  '两位服务器号': '14121212',
  '夹带空格可归一': '14 121 212',
  '数字类型入参': 1111111,
};

gate('S-04a 坏输入全部被拒', () => {
  for (const [label, value] of Object.entries(rejected)) {
    assert.equal(parseRouteId(value), null, `未被拒绝：${label}`);
    assert.equal(isValidRouteId(value), false, `isValidRouteId 误判为真：${label}`);
    assert.equal(shardOf(value), null, `shardOf 未返回 null：${label}`);
  }
});
gate('S-04b 好输入全部被接受（镜像用例，防「拒绝一切」假绿）', () => {
  for (const [label, value] of Object.entries(accepted)) {
    assert.ok(parseRouteId(value), `未被接受：${label}`);
  }
});
gate('S-04c 用户位大于 100 必须合法（容量不是编解码的职责）', () => {
  // 若有人把「每台 100 人」误实现成「用户位 ≤ 100」，全集群码空间会被砍掉 99.99%，
  // 而 S-04b 里那几条恰好能把它抓出来。这里再钉一次最直接的。
  const wide = parseRouteId('1500000');
  assert.equal(wide.user, 500000, '用户位被错误地当成人数上限校验');
  assert.ok(formatRouteId(1, 999997), '合成端也在偷偷限制用户位');
});
gate('S-04d formatRouteId 拒绝越界与保留值', () => {
  for (const [server, user] of [[0, 111111], [-1, 111111], [1.5, 111111], [1, 0], [1, 999999], [1, USER_MODULUS], [1, -1], [1, 12.5]]) {
    assert.equal(formatRouteId(server, user), null, `越界参数未拒：server=${server} user=${user}`);
  }
});

/* ── S-05 精度安全：超长不得被静默截断成另一个账号 ─────────────────── */
gate('S-05 超长输入被拒而不是被浮点精度悄悄解析', () => {
  // 17 位数字已越过 Number.MAX_SAFE_INTEGER。若用 Number 做拆分，末几位会被舍入，
  // 结果是「解析成功但指向另一个账号」——最坏的那种失败。
  assert.equal(parseRouteId('9'.repeat(17)), null);
  assert.equal(parseRouteId('99999999999999999111111'), null);
  // 护栏内则必须精确：12 位 = 6 位服务器号 + 6 位用户位
  const exact = parseRouteId('999999123456');
  assert.equal(exact.server, 999999);
  assert.equal(exact.user, 123456);
});

/* ── S-06 分片键稳定性 ─────────────────────────────────────────── */
gate('S-06 同一账号的连接与投递算出同一分片', () => {
  const a = formatRouteId(23, 777777);
  const b = `23 ${String(777777)}`;                 // 带显示空格的同一账号
  assert.equal(shardOf(a), shardOf(b));
  assert.equal(shardIdFor(a), 'user-23');
  // 不同服务器必须落到不同分片（否则两台的数据会串）
  assert.notEqual(shardOf(formatRouteId(23, 111111)), shardOf(formatRouteId(24, 111111)));
});

/* ── S-07 昵称分片：UTF-8 一致性与分布 ──────────────────────────── */
gate('S-07 nickShardOf 对中文昵称稳定且分布不塌', () => {
  assert.equal(nickShardOf('阿鲸'), nickShardOf('阿鲸'));
  // 不逐对断言「两个昵称必须不同桶」：桶只有 256 个，碰撞是设计允许的（分片内仍按完整
  // 昵称键区分），写成断言就是一条 1/256 概率的闪断。分布检查在下面覆盖。
  assert.equal(nickShardOf(''), null);
  assert.equal(nickShardOf(null), null);
  // 分布检查一：400 个中文昵称不应挤进少数几个桶。桶数 256，这里要求至少用到 150 个桶，
  // 若退化成「只取低字节」，桶数会明显掉下来。
  const buckets = new Set();
  for (let i = 0; i < 400; i++) buckets.add(nickShardOf(`测试昵称甲${i}号`));
  assert.ok(buckets.size >= 150, `400 个昵称只落在 ${buckets.size} 个桶，哈希分布可疑`);

  // 分布检查二（锋利版）：造一批**只有高位字节不同**的汉字，低位字节全相同（0x4E00 起、
  // 每次 +0x100，低位字节恒为 0x00）。若哈希按 UTF-16 码元只取低字节，这 170 个昵称会整体
  // 塌进同一个桶；按 UTF-8 则正常散开。上面那项的变体用 ASCII 数字，恰好对这种失效不敏感
  // ——所以两项都得在。上限 170 是因为 0x4E00 + 171*0x100 已越过 0xFFFF，fromCharCode 会截断。
  const sample = [];
  for (let i = 1; i <= 170; i++) sample.push(String.fromCharCode(0x4E00 + i * 256));
  // 先自证夹具成立：这批字符的低位字节必须全为 0，否则整项检查失去意义。
  assert.ok(sample.every(ch => (ch.charCodeAt(0) & 0xff) === 0), '自检失效：夹具字符的低位字节不全为 0');
  assert.equal(new Set(sample).size, sample.length, '自检失效：夹具字符有重复');
  const highOnly = new Set(sample.map(ch => nickShardOf(ch)));
  assert.ok(highOnly.size >= 50,
    `170 个仅高位字节不同的昵称只落在 ${highOnly.size} 个桶：哈希很可能在按 UTF-16 码元截断低字节`);
});

/* ── S-08 显示分组：形状、可逆、前导零 ───────────────────────────── */
gate('S-08 displayRouteId 形状正确且可逆', () => {
  assert.equal(displayRouteId('1111111'), '1 111 111');
  assert.equal(displayRouteId('14121212'), '14 121 212');
  assert.equal(displayRouteId(1111111), '1 111 111');            // 数字入参同样工作
  assert.equal(displayRouteId('14 121 212'), '14 121 212');      // 已分组的再分组要幂等
});
gate('S-08b 前导零必须保住（走数值最容易丢的东西）', () => {
  assert.equal(displayRouteId(formatRouteId(1, 1)), '1 000 001');
  assert.equal(displayRouteId(formatRouteId(42, 7)), '42 000 007');
  assert.equal(displayRouteId(formatRouteId(999999, 123456)), '999999 123 456');
  // 用户位永远占 6 位数字 + 一个内部空格 ⇒ 显示串固定 2 个空格，第一个空格即 n+6 分界
  for (const user of [1, 99, 999, 12345, 999998]) {
    const shown = displayRouteId(formatRouteId(7, user));
    assert.equal((shown.match(/ /g) || []).length, 2, `分组空格数不对：${shown}`);
    assert.equal(shown.split(' ')[1].length + shown.split(' ')[2].length, USER_DIGITS,
      `用户位没补齐到 ${USER_DIGITS} 位：${shown}`);
  }
});
gate('S-08c 显示串粘回登录框必须解析回同一个号（可逆性）', () => {
  for (const server of [1, 7, 14, 99, 999999]) {
    for (const user of [1, 42, 111111, 500000, 999998]) {
      const code = formatRouteId(server, user);
      const shown = displayRouteId(code);
      const back = parseRouteId(shown);
      assert.deepEqual(back, { server, user, digits: code }, `往返断了：${code} → "${shown}" → ${JSON.stringify(back)}`);
    }
  }
  assert.equal(displayRouteId('588459'), null);                  // 旧 6 位码不可显示，也不该被显示成合法的
  assert.equal(displayRouteId('1000000'), null);                 // 保留用户位
});

/* ── S-09 实例路由：老 6 位码必须仍可投递 ────────────────────────── */
// 这一组是建构 112 补的。K04a 初版直接用 shardIdFor，6 位码解析不出服务器号 ⇒ null ⇒ 现网
// 每个账号的 /ws 变 400、加好友变 502。规则上说「6 位码不是路由号」没错，但**线上发的就是它**，
// 于是「按新规则拒绝」与「把服务打死」是同一个动作。
gate('S-09 集群码按台分片，老 6 位码回 global', () => {
  assert.equal(routingInstanceFor('14121212'), 'user-14');
  assert.equal(routingInstanceFor(formatRouteId(2, 111112)), 'user-2');
  assert.equal(routingInstanceFor('588459'), LEGACY_INSTANCE);
  assert.equal(routingInstanceFor('111 111'), LEGACY_INSTANCE);        // 带显示空格也要认
  assert.equal(routingInstanceFor('000000'), LEGACY_INSTANCE);          // 旧生成器没有保留位概念
  assert.equal(routingInstanceFor('999999'), LEGACY_INSTANCE);
});
gate('S-09b 真正畸形的输入仍然不可路由（镜像用例，防「一律放行」假绿）', () => {
  for (const bad of ['', '  ', 'abc', '12345', '1234567890123', '0123456', '1000000', '1999999',
    '1e5', '１２３４５６', '58 84 5x', null, undefined, {}, []]) {
    assert.equal(routingInstanceFor(bad), null, `畸形输入被判可路由：${JSON.stringify(bad)}`);
  }
});
gate('S-09c 保留用户位只约束集群码，不得波及老码', () => {
  assert.equal(routingInstanceFor('1000000'), null);                   // 1 台 + 000000，保留
  assert.equal(routingInstanceFor('1999999'), null);                   // 1 台 + 999999，保留
  assert.equal(routingInstanceFor('000000'), LEGACY_INSTANCE);
  assert.equal(routingInstanceFor('999999'), LEGACY_INSTANCE);
  assert.equal(shardIdFor('000000'), null, 'shardIdFor 的严格语义被放宽了——它不该管老码');
});
gate('S-09d 同一账号的连接与投递算出同一实例，不同台不得同实例', () => {
  for (const code of ['588459', '111 111', '000123', '14121212', '14121212']) {
    assert.equal(routingInstanceFor(code), routingInstanceFor(String(code)), `不稳定：${code}`);
  }
  assert.notEqual(routingInstanceFor('14121212'), routingInstanceFor('15121212'), '不同台落到同一实例');
});

const failed = gates.filter(item => !item.ok);
console.log(`\n汇总：${gates.length - failed.length}/${gates.length} 通过`
  + `｜夹具=9 个 rank（含 1/14/999999）｜覆盖=用户原始例子,多rank往返,随机往返,拒绝集19项,接受集7项,`
  + `容量非编解码职责,精度安全,分片稳定性,昵称桶分布,显示分组形状/前导零/可逆往返,`
  + `老码仍可路由,畸形仍拒绝,保留位只约束集群码,连接与投递同实例`);
if (failed.length) { console.log('失败项：' + failed.map(i => i.name).join(' · ')); process.exitCode = 1; }
else console.log('PASS');
