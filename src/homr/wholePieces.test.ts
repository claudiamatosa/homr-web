import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { imageOf } from '../../test/images.ts';
import { haveModels, modelBytes } from '../../test/models.ts';
import { loadRecording, recordedPages } from '../../test/recordings.ts';
import { differences, musicOf } from '../../test/sameMusic.ts';
import { heapBytes, liveCount, loadCv } from './cv.ts';
import type { Image } from './image.ts';
import { countQuarters, lineStarts } from './layout.ts';
import { createModels, type Models } from './models.ts';
import type { NdArray } from './ndarray.ts';
import { NoStaffDetectedError, type PageInfo, runHomr } from './processImage.ts';
import { serialize } from './xml.ts';

const ROOT = resolve(import.meta.dirname, '..', '..');
const pages = recordedPages();
/** Each version of each piece, its pages as homr's cv2.imread decoded them (decoding images is the library's job). */
const pieces = [...new Set(pages.map((p) => `${p.piece}/${p.variant}`))].map((key) => {
  const [piece, variant] = key.split('/');
  const numbers = pages
    .filter((p) => p.piece === piece && p.variant === variant)
    .map((p) => p.page)
    .sort((a, b) => a - b);
  return { piece, variant, numbers };
});
const decoded = (piece: string, variant: string, page: number) =>
  imageOf((loadRecording(piece, variant, page, 'prepare') as { input: NdArray }).input);
const reference = (piece: string, variant: string) =>
  [
    join(ROOT, 'corpus', 'reference', piece, `${variant}.musicxml`),
    join(ROOT, 'corpus', 'private', piece, 'reference', `${variant}.musicxml`),
  ].find(existsSync);
/** A piece of several pages takes minutes while other test files share the processor. */
const PIECE_TIMEOUT = 15 * 60_000;
const blank = (like: Image): Image => ({ ...like, data: new Uint8Array(like.data.length).fill(255) });

describe.skipIf(pages.length === 0 || !haveModels())('whole pieces', () => {
  let models: Models;
  beforeAll(async () => {
    await loadCv();
    models = await createModels((name) => modelBytes(name), ['wasm']);
  });
  afterAll(() => models?.release());

  for (const { piece, variant, numbers } of pieces)
    test(
      `reads ${piece}/${variant} as homr does`,
      async () => {
        const expected = reference(piece, variant);
        if (!expected) return;
        const times: number[] = [];
        const xml = await runHomr(
          numbers.map((n) => decoded(piece, variant, n)),
          models,
          { onPage: (_page, seconds) => times.push(seconds) },
        );
        // Shown with --silent=false: Vitest hides what passing tests print.
        console.log(`${piece}/${variant}: ${times.map((t) => `${t.toFixed(1)} s`).join(', ')}`);
        expect(differences(musicOf(readFileSync(expected, 'utf8')), musicOf(serialize(xml)))).toEqual([]);
      },
      PIECE_TIMEOUT,
    );

  test(
    'skips a blank page among others, and refuses a piece with no music',
    async () => {
      const [first, second] = [1, 2].map((n) => decoded('two-pages', 'score', n));
      const withBlank = await runHomr([first, blank(first), second], models);
      const without = await runHomr([first, second], models);
      expect(differences(musicOf(serialize(without)), musicOf(serialize(withBlank)))).toEqual([]);
      await expect(runHomr([blank(first)], models)).rejects.toBeInstanceOf(NoStaffDetectedError);
    },
    PIECE_TIMEOUT,
  );

  test(
    'says where each line of music is on its page, and which measure starts it, through the piece',
    async () => {
      const two = [1, 2].map((n) => decoded('two-pages', 'score', n));
      const pages: PageInfo[] = [];
      const xml = await runHomr(two, models, { onPage: (_page, _seconds, info) => pages.push(info) });
      const lines = pages.flatMap((page) => page.lines);
      // The joined pages mark new lines inside each page; each page also starts on a new line.
      const pageStarts = pages.map((page) => page.lines[0].measure);
      const starts = [...new Set([...lineStarts(xml), ...pageStarts])].sort((a, b) => a - b);
      expect(lines.map((line) => line.measure)).toEqual(starts);
      expect(pageStarts[1]).toBeGreaterThan(0);
      // The length read so far grows with each page, and ends at the length of the whole piece.
      expect(pages[0].quarters).toBeGreaterThan(0);
      expect(pages[1].quarters).toBeGreaterThan(pages[0].quarters);
      expect(pages[1].quarters).toBe(countQuarters(xml, null));
      for (const page of pages) {
        expect(page.lines.map((line) => line.top)).toEqual(
          [...page.lines.map((line) => line.top)].sort((a, b) => a - b),
        );
        for (const { top, bottom, left, right } of page.lines) {
          expect(0 < top && top < bottom && bottom < 1).toBe(true);
          expect(0 <= left && left < right && right <= 1).toBe(true);
        }
      }
    },
    PIECE_TIMEOUT,
  );

  test(
    'keeps memory flat',
    async () => {
      const two = [1, 2].map((n) => decoded('two-pages', 'score', n));
      await runHomr(two, models);
      const heap = heapBytes();
      for (let i = 0; i < 2; i++) await runHomr(two, models);
      expect(heapBytes()).toBeLessThanOrEqual(heap);
      expect(liveCount()).toBe(0);
    },
    PIECE_TIMEOUT,
  );
});
