import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { buildCssBaseline } from './src/baseline/build';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/**
 * Baselineのデータ（web-features、約5MB）から、CSSの機能だけを取り出したモジュールを作ります。
 * 拡張機能には取り出した結果だけが入り、Baselineの確認を使うときだけ読み込みます。
 */
function cssBaseline(): Plugin {
  const id = 'virtual:css-baseline';
  return {
    name: 'css-baseline',
    resolveId: (source) => (source === id ? `\0${id}` : undefined),
    load(loaded) {
      if (loaded !== `\0${id}`) return undefined;
      const data = JSON.parse(
        readFileSync(resolve(root, 'node_modules/web-features/data.json'), 'utf-8'),
      ) as { features: Record<string, unknown> };
      return `export default ${JSON.stringify(buildCssBaseline(data))};`;
    },
  };
}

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
    cssBaseline(),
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
