/**
 * Makes homr's answer for every test piece and version, after corpus/drawPages.ts has drawn the pages. Answers for
 * private pieces go next to them, out of git.
 *
 * Usage: node reference/runAll.ts <models folder> [python]
 */
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { listPieces } from '../corpus/pieces.ts';

const ROOT = resolve(import.meta.dirname, '..');
const models = resolve(process.argv[2] ?? join(ROOT, '.tmp', 'models-out'));
const python = process.argv[3] ?? join(ROOT, '.tmp', 'homr-venv', 'bin', 'python');

for (const piece of listPieces(join(ROOT, 'corpus'))) {
  for (const variant of Object.keys(piece.variants)) {
    const pages = join(ROOT, 'corpus', 'pages', piece.name, variant);
    const out =
      piece.kind === 'private'
        ? join(ROOT, 'corpus', 'private', piece.name, 'reference', `${variant}.musicxml`)
        : join(ROOT, 'corpus', 'reference', piece.name, `${variant}.musicxml`);
    const started = Date.now();
    execFileSync(python, [join(ROOT, 'reference', 'run_homr.py'), models, pages, out], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    console.log(`${piece.name}/${variant}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
  }
}
