import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';

type Window = Record<string, (...args: unknown[]) => Promise<unknown>>;
const call = (page: Page, name: string, ...args: unknown[]) =>
  page.evaluate(([n, a]) => (window as unknown as Window)[n as string](...(a as unknown[])), [name, args] as const);

test('draws PDF pages as homr’s reference pages were drawn', async ({ page, browserName }) => {
  const references = ['/corpus/pages/two-pages/score/001.png', '/corpus/pages/two-pages/score/002.png'];
  const { pages } = (await call(page, 'comparePages', '/corpus/pieces/two-pages/score.pdf', references)) as {
    pages: { size: number[]; reference: number[]; same: number; close: number }[];
  };
  expect(pages).toHaveLength(2);
  for (const p of pages) {
    expect(p.size).toEqual(p.reference);
    // A canvas in a worker smooths edges a little differently from the page's canvas the references were drawn on:
    // in Chrome 99.76% of values are equal and 99.999% within 8 grey levels; WebKit smooths text more (98.4% within
    // 8). The music is compared in reader.spec and corpus.spec.
    expect(p.close, browserName).toBeGreaterThanOrEqual(browserName === 'webkit' ? 0.98 : 0.995);
  }
});

test('turns a sideways photo the right way up', async ({ page }) => {
  const result = (await call(page, 'drawSizes', ['/corpus/fixtures/sideways.jpg'])) as {
    pages: { width: number; height: number }[];
  };
  expect(result.pages.map((p) => [p.width, p.height])).toEqual([[2483, 3512]]);
});

test('refuses files it can’t read', async ({ page }) => {
  for (const url of ['/corpus/fixtures/locked.pdf', '/corpus/fixtures/broken.pdf'])
    expect(await call(page, 'drawSizes', [url]), url).toEqual({ error: { kind: 'unreadable', page: 1 } });
  expect(await call(page, 'drawSizes', [], { textAsPdf: true })).toEqual({ error: { kind: 'unreadable', page: 1 } });
  expect(await call(page, 'drawSizes', [], { emptyBlob: true })).toEqual({ error: { kind: 'unreadable', page: 1 } });
  const many = await call(page, 'drawSizes', ['/corpus/pages/two-pages/score/001.png'], { copies: 201 });
  expect(many).toMatchObject({ error: { kind: 'too-large' } });
});

test('scales down a very large image', async ({ page }) => {
  const result = (await call(page, 'drawSizes', [], { bigPng: [9000, 6000] })) as {
    pages: { width: number; height: number; scaledFrom?: number[] }[];
  };
  expect(result.pages).toEqual([{ file: 1, page: 1, width: 4800, height: 3200, scaledFrom: [9000, 6000] }]);
});

test('fails on a PDF with an image of more than 100 megapixels, wherever the image is', async ({ page }) => {
  for (const place of ['xobject', 'inline', 'form'])
    expect(await call(page, 'drawSizes', [], { pdfImages: [[[10_001, 10_000]], place] }), place).toEqual({
      error: { kind: 'too-large', page: 1 },
    });
});

test('draws a PDF with a large image under the limit', async ({ page }) => {
  expect(await call(page, 'drawSizes', [], { pdfImages: [[[6000, 8000]], 'xobject'] })).toEqual({
    pages: [{ file: 1, page: 1, width: 2479, height: 3508 }],
  });
});

test('fails on the second page of a PDF when the image over the limit is on it, and gives no pages', async ({
  page,
}) => {
  const sizes = [
    [100, 100],
    [10_001, 10_000],
  ];
  expect(await call(page, 'drawSizes', [], { pdfImages: [sizes, 'xobject'] })).toEqual({
    error: { kind: 'too-large', page: 2 },
  });
});
