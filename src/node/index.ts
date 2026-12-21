/** homr-web in Node: the same reader as in a browser, with the reading in a thread on the processor. */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { ReadError } from '../errors.ts';
import type { FromWorker, ReadResult } from '../protocol.ts';
import { createReader as createReaderWith, type Reader, type ReaderOptions, type WorkerLike } from '../reader.ts';
import type { ThreadFile } from './files.ts';
import { switchOffTelemetry } from './telemetry.ts';

export { ReadError, type ReadErrorKind } from '../errors.ts';
export type { LineLayout, Strip, TextItem } from '../homr/layout.ts';
export { MODELS, type Model } from '../manifest.ts';
export type { PageLayout, PageResult, ReadResult, Warning } from '../protocol.ts';
export type { Progress, Reader } from '../reader.ts';

/**
 * A file to read: a Blob, or the path of a file as text or as a file: URL. A path is sent to the thread as text, and
 * the thread opens the file, so the main thread never holds the bytes. A path is opened as it is: never pass one that
 * a user of your service chose, unless you made the name yourself.
 */
export type NodeFile = Blob | string | URL;

/** The reader of the Node entry, which also takes files by path. */
export interface NodeReader extends Omit<Reader, 'read'> {
  /** Reads pages in order as one piece: PDFs and pictures, one file or several, as Blobs or paths, mixed or not. */
  read(pages: NodeFile | NodeFile[], options?: { signal?: AbortSignal }): Promise<ReadResult>;
}

/**
 * The files as the thread gets them. Nothing here touches the file system: a relative path is made absolute against
 * the working folder now, so that a later change of folder makes no difference, and a URL becomes a path.
 */
export function forThread(pages: NodeFile | NodeFile[]): ThreadFile[] {
  return (Array.isArray(pages) ? pages : [pages]).map((file, index) => {
    if (typeof file === 'string') return resolve(file);
    if (!(file instanceof URL)) return file;
    if (file.protocol !== 'file:')
      throw new ReadError('unreadable', `File ${index + 1} is a URL, and only file: URLs can be read`);
    return fileURLToPath(file);
  });
}

/** In Node there is no graphics card to choose, and PDF.js reads the assets it needs from the pdfjs-dist package. */
export type NodeReaderOptions = Omit<ReaderOptions, 'providers' | 'assets'>;

/** Built, this file is index.js beside worker.js. Run from the sources, as tests may, both end in .ts. */
const workerFile = () => new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url);

const FILE_BACKED =
  "A Blob made with openAsBlob can't be posted to the worker thread. Pass the path instead, or make the Blob from the bytes: new Blob([await readFile(path)]).";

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
 * downloads nothing. Read with `reader.read(files)`, where each file is a path or a Blob, and end the thread with
 * `reader.close()`, which frees the models.
 * Before the thread starts, this switches off the telemetry of onnxruntime-node (see telemetry.ts). In a worker thread of
 * your own it can't, and throws unless ORT_DISABLE_TELEMETRY=1 was already set in the main thread.
 */
export const createReader = async (options: NodeReaderOptions): Promise<NodeReader> => {
  switchOffTelemetry();
  const reader = await createReaderWith(options, () => threadAsWorker(new Worker(workerFile())));
  return {
    // Paths travel to the thread in the place of Blobs, as text: src/node/worker.ts passes them to src/node/pages.ts.
    read: async (pages, options) => reader.read(forThread(pages) as Blob[], options),
    close: () => reader.close(),
  };
};
