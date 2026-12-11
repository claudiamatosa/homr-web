import { expect, test } from 'vitest';
import { floorDiv, median, pyInt, pyRound, stableArgsort } from './python.ts';

test("rounds halves to even, as Python's round does", () => {
  expect([pyRound(2.5), pyRound(3.5), pyRound(-2.5), pyRound(0.5), pyRound(1.4)]).toEqual([2, 4, -2, 0, 1]);
  expect([pyRound(2.675, 2), pyRound(0.125, 2), pyRound(1.005, 2), pyRound(-0.375, 2)]).toEqual([2.67, 0.12, 1, -0.38]);
});

test("divides towards minus infinity, as Python's // does", () => {
  expect([floorDiv(-7, 2), floorDiv(7, 2), floorDiv(-7.5, 2)]).toEqual([-4, 3, -4]);
});

test("cuts towards zero, as Python's int() does", () => {
  expect([pyInt(-2.7), pyInt(2.7)]).toEqual([-2, 2]);
});

test('finds the median as NumPy does', () => {
  expect([median([3, 1, 2, 10]), median([5, 1, 3])]).toEqual([2.5, 3]);
});

test('sorts indices stably', () => {
  expect(stableArgsort([2, 1, 2, 1])).toEqual([1, 3, 0, 2]);
});
