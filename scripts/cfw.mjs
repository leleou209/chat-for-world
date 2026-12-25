#!/usr/bin/env node
// chat for world · Unified Zero-Dependency Developer CLI & Machine Gate
// Requires Node 22+ only (zero npm install needed at repo root).
// Cross-platform: Windows PowerShell + Linux/macOS bash.

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

const E2E_SUITES = [
  'test-step2-and-webapp.mjs',
  'test-group-and-mods-e2e.mjs',
  'test-phase1-mods.mjs',
  'test-mod-platform-and-routing.mjs',
  'test-plugins-e2e.mjs',
  'test-cluster-topology.mjs',
  'test-trust-wall.mjs',
  'test-mux-transport.mjs',
  'test-symmetric-protocol.mjs',
  'test-dev-scaffold-and-ux.mjs',
  'test-version-and-updater.mjs',
  // 核心安全回归（无外网、纯 Node 22+）：认证/管理面/分片/搜索/换号/云盘越权
  'test-session-auth.mjs',
  'test-admin-api.mjs',
  'test-credential-auth.mjs',
  'test-user-sharding.mjs',
  'test-search-verify.mjs',
  'test-renumber.mjs',
  'test-cloud-drive-auth.mjs',
  'test-e2ee-hardening.mjs',
  'test-server-protocol-and-limits.mjs',
  'test-ui-perf-and-envelope.mjs',
  'test-keepalive-and-reconnect.mjs',
  'test-alias-batch-and-base.mjs',
  'test-server-hardening.mjs',
  // Sprint 4：/app 与 /console 安全 & 体验回归（静态断言 + 实时 HTTP 冒烟）
  'test-web-and-console-ux.mjs',
  // Sprint 5：运维与指标回归（可信代理 CIDR / #upstream 解析 / /metrics 鉴权 / DX 脚手架）
  'test-ops-and-metrics.mjs',
  // Sprint 6：桌面 / 移动端 / Android 体验与隐私防线契约
  'test-sprint6-ux-and-privacy.mjs',
  // Sprint 7：跨端本地加密备份 v2 互通与防篡改
  'test-backup-v2.mjs',
  // 空核挂件（CFW_CORE_MODE=shell）、官方评分板（/scoreboard）与加密核准入（HMAC 挑战 / 签名票据）
  'test-shell-and-encrypted-core.mjs',
  // 一服一码（Ed25519 服务器身份验真）、评分板多入口合并与双端死入口治理
  'test-server-identity-and-endpoints.mjs',
  // 混合后量子加密（X25519 + NIST FIPS 203 ML-KEM-768）全栈互操作与鉴权升级
  'test-hybrid-pqc.mjs',
  // Android & 跨平台系统融合回归门禁（锁屏隐私通知 / 通知栏快捷动作 / 系统融合）
  'test-android-system-integration.mjs',
  // 完整覆盖 tests/ 下全部可移植无头回归（客户端协议 / 附件 / 多账号 / 分片 / 集群 / 恢复 / 清理）
  'test-android-file-chooser.mjs',
  'test-attachment-controls.mjs',
  'test-attachment-resource-guards.mjs',
  'test-attachment-resume.mjs',
  'test-attachment-schema.mjs',
  'test-attachment-thumbnail.mjs',
  'test-call-and-ux.mjs',
  'test-cluster-admin.mjs',
  'test-cross-server-shuttle.mjs',
  'test-devices.mjs',
  'test-local-backup.mjs',
  'test-mobile-attachment-binary.mjs',
  'test-mobile-file-share.mjs',
  'test-mobile-x25519.mjs',
  'test-multi-account.mjs',
  'test-multi-server-pool.mjs',
  'test-multi-sync-and-drafts.mjs',
  'test-nick-index.mjs',
  'test-outbox-and-receipts.mjs',
  'test-p2p-privacy-gate.mjs',
  'test-prune.mjs',
  'test-recovery.mjs',
  'test-relay-forward.mjs',
  'test-schema.mjs',
  'test-shard-routing.mjs',
  'test-shard.mjs',
  'test-share-queue.mjs',
  'test-two-layer-friends.mjs',
  'test-workspaces.mjs',
  'test-e3-media-grid-and-pagination.mjs',
  'test-e4-polish-and-modularization.mjs',
  'test-f1-chat-interactions.mjs',
  'test-f2-voice-message.mjs',
  'test-f3-search-and-forward.mjs',
  'test-f4-group-governance.mjs',
  'test-s1-worker-modularization.mjs',
  'test-s2-turn-credentials.mjs',
  'test-s3-console-diagnostics.mjs',
  'test-ui-smoke-ci.mjs',
  'test-double-ratchet.mjs',
  'test-sec2-ratchet-and-sender-keys.mjs',
  'test-sec3-safety-and-revocation.mjs'
];

const OPTIONAL_SUITES = new Set(['test-dev-scaffold-and-ux.mjs', 'test-version-and-updater.mjs']);

