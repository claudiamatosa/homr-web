/**
 * What a page using homr-web downloads: the library's files as a bundler emits them, served compressed, plus the
 * models, which don't compress. The limit is 200 MB.
 *
 * Usage: node scripts/downloadSize.ts [bundle folder] (after npm run e2e has built .tmp/e2e-page)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import manifest from '../models.json' with { type: 'json' };

const ROOT = resolve(import.meta.dirname, '..');

const filesIn = (folder: string): string[] =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });

export interface DownloadSize {
  /** The library's files, gzipped at level 9. */
  code: number;
  models: number;
  total: number;
  /** The onnxruntime WebAssembly files in the bundle. */
  wasm: string[];
}

/** The bundle a page built with homr-web emits, and PDF.js's assets from dist/pdfjs, which the page serves too. */
export function downloadSize(
  bundle = join(ROOT, '.tmp', 'e2e-page'),
  pdfjs = join(ROOT, 'dist', 'pdfjs'),
): DownloadSize {
  const files = [...filesIn(bundle), ...filesIn(pdfjs)];
  // The bundle has onnxruntime with and without WebGPU, and a browser downloads one: the larger counts.
  const wasm = files.filter((f) => /ort-wasm.*\.wasm$/.test(f)).sort((a, b) => statSync(b).size - statSync(a).size);
  const downloaded = files.filter((f) => !wasm.slice(1).includes(f));
  const code = downloaded.reduce((sum, file) => sum + gzipSync(readFileSync(file), { level: 9 }).length, 0);
  const models = manifest.models.reduce((sum, m) => sum + m.bytes, 0);
  return { code, models, total: code + models, wasm };
}

if (import.meta.main) {
  const { code, models, total, wasm } = downloadSize(process.argv[2]);
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  console.log(`code ${mb(code)} (gzip), models ${mb(models)}, total ${mb(total)}; onnxruntime: ${wasm.join(', ')}`);
}
