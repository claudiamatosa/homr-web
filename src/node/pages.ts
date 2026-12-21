/**
 * The pages of the files homr-web is given, drawn in Node: PDFs with the build of PDF.js for Node, and pictures with
 * @napi-rs/canvas. The sizes and limits are those of the browser (src/pages.ts); only the canvas differs, and the same
 * pages give the same music. Files are untrusted: the kind of each is read from the first bytes, PDF.js never evaluates
 * code from them, and sizes and page counts are limited.
 */
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ReadError } from '../errors.ts';
import { type FileKind, kindOf } from '../fileKind.ts';
import { bgr } from '../homr/image.ts';
import { textItemsOf } from '../homr/layout.ts';
import { DPI, type DrawnPage, fitted, LIMITS } from '../pages.ts';
import { removedImages, watchPdfWarnings } from '../pdfWarnings.ts';
import { bytesOfKind, openFile, type ThreadFile } from './files.ts';
import { claimedSize } from './pictureSize.ts';

interface Options {
  signal?: AbortSignal;
}

/** The folder of pdfjs-dist, ending in a slash: the decoders, character maps and fonts of PDF.js are read from it. */
const assets = `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))}/`;

/** A white page, as a page is printed, to draw on and read BGR pixels back from. */
function canvasOf(width: number, height: number) {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  return { canvas, context, pixels: () => bgr(context.getImageData(0, 0, width, height)) };
}

let pdfjs: typeof import('pdfjs-dist') | undefined;

/**
 * The legacy build is the one PDF.js makes for Node. It draws on @napi-rs/canvas and starts no separate worker. Once
 * it is loaded, a quiet watch stays on for the life of the thread, which belongs to the reader: no warning of PDF.js
 * is written, even one given after a document is closed.
 */
async function loadPdfjs() {
  if (!pdfjs) {
    const loaded = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as typeof import('pdfjs-dist');
    if (!pdfjs) {
      watchPdfWarnings({ quiet: true });
      pdfjs = loaded;
    }
  }
  return pdfjs;
}

/**
 * Opens a PDF for drawing or for counting pages, the only two places where the Node entry calls PDF.js. The document
 * and the watch of the warnings end together, with `close`.
 */
const open = async (bytes: Uint8Array) => {
  const { getDocument, VerbosityLevel } = await loadPdfjs();
  // A warning of PDF.js can hold text from the file: a server would then log text chosen by whoever sent it. The level
  // is WARNINGS all the same, because a warning is the only trace of an image that PDF.js removes as too large, and
  // the watches keep every warning of PDF.js from the console: the one started with PDF.js, and one for the document,
  // which wraps console.warn as it is now, in case something replaced it since. PDF.js writes no errors to the
  // console: failures reach the code as rejected promises. getDocument sets the level for the code of PDF.js in this
  // thread and sends it to the code that parses the file, which runs here too, in the same thread.
  const stopWatching = watchPdfWarnings({ quiet: true });
  let task: ReturnType<typeof getDocument>;
  try {
    task = getDocument({
      data: bytes,
      verbosity: VerbosityLevel.WARNINGS,
      // An image of more pixels is removed by PDF.js before it is decoded, with a warning that is counted.
      maxImageSize: LIMITS.sourcePixels,
      // Scans often use JBIG2 or JPEG 2000, which PDF.js decodes with WebAssembly; exports may need standard fonts.
      wasmUrl: `${assets}wasm/`,
      cMapUrl: `${assets}cmaps/`,
      standardFontDataUrl: `${assets}standard_fonts/`,
      iccUrl: `${assets}iccs/`,
      // Fonts are drawn as shapes by PDF.js itself: fonts of the computer would make pages differ between servers.
      disableFontFace: true,
      useSystemFonts: false,
    });
  } catch (error) {
    stopWatching();
    throw error;
  }
  return { task, close: () => task.destroy().finally(stopWatching) };
};

async function* pdfPages(
  bytes: Uint8Array,
  file: number,
  first: number,
  { signal }: Options,
): AsyncGenerator<DrawnPage> {
  const { task, close } = await open(bytes);
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (error) {
    await close();
    // A password, a broken file, or something that only starts like a PDF.
    throw new ReadError('unreadable', `This PDF can't be opened: ${(error as Error).message}`, first);
  }
  try {
    if (first - 1 + pdf.numPages > LIMITS.pages)
      throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, first);
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(n);
      let viewport = page.getViewport({ scale: DPI / 72 });
      const natural: [number, number] = [Math.round(viewport.width), Math.round(viewport.height)];
      const [width, height, scaled] = fitted(...natural);
      if (scaled) viewport = page.getViewport({ scale: (DPI / 72) * (width / natural[0]) });
      const { canvas, context, pixels } = canvasOf(width, height);
      const removed = removedImages();
      try {
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
      } catch (error) {
        throw new ReadError('unreadable', `Page ${n} can't be drawn: ${(error as Error).message}`, first + n - 1);
      }
      // A page drawn without an image would be read as it is drawn: perhaps as a page without music.
      if (removedImages() > removed) throw new ReadError('too-large', 'The picture is too large', first + n - 1);
      const image = pixels();
      const text = textItemsOf((await page.getTextContent()).items, viewport);
      page.cleanup();
      yield { file, page: n, image, text, ...(scaled ? { scaledFrom: natural } : {}) };
    }
  } finally {
    await close();
  }
}

