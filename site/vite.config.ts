/** Builds the docs site, for GitHub Pages, against dist/, as a page using the published package would be built. */
import { cpSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { MODELS } from '../src/manifest.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(ROOT, '.tmp', 'site');

/** GitHub Pages can't send headers, so the policy goes in the page. Models come from Hugging Face and its file hosts. */
const POLICY =
  "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://huggingface.co https://*.hf.co https://*.huggingface.co; base-uri 'none'; form-action 'none'";

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

/** Fills in the examples, which are checked as TypeScript with the rest, and the models, so neither goes out of date. */
const contents: Plugin = {
  name: 'docs-contents',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => ({
      html: html
        .replace(/<!-- example: (\S+) -->/g, (_, file) =>
          escaped(readFileSync(resolve(import.meta.dirname, file), 'utf8').trim()),
        )
        .replace('<!-- models -->', () =>
          MODELS.map(
            (m) =>
              `<tr><th scope="row"><code>${m.name}</code></th><td>${megabytes(m.bytes)} MB</td><td><code>${m.sha256}</code></td></tr>`,
          ).join('\n'),
        )
        .replaceAll(
          '<!-- models size -->',
          () => `${Math.round(MODELS.reduce((sum, m) => sum + m.bytes, 0) / 1e6)} MB`,
        ),
      tags: [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY },
          injectTo: 'head-prepend',
        },
      ],
    }),
  },
};

const files: Plugin = {
  name: 'docs-files',
  closeBundle() {
    cpSync(resolve(ROOT, 'dist', 'pdfjs'), resolve(OUT, 'pdfjs'), { recursive: true });
    cpSync(resolve(ROOT, 'corpus', 'pieces', 'ode-violin-piano', 'scan.pdf'), resolve(OUT, 'example.pdf'));
  },
};

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [contents, files],
  resolve: { alias: { '@claudiamatosa/homr-web': resolve(ROOT, 'dist', 'index.js') } },
  worker: { format: 'es' },
  build: {
    outDir: OUT,
    emptyOutDir: true,
    target: 'es2024',
    license: { fileName: 'licenses.md' },
    rolldownOptions: {
      input: [resolve(import.meta.dirname, 'index.html'), resolve(import.meta.dirname, 'try.html')],
    },
  },
});
