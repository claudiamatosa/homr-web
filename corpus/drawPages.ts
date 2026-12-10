/**
 * Prints each generated piece's SVG pages as a vector PDF, then draws every page of every piece with PDF.js, in
 * Playwright's Chromium, at 300 dpi, as homr-web will. homr reads the same images to make the reference answers, so
 * the comparison leaves out differences between PDF renderers.
 *
 * Usage: node corpus/drawPages.ts   (writes corpus/pieces/<piece>/score.pdf and corpus/pages/<piece>/<variant>/)
 */
import {
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, relative, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { listPieces } from './pieces.ts';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'corpus', 'pages');
/** Pages are drawn in this browser only: another may give slightly different pixels. */
const CHROMIUM = readFileSync(join(ROOT, 'corpus', 'chromium-version.txt'), 'utf8').trim();
const DPI = 300;
const TYPES: Record<string, string> = {
  '.mjs': 'text/javascript',
  '.html': 'text/html',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
};

/** Serves the repository to the browser, read only, on this computer. */
async function serve() {
  const server = createServer((request, response) => {
    const path = resolve(ROOT, `.${decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname)}`);
    if (!path.startsWith(ROOT) || !existsSync(path)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    createReadStream(path).pipe(response);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

const browser = await chromium.launch();
if (browser.version() !== CHROMIUM) {
  await browser.close();
  throw new Error(`Pages are drawn with Chromium ${CHROMIUM}, not ${browser.version()}. Install Playwright's.`);
}
console.log(`Chromium ${browser.version()}`);
const { server, base } = await serve();
const page = await browser.newPage();

try {
  // The clean score: each SVG page on its own A4 page, as vectors.
  for (const piece of listPieces(join(ROOT, 'corpus')).filter((p) => p.kind === 'generated')) {
    const folder = join(ROOT, 'corpus', 'pieces', piece.name);
    const svgs = readdirSync(folder)
      .filter((name) => /^page-\d+\.svg$/.test(name))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const body = svgs
      .map((name) => `<div class="page">${readFileSync(join(folder, name), 'utf8').replace(/^<\?xml[^>]*>/, '')}</div>`)
      .join('');
    await page.setContent(
      `<style>@page{size:A4;margin:0}body{margin:0}.page{width:210mm;height:297mm;break-after:page}` +
        `.page>svg{width:100%;height:100%}</style>${body}`,
    );
    await page.pdf({ path: join(folder, 'score.pdf'), format: 'A4', printBackground: true });
  }

  // Every page of every piece, drawn as homr-web will draw it.
  await page.goto(`${base}corpus/drawPages.html`);
  rmSync(OUT, { recursive: true, force: true });
  for (const piece of listPieces(join(ROOT, 'corpus'))) {
    for (const [variant, files] of Object.entries(piece.variants)) {
      const folder = join(OUT, piece.name, variant);
      mkdirSync(folder, { recursive: true });
      let number = 0;
      for (const file of files) {
        if (extname(file).toLowerCase() !== '.pdf') {
          copyFileSync(file, join(folder, `${String(++number).padStart(3, '0')}${extname(file).toLowerCase()}`));
          continue;
        }
        const url = base + relative(ROOT, resolve(file)).split('\\').join('/');
        const pages: string[] = await page.evaluate(
          ([url, dpi]) =>
            (window as unknown as { drawPdf: (u: string, d: number) => Promise<string[]> }).drawPdf(url, dpi),
          [url, DPI] as const,
        );
        for (const png of pages)
          writeFileSync(join(folder, `${String(++number).padStart(3, '0')}.png`), Buffer.from(png, 'base64'));
      }
      console.log(`${piece.name}/${variant}: ${number} pages`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
