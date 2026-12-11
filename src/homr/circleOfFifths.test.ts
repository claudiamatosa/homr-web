import { expect, test } from 'vitest';
import { stripNaturals } from './circleOfFifths.ts';
import { EncodedSymbol } from './transformer/vocabulary.ts';

test('removes natural signs and keeps the rest', () => {
  const symbols = [new EncodedSymbol('note_4', 'C4', 'N'), new EncodedSymbol('note_4', 'D4', '#')];
  expect(stripNaturals(symbols).map((s) => s.lift)).toEqual(['_', '#']);
});
