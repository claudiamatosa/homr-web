import { appendFileSync } from 'node:fs';
import { beforeAll, describe, expect, test } from 'vitest';
import { differencesFrom, offByOne } from '../../test/compare.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { recordedFiltered } from '../../test/stages.ts';
import { boxPointsInt, type RotatedRect } from './boundingBoxes.ts';
import { liveCount, loadCv } from './cv.ts';
import { toRecord } from './model.ts';
import { breakWideFragments } from './staffDetection.ts';
import { predictSymbols } from './symbols.ts';

beforeAll(loadCv);
const pages = recordedPages();

/**
 * OpenCV.js and native OpenCV fit some shapes with different last bits of single precision, or at 0° where the
 * other has 90° with the sides swapped; where two rectangles have the same area, rounding picks one, and a shape
 * right at a size limit can fall on either side. So shapes are compared one by one, to one part in 100,000,
 * outline points to a pixel, and a few may differ or be missing.
 */
function compareShapes(actual: unknown[], expected: unknown[], name: string) {
  // Matched by value, so that one shape more or less on either side doesn't shift the rest.
  const unmatched = new Set(actual.keys());
  const centre = (shape: unknown) => (shape as { center: [number, number] }).center;
  const near = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) <= 1 && Math.abs(a[1] - b[1]) <= 1;
  const different: string[] = [];
  expected.forEach((shape, k) => {
    let match: number | undefined;
    for (const i of unmatched)
      if (near(centre(actual[i]), centre(shape)) && differencesFrom(actual[i], shape, '', 1e-5).length === 0) {
        match = i;
        break;
      }
    if (match === undefined)
      different.push(`${name}[${k}] has no match: ${JSON.stringify((shape as { box: unknown }).box)}`);
    else unmatched.delete(match);
  });
  for (const i of unmatched)
    different.push(`${name}: ours has one more, ${JSON.stringify((actual[i] as { box: unknown }).box)}`);
  return different;
}

describe.skipIf(pages.length === 0)("matches homr's symbols", () => {
  for (const { piece, variant, page } of pages) {
    test(`${piece}/${variant}/${page}`, () => {
      offByOne.count = 0;
      const { predicted, staffFragments } = loadRecording(piece, variant, page, 'symbols') as Record<
        string,
        Record<string, unknown[]>
      >;
      const symbols = predictSymbols(recordedFiltered(piece, variant, page));
      const ours = toRecord(symbols) as Record<string, unknown[]>;
      const different = [
        ...['noteheads', 'staff_fragments', 'clefs_keys', 'stems_rest', 'bar_lines'].flatMap((name) =>
          compareShapes(ours[name], predicted[name], name),
        ),
        ...compareShapes(
          toRecord(breakWideFragments(symbols.staffFragments)) as unknown[],
          staffFragments as unknown as unknown[],
          'broken',
        ),
      ];
      const shapes =
        Object.values(predicted).reduce((n, list) => n + list.length, 0) +
        (staffFragments as unknown as unknown[]).length;
      appendFileSync(
        '.tmp/shapes.txt',
        `${piece}/${variant}/${page}: ${different.length} different, ${offByOne.count} outlines a pixel off, of ${shapes}\n`,
      );
      expect(different.length / shapes, different.join('\n')).toBeLessThanOrEqual(0.005);
      expect(offByOne.count / shapes).toBeLessThanOrEqual(0.05);
      expect(liveCount()).toBe(0);
    });
  }
});

test('turns a rotated rectangle into the same corners as OpenCV', () => {
  // From Python: cv2.boxPoints(box).astype(np.int64).
  const cases: [RotatedRect, number[][]][] = [
    [
      [[100.7, 50.3], [40.2, 8.9], 12.5],
      [
        [80, 50],
        [82, 41],
        [121, 50],
        [119, 58],
      ],
    ],
    [
      [[10, 20], [4, 30], -89.5],
      [
        [24, 22],
        [-5, 21],
        [-4, 17],
        [25, 18],
      ],
    ],
    [
      [[947.4998779296875, 1052.4998779296875], [698.9998779296875, 4.999999046325684], 0],
      [
        [597, 1054],
        [597, 1049],
        [1296, 1049],
        [1296, 1054],
      ],
    ],
  ];
  for (const [box, corners] of cases) expect(boxPointsInt(box)).toEqual(corners);
});
