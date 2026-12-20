/** The library's module worker: OpenCV.js, the models and the reading all live here, off the page's thread. */
import { ReadError } from './errors.ts';
import { type Cv, loadCv, setCvLoader } from './homr/cv.ts';
import type { Image } from './homr/image.ts';
import { type Strip, stripsOf, type TextItem } from './homr/layout.ts';
import { MODEL_NAMES, type ModelName, type Models, modelsFromSessions } from './homr/models.ts';
import { createSession, freeBuffer, type Provider, type Session, setOrt } from './homr/onnx.ts';
import { NoStaffDetectedError, runHomr } from './homr/processImage.ts';
import { serialize } from './homr/xml.ts';
import { countPages, drawPages, LIMITS } from './pages.ts';
import type { DrawnPageMessage, FromWorker, PageLayout, PageResult, Providers, ToWorker, Warning } from './protocol.ts';

interface Scope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<ToWorker>) => void): void;
}
const scope = self as unknown as Scope;

setCvLoader(async () => {
  // dist/opencv.js is OpenCV.js wrapped as an ES module by scripts/build.ts. Bundlers copy it as an asset from this
  // new URL(), instead of converting its CommonJS export, a promise, into an object that only looks like one.
  const url = new URL('./opencv.js', import.meta.url).href;
  const { load } = await import(/* webpackIgnore: true */ /* @vite-ignore */ url);
  return (load as () => Promise<{ cv: Cv }>)();
});

/** Below this staff space, in the page's own pixels, the page is likely too small to read well (150 dpi gives 10). */
const LOW_RESOLUTION = 10;

let providers: Providers = 'auto';
let assets = '';
let timings = false;
const sessions: Partial<Record<ModelName, Session>> = {};
let models: Models | undefined;

async function hasGraphicsCard() {
  if (providers === 'wasm') return false;
  const gpu = (navigator as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return Boolean(await gpu?.requestAdapter().catch(() => null));
}

/**
 * Starts onnxruntime-web once, and says whether it uses the graphics card. The build with WebGPU takes about 200 MB
 * more memory in WebKit, used or not, so it is only loaded where there is a graphics card to use.
 */
let runtime: Promise<boolean> | undefined;
const startRuntime = () => {
  runtime ??= (async () => {
    const usesGpu = await hasGraphicsCard();
    const ort = await (usesGpu ? import('onnxruntime-web/webgpu') : import('onnxruntime-web/wasm'));
    // onnxruntime-web reports where it placed each node as a warning; only errors are worth the page's console.
    ort.env.logLevel = 'error';
    // Threads need the page to be cross-origin isolated; without it, onnxruntime-web uses one.
    ort.env.wasm.numThreads = crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    setOrt(ort);
    return usesGpu;
  })();
  return runtime;
};

/** Segmentation and the encoder run on the graphics card where there is one; the decoder is faster on WebAssembly. */
const providersFor = async (name: ModelName): Promise<Provider[]> =>
  (await startRuntime()) && (name === 'segmentation' || name === 'encoder') ? ['webgpu', 'wasm'] : ['wasm'];

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function loadModel(name: ModelName, sha256: string, bytes: ArrayBuffer) {
  // A stale cache or an error page from a proxy would otherwise fail later, in a confusing way.
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256)
    throw new ReadError('model', `The ${name} model is not the expected one`);
  try {
    sessions[name] = await createSession(new Uint8Array(bytes), await providersFor(name));
  } catch (error) {
    throw new ReadError('model', `The ${name} model can't be started: ${(error as Error).message}`);
  } finally {
    // The session has a copy of its own. Left to itself, WebKit keeps all the models' bytes, 175 MB, while it reads.
    freeBuffer(bytes);
  }
  if (MODEL_NAMES.every((n) => sessions[n])) models = modelsFromSessions(sessions as Record<ModelName, Session>);
}

