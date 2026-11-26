// 变异检查：逐条撤掉服务端加固与路由号编解码的修复，确认对应门禁真的会红。
// 跑完自动还原并逐字节校验。
//
// 为什么要常驻：本轮写完 shard.js 的门禁后，它 10/10 全绿——但其中一条自检用例本身是错的
// （拿服务器号去调 shardOf，得到一串 null）。全绿不代表在验东西。只有把实现改坏、看它是否
// 转红，才知道每条断言真的挂着东西。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const files = {
  dos: 'server/src/dos.js',
  worker: 'server/src/worker.js',
  shard: 'server/src/shard.js',
  admin: 'server/src/admin-do.js',
  nick: 'server/src/nick-index-do.js',
  alias: 'server/src/alias-do.js',
  auth: 'server/src/auth.js'
};
const gates = {
  hardening: 'scripts/test-server-hardening.mjs',
  shard: 'scripts/test-shard.mjs',
  cluster: 'scripts/test-cluster-admin.mjs',
  routing: 'scripts/test-shard-routing.mjs',
  lock: 'scripts/test-nick-index.mjs',
  capacity: 'scripts/test-user-sharding.mjs',
  alias: 'scripts/test-renumber.mjs',
  searchVerify: 'scripts/test-search-verify.mjs',
  adminApi: 'scripts/test-admin-api.mjs',
  credAuth: 'scripts/test-credential-auth.mjs',
  sessionAuth: 'scripts/test-session-auth.mjs',
  relayForward: 'scripts/test-relay-forward.mjs'
};
const backups = {};
for (const rel of Object.values(files)) backups[rel] = fs.readFileSync(path.join(root, rel), 'utf8');

// Windows 上写源码可能被杀软/索引器瞬时锁住（实测 errno -4094 UNKNOWN）。这里不能只试一次：
// 写失败一次就等于把变异体留在真实源码里，而下一轮看到的现象会被读成「实现有 bug」。
function writeVerified(rel, text) {
  const target = path.join(root, rel);
  const waiter = new Int32Array(new SharedArrayBuffer(4));
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      fs.writeFileSync(target, text);
      if (fs.readFileSync(target, 'utf8') === text) return null;
      lastError = new Error('写后校验不一致');
    } catch (error) {
      lastError = error;
    }
    Atomics.wait(waiter, 0, 0, 120);                        // 同步等待，退出处理器里也能用
  }
  return lastError;
}
const restoreFailures = [];
// alreadyExiting 为真时不能再调 process.exit()（exit 处理器里无效），只能把退出码改红。
function restore(alreadyExiting = false) {
  restoreFailures.length = 0;
  for (const [rel, text] of Object.entries(backups)) {
    const failure = writeVerified(rel, text);
    if (failure) restoreFailures.push(`${rel}：${String(failure.message || failure)}`);
  }
  if (restoreFailures.length) {
    // 还原失败必须吵：安静地继续跑，等于用被污染的源码去判定门禁真假。
    const message = '变异检查无法还原源码，立即停止。请手工核对并还原这些文件：\n  '
      + restoreFailures.join('\n  ') + '\n参考命令：git diff -- ' + Object.values(files).join(' ');
    if (alreadyExiting) { console.error(message); process.exitCode = 1; return; }
    console.error(message);
    process.exit(1);
  }
}
// 本检查会把突变写进真实源码。上一轮就是被 `| head` 掐断（SIGPIPE 杀掉生产者）而**没走到还原**，
// 于是 'user-global' 这个变异体在源码里躺了一整轮，把干净态和三条用例一起污染成看起来像实现错。
// 所以：任何退出路径都必须还原，且开工前先证明树是干净的。
process.on('exit', () => restore(true));
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => {
    restore(true);
    console.log(`\n收到 ${signal}，源码已还原。本检查不要接管道头的命令跑（`+ 'node x.mjs > log.json' + '）。');
    process.exit(1);
  });
}
// 工作树在这台机器上是 CRLF（core.autocrlf=true；一次 rebase/checkout 就会把文件重写成 CRLF），
// 而锚点是用 LF 写的。只按一种行尾匹配的话，**所有跨行锚点会集体落空**，现象与
// 「上一轮残留了变异体」完全一样（本轮就差点又把它误读成实现有 bug）。所以两种行尾都认。
function needleIn(text, needle) {
  if (text.includes(needle)) return needle;
  const other = needle.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
  return text.includes(other) ? other : null;
}
function alignEndings(needle, replacement) {
  return needle.includes('\r\n') ? replacement.replace(/\r?\n/g, '\r\n') : replacement;
}
function mutate(file, from, to) {
  const target = path.join(root, files[file]);
  const text = fs.readFileSync(target, 'utf8');
  const needle = needleIn(text, from);
  if (needle === null) throw new Error(`变异锚点未命中：${file} :: ${from.slice(0, 60)}`);
  const failure = writeVerified(files[file], text.replace(needle, alignEndings(needle, to)));
  if (failure) throw new Error(`变异写入失败：${files[file]} :: ${String(failure.message || failure)}`);
}
function runGate(key) {
  try {
    const out = execFileSync(process.execPath, [gates[key]], { cwd: root, encoding: 'utf8' });
    return { code: 0, failed: (out.match(/失败项：(.+)/) || [, ''])[1], raw: out };
  } catch (error) {
    const out = String(error.stdout || '') + String(error.stderr || '');
    return { code: error.status ?? 1, failed: (out.match(/失败项：(.+)/) || [, '(未输出失败项)'])[1], raw: out };
  }
}

