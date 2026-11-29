import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => ({
  build: {
    outDir: mode === 'arc' ? 'dist-arc' : 'dist',
    emptyOutDir: true,
    // inspector.jsはexecuteScriptで1ファイルとして注入するため、axe-core（約550kB）を分割できません。
    // 現在は約640kBです。想定外に大きくなったときは警告が出るよう、余裕を持たせた上限にします。
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: {
        panel: resolve(root, 'src/sidepanel/index.html'),
        launcher: resolve(root, 'src/arc/launcher.html'),
        worker: resolve(root, 'src/background/service-worker.ts'),
        inspector: resolve(root, 'src/content/inspector.ts'),
      },
      output: {
        entryFileNames: 'src/[name].js',
        chunkFileNames: 'src/chunks/[name]-[hash].js',
        assetFileNames: 'src/assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'manifest',
      closeBundle() {
        const output = mode === 'arc' ? 'dist-arc' : 'dist';
        mkdirSync(output, { recursive: true });
        copyFileSync(
          mode === 'arc' ? 'manifest.arc.json' : 'manifest.json',
          `${output}/manifest.json`,
        );
      },
    },
  ],
}));