// ── Utilities ────────────────────────────────────────────────────────────────

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function formatMs(ms) {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function toCamelCase(slug) {
  return slug.replace(/-([a-z0-9])/g, (_, ch) => ch.toUpperCase());
}

function toPascalCase(slug) {
  const camel = toCamelCase(slug);
  return camel ? camel[0].toUpperCase() + camel.slice(1) : '';
}

function relPath(absPath) {
  return path.relative(ROOT, absPath).replace(/\\/g, '/');
}

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, out);
    } else if (entry.isFile() && predicate(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function quoteWinArg(arg) {
  const s = String(arg);
  if (!/[\s"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

function spawnCommand(cmd, args = [], opts = {}) {
  const {
    cwd = ROOT,
    stdio = 'pipe',
    timeout = 0,
    env = process.env,
    useShell = false
  } = opts;

  const isNode = cmd === process.execPath;
  const needsShell = !isNode && (useShell || (IS_WIN && /\.(?:cmd|bat)$/i.test(cmd)));

  const spawnOpts = {
    cwd,
    env,
    encoding: 'utf8',
    stdio,
    windowsHide: true
  };
  if (timeout > 0) spawnOpts.timeout = timeout;

  if (needsShell && IS_WIN) {
    const commandLine = [quoteWinArg(cmd), ...args.map(quoteWinArg)].join(' ');
    return spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', commandLine], spawnOpts);
  }
  if (needsShell) {
    spawnOpts.shell = true;
  }
  return spawnSync(cmd, args, spawnOpts);
}

function runNodeScript(relScript, args = [], opts = {}) {
  const absScript = path.join(ROOT, relScript);
  return spawnCommand(process.execPath, [absScript, ...args], opts);
}

function probeCmd(cmd, args = ['--version'], opts = {}) {
  const res = spawnCommand(cmd, args, {
    timeout: opts.timeout ?? 4000,
    useShell: IS_WIN,
    ...opts
  });
  const ok = !res.error && res.status === 0;
  const out = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  const firstLine = out.split(/\r?\n/).map(s => s.trim()).find(Boolean) || '';
  return { ok, status: res.status, error: res.error, out, firstLine };
}

function printTable(headers, rows) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length))
  );
  const sep = widths.map(w => '-'.repeat(w)).join('  ');
  const fmt = cols => cols.map((c, i) => String(c ?? '').padEnd(widths[i])).join('  ');
  console.log(fmt(headers));
  console.log(sep);
  for (const row of rows) {
    console.log(fmt(row));
  }
}

function trimErrorOutput(res, maxLines = 18) {
  const combined = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
  if (!combined) return res.error ? res.error.message : `exit code ${res.status}`;
  const lines = combined.split(/\r?\n/);
  if (lines.length <= maxLines) return combined;
  return [...lines.slice(0, maxLines), `... (${lines.length - maxLines} more lines)`].join('\n');
}

// ── Help ─────────────────────────────────────────────────────────────────────

function cmdHelp() {
  console.log(`Chat for World · Developer CLI (node scripts/cfw.mjs)

Usage:
  node scripts/cfw.mjs <command> [options]

Commands:
  help                                    Show this command reference
  doctor                                  1s workspace & toolchain health check
  sync [--check]                          Sync shared/* & admin-console/index.html (or verify drift)
  check [--fast]                          Run authoritative machine gates (--fast skips E2E suites)
  new mod <id> [--external] [--server-only] [--yellow] [--dry-run]
                                          Scaffold ModContract v1 built-in or Linux hot-load mod
  new shared <name> [--dry-run]           Scaffold universal UMD module in shared/<name>.js
  init-env [--force]                     Generate server/cfw.env from example with strong random secrets
  build [mobile|android|android-release|all]
                                          Sync + build Mobile UI and/or Android Debug/Release APK
  deploy <cf|sg|linux|all> [--skip-check]
                                          Run check --fast safety gate then deploy CF / Linux host / all

npm Shortcuts:
  npm run doctor | sync | check | check:fast | init:env
  npm run new:mod -- <id> [flags] | npm run new:shared -- <name>
  npm run build:mobile | build:android | build:android:release | build:all
  npm run deploy:cf | deploy:linux | deploy:sg | deploy:all`);
  return 0;
}

function isTcpPortOpen(host, port, timeoutMs = 200) {
  return new Promise(resolve => {
    const sock = net.createConnection({ host, port });
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

// ── Doctor ───────────────────────────────────────────────────────────────────

async function cmdDoctor() {
  const started = nowMs();
  const checks = [];

  const record = async (name, fn) => {
    const t0 = nowMs();
    try {
      const res = await fn();
      checks.push({ name, status: res.status, detail: res.detail, ms: nowMs() - t0 });
    } catch (err) {
      checks.push({ name, status: 'FAIL', detail: err.message || String(err), ms: nowMs() - t0 });
    }
  };

  // 1. Node >= 22
  await record('node', () => {
    const ver = process.versions.node;
    const major = Number(ver.split('.')[0]);
    return major >= 22
      ? { status: 'OK', detail: `v${ver} (>=22)` }
      : { status: 'FAIL', detail: `v${ver} (requires >=22.0.0)` };
  });

  // 2. pnpm
  await record('pnpm', () => {
    const r = probeCmd('pnpm', ['--version']);
    return r.ok
      ? { status: 'OK', detail: `v${r.firstLine}` }
      : { status: 'WARN', detail: 'not found (npm fallback available for mobile-ui)' };
  });

  // 3. wrangler (prefer local server/node_modules)
  await record('wrangler', () => {
    const localWrangler = path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (fs.existsSync(localWrangler)) {
      const pkgPath = path.join(ROOT, 'server', 'node_modules', 'wrangler', 'package.json');
      let ver = 'local';
      try {
        ver = `v${JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version} (server/node_modules)`;
      } catch { /* ignore */ }
      return { status: 'OK', detail: ver };
    }
    const r = probeCmd('wrangler', ['--version']);
    return r.ok
      ? { status: 'OK', detail: r.firstLine }
      : { status: 'WARN', detail: 'not installed (run npm install in server/ to deploy CF)' };
  });

  // 4. Java / Gradle
  await record('java/gradle', () => {
    const gradlew = path.join(ROOT, 'android', IS_WIN ? 'gradlew.bat' : 'gradlew');
    const hasGradlew = fs.existsSync(gradlew);
    const javaRes = probeCmd('java', ['-version']);
    if (javaRes.ok && hasGradlew) {
      return { status: 'OK', detail: `${javaRes.firstLine}; ${path.basename(gradlew)} ready` };
    }
    if (!javaRes.ok && !hasGradlew) {
      return { status: 'WARN', detail: 'java not found & android gradlew missing' };
    }
    return {
      status: 'WARN',
      detail: javaRes.ok ? 'java OK, android gradlew missing' : 'gradlew present, java not in PATH'
    };
  });

  // 5. adb (non-blocking; avoid cold-starting daemon inside doctor)
  await record('adb', async () => {
    const ver = probeCmd('adb', ['version'], { timeout: 1500 });
    if (!ver.ok) return { status: 'WARN', detail: 'adb not found in PATH' };
    const daemonUp = await isTcpPortOpen('127.0.0.1', 5037, 200);
    if (!daemonUp) {
      return { status: 'OK', detail: `${ver.firstLine} (daemon idle; 0 queried)` };
    }
    const r = probeCmd('adb', ['devices'], { timeout: 2000 });
    if (!r.ok) return { status: 'WARN', detail: `${ver.firstLine} (devices query timed out)` };
    const lines = r.out
      .split(/\r?\n/)
      .slice(1)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('*'));
    const online = lines.filter(l => /\sdevice$/.test(l));
    return { status: 'OK', detail: `${online.length} connected device(s) (${lines.length} listed)` };
  });

  // 6. ssh config（可选：仅在配置了 CFW_SSH_HOST 时检查 Linux 部署目标；普通外部贡献者 SKIP）
  await record('ssh', () => {
    const hostAlias = (process.env.CFW_SSH_HOST || process.env.CFW_SG_HOST || '').trim();
    if (!hostAlias) {
      return { status: 'SKIP', detail: 'optional Linux deploy target not configured (set CFW_SSH_HOST)' };
    }
    const sshProbe = probeCmd('ssh', ['-V']);
    const sshCfgPath = path.join(os.homedir(), '.ssh', 'config');
    const hasCfg = fs.existsSync(sshCfgPath);
    let hasHost = false;
    if (hasCfg) {
      try {
        const cfgText = fs.readFileSync(sshCfgPath, 'utf8');
        hasHost = new RegExp(`^\\s*Host\\s+.*\\b${hostAlias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'm').test(cfgText);
      } catch { /* ignore */ }
    }
    if (!sshProbe.ok) return { status: 'WARN', detail: `CFW_SSH_HOST='${hostAlias}'; ssh CLI not found` };
    if (hasCfg && hasHost) return { status: 'OK', detail: `${sshProbe.firstLine}; Host '${hostAlias}' configured` };
    if (hasCfg) return { status: 'WARN', detail: `ssh OK; Host '${hostAlias}' not found in ~/.ssh/config` };
    return { status: 'WARN', detail: `ssh OK; ~/.ssh/config missing` };
  });

  // 7. wrangler.toml (supports env CFW_WRANGLER_CONFIG, server/wrangler.toml, or ~/.cfw/wrangler.toml)
  await record('wrangler.toml', () => {
    const found = resolveWranglerConfig();
    return found
      ? { status: 'OK', detail: `${found} present` }
      : { status: 'WARN', detail: 'missing (copy server/wrangler.toml.example or put in ~/.cfw/wrangler.toml)' };
  });

  // 8. sync-version --check
  await record('sync-version', () => {
    const r = runNodeScript('scripts/sync-version.mjs', ['--check']);
    if (r.status === 0) return { status: 'OK', detail: (r.stdout || '').trim() || 'in sync' };
    return { status: 'FAIL', detail: 'drifted — run `npm run sync`' };
  });

  // 9. sync-shared-clients --check
  await record('sync-shared-clients', () => {
    const r = runNodeScript('scripts/sync-shared-clients.mjs', ['--check']);
    if (r.status === 0) return { status: 'OK', detail: (r.stdout || '').trim() || 'in sync' };
    return { status: 'FAIL', detail: 'drifted — run `npm run sync`' };
  });

  // 10. sync-console-html --check
  await record('sync-console-html', () => {
    const r = runNodeScript('scripts/sync-console-html.mjs', ['--check']);
    if (r.status === 0) return { status: 'OK', detail: (r.stdout || '').trim() || 'in sync' };
    return { status: 'FAIL', detail: 'drifted — run `npm run sync`' };
  });

  console.log(`\n[cfw doctor] workspace: ${ROOT}\n`);
  printTable(
    ['CHECK', 'STATUS', 'MS', 'DETAIL'],
    checks.map(c => [c.name, c.status, formatMs(c.ms), c.detail])
  );

  const fails = checks.filter(c => c.status === 'FAIL').length;
  const warns = checks.filter(c => c.status === 'WARN').length;
  const skips = checks.filter(c => c.status === 'SKIP').length;
  console.log(`\nTotal: ${checks.length} checks | ${checks.length - fails - warns - skips} OK | ${warns} WARN | ${skips} SKIP | ${fails} FAIL | ${formatMs(nowMs() - started)}`);
  return fails > 0 ? 1 : 0;
}

// ── Sync ─────────────────────────────────────────────────────────────────────

function cmdSync(args) {
  const checkOnly = args.includes('--check');
  const scriptArgs = checkOnly ? ['--check'] : [];
  const started = nowMs();

  const tasks = [
    { name: 'sync-version', script: 'scripts/sync-version.mjs' },
    { name: 'sync-shared-clients', script: 'scripts/sync-shared-clients.mjs' },
    { name: 'sync-console-html', script: 'scripts/sync-console-html.mjs' }
  ];

  const rows = [];
  let failed = false;

  for (const t of tasks) {
    const t0 = nowMs();
    const res = runNodeScript(t.script, scriptArgs);
    const ms = nowMs() - t0;
    const ok = res.status === 0;
    if (!ok) failed = true;
    const output = (ok ? res.stdout : `${res.stderr || ''}\n${res.stdout || ''}`).trim();
    if (output) console.log(output);
    rows.push([t.name, ok ? 'PASS' : 'FAIL', formatMs(ms)]);
  }

  console.log('');
  printTable(['SYNC STEP', 'RESULT', 'DURATION'], rows);
  console.log(`\n[cfw sync${checkOnly ? ' --check' : ''}] ${failed ? 'FAILED' : 'OK'} in ${formatMs(nowMs() - started)}`);
  return failed ? 1 : 0;
}

// ── Check (Authoritative Machine Gate) ───────────────────────────────────────

function collectSyntaxTargets() {
  const targets = [];
  // server/node-*.mjs
  const serverDir = path.join(ROOT, 'server');
  if (fs.existsSync(serverDir)) {
    for (const name of fs.readdirSync(serverDir).sort()) {
      if (/^node-.*\.mjs$/.test(name)) {
        targets.push(path.join(serverDir, name));
      }
    }
  }
  // server/src/**/*.js
  walkFiles(path.join(ROOT, 'server', 'src'), (_, name) => name.endsWith('.js'), targets);
  // shared/*.js
  const sharedDir = path.join(ROOT, 'shared');
  if (fs.existsSync(sharedDir)) {
    for (const name of fs.readdirSync(sharedDir).sort()) {
      if (name.endsWith('.js')) targets.push(path.join(sharedDir, name));
    }
  }
  // desktop & mobile app.js
  for (const rel of ['client/renderer/js/app.js', 'mobile/app.js']) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) targets.push(abs);
  }
  return targets;
}

function checkSyntax() {
  const targets = collectSyntaxTargets();
  const failures = [];
  for (const file of targets) {
    const res = spawnCommand(process.execPath, ['--check', file]);
    if (res.status !== 0) {
      failures.push(`${relPath(file)}: ${trimErrorOutput(res, 6)}`);
    }
  }
  if (failures.length > 0) {
    return { ok: false, detail: `${failures.length}/${targets.length} syntax errors:\n${failures.join('\n')}` };
  }
  return { ok: true, detail: `${targets.length} files valid` };
}

function checkZeroNodeImports() {
  const files = walkFiles(path.join(ROOT, 'server', 'src'), (_, name) => /\.(?:js|mjs)$/.test(name));
  const violations = [];
  const staticNodeRe = /(?:(?:^|[\s;])(?:import|export)\b[^'"\n]*?\bfrom\s*['"]node:[^'"]+['"]|(?:^|[\s;])import\s*['"]node:[^'"]+['"]|\b(?:require|import)\s*\(\s*['"]node:[^'"]+['"]\s*\))/;

  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    let inBlockComment = false;
    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];
      if (inBlockComment) {
        const endIdx = line.indexOf('*/');
        if (endIdx === -1) continue;
        line = line.slice(endIdx + 2);
        inBlockComment = false;
      }
      // Strip inline block comments and trailing single-line comments conservatively
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//')) continue;
      if (trimmed.startsWith('/*')) {
        const endIdx = trimmed.indexOf('*/', 2);
        if (endIdx === -1) {
          inBlockComment = true;
          continue;
        }
        line = trimmed.slice(endIdx + 2);
      }
      if (staticNodeRe.test(line)) {
        violations.push(`${relPath(file)}:${i + 1}: ${trimmed.slice(0, 120)}`);
      }
    }
  }

  if (violations.length > 0) {
    return {
      ok: false,
      detail: `Forbidden node:* import(s) in server/src/** (breaks CF Wrangler):\n${violations.join('\n')}`
    };
  }
  return { ok: true, detail: `${files.length} files clean (zero node:* imports)` };
}

function checkWebAppZeroStorage() {
  const target = path.join(ROOT, 'server', 'src', 'web-app-html.js');
  if (!fs.existsSync(target)) {
    return { ok: false, detail: 'Missing server/src/web-app-html.js' };
  }
  const forbiddenRe = /\b(document\.cookie|localStorage|indexedDB)\b/;
  const lines = fs.readFileSync(target, 'utf8').split(/\r?\n/);
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = forbiddenRe.exec(lines[i]);
    if (m) {
      hits.push(`server/src/web-app-html.js:${i + 1} (${m[1]}): ${lines[i].trim().slice(0, 120)}`);
    }
  }
  if (hits.length > 0) {
    return {
      ok: false,
      detail: `Forbidden client persistence API in web-app-html.js:\n${hits.join('\n')}`
    };
  }
  return { ok: true, detail: 'zero document.cookie / localStorage / indexedDB' };
}

function checkZeroPersonalInfraLeaks() {
  const forbiddenTokens = [
    ['47', '79', '233', '21'].join('.'),
    ['leleou209', 'workers', 'dev'].join('.'),
    ['cfw-mobile-gateway', 'pages', 'dev'].join('.')
  ];
  const allowedPublicHosts = [];
  const sanitizeAllowed = str => {
    let out = String(str || '').toLowerCase();
    for (const h of allowedPublicHosts) out = out.split(h).join('');
    return out;
  };
  const scanRoots = [
    'server',
    'client',
    'mobile',
    'mobile-ui/src',
    'mobile-gateway',
    'shared',
    'scripts',
    'tests',
    'admin-console',
    'docs',
    'README.md',
    'README.en.md',
    'AGENTS.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'CODE_OF_CONDUCT.md',
    '.gitignore'
  ];
  const skipDirs = new Set(['node_modules', 'dist', '.wrangler', '.git', 'build', 'out', 'release']);
  const skipRelPaths = new Set(['server/wrangler.toml']);
  const textExts = new Set([
    '.js', '.mjs', '.cjs', '.ts', '.mts', '.vue', '.html', '.htm', '.css',
    '.json', '.toml', '.md', '.yml', '.yaml', '.txt', '.sh', '.ps1', '.bat', '.example'
  ]);

  const files = [];
  const walkScan = dir => {
    if (!fs.existsSync(dir)) return;
    const stat = fs.statSync(dir);
    if (stat.isFile()) {
      files.push(dir);
      return;
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = relPath(full);
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walkScan(full);
      } else if (entry.isFile()) {
        if (skipRelPaths.has(rel)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (!textExts.has(ext)) continue;
        files.push(full);
      }
    }
  };

  for (const r of scanRoots) {
    walkScan(path.join(ROOT, r));
  }

  const hits = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const lower = sanitizeAllowed(content);
    if (!forbiddenTokens.some(tok => lower.includes(tok))) continue;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineLower = sanitizeAllowed(lines[i]);
      if (forbiddenTokens.some(tok => lineLower.includes(tok))) {
        hits.push(`${relPath(file)}:${i + 1}: ${lines[i].trim().slice(0, 120)}`);
      }
    }
  }

  if (hits.length > 0) {
    return {
      ok: false,
      detail: `Personal infrastructure leak(s) detected (${hits.length}):\n${hits.slice(0, 30).join('\n')}`
    };
  }
  return { ok: true, detail: `${files.length} files clean (zero personal infra leaks)` };
}

function cmdCheck(args) {
  const fast = args.includes('--fast');
  const started = nowMs();
  const results = [];

  const runStep = (name, fn) => {
    const t0 = nowMs();
    let res;
    try {
      res = fn();
    } catch (err) {
      res = { ok: false, detail: err.message || String(err) };
    }
    const ms = nowMs() - t0;
    results.push({ name, ok: !!res.ok, ms, detail: res.detail || '' });
  };

  const runScriptStep = (name, relScript, scriptArgs = []) => {
    runStep(name, () => {
      const res = runNodeScript(relScript, scriptArgs);
      if (res.status === 0) return { ok: true, detail: '' };
      return { ok: false, detail: trimErrorOutput(res, 20) };
    });
  };

  // Core static & fast machine gates
  runStep('syntax (node --check)', checkSyntax);
  runStep('zero node:* in server/src/**', checkZeroNodeImports);
  runStep('zero storage in web-app-html.js', checkWebAppZeroStorage);
  runStep('zero personal infra leaks', checkZeroPersonalInfraLeaks);
  runScriptStep('sync-version --check', 'scripts/sync-version.mjs', ['--check']);
  runScriptStep('sync-shared-clients --check', 'scripts/sync-shared-clients.mjs', ['--check']);
  runScriptStep('sync-console-html --check', 'scripts/sync-console-html.mjs', ['--check']);
  runScriptStep('check-terminology', 'scripts/check-terminology.mjs');
  runScriptStep('check-resilience', 'scripts/check-resilience.mjs');

  // E2E suites (skipped under --fast)
  if (!fast) {
    for (const suite of E2E_SUITES) {
      const rel = `tests/${suite}`;
      const abs = path.join(ROOT, rel);
      if (!fs.existsSync(abs)) {
        if (OPTIONAL_SUITES.has(suite)) continue;
        results.push({ name: suite, ok: false, ms: 0, detail: `Missing test suite: ${rel}` });
        continue;
      }
      runScriptStep(`e2e: ${suite}`, rel);
    }
  }

  const totalMs = nowMs() - started;
  const failures = results.filter(r => !r.ok);

  console.log(`\n[cfw check${fast ? ' --fast' : ''}] Summary\n`);
  printTable(
    ['STEP', 'STATUS', 'DURATION'],
    results.map(r => [r.name, r.ok ? 'PASS' : 'FAIL', formatMs(r.ms)])
  );

  if (failures.length > 0) {
    console.error('\n── Failure Details ──');
    for (const f of failures) {
      console.error(`\n[FAIL] ${f.name}\n${f.detail}`);
    }
  }

  console.log(
    `\nResult: ${results.length - failures.length}/${results.length} passed | ` +
    `${failures.length} failed | total ${formatMs(totalMs)}`
  );

  return failures.length > 0 ? 1 : 0;
}

// ── New Mod / Shared Scaffolds ───────────────────────────────────────────────

function buildBuiltinModSource({ id, serverOnly, yellow }) {
  const trustLevel = yellow ? 'yellow' : 'green';
  const yellowReason = yellow
    ? "'TODO: 说明持久化或隐私边界影响（用于大服评分墙半档提醒）'"
    : 'null';
  const visibility = serverOnly ? 'server-only' : 'public';
  const category = serverOnly ? 'governance' : 'extension';
  const routes = serverOnly ? '[]' : `['/plugins/${id}/status']`;
  const badge = yellow ? '🟡' : '🟢';

  const handleBody = serverOnly
    ? `  async handle(_request, ctx) {
    return ctx.json({ ok: false, error: 'unknown plugin route' }, 404);
  },`
    : `  async handle(request, ctx) {
    const { subPath, method, platform, config: pluginCfg, json } = ctx;

    if (subPath === '/status' && method === 'GET') {
      return json({
        ok: true,
        pluginId: '${id}',
        platform,
        configured: Boolean(pluginCfg && Object.keys(pluginCfg).length > 0),
        ts: Date.now()
      }, 200);
    }

    return json({ ok: false, error: 'unknown ${id} route', subPath }, 404);
  },`;

  return `// chat for world · Built-in Level 2 Mod: ${id}（${badge} ${visibility}）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。

export default {
  contractVersion: 1,
  id: '${id}',
  name: '${id}',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: '${category}',
  visibility: '${visibility}',
  trustLevel: '${trustLevel}',
  yellowReason: ${yellowReason},
  defaultEnabled: false,
  description: 'TODO: describe ${id} mod',
  routes: ${routes},

${handleBody}

  async adminAction(action, payload = {}, ctx) {
    const { kv, config: pluginCfg, enabled, json } = ctx;

    if (action === 'status') {
      const state = (await kv.get('${id}')) || {};
      return json({
        ok: true,
        pluginId: '${id}',
        enabled: Boolean(enabled),
        config: pluginCfg || {},
        state
      }, 200);
    }

    return json({ ok: false, error: \`unknown ${id} admin action: \${String(action || '')}\`, payloadKeys: Object.keys(payload || {}) }, 400);
  }
};
`;
}

function buildExternalModFiles({ id, serverOnly, yellow }) {
  const trustLevel = yellow ? 'yellow' : 'green';
  const visibility = serverOnly ? 'server-only' : 'public';
  const routes = serverOnly ? [] : [`/plugins/${id}/status`, `/plugins/${id}/state`];

  const manifest = {
    contractVersion: 1,
    id,
    name: id,
    version: '1.0.0',
    entry: 'index.mjs',
    category: serverOnly ? 'governance' : 'extension',
    visibility,
    trustLevel,
    yellowReason: yellow ? 'TODO: 说明持久化或隐私边界影响（外部热载模块）' : null,
    description: `ModContract v1 external hot-loadable mod: ${id}`,
    routes
  };

  const indexSource = `// chat for world · External ModContract v1 Hot-Load Module: ${id}
// Strictly sandboxed: use ctx.kv and ctx.json only (no raw env / Node built-ins required).
// Deploy to Linux node: copy folder to CFW_MODS_DIR/${id} and call POST /admin/mods/reload.

export default {
  contractVersion: 1,

  async handle(request, ctx) {
    const { subPath, method, platform, config, kv, json } = ctx;
${serverOnly ? `
    return json({ ok: false, error: 'unknown plugin route', subPath }, 404);` : `
    if (subPath === '/status' && method === 'GET') {
      return json({
        ok: true,
        modId: '${id}',
        version: '1.0.0',
        platform,
        configured: Boolean(config && Object.keys(config).length > 0),
        ts: Date.now()
      }, 200);
    }

    if (subPath === '/state' && method === 'GET') {
      const stored = (await kv.get('state')) || { updatedAt: null, data: null };
      return json({ ok: true, modId: '${id}', ...stored }, 200);
    }

    if (subPath === '/state' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const next = { updatedAt: Date.now(), data: body };
      await kv.put('state', next);
      return json({ ok: true, modId: '${id}', ...next }, 200);
    }

    return json({ ok: false, error: 'unknown ${id} route', subPath }, 404);`}
  },

  async adminAction(action, _payload = {}, ctx) {
    const { kv, enabled, json } = ctx;
    if (action === 'status') {
      const state = (await kv.get('state')) || null;
      return json({ ok: true, modId: '${id}', enabled: Boolean(enabled), state }, 200);
    }
    return json({ ok: false, error: \`unknown ${id} admin action: \${String(action || '')}\` }, 400);
  }
};
`;

  return {
    manifestJson: `${JSON.stringify(manifest, null, 2)}\n`,
    indexSource
  };
}

function cmdNewMod(args) {
  const flags = new Set(args.filter(a => a.startsWith('--')));
  const positional = args.filter(a => !a.startsWith('--'));
  const id = positional[0] || '';

  if (!id || !ID_RE.test(id)) {
    console.error('Usage: node scripts/cfw.mjs new mod <id> [--external] [--server-only] [--yellow] [--dry-run]');
    console.error('Error: <id> must match /^[a-z0-9][a-z0-9-]{1,47}$/ (lowercase letters, digits, hyphens).');
    return 1;
  }

  const external = flags.has('--external');
  const serverOnly = flags.has('--server-only');
  const yellow = flags.has('--yellow');
  const dryRun = flags.has('--dry-run');

  if (external) {
    const modDir = path.join(ROOT, 'server', 'mods-example', id);
    if (fs.existsSync(modDir)) {
      console.error(`[cfw new mod] Collision: ${relPath(modDir)} already exists.`);
      return 1;
    }
    const { manifestJson, indexSource } = buildExternalModFiles({ id, serverOnly, yellow });
    const manifestPath = path.join(modDir, 'mod.json');
    const entryPath = path.join(modDir, 'index.mjs');

    if (dryRun) {
      console.log(`[cfw new mod --dry-run] Would create external hot-load mod:`);
      console.log(`  - ${relPath(manifestPath)} (${Buffer.byteLength(manifestJson, 'utf8')} bytes)`);
      console.log(`  - ${relPath(entryPath)} (${Buffer.byteLength(indexSource, 'utf8')} bytes)`);
    } else {
      fs.mkdirSync(modDir, { recursive: true });
      fs.writeFileSync(manifestPath, manifestJson, 'utf8');
      fs.writeFileSync(entryPath, indexSource, 'utf8');
      console.log(`[cfw new mod] Created external mod:`);
      console.log(`  - ${relPath(manifestPath)}`);
      console.log(`  - ${relPath(entryPath)}`);
    }

    console.log('\nNext steps (Linux hot-load):');
    console.log(`  1. Copy ${relPath(modDir)} to your Linux node's CFW_MODS_DIR/${id}`);
    console.log(`  2. Trigger POST /admin/mods/reload and enable '${id}' in /console.`);
    return 0;
  }

  // Built-in mod
  const targetFile = path.join(ROOT, 'server', 'src', 'mods', `${id}.js`);
  const indexFile = path.join(ROOT, 'server', 'src', 'mods', 'index.js');
  if (fs.existsSync(targetFile)) {
    console.error(`[cfw new mod] Collision: ${relPath(targetFile)} already exists.`);
    return 1;
  }
  if (fs.existsSync(indexFile)) {
    const indexText = fs.readFileSync(indexFile, 'utf8');
    if (indexText.includes(`./${id}.js`)) {
      console.error(`[cfw new mod] Collision: '${id}' is already imported in server/src/mods/index.js.`);
      return 1;
    }
  }

  const camel = toCamelCase(id);
  const source = buildBuiltinModSource({ id, serverOnly, yellow });

  if (dryRun) {
    console.log(`[cfw new mod --dry-run] Would create built-in ModContract v1 module:`);
    console.log(`  - ${relPath(targetFile)} (${Buffer.byteLength(source, 'utf8')} bytes)`);
  } else {
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, source, 'utf8');
    console.log(`[cfw new mod] Created built-in mod: ${relPath(targetFile)}`);
  }

  console.log('\nRegistration instructions:');
  console.log(`  1. In server/src/mods/index.js: add \`import ${camel} from './${id}.js';\` and append \`${camel}\` to \`BUILTIN_MOD_LIST\`.`);
  if (yellow) {
    console.log(`  2. In server/src/trust-wall.js: add \`'${id}'\` to \`YELLOW_PLUGINS\`.`);
  } else {
    console.log(`  2. Run \`npm run check:fast\` to verify syntax and zero node:* imports.`);
  }
  return 0;
}

function cmdNewShared(args) {
  const flags = new Set(args.filter(a => a.startsWith('--')));
  const positional = args.filter(a => !a.startsWith('--'));
  const name = positional[0] || '';

  if (!name || !ID_RE.test(name)) {
    console.error('Usage: node scripts/cfw.mjs new shared <name> [--dry-run]');
    console.error('Error: <name> must match /^[a-z0-9][a-z0-9-]{1,47}$/ (lowercase letters, digits, hyphens).');
    return 1;
  }

  const dryRun = flags.has('--dry-run');
  const globalName = `CFW${toPascalCase(name)}`;
  const targetFile = path.join(ROOT, 'shared', `${name}.js`);

  if (fs.existsSync(targetFile)) {
    console.error(`[cfw new shared] Collision: ${relPath(targetFile)} already exists.`);
    return 1;
  }

  const source = `// chat for world · 双端共享纯 JS 模块：${name}
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.${globalName}) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；修改本文件后必须执行 \`npm run sync\`。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.${globalName} = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;

  function hello(input) {
    return String(input == null ? '' : input).trim();
  }

  return Object.freeze({
    VERSION,
    hello
  });
});
`;

  if (dryRun) {
    console.log(`[cfw new shared --dry-run] Would create universal UMD module:`);
    console.log(`  - ${relPath(targetFile)} -> globalThis.${globalName} (${Buffer.byteLength(source, 'utf8')} bytes)`);
  } else {
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.writeFileSync(targetFile, source, 'utf8');
    console.log(`[cfw new shared] Created ${relPath(targetFile)} (exposes globalThis.${globalName})`);
  }

  console.log('\nNext steps:');
  console.log(`  1. Add '${name}.js' to SHARED_FILES in scripts/sync-shared-clients.mjs.`);
  console.log(`  2. Run \`npm run sync\` to copy into client/renderer/js/ and mobile/.`);
  console.log(`  3. Verify with \`npm run check:fast\`.`);
  return 0;
}

function cmdNew(args) {
  const kind = args[0];
  if (kind === 'mod') return cmdNewMod(args.slice(1));
  if (kind === 'shared') return cmdNewShared(args.slice(1));
  console.error('Usage: node scripts/cfw.mjs new <mod|shared> <name> [flags]');
  return 1;
}

// ── Build ────────────────────────────────────────────────────────────────────

function buildMobile() {
  console.log('[cfw build mobile] Step 1/2: syncing shared modules & console HTML...');
  const syncCode = cmdSync([]);
  if (syncCode !== 0) return syncCode;

  const mobileUiDir = path.join(ROOT, 'mobile-ui');
  if (!fs.existsSync(mobileUiDir)) {
    console.error('[cfw build mobile] Missing mobile-ui/ directory.');
    return 1;
  }

  const hasPnpm = probeCmd('pnpm', ['--version']).ok;
  const runner = hasPnpm ? 'pnpm' : 'npm';
  console.log(`\n[cfw build mobile] Step 2/2: running \`${runner} run build\` in mobile-ui/...`);
  const res = spawnCommand(runner, ['run', 'build'], {
    cwd: mobileUiDir,
    stdio: 'inherit',
    useShell: IS_WIN
  });
  return res.status === 0 ? 0 : (res.status || 1);
}

function buildAndroid(options = {}) {
  // Android APK 打包的是 mobile/ 的 Vue bundle。单独运行 `npm run build:android` 时，
  // 若 mobile 从未构建或停留在旧版，就会把旧 bundle 静默打进 APK。这里强制先构建 mobile；
  // `build:all` 已经先跑过 buildMobile，用 skipMobile 避免重复构建。
  if (!options.skipMobile) {
    const mobileCode = buildMobile();
    if (mobileCode !== 0) return mobileCode;
  }
  const androidDir = path.join(ROOT, 'android');
  const gradlewName = IS_WIN ? 'gradlew.bat' : './gradlew';
  const gradlewFile = path.join(androidDir, IS_WIN ? 'gradlew.bat' : 'gradlew');

  if (!fs.existsSync(gradlewFile)) {
    console.error(`[cfw build android] Missing ${relPath(gradlewFile)}`);
    return 1;
  }

  console.log(`[cfw build android] Running \`${gradlewName} assembleDebug\` in android/...`);
  const res = spawnCommand(gradlewName, ['assembleDebug'], {
    cwd: androidDir,
    stdio: 'inherit',
    useShell: IS_WIN
  });
  if (res.status !== 0) return res.status || 1;

  const apkDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug');
  const defaultApk = path.join(apkDir, 'app-debug.apk');
  let apkPath = fs.existsSync(defaultApk) ? defaultApk : null;
  if (!apkPath && fs.existsSync(apkDir)) {
    const found = fs.readdirSync(apkDir).find(f => f.endsWith('.apk'));
    if (found) apkPath = path.join(apkDir, found);
  }

  if (apkPath) {
    const stat = fs.statSync(apkPath);
    console.log(`\n[cfw build android] APK built: ${apkPath} (${formatBytes(stat.size)}, ${stat.size} bytes)`);
  } else {
    console.log('\n[cfw build android] Build succeeded (no .apk found in app/build/outputs/apk/debug/).');
  }
  return 0;
}

function buildAndroidRelease(options = {}) {
  // 与 buildAndroid 对齐：release APK 同样打包 mobile/ 的 Vue bundle，单独运行前置构建 mobile。
  if (!options.skipMobile) {
    const mobileCode = buildMobile();
    if (mobileCode !== 0) return mobileCode;
  }
  const androidDir = path.join(ROOT, 'android');
  const keystoreProps = path.join(androidDir, 'keystore.properties');
  if (!fs.existsSync(keystoreProps)) {
    console.error(`[cfw build android-release] Missing ${relPath(keystoreProps)}`);
    console.error('Create android/keystore.properties (see android/keystore.properties.example) with your release signing keystore first.');
    return 1;
  }

  const gradlewName = IS_WIN ? 'gradlew.bat' : './gradlew';
  const gradlewFile = path.join(androidDir, IS_WIN ? 'gradlew.bat' : 'gradlew');
  if (!fs.existsSync(gradlewFile)) {
    console.error(`[cfw build android-release] Missing ${relPath(gradlewFile)}`);
    return 1;
  }

  console.log(`[cfw build android-release] Running \`${gradlewName} assembleRelease\` in android/...`);
  const res = spawnCommand(gradlewName, ['assembleRelease'], {
    cwd: androidDir,
    stdio: 'inherit',
    useShell: IS_WIN
  });
  if (res.status !== 0) return res.status || 1;

  const apkDir = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release');
  const defaultApk = path.join(apkDir, 'app-release.apk');
  let apkPath = fs.existsSync(defaultApk) ? defaultApk : null;
  if (!apkPath && fs.existsSync(apkDir)) {
    const apks = fs.readdirSync(apkDir).filter(f => f.endsWith('.apk')).sort();
    const signed = apks.find(f => !f.includes('unsigned')) || apks[0];
    if (signed) apkPath = path.join(apkDir, signed);
  }

  if (apkPath) {
    const stat = fs.statSync(apkPath);
    console.log(`\n[cfw build android-release] Signed Release APK built: ${apkPath} (${formatBytes(stat.size)}, ${stat.size} bytes)`);
  } else {
    console.log('\n[cfw build android-release] Build succeeded (no .apk found in app/build/outputs/apk/release/).');
  }
  return 0;
}

function cmdBuild(args) {
  const target = args[0] || 'all';
  if (!['mobile', 'android', 'android-release', 'all'].includes(target)) {
    console.error('Usage: node scripts/cfw.mjs build [mobile|android|android-release|all]');
    return 1;
  }
  const started = nowMs();
  if (target === 'mobile' || target === 'all') {
    const code = buildMobile();
    if (code !== 0) return code;
  }
  if (target === 'android' || target === 'all') {
    const code = buildAndroid({ skipMobile: target === 'all' });
    if (code !== 0) return code;
  }
  if (target === 'android-release') {
    const code = buildAndroidRelease();
    if (code !== 0) return code;
  }
  console.log(`\n[cfw build ${target}] Completed in ${formatMs(nowMs() - started)}`);
  return 0;
}

// ── Deploy ───────────────────────────────────────────────────────────────────

function resolveWranglerConfig() {
  const candidates = [
    process.env.CFW_WRANGLER_CONFIG ? path.resolve(process.env.CFW_WRANGLER_CONFIG) : '',
    path.join(ROOT, 'server', 'wrangler.toml'),
    path.join(os.homedir(), '.cfw', 'wrangler.toml')
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function deployCf() {
  const tomlPath = resolveWranglerConfig();
  if (!tomlPath) {
    console.error('[cfw deploy cf] Missing wrangler.toml (set CFW_WRANGLER_CONFIG, put at ~/.cfw/wrangler.toml, or copy server/wrangler.toml.example).');
    return 1;
  }

  const deployArgs = ['deploy', '--config', tomlPath, '--env', 'production'];
  const env = {
    ...process.env,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_SEND_ERROR_REPORTS: 'false',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--dns-result-order=ipv4first'].filter(Boolean).join(' ')
  };
  if (process.env.CLOUDFLARE_ACCOUNT_ID) {
    env.CLOUDFLARE_ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID;
  }

  console.log('[cfw deploy cf] Deploying Cloudflare Worker (production)...');
  const res = spawnCommand('npx', ['wrangler', ...deployArgs], { cwd: ROOT, stdio: 'inherit', env, useShell: IS_WIN });

  return res.status === 0 ? 0 : (res.status || 1);
}

// 泛化私有 Linux 部署：新版 `deploy linux` 读取 CFW_SSH_HOST；旧 `deploy sg` 保持兼容别名。
function resolveRemoteHost(target) {
  if (target === 'linux') {
    const host = (process.env.CFW_SSH_HOST || '').trim();
    if (!host) {
      console.error('[cfw deploy linux] Missing CFW_SSH_HOST (e.g. CFW_SSH_HOST=user@host or an ~/.ssh/config alias).');
      return null;
    }
    return host;
  }
  // 兼容别名 deploy sg：沿用历史默认 'sg'
  return (process.env.CFW_SG_HOST || process.env.CFW_SSH_HOST || 'sg').trim();
}

function deployRemote(target) {
  const label = target === 'linux' ? 'linux' : 'sg';
  const host = resolveRemoteHost(target);
  if (!host) return 1;
  const remoteDir = (process.env.CFW_SG_DIR || process.env.CFW_SSH_DIR || '/opt/cfw-server').trim().replace(/\/+$/, '');
  if (!/^[a-zA-Z0-9._@-]+$/.test(host)) {
    console.error(`[cfw deploy ${label}] Invalid host: ${host}`);
    return 1;
  }
  if (!/^\/[a-zA-Z0-9._/-]+$/.test(remoteDir)) {
    console.error(`[cfw deploy ${label}] Invalid remote dir: ${remoteDir}`);
    return 1;
  }

  const nodeFiles = fs.readdirSync(path.join(ROOT, 'server'))
    .filter(f => /^node-.*\.mjs$/.test(f))
    .sort()
    .map(f => `server/${f}`);
  const srcFiles = fs.readdirSync(path.join(ROOT, 'server', 'src'))
    .filter(f => f.endsWith('.js'))
    .sort()
    .map(f => `server/src/${f}`);
  const modFiles = fs.readdirSync(path.join(ROOT, 'server', 'src', 'mods'))
    .filter(f => f.endsWith('.js'))
    .sort()
    .map(f => `server/src/mods/${f}`);

  console.log(`[cfw deploy ${label}] Target: ${host}:${remoteDir}`);

  // 1. Ensure remote dirs
  const mk = spawnCommand('ssh', [host, `mkdir -p '${remoteDir}/src/mods'`], { cwd: ROOT, stdio: 'inherit' });
  if (mk.status !== 0) return mk.status || 1;

  // 2. Upload batches
  const batches = [
    { label: 'server/node-*.mjs', files: nodeFiles, dest: `${host}:${remoteDir}/` },
    { label: 'server/src/*.js', files: srcFiles, dest: `${host}:${remoteDir}/src/` },
    { label: 'server/src/mods/*.js', files: modFiles, dest: `${host}:${remoteDir}/src/mods/` }
  ];

  for (const b of batches) {
    if (!b.files.length) continue;
    console.log(`[cfw deploy ${label}] Uploading ${b.files.length} file(s) (${b.label}) -> ${b.dest}`);
    const up = spawnCommand('scp', [...b.files, b.dest], { cwd: ROOT, stdio: 'inherit' });
    if (up.status !== 0) return up.status || 1;
  }

  // 3. Restart systemd service and verify active
  console.log(`[cfw deploy ${label}] Restarting cfw-server.service and verifying active state...`);
  const restart = spawnCommand(
    'ssh',
    [host, 'sudo systemctl restart cfw-server.service && systemctl is-active cfw-server.service'],
    { cwd: ROOT, stdio: 'pipe' }
  );
  const state = (restart.stdout || '').trim();
  if (restart.stderr && restart.stderr.trim()) {
    console.error(restart.stderr.trim());
  }
  if (restart.status !== 0 || state !== 'active') {
    console.error(`[cfw deploy ${label}] Service verification failed (state='${state || 'unknown'}', exit=${restart.status}).`);
    return 1;
  }
  console.log(`[cfw deploy ${label}] OK: cfw-server.service is ${state} on ${host}.`);
  return 0;
}

function cmdDeploy(args) {
  const skipCheck = args.includes('--skip-check');
  const positional = args.filter(a => !a.startsWith('--'));
  const target = positional[0];

  if (!['cf', 'sg', 'linux', 'all'].includes(target)) {
    console.error('Usage: node scripts/cfw.mjs deploy <cf|sg|linux|all> [--skip-check]');
    return 1;
  }

  const started = nowMs();

  if (!skipCheck) {
    console.log('[cfw deploy] Running safety gate (`cfw check --fast`) before deployment...');
    const gateCode = cmdCheck(['--fast']);
    if (gateCode !== 0) {
      console.error('\n[cfw deploy] Aborted: safety gate failed. Fix errors or pass --skip-check only for emergencies.');
      return gateCode;
    }
    console.log('');
  } else {
    console.log('[cfw deploy] WARNING: --skip-check set, bypassing pre-deploy machine gate.');
  }

  if (target === 'cf' || target === 'all') {
    const code = deployCf();
    if (code !== 0) return code;
  }
  if (target === 'sg' || target === 'linux' || target === 'all') {
    const code = deployRemote(target === 'all' ? 'sg' : target);
    if (code !== 0) return code;
  }

  console.log(`\n[cfw deploy ${target}] Completed in ${formatMs(nowMs() - started)}`);
  return 0;
}

// ── init-env：从模板生成带强随机密钥的 server/cfw.env（外部贡献者零摩擦入口） ──
function cmdInitEnv(args) {
  const force = args.includes('--force');
  const src = path.join(ROOT, 'server', 'cfw.env.example');
  const dst = path.join(ROOT, 'server', 'cfw.env');
  if (!fs.existsSync(src)) {
    console.error('[cfw init-env] Missing server/cfw.env.example');
    return 1;
  }
  if (fs.existsSync(dst) && !force) {
    console.error('[cfw init-env] server/cfw.env already exists; refusing to overwrite (use --force to replace).');
    return 1;
  }
  const randHex = bytes => crypto.randomBytes(bytes).toString('hex');
  // CLUSTER_INTERNAL_SECRET 是任务口径名称，服务端实际变量名为 CLUSTER_INTERNAL_TOKEN，两者一并兼容。
  // 填充策略：优先写激活行；仅存在注释示例行时，取消该行的注释并填充（避免误改注释里的示例值）。
  const secretKeys = [
    { names: ['ADMIN_RESET_TOKEN'], value: randHex(24) },
    { names: ['SESSION_SECRET'], value: randHex(32) },
    { names: ['FEDERATION_SECRET'], value: randHex(32) },
    { names: ['CLUSTER_INTERNAL_SECRET', 'CLUSTER_INTERNAL_TOKEN'], value: randHex(32) },
    { names: ['TURN_SECRET'], value: randHex(32) }
  ];
  const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let text = fs.readFileSync(src, 'utf8');
  const filled = [];
  for (const item of secretKeys) {
    let done = false;
    for (const name of item.names) {
      const activeRe = new RegExp(`^([ \t]*${escapeRe(name)}[ \t]*=[ \t]*)[^\n]*$`, 'm');
      if (activeRe.test(text)) {
        text = text.replace(activeRe, (_m, prefix) => `${prefix}${item.value}`);
        filled.push(name);
        done = true;
        break;
      }
    }
    if (done) continue;
    for (const name of item.names) {
      const commentRe = new RegExp(`^([ \t]*)#[ \t]*${escapeRe(name)}[ \t]*=[^\n]*$`, 'm');
      if (commentRe.test(text)) {
        text = text.replace(commentRe, (_m, indent) => `${indent}${name}=${item.value}`);
        filled.push(name);
        break;
      }
    }
  }
  fs.writeFileSync(dst, text, { mode: 0o600 });
  console.log(`[cfw init-env] Wrote server/cfw.env (mode 600); generated: ${filled.join(', ') || '(none)'}`);
  console.log('[cfw init-env] Next: edit CFW_NODE_ID / CFW_PUBLIC_URL / TURN_URLS, then `node server/node-server.mjs`.');
  return 0;
}

// ── Version & Signed Release Manifest Engine ────────────────────────────────

function readVersionJson() {
  const filePath = path.join(ROOT, 'version.json');
  if (!fs.existsSync(filePath)) {
    throw new Error('Missing version.json at repo root');
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function formatVersionView(raw) {
  const gen = Number(raw.gen) || 0;
  const feature = Number(raw.feature) || 0;
  const patch = Number(raw.patch) || 0;
  const internal = Number(raw.internal) || 0;
  const external = `${gen}.${feature}${patch}`;
  const internalVersion = internal <= 9 ? `${gen}.${feature}${patch}${internal}` : `${gen}.${feature}${patch}.${internal}`;
  const semver = `${gen}.${feature}.${patch}`;
  const versionCode = gen * 10000 + feature * 1000 + patch * 100 + internal;
  return { ...raw, gen, feature, patch, internal, external, internalVersion, semver, versionCode };
}

function cmdVersion(args) {
  const sub = args[0];
  const raw = readVersionJson();
  const cur = formatVersionView(raw);

  if (!sub || sub === 'show' || sub === 'info') {
    console.log('\n[cfw version] Single Source of Truth (version.json)\n');
    printTable(
      ['FIELD', 'VALUE', 'MEANING'],
      [
        ['external', `v${cur.external}`, 'Public 3-digit version (4th internal digit hidden)'],
        ['internal', cur.internalVersion, 'Internal 4-digit version (0.000 scheme, digit 4 = issue iteration)'],
        ['semver', cur.semver, 'npm / electron-builder SemVer mapping'],
        ['versionCode', String(cur.versionCode), 'Android monotonic integer versionCode'],
        ['protocol', String(cur.protocol), 'Wire protocol version'],
        ['minClientVersion', `v${cur.minClientVersion}`, 'Minimum compatible client external version'],
        ['channel', cur.channel, 'Release channel'],
        ['releaseKeyId', cur.releaseKeyId || '-', 'Ed25519 signing key ID']
      ]
    );
    return 0;
  }

  if (sub === 'bump') {
    const dryRun = args.includes('--dry-run');
    const level = args.slice(1).find(a => !a.startsWith('--'));
    if (!['gen', 'feature', 'patch', 'internal'].includes(level)) {
      console.error('Usage: node scripts/cfw.mjs version bump <gen|feature|patch|internal> [--dry-run]');
      console.error('  gen      : Digit 1 (+1), resets feature/patch/internal to 0 (全换代升级)');
      console.error('  feature  : Digit 2 (+1), resets patch/internal to 0 (版本级完善更新)');
      console.error('  patch    : Digit 3 (+1), resets internal to 0 (已发布小更新)');
      console.error('  internal : Digit 4 (+1), external version UNCHANGED (内部问题处理迭代)');
      return 1;
    }

    const next = { ...raw };
    if (level === 'gen') {
      next.gen = cur.gen + 1;
      next.feature = 0;
      next.patch = 0;
      next.internal = 0;
    } else if (level === 'feature') {
      if (cur.feature >= 9) {
        console.error('[cfw version bump] feature is already 9; bump `gen` for generational upgrade.');
        return 1;
      }
      next.feature = cur.feature + 1;
      next.patch = 0;
      next.internal = 0;
    } else if (level === 'patch') {
      if (cur.patch >= 9) {
        console.error('[cfw version bump] patch is already 9; bump `feature` for version-level update.');
        return 1;
      }
      next.patch = cur.patch + 1;
      next.internal = 0;
    } else if (level === 'internal') {
      if (cur.internal >= 99) {
        console.error('[cfw version bump] internal iteration reached 99; bump `patch` instead.');
        return 1;
      }
      next.internal = cur.internal + 1;
    }

    const nv = formatVersionView(next);
    console.log(`[cfw version bump ${level}${dryRun ? ' --dry-run' : ''}]`);
    console.log(`  external    : v${cur.external} -> v${nv.external}${level === 'internal' ? ' (unchanged externally)' : ''}`);
    console.log(`  internal    : ${cur.internalVersion} -> ${nv.internalVersion}`);
    console.log(`  semver      : ${cur.semver} -> ${nv.semver}`);
    console.log(`  versionCode : ${cur.versionCode} -> ${nv.versionCode}`);

    if (dryRun) {
      console.log('\n(dry-run: no files modified)');
      return 0;
    }

    fs.writeFileSync(path.join(ROOT, 'version.json'), JSON.stringify(next, null, 2) + '\n', 'utf8');
    return cmdSync([]);
  }

  console.error(`Unknown version subcommand: ${sub}`);
  console.error('Usage: node scripts/cfw.mjs version [show|bump <gen|feature|patch|internal>]');
  return 1;
}

function getFlagValue(args, flagName, fallback = '') {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === flagName && i + 1 < args.length) return args[i + 1];
    if (a.startsWith(flagName + '=')) return a.slice(flagName.length + 1);
  }
  return fallback;
}

function sha256File(absPath) {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(absPath);
  hash.update(buf);
  return { sha256: hash.digest('hex'), size: buf.length };
}

function pickFirstExisting(candidates) {
  for (const rel of candidates) {
    const abs = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  }
  return '';
}

async function cmdRelease(args) {
  const dryRun = args.includes('--dry-run');
  const v = formatVersionView(readVersionJson());
  const defaultKeyPath = path.join(os.homedir(), '.cfw', 'release-signing-key.json');
  const keyPath = getFlagValue(args, '--key', defaultKeyPath);
  const notesZh = getFlagValue(args, '--notes', `Chat for World v${v.external} 正式更新`);
  const notesEn = getFlagValue(args, '--notes-en', `Chat for World v${v.external} release`);
  const outDir = path.resolve(ROOT, getFlagValue(args, '--out', 'dist/release'));
  const baseDownloadUrl = getFlagValue(
    args,
    '--base-url',
    `https://github.com/${v.repo}/releases/download/v${v.external}`
  ).replace(/\/+$/, '');

  if (!fs.existsSync(keyPath)) {
    console.error(`[cfw release] Signing key not found: ${keyPath}`);
    console.error('Generate an offline Ed25519 key outside git at ~/.cfw/release-signing-key.json first.');
    return 1;
  }

  const keyRec = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  if (!keyRec.privateKeyJwk && !keyRec.privateKeyPkcs8B64) {
    console.error(`[cfw release] Invalid signing key file (missing private key): ${keyPath}`);
    return 1;
  }
  if (v.releasePublicKeyX && keyRec.publicKeyX && v.releasePublicKeyX !== keyRec.publicKeyX) {
    console.error('[cfw release] Public key mismatch between signing key and version.json!');
    return 1;
  }

  // Discover built artifacts (explicit flags take priority; NEVER fall back to debug APK)
  const discovered = {
    'android-apk': getFlagValue(args, '--apk') || pickFirstExisting([
      'android/app/build/outputs/apk/release/app-release.apk'
    ]),
    'win-setup': getFlagValue(args, '--win-setup') || pickFirstExisting([
      `client/dist/chat-for-world-setup-${v.semver}.exe`
    ]),
    'win-portable': getFlagValue(args, '--win-portable') || pickFirstExisting([
      `client/dist/chat-for-world-portable-${v.semver}.exe`,
      `client/dist/chat-for-world-${v.semver}-win.zip`
    ]),
    'linux-appimage': getFlagValue(args, '--linux-appimage') || pickFirstExisting([
      `client/dist/chat-for-world-linux-${v.semver}.AppImage`
    ]),
    'mac-dmg': getFlagValue(args, '--mac-dmg') || pickFirstExisting([
      `client/dist/chat-for-world-mac-${v.semver}-universal.dmg`,
      `client/dist/chat-for-world-mac-${v.semver}-arm64.dmg`,
      `client/dist/chat-for-world-mac-${v.semver}-x64.dmg`
    ]),
    'mac-zip': getFlagValue(args, '--mac-zip') || pickFirstExisting([
      `client/dist/chat-for-world-mac-${v.semver}-universal.zip`,
      `client/dist/chat-for-world-mac-${v.semver}-arm64.zip`,
      `client/dist/chat-for-world-mac-${v.semver}-x64.zip`
    ])
  };

  const assets = {};
  for (const [key, absPath] of Object.entries(discovered)) {
    if (!absPath || !fs.existsSync(absPath)) continue;
    const { sha256, size } = sha256File(absPath);
    const fileName = path.basename(absPath);
    assets[key] = {
      fileName,
      size,
      sha256,
      url: `${baseDownloadUrl}/${fileName}`
    };
  }

  const CFWUpdater = require(path.join(ROOT, 'shared', 'updater.js'));
  const manifest = {
    schema: CFWUpdater.MANIFEST_SCHEMA,
    version: v.external,
    semver: v.semver,
    protocol: v.protocol,
    minClientVersion: v.minClientVersion,
    channel: v.channel,
    publishedAt: new Date().toISOString(),
    notes: {
      'zh-CN': notesZh,
      en: notesEn
    },
    assets,
    keyId: keyRec.keyId || v.releaseKeyId || 'cfw-release-v1',
    signature: ''
  };

  const payloadBytes = CFWUpdater.canonicalManifestBytes(manifest);
  const privKey = keyRec.privateKeyJwk
    ? crypto.createPrivateKey({ key: keyRec.privateKeyJwk, format: 'jwk' })
    : crypto.createPrivateKey({ key: Buffer.from(keyRec.privateKeyPkcs8B64, 'base64'), format: 'der', type: 'pkcs8' });
  const sigBuf = crypto.sign(null, Buffer.from(payloadBytes), privKey);
  manifest.signature = sigBuf.toString('base64');

  // Self-verify right away using shared/updater.js
  const verifyRes = await CFWUpdater.verifyManifestSignature(manifest, {
    publicKeyX: v.releasePublicKeyX || keyRec.publicKeyX,
    publicKeySpkiB64: v.releasePublicKeySpkiB64 || keyRec.publicKeySpkiB64
  });
  if (!verifyRes.verified) {
    console.error(`[cfw release] FATAL: Self-verification failed (${verifyRes.reason})`);
    return 1;
  }

  console.log(`\n[cfw release${dryRun ? ' --dry-run' : ''}] Signed v${v.external} (internal ${v.internalVersion} hidden from manifest)`);
  console.log(`  Ed25519 self-verify : PASS (keyId=${manifest.keyId})`);
  console.log(`  Assets hashed       : ${Object.keys(assets).length} (${Object.keys(assets).join(', ') || 'none'})`);

  if (!dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'release-manifest.json');
    fs.writeFileSync(outFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log(`  Manifest written    : ${relPath(outFile)}`);
    const sumLines = Object.values(assets)
      .filter(a => a && a.sha256 && a.fileName)
      .sort((a, b) => a.fileName.localeCompare(b.fileName))
      .map(a => `${a.sha256}  ${a.fileName}`);
    const sumsFile = path.join(outDir, 'SHA256SUMS.txt');
    fs.writeFileSync(sumsFile, sumLines.length ? sumLines.join('\n') + '\n' : '', 'utf8');
    console.log(`  Checksums written   : ${relPath(sumsFile)} (${sumLines.length} asset(s))`);
    console.log(`\nNext steps:`);
    console.log(`  1. git tag v${v.external} && git push origin v${v.external}`);
    console.log(`  2. Upload release-manifest.json + SHA256SUMS.txt + built artifacts to GitHub Release v${v.external}`);
    console.log(`  3. Optionally mirror manifest to server via POST /admin/release-manifest`);
  } else {
    console.log('\n(dry-run: manifest not written)');
  }
  return 0;
}

// ── Main Dispatch ────────────────────────────────────────────────────────────

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    return cmdHelp();
  }
  switch (cmd) {
    case 'doctor': return await cmdDoctor();
    case 'sync': return cmdSync(rest);
    case 'check': return cmdCheck(rest);
    case 'new': return cmdNew(rest);
    case 'build': return cmdBuild(rest);
    case 'init-env': return cmdInitEnv(rest);
    case 'deploy': return cmdDeploy(rest);
    case 'version': return cmdVersion(rest);
    case 'release': return await cmdRelease(rest);
    default:
      console.error(`[cfw] Unknown command: ${cmd}\n`);
      cmdHelp();
      return 1;
  }
}

process.exit(await main());
