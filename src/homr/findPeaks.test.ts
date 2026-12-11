import { expect, test } from 'vitest';
import cases from './findPeaks.cases.json' with { type: 'json' };
import { findPeaks } from './findPeaks.ts';
import { mean, std } from './python.ts';

test("finds homr's peaks", () => {
  // Made with homr's find_peaks on a hand-made signal with plateaus and on rounded noise, with each option.
  for (const { x, kw, peaks } of cases) expect(findPeaks(x, kw), JSON.stringify(kw)).toEqual(peaks);
});

test('adds as NumPy does, so that means and deviations are the same to the last bit', () => {
  const x = Array.from({ length: 300 }, (_, i) => 0.1 * i + (i % 7) * 0.013);
  expect(mean(x)).toBe(14.98887);
  expect(std(x)).toBe(8.66062131141679);
});
