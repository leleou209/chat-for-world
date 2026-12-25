#!/usr/bin/env node
// chat for world · Linux Node 节点数据目录一键备份 / 校验 / 无损恢复工具（零外部依赖，Node 22+）
// 用法：
//   node scripts/node-backup.mjs backup  --data-dir ./server/data --out ./cfw-node-backup.json
//   node scripts/node-backup.mjs verify  --file ./cfw-node-backup.json
//   node scripts/node-backup.mjs restore --file ./cfw-node-backup.json --data-dir ./server/data

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SCHEMA = 'cfw-node-backup/v1';

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isSafeRelPath(rel) {
  if (!rel || typeof rel !== 'string') return false;
  if (path.isAbsolute(rel) || rel.includes('\0')) return false;
  const norm = rel.replace(/\\/g, '/');
  if (norm.startsWith('/') || norm.startsWith('../') || norm.includes('/../') || norm === '..') return false;
  return true;
}

function walkDataFiles(rootDir, curDir = rootDir, out = []) {
  if (!fs.existsSync(curDir)) return out;
  const entries = fs.readdirSync(curDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (e.name.endsWith('.tmp') || e.name.endsWith('.lock')) continue;
    const full = path.join(curDir, e.name);
    if (e.isDirectory()) walkDataFiles(rootDir, full, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

export function createNodeBackup(dataDir, outFile) {
  const absData = path.resolve(dataDir);
  if (!fs.existsSync(absData)) throw new Error(`Data directory not found: ${absData}`);
  const files = walkDataFiles(absData);
  const items = [];
  for (const f of files) {
    const rel = path.relative(absData, f).replace(/\\/g, '/');
    if (!isSafeRelPath(rel)) continue;
    const buf = fs.readFileSync(f);
    items.push({
      path: rel,
      size: buf.length,
      sha256: sha256Hex(buf),
      b64: buf.toString('base64')
    });
  }
  const manifestHash = sha256Hex(Buffer.from(JSON.stringify(items.map(i => [i.path, i.sha256, i.size]))));
  const bundle = {
    schema: SCHEMA,
    createdAt: new Date().toISOString(),
    fileCount: items.length,
    manifestSha256: manifestHash,
    files: items
  };
  const absOut = path.resolve(outFile);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const tmp = absOut + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(bundle, null, 2), 'utf8');
  fs.renameSync(tmp, absOut);
  return { ok: true, outFile: absOut, fileCount: items.length, manifestSha256: manifestHash };
}

export function verifyNodeBackup(bundleFile) {
  const abs = path.resolve(bundleFile);
  const bundle = JSON.parse(fs.readFileSync(abs, 'utf8'));
  if (!bundle || bundle.schema !== SCHEMA || !Array.isArray(bundle.files)) {
    return { ok: false, error: 'invalid_schema' };
  }
  for (const item of bundle.files) {
    if (!item || !isSafeRelPath(item.path) || typeof item.b64 !== 'string') {
      return { ok: false, error: `unsafe_or_invalid_entry:${item && item.path}` };
    }
    const buf = Buffer.from(item.b64, 'base64');
    if (sha256Hex(buf) !== item.sha256) {
      return { ok: false, error: `checksum_mismatch:${item.path}` };
    }
  }
  const expectedManifest = sha256Hex(Buffer.from(JSON.stringify(bundle.files.map(i => [i.path, i.sha256, i.size]))));
  if (expectedManifest !== bundle.manifestSha256) {
    return { ok: false, error: 'manifest_checksum_mismatch' };
  }
  return { ok: true, fileCount: bundle.files.length, manifestSha256: bundle.manifestSha256 };
}

export function restoreNodeBackup(bundleFile, targetDir) {
  const verified = verifyNodeBackup(bundleFile);
  if (!verified.ok) throw new Error(`Backup verification failed: ${verified.error}`);
  const bundle = JSON.parse(fs.readFileSync(path.resolve(bundleFile), 'utf8'));
  const absTarget = path.resolve(targetDir);
  fs.mkdirSync(absTarget, { recursive: true });
  for (const item of bundle.files) {
    const dest = path.resolve(absTarget, item.path);
    if (!dest.startsWith(absTarget + path.sep) && dest !== absTarget) {
      throw new Error(`Path traversal blocked: ${item.path}`);
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = dest + '.tmp';
    fs.writeFileSync(tmp, Buffer.from(item.b64, 'base64'));
    fs.renameSync(tmp, dest);
  }
  return { ok: true, targetDir: absTarget, restoredCount: bundle.files.length, manifestSha256: bundle.manifestSha256 };
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[k] = v;
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  try {
    if (cmd === 'backup') {
      console.log(JSON.stringify(createNodeBackup(flags['data-dir'] || 'server/data', flags.out || 'cfw-node-backup.json'), null, 2));
    } else if (cmd === 'verify') {
      const res = verifyNodeBackup(flags.file);
      console.log(JSON.stringify(res, null, 2));
      if (!res.ok) process.exit(1);
    } else if (cmd === 'restore') {
      console.log(JSON.stringify(restoreNodeBackup(flags.file, flags['data-dir'] || 'server/data'), null, 2));
    } else {
      console.error('Usage: node scripts/node-backup.mjs <backup|verify|restore> [--data-dir DIR] [--out FILE] [--file FILE]');
      process.exit(2);
    }
  } catch (err) {
    console.error(err.message || err);
    process.exit(1);
  }
}
