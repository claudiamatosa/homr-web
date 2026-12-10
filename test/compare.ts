/**
 * Compares a value with homr's recording of it: numbers to 1e-6 relative, arrays element by element, nested lists
 * against arrays by their values. Reports where the first differences are.
 */
import { expect } from 'vitest';
import type { NdArray } from '../src/homr/ndarray.ts';

const isNdArray = (v: unknown): v is NdArray =>
  typeof v === 'object' && v !== null && 'shape' in v && 'dtype' in v && 'data' in v;
const flat = (v: unknown): unknown[] =>
  isNdArray(v) ? Array.from(v.data as ArrayLike<number | bigint>, Number) : Array.isArray(v) ? v.flatMap(flat) : [v];
const SPECIAL: Record<string, number> = { inf: Infinity, '-inf': -Infinity, nan: Number.NaN };

function sameNumber(a: number, b: number, tolerance: number) {
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  if (a === b) return true;
  return Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

/**
 * Outline points (polygons) may be a pixel off: OpenCV.js and native OpenCV round the last bits of fitted boxes
 * differently, and homr cuts outline points to whole pixels. Each outline with such a point is counted in `offByOne`.
 */
export const offByOne = { count: 0 };

export function differencesFrom(actual: unknown, expected: unknown, path = '', tolerance = 1e-6, found: string[] = []) {
  if (found.length >= 10) return found;
  if (typeof expected === 'string' && expected in SPECIAL && typeof actual === 'number') expected = SPECIAL[expected];
  if (typeof expected === 'bigint') expected = Number(expected);
  if (typeof actual === 'bigint') actual = Number(actual);
  if (isNdArray(expected) || isNdArray(actual)) {
    const [a, b] = [flat(actual), flat(expected)];
    const outline = path.endsWith('.polygon');
    if (a.length !== b.length) found.push(`${path}: ${a.length} values, expected ${b.length}`);
    else {
      let shifted = false;
      const i = a.findIndex((v, k) => {
        if (sameNumber(Number(v), Number(b[k]), tolerance)) return false;
        if (outline && Math.abs(Number(v) - Number(b[k])) <= 1) {
          shifted = true;
          return false;
        }
        return true;
      });
      if (shifted) offByOne.count++;
      if (i >= 0) found.push(`${path}[${i}]: ${a[i]}, expected ${b[i]}`);
    }
    return found;
  }
  if (typeof expected === 'number' && typeof actual === 'number') {
    if (!sameNumber(actual, expected, tolerance)) found.push(`${path}: ${actual}, expected ${expected}`);
    return found;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) {
      found.push(`${path}: ${JSON.stringify(actual)?.slice(0, 80)}, expected a list`);
      return found;
    }
    if (actual.length !== expected.length) found.push(`${path}: ${actual.length} items, expected ${expected.length}`);
    for (let i = 0; i < Math.min(actual.length, expected.length); i++)
      differencesFrom(actual[i], expected[i], `${path}[${i}]`, tolerance, found);
    return found;
  }
  if (expected && typeof expected === 'object') {
    const e = expected as Record<string, unknown>;
    if ('seen' in e) return found;
    if (!actual || typeof actual !== 'object') {
      found.push(`${path}: ${String(actual)}, expected an object`);
      return found;
    }
    const a = actual as Record<string, unknown>;
    for (const key of new Set([...Object.keys(e), ...Object.keys(a)])) {
      if (!(key in a)) found.push(`${path}.${key}: missing`);
      else if (!(key in e)) found.push(`${path}.${key}: not in homr's`);
      else differencesFrom(a[key], e[key], `${path}.${key}`, tolerance, found);
    }
    return found;
  }
  if ((actual ?? null) !== (expected ?? null)) found.push(`${path}: ${String(actual)}, expected ${String(expected)}`);
  return found;
}

export function expectSameAsRecorded(actual: unknown, expected: unknown, where = '', tolerance = 1e-6) {
  expect(differencesFrom(actual, expected, where, tolerance)).toEqual([]);
}