// expectGate：本次变异必须让**这套**门禁转红；expectNamed：失败项里必须出现这些门禁名。
const mutations = [
  { label: 'RegistryDO 管理路由守卫', gate: 'hardening', file: 'dos', expectNamed: ['G-01a'],
    from: "    const guard = internalAdminGuard(request, this.env, sub, '/registry');\n    if (guard) return guard;", to: '' },
  { label: 'Worker 公共分发封堵', gate: 'hardening', file: 'worker', expectNamed: ['G-01b'],
    from: "    if (/\\/(reset|prune)$/.test(path)) {", to: "    if (false) {" },
  { label: '昵称索引改回首页扫描', gate: 'hardening', file: 'dos', expectNamed: ['G-02'],
    from: '    const codes = await this.readNickCodes(nick);\n    const found = [];',
    to: "    const codes = [...(await this.state.storage.list({ prefix: 'user:' })).values()].filter(u => u && nickKey(u.nick) === nickKey(nick)).map(u => u.code);\n    const found = [];" },
  { label: 'prune 退回单页遍历', gate: 'hardening', file: 'dos', expectNamed: ['G-03'],
    from: "    const entries = await listAll(this.state.storage, 'user:');\n    const targets = [];",
    to: "    const entries = [...(await this.state.storage.list({ prefix: 'user:' })).entries()];\n    const targets = [];" },
  { label: '连接无条件顶替', gate: 'hardening', file: 'dos', expectNamed: ['G-04'],
    from: '        if (this.isLive(previous)) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);',
    to: '        if (this.isLive(previous) && false) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);' },
  { label: '路由号退回非 CSPRNG', gate: 'hardening', file: 'dos', expectNamed: ['G-06'],
    from: '    crypto.getRandomValues(bytes);',
    to: '  bytes[0] = (Math.random() * 256) | 0; bytes[1] = (Math.random() * 256) | 0; bytes[2] = (Math.random() * 256) | 0; // eslint-disable-line' },

  { label: 'shard：不再保留 000000/999999 用户位', gate: 'shard', file: 'shard', expectNamed: ['S-04a'],
    from: '  if (RESERVED_USER_SLOTS.includes(user)) return null;            // 000000 / 999999 保留', to: '' },
  { label: 'shard：允许服务器号前导零/为 0', gate: 'shard', file: 'shard', expectNamed: ['S-04a'],
    from: "  if (digits[0] === '0') return null;", to: '' },
  { label: 'shard：允许 6 位码（服务器号为空）', gate: 'shard', file: 'shard', expectNamed: ['S-04a'],
    from: '  if (digits.length < MIN_TOTAL_DIGITS) return null;', to: '' },
  { label: 'shard：移除长度护栏（精度安全的实际防线）', gate: 'shard', file: 'shard', expectNamed: ['S-05'],
    from: '  if (digits.length > MAX_TOTAL_DIGITS) return null;', to: '' },
  {
    // 已知的**等价变异体**，不是门禁缺口：12 位数字远小于 Number.MAX_SAFE_INTEGER，
    // 数值拆分与字符串拆分在此长度范围内结果完全相同，所以任何断言都区分不了它们。
    // 列在这里是为了留下记录——若哪天有人放宽 MAX_TOTAL_DIGITS 越过安全整数，这条就会
    // 变成真实差异，届时必须补上能区分的用例。
    label: 'shard：改回 Number 拆分（等价变异体，预期不变红）',
    gate: 'shard', file: 'shard', expectNamed: [], equivalent: true,
    from: '  const head = digits.slice(0, -USER_DIGITS);                     // 服务器号\n  const tail = digits.slice(-USER_DIGITS);                        // 用户位\n  const user = Number(tail);',
    to: '  const value = Number(digits);\n  const user = value % USER_MODULUS;\n  const head = String((value - user) / USER_MODULUS);'
  },
  { label: 'shard：昵称哈希退回「只取低字节」', gate: 'shard', file: 'shard', expectNamed: ['S-07'],
    from: '  const bytes = new TextEncoder().encode(text);',
    to: '  const bytes = [...text].map(ch => ch.charCodeAt(0) & 0xff);' },
  { label: 'shard：显示分组丢掉前导零补齐', gate: 'shard', file: 'shard', expectNamed: ['S-08b'],
    from: "  const tail = String(parsed.user).padStart(USER_DIGITS, '0');",
    to: '  const tail = String(parsed.user);' },
  { label: 'shard：把 100 人上限误写进编解码', gate: 'shard', file: 'shard', expectNamed: ['S-04c'],
    from: '  if (RESERVED_USER_SLOTS.includes(user)) return null;            // 000000 / 999999 保留',
    to: '  if (RESERVED_USER_SLOTS.includes(user) || user > 100) return null;' },

  { label: 'cluster：去掉管理面令牌守卫', gate: 'cluster', file: 'admin', expectNamed: ['A-01a'],
    from: '    const guard = requireInternalAdmin(request, this.env, sub, \'/admin\');\n    if (guard) return guard;', to: '' },
  { label: 'cluster：allocate 不看 sealed/full，回头指向不可用的台', gate: 'cluster', file: 'admin', expectNamed: ['A-03'],
    from: "    const active = list.filter(item => item.status === 'active');",
    to: '    const active = list;' },
  { label: 'cluster：允许复用被封台号', gate: 'cluster', file: 'admin', expectNamed: ['A-03b'],
    from: "      .filter(value => value && Number.isInteger(value.rank))",
    to: "      .filter(value => value && Number.isInteger(value.rank) && value.status !== 'sealed')" },
  { label: 'cluster：注册锁定不生效', gate: 'cluster', file: 'admin', expectNamed: ['A-04a'],
    from: "    if (await this.state.storage.get('cluster:locked') === true) return j({ ok: false, error: 'registration locked' }, 423);", to: '' },
  { label: 'cluster：每日配额跨日不重置', gate: 'cluster', file: 'admin', expectNamed: ['A-04b'],
    from: "    const used = storedDay === today ? (await this.state.storage.get('quota:used')) || 0 : 0;",
    to: "    const used = (await this.state.storage.get('quota:used')) || 0;" },
  { label: 'cluster：未设配额当成 0，一台都进不来', gate: 'cluster', file: 'admin', expectNamed: ['A-04c'],
    from: "    if (!Number.isInteger(daily)) return { daily: null, used: 0, remaining: null };",
    to: '    if (!Number.isInteger(daily)) return { daily: 0, used: 0, remaining: 0 };' },
  { label: 'cluster：状态响应里带上 credentialCode', gate: 'cluster', file: 'admin', expectNamed: ['A-05'],
    from: "        rank, status, createdAt, sealedAt: sealedAt || null, fullAt: fullAt || null",
    to: "        rank, status, createdAt, sealedAt: sealedAt || null, fullAt: fullAt || null, credentialCode: 'CFW7-3K9M-2QX4'" },
  { label: 'cluster：接受超出路由号位宽的台号', gate: 'cluster', file: 'admin', expectNamed: ['A-06'],
    from: '    if (next > MAX_SERVER_NUMBER) return j({ ok: false, error: \'rank exceeds the current route-id width\', rank: next, max: MAX_SERVER_NUMBER }, 409);', to: '' },
  { label: 'cluster：写侧管理端点从公共分发外溢', gate: 'cluster', file: 'worker', expectNamed: ['A-07b'],
    from: "    if (path.split('/')[1] !== 'registry') {", to: '    if (false) {' },
  { label: 'cluster：缺绑定时崩溃而不是 503', gate: 'cluster', file: 'worker', expectNamed: ['A-07c'],
    from: "      if (!env.ADMIN) return json({ ok: false, error: 'AdminDO is not bound in this deployment' }, 503);", to: '' },
  { label: 'routing：/ws 退回单一 global 实例', gate: 'routing', file: 'worker', expectNamed: ['R-01b'],
    from: '    const id = routingInstanceFor(target.code);', to: "    const id = 'user-global';" },
  { label: 'routing：/send 退回单一 global 实例', gate: 'routing', file: 'worker', expectNamed: ['R-01'],
    from: '  const id = routingInstanceFor(target.code);', to: "  const id = 'user-global';" },
  { label: 'routing：/send 按 from 而非 to 路由', gate: 'routing', file: 'worker', expectNamed: ['R-01'],
    from: '  const id = routingInstanceFor(target.code);', to: '  const id = routingInstanceFor(JSON.parse(raw).from);' },
  {
    // 最阴险的一种：读过 body 算完分片键后，把**原始 request** 转发出去，
    // 流已耗尽 → DO 收到空 body。线上表现为「send 全部静默失败」，却没有任何异常抛出。
    label: 'routing：转发原始 request 而非重建体（body 已被读空）', gate: 'routing', file: 'worker', expectNamed: ['R-02'],
    from: 'return ns.get(ns.idFromName(withBody.id)).fetch(withBody.request);',
    to: 'return ns.get(ns.idFromName(withBody.id)).fetch(request);'
  },
  { label: 'routing：notify-add 按发起方码定位分片（改坏真实路由决策）', gate: 'routing', file: 'worker', expectNamed: ['R-04'],
    from: '      const targetShard = routingInstanceFor(target.code);', to: '      const targetShard = routingInstanceFor(body.fromCode);' },
  { label: 'routing：/admin/reset 不清注册表（分片上的账号留着却报成功）', gate: 'routing', file: 'worker', expectNamed: ['R-05b'],
    from: "        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/reset', { method: 'POST', headers: internal })) });",
    to: '        // 漏掉注册表' },
  { label: 'routing：/admin/prune 不清注册表', gate: 'routing', file: 'worker', expectNamed: ['R-05'],
    from: "        targets.push({ kind: 'registry', promise: env.REGISTRY.get(env.REGISTRY.idFromName(name)).fetch(new Request('https://internal/registry/prune', { method: 'POST', headers, body: payload })) });",
    to: '        // 漏掉注册表' },
  { label: 'routing：成员表不可用仍声称权威枚举（reset 回执）', gate: 'routing', file: 'worker', expectNamed: ['R-05f'],
    from: "        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',\n        results: outcome",
    to: '        instances: router.names, ranksSource: router.source, authoritativeRanks: true,\n        results: outcome' },
  { label: 'routing：prune 回执谎称权威枚举', gate: 'routing', file: 'worker', expectNamed: ['R-05c'],
    from: "        instances: router.names, ranksSource: router.source, authoritativeRanks: router.source === 'admin',\n        results: detail.map",
    to: "        instances: router.names, ranksSource: router.source, authoritativeRanks: true,\n        results: detail.map" },
  { label: 'routing：成员表空时退回「一台都没有」而不是老 global', gate: 'routing', file: 'worker', expectNamed: ['R-05d'],
    from: "  const legacy = [LEGACY_INSTANCE];", to: "  const legacy = [];" },
  // 建构 112 的那次事故本身：老 6 位码的导流被删掉，等于把现网全部账号的连接打成 400。
  { label: 'routing：删掉老码导流（K04a 初版的真实故障）', gate: 'routing', file: 'shard', expectNamed: ['R-08'],
    from: '  const digits = normalize(input);\n  if (digits === null || digits.length !== USER_DIGITS) return null;\n  return LEGACY_INSTANCE;', to: '  return null;' },
  { label: 'routing：老码导流指向一个不存在的实例名', gate: 'routing', file: 'shard', expectNamed: ['R-08'],
    from: "export const LEGACY_INSTANCE = 'global';", to: "export const LEGACY_INSTANCE = 'legacy-global';" },
  { label: 'routing：老码长度判定放宽成「剩下的一切都算老码」', gate: 'shard', file: 'shard', expectNamed: ['S-09b'],
    from: '  if (digits === null || digits.length !== USER_DIGITS) return null;', to: '  if (digits === null) return null;' },

  // ── 昵称唯一性锁（G4-K05）────────────────────────────────────────
  { label: 'lock：claim 把别人的条目也当成可以占（幂等分支吞掉所有持有者）', gate: 'lock', file: 'nick', expectNamed: ['N-04'],
    from: '    if (existing.routeId === checked.routeId) {', to: '    if (true) {' },
  { label: 'lock：commit 不校验是不是持有者', gate: 'lock', file: 'nick', expectNamed: ['N-04'],
    from: "    if (existing.routeId !== checked.routeId) return j({ ok: false, error: 'not the lease holder', state: existing.state }, 409);", to: '' },
  { label: 'lock：release 允许别人解掉正在持有的租约', gate: 'lock', file: 'nick', expectNamed: ['N-04'],
    from: "    if (existing.routeId !== checked.routeId) {\n      return j({ ok: false, error: 'not the lease holder', holderState: existing.state }, 409);",
    to: "    if (false) {\n      return j({ ok: false, error: 'not the lease holder', holderState: existing.state }, 409);" },
  { label: 'lock：adopt 可以覆盖别人的条目（绕过回查与 CAS）', gate: 'lock', file: 'nick', expectNamed: ['N-04'],
    from: "    if (existing && existing.routeId !== checked.routeId) {\n      return j({ ok: false, error: 'entry belongs to another holder, use preempt', state: existing.state }, 409);",
    to: "    if (false) {\n      return j({ ok: false, error: 'entry belongs to another holder, use preempt', state: existing.state }, 409);" },
  { label: 'lock：preempt 丢掉 CAS（观察值不再比对）', gate: 'lock', file: 'nick', expectNamed: ['N-05'],
    from: '    if (existing.routeId !== observedId || existing.state !== observedState) {', to: '    if (false) {' },
  { label: 'lock：租约一律算「还活着」（commit 丢失后无法自愈，原主被自己的僵尸租约绊住）', gate: 'lock', file: 'nick', expectNamed: ['N-03'],
    from: '    return entry.state === \'leased\' && Number(entry.leaseExpiresAt) > now;', to: '    return entry.state === \'leased\';' },
  { label: 'lock：分片守卫取消（条目可以写进任意桶）', gate: 'lock', file: 'nick', expectNamed: ['N-09'],
    from: '    if (expected === null || String(expected) !== String(bucket)) {', to: '    if (expected === null) {' },
  { label: 'lock：整个 DO 免内部令牌', gate: 'lock', file: 'nick', expectNamed: ['N-10'],
    from: "    const guard = requireInternalAdmin(request, this.env, sub, '/nick');", to: '    const guard = null;' },
  { label: 'lock：搜索能看见未提交的 leased 名字', gate: 'lock', file: 'nick', expectNamed: ['N-01'],
    from: "    if (!existing || existing.state !== 'bound') return j({ ok: true, found: false, routeId: null, fp: null });",
    to: "    if (!existing) return j({ ok: true, found: false, routeId: null, fp: null });" },
  { label: 'lock：绑定缺失时编排静默放行（只撤 nickShardCall 那层）', gate: 'lock', file: 'worker', expectNamed: [], equivalent: true,
    from: "  if (!env.NICKINDEX) return { status: 503, body: { ok: false, error: 'nick index is not bound' }, id: null };",
    to: "  if (!env.NICKINDEX) return { status: 200, body: { ok: true, found: false }, id: null };" },
  // 上面那条撤掉的是**第二层**守卫，bootstrapWithLock 开头还有一层同条件的 fail-closed，
  // 所以撤一层照样 503——这是分层防御的等价变异，登记而不删。真正要证明的是：两层全撤时门禁会红。
  { label: 'lock：两层 fail-closed 全撤（唯一性检查被整体跳过）', gate: 'lock', file: 'worker', expectNamed: ['N-00'],
    changes: [
      { file: 'worker', from: "  if (!env.NICKINDEX) return { status: 503, body: { ok: false, error: 'nick index is not bound' }, id: null };",
        to: "  if (!env.NICKINDEX) return { status: 200, body: { ok: true, found: false }, id: null };" },
      { file: 'worker', from: "  if (!env.NICKINDEX) return json({ ok: false, error: 'nickname lock is not bound' }, 503);", to: '' }
    ] },
  { label: 'lock：老索引不再首触迁移（K05 之前注册的名字脱离锁保护）', gate: 'lock', file: 'worker', expectNamed: ['N-08'],
    from: '    if (owner.body.found) {', to: '    if (false && owner.body.found) {' },
  { label: 'lock：本人给自己已持有的名字重自举被误拒', gate: 'lock', file: 'worker', expectNamed: ['N-06', 'N-07'],
    from: "      if (owner.body.code !== code) return json({ ok: false, error: 'nick already in use' }, 409);",
    to: "      return json({ ok: false, error: 'nick already in use' }, 409);" },
  { label: 'lock：注册表失败后不释放租约（留下占住名字的僵尸锁）', gate: 'lock', file: 'worker', expectNamed: ['N-13'],
    from: "    await nickShardCall(env, nick, '/release', { nick, routeId: code });", to: '    await Promise.resolve();' },
  { label: 'lock：改名后不释放旧名字', gate: 'lock', file: 'worker', expectNamed: ['N-06'],
    from: '    if (priorNick && nickKey(priorNick) !== nickKey(nick)) await releaseNickLock(env, priorNick, code);',
    to: '    if (false) await releaseNickLock(env, priorNick, code);' },
  { label: 'lock：取消自举后不释放锁名（与账号侧口径分叉）', gate: 'lock', file: 'worker', expectNamed: ['N-07'],
    from: '    await releaseNickLock(env, account.body.nick, code);', to: '    await Promise.resolve();' },
  { label: 'lock：编排前不设边缘限流（一个请求换来数次内部调用）', gate: 'lock', file: 'worker', expectNamed: ['N-14'],
    from: "  const guarded = edgeGuard(request, 'bootstrap', [`nick:${nickKey(nick)}|bootstrap`, `id:${code}|bootstrap`]);\n  if (guarded) return guarded;", to: '' },
  { label: 'lock：回查口 /registry/account 免令牌（按号码批量扒他人昵称与 fp）', gate: 'lock', file: 'dos', expectNamed: ['N-11'],
    from: "      if (sub === '/account' && request.method === 'GET') {\n        const internal = requireInternalAdmin(request, this.env, sub, '/registry');",
    to: "      if (sub === '/account' && request.method === 'GET') {\n        const internal = null;" },
  { label: 'lock：回查口 /registry/nick-owner 免令牌（按昵称探测他人是否存在）', gate: 'lock', file: 'dos', expectNamed: ['N-11'],
    from: "      if (sub === '/nick-owner' && request.method === 'GET') {\n        const internal = requireInternalAdmin(request, this.env, sub, '/registry');",
    to: "      if (sub === '/nick-owner' && request.method === 'GET') {\n        const internal = null;" },

  // ── 账号存储按台分片与容量（G4-K04b）──────────────────────────
  { label: 'capacity：建号临界区退化为并发起跑（超卖）', gate: 'capacity', file: 'dos', expectNamed: ['U-02'],
    from: '    const run = this.creationChain.then(fn, fn);', to: '    const run = Promise.resolve().then(fn, fn);' },
  { label: 'capacity：不再判容量上限', gate: 'capacity', file: 'dos', expectNamed: ['U-01'],
    from: '      if (used >= MAX_ACCOUNTS_PER_SERVER) {\n        return j({ ok: false, reason: \'server-full\', error: \'server at capacity\', rank, limit: MAX_ACCOUNTS_PER_SERVER, used }, 507);\n      }\n      const code = await this.genCode();\n      const issued = generateCredentialCode();',
    to: '      if (false) {\n        return j({ ok: false, reason: \'server-full\', error: \'server at capacity\', rank, limit: MAX_ACCOUNTS_PER_SERVER, used }, 507);\n      }\n      const code = await this.genCode();\n      const issued = generateCredentialCode();' },
  { label: 'capacity：计数键丢失时当成 0（住满的机器重新开门）', gate: 'capacity', file: 'dos', expectNamed: ['U-06'],
    from: "    const stored = await this.state.storage.get(COUNT_KEY);\n    if (Number.isInteger(stored) && stored >= 0) return stored;\n    const entries = await listAll(this.state.storage, 'user:');\n    return entries.length;",
    to: '    const stored = await this.state.storage.get(COUNT_KEY);\n    return Number.isInteger(stored) && stored >= 0 ? stored : 0;' },
  { label: 'capacity：清退后不重算计数（空位永远用不上）', gate: 'capacity', file: 'dos', expectNamed: ['U-07'],
    from: "      ? (await listAll(this.state.storage, 'user:')).length", to: '      ? 0' },
  { label: 'capacity：旧实例仍可发放新路由号', gate: 'hardening', file: 'dos', expectNamed: ['G-05'],
    from: "    if (rank === null) throw new Error('legacy registry instance must not mint new route ids');", to: '    if (false) throw new Error();' },
  { label: 'capacity：用户位退化成长度 100 的小范围连号', gate: 'capacity', file: 'dos', expectNamed: ['U-03'],
    from: '      const slot = raw % USER_MODULUS;', to: '      const slot = raw % 100;' },
  // 撤掉「铸出的号必须回指本台」这条内部自检压不红任何用例：外部断言已经覆盖同一性质
  // （U-01/U-03/U-09 都在断 routingInstanceFor(code)）。按等价变异体登记而不删条目。
  { label: 'capacity：去掉「铸出的号必须回指本台」的内部自检', gate: 'capacity', file: 'dos', expectNamed: [], equivalent: true,
    from: "      if (routingInstanceFor(code) !== `user-${rank}`) throw new Error('minted route id does not route back to this server');", to: '' },
  { label: 'capacity：候选不轮转（永远给最小 active 台）', gate: 'cluster', file: 'admin', expectNamed: ['A-03c'],
    from: '      const index = Number.isInteger(cursor) && cursor >= 0 ? cursor % active.length : 0;', to: '      const index = 0;' },
  { label: 'capacity：report-full 不改状态', gate: 'cluster', file: 'admin', expectNamed: ['A-03d'],
    from: "    await this.state.storage.put(key, { ...member, status: 'full', fullAt: Date.now() });", to: '    await Promise.resolve();' },
  { label: 'capacity：Worker 收到满台不再换台（把 507 直接交回客户端）', gate: 'capacity', file: 'worker', expectNamed: ['U-05'],
    from: "    if (!(parsed && parsed.reason === 'server-full')) {", to: '    if (true) {' },
  { label: 'capacity：新注册不经 AdminDO 直接投旧实例', gate: 'hardening', file: 'worker', expectNamed: ['G-01b'],
    from: '      return identityNewAccount(request, env, raw);', to: '      return legacy();' },

  // ── 存量账号换号与旧号投递（G4-K04c）────────────────────────
  { label: 'alias：首次旧码 identity 不再触发换号（存量账号永远留在 global）', gate: 'alias', file: 'worker', expectNamed: ['R-01'],
    from: '  const result = await renumberLegacyAccount(env, oldCode, body.fp);',
    to: '  const result = { code: oldCode };' },
  { label: 'alias：/send 不再查别名目录（旧码投递落回已退役的 global）', gate: 'alias', file: 'worker', expectNamed: ['R-01'],
    from: '  const target = await aliasTarget(env, parsed.to);\n  if (target.expired) return { error: \'recipient-renumbered\', reason: \'recipient-renumbered\', status: 410, previousCode: parsed.to };',
    to: '  const target = { code: parsed.to };\n  if (false) return { error: \'recipient-renumbered\', reason: \'recipient-renumbered\', status: 410, previousCode: parsed.to };' },
  { label: 'alias：commit 不校验租约持有者（别人铸的号也能把旧码接走）', gate: 'alias', file: 'alias', expectNamed: ['A-00'],
    from: '    if (existing.routeId !== checked.routeId) return j({ ok: false, error: \'not the lease holder\', state: existing.state }, 409);',
    to: '    if (false) return j({ ok: false, error: \'not the lease holder\', state: existing.state }, 409);' },
  { label: 'alias：昵称 rekey 不校验 from（第三方能把别人的名字改到任意新号）', gate: 'alias', file: 'nick', expectNamed: ['R-01'],
    from: "    if (existing.routeId !== from) {\n      return j({ ok: false, error: 'nick is held by another route id', holderState: existing.state }, 409);\n    }",
    to: '' },
  { label: 'alias：leased 时不看旧记录墓碑就直接 commit（旧账号还活着就把别名钉死）', gate: 'alias', file: 'worker', expectNamed: ['R-08'],
    from: '    const hint = account.body && account.body.renumberedTo;\n    if (hint === info.routeId) {',
    to: '    const hint = account.body && account.body.renumberedTo;\n    if (true) {' },
  { label: 'alias：恢复路径跳过 retire/rekey，直接放行到新号（旧记录继续活着）', gate: 'alias', file: 'worker', expectNamed: ['R-08'],
    from: '        const finished = await finishRenumber(env, exported.body.user, info.routeId);',
    to: '        const finished = { ok: true, aliasPending: false };' },
  // ── 搜索按昵称解析 + 加好友寻址契约（G4-K06 / G4-K11）──────────
  { label: 'search：绕过 NickIndexDO 直接查旧 global（分片新账号搜不到）', gate: 'searchVerify', file: 'worker', expectNamed: ['K-01'],
    from: "  if (sub === '/search' && request.method === 'GET') return await handleSearch(request, env);",
    to: "  if (sub === '/search' && request.method === 'GET') return legacy();" },
  { label: 'search：命中死条目时不自愈清理 NickIndexDO', gate: 'searchVerify', file: 'worker', expectNamed: ['K-03'],
    from: '  if (!account.body.exists || nickKey(account.body.nick) !== nickKey(nick)) {\n    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);',
    to: '  if (!account.body.exists || nickKey(account.body.nick) !== nickKey(nick)) {\n    await Promise.resolve();' },
  { label: 'login：集群新账号跳过 NickIndexDO 先打旧 global', gate: 'searchVerify', file: 'worker', expectNamed: ['K-05'],
    from: '  // G4-K06：优先查 NickIndexDO，集群分片上的新账号/已换号账号直达目标台，不必先打 global。\n  if (env.NICKINDEX) {',
    to: '  // G4-K06：优先查 NickIndexDO，集群分片上的新账号/已换号账号直达目标台，不必先打 global。\n  if (false && env.NICKINDEX) {' },
  { label: 'verify：放行裸 fp 试码（不校验 nick 必填）', gate: 'searchVerify', file: 'worker', expectNamed: ['K-06'],
    from: "  if (!nick) return { status: 400, body: { ok: false, error: 'nick required; bare fp or route id is not accepted' } };",
    to: '  if (!nick) return { status: 200, body: { ok: true } };' },
  { label: 'notify-add：取消禁止自己加自己守卫', gate: 'searchVerify', file: 'worker', expectNamed: ['K-07'],
    from: "      if (vj.fp && vj.fp === body.fromFp) return json({ ok: false, error: 'cannot add self' }, 400);",
    to: "      if (false && vj.fp && vj.fp === body.fromFp) return json({ ok: false, error: 'cannot add self' }, 400);" },
  { label: 'verify：命中死条目时不自愈清理 NickIndexDO', gate: 'searchVerify', file: 'worker', expectNamed: ['K-09'],
    from: '  if (upstream.status === 404) {\n    await releaseNickLock(env, nick, resolved.routeId).catch(() => null);\n  }',
    to: '  if (upstream.status === 404) {\n    await Promise.resolve();\n  }' },

  // ── 只读与受控管理面（G4-K07）─────────────────────────────────
  { label: 'adminApi：/registry/admin-accounts 从公共分发外溢', gate: 'adminApi', file: 'worker', expectNamed: ['M-01'],
    from: "    if (/\\/admin-accounts$/.test(path)) {",
    to: '    if (false) {' },
  { label: 'adminApi：RegistryDO /admin-accounts 去掉内部令牌守卫', gate: 'adminApi', file: 'dos', expectNamed: ['M-01'],
    from: "      if (sub === '/admin-accounts' && request.method === 'GET') {\n        const internal = requireInternalAdmin(request, this.env, sub, '/registry');",
    to: "      if (sub === '/admin-accounts' && request.method === 'GET') {\n        const internal = null;" },
  { label: 'adminApi：/admin/server/:rank 响应泄露 passwordHash（违反 §14.9 约束①）', gate: 'adminApi', file: 'dos', expectNamed: ['M-03'],
    from: '        renumberedTo: u.renumberedTo || null\n      });',
    to: '        renumberedTo: u.renumberedTo || null,\n        passwordHash: u.passwordHash || null\n      });' },
  { label: 'adminApi：审计日志落完整来源 IP（违反 §14.9 约束③）', gate: 'adminApi', file: 'worker', expectNamed: ['M-05'],
    from: "async function hashAuditIp(request) {\n  const raw = clientAddress(request);\n  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cfw-audit:' + raw));\n  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16);\n}",
    to: 'async function hashAuditIp(request) {\n  return clientAddress(request);\n}' },
  { label: 'adminApi：审计写入跳过落库', gate: 'adminApi', file: 'worker', expectNamed: ['M-05'],
    from: "    const ipHash = await hashAuditIp(request);\n    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));",
    to: "    return;\n    const ipHash = await hashAuditIp(request);\n    const admin = env.ADMIN.get(env.ADMIN.idFromName('global'));" },

  // ── 身份码凭证与双维冷却锁定（G4-K08）───────────────────────────
  { label: 'credAuth：校验位失效（错字直接放行）', gate: 'credAuth', file: 'auth', expectNamed: ['C-01'],
    from: "  if (expected !== check) return { ok: false, reason: 'checksum' };",
    to: "  if (false && expected !== check) return { ok: false, reason: 'checksum' };" },
  { label: 'credAuth：边缘跳过身份码校验位（错字穿透到 DO）', gate: 'credAuth', file: 'worker', expectNamed: ['C-03'],
    from: "  if (hasCred) {\n    const checked = validateCredentialCode(body.credentialCode);\n    if (!checked.ok) return json({ ok: false, error: 'invalid credential code', reason: checked.reason }, 400);\n  }",
    to: '  if (false && hasCred) {}' },
  { label: 'credAuth：去掉连续失败冷却锁定检查', gate: 'credAuth', file: 'worker', expectNamed: ['C-04'],
    from: "  const cooldown = checkAuthCooldown(authFailureBuckets, [failIpKey, failNickKey]);\n  if (cooldown.blocked) return rateLimited('/login', cooldown.retryAfter);",
    to: '  const cooldown = { blocked: false, retryAfter: 0 };' },
  { label: 'credAuth：登录成功把 IP 失败计数也清零（攻击者可借小号重置 IP 锁定）', gate: 'credAuth', file: 'worker', expectNamed: ['C-04'],
    from: '      clearAuthFailures(authFailureBuckets, [failNickKey]);',
    to: '      clearAuthFailures(authFailureBuckets, [failIpKey, failNickKey]);' },
  { label: 'credAuth：把明文 12 位身份码凭证存进账号记录', gate: 'credAuth', file: 'dos', expectNamed: ['C-02'],
    from: '        credSalt, credHash,',
    to: '        credSalt, credHash, credentialCode: issued.normalized,' },

  // ── X25519 密钥持有证明与无状态 Session Token（G4-K09）───────────
  { label: 'sessionAuth：挑战消费后不删除（允许重放攻击）', gate: 'sessionAuth', file: 'dos', expectNamed: ['X-02'],
    from: '    if (challenge) this.authChallenges.delete(cid);',
    to: '    if (false && challenge) this.authChallenges.delete(cid);' },
  { label: 'sessionAuth：跳过 X25519 proof 校验（陌生私钥也能拿 Token）', gate: 'sessionAuth', file: 'dos', expectNamed: ['X-02'],
    from: "    if (!verifyAuthProofConstantTime(providedProof, expected)) {\n      return j({ ok: false, error: 'invalid key possession proof' }, 403);\n    }",
    to: '    if (false) {}' },
  { label: 'sessionAuth：Token 验签跳过 HMAC 比对（篡改 Token 也能通过）', gate: 'sessionAuth', file: 'auth', expectNamed: ['X-03'],
    from: "  if (!timingSafeEqualStr(parts[2], expectedSig)) return { ok: false, reason: 'signature' };",
    to: "  if (false && !timingSafeEqualStr(parts[2], expectedSig)) return { ok: false, reason: 'signature' };" },
  { label: 'sessionAuth：Token 不校验过期时间', gate: 'sessionAuth', file: 'auth', expectNamed: ['X-03'],
    from: "  if (payload.exp <= now) return { ok: false, reason: 'expired' };",
    to: "  if (false && payload.exp <= now) return { ok: false, reason: 'expired' };" },
  { label: 'sessionAuth：不校验 Token 归属路由号（甲可冒充乙操纵账号）', gate: 'sessionAuth', file: 'worker', expectNamed: ['X-04'],
    from: "  if (expectCode !== null && session.code !== String(expectCode)) {\n    return { error: json({ ok: false, error: 'session does not own this route id' }, 403) };\n  }",
    to: '  if (false) {}' },
  { label: 'sessionAuth：生产环境缺 SESSION_SECRET 静默放行而非 fail-closed 503', gate: 'sessionAuth', file: 'worker', expectNamed: ['X-05'],
    from: "    if (String(env && env.CFW_ENV || 'dev') === 'production') {\n      return { error: json({ ok: false, error: 'session auth secret is not configured' }, 503) };\n    }",
    to: '    if (false) {}' },

  // ── 服务器网络协议留位（G4-K10）─────────────────────────────────
  { label: 'relayForward：hopLimit 不递减（多跳转发可能死循环）', gate: 'relayForward', file: 'dos', expectNamed: ['F-02'],
    from: '        nextHopLimit: hopLimit - 1,',
    to: '        nextHopLimit: hopLimit,' },
  { label: 'relayForward：放行 hopLimit <= 0', gate: 'relayForward', file: 'dos', expectNamed: ['F-01'],
    from: "      if (hopLimit <= 0) return j({ ok: false, error: 'hopLimit exhausted', hopLimit: 0 }, 400);",
    to: '      if (false) {}' },
];

