/**
 * The pages of the files homr-web is given, drawn one at a time in the worker: PDFs with PDF.js at 300 dpi, as homr's
 * reference pages were drawn, and pictures turned the right way up. Files are untrusted: their kind is told from their
 * first bytes, PDF.js never evaluates code from them, and sizes and page counts are limited.
 */
import { ReadError } from './errors.ts';
import { kindOf } from './fileKind.ts';
import { bgr, type Image } from './homr/image.ts';
import { type TextItem, textItemsOf } from './homr/layout.ts';
import { removedImages, watchPdfWarnings } from './pdfWarnings.ts';

export const LIMITS = {
  /** Bytes in one file. */
  fileBytes: 200 * 1024 ** 2,
  /** Pages in one read, across all files. */
  pages: 200,
  /** The longest side a page is drawn at, in pixels; A4 at 300 dpi is 3508. */
  longSide: 4800,
  /**
   * A picture with more pixels than this is refused rather than decoded, and so is a PDF with an image of more pixels
   * than this: an A3 page scanned at 600 dpi is about 70 million.
   */
  sourcePixels: 100e6,
};
/** The resolution PDF pages are drawn at, as homr's reference pages were. */
export const DPI = 300;

export interface DrawnPage {
  /** Which file, counting from 1. */
  file: number;
  /** Which page of that file, counting from 1. */
  page: number;
  image: Image;
  /** The size before it was scaled down to LIMITS.longSide. */
  scaledFrom?: [number, number];
  /** The words of a PDF page; none for pictures and for scans without a text layer. */
  text?: TextItem[];
}

interface Options {
  /** The URL of the PDF.js assets of homr-web, ending in a slash. */
  assets: string;
  signal?: AbortSignal;
}

/** The size that fits within LIMITS.longSide, and whether it had to be scaled. */
export function fitted(width: number, height: number): [number, number, boolean] {
  const longest = Math.max(width, height);
  if (longest <= LIMITS.longSide) return [width, height, false];
  const scale = LIMITS.longSide / longest;
  return [Math.round(width * scale), Math.round(height * scale), true];
}

/** Draws on a white page, as a page is printed, and reads back BGR pixels. */
function canvasOf(width: number, height: number) {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  return { canvas, context, pixels: () => bgr(context.getImageData(0, 0, width, height)) };
}

/** What PDF.js needs from a document, in a worker, where there is none: canvases, and the fonts of the worker. */
const workerDocument = () => ({
  fonts: (self as unknown as { fonts: FontFaceSet }).fonts,
  createElement: (name: string) => {
    if (name !== 'canvas') throw new Error(`No <${name}> in a worker, for PDF.js`);
    return new OffscreenCanvas(1, 1);
  },
});

let pdfjs: typeof import('pdfjs-dist') | undefined;

/** PDF.js runs inside this worker: the worker code of PDF.js is loaded here, so it never starts a nested worker. */
async function loadPdfjs() {
  if (!pdfjs) {
    const worker = await import('pdfjs-dist/build/pdf.worker.mjs');
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = worker;
    pdfjs = await import('pdfjs-dist');
  }
  return pdfjs;
}

/**
 * Opens a PDF in the same way for drawing and for counting pages. The warnings of PDF.js are watched until `close`;
 * those other than about removed images are still written to the console of the worker.
 */
export function openPdf(getDocument: typeof import('pdfjs-dist').getDocument, bytes: Uint8Array, assets: string) {
  const stopWatching = watchPdfWarnings({ quiet: false });
  let task: ReturnType<typeof getDocument>;
  try {
    task = getDocument({
      data: bytes,
      // An image of more pixels is removed by PDF.js before it is decoded, with a warning that drawPages counts.
      maxImageSize: LIMITS.sourcePixels,
      // Scans often use JBIG2 or JPEG 2000, which PDF.js decodes with WebAssembly; exports may need standard fonts.
      wasmUrl: `${assets}wasm/`,
      cMapUrl: `${assets}cmaps/`,
      standardFontDataUrl: `${assets}standard_fonts/`,
      iccUrl: `${assets}iccs/`,
      ownerDocument: workerDocument() as unknown as Document,
      // Fetch the assets from the worker code of PDF.js, which uses plain fetch, not the document of the page.
      useWorkerFetch: true,
    });
  } catch (error) {
    stopWatching();
    throw error;
  }
  return { task, close: () => task.destroy().finally(stopWatching) };
}

async function* pdfPages(
  bytes: Uint8Array,
  file: number,
  first: number,
  { assets, signal }: Options,
): AsyncGenerator<DrawnPage> {
  const { getDocument } = await loadPdfjs();
  const { task, close } = openPdf(getDocument, bytes, assets);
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

async function picture(blob: Blob, file: number, at: number): Promise<DrawnPage> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, {
      imageOrientation: 'from-image',
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
  } catch (error) {
    throw new ReadError('unreadable', `This picture can't be opened: ${(error as Error).message}`, at);
  }
  try {
    const natural: [number, number] = [bitmap.width, bitmap.height];
    if (natural[0] * natural[1] > LIMITS.sourcePixels) throw new ReadError('too-large', 'The picture is too large', at);
    const [width, height, scaled] = fitted(...natural);
    const { context, pixels } = canvasOf(width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    return { file, page: 1, image: pixels(), ...(scaled ? { scaledFrom: natural } : {}) };
  } finally {
    bitmap.close();
  }
}

/** Every page of the files, in order, one at a time. */
export async function* drawPages(files: Blob[], options: Options): AsyncGenerator<DrawnPage> {
  if (files.length > LIMITS.pages)
    throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, LIMITS.pages + 1);
  let drawn = 0;
  for (const [index, blob] of files.entries()) {
    options.signal?.throwIfAborted();
    const file = index + 1;
    const at = drawn + 1;
    if (blob.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${file} is larger than 200 MB`, at);
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const kind = kindOf(head);
    if (kind === null) throw new ReadError('unreadable', `File ${file} is not a PDF, PNG, JPEG or WebP`, at);
    if (kind === 'pdf') {
      for await (const page of pdfPages(new Uint8Array(await blob.arrayBuffer()), file, at, options)) {
        drawn++;
        yield page;
      }
    } else {
      drawn++;
      if (drawn > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`, drawn);
      yield await picture(blob, file, at);
    }
  }
}

/** How many pages the files have, for progress: PDFs are opened only to count them; a file that can't be opened counts 1. */
export async function countPages(files: Blob[], { assets }: Pick<Options, 'assets'>): Promise<number> {
  let total = 0;
  for (const blob of files) {
    const kind = kindOf(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
    if (kind !== 'pdf') {
      total++;
      continue;
    }
    const { getDocument } = await loadPdfjs();
    const { task, close } = openPdf(getDocument, new Uint8Array(await blob.arrayBuffer()), assets);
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
