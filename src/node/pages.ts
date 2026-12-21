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

/** The legacy build is the one PDF.js makes for Node. It draws on @napi-rs/canvas and starts no worker of its own. */
async function loadPdfjs() {
  pdfjs ??= (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as typeof import('pdfjs-dist');
  return pdfjs;
}

/** Opens a PDF for drawing or for counting pages, the only two places where the Node entry calls PDF.js. */
const open = async (bytes: Uint8Array) => {
  const { getDocument, VerbosityLevel } = await loadPdfjs();
  return getDocument({
    data: bytes,
    // At the default level, PDF.js writes warnings about a file to the console, and a warning can hold text from the
    // file: a server would then log text chosen by whoever sent it. ERRORS is the lowest level, and PDF.js writes no
    // errors to the console: failures reach the code as rejected promises. getDocument sets the level for the code of
    // PDF.js in this thread and sends it to the code that parses the file, which runs here too, in the same thread.
    verbosity: VerbosityLevel.ERRORS,
    // Scans often use JBIG2 or JPEG 2000, which PDF.js decodes with WebAssembly; exports may need standard fonts.
    wasmUrl: `${assets}wasm/`,
    cMapUrl: `${assets}cmaps/`,
    standardFontDataUrl: `${assets}standard_fonts/`,
    iccUrl: `${assets}iccs/`,
    // Fonts are drawn as shapes by PDF.js itself: fonts of the computer would make pages differ between servers.
    disableFontFace: true,
    useSystemFonts: false,
  });
};

async function* pdfPages(
  bytes: Uint8Array,
  file: number,
  first: number,
  { signal }: Options,
): AsyncGenerator<DrawnPage> {
  const task = await open(bytes);
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (error) {
    await task.destroy();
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
      try {
        await page.render({
          canvas: canvas as unknown as HTMLCanvasElement,
          canvasContext: context as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
      } catch (error) {
        throw new ReadError('unreadable', `Page ${n} can't be drawn: ${(error as Error).message}`, first + n - 1);
      }
      const image = pixels();
      const text = textItemsOf((await page.getTextContent()).items, viewport);
      page.cleanup();
      yield { file, page: n, image, text, ...(scaled ? { scaledFrom: natural } : {}) };
    }
  } finally {
    await task.destroy();
  }
}

async function picture(blob: Blob, kind: Exclude<FileKind, 'pdf'>, file: number, at: number): Promise<DrawnPage> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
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

const headOf = async (blob: Blob) => new Uint8Array(await blob.slice(0, 16).arrayBuffer());

/** Every page of the files, in order, one at a time. */
export async function* drawPages(files: Blob[], options: Options = {}): AsyncGenerator<DrawnPage> {
  if (files.length > LIMITS.pages)
    throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, LIMITS.pages + 1);
  let drawn = 0;
  for (const [index, blob] of files.entries()) {
    options.signal?.throwIfAborted();
    const file = index + 1;
    const at = drawn + 1;
    if (blob.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${file} is larger than 200 MB`, at);
    const kind = kindOf(await headOf(blob));
    if (kind === null) throw new ReadError('unreadable', `File ${file} is not a PDF, PNG, JPEG or WebP`, at);
    if (kind === 'pdf') {
      for await (const page of pdfPages(new Uint8Array(await blob.arrayBuffer()), file, at, options)) {
        drawn++;
        yield page;
      }
    } else {
      drawn++;
      if (drawn > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, drawn);
      yield await picture(blob, kind, file, at);
    }
  }
}

/** How many pages the files have, for progress: PDFs are opened only to count them; a file that can't be opened counts 1. */
export async function countPages(files: Blob[]): Promise<number> {
  let total = 0;
  for (const blob of files) {
    if (kindOf(await headOf(blob)) !== 'pdf') {
      total++;
      continue;
    }
    const task = await open(new Uint8Array(await blob.arrayBuffer()));
    try {
      total += (await task.promise).numPages;
    } catch {
      total++;
    } finally {
      await task.destroy();
    }
  }
  return total;
}
