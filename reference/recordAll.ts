/**
 * Records each step of homr on every test piece and version, into .tmp/recordings/<piece>/<variant>/, after
 * corpus/drawPages.ts has drawn the pages. Each step of the port is checked against these.
 *
 * Usage: node reference/recordAll.ts <models folder> [python]
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listPieces } from '../corpus/pieces.ts';

const ROOT = resolve(import.meta.dirname, '..');
const models = resolve(process.argv[2] ?? join(ROOT, '.tmp', 'models-out'));
const python = process.argv[3] ?? join(ROOT, '.tmp', 'homr-venv', 'bin', 'python');

for (const piece of listPieces(join(ROOT, 'corpus'))) {
  for (const variant of Object.keys(piece.variants)) {
    const out = join(ROOT, '.tmp', 'recordings', piece.name, variant);
    rmSync(out, { recursive: true, force: true });
    const pages = join(ROOT, 'corpus', 'pages', piece.name, variant);
    const started = Date.now();
    execFileSync(python, [join(ROOT, 'reference', 'record_stages.py'), models, pages, out], {
      stdio: ['ignore', 'ignore', 'pipe'],
      maxBuffer: 1 << 28,
    });
    console.log(`${piece.name}/${variant}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
}
