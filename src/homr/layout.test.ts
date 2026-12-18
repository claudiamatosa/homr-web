import { expect, test } from 'vitest';
import { countMeasures, lineStarts, linesOf, textItemsOf } from './layout.ts';
import { Element, subElement } from './xml.ts';

/** A page of MusicXML whose first part has a new line of music at the given measures, counted from 0. */
function page(measures: number, newLines: number[]) {
  const root = new Element('score-partwise');
  for (const id of ['P1', 'P2']) {
    const part = subElement(root, 'part', { id });
    for (let i = 0; i < measures; i++) {
      const measure = subElement(part, 'measure', { number: String(i + 1) });
      if (newLines.includes(i)) subElement(measure, 'print', { 'new-system': 'yes' });
    }
  }
  return root;
}

test('finds where each line of the first part starts, the first line included', () => {
  expect(lineStarts(page(12, [4, 8]))).toEqual([0, 4, 8]);
  expect(lineStarts(page(12, [0, 4, 8]))).toEqual([0, 4, 8]);
  expect(countMeasures(page(12, []))).toBe(12);
});

test('puts each line where its top staff is, from top to bottom, counting measures through the piece', () => {
  const bounds = [
    { top: 0.5, bottom: 0.6, left: 0.1, right: 0.9 },
    { top: 0.2, bottom: 0.3, left: 0.15, right: 0.9 },
  ];
  expect(linesOf(bounds, [0, 4], 10)).toEqual([
    { measure: 10, top: 0.2, bottom: 0.3, left: 0.15, right: 0.9 },
    { measure: 14, top: 0.5, bottom: 0.6, left: 0.1, right: 0.9 },
  ]);
  // When the counts differ, only the lines both agree on are kept.
  expect(linesOf(bounds, [0], 0)).toHaveLength(1);
});

test('gives the text of a PDF page with its place as shares of the page, from the top left', () => {
  // A page 600 by 800 points, drawn at twice the size: PDF.js counts from the bottom left.
  const viewport = {
    width: 1200,
    height: 1600,
    scale: 2,
    convertToViewportPoint: (x: number, y: number) => [x * 2, (800 - y) * 2],
  };
  const items = [
    { str: 'Concerto', transform: [24, 0, 0, 24, 150, 700], width: 120 },
    { str: '  ', transform: [10, 0, 0, 10, 0, 0], width: 5 },
    { type: 'beginMarkedContent' },
  ];
  const [title, ...rest] = textItemsOf(items, viewport);
  expect(rest).toEqual([]);
  expect(title.text).toBe('Concerto');
  expect(title.left).toBeCloseTo(0.25);
  expect(title.top).toBeCloseTo((100 - 24) / 800);
  expect(title.width).toBeCloseTo(0.2);
  expect(title.height).toBeCloseTo(24 / 800);
});
