// chat for world · 术语一致性门禁（G4-K01）
//
// 「身份码」一词曾同时指今天的**路由号**（6→n+6 位公开路由地址）与即将引入的
// **credentialCode**（12 位私密登录凭证）。这个混淆是集群与认证设计反复出错的根源。
// 权威映射见 docs/protocol-schema.md §1.1。
//
// 本门禁只扫**现状文档与代码**；history.md 按项目倒带纪律不改写当时事实，故排除在外，
// 由 protocol-schema §1.1 的「读旧文档的规矩」承担映射。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 现状文件：描述「现在是什么」的文件。history.md 故意不在其中。
const CURRENT_STATE = [
  'readme.md', 'plan.md', 'stage-plan.md', 'agent.md',
  'docs/protocol-schema.md', 'docs/product-scope.md', 'docs/issues.md',
  'docs/rate-limits.md', 'docs/verification-template.md',
  'server/src/dos.js', 'server/src/worker.js', 'server/src/shard.js', 'server/src/admin-do.js',
  'server/src/nick-index-do.js',
  'client/identity.js', 'client/renderer/js/app.js', 'client/renderer/js/net.js',
  'client/renderer/index.html', 'client/joint-test.mjs',
  'mobile/app.js', 'mobile/net.js', 'mobile/README.md',
  'demo.html',
  'scripts/test-server-hardening.mjs', 'scripts/mutation-check-server.mjs', 'scripts/test-shard.mjs',
  'scripts/test-cluster-admin.mjs', 'scripts/test-shard-routing.mjs', 'scripts/test-nick-index.mjs',
  'scripts/test-user-sharding.mjs', 'scripts/lib/server-doubles.mjs',
];

// 术语表自身是定义误称的地方，允许出现「曾同时指两个东西」这类描述。
const SELF_EXEMPT = new Set(['docs/protocol-schema.md']);

// 判定口径是**闭集（fail-closed）**：现状文件里出现「身份码」即算违规，除非该行命中下列
// 凭证语境标记，或带 `术语豁免` 显式标注。
// 为什么默认违规而不是靠「6 位」「588 459」这类线索去抓误称：试过，漏得厉害——
// 「身份码不要求交给好友」「服务器可见昵称、身份码」「对方身份码（路由用）」都不会命中任何
// 数字线索，却全是误称。开放集的启发式只会给人一种已经清理干净的错觉。
// 闭集把「哪些地方还在说旧词」变成一份必须逐条确认的清单，代价是需要维护白名单。
const CREDENTIAL_MARKERS = [
  /credentialCode/, /CFW/, /12\s*位/, /登录凭证/, /昵称\s*\+\s*身份码/,
  /§14\.1/, /双标识/, /私密/, /熵/, /穿梭/, /多云端身份/,
  /身份码格式/, /身份码校验/, /身份码提交/, /身份码由服务器发放/, /保留\s*`?CFW`?/,
  /身份码的?提交入口/, /凭证/,
];
const EXEMPT_MARK = '术语豁免';

const linesOf = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').split(/\r?\n/);

function scan(extraFile = null) {
  const violations = [];
  const targets = extraFile ? [extraFile] : CURRENT_STATE;
  for (const relative of targets) {
    const abs = path.join(root, relative);
    if (!fs.existsSync(abs)) { violations.push({ file: relative, line: 0, reason: '清单里的文件不存在（改名或删走后必须同步本清单）', text: '' }); continue; }
    linesOf(relative).forEach((text, index) => {
      if (!text.includes('身份码')) return;
      if (SELF_EXEMPT.has(relative)) return;
      if (text.includes(EXEMPT_MARK)) return;
      if (CREDENTIAL_MARKERS.some(pattern => pattern.test(text))) return;
      violations.push({ file: relative, line: index + 1, text: text.trim().slice(0, 150) });
    });
  }
  return violations;
}

const found = scan();

// ── 阳性自检：门禁必须能红。分两步——先证「误称能被抓到」，再证「凭证语境不误报」。
// 缺了后一步，「一律放行」也能让前面的检查永远全绿。
const selfChecks = [];
{
  const probe = '__terminology_probe__.md';
  const abs = path.join(root, probe);
  try {
    fs.writeFileSync(abs, '向导第 4 步：领取身份码（6 位数字）\n');
    const red = scan(probe);
    selfChecks.push({ name: '植入一处误称 → 必须报出来', ok: red.some(v => v.file === probe), hits: red.length });
  } finally {
    fs.rmSync(abs, { force: true });
  }
}
{
  const probe = '__terminology_probe2__.md';
  const abs = path.join(root, probe);
  try {
    fs.writeFileSync(abs, '身份码为 12 位分组 CFW7-3K9M-2QX4，是服务器登录凭证；另有 6 位路由号。\n');
    const fp = scan(probe);
    selfChecks.push({ name: '凭证语境（同时提到 12 位与 6 位）→ 不得误报', ok: fp.length === 0, hits: fp.length });
  } finally {
    fs.rmSync(abs, { force: true });
  }
}

const brokenSelfChecks = selfChecks.filter(item => !item.ok);
console.log(JSON.stringify({
  ok: found.length === 0 && brokenSelfChecks.length === 0,
  scannedFiles: CURRENT_STATE.length,
  violations: found,
  violationCount: found.length,
  selfChecks,
  selfCheckFailures: brokenSelfChecks,
}, null, 2));
if (found.length || brokenSelfChecks.length) process.exitCode = 1;
