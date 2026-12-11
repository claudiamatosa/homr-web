import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, expect, test } from 'vitest';
import { cv, heapBytes, liveCount, loadCv, mat, withMats } from './cv.ts';

beforeAll(loadCv);

test('deletes what it kept when the work throws', () => {
  const kept: { isDeleted(): boolean }[] = [];
  expect(() =>
    withMats((keep) => {
      kept.push(keep(mat(10, 10, cv().CV_8UC1)), keep(mat(5, 5, cv().CV_8UC3)));
      throw new Error('halfway');
    }),
  ).toThrow('halfway');
  expect(kept.every((m) => m.isDeleted())).toBe(true);
  expect(liveCount()).toBe(0);
});

test('counts images until they are deleted', () => {
  const m = mat(2000, 2000, cv().CV_8UC4);
  expect(liveCount()).toBe(1);
  m.delete();
  expect(liveCount()).toBe(0);
});

test('the port makes images only through cv.ts, so that every one is counted', () => {
  const files = readdirSync('src/homr', { recursive: true, encoding: 'utf8' }).filter(
    (f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'cv.ts',
  );
  const offenders = files.filter((f) =>
    /new (cv\(\)\.|\(cv\(\)\.)(Mat|MatVector|PointVector)\b/.test(readFileSync(join('src/homr', f), 'utf8')),
  );
  expect(offenders).toEqual([]);
});

test('reads the size of the OpenCV.js memory', async () => {
  await loadCv();
  expect(heapBytes()).toBeGreaterThan(1 << 20);
  expect(liveCount()).toBe(0);
});
