/**
 * The main-thread half of the Node entry: the thread seen as a web worker, the files made ready to post, and the
 * reader that takes paths. Nothing here reads a file: the thread opens files given by path (src/node/files.ts).
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Worker } from 'node:worker_threads';
import { ReadError } from '../errors.ts';
import type { FromWorker, ReadResult } from '../protocol.ts';
import { createReader as createReaderWith, type Reader, type ReaderOptions, type WorkerLike } from '../reader.ts';
import { type SystemCause, systemCause, type ThreadFile } from './files.ts';

/**
 * A file to read: a Blob, or the path of a file as text or as a file: URL. A path is sent to the thread as text, and
 * the thread opens the file, so the main thread never holds the bytes. A path is opened as it is: never pass one that
 * a user of your service chose, unless you made the name yourself.
 */
export type NodeFile = Blob | string | URL;

/** The reader of the Node entry, which also takes files by path. */
export interface NodeReader extends Omit<Reader, 'read'> {
  /**
   * Reads pages in order as one piece: PDFs and pictures, one file or several, as Blobs or paths, mixed or not. A file
   * that can't be opened fails with a ReadError of kind unreadable, with the code, errno and syscall of the system
   * error as the cause.
   */
  read(pages: NodeFile | NodeFile[], options?: { signal?: AbortSignal }): Promise<ReadResult>;
}

/** In Node there is no graphics card to choose, and PDF.js reads the assets it needs from the pdfjs-dist package. */
export type NodeReaderOptions = Omit<ReaderOptions, 'providers' | 'assets'>;

/** Turns a file: URL into a path; the error of Node keeps the cause only if the message holds no part of the URL path. */
function pathOf(url: URL, file: number): string {
  try {
    return fileURLToPath(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const parts = [url.pathname, decodeURIComponent(url.pathname), url.host].filter((part) => part.length > 1);
    const safe = error instanceof Error && !parts.some((part) => message.includes(part));
    throw new ReadError(
      'unreadable',
      `File ${file} is a file: URL that can't be made a path`,
      undefined,
      safe ? { cause: error } : undefined,
    );
  }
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
    return pathOf(file, index + 1);
  });
}

const FILE_BACKED =
  "A Blob made with openAsBlob can't be posted to the worker thread. Pass the path instead, or make the Blob from the bytes: new Blob([await readFile(path)]).";

/** Node doesn't post a Blob that reads from a file, with this code and a message about file-backed Blobs. */
const fileBacked = (error: unknown) =>
  (error as { code?: string } | null)?.code === 'ERR_INVALID_STATE' && /file-backed/i.test((error as Error).message);

/**
 * A thread, seen as the web worker that the reader is written for. `onError` is given the cause that comes with each
 * error message, or undefined, before the reader sees the message.
 */
export function threadAsWorker(thread: Worker, onError?: (cause: SystemCause | undefined) => void): WorkerLike {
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
      else
        thread.on('message', (data: FromWorker) => {
          if (data.type === 'error') onError?.(systemCause((data as { cause?: unknown }).cause));
          (listener as (event: { data: FromWorker }) => void)({ data });
        });
    },
    terminate() {
      ended = true;
      void thread.terminate();
    },
  };
}

/** The reader of the Node entry on threads that `startThread` starts; tests give a fake thread. */
export async function nodeReader(options: NodeReaderOptions, startThread: () => Worker): Promise<NodeReader> {
  /** The cause that came with the last error message from the thread. */
  let cause: SystemCause | undefined;
  const reader = await createReaderWith(options, () =>
    threadAsWorker(startThread(), (given) => {
      cause = given;
    }),
  );
  return {
    async read(pages, readOptions) {
      // Paths travel to the thread in the place of Blobs, as text: src/node/worker.ts passes them to src/node/pages.ts.
      const files = forThread(pages) as Blob[];
      cause = undefined;
      try {
        return await reader.read(files, readOptions);
      } catch (error) {
        // src/reader.ts makes the ReadError from the kind, message and page; the cause is added here, as an Error has it.
        if (error instanceof ReadError && cause && error.cause === undefined)
          Object.defineProperty(error, 'cause', { value: cause, writable: true, configurable: true });
        throw error;
      }
    },
    close: () => reader.close(),
  };
}
