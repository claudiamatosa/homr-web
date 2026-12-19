import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { differences, musicOf } from '../test/sameMusic.ts';
import { expect, test } from './test.ts';

interface Outcome {
  result?: {
    musicXml: string;
    pages: { file: number; page: number; staves: number }[];
    warnings: { kind: string; file: number; page: number; staffSpace?: number }[];
  };
  error?: { name: string; kind?: string; message: string };
}
const read = (page: Page, specs: unknown[], options: unknown = {}) =>
  page.evaluate(
    ([s, o]) => (window as unknown as { readPiece(s: unknown, o: unknown): Promise<Outcome> }).readPiece(s, o),
    [specs, options] as const,
  );
const reference = musicOf(readFileSync('corpus/reference/two-pages/score.musicxml', 'utf8'));
const pngs = ['/corpus/pages/two-pages/score/001.png', '/corpus/pages/two-pages/score/002.png'];

test.beforeEach(({ browserName }) =>
  test.skip(browserName !== 'chromium', 'Every browser reads the corpus in corpus.spec'),
);

test('reads two-pages/score.pdf as homr does', async ({ page }) => {
  const { result, error } = await read(page, ['/corpus/pieces/two-pages/score.pdf']);
  expect(error).toBeUndefined();
  expect(differences(reference, musicOf(result!.musicXml))).toEqual([]);
  expect(result!.pages.map((p) => [p.file, p.page])).toEqual([
    [1, 1],
    [1, 2],
  ]);
  expect(result!.pages.every((p) => p.staves > 0)).toBe(true);
  expect(result!.warnings).toEqual([]);
  await expect.poll(() => page.workers().length).toBe(0);
});

test('gives strips above the first line of each picture page, and none for a PDF with words', async ({ page }) => {
  const strips = (outcome: Outcome) =>
    (outcome.result as unknown as { layout: { strips?: { top: number; width: number; height: number }[] }[] }).layout;
  const pictures = strips(await read(page, pngs));
  expect(pictures).toHaveLength(2);
  for (const { strips } of pictures) {
    expect(strips?.[0]).toMatchObject({ top: 0 });
    expect(strips![0].width * strips![0].height).toBeGreaterThan(0);
  }
  const pdf = strips(await read(page, ['/corpus/pieces/two-pages/score.pdf']));
  expect(pdf.every((p) => p.strips === undefined)).toBe(true);
});

test('warns about a blank page and reads the rest', async ({ page }) => {
  const { result } = await read(page, [pngs[0], { white: true }, pngs[1]]);
  expect(result!.warnings).toEqual([{ kind: 'empty-page', file: 2, page: 1 }]);
  expect(differences(reference, musicOf(result!.musicXml))).toEqual([]);
});

test('refuses a piece with no music', async ({ page }) => {
  const { error } = await read(page, [{ white: true }]);
  expect(error).toMatchObject({ name: 'ReadError', kind: 'no-music' });
});

test('warns about a low-resolution page', async ({ page }) => {
  const { result } = await read(page, [{ scaled: pngs[0], scale: 0.3 }]);
  expect(result!.warnings).toEqual([expect.objectContaining({ kind: 'low-resolution', file: 1, page: 1 })]);
});

test('rejects a model that isn’t the expected one', async ({ page }) => {
  const { error } = await read(page, [pngs[0]], { swap: ['encoder', 'decoder'] });
  expect(error).toMatchObject({ name: 'ReadError', kind: 'model' });
  await expect.poll(() => page.workers().length).toBe(0);
});

test('ends the worker on close', async ({ page }) => {
  await read(page, [pngs[0]]);
  await expect.poll(() => page.workers().length).toBe(0);
});

const keptCall = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(
    ([n, a]) =>
      (window as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[n as string](...(a as unknown[])),
    [name, args] as const,
  );

test('refuses an unreadable file, then reads the next one with the same reader', async ({ page }) => {
  await keptCall(page, 'openReader');
  expect(await keptCall(page, 'readWith', ['/corpus/fixtures/locked.pdf'])).toEqual({
    error: { name: 'ReadError', kind: 'unreadable', page: 1 },
  });
  expect(await keptCall(page, 'readWith', [pngs[0]])).toMatchObject({ result: { pages: 1 } });
  expect(await keptCall(page, 'readWith', ['big'])).toMatchObject({ error: { name: 'ReadError', kind: 'too-large' } });
  await keptCall(page, 'closeReader');
});

test('stops a read at once, then reads again', async ({ page }) => {
  await keptCall(page, 'openReader');
  expect(await keptCall(page, 'readWith', ['/corpus/pieces/two-pages/score.pdf'], { stopAfter: 1500 })).toMatchObject({
    error: { name: 'AbortError' },
  });
  await expect.poll(() => page.workers().length).toBe(0);
  expect(await keptCall(page, 'readWith', [pngs[0]])).toMatchObject({ result: { pages: 1 } });
  await keptCall(page, 'closeReader');
  await expect.poll(() => page.workers().length).toBe(0);
});