// 开工前置检查：每条变异的锚点都必须在**未突变的源码**里找得到（一条变异有多处时逐处检查）。
// 找不到只有两种可能——上一轮被中断、源码里还留着变异体，或者源码改到了那条实现而用例过期。
// 两种都不该继续跑：继续跑的代价是把「干净态未全绿」误读成实现有 bug。
const editsOf = item => item.changes || [{ file: item.file, from: item.from, to: item.to }];
const anchorMisses = mutations.flatMap(item =>
  editsOf(item).filter(edit => needleIn(backups[files[edit.file]], edit.from) === null)
    .map(edit => ({ label: item.label, file: files[edit.file], anchor: edit.from.slice(0, 70) })));
if (anchorMisses.length) {
  console.log(JSON.stringify({
    ok: false,
    aborted: 'anchor_preflight',
    hint: '源码可能残留上一轮变异体，或锚点已过期。先比对 git 状态把这几个文件还原成基线，再重跑本检查。',
    missing: anchorMisses,
  }, null, 2));
  process.exit(1);
}

const results = [];
for (const item of mutations) {
  restore();
  try {
    // 一条变异可以改多处（changes 数组）。防御常常是分层的：只撤其中一层时另一层仍然兜得住，
    // 那不是门禁空转而是等价变异；要证明这组防御整体可失败，必须有一条把它们**全部**撤掉的变异。
    const edits = item.changes || [{ file: item.file, from: item.from, to: item.to }];
    for (const edit of edits) mutate(edit.file, edit.from, edit.to);
    const outcome = runGate(item.gate);
    const red = outcome.code !== 0;
    results.push({
      label: item.label,
      gate: item.gate,
      equivalent: item.equivalent === true,
      wentRed: red,
      expectedGateFailed: item.expectNamed.length === 0 ? red : item.expectNamed.every(name => outcome.failed.includes(name)),
      failedGates: outcome.failed,
    });
  } catch (error) {
    results.push({ label: item.label, gate: item.gate, error: String(error.message || error) });
  }
}
restore();