async function read(id: number, files: Blob[]) {
  if (!models) throw new ReadError('model', 'The models are not loaded');
  await loadCv();
  // The limits come first: counting the pages of a PDF reads all of it.
  if (files.length > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`);
  for (const [index, blob] of files.entries())
    if (blob.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${index + 1} is larger than 200 MB`);
  const total = await countPages(files);
  if (total > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`);
  const drawn: { file: number; page: number; text: TextItem[] }[] = [];
  const pages: PageResult[] = [];
  const layout: PageLayout[] = [];
  const warnings: Warning[] = [];
  /** The page being read: only one is kept, for cutting out its strips once its lines are known. */
  let current: Image | undefined;
  async function* images() {
    for await (const { file, page, image, scaledFrom, text = [] } of drawPages(files, { assets })) {
      drawn.push({ file, page, text });
      current = image;
      if (scaledFrom)
        warnings.push({ kind: 'scaled-down', file, page, from: scaledFrom, to: [image.width, image.height] });
      yield image;
    }
  }
  let xml: Awaited<ReturnType<typeof runHomr>>;
  try {
    xml = await runHomr(images(), models, {
      onPage: (index, seconds, { staves, staffSpace, stages, lines, quarters }) => {
        const { file, page, text } = drawn[index];
        pages.push({ file, page, staves, seconds, ...(timings ? { stages } : {}) });
        // Pictures and scans have no words: the strips where headings may be are read by the page instead.
        const strips = staves > 0 && !text.length && current ? stripsOf(current, lines) : undefined;
        current = undefined;
        if (staves > 0) layout.push({ file, page, lines, text, ...(strips && { strips }) });
        if (staves === 0) warnings.push({ kind: 'empty-page', file, page });
        else if (staffSpace < LOW_RESOLUTION) warnings.push({ kind: 'low-resolution', file, page, staffSpace });
        scope.postMessage({ type: 'progress', id, step: 'pages', done: index + 1, total, quarters });
      },
    });
  } catch (error) {
    if (error instanceof NoStaffDetectedError) throw new ReadError('no-music', 'No staffs were found on any page');
    throw error;
  }
  scope.postMessage(
    { type: 'result', id, result: { musicXml: serialize(xml, { declaration: true }), pages, warnings, layout } },
    layout.flatMap(({ strips = [] }: { strips?: Strip[] }) => strips.map(({ data }) => data.buffer as ArrayBuffer)),
  );
}

/** Errors from WebAssembly that mean memory ran out, which a phone may meet. */
const OUT_OF_MEMORY =
  /out of memory|memory access out of bounds|allocation failed|failed to allocate|Array buffer allocation/i;

scope.addEventListener('message', async ({ data }) => {
  const id = data.type === 'read' ? data.id : null;
  try {
    if (data.type === 'init') {
      ({ providers, assets, timings } = data);
    } else if (data.type === 'model') {
      await loadModel(data.name, data.sha256, data.bytes);
      scope.postMessage({ type: 'loaded', name: data.name });
    } else if (data.type === 'read') await read(data.id, data.files);
    else if (data.type === 'smoke') {
      await loadCv();
      await startRuntime();
      const session = await createSession(new Uint8Array(data.model), ['wasm']);
      await session.release();
      scope.postMessage({ type: 'smoke', cv: true, session: true });
    } else if (data.type === 'pages') {
      const pages: DrawnPageMessage[] = [];
      for await (const { file, page, image, scaledFrom } of drawPages(data.files, { assets: data.assets }))
        pages.push({ file, page, width: image.width, height: image.height, scaledFrom, data: image.data });
      scope.postMessage(
        { type: 'pages', pages },
        pages.map((p) => p.data.buffer as ArrayBuffer),
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof ReadError)
      scope.postMessage({ type: 'error', id, message, kind: error.kind, page: error.page });
    else if (OUT_OF_MEMORY.test(message)) scope.postMessage({ type: 'error', id, message, kind: 'memory' });
    else scope.postMessage({ type: 'error', id, message });
  }
});
