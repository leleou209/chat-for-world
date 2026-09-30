// 变异检查：逐条撤掉本轮修复，确认对应门禁真的会红。跑完自动还原并逐文件 cmp 校验。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// scripts/ 的上一级就是仓库根；用 fileURLToPath 而不是 URL.pathname，避免 Windows 下出现 /C:/ 前缀。
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = {
  dos: 'server/src/dos.js',
  worker: 'server/src/worker.js'
};
const backups = {};
for (const [name, rel] of Object.entries(files)) backups[name] = fs.readFileSync(`${root}/${rel}`, 'utf8');

function restore() {
  for (const [name, rel] of Object.entries(files)) fs.writeFileSync(`${root}/${rel}`, backups[name]);
}
function mutate(file, from, to) {
  const path = `${root}/${files[file]}`;
  const text = fs.readFileSync(path, 'utf8');
  if (!text.includes(from)) throw new Error(`变异锚点未命中：${file} :: ${from.slice(0, 60)}`);
  fs.writeFileSync(path, text.replace(from, to));
}
function runGate() {
  try {
    const out = execFileSync(process.execPath, ['scripts/test-server-hardening.mjs'], { cwd: root, encoding: 'utf8' });
    return { code: 0, failed: (out.match(/失败项：(.+)/) || [, ''])[1] };
  } catch (error) {
    const out = String(error.stdout || '') + String(error.stderr || '');
    return { code: error.status ?? 1, failed: (out.match(/失败项：(.+)/) || [, '(未输出失败项)'])[1] };
  }
}

const mutations = [
  ['RegistryDO 管理路由守卫', 'dos',
    "    const guard = internalAdminGuard(request, this.env, sub, '/registry');\n    if (guard) return guard;", ''],
  ['Worker 公共分发封堵', 'worker',
    "    if (/\\/(reset|prune)$/.test(path)) {", "    if (false) {"],
  ['昵称索引改为首页扫描（还原 S-02）', 'dos',
    '    const codes = await this.readNickCodes(nick);\n    const found = [];',
    "    const codes = (await this.state.storage.list({ prefix: 'user:' })).size\n      ? [...(await this.state.storage.list({ prefix: 'user:' })).values()].filter(u => u && nickKey(u.nick) === nickKey(nick)).map(u => u.code)\n      : await this.readNickCodes(nick);\n    const found = [];"],
  ['prune 退回单页遍历（还原 S-02 分页）', 'dos',
    "    const entries = await listAll(this.state.storage, 'user:');", "    const entries = [...(await this.state.storage.list({ prefix: 'user:' })).entries()];"],
  ['连接无条件顶替（还原 S-04 DoS）', 'dos',
    '        if (this.isLive(previous)) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);',
    '        if (this.isLive(previous) && false) {\n          const retryAfter = Math.ceil(WS_STALE_MS / 1000);'],
  ['身份码退回非 CSPRNG（还原 S-03）', 'dos',
    '    crypto.getRandomValues(bytes);', "  bytes[0] = (Math.random() * 256) | 0; bytes[1] = (Math.random() * 256) | 0; bytes[2] = (Math.random() * 256) | 0; // eslint-disable-line"]
];

const results = [];
for (const [label, file, from, to] of mutations) {
  restore();
  try {
    mutate(file, from, to);
    const outcome = runGate();
    results.push({ label, wentRed: outcome.code !== 0, failedGates: outcome.failed });
  } catch (error) {
    results.push({ label, wentRed: null, error: String(error.message || error) });
  }
}
restore();

let same = true;
for (const [name, rel] of Object.entries(files)) {
  if (fs.readFileSync(`${root}/${rel}`, 'utf8') !== backups[name]) same = false;
}

console.log(JSON.stringify({
  restoredByteIdentical: same,
  mutations: results.map(r => ({ ...r, expect: r.wentRed === true ? 'REDA→红（门禁有效）' : (r.wentRed === false ? 'GREEN→绿（门禁空转！）' : 'ANCHOR-MISS') }))
}, null, 2));
