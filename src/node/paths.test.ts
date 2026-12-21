import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { ReadError } from '../errors.ts';
import { kindOf } from '../fileKind.ts';
import { type DrawnPage, LIMITS } from '../pages.ts';
import { bytesOfKind, openFile } from './files.ts';
import { countPages, drawPages } from './pages.ts';

/** Files given by path are opened by the thread: the same pages and the same errors as for the same bytes in a Blob. */

const root = resolve(import.meta.dirname, '..', '..');
let folder: string;
/** Writes the bytes to a file in the folder of this test, and gives the path. */
const fileOf = (name: string, bytes: Uint8Array | string) => {
  const path = join(folder, name);
  writeFileSync(path, bytes);
  return path;
};

beforeAll(() => {
  mkdirSync(join(root, '.tmp'), { recursive: true });
  folder = mkdtempSync(join(root, '.tmp', 'paths-test-'));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A picture with a black square in the top left corner. */
function picture(width: number, height: number, type: 'image/png' | 'image/jpeg' | 'image/webp') {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'black';
  context.fillRect(0, 0, 40, 40);
  return new Uint8Array(canvas.toBuffer(type as 'image/png'));
}
const score = () => new Uint8Array(readFileSync(join(root, 'corpus', 'pieces', 'two-pages', 'score.pdf')));
// biome-ignore format: one row for each part of the file.
const hugePngHeader = Uint8Array.of(
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
  0, 0, 0x75, 0x30, 0, 0, 0x75, 0x30, 8, 0, 0, 0, 0,
);

/** A page as numbers that can be compared: the pixels as a hash, with the size and the words. */
const summary = ({ file, page, image, text, scaledFrom }: DrawnPage) => ({
  file,
  page,
  width: image.width,
  height: image.height,
  pixels: createHash('sha256').update(image.data).digest('hex'),
  text,
  scaledFrom,
});
const drawn = async (files: (Blob | string)[]) => {
  const pages = [];
  for await (const page of drawPages(files)) pages.push(summary(page));
  return pages;
};
const failure = async (files: (Blob | string)[]) =>
  drawn(files).then(
    () => undefined,
    (error) => error,
  );

/** The error and the cause as a server may log them: neither may hold the path, which may be private. */
const logged = (error: ReadError) =>
  `${JSON.stringify({ ...error, message: error.message, cause: error.cause })} ${String(error.cause)}`;

/** A cause from the system that can cross to the main thread: the code, errno and syscall, and nothing else. */
const onlyTheCode = (code: string) =>
  expect.toSatisfy(
    (cause: object) =>
      (cause as { code?: string }).code === code &&
      Object.keys(cause).every((key) => ['code', 'errno', 'syscall'].includes(key)),
  );

describe('a file given by path', () => {
  test.each([
    ['a PNG', () => picture(300, 200, 'image/png'), 'page.png'],
    ['a JPEG', () => picture(300, 200, 'image/jpeg'), 'page.jpg'],
    ['a WebP', () => picture(300, 200, 'image/webp'), 'page.webp'],
    ['a picture that is drawn smaller', () => picture(9600, 100, 'image/png'), 'wide.png'],
    ['a PDF of two pages', score, 'score.pdf'],
  ])('gives the pages of %s that the same bytes in a Blob give', async (_, bytes, name) => {
    const content = bytes();
    const byPath = await drawn([fileOf(name, content)]);
    expect(byPath).toEqual(await drawn([new Blob([content])]));
    expect(byPath.length).toBeGreaterThan(0);
    if (name.endsWith('.pdf')) expect(byPath[0].text?.length).toBeGreaterThan(0);
  });

  test('is read in order with Blobs in the same list, and counted the same', async () => {
    const png = picture(100, 100, 'image/png');
    const jpeg = picture(100, 100, 'image/jpeg');
    const mixed = [fileOf('mixed.png', png), new Blob([score()]), fileOf('mixed.jpg', jpeg)];
    const blobs = [new Blob([png]), new Blob([score()]), new Blob([jpeg])];
    expect(await countPages(mixed)).toBe(4);
    expect(await countPages([fileOf('count.pdf', score()), new Blob([png])])).toBe(3);
    const pages = await drawn(mixed);
    expect(pages.map(({ file, page }) => [file, page])).toEqual([
      [1, 1],
      [2, 1],
      [2, 2],
      [3, 1],
    ]);
    expect(pages).toEqual(await drawn(blobs));
  });

  test('that is missing fails as a file that cannot be opened, with the system error as the cause', async () => {
    const path = join(folder, 'missing.pdf');
    const error = await failure([new Blob([picture(10, 10, 'image/png')]), path]);
    expect(error).toMatchObject({ name: 'ReadError', kind: 'unreadable', page: 2, cause: onlyTheCode('ENOENT') });
    expect(error.message).toBe("File 2 can't be opened");
    expect(logged(error)).not.toContain(folder);
    // Counting pages goes on, and leaves the error to the drawing, as for a Blob that can't be opened.
    expect(await countPages([path])).toBe(1);
  });

  test('that is a folder fails as a file that cannot be opened, with the system error as the cause', async () => {
    const path = join(folder, 'a-folder.pdf');
    mkdirSync(path);
    const error = await failure([path]);
    expect(error).toMatchObject({ name: 'ReadError', kind: 'unreadable', page: 1, cause: onlyTheCode('EISDIR') });
    expect(logged(error)).not.toContain(folder);
    expect(await countPages([path])).toBe(1);
  });

  test.skipIf(process.platform === 'win32')(
    'that is a named pipe is refused without being opened, with the code ENOTREG',
    async () => {
      const path = join(folder, 'pipe.pdf');
      execFileSync('mkfifo', [path]);
      // Opening a pipe for reading without O_NONBLOCK waits for a writer: a test that ends at all means it was not.
      const error = await failure([path]);
      expect(error).toMatchObject({ name: 'ReadError', kind: 'unreadable', page: 1, cause: onlyTheCode('ENOTREG') });
      expect(logged(error)).not.toContain(folder);
      expect(await countPages([path])).toBe(1);
    },
  );

  test('that changes between the first bytes and the whole file is refused', async () => {
    const path = fileOf('changes.png', picture(20, 20, 'image/png'));
    const source = await openFile(path, 1, 1);
    try {
      const kind = kindOf(await source.head());
      expect(kind).toBe('png');
      writeFileSync(path, 'Not a picture any more, but text of about the same length as the picture was, or longer.');
      await expect(bytesOfKind(source, kind!, 1, 1)).rejects.toMatchObject({
        name: 'ReadError',
        kind: 'unreadable',
        page: 1,
        message: "File 1 can't be opened",
      });
    } finally {
      await source.close();
    }
  });

  test.each([
    ['an empty file', 'empty.pdf', new Uint8Array()],
    ['text named as a PDF', 'text.pdf', 'Not a PDF at all, whatever the name'],
    ['a PDF that stops after the first bytes', 'short.pdf', '%PDF-1.4\n1 0 obj\n<< /Type /Catalog'],
    ['a small file that claims a huge picture', 'huge.png', hugePngHeader],
  ])('that is %s fails as the same bytes in a Blob fail', async (_, name, bytes) => {
    const byPath = await failure([fileOf(name, bytes)]);
    const byBlob = await failure([new Blob([bytes])]);
    expect(byBlob).toMatchObject({ name: 'ReadError' });
    expect(byPath).toMatchObject({ name: 'ReadError', kind: byBlob.kind, page: byBlob.page, message: byBlob.message });
  });

  test('that is larger than the limit fails before any of it is read, as a Blob of that size fails', async () => {
    // A sparse file: the size is claimed, and no blocks are written.
    const path = fileOf('large.pdf', '%PDF-1.4\n');
    truncateSync(path, LIMITS.fileBytes + 1);
    const byPath = await failure([path]);
    const byBlob = await failure([{ size: LIMITS.fileBytes + 1 } as Blob]);
    expect(byPath).toMatchObject({ name: 'ReadError', kind: 'too-large', page: 1, message: byBlob.message });
    // Counting pages fails on the size too, as src/reading.ts fails on the size of a Blob before counting.
    await expect(countPages([path])).rejects.toMatchObject({
      name: 'ReadError',
      kind: 'too-large',
      message: 'File 1 is larger than 200 MB',
    });
  });

  test('is not opened when the read was stopped after the file before', async () => {
    const stop = new AbortController();
    const pages = drawPages([fileOf('first.png', picture(10, 10, 'image/png')), join(folder, 'never-opened.png')], {
      signal: stop.signal,
    });
    await pages.next();
    stop.abort();
    // An AbortError, not the error of the missing second file: the second file is never opened.
    await expect(pages.next()).rejects.toMatchObject({ name: 'AbortError' });
  });
});
