import { beforeAll, describe, expect, test } from 'vitest';
import { expectSameAsRecorded } from '../../test/compare.ts';
import { arrayOf } from '../../test/images.ts';
import { recordedPages } from '../../test/recordings.ts';
import { recordedFiltered, recordedPredictions } from '../../test/stages.ts';
import { liveCount, loadCv } from './cv.ts';
import { filterPredictions } from './noiseFiltering.ts';
import { makeLinesStronger } from './staffDetection.ts';

beforeAll(loadCv);
const pages = recordedPages();

describe.skipIf(pages.length === 0)("matches homr's filtered masks", () => {
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, () => {
      const filtered = filterPredictions(recordedPredictions(piece, variant, page));
      filtered.staff = makeLinesStronger(filtered.staff, [1, 2]);
      const expected = recordedFiltered(piece, variant, page);
      for (const name of [
        'original',
        'preprocessed',
        'notehead',
        'symbols',
        'staff',
        'clefsKeys',
        'stemsRest',
      ] as const)
        expectSameAsRecorded(arrayOf(filtered[name]), arrayOf(expected[name]), name, 0);
      expect(liveCount()).toBe(0);
    });
  }
});

test('keeps a page without noise as it is', () => {
  const blank = { width: 400, height: 400, channels: 1 as const, data: new Uint8Array(400 * 400) };
  const predictions = {
    original: blank,
    preprocessed: blank,
    notehead: blank,
    symbols: blank,
    staff: blank,
    clefsKeys: blank,
    stemsRest: blank,
  };
  expect(filterPredictions(predictions as never)).toBe(predictions);
});

test('blanks a noisy patch as homr does', async () => {
  const { readFileSync } = await import('node:fs');
  const { unzipSync } = await import('fflate');
  const { readNpy } = await import('../../test/recordings.ts');
  const { imageOf } = await import('../../test/images.ts');
  const { InputPredictions } = await import('./model.ts');
  const files = unzipSync(readFileSync('test/fixtures/noise.npz'));
  const a = (name: string) => imageOf(readNpy(files[`${name}.npy`]));
  const other = a('other');
  const original = a('original');
  const result = filterPredictions(new InputPredictions(original, other, other, other, a('staff'), other, other));
  expectSameAsRecorded(arrayOf(result.staff), arrayOf(a('out_staff')), 'staff', 0);
  expectSameAsRecorded(arrayOf(result.notehead), arrayOf(a('out_other')), 'notehead', 0);
  expectSameAsRecorded(arrayOf(result.original), arrayOf(a('out_original')), 'original', 0);
});
