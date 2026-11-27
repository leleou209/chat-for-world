import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'node:path';

export default defineConfig({
  plugins: [vue({ template: { transformAssetUrls: false } })],
  base: './',
  publicDir: false,
  build: {
    outDir: path.resolve(__dirname, '../mobile/ui'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100000,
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
