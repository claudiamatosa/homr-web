import { expect, test } from 'vitest';
import type { Image } from './image.ts';
import { countMeasures, countQuarters, type LineLayout, lineStarts, linesOf, stripsOf, textItemsOf } from './layout.ts';
import { Element, subElement } from './xml.ts';

/** A page in BGR whose every pixel is blue = its row, green = 1 and red = 2, to check where strips come from. */
function rows(width: number, height: number): Image {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([y, 1, 2], (y * width + x) * 3);
  return { width, height, channels: 3, data };
}
const line = (measure: number, top: number, left = 0.05): LineLayout => ({
  measure,
  top,
  bottom: top + 0.05,
  left,
  right: 0.95,
});

test('cuts out the space above the first line, an indented line and a line with more space above it', () => {
  const lines = [line(0, 0.1), line(3, 0.25), line(6, 0.4, 0.15), line(9, 0.55), line(12, 0.8)];
  const strips = stripsOf(rows(100, 200), lines);
  const round = (share: number) => Math.round(share * 1000) / 1000;
  expect(strips.map(({ measure, top, bottom }) => [measure, round(top), round(bottom)])).toEqual([
    [0, 0, 0.1],
    [6, 0.3, 0.4],
    [12, 0.6, 0.8],
  ]);
  const [first, indented] = strips;
  expect([first.width, first.height, first.data.length]).toEqual([100, 20, 100 * 20 * 4]);
  // RGBA, as ImageData has it, from the top of the strip down.
  expect([...first.data.subarray(0, 4)]).toEqual([2, 1, 0, 255]);
  expect([...indented.data.subarray(0, 4)]).toEqual([2, 1, 60, 255]);
  expect(indented.data[(19 * 100 + 50) * 4 + 2]).toBe(79);
});

test('makes strips of a large picture smaller, and reads grey pictures too', () => {
  const [strip] = stripsOf(rows(4000, 10), [line(0, 0.5)]);
  expect([strip.width, strip.height]).toEqual([2000, 3]);
  const grey: Image = { width: 10, height: 10, channels: 1, data: new Uint8Array(100).fill(200) };
  expect([...stripsOf(grey, [line(0, 0.5)])[0].data.subarray(0, 4)]).toEqual([200, 200, 200, 255]);
});

test('gives no strip for a line with no room above it', () => {
  expect(stripsOf(rows(100, 200), [line(0, 0)])).toEqual([]);
});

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

/** A page whose first part has a measure for each entry: a time signature that starts there, or null. */
function timed(measures: ([string, string] | null)[]): Element {
  const root = new Element('score-partwise');
  const part = subElement(root, 'part', { id: 'P1' });
  for (const time of measures) {
    const measure = subElement(part, 'measure');
    if (!time) continue;
    const signature = subElement(subElement(measure, 'attributes'), 'time');
    subElement(signature, 'beats').text = time[0];
    subElement(signature, 'beat-type').text = time[1];
  }
  return root;
}

test('counts the quarter notes of a page from its time signatures', () => {
  expect(countQuarters(timed([['3', '4'], null, null]), null)).toBe(9);
  expect(
    countQuarters(
      timed([
        ['2', '4'],
        ['3', '4'],
      ]),
      null,
    ),
  ).toBe(5);
});

test('counts a page in the time signature it carries from the page before', () => {
  expect(countQuarters(timed([null, null]), [['6', '8']])).toBe(6);
});

test('counts a page in 4/4 when no time signature is known', () => {
  expect(countQuarters(timed([null, null]), null)).toBe(8);
});
