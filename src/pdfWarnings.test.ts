import { afterEach, expect, test, vi } from 'vitest';
import { REMOVED_IMAGE, removedImages, watchPdfWarnings } from './pdfWarnings.ts';

const original = console.warn;
afterEach(() => {
  console.warn = original;
});

/** console.warn replaced by a function that records each call, as the console would write it. */
function recorded() {
  const lines: unknown[][] = [];
  console.warn = (...args: unknown[]) => lines.push(args);
  return lines;
}

test('counts each removed image and writes nothing about it', () => {
  const lines = recorded();
  const stop = watchPdfWarnings({ quiet: false });
  const before = removedImages();
  console.warn(REMOVED_IMAGE);
  console.warn(REMOVED_IMAGE);
  stop();
  expect(removedImages() - before).toBe(2);
  expect(lines).toEqual([]);
});

test('writes the other warnings of PDF.js, and everything else, as before', () => {
  const lines = recorded();
  const stop = watchPdfWarnings({ quiet: false });
  console.warn('Warning: Indexing all PDF objects');
  console.warn('another library', 1);
  stop();
  expect(lines).toEqual([['Warning: Indexing all PDF objects'], ['another library', 1]]);
});

test('when quiet, writes no warning of PDF.js but writes everything else', () => {
  const lines = recorded();
  const stop = watchPdfWarnings({ quiet: true });
  const before = removedImages();
  console.warn('Warning: Font "from the file" is not available.');
  console.warn(REMOVED_IMAGE);
  console.warn('another library');
  stop();
  expect(lines).toEqual([['another library']]);
  expect(removedImages() - before).toBe(1);
});

test('does not count a warning that only holds the text of a removed image', () => {
  recorded();
  const stop = watchPdfWarnings({ quiet: true });
  const before = removedImages();
  console.warn(`Warning: Font "${REMOVED_IMAGE}" is not available.`);
  stop();
  expect(removedImages()).toBe(before);
});

test('puts console.warn back when the last watch stops, and only then', () => {
  const lines = recorded();
  const replaced = console.warn;
  const first = watchPdfWarnings({ quiet: true });
  const second = watchPdfWarnings({ quiet: false });
  first();
  first();
  expect(console.warn).not.toBe(replaced);
  // The quiet watch has stopped: warnings of PDF.js are written again.
  console.warn('Warning: one');
  second();
  expect(console.warn).toBe(replaced);
  console.warn(REMOVED_IMAGE);
  expect(lines).toEqual([['Warning: one'], [REMOVED_IMAGE]]);
});

test('leaves a console.warn that replaced the watch in place', () => {
  recorded();
  const stop = watchPdfWarnings({ quiet: false });
  const later = vi.fn();
  console.warn = later;
  stop();
  expect(console.warn).toBe(later);
});