let restoredByteIdentical = true;
for (const [rel, text] of Object.entries(backups)) {
  if (fs.readFileSync(path.join(root, rel), 'utf8') !== text) restoredByteIdentical = false;
}
const cleanOutcome = {
  hardening: runGate('hardening').code, shard: runGate('shard').code, cluster: runGate('cluster').code,
  routing: runGate('routing').code, lock: runGate('lock').code, capacity: runGate('capacity').code,
  alias: runGate('alias').code, searchVerify: runGate('searchVerify').code, adminApi: runGate('adminApi').code,
  credAuth: runGate('credAuth').code, sessionAuth: runGate('sessionAuth').code,
  relayForward: runGate('relayForward').code
};
const problems = [];
if (!restoredByteIdentical) problems.push('还原后文件与基线不一致');
if (Object.values(cleanOutcome).some(code => code !== 0)) problems.push('干净态未全绿：' + JSON.stringify(cleanOutcome));
for (const item of results) {
  if (item.error) { problems.push(`变异锚点未命中，该用例等于没跑：${item.label}`); continue; }
  if (item.equivalent) {
    // 等价变异体本就不该被区分出来。若它哪天转红，说明实现差异真的出现了（例如放宽了位宽），
    // 那时必须把它移回常规用例并补上能区分的断言。
    if (item.wentRed) problems.push(`原以为是等价变异体却转红了，说明两者行为已真正分叉，请改用例：${item.label}`);
    continue;
  }
  if (!item.wentRed) problems.push(`撤掉修复后仍全绿（门禁空转）：${item.label}`);
  else if (!item.expectedGateFailed) problems.push(`转红了但失败项不是预期的那条门禁：${item.label} → ${item.failedGates}`);
}

const detectable = results.filter(item => !item.equivalent && !item.error);
console.log(JSON.stringify({
  ok: problems.length === 0,
  restoredByteIdentical,
  detectableTotal: detectable.length,
  detectableWentRed: detectable.filter(item => item.wentRed).length,
  equivalentMutants: results.filter(item => item.equivalent).map(item => item.label),
  problems,
  cases: results,
}, null, 2));
if (problems.length) process.exitCode = 1;
