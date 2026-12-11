import { beforeAll, describe, expect, test } from 'vitest';
import { expectSameAsRecorded } from '../../test/compare.ts';
import { arrayOf, imageOf } from '../../test/images.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { autocropWithOffset } from './autocrop.ts';
import { applyClahe } from './colorAdjust.ts';
import { liveCount, loadCv } from './cv.ts';
import type { NdArray } from './ndarray.ts';
import { chain, undoCrop, undoResize } from './pointMapping.ts';
import { resizeImage } from './resize.ts';

beforeAll(loadCv);
const pages = recordedPages();

describe.skipIf(pages.length === 0)("matches homr's prepared image on every recorded page", () => {
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, () => {
      const r = loadRecording(piece, variant, page, 'prepare') as Record<string, NdArray | [number, number]>;
      const cropped = autocropWithOffset(imageOf(r.input as NdArray));
      expect(cropped.topLeft).toEqual(r.topLeft);
      expectSameAsRecorded(arrayOf(cropped.image), r.autocrop, 'autocrop', 0);
      expectSameAsRecorded(arrayOf(resizeImage(imageOf(r.autocrop as NdArray))), r.resized, 'resized', 0);
      // OpenCV's native build rounds CLAHE's interpolation with fused multiply-adds, WebAssembly doesn't: a few
      // pixels in a million can differ by one level.
      const clahe = applyClahe(imageOf(r.resized as NdArray)).data;
      const expected = (r.clahe as NdArray).data as Uint8Array;
      let off = 0;
      for (let i = 0; i < expected.length; i++) {
        const difference = Math.abs(clahe[i] - expected[i]);
        expect(difference).toBeLessThanOrEqual(1);
        off += difference;
      }
      expect(off / expected.length).toBeLessThanOrEqual(10e-6);
      expect(liveCount()).toBe(0);
    });
  }
});

test('maps points back through a resize and a crop', () => {
  const back = chain(undoResize([100, 200], [50, 400]), undoCrop(10, 20));
  expect(back([40, 30])).toEqual([30, 80]);
});
