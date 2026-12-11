/** The test page: the browser tests call the functions it puts on window. */
import { type FromWorker, startWorker } from 'homr-web';

const fetchBytes = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.arrayBuffer();
};

Object.assign(window, {
  /** Loads OpenCV.js and makes a session in the worker, answering what it managed. */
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
