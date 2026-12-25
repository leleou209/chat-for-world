// chat for world · S3 /console 运维可观测性与服主自助诊断台门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker, { AdminDO } from '../server/src/worker.js';
import { namespaceFor } from './lib/server-doubles.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const env = {
  ADMIN_RESET_TOKEN: 'super-secret-admin-tok-s3',
  SESSION_SECRET: 'super-secret-session-s3',
  TURN_URLS: 'turn:turn.example.com:3478',
  TURN_SECRET: 'super-secret-turn-s3',
  CFW_ENV: 'production',
  NODE_MUX_SUPPORTED: '1',
  ADMIN: namespaceFor(AdminDO)
};

// 1. Unauthenticated must 401
const r401 = await worker.fetch(new Request('https://cfw.local/admin/diagnostics'), env);
assert.equal(r401.status, 401);

// 2. Authenticated returns complete sanitized diagnostics with ZERO secret leaks
const r200 = await worker.fetch(new Request('https://cfw.local/admin/diagnostics', {
  headers: { 'x-admin-token': env.ADMIN_RESET_TOKEN }
}), env);
assert.equal(r200.status, 200);
const raw = await r200.text();
assert.ok(!raw.includes(env.ADMIN_RESET_TOKEN), 'diagnostics must NEVER leak ADMIN_RESET_TOKEN');
assert.ok(!raw.includes(env.SESSION_SECRET), 'diagnostics must NEVER leak SESSION_SECRET');
assert.ok(!raw.includes(env.TURN_SECRET), 'diagnostics must NEVER leak TURN_SECRET');
const data = JSON.parse(raw);
assert.equal(data.ok, true);
assert.equal(data.status, 'healthy');
assert.equal(data.configChecks.sessionSecretSet, true);
assert.equal(data.configChecks.turnConfigured, true);
assert.ok(data.configChecks.turnSources.includes('coturn'));
assert.equal(data.configChecks.muxWsSupported, true);

// 3. Missing SESSION_SECRET in production triggers critical warning
const rWarn = await worker.fetch(new Request('https://cfw.local/admin/diagnostics', {
  headers: { 'x-admin-token': env.ADMIN_RESET_TOKEN }
}), { ...env, SESSION_SECRET: '' });
const warnData = await rWarn.json();
assert.equal(warnData.status, 'critical');
assert.ok(warnData.warnings.some(w => w.code === 'missing_session_secret'));

// 4. /console HTML wires self-diag & audit filter/export cleanly
const consoleHtml = fs.readFileSync(path.join(ROOT, 'admin-console', 'index.html'), 'utf8');
assert.ok(consoleHtml.includes('btnRunSelfDiag') && consoleHtml.includes('/admin/diagnostics'));
assert.ok(consoleHtml.includes('auditFilterInput') && consoleHtml.includes('btnExportAuditJson'));

console.log(JSON.stringify({ ok: true, checks: 4, status: data.status, warnStatus: warnData.status }, null, 2));
