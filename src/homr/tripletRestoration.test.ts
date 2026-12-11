import { expect, test } from 'vitest';
import { EncodedSymbol } from './transformer/vocabulary.ts';
import cases from './tripletRestoration.cases.json' with { type: 'json' };
import { restoreUnmarkedTriplets } from './tripletRestoration.ts';

test('restores triplets printed without their 3, as homr does', () => {
  // Four measures of six eighths against two quarters: the eighths are triplets. Made with homr's own
  // restore_unmarked_triplets, which turns all 24 into note_12.
  const symbols = cases.input.map((f) => new EncodedSymbol(f[0], f[1], f[2], f[3], f[4], f[5]));
  const fields = (s: EncodedSymbol) => [s.rhythm, s.pitch, s.lift, s.articulation, s.slur, s.position];
  expect(restoreUnmarkedTriplets(symbols).map(fields)).toEqual(cases.output);
});
