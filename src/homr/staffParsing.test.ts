import { appendFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom } from '../../test/compare.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { recordedFiltered } from '../../test/stages.ts';
import { liveCount, loadCv } from './cv.ts';
import { fromRecord, type MultiStaff, toRecord } from './model.ts';
import type { NdArray } from './ndarray.ts';
import { prepareStaffImage, readingOrder } from './staffParsing.ts';
import { StaffRegions } from './staffRegions.ts';

beforeAll(loadCv);
const pages = recordedPages();
const list = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

describe.skipIf(pages.length === 0)("matches homr's staff images", () => {
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, () => {
      const { multiStaffs } = loadRecording(piece, variant, page, 'repaired') as { multiStaffs: unknown };
      const recorded = loadRecording(piece, variant, page, 'staffImages') as Record<string, unknown>;
      const images = list(recorded.image as NdArray | NdArray[]);
      const staffs = list(recorded.staff as unknown);
      const { staffs: systems, order } = readingOrder(fromRecord(multiStaffs) as MultiStaff[]);
      expect(order.length).toBe(images.length);
      const regions = new StaffRegions(systems);
      const pageImage = recordedFiltered(piece, variant, page).preprocessed;
      let pixels = 0;
      let off = 0;
      for (const [k, { staff }] of order.entries()) {
        const prepared = prepareStaffImage(staff, pageImage, regions);
        const ours = prepared.image.data;
        const theirs = images[k].data as Uint8Array;
        expect(ours.length, `staff ${k}`).toBe(theirs.length);
        for (let i = 0; i < ours.length; i++) {
          const difference = Math.abs(ours[i] - theirs[i]);
          if (difference > 1) off++;
          expect(difference, `staff ${k}, pixel ${i}`).toBeLessThan(10);
        }
        pixels += ours.length;
        expect(differencesFrom(toRecord(prepared.staff), staffs[k], `staff ${k}`, 1e-5)).toEqual([]);
      }
      appendFileSync(
        '.tmp/staffimages.txt',
        `${piece}/${variant}/${page}: ${off} of ${pixels} pixels differ by more than 1\n`,
      );
      // OpenCV.js and native OpenCV round the interpolation of resize and warpAffine differently: a few pixels in a
      // thousand differ, by a few grey levels.
      expect(off / pixels).toBeLessThanOrEqual(5e-3);
      expect(liveCount()).toBe(0);
    });
  }
});
