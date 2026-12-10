import { expect, test } from 'vitest';
import { differencesFrom, offByOne } from './compare.ts';

test('reports a changed number, a missing field and a different array', () => {
  const recorded = {
    class: 'Staff',
    min_x: 10,
    grid: [{ y: [1, 2] }],
    image: { shape: [2], dtype: 'uint8', data: new Uint8Array([1, 2]) },
  };
  expect(differencesFrom(recorded, recorded)).toEqual([]);
  expect(differencesFrom({ ...recorded, min_x: 10.5 }, recorded)).toEqual(['.min_x: 10.5, expected 10']);
  const { grid: _, ...without } = recorded;
  expect(differencesFrom(without, recorded)).toEqual(['.grid: missing']);
  const image = { shape: [2], dtype: 'uint8', data: new Uint8Array([1, 3]) };
  expect(differencesFrom({ ...recorded, image }, recorded)).toEqual(['.image[1]: 3, expected 2']);
});

test('allows rounding at the millionth, and compares lists with arrays by value', () => {
  expect(differencesFrom({ x: 1.0000001 }, { x: 1 })).toEqual([]);
  const polygon = { shape: [2, 2], dtype: 'int64', data: new BigInt64Array([1n, 2n, 3n, 4n]) };
  expect(
    differencesFrom(
      {
        polygon: [
          [1, 2],
          [3, 4],
        ],
      },
      { polygon },
    ),
  ).toEqual([]);
  // Outline points may be a pixel off, which is counted; two pixels are a difference.
  const outline = (last: number) => ({
    polygon: [
      [1, 2],
      [3, last],
    ],
  });
  offByOne.count = 0;
  expect(differencesFrom(outline(5), { polygon })).toEqual([]);
  expect(offByOne.count).toBe(1);
  expect(differencesFrom(outline(6), { polygon })).toEqual(['.polygon[3]: 6, expected 4']);
});
