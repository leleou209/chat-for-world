// Windows Wrangler OAuth helper: use a project-local cache and prefer IPv4 for localhost.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
process.env.XDG_CONFIG_HOME = path.join(here, '.wrangler-auth');
process.env.WRANGLER_SEND_METRICS = 'false';
process.env.WRANGLER_SEND_ERROR_REPORTS = 'false';

const wrangler = path.join(here, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const result = spawnSync(process.execPath, ['--dns-result-order=ipv4first', wrangler, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: process.env
});
process.exit(result.status ?? 1);
