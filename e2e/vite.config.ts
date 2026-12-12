/** Builds the test page against dist/, as a page using the published package would be built. */
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const ROOT = resolve(import.meta.dirname, '..');

export default defineConfig({
  root: resolve(ROOT, 'e2e', 'page'),
  resolve: { alias: { '@claudiamatosa/homr-web': resolve(ROOT, 'dist', 'index.js') } },
  worker: { format: 'es' },
  build: { outDir: resolve(ROOT, '.tmp', 'e2e-page'), emptyOutDir: true, target: 'es2024', sourcemap: false },
});