async function picture(
  bytes: Uint8Array,
  kind: Exclude<FileKind, 'pdf'>,
  file: number,
  at: number,
): Promise<DrawnPage> {
  // Checked before decoding, which takes memory for every pixel the file claims, however small the file is.
  const claimed = claimedSize(bytes, kind);
  if (!claimed) throw new ReadError('unreadable', "This picture can't be opened: no size was found", at);
  if (claimed[0] * claimed[1] > LIMITS.sourcePixels) throw new ReadError('too-large', 'The picture is too large', at);
  let image: Awaited<ReturnType<typeof loadImage>>;
  try {
    // A photo that is marked with the way up comes out that way, as in a browser.
    image = await loadImage(bytes);
  } catch (error) {
    throw new ReadError('unreadable', `This picture can't be opened: ${(error as Error).message}`, at);
  }
  const natural: [number, number] = [image.width, image.height];
  if (natural[0] * natural[1] > LIMITS.sourcePixels) throw new ReadError('too-large', 'The picture is too large', at);
  const [width, height, scaled] = fitted(...natural);
  const { context, pixels } = canvasOf(width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return { file, page: 1, image: pixels(), ...(scaled ? { scaledFrom: natural } : {}) };
}

/**
 * Every page of the files, in order, one at a time. Each file is read into one buffer when the pages before it are done,
 * and nothing here keeps the buffer once the pages of that file are drawn.
 */
export async function* drawPages(files: ThreadFile[], options: Options = {}): AsyncGenerator<DrawnPage> {
  if (files.length > LIMITS.pages)
    throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, LIMITS.pages + 1);
  let drawn = 0;
  for (const [index, given] of files.entries()) {
    options.signal?.throwIfAborted();
    const file = index + 1;
    const at = drawn + 1;
    const source = await openFile(given, file, at);
    let bytes: Uint8Array;
    let kind: FileKind | null;
    try {
      if (source.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${file} is larger than 200 MB`, at);
      kind = kindOf(await source.head());
      if (kind === null) throw new ReadError('unreadable', `File ${file} is not a PDF, PNG, JPEG or WebP`, at);
      if (kind !== 'pdf') {
        drawn++;
        if (drawn > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, drawn);
      }
      bytes = await bytesOfKind(source, kind, file, at);
    } finally {
      // The file is closed before any page of it is drawn: the bytes are all that is needed from here on.
      await source.close();
    }
    if (kind === 'pdf') {
      for await (const page of pdfPages(bytes, file, at, options)) {
        drawn++;
        yield page;
      }
    } else yield await picture(bytes, kind, file, at);
  }
}

/**
 * How many pages the files have, for progress: PDFs are opened only to count them; a file that can't be opened counts
 * 1, and fails when it is drawn. The sizes of files given by path are checked first, before any file is read, as
 * src/reading.ts checks the sizes of Blobs before counting. A PDF is read here to be counted, and again by drawPages:
 * keeping the bytes in between would hold every PDF of the read at once.
 */
export async function countPages(files: ThreadFile[]): Promise<number> {
  for (const [index, given] of files.entries()) {
    if (typeof given !== 'string') continue;
    const source = await openFile(given, index + 1).catch(() => undefined);
    if (!source) continue;
    await source.close();
    if (source.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${index + 1} is larger than 200 MB`);
  }
  let total = 0;
  for (const [index, given] of files.entries()) {
    const source = await openFile(given, index + 1).catch(() => undefined);
    let bytes: Uint8Array | undefined;
    try {
      if (source && kindOf(await source.head()) === 'pdf') bytes = await bytesOfKind(source, 'pdf', index + 1);
    } catch {
      // Left to drawPages, which fails on it with the page.
    } finally {
      await source?.close();
    }
    if (!bytes) {
      total++;
      continue;
    }
    const { task, close } = await open(bytes);
    try {
      total += (await task.promise).numPages;
    } catch {
      total++;
    } finally {
      await close();
    }
  }
  return total;
}
