import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const IS_WIN = process.platform === 'win32';

function resolveEsbuildBinary() {
  try {
    const reqFromHere = createRequire(import.meta.url);
    const viteEntry = reqFromHere.resolve('vite');
    const reqFromVite = createRequire(viteEntry);
    const esbuildEntry = reqFromVite.resolve('esbuild');
    const reqFromEsbuild = createRequire(esbuildEntry);
    const archPkg = `@esbuild/${process.platform}-${process.arch}`;
    const pkgJson = reqFromEsbuild.resolve(`${archPkg}/package.json`);
    const candidate = path.join(path.dirname(pkgJson), IS_WIN ? 'esbuild.exe' : 'bin/esbuild');
    if (fs.existsSync(candidate)) return candidate;
  } catch (_) {}
  return '';
}

/**
 * Windows 下 esbuild.transform 对 >1MB chunk 会写 %TEMP%/esbuild-* 临时文件，
 * 偶发被 Windows Defender 实时扫描加锁导致 unlink `Access is denied`。
 * 在 Windows 构建阶段直接跳过 Vite 的 esbuild 临时文件落地，改由 Rollup generateBundle
 * 通过 stdin/stdout 管道调用 esbuild CLI（--charset=utf8 --target=es2020 --minify），
 * 零临时文件、零杀软锁竞争、100% 确定性压缩。
 */
function winPipeEsbuildMinify() {
  if (!IS_WIN) return null;
  const bin = resolveEsbuildBinary();
  if (!bin) return null;
  const pipeMinify = (code, loader, extraArgs = []) => {
    const res = spawnSync(bin, [`--loader=${loader}`, '--minify', '--charset=utf8', ...extraArgs], {
      input: code,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true
    });
    if (res.status !== 0 || typeof res.stdout !== 'string' || !res.stdout.length) {
      throw new Error(`[win-pipe-esbuild] ${loader} minify failed: ${res.stderr || res.error || res.status}`);
    }
    return res.stdout;
  };
  return {
    name: 'cfw-win-pipe-esbuild-minify',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === 'chunk' && typeof item.code === 'string' && item.code.length) {
          item.code = pipeMinify(item.code, 'js', ['--target=es2020']);
        } else if (item.type === 'asset' && item.fileName.endsWith('.css') && item.source) {
          const cssText = typeof item.source === 'string'
            ? item.source
            : Buffer.from(item.source).toString('utf8');
          if (cssText.length) item.source = pipeMinify(cssText, 'css');
        }
      }
    }
  };
}

const winMinifyPlugin = winPipeEsbuildMinify();

export default defineConfig({
  plugins: [vue({ template: { transformAssetUrls: false } }), winMinifyPlugin].filter(Boolean),
  base: './',
  publicDir: false,
  build: {
    outDir: path.resolve(__dirname, '../mobile/ui'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 4096,
    ...(winMinifyPlugin ? { target: 'esnext', minify: false, cssMinify: 'esbuild' } : {}),
    rollupOptions: {
      input: path.resolve(__dirname, 'src/main.js'),
      output: {
        format: 'iife',
        name: 'CFWMobileUI',
        entryFileNames: 'f7-ui.js',
        chunkFileNames: 'f7-ui-[name].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) return 'f7-ui.css';
          return 'assets/[name][extname]';
        }
      }
    }
  }
});
