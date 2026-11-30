// chat for world · Linux 底座本地 mods/ 高速热刷新加载器（仅由 node-server.mjs 与测试引入，绝不进入 CF Worker 打包树）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const MOD_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

export const RESERVED_MOD_IDS = Object.freeze(new Set([
  // Level 0 Core
  'core-im',
  // Level 1 System
  'cluster-topology',
  'server-cluster',
  'trust-wall',
  // Level 2 Built-in
  'quota-guard',
  'offline-mailbox',
  'cloud-drive',
  'media-relay',
  'ai-bot'
]));

function isSubPath(parentReal, childReal) {
  const prefix = parentReal.endsWith(path.sep) ? parentReal : parentReal + path.sep;
  return childReal.startsWith(prefix);
}

function clampTimeoutMs(v, fallback = 8000) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(500, Math.min(15000, Math.floor(n)));
}

function sanitizeRoutes(id, rawRoutes) {
  const prefix = `/plugins/${id}/`;
  if (!Array.isArray(rawRoutes) || !rawRoutes.length) {
    return [`/plugins/${id}/*`];
  }
  const cleaned = [];
  for (const r of rawRoutes) {
    const s = String(r || '').trim();
    if (!s) continue;
    if (s === `/plugins/${id}` || s.startsWith(prefix)) {
      cleaned.push(s.slice(0, 128));
    } else if (s.startsWith('/')) {
      cleaned.push(`/plugins/${id}${s}`.slice(0, 128));
    }
    if (cleaned.length >= 32) break;
  }
  return cleaned.length ? cleaned : [`/plugins/${id}/*`];
}

/**
 * 创建 Linux 本地 mods/ 目录热扫描与隔离加载器。
 * - 严格 realpath 沙箱限制，杜绝符号链接或 `..` 逃逸目录。
 * - 自动校验 mod.json 元数据、保留 ID 冲突与导出的 handle(request, ctx) 函数。
 * - 计算 mod.json + 入口源码的 SHA-256，内容或 mtime 变化时通过查询串防缓存热重载。
 * - 单个模块语法/运行加载错误完全隔离记录至 errors，绝不影响其他模块或崩溃主服务。
 */
