/** The library's module worker: OpenCV.js, the models and the reading all live here, off the page's thread. */
import { type Cv, loadCv, setCvLoader } from './homr/cv.ts';
import type { ModelName } from './homr/models.ts';
import { createSession, type Provider, setOrt } from './homr/onnx.ts';
import { countPages, drawPages } from './pages.ts';
import type { DrawnPageMessage, FromWorker, Providers, ToWorker } from './protocol.ts';
import { createReading } from './reading.ts';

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

let providers: Providers = 'auto';
let assets = '';
let timings = false;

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

const reading = createReading({
  post: (message, transfer) => scope.postMessage(message, transfer),
  createSession: async (name, bytes) => createSession(bytes, await providersFor(name)),
  drawPages: (files) => drawPages(files, { assets }),
  countPages: (files) => countPages(files, { assets }),
  timings: () => timings,
});

scope.addEventListener('message', async ({ data }) => {
  const id = data.type === 'read' ? data.id : null;
  try {
    if (data.type === 'init') {
      ({ providers, assets, timings } = data);
    } else if (data.type === 'model') {
      await reading.loadModel(data.name, data.sha256, data.bytes);
      scope.postMessage({ type: 'loaded', name: data.name });
    } else if (data.type === 'read') await reading.read(data.id, data.files);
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
    reading.reportError(error, id);
  }
});
