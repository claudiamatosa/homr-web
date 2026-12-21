/** The test page: the browser tests call the functions it puts on window. */
import { type FromWorker, startWorker } from '@claudiamatosa/homr-web';
import { type ImagePlace, pdfWithImages } from '../../test/pdfs.ts';

const fetchBytes = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
};

Object.assign(window, {
  /** Loads OpenCV.js and makes a session in the worker; the answer lists what worked. */
  async smoke() {
    const worker = startWorker();
    const model = await fetchBytes('/models/numbers_v1.onnx');
    try {
      return await new Promise((done, fail) => {
        worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) =>
          data.type === 'error' ? fail(new Error(data.message)) : done(data),
        );
        worker.addEventListener('error', (event: ErrorEvent) => fail(new Error(event.message || 'The worker failed')));
        worker.postMessage({ type: 'smoke', model }, [model]);
      });
    } finally {
      worker.terminate();
    }
  },
});

interface DrawnSummary {
  file: number;
  page: number;
  width: number;
  height: number;
  scaledFrom?: [number, number];
  data: Uint8Array;
}

/** Draws pages in the worker, as homr-web will before reading them. */
async function drawInWorker(
  files: Blob[],
): Promise<{ pages?: DrawnSummary[]; error?: { kind: string; page?: number } }> {
  const worker = startWorker();
  try {
    return await new Promise((done) => {
      worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
        if (data.type === 'pages') done({ pages: data.pages as DrawnSummary[] });
        else if (data.type === 'error')
          done({ error: { kind: data.kind ?? `unknown: ${data.message}`, page: data.page } });
      });
      worker.addEventListener('error', (event: ErrorEvent) => done({ error: { kind: `worker: ${event.message}` } }));
      worker.postMessage({ type: 'pages', files, assets: new URL('/pdfjs/', location.href).href });
    });
  } finally {
    worker.terminate();
  }
}

/** A picture's pixels as BGR, as homr's cv2.imread gives them. */
async function pixelsOf(blob: Blob) {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const bgr = new Uint8Array(bitmap.width * bitmap.height * 3);
  for (let i = 0, j = 0; j < bgr.length; i += 4, j += 3)
    [bgr[j], bgr[j + 1], bgr[j + 2]] = [rgba[i + 2], rgba[i + 1], rgba[i]];
  return { width: bitmap.width, height: bitmap.height, data: bgr };
}

const blobOf = async (url: string) => (await fetch(url)).blob();

Object.assign(window, {
  /** Draws a file's pages, and compares each with a reference picture: sizes and how many values differ. */
  async comparePages(url: string, references: string[]) {
    const { pages, error } = await drawInWorker([await blobOf(url)]);
    if (!pages) return { error };
    const result = [];
    for (const [i, page] of pages.entries()) {
      const reference = await pixelsOf(await blobOf(references[i]));
      let same = 0;
      let close = 0;
      if (reference.width === page.width && reference.height === page.height)
        for (let k = 0; k < page.data.length; k++) {
          const d = Math.abs(page.data[k] - reference.data[k]);
          if (d === 0) same++;
          if (d <= 8) close++;
        }
      result.push({
        size: [page.width, page.height],
        reference: [reference.width, reference.height],
        same: same / page.data.length,
        close: close / page.data.length,
      });
    }
    return { pages: result };
  },
  /** Draws files, answering only the sizes of the pages or the error. */
  async drawSizes(
    urls: string[],
    extra: {
      emptyBlob?: boolean;
      textAsPdf?: boolean;
      copies?: number;
      bigPng?: [number, number];
      pdfImages?: [[number, number][], ImagePlace];
    } = {},
  ) {
    const files: Blob[] = [];
    for (const url of urls) files.push(await blobOf(url));
    if (extra.emptyBlob) files.push(new Blob([]));
    if (extra.textAsPdf) files.push(new Blob(['Not a PDF at all'], { type: 'application/pdf' }));
    if (extra.copies) for (let i = 1; i < extra.copies; i++) files.push(files[0]);
    if (extra.bigPng) {
      const canvas = new OffscreenCanvas(...extra.bigPng);
      const context = canvas.getContext('2d')!;
      context.fillStyle = 'white';
      context.fillRect(0, 0, ...extra.bigPng);
      files.push(await canvas.convertToBlob({ type: 'image/png' }));
    }
    if (extra.pdfImages) files.push(new Blob([pdfWithImages(...extra.pdfImages)]));
    const { pages, error } = await drawInWorker(files);
    return pages ? { pages: pages.map(({ data: _, ...rest }) => rest) } : { error };
  },
});

