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
  shard: 'server/src/shard.js'
};
const gates = {
  hardening: 'scripts/test-server-hardening.mjs',
  shard: 'scripts/test-shard.mjs'
};
const backups = {};
for (const rel of Object.values(files)) backups[rel] = fs.readFileSync(path.join(root, rel), 'utf8');

function restore() {
  for (const [rel, text] of Object.entries(backups)) fs.writeFileSync(path.join(root, rel), text);
}
function mutate(file, from, to) {
  const target = path.join(root, files[file]);
  const text = fs.readFileSync(target, 'utf8');
  if (!text.includes(from)) throw new Error(`变异锚点未命中：${file} :: ${from.slice(0, 60)}`);
  fs.writeFileSync(target, text.replace(from, to));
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
    from: "    const entries = await listAll(this.state.storage, 'user:');",
    to: "    const entries = [...(await this.state.storage.list({ prefix: 'user:' })).entries()];" },
  { label: '连接无条件顶替', gate: 'hardening', file: 'dos', expectNamed: ['G-04'],
    from: '        if (this.isLive(previous)) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);',
    to: '        if (this.isLive(previous) && false) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);' },
  { label: '身份码退回非 CSPRNG', gate: 'hardening', file: 'dos', expectNamed: ['G-06'],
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
];

const results = [];
for (const item of mutations) {
  restore();
  try {
    mutate(item.file, item.from, item.to);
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
const cleanOutcome = { hardening: runGate('hardening').code, shard: runGate('shard').code };
const problems = [];
if (!restoredByteIdentical) problems.push('还原后文件与基线不一致');
if (cleanOutcome.hardening !== 0 || cleanOutcome.shard !== 0) problems.push('干净态未全绿，说明文档/代码里已有失败');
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
