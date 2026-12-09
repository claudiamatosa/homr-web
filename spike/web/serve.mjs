// Serves the page, onnxruntime-web, models and recordings on localhost with cross-origin isolation.
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

// A project with onnxruntime-web installed, and the Python environment that has homr's models.
const APP = process.env.APP ?? '../../../violin-sheet-music-generator';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const SPIKE = path.dirname(HERE);
const ORT = path.join(APP, 'node_modules/onnxruntime-web/dist');
const TYPES = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm', html: 'text/html', json: 'application/json' };
const ROOTS = [ORT, SPIKE, HERE, path.resolve(process.env.VENV ?? '../venv')];

createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin' };
  if (url.pathname === '/') {
    res.writeHead(200, { ...headers, 'Content-Type': 'text/html' });
    return res.end('<!doctype html><script type="module" src="/page.js"></script>');
  }
  let file;
  if (url.pathname.startsWith('/ort/')) file = path.join(ORT, url.pathname.slice(5));
  else if (url.pathname.startsWith('/recorded/')) file = path.join(SPIKE, url.pathname);
  else if (url.pathname.startsWith('/models/')) file = decodeURIComponent(url.pathname.slice(7));
  else file = path.join(HERE, url.pathname);
  const resolved = path.resolve(file);
  if (!ROOTS.some((root) => resolved.startsWith(root))) { res.writeHead(403); return res.end(); }
  try {
    statSync(resolved);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[resolved.split('.').pop()] ?? 'application/octet-stream' });
    createReadStream(resolved).pipe(res);
  } catch { res.writeHead(404); res.end(); }
}).listen(4391, '127.0.0.1');