/** A white page the size of an A4 page at 300 dpi, or a page scaled to another resolution. */
async function picture(source: string | null, scale = 1) {
  const reference = source ? await createImageBitmap(await blobOf(source)) : null;
  const [width, height] = reference
    ? [Math.round(reference.width * scale), Math.round(reference.height * scale)]
    : [2483, 3512];
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, width, height);
  if (reference) {
    context.imageSmoothingQuality = 'high';
    context.drawImage(reference, 0, 0, width, height);
  }
  return canvas.convertToBlob({ type: 'image/png' });
}

type PageSpec = string | { white: true } | { scaled: string; scale: number };

Object.assign(window, {
  /** Reads pages with homr-web, loading the models from the test server; answers the result or the error. */
  async readPiece(
    specs: PageSpec[],
    options: { providers?: 'auto' | 'wasm'; swap?: [string, string]; close?: boolean; timings?: boolean } = {},
  ) {
    const files: Blob[] = [];
    for (const spec of specs)
      files.push(
        typeof spec === 'string'
          ? await blobOf(spec)
          : 'white' in spec
            ? await picture(null)
            : await picture(spec.scaled, spec.scale),
      );
    try {
      const { createReader, MODELS } = await import('@claudiamatosa/homr-web');
      const byName = Object.fromEntries(MODELS.map((m) => [m.name, m]));
      const reader = await createReader({
        providers: options.providers,
        timings: options.timings,
        assets: new URL('/pdfjs/', location.href).href,
        loadModel: async (model) => {
          const name = options.swap?.[0] === model.name ? options.swap[1] : model.name;
          return fetchBytes(`/models/${byName[name].url.split('/').at(-1)}`);
        },
      });
      try {
        const started = performance.now();
        const result = await reader.read(files);
        return { result, seconds: (performance.now() - started) / 1000 };
      } finally {
        if (options.close !== false) reader.close();
      }
    } catch (error) {
      const e = error as { name: string; kind?: string; message: string };
      return { error: { name: e.name, kind: e.kind, message: e.message } };
    }
  },
});

/** One reader kept across calls, so tests can read several times with it. */
let kept: Awaited<ReturnType<typeof import('@claudiamatosa/homr-web').createReader>> | undefined;

Object.assign(window, {
  async openReader() {
    const { createReader, MODELS } = await import('@claudiamatosa/homr-web');
    const byName = Object.fromEntries(MODELS.map((m) => [m.name, m]));
    kept = await createReader({
      assets: new URL('/pdfjs/', location.href).href,
      loadModel: async (model) => fetchBytes(`/models/${byName[model.name].url.split('/').at(-1)}`),
    });
  },
  /** Reads with the kept reader; stops after stopAfter milliseconds when given. Files of 'big' are 201 MB of zeros. */
  async readWith(specs: (string | 'big')[], { stopAfter }: { stopAfter?: number } = {}) {
    const files: Blob[] = [];
    for (const spec of specs)
      files.push(spec === 'big' ? new Blob([new Uint8Array(201 * 1024 ** 2)]) : await blobOf(spec));
    const controller = new AbortController();
    if (stopAfter !== undefined) setTimeout(() => controller.abort(), stopAfter);
    try {
      const result = await kept!.read(files, { signal: controller.signal });
      return { result: { pages: result.pages.length, warnings: result.warnings } };
    } catch (error) {
      const e = error as { name: string; kind?: string; page?: number };
      return { error: { name: e.name, kind: e.kind, page: e.page } };
    }
  },
  closeReader() {
    kept?.close();
  },
});
