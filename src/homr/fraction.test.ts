import { expect, test } from 'vitest';
import { Fraction } from './fraction.ts';

test("computes as Python's Fraction", () => {
  // Fraction(3, 8) + Fraction(1, 6) == Fraction(13, 24); Fraction(2, -4) == Fraction(-1, 2).
  expect(new Fraction(3, 8).add(new Fraction(1, 6)).toString()).toBe('13/24');
  expect(new Fraction(2, -4).toString()).toBe('-1/2');
  expect(new Fraction(1, 4).mul(new Fraction(2, 3)).toString()).toBe('1/6');
  expect(new Fraction(1, 3).sub(new Fraction(1, 2)).abs().toString()).toBe('1/6');
  expect(new Fraction(1, 3).compare(new Fraction(2, 6))).toBe(0);
  expect(new Fraction(1, 2).compare(new Fraction(1, 3))).toBeGreaterThan(0);
});
