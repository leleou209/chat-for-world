#!/usr/bin/env node
// Chat for World · Official Standalone Mod Release Packager (`mods-v*`)
// Zero third-party dependencies (Node 22+ + system tar/zip).
// Discovers:
//   1. External hot-loadable mod directories under `mods/*` and `server/mods-example/*`
//   2. Official dual-runtime built-in mods from `server/src/mods/index.js`
// Outputs to `--out <dir>` (default `dist/mods-release`):
//   - Per-mod archives: `cfw-mod-<id>-<tag>.tar.gz` (+ `.zip` when zip/powershell available)
//   - `mods-catalog.json` (machine-readable catalog with privacy tiers & SHA-256)
//   - `SHA256SUMS.txt`
//   - `RELEASE_NOTES.md` (ready for GitHub Release body)

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function getFlag(name, fallback = '') {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && i + 1 < args.length) return args[i + 1];
    if (args[i].startsWith(name + '=')) return args[i].slice(name.length + 1);
  }
  return fallback;
}

function sha256File(absPath) {
  const buf = fs.readFileSync(absPath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length
  };
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function createTarGz(parentDir, folderName, outFile) {
  const res = spawnSync('tar', ['-czf', outFile, '-C', parentDir, folderName], { encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`tar failed for ${folderName}: ${res.stderr || res.stdout || res.error}`);
  }
}

function createZip(parentDir, folderName, outFile) {
  if (process.platform === 'win32') {
    const src = path.join(parentDir, folderName);
    const res = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', `Compress-Archive -Path '${src.replace(/'/g, "''")}' -DestinationPath '${outFile.replace(/'/g, "''")}' -Force`],
      { encoding: 'utf8' }
    );
    return res.status === 0 && fs.existsSync(outFile);
  }
  const res = spawnSync('zip', ['-rq', outFile, folderName], { cwd: parentDir, encoding: 'utf8' });
  return res.status === 0 && fs.existsSync(outFile);
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function trustBadge(level) {
  if (level === 'green') return '🟢 隐私绿标 (Zero-Leak)';
  if (level === 'red') return '🔴 高权限红标 (High-Trust)';
  return '🟡 降半档黄标 (Half-Tier Disclosure)';
}

function buildModReadme(meta, tag) {
  const isHotload = meta.distribution === 'linux-hotload';
  const installBlock = isHotload
    ? `## 安装方式（Linux 热加载，免重启）

1. 将本压缩包解压到服务端 \`CFW_MODS_DIR\`（默认 \`/data/mods/\`），确保目录结构为：
   \`\`\`text
   /data/mods/${meta.id}/
   ├── mod.json
   └── ${meta.entry || 'index.mjs'}
   \`\`\`
2. 在 \`/console\` 管理台 → **插件与 Mod** 点击 **热重载本地 Mod**（或调用 \`POST /admin/mods/reload\`），再开启开关即可生效。`
    : `## 启用与使用方式（双底座官方 Mod）

本模块已随 Chat for World 服务端核心内置（默认关闭，遵守「知情自选」原则），同时以独立源码包随 \`${tag}\` 发布便于审计、二次开发或单独归档：

- **Linux Node / Cloudflare Workers 管理员**：直接在 \`/console\` 管理台 → **插件与 Mod** 一键启用并配置参数；
- **源码审计与定制**：解压本包即可查看完整单文件零依赖源码（\`${meta.sourceFile}\`）与 \`mod.json\` 声明。`;

  return `# Chat for World Mod — ${meta.name} (\`${meta.id}\`)

- **Mod ID**: \`${meta.id}\`
- **Version**: \`${meta.version}\` (Release \`${tag}\`)
- **Distribution**: \`${meta.distribution}\`
- **Privacy Tier**: ${trustBadge(meta.trustLevel)}
${meta.halfTierNotice ? `- **Half-Tier Notice**: ${meta.halfTierNotice}\n` : ''}${meta.yellowReason ? `- **Disclosure**: ${meta.yellowReason}\n` : ''}
## 简介

${meta.description || 'Chat for World ModContract v1 扩展模块。'}

${Array.isArray(meta.routes) && meta.routes.length ? `## 路由端点\n\n${meta.routes.map(r => `- \`${r}\``).join('\n')}\n` : ''}
${installBlock}
`;
}

async function main() {
  const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const repo = String(versionJson.repo || 'leleou209/chat-for-world').trim();
  const tag = getFlag('--tag', 'mods-v1.0').trim();
  const outDir = path.resolve(ROOT, getFlag('--out', 'dist/mods-release'));
  const baseUrl = getFlag('--base-url', `https://github.com/${repo}/releases/download/${tag}`).replace(/\/+$/, '');

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const stageRoot = path.join(outDir, '.stage');
  fs.mkdirSync(stageRoot, { recursive: true });

  const catalogEntries = [];
  const seenIds = new Set();

  // 1. Discover external hot-loadable mods (`mods/*` and `server/mods-example/*`)
  for (const relParent of ['mods', 'server/mods-example']) {
    const absParent = path.join(ROOT, relParent);
    if (!fs.existsSync(absParent)) continue;
    for (const dirent of fs.readdirSync(absParent, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!dirent.isDirectory() || dirent.name.startsWith('.')) continue;
      const modDir = path.join(absParent, dirent.name);
      const manifestPath = path.join(modDir, 'mod.json');
      if (!fs.existsSync(manifestPath)) continue;
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      const id = String(raw.id || dirent.name).trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const stageModDir = path.join(stageRoot, id);
      copyDir(modDir, stageModDir);
      const meta = {
        contractVersion: Number(raw.contractVersion) || 1,
        id,
        name: String(raw.name || id),
        version: String(raw.version || '1.0.0'),
        category: String(raw.category || 'extension'),
        distribution: 'linux-hotload',
        runtimes: ['linux-node'],
        entry: String(raw.entry || 'index.mjs'),
        trustLevel: String(raw.trustLevel || 'yellow'),
        yellowReason: String(raw.yellowReason || ''),
        halfTierNotice: String(raw.halfTierNotice || ''),
        description: String(raw.description || ''),
        routes: Array.isArray(raw.routes) ? raw.routes : [`/plugins/${id}/*`]
      };
      if (!fs.existsSync(path.join(stageModDir, 'README.md'))) {
        fs.writeFileSync(path.join(stageModDir, 'README.md'), buildModReadme(meta, tag), 'utf8');
      }
      catalogEntries.push({ meta, stageModDir });
    }
  }

  // 2. Discover official dual-runtime built-in mods from server/src/mods/index.js
  const { BUILTIN_MOD_LIST } = await import('../server/src/mods/index.js');
  for (const mod of BUILTIN_MOD_LIST) {
    if (!mod || !mod.id || seenIds.has(mod.id)) continue;
    const srcFile = path.join(ROOT, 'server', 'src', 'mods', `${mod.id}.js`);
    if (!fs.existsSync(srcFile)) continue;
    seenIds.add(mod.id);

    const stageModDir = path.join(stageRoot, mod.id);
    fs.mkdirSync(stageModDir, { recursive: true });
    fs.copyFileSync(srcFile, path.join(stageModDir, `${mod.id}.js`));

    const meta = {
      contractVersion: Number(mod.contractVersion) || 1,
      id: mod.id,
      name: String(mod.name || mod.id),
      version: String(mod.version || '1.0.0'),
      category: String(mod.category || 'official'),
      distribution: 'builtin-dual-runtime',
      runtimes: ['linux-node', 'cloudflare-workers'],
      sourceFile: `${mod.id}.js`,
      trustLevel: String(mod.trustLevel || (mod.halfTierNotice ? 'yellow' : 'green')),
      yellowReason: String(mod.yellowReason || ''),
      halfTierNotice: String(mod.halfTierNotice || ''),
      description: String(mod.description || ''),
      routes: Array.isArray(mod.routes) ? mod.routes : [`/plugins/${mod.id}/*`]
    };
    fs.writeFileSync(path.join(stageModDir, 'mod.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(stageModDir, 'README.md'), buildModReadme(meta, tag), 'utf8');
    catalogEntries.push({ meta, stageModDir });
  }

  // Sort deterministically: official mods first, then hot-load examples
  catalogEntries.sort((a, b) => a.meta.id.localeCompare(b.meta.id));

  const catalogMods = [];
  const checksumLines = [];

  for (const { meta } of catalogEntries) {
    const tarName = `cfw-mod-${meta.id}-${tag}.tar.gz`;
    const tarPath = path.join(outDir, tarName);
    createTarGz(stageRoot, meta.id, tarPath);
    const tarHash = sha256File(tarPath);
    checksumLines.push(`${tarHash.sha256}  ${tarName}`);

    const files = {
      tarGz: {
        fileName: tarName,
        size: tarHash.size,
        sha256: tarHash.sha256,
        url: `${baseUrl}/${tarName}`
      }
    };

    const zipName = `cfw-mod-${meta.id}-${tag}.zip`;
    const zipPath = path.join(outDir, zipName);
    if (createZip(stageRoot, meta.id, zipPath)) {
      const zipHash = sha256File(zipPath);
      checksumLines.push(`${zipHash.sha256}  ${zipName}`);
      files.zip = {
        fileName: zipName,
        size: zipHash.size,
        sha256: zipHash.sha256,
        url: `${baseUrl}/${zipName}`
      };
    }

    catalogMods.push({ ...meta, files });
  }

  // Clean staging folder so dist/mods-release contains ONLY publishable artifacts
  fs.rmSync(stageRoot, { recursive: true, force: true });

  const catalog = {
    schema: 'cfw-mods-catalog/v1',
    tag,
    repo,
    coreVersion: `${versionJson.gen}.${versionJson.feature}${versionJson.patch}`,
    publishedAt: new Date().toISOString(),
    count: catalogMods.length,
    mods: catalogMods
  };
  const catalogPath = path.join(outDir, 'mods-catalog.json');
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  const catHash = sha256File(catalogPath);
  checksumLines.push(`${catHash.sha256}  mods-catalog.json`);
  checksumLines.sort();
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), checksumLines.join('\n') + '\n', 'utf8');

  // Generate clean, scannable GitHub Release notes listing every standalone mod
  const rows = catalogMods.map(m => {
    const tier = m.trustLevel === 'green' ? '🟢 绿标' : (m.trustLevel === 'red' ? '🔴 红标' : '🟡 黄标');
    const rt = m.distribution === 'linux-hotload' ? 'Linux 热加载' : 'Linux + CF Workers';
    const dl = `\`${m.files.tarGz.fileName}\` (${formatBytes(m.files.tarGz.size)})`;
    const desc = (m.description || m.halfTierNotice || m.yellowReason || '-').replace(/\|/g, '\\|');
    return `| \`${m.id}\` | **${m.name}** | ${tier} | ${rt} | ${dl} | ${desc} |`;
  });

  const notes = [
    `# 🧩 Chat for World Official Mod Pack — \`${tag}\``,
    '',
    '> **独立 Mod 发布通道（Standalone Mod Release Track）**：本 Release 专门按需分发官方与热加载扩展 Mod，与客户端/核心版本（`v*`）完全解耦，**不会触发客户端弹窗升级**。服主可按需展开下方产物列表，只下载自己需要的单个 Mod。',
    '',
    `## 本期展开的 ${catalogMods.length} 个独立 Mod`,
    '',
    '| Mod ID | 名称 | 隐私分级 | 运行底座 | 独立下载包（含 `.tar.gz` / `.zip`） | 说明 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '## 使用说明',
    '',
    '- **Linux 热加载 Mod**（如 `hello-mod` 及后续新增外部扩展）：下载对应 `.tar.gz` 或 `.zip`，解压至服务端 `CFW_MODS_DIR`（默认 `/data/mods/<mod-id>/`），在 `/console` 管理台点击 **热重载本地 Mod** 即可免重启启用。',
    '- **双底座官方内置 Mod**（如 `email-gate` 邮箱验证器、`offline-mailbox`、`cloud-drive`、`ai-bot` 等）：默认关闭，既可直接在 `/console` 管理台按需启用，也可下载下方对应单包进行独立源码审计、定制或归档。',
    '- **自动化目录与校验**：所有 Mod 的元数据、隐私披露与 SHA-256 均汇总在 `mods-catalog.json` 与 `SHA256SUMS.txt` 中。',
    ''
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'RELEASE_NOTES.md'), notes, 'utf8');

  console.log(`[pack-mods] Packed ${catalogMods.length} standalone mod(s) for ${tag} -> ${path.relative(ROOT, outDir)}`);
  for (const m of catalogMods) {
    console.log(`  - ${m.id.padEnd(18)} [${m.distribution}] ${m.files.tarGz.fileName} (${formatBytes(m.files.tarGz.size)})`);
  }
}

main().catch(err => {
  console.error('[pack-mods] FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
