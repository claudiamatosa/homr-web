/** homr-web in Node: the same reader as in a browser, with the reading in a thread on the processor. */
import { Worker } from 'node:worker_threads';
import { switchOffTelemetry } from './telemetry.ts';
import { type NodeReader, type NodeReaderOptions, nodeReader } from './thread.ts';

export { ReadError, type ReadErrorKind } from '../errors.ts';
export type { LineLayout, Strip, TextItem } from '../homr/layout.ts';
export { MODELS, type Model } from '../manifest.ts';
export type { PageLayout, PageResult, ReadResult, Warning } from '../protocol.ts';
export type { Progress, Reader } from '../reader.ts';
export { type NodeFile, type NodeReader, type NodeReaderOptions, threadAsWorker } from './thread.ts';

/** Built, this file is index.js beside worker.js. Run from the sources, as tests may, both end in .ts. */
const workerFile = () => new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);

/**
 * Starts a thread and gives it the models. `loadModel` returns the bytes of each model in `MODELS`: the library
 * downloads nothing. Read with `reader.read(files)`, where each file is a path or a Blob, and end the thread with
 * `reader.close()`, which frees the models.
 * Before the thread starts, this switches off the telemetry of onnxruntime-node (see telemetry.ts). In a worker thread of
 * your own it can't, and throws unless ORT_DISABLE_TELEMETRY=1 was already set in the main thread.
 */
export const createReader = async (options: NodeReaderOptions): Promise<NodeReader> => {
  switchOffTelemetry();
  return nodeReader(options, () => new Worker(workerFile()));
};
