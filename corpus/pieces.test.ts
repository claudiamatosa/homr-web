import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { listPieces } from './pieces.ts';

const pieces = listPieces('corpus');

test('lists every generated piece with its answer and both PDFs', () => {
  const generated = pieces.filter((p) => p.kind === 'generated');
  expect(generated.map((p) => p.name)).toEqual([
    'ode-violin-piano',
    'ties-accidentals',
    'triplets',
    'two-pages',
    'two-voices',
  ]);
  for (const piece of generated) {
    expect(piece.answer).toBe(`corpus/pieces/${piece.name}/answer.musicxml`);
    expect(piece.variants).toEqual({
      score: [`corpus/pieces/${piece.name}/score.pdf`],
      scan: [`corpus/pieces/${piece.name}/scan.pdf`],
    });
  }
});

test('lists the real piece', () => {
  const real = pieces.filter((p) => p.kind === 'real');
  expect(real).toEqual([
    { name: 'rieding-op35', kind: 'real', variants: { pages: ['corpus/real/rieding-op35/score.pdf'] } },
  ]);
});

test('skips private pieces when their folder is missing', () => {
  const root = mkdtempSync(join(tmpdir(), 'corpus-'));
  mkdirSync(join(root, 'real'));
  expect(listPieces(root).filter((p) => p.kind === 'private')).toEqual([]);
});

test('keeps pages in order', () => {
  const root = mkdtempSync(join(tmpdir(), 'corpus-'));
  const folder = join(root, 'private', 'photos');
  mkdirSync(folder, { recursive: true });
  for (const name of ['page-10.png', 'page-2.png', 'page-1.png', 'reference', 'notes.txt'])
    writeFileSync(join(folder, name), '');
  expect(listPieces(root)).toEqual([
    {
      name: 'photos',
      kind: 'private',
      variants: { pages: ['page-1.png', 'page-2.png', 'page-10.png'].map((n) => join(folder, n)) },
    },
  ]);
});
