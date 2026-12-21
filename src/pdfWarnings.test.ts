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

test('a watch of a document on top of a quiet watch that stays on counts a removed image once', () => {
  const lines = recorded();
  const before = removedImages();
  // As in Node: the watch of the thread stays on, and each document starts and stops a watch of its own.
  const stopThread = watchPdfWarnings({ quiet: true });
  const thread = console.warn;
  const stopDocument = watchPdfWarnings({ quiet: true });
  console.warn(REMOVED_IMAGE);
  console.warn('Warning: Font "from the file" is not available.');
  stopDocument();
  expect(console.warn).toBe(thread);
  console.warn('Warning: given after the document is closed.');
  expect(removedImages() - before).toBe(1);
  expect(lines).toEqual([]);
  stopThread();
});

test.each([
  ['in the order they started', false, 'first'],
  ['in the opposite order', false, 'second'],
  ['in the order they started, when quiet', true, 'first'],
  ['in the opposite order, when quiet', true, 'second'],
] as const)('puts back console.warn as it was when two watches that overlap stop %s', (_, quiet, stopFirst) => {
  const lines = recorded();
  const original = console.warn;
  const before = removedImages();
  const first = watchPdfWarnings({ quiet });
  const second = watchPdfWarnings({ quiet });
  console.warn(REMOVED_IMAGE);
  console.warn('Warning: Indexing all PDF objects');
  if (stopFirst === 'first') {
    first();
    second();
  } else {
    second();
    first();
  }
  expect(console.warn).toBe(original);
  expect(removedImages() - before).toBe(1);
  expect(lines).toEqual(quiet ? [] : [['Warning: Indexing all PDF objects']]);
});

test('a watch stopped twice puts back console.warn once, and leaves a later watch in place', () => {
  const lines = recorded();
  const original = console.warn;
  const stop = watchPdfWarnings({ quiet: true });
  stop();
  stop();
  expect(console.warn).toBe(original);
  const later = watchPdfWarnings({ quiet: false });
  const wrapper = console.warn;
  stop();
  expect(console.warn).toBe(wrapper);
  later();
  expect(console.warn).toBe(original);
  expect(lines).toEqual([]);
});

test('a console.warn that replaces an open watch is kept when the watch stops, and receives what it is given', () => {
  const lines = recorded();
  const original = console.warn;
  const before = removedImages();
  const stop = watchPdfWarnings({ quiet: true });
  const replacement = vi.fn();
  console.warn = replacement;
  stop();
  expect(console.warn).toBe(replacement);
  expect(console.warn).not.toBe(original);
  console.warn(REMOVED_IMAGE);
  expect(replacement).toHaveBeenCalledWith(REMOVED_IMAGE);
  expect(removedImages()).toBe(before);
  expect(lines).toEqual([]);
});
