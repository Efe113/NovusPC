import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

/**
 * Novus renderer build.
 *
 * Output is a plain static bundle served to Electron through the custom
 * `app://` protocol (see src/main/protocol.js). Relative asset URLs are required
 * because the protocol host is synthetic, and `modulePreload` is disabled so no
 * <link rel="modulepreload"> is emitted for a cross-origin guess.
 */
const ROOT = import.meta.dirname;

export default defineConfig({
  root: path.join(ROOT, 'src', 'renderer'),
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.join(ROOT, 'src', 'renderer'),
      '@main': path.join(ROOT, 'src', 'main'),
      // The copy dictionaries are shared with the CommonJS main process (0.9.0 i18n),
      // which `require`s the very same files.
      '@shared': path.join(ROOT, 'src', 'shared'),
    },
  },
  build: {
    outDir: path.join(ROOT, 'dist', 'renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    modulePreload: false,
    cssMinify: true,
    reportCompressedSize: false,
    rollupOptions: {
      output: {
        // One JS + one CSS file keeps the app:// handler trivial and cold start fast.
        entryFileNames: 'assets/novus.js',
        chunkFileNames: 'assets/novus-[name].js',
        assetFileNames: (info) => (info.name?.endsWith('.css') ? 'assets/novus.css' : 'assets/[name][extname]'),
      },
    },
  },
  server: {
    port: 5199,
    strictPort: true,
  },
});
