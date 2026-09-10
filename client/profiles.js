// chat for world · 本地账号目录（每个账号使用独立 userData 与加密密钥）
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const PREFIX = 'chat-for-world-client';
const DEFAULT_ID = 'default';

function sanitizeId(value) {
  const id = String(value || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return id || DEFAULT_ID;
}

function appDataDir() { return app.getPath('appData'); }
function dirFor(id) {
  const safe = sanitizeId(id);
  return safe === DEFAULT_ID
    ? path.join(appDataDir(), PREFIX)
    : path.join(appDataDir(), PREFIX + '-' + safe);
}
function manifestPath(id) { return path.join(dirFor(id), 'profile.json'); }

function readManifest(id) {
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath(id), 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) { return {}; }
}

function ensure(id, patch = {}) {
  const safe = sanitizeId(id);
  const dir = dirFor(safe);
  fs.mkdirSync(dir, { recursive: true });
  const current = readManifest(safe);
  const next = {
    id: safe,
    label: patch.label || current.label || (safe === DEFAULT_ID ? '默认账号' : safe),
    nick: patch.nick !== undefined ? patch.nick : (current.nick || null),
    createdAt: current.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  fs.writeFileSync(manifestPath(safe), JSON.stringify(next, null, 2));
  return next;
}

function list(activeId) {
  const active = sanitizeId(activeId);
  const result = [];
  let names = [];
  try { names = fs.readdirSync(appDataDir(), { withFileTypes: true }); } catch (e) { names = []; }
  names.forEach(entry => {
    if (!entry.isDirectory()) return;
    if (entry.name !== PREFIX && !entry.name.startsWith(PREFIX + '-')) return;
    const id = entry.name === PREFIX ? DEFAULT_ID : sanitizeId(entry.name.slice(PREFIX.length + 1));
    const dir = dirFor(id);
    if (!fs.existsSync(path.join(dir, 'store.json')) && !fs.existsSync(path.join(dir, 'app-state.json')) && id !== active) return;
    const m = readManifest(id);
    result.push({
      id,
      label: m.label || (id === DEFAULT_ID ? '默认账号' : id),
      nick: m.nick || null,
      active: id === active,
      hasIdentity: fs.existsSync(path.join(dir, 'store.json'))
    });
  });
  if (!result.some(p => p.id === active)) result.push(ensure(active));
  result.sort((a, b) => Number(b.active) - Number(a.active) || String(a.label).localeCompare(String(b.label), 'zh-CN'));
  return result;
}

function idFromArg(argv) {
  const arg = (argv || process.argv).find(a => a.startsWith('--cfw-profile='));
  return sanitizeId(arg ? arg.slice('--cfw-profile='.length) : DEFAULT_ID);
}

module.exports = { DEFAULT_ID, sanitizeId, dirFor, ensure, list, idFromArg };
