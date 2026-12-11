/** The library's module worker: OpenCV.js, the models and the reading all live here, off the page's thread. */
import * as ort from 'onnxruntime-web/webgpu';
import { ReadError } from './errors.ts';
import { type Cv, loadCv, setCvLoader } from './homr/cv.ts';
import { createSession, setOrt } from './homr/onnx.ts';
import { drawPages } from './pages.ts';
import type { DrawnPageMessage, FromWorker, ToWorker } from './protocol.ts';

interface Scope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<ToWorker>) => void): void;
}
const scope = self as unknown as Scope;

setOrt(ort);
setCvLoader(async () => {
  // dist/opencv.js is OpenCV.js wrapped as an ES module by scripts/build.ts. Bundlers copy it as an asset from this
  // new URL(), instead of converting its CommonJS export, a promise, into an object that only looks like one.
  const { load } = await import(/* @vite-ignore */ new URL('./opencv.js', import.meta.url).href);
  return (load as () => Promise<{ cv: Cv }>)();
});

scope.addEventListener('message', async ({ data }) => {
  try {
    if (data.type === 'smoke') {
      await loadCv();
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
      scope.postMessage({ type: 'error', id: null, message, kind: error.kind, page: error.page });
    else scope.postMessage({ type: 'error', id: null, message });
  }
});