export function createLinuxModLoader(modsDirInput) {
  const resolvedDir = path.resolve(String(modsDirInput || ''));
  fs.mkdirSync(resolvedDir, { recursive: true });
  const realRoot = fs.realpathSync(resolvedDir);

  let loaded = new Map(); // id -> modRecord
  let lastReloadAt = null;
  let reloadDurationMs = 0;
  let lastErrors = [];
  let inFlight = null;

  async function doScanAndReload() {
    const t0 = Date.now();
    fs.mkdirSync(realRoot, { recursive: true });
    const nextLoaded = new Map();
    const added = [];
    const updated = [];
    const unchanged = [];
    const removed = [];
    const errors = [];
    let scanned = 0;

    let dirEntries = [];
    try {
      dirEntries = fs.readdirSync(realRoot, { withFileTypes: true });
    } catch (err) {
      errors.push({ dir: '.', id: null, error: `failed to read modsDir: ${String((err && err.message) || err)}` });
    }

    for (const dirent of dirEntries) {
      if (!dirent || !dirent.name || dirent.name.startsWith('.')) continue;
      const fullPath = path.join(realRoot, dirent.name);
      let st;
      try {
        st = fs.statSync(fullPath);
      } catch (err) {
        errors.push({ dir: dirent.name, id: null, error: `stat failed: ${String((err && err.message) || err)}` });
        continue;
      }
      if (!st.isDirectory()) continue;
      scanned += 1;

      let modId = null;
      try {
        const realDir = fs.realpathSync(fullPath);
        if (!isSubPath(realRoot, realDir)) {
          throw new Error('mod directory escapes modsDir boundary');
        }

        const manifestPath = path.join(realDir, 'mod.json');
        if (!fs.existsSync(manifestPath)) {
          throw new Error('missing mod.json');
        }
        const manifestRealPath = fs.realpathSync(manifestPath);
        if (!isSubPath(realDir, manifestRealPath) || !isSubPath(realRoot, manifestRealPath)) {
          throw new Error('mod.json escapes mod directory boundary');
        }
        const manifestStat = fs.statSync(manifestRealPath);
        const manifestRaw = fs.readFileSync(manifestRealPath);
        let manifest;
        try {
          manifest = JSON.parse(manifestRaw.toString('utf8'));
        } catch (parseErr) {
          throw new Error(`invalid mod.json: ${String((parseErr && parseErr.message) || parseErr)}`);
        }
        if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
          throw new Error('mod.json must be a JSON object');
        }

        modId = String(manifest.id || '').trim().toLowerCase();
        if (!MOD_ID_RE.test(modId)) {
          throw new Error(`invalid mod id '${modId}' (must match ${MOD_ID_RE.source})`);
        }
        if (RESERVED_MOD_IDS.has(modId)) {
          throw new Error(`mod id '${modId}' is reserved`);
        }
        if (nextLoaded.has(modId)) {
          throw new Error(`duplicate mod id '${modId}' across directories`);
        }

        const entryRel = String(manifest.entry || 'index.mjs').trim();
        if (
          !entryRel
          || entryRel.includes('\0')
          || entryRel.includes('..')
          || path.isAbsolute(entryRel)
          || entryRel.startsWith('/')
          || entryRel.startsWith('\\')
        ) {
          throw new Error(`invalid entry path '${entryRel}'`);
        }

        const entryCandidate = path.resolve(realDir, entryRel);
        if (!fs.existsSync(entryCandidate)) {
          throw new Error(`entry file not found: ${entryRel}`);
        }
        const entryRealPath = fs.realpathSync(entryCandidate);
        if (!isSubPath(realDir, entryRealPath) || !isSubPath(realRoot, entryRealPath)) {
          throw new Error('entry file escapes mod directory boundary');
        }
        const entryStat = fs.statSync(entryRealPath);
        if (!entryStat.isFile()) {
          throw new Error(`entry path is not a file: ${entryRel}`);
        }

        const entryRaw = fs.readFileSync(entryRealPath);
        const sha256 = crypto
          .createHash('sha256')
          .update(manifestRaw)
          .update('\n')
          .update(entryRaw)
          .digest('hex');
        const mtimeMs = Math.max(Math.floor(manifestStat.mtimeMs), Math.floor(entryStat.mtimeMs));

        const prev = loaded.get(modId);
        if (prev && prev.sha256 === sha256 && prev.mtimeMs === mtimeMs && prev.entryRealPath === entryRealPath) {
          nextLoaded.set(modId, prev);
          unchanged.push(modId);
          continue;
        }

        // 动态导入并带 mtime + sha256 查询参数绕过 Node ESM 模块缓存实现原地热更新
        const fileUrl = pathToFileURL(entryRealPath);
        fileUrl.searchParams.set('v', `${mtimeMs}-${sha256.slice(0, 12)}`);
        const imported = await import(fileUrl.href);
        const modExport = (imported && imported.default && typeof imported.default === 'object')
          ? imported.default
          : imported;
        const handleFn = (modExport && typeof modExport.handle === 'function')
          ? modExport.handle
          : (imported && typeof imported.handle === 'function' ? imported.handle : null);
        if (typeof handleFn !== 'function') {
          throw new Error('mod entry must export handle(request, ctx) function');
        }

        const trustLevel = manifest.trustLevel === 'green' ? 'green' : 'yellow';
        const yellowReason = trustLevel === 'yellow'
          ? String(manifest.yellowReason || '本地外部扩展模块（需管理员显式启用并接受信任审计）').trim().slice(0, 200)
          : null;

        const record = {
          contractVersion: Number((modExport && modExport.contractVersion) || manifest.contractVersion || 1),
          id: modId,
          name: String(manifest.name || (modExport && modExport.name) || modId).trim().slice(0, 80),
          version: String(manifest.version || (modExport && modExport.version) || '1.0.0').trim().slice(0, 32),
          tier: 2,
          source: 'linux-local',
          category: String(manifest.category || (modExport && modExport.category) || 'custom').trim().slice(0, 40),
          trustLevel,
          yellowReason,
          description: String(manifest.description || (modExport && modExport.description) || '').trim().slice(0, 300),
          routes: sanitizeRoutes(modId, manifest.routes || (modExport && modExport.routes)),
          timeoutMs: clampTimeoutMs(
            (modExport && modExport.timeoutMs !== undefined) ? modExport.timeoutMs : manifest.timeoutMs,
            8000
          ),
          sha256,
          mtimeMs,
          dirName: dirent.name,
          entryRealPath,
          loadedAt: Date.now(),
          handle: handleFn
        };

        nextLoaded.set(modId, record);
        if (prev) updated.push(modId);
        else added.push(modId);
      } catch (err) {
        errors.push({
          dir: dirent.name,
          id: modId,
          error: String((err && err.message) || err)
        });
      }
    }

    for (const prevId of loaded.keys()) {
      if (!nextLoaded.has(prevId)) removed.push(prevId);
    }

    loaded = nextLoaded;
    lastReloadAt = Date.now();
    reloadDurationMs = Math.max(0, lastReloadAt - t0);
    lastErrors = errors.slice();

    return {
      ok: true,
      modsDir: realRoot,
      scanned,
      loadedCount: loaded.size,
      added,
      updated,
      removed,
      unchanged,
      errors,
      lastReloadAt,
      durationMs: reloadDurationMs
    };
  }

  return {
    modsDir: realRoot,
    async scanAndReload() {
      if (inFlight) {
        await inFlight.catch(() => {});
      }
      const p = doScanAndReload();
      inFlight = p;
      try {
        return await p;
      } finally {
        if (inFlight === p) inFlight = null;
      }
    },
    listMods() {
      return [...loaded.values()].map(m => ({ ...m }));
    },
    getMod(id) {
      const key = String(id || '').trim().toLowerCase();
      return loaded.get(key) || null;
    },
    getStatus() {
      return {
        supportsLocalReload: true,
        modsDir: realRoot,
        lastReloadAt,
        reloadDurationMs,
        loadedCount: loaded.size,
        errors: lastErrors.slice()
      };
    }
  };
}
