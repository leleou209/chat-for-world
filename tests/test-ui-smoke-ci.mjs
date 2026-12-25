// chat for world · S4 真实 UI 构建产物冒烟 + 实时节点 /health /console /app 页面校验 + Linux 节点一键备份恢复门禁
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createNodeBackup, verifyNodeBackup, restoreNodeBackup } from '../scripts/node-backup.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on('error', reject);
  });
}

function assertInlineScriptsParse(html, label) {
  const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  let count = 0;
  while ((m = re.exec(html)) !== null) {
    const body = m[1].trim();
    if (!body) continue;
    new vm.Script(body, { filename: `${label}-script-${++count}.js` });
  }
  assert.ok(count > 0, `${label}: expected at least 1 parseable inline script`);
  return count;
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfw-s4-smoke-'));
const dataDir = path.join(tmpDir, 'data');
fs.mkdirSync(dataDir, { recursive: true });
let child = null;

try {
  // 1. Verify mobile-ui build artifacts parse cleanly with zero syntax errors
  const f7JsPath = path.join(ROOT, 'mobile', 'ui', 'f7-ui.js');
  const f7CssPath = path.join(ROOT, 'mobile', 'ui', 'f7-ui.css');
  const mobHtml = fs.readFileSync(path.join(ROOT, 'mobile', 'index.html'), 'utf8');
  assert.ok(fs.existsSync(f7JsPath) && fs.statSync(f7JsPath).size > 50_000, 'mobile/ui/f7-ui.js missing or too small');
  assert.ok(fs.existsSync(f7CssPath) && fs.statSync(f7CssPath).size > 10_000, 'mobile/ui/f7-ui.css missing or too small');
  new vm.Script(fs.readFileSync(f7JsPath, 'utf8'), { filename: 'mobile/ui/f7-ui.js' });
  const scriptSrcs = [...mobHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map(x => x[1]);
  assert.ok(scriptSrcs.length >= 10, 'mobile/index.html missing expected script tags');
  for (const src of scriptSrcs) {
    if (/^https?:/.test(src)) continue;
    assert.ok(fs.existsSync(path.join(ROOT, 'mobile', src)), `mobile/index.html broken script ref: ${src}`);
  }

  // 2. Boot real Linux Node micro-server and smoke-test /health, /version, /console, /app
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [path.join(ROOT, 'server', 'node-server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      CFW_ENV: 'dev',
      ADMIN_RESET_TOKEN: 's4-smoke-admin-token',
      SESSION_SECRET: 's4-smoke-session-secret'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${baseUrl}/health`);
      if (r.ok) { ready = true; break; }
    } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  assert.ok(ready, 'Temporary Linux Node server failed to become healthy');

  const health = await (await fetch(`${baseUrl}/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.capabilities.muxWs, true);

  const consoleRes = await fetch(`${baseUrl}/console`);
  assert.equal(consoleRes.status, 200);
  const consoleHtml = await consoleRes.text();
  assert.ok(consoleHtml.includes('btnRunSelfDiag'), '/console missing self-diagnostics button');
  assertInlineScriptsParse(consoleHtml, 'console');

  // Enable web-app mod via admin API and smoke-test /app zero-storage HTML
  const enableRes = await fetch(`${baseUrl}/admin/mods/toggle`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 's4-smoke-admin-token' },
    body: JSON.stringify({ id: 'web-app', enabled: true })
  });
  assert.equal(enableRes.status, 200);
  const appRes = await fetch(`${baseUrl}/app`);
  assert.equal(appRes.status, 200);
  const appHtml = await appRes.text();
  assert.ok(!/\b(document\.cookie|localStorage|indexedDB)\b/.test(appHtml), '/app must never contain forbidden storage APIs');
  assertInlineScriptsParse(appHtml, 'web-app');

  // 3. Test scripts/node-backup.mjs full backup -> verify -> tamper reject -> restore cycle
  const srcDir = path.join(tmpDir, 'node-src');
  fs.mkdirSync(path.join(srcDir, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'admin.json'), JSON.stringify({ rank: 1, ok: true }));
  fs.writeFileSync(path.join(srcDir, 'nested', 'shard-1.json'), JSON.stringify({ users: 42 }));
  const bakFile = path.join(tmpDir, 'node-bak.json');
  const created = createNodeBackup(srcDir, bakFile);
  assert.equal(created.fileCount, 2);
  assert.equal(verifyNodeBackup(bakFile).ok, true);

  // Tamper test
  const tamperedFile = path.join(tmpDir, 'node-bak-tampered.json');
  const rawBak = JSON.parse(fs.readFileSync(bakFile, 'utf8'));
  rawBak.files[0].b64 = Buffer.from('tampered').toString('base64');
  fs.writeFileSync(tamperedFile, JSON.stringify(rawBak));
  assert.equal(verifyNodeBackup(tamperedFile).ok, false);

  // Restore test
  const restoreDir = path.join(tmpDir, 'node-restored');
  const restored = restoreNodeBackup(bakFile, restoreDir);
  assert.equal(restored.restoredCount, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(restoreDir, 'nested', 'shard-1.json'), 'utf8')), { users: 42 });

  console.log(JSON.stringify({ ok: true, mobileScripts: scriptSrcs.length, liveServerPort: port, backupRestored: restored.restoredCount }, null, 2));
} finally {
  if (child && !child.killed) {
    try { child.kill('SIGTERM'); } catch {}
  }
  await new Promise(r => setTimeout(r, 200));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
