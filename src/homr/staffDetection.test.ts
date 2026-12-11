import { appendFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom, offByOne } from '../../test/compare.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { recordedFiltered } from '../../test/stages.ts';
import type { RotatedBoundingBox } from './boundingBoxes.ts';
import { liveCount, loadCv } from './cv.ts';
import { fromRecord, toRecord } from './model.ts';
import { NoStaffDetectedError, staffsFromSymbols } from './singleStaffs.ts';
import { PredictedSymbols } from './symbols.ts';

beforeAll(loadCv);
const pages = recordedPages();

describe.skipIf(pages.length === 0)("matches homr's staffs, bar lines and notes", () => {
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, () => {
      offByOne.count = 0;
      const recordedSymbols = loadRecording(piece, variant, page, 'symbols') as Record<string, unknown>;
      const predicted = fromRecord(recordedSymbols.predicted) as PredictedSymbols;
      predicted.staffFragments = fromRecord(recordedSymbols.staffFragments) as RotatedBoundingBox[];
      const expected = loadRecording(piece, variant, page, 'staffs');
      const result = staffsFromSymbols(recordedFiltered(piece, variant, page), predicted);
      // The recorder named these two lists in camelCase.
      const ours = toRecord(result) as Record<string, unknown>;
      const found = differencesFrom(
        {
          noteheadsWithStems: ours.noteheads_with_stems,
          barLineBoxes: ours.bar_line_boxes,
          staffs: ours.staffs,
          notes: ours.notes,
        },
        expected,
        '',
        1e-5,
      );
      appendFileSync(
        '.tmp/staffs.txt',
        `${piece}/${variant}/${page}: ${found.length} differences, ${offByOne.count} outlines a pixel off\n`,
      );
      expect(found).toEqual([]);
      expect(liveCount()).toBe(0);
    });
  }
});

test('says when a page has no staff', () => {
  const blank = { width: 300, height: 300, channels: 1 as const, data: new Uint8Array(300 * 300) };
  const predictions = {
    original: blank,
    preprocessed: blank,
    notehead: blank,
    symbols: blank,
    staff: blank,
    clefsKeys: blank,
    stemsRest: blank,
  };
  expect(() => staffsFromSymbols(predictions as never, new PredictedSymbols([], [], [], [], []))).toThrow(
    NoStaffDetectedError,
  );
});
