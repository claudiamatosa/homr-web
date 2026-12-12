/**
 * Serves the built test page, the test pieces and the prepared models, with the headers a page using homr-web
 * should send: cross-origin isolation (for threads), the page's strict policy, and the worker's own policy.
 *
 * Usage: node e2e/server.ts [port]
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const FOLDERS: [string, string][] = [
  ['/corpus/', join(ROOT, 'corpus')],
  ['/models/', join(ROOT, '.tmp', 'models-out')],
  // What a page using homr-web copies from dist/pdfjs: PDF.js's decoders, fonts and colour profiles.
  ['/pdfjs/', join(ROOT, 'dist', 'pdfjs')],
  ['/site/', join(ROOT, '.tmp', 'site')],
  ['/', join(ROOT, '.tmp', 'e2e-page')],
];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.md': 'text/markdown; charset=utf-8',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.onnx': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.icc': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.musicxml': 'application/xml',
};
export const ISOLATION = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
/** The page's policy: Counterpoint's, which allows neither eval nor WebAssembly on the page. */
export const PAGE_POLICY =
  "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'";
/**
 * The policy of the worker, which comes from the response that delivers its script: OpenCV.js and onnxruntime-web build functions
 * from strings (Emscripten's embind), so the worker alone may use eval. It can still reach only this site.
 */
export const WORKER_POLICY =
  "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";

const port = Number(process.argv[2] ?? 4317);
createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  const [prefix, folder] = FOLDERS.find(([p]) => path.startsWith(p))!;
  let file = normalize(join(folder, path.slice(prefix.length)));
  if (!file.startsWith(folder + sep) && file !== folder) return void response.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) return void response.writeHead(404, ISOLATION).end();
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  // The docs site is tested as GitHub Pages serves it, without these headers.
  if (prefix === '/site/') {
    response.writeHead(200, { 'Content-Type': type });
    return void createReadStream(file).pipe(response);
  }
  const policy = type.startsWith('text/html') ? PAGE_POLICY : WORKER_POLICY;
  response.writeHead(200, { ...ISOLATION, 'Content-Security-Policy': policy, 'Content-Type': type });
  createReadStream(file).pipe(response);
}).listen(port, '127.0.0.1');
