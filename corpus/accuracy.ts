/**
 * How well homr reads the generated pieces: the differences between each answer and homr's reference. These are
 * homr's own mistakes, which homr-web must make too.
 *
 * Usage: node corpus/accuracy.ts [--details]
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { differences, musicOf } from '../test/sameMusic.ts';
import { listPieces } from './pieces.ts';

const ROOT = resolve(import.meta.dirname, '..');
const details = process.argv.includes('--details');

for (const piece of listPieces(join(ROOT, 'corpus')).filter((p) => p.answer)) {
  const answer = musicOf(readFileSync(resolve(ROOT, piece.answer!), 'utf8'));
  for (const variant of Object.keys(piece.variants)) {
    const reference = join(ROOT, 'corpus', 'reference', piece.name, `${variant}.musicxml`);
    const found = differences(answer, musicOf(readFileSync(reference, 'utf8')));
    const notes = answer.parts.reduce((sum, part) => sum + part.bars.reduce((n, bar) => n + bar.notes.length, 0), 0);
    console.log(`${piece.name}/${variant}: ${found.length} differences in ${notes} notes`);
    if (details) for (const line of found) console.log(`  ${line}`);
  }
}
