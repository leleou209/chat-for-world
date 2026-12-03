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

function readManifest(id, dir) {
  try {
    const filePath = path.join(dir || dirFor(id), 'profile.json');
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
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
    // 目录定位必须使用真实目录名，不能重算 sanitizeId（非 ASCII/非法字符会指向不存在的规范目录）。
    const rawId = entry.name === PREFIX ? DEFAULT_ID : entry.name.slice(PREFIX.length + 1);
    const id = sanitizeId(rawId);
    const dir = path.join(appDataDir(), entry.name);
    if (!fs.existsSync(path.join(dir, 'store.json')) && !fs.existsSync(path.join(dir, 'app-state.json')) && id !== active) return;
    const m = readManifest(id, dir);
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

function explicitlySelected(argv) {
  return (argv || process.argv).some(a => typeof a === 'string' && a.startsWith('--cfw-profile='));
}

// 防止因 productName 大小写或版本打包路径变更导致默认本地账户目录漂移：
// 若规范目录 <appData>/chat-for-world-client 尚无身份/状态文件，自动扫描历史遗留目录
// （chat for world / Chat for World）并无损复制迁移核心数据（保留旧目录作为额外保险）。
function copyRecursiveSafe(src, dst) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursiveSafe(path.join(src, entry), path.join(dst, entry));
    }
    return;
  }
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function migrateLegacyDefaultDir() {
  try {
    const targetDir = dirFor(DEFAULT_ID);
    const hasTargetData = fs.existsSync(path.join(targetDir, 'store.json')) || fs.existsSync(path.join(targetDir, 'app-state.json'));
    if (hasTargetData) return { migrated: false, reason: 'already_present' };

    const base = appDataDir();
    const legacyNames = ['chat for world', 'Chat for World'];
    const dataItems = ['store.json', 'store.json.bak', 'app-state.json', 'app-state.json.bak', 'profile.json', 'attachments'];
    for (const name of legacyNames) {
      const candidate = path.join(base, name);
      if (candidate.toLowerCase() === targetDir.toLowerCase()) continue;
      if (!fs.existsSync(candidate)) continue;
      const hasLegacyData = fs.existsSync(path.join(candidate, 'store.json')) || fs.existsSync(path.join(candidate, 'app-state.json'));
      if (!hasLegacyData) continue;
      fs.mkdirSync(targetDir, { recursive: true });
      for (const item of dataItems) {
        const src = path.join(candidate, item);
        if (fs.existsSync(src)) {
          try { copyRecursiveSafe(src, path.join(targetDir, item)); } catch (_) {}
        }
      }
      return { migrated: true, from: name };
    }
  } catch (_) {}
  return { migrated: false, reason: 'none' };
}

module.exports = { DEFAULT_ID, sanitizeId, dirFor, ensure, list, idFromArg, explicitlySelected, migrateLegacyDefaultDir };
