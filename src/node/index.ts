/** homr-web in Node: the same reader as in a browser, with the reading in a thread on the processor. */
import { Worker } from 'node:worker_threads';
import { ReadError } from '../errors.ts';
import type { FromWorker } from '../protocol.ts';
import { createReader as createReaderWith, type Reader, type ReaderOptions, type WorkerLike } from '../reader.ts';
import { switchOffTelemetry } from './telemetry.ts';

export { ReadError, type ReadErrorKind } from '../errors.ts';
export type { LineLayout, Strip, TextItem } from '../homr/layout.ts';
export { MODELS, type Model } from '../manifest.ts';
export type { PageLayout, PageResult, ReadResult, Warning } from '../protocol.ts';
export type { Progress, Reader } from '../reader.ts';

/** In Node there is no graphics card to choose, and PDF.js reads the assets it needs from the pdfjs-dist package. */
export type NodeReaderOptions = Omit<ReaderOptions, 'providers' | 'assets'>;

/** Built, this file is index.js beside worker.js. Run from the sources, as tests may, both end in .ts. */
const workerFile = () => new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);

const FILE_BACKED =
  "A Blob made with openAsBlob can't be posted to the worker thread. Make the Blob from the bytes: new Blob([await readFile(path)]).";

/** Node doesn't post a Blob that reads from a file, with this code and a message about file-backed Blobs. */
const fileBacked = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'ERR_INVALID_STATE' && /file-backed/i.test((error as Error).message);

/** A thread, seen as the web worker that the reader is written for. */
export function threadAsWorker(thread: Worker): WorkerLike {
  const failed: ((event: ErrorEvent) => void)[] = [];
  const fail = (message: string) => {
    for (const listener of failed) listener({ message, preventDefault() {} } as ErrorEvent);
  };
  let ended = false;
  thread.on('error', (error) => fail(error instanceof Error ? error.message : String(error)));
  // A thread that ends without being asked to ran out of memory or was stopped from inside.
  thread.on('exit', (code) => {
    if (!ended) fail(`The worker ended with code ${code}`);
  });
  return {
    postMessage(message, transfer = []) {
      try {
        thread.postMessage(message, transfer as never);
      } catch (error) {
        throw fileBacked(error) ? new ReadError('unreadable', FILE_BACKED, undefined, { cause: error }) : error;
      }
    },
    addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
      if (type === 'error') failed.push(listener as (event: ErrorEvent) => void);
      else thread.on('message', (data: FromWorker) => (listener as (event: { data: FromWorker }) => void)({ data }));
    },
    terminate() {
      ended = true;
      void thread.terminate();
    },
  };
}

/**
 * Starts a thread and gives it the models. `loadModel` returns the bytes of each model in `MODELS`: the library
 * downloads nothing. Read with `reader.read(blobs)`, and end the thread with `reader.close()`, which frees the models.
 * Before the thread starts, this switches off the telemetry of onnxruntime-node (see telemetry.ts). In a worker thread of
 * your own it can't, and throws unless ORT_DISABLE_TELEMETRY=1 was already set in the main thread.
 */
export const createReader = async (options: NodeReaderOptions): Promise<Reader> => {
  switchOffTelemetry();
  return createReaderWith(options, () => threadAsWorker(new Worker(workerFile())));
};
