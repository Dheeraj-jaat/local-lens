import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig(({ mode }) => ({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: mode === 'development',
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/index.ts'),
      name: 'LocalLensExtractor',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
}));
