import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createCanvas } from '@napi-rs/canvas';
import { expect, test, vi } from 'vitest';
import { type ImagePlace, pdfWithImage, pdfWithImages } from '../../test/pdfs.ts';
import { ReadError } from '../errors.ts';
import type { DrawnPage } from '../pages.ts';
import { countPages, drawPages } from './pages.ts';

/** A picture with a black square in the top left corner. */
function picture(width: number, height: number, type: 'image/png' | 'image/jpeg' | 'image/webp') {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'black';
  context.fillRect(0, 0, 40, 40);
  return new Blob([new Uint8Array(canvas.toBuffer(type as 'image/png'))]);
}

/** A JPEG marked to be turned a quarter clockwise to be shown: orientation 6 in EXIF. */
async function turned(blob: Blob) {
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  // biome-ignore format: one row for each part of the segment.
  const exif = Uint8Array.of(
    0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  );
  return new Blob([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
}

const all = async (pages: AsyncGenerator<DrawnPage>) => {
  const drawn: DrawnPage[] = [];
  for await (const page of pages) drawn.push(page);
  return drawn;
};
/** Whether the pixel is dark: pages are BGR. */
const isDark = ({ image }: DrawnPage, x: number, y: number) => image.data[(y * image.width + x) * 3] < 128;
const failure = async (pages: AsyncGenerator<DrawnPage>) =>
  all(pages).then(
    () => undefined,
    (error) => error,
  );
const pdf = () => new Blob([readFileSync('corpus/pieces/two-pages/score.pdf')]);

test.each(['image/png', 'image/jpeg', 'image/webp'] as const)('draws a %s picture as it is', async (type) => {
  const [page] = await all(drawPages([picture(300, 200, type)]));
  expect(page).toMatchObject({ file: 1, page: 1, image: { width: 300, height: 200, channels: 3 } });
  expect(page.scaledFrom).toBeUndefined();
  expect(isDark(page, 10, 10)).toBe(true);
  expect(isDark(page, 290, 10)).toBe(false);
});

test('turns a photo the way it is marked, as a browser does', async () => {
  const [page] = await all(drawPages([await turned(picture(300, 200, 'image/jpeg'))]));
  expect(page.image).toMatchObject({ width: 200, height: 300 });
  expect(isDark(page, 190, 10)).toBe(true);
  expect(isDark(page, 10, 10)).toBe(false);
});

test('draws a picture that is too wide smaller, and reports it', async () => {
  const [page] = await all(drawPages([picture(9600, 100, 'image/png')]));
  expect(page.image).toMatchObject({ width: 4800, height: 50 });
  expect(page.scaledFrom).toEqual([9600, 100]);
});

test('draws each page of a PDF at 300 dpi, with the words', async () => {
  const pages = await all(drawPages([pdf()]));
  expect(pages.map(({ file, page }) => [file, page])).toEqual([
    [1, 1],
    [1, 2],
  ]);
  // The page is 596 by 843 points, and a point is 1/72 of an inch: the size a browser draws it at too.
  expect(pages[0].image).toMatchObject({ width: 2483, height: 3512, channels: 3 });
  expect(pages[0].text?.length).toBeGreaterThan(0);
  expect(pages[0].text?.every(({ left, top }) => left >= 0 && left <= 1 && top >= 0 && top <= 1)).toBe(true);
});

test('counts files and pages in order', async () => {
  const files = [picture(100, 100, 'image/png'), pdf(), picture(100, 100, 'image/jpeg')];
  expect(await countPages(files)).toBe(4);
  expect((await all(drawPages(files))).map(({ file, page }) => [file, page])).toEqual([
    [1, 1],
    [2, 1],
    [2, 2],
    [3, 1],
  ]);
});

test('fails on a file of another kind, whatever the name', async () => {
  const error = await failure(drawPages([new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'])]));
  expect(error).toBeInstanceOf(ReadError);
  expect(error).toMatchObject({ kind: 'unreadable', page: 1 });
});

test.each([
  ['an empty file', new Blob([])],
  ['a PDF that stops after the first bytes', new Blob(['%PDF-1.4\n1 0 obj\n<< /Type /Catalog'])],
  [
    'a picture that stops after the first bytes',
    new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)]),
  ],
])('fails on %s', async (_, blob) => {
  expect(await failure(drawPages([blob]))).toMatchObject({ name: 'ReadError', kind: 'unreadable' });
});

test('counts a file that cannot be opened as one page', async () => {
  expect(await countPages([new Blob(['%PDF-1.4 broken']), new Blob(['text'])])).toBe(2);
});

test('fails on more than 200 files before drawing any', async () => {
  const one = picture(10, 10, 'image/png');
  expect(await failure(drawPages(Array.from({ length: 201 }, () => one)))).toMatchObject({ kind: 'too-large' });
});

test('fails on a picture of more than 100 megapixels', async () => {
  expect(await failure(drawPages([picture(10_001, 10_000, 'image/png')]))).toMatchObject({
    kind: 'too-large',
    page: 1,
  });
});

test('fails on a small file that claims a huge picture, before decoding it', async () => {
  // Only the signature and the header of a PNG of 30,000 by 30,000: a decoder would fail on it as unreadable.
  // biome-ignore format: one row for each part of the file.
  const header = Uint8Array.of(
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, 8, 0, 0, 0, 0,
  );
  expect(await failure(drawPages([new Blob([header])]))).toMatchObject({ kind: 'too-large', page: 1 });
});

/** The two-page score with a wrong offset for the cross-reference table: PDF.js still opens it, and warns by default. */
const misplacedTable = () => {
  const text = readFileSync('corpus/pieces/two-pages/score.pdf').toString('latin1');
  const changed = text.replace('startxref\n40596', 'startxref\n40000');
  if (changed === text) throw new Error('The fixture changed: the offset of the table was not found');
  return new Blob([Buffer.from(changed, 'latin1')]);
};

/** Everything written to the console and to the standard streams of this thread while `run` runs. */
async function written(run: () => Promise<unknown>) {
  const lines: string[] = [];
  const record = (...args: unknown[]) => {
    lines.push(args.map(String).join(' '));
    return true;
  };
  const spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(record),
    ),
    vi.spyOn(process.stderr, 'write').mockImplementation(record),
    vi.spyOn(process.stdout, 'write').mockImplementation(record),
  ];
  try {
    await run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return lines;
}

test('writes nothing to the console about a PDF that PDF.js warns about', async () => {
  const lines = await written(async () => {
    expect(await countPages([misplacedTable()])).toBe(2);
    expect(await all(drawPages([misplacedTable()]))).toHaveLength(2);
  });
  expect(lines).toEqual([]);
});

test('writes nothing about a PDF that cannot be opened, which fails as before', async () => {
  let error: unknown;
  const lines = await written(async () => {
    expect(await countPages([new Blob(['%PDF-1.4\n1 0 obj\n<< /Type /Catalog'])])).toBe(1);
    error = await failure(drawPages([new Blob(['%PDF-1.4\n1 0 obj\n<< /Type /Catalog'])]));
  });
  expect(error).toMatchObject({
    name: 'ReadError',
    kind: 'unreadable',
    page: 1,
    message: expect.stringMatching(/^This PDF can't be opened: /),
  });
  expect(lines).toEqual([]);
});

test('stops between pages when asked to', async () => {
  const stop = new AbortController();
  const pages = drawPages([pdf()], { signal: stop.signal });
  await pages.next();
  stop.abort();
  await expect(pages.next()).rejects.toMatchObject({ name: 'AbortError' });
});

const hostile = (place: ImagePlace = 'xobject') => new Blob([pdfWithImage(10_001, 10_000, place)]);

test.each([
  ['a page', 'xobject'],
  ['the content of a page', 'inline'],
  ['a form on a page', 'form'],
] as const)(
  'fails on a PDF with an image of more than 100 megapixels in %s, and writes nothing about it',
  async (_, place) => {
    let error: unknown;
    const lines = await written(async () => {
      error = await failure(drawPages([pdf(), hostile(place)]));
    });
    expect(error).toMatchObject({ name: 'ReadError', kind: 'too-large', page: 3, message: 'The picture is too large' });
    expect(lines).toEqual([]);
  },
);

test('draws a PDF with a large image under the limit, as before', async () => {
  const [page] = await all(drawPages([new Blob([pdfWithImage(6000, 8000)])]));
  expect(page.image).toMatchObject({ width: 2479, height: 3508 });
  expect(isDark(page, 1240, 1754)).toBe(true);
});

test('fails at once, in little memory, on a PDF of a few kilobytes with an image of 400 megapixels', async () => {
  // In a separate process, so that the peak memory of the drawing alone is measured, and so that a failure can't take
  // the memory of the tests. Before the limit, drawing this page took 5.4 GB and 4.5 seconds.
  const url = (path: string) => pathToFileURL(resolve(import.meta.dirname, path)).href;
  const code = `
    import { drawPages } from ${JSON.stringify(url('pages.ts'))};
    import { pdfWithImage } from ${JSON.stringify(url('../../test/pdfs.ts'))};
    // PDF.js is loaded first, with a small PDF, so that the time is that of the large one alone.
    for await (const page of drawPages([new Blob([pdfWithImage(10, 10)])])) {}
    const bytes = pdfWithImage(20_000, 20_000);
    const started = performance.now();
    let error;
    try { for await (const page of drawPages([new Blob([bytes])])) {} } catch (e) { error = { kind: e.kind, page: e.page }; }
    console.log(JSON.stringify({
      bytes: bytes.length, error, seconds: (performance.now() - started) / 1000,
      megabytes: process.resourceUsage().maxRSS / 1024,
    }));`;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--no-warnings', '--experimental-transform-types', '--max-old-space-size=1024', '--input-type=module', '-e', code],
    { timeout: 60_000 },
  );
  const { bytes, error, seconds, megabytes } = JSON.parse(stdout);
  expect(bytes).toBeLessThan(4096);
  expect(error).toEqual({ kind: 'too-large', page: 1 });
  // The memory is what the test protects; the time only catches a decoding of the image, which took seconds.
  expect(seconds).toBeLessThan(10);
  expect(megabytes).toBeLessThan(1000);
});

test('fails on the second page of a PDF when the image over the limit is on it, after drawing the first', async () => {
  const drawn: number[] = [];
  const error = await failure(
    (async function* () {
      for await (const page of drawPages([
        new Blob([
          pdfWithImages([
            [100, 100],
            [10_001, 10_000],
          ]),
        ]),
      ])) {
        drawn.push(page.page);
        yield page;
      }
    })(),
  );
  expect(error).toMatchObject({ name: 'ReadError', kind: 'too-large', page: 2 });
  expect(drawn).toEqual([1]);
});

test('writes nothing about a warning of PDF.js given after a document is closed', async () => {
  // In a separate process, with nothing replacing the console, as in the thread of the reader: everything that
  // reaches the standard streams is seen.
  const url = (path: string) => pathToFileURL(resolve(import.meta.dirname, path)).href;
  const code = `
    import { drawPages } from ${JSON.stringify(url('pages.ts'))};
    import { pdfWithImage } from ${JSON.stringify(url('../../test/pdfs.ts'))};
    for await (const page of drawPages([new Blob([pdfWithImage(10, 10)])])) {}
    // What PDF.js writes for a warning, as a task that ends after the document is closed would write it.
    console.warn('Warning: Font "text from the file" is not available.');
    process.stdout.write('done');`;
  const { stdout, stderr } = await promisify(execFile)(
    process.execPath,
    ['--no-warnings', '--experimental-transform-types', '--input-type=module', '-e', code],
    { timeout: 60_000 },
  );
  expect({ stdout, stderr }).toEqual({ stdout: 'done', stderr: '' });
});
