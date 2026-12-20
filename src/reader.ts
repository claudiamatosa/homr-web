/**
 * The page's half of homr-web: it starts the worker, hands it the model bytes the page loaded, then the files, and
 * turns its answers into progress, results and ReadErrors. Nothing here reads music, so the page never waits on it.
 */
import { ReadError, type ReadErrorKind } from './errors.ts';
import { MODELS, type Model } from './manifest.ts';
import type { FromWorker, Providers, ReadResult, ToWorker } from './protocol.ts';

export interface Progress {
  step: 'models' | 'pages';
  done: number;
  total: number;
  /** On pages steps: how long the music read so far is, in quarter notes, from its time signatures. */
  quarters?: number;
}

export interface ReaderOptions {
  /** The model's bytes, from wherever the page keeps them: the library never downloads anything. */
  loadModel(model: Model): Promise<ArrayBuffer | Uint8Array>;
  onProgress?(progress: Progress): void;
  /** 'auto' uses WebGPU for segmentation and the encoder where there is a graphics card; 'wasm' never does. */
  providers?: Providers;
  /** Where the PDF.js assets of homr-web (dist/pdfjs) are served, ending in a slash. */
  assets?: string | URL;
  /** Adds the seconds each stage of each page took to the results, for measuring. */
  timings?: boolean;
}

export interface Reader {
  /** Reads pages in order as one piece: PDFs and pictures, one Blob or several. */
  read(pages: Blob | Blob[], options?: { signal?: AbortSignal }): Promise<ReadResult>;
  /** Ends the worker, which frees the models. */
  close(): void;
}

/** What the reader needs of a Worker; tests give a fake one. */
export interface WorkerLike {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<FromWorker>) => void): void;
  addEventListener(type: 'error', listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}

const defaultWorker = (): WorkerLike => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

/** A copy that owns its whole buffer, so it can be handed to the worker. */
const ownBuffer = (bytes: ArrayBuffer | Uint8Array): ArrayBuffer =>
  bytes instanceof ArrayBuffer ? bytes : (bytes.slice().buffer as ArrayBuffer);

const asError = (data: Extract<FromWorker, { type: 'error' }>) =>
  data.kind ? new ReadError(data.kind as ReadErrorKind, data.message, data.page) : new Error(data.message);

/** A worker with the models in it, and the exchange of messages going on with it, if any. */
class Session {
  private current?: { onMessage(data: FromWorker): void; reject(error: Error): void };
  /** Once set, the worker is of no more use: every exchange fails with this at once. */
  private failure?: Error;

  constructor(readonly worker: WorkerLike) {
    worker.addEventListener('message', ({ data }) => this.current?.onMessage(data));
    worker.addEventListener('error', (event) => {
      event.preventDefault?.();
      // An error with a message is the worker stopping mid-way, most often for lack of memory on a phone. Without
      // one, the worker's script never ran: blocked, missing or bundled wrongly.
      this.fail(
        event.message
          ? new ReadError('memory', `The reading stopped: ${event.message}`)
          : new ReadError('model', 'The worker of homr-web could not start'),
      );
    });
  }

  /** Ends the exchange going on, if any, and every later one, with an error; and ends the worker. */
  fail(error: Error) {
    this.failure ??= error;
    this.worker.terminate();
    const current = this.current;
    this.current = undefined;
    current?.reject(error);
  }

  /** Sends, then passes each answer to handle until it calls done or fail. */
  exchange<T>(
    send: () => void,
    handle: (data: FromWorker, done: (value: T) => void, fail: (error: Error) => void) => void,
  ): Promise<T> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise<T>((resolve, reject) => {
      const end = () => {
        this.current = undefined;
      };
      const done = (value: T) => {
        end();
        resolve(value);
      };
      const fail = (error: Error) => {
        end();
        reject(error);
      };
      this.current = { onMessage: (data) => handle(data, done, fail), reject: fail };
      send();
    });
  }
}

const CLOSED = 'The reader is closed';

export async function createReader(
  options: ReaderOptions,
  startWorker: () => WorkerLike = defaultWorker,
): Promise<Reader> {
  const { loadModel, onProgress, providers = 'auto', timings = false } = options;
  // Kept apart from new URL(): bundlers would take a folder there for a file to bundle.
  const here = import.meta.url;
  const assets = String(options.assets ?? new URL('./pdfjs/', here));
  let closed = false;
  /** The session in use, or being started. */
  let session: Session | undefined;

  /** A new worker with the models in it. A stop or close while it starts ends it. */
  const start = async (signal?: AbortSignal): Promise<Session> => {
    const starting = new Session(startWorker());
    session = starting;
    const stop = () => starting.fail(signal?.reason ?? new DOMException('The read was stopped', 'AbortError'));
    signal?.addEventListener('abort', stop, { once: true });
    try {
      starting.worker.postMessage({ type: 'init', providers, assets, timings });
      for (const [index, model] of MODELS.entries()) {
        const bytes = ownBuffer(await loadModel(model));
        await starting.exchange<void>(
          () => starting.worker.postMessage({ type: 'model', name: model.name, sha256: model.sha256, bytes }, [bytes]),
          (data, done, fail) => {
            if (data.type === 'loaded' && data.name === model.name) done();
            else if (data.type === 'error') fail(asError(data));
          },
        );
        onProgress?.({ step: 'models', done: index + 1, total: MODELS.length });
      }
      return starting;
    } catch (error) {
      starting.fail(error as Error);
      if (session === starting) session = undefined;
      if (closed) throw new Error(CLOSED);
      if ((error as Error).name === 'AbortError' || error instanceof ReadError) throw error;
      throw new ReadError('model', (error as Error).message);
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  };

  await start();
  let running = false;
  let nextId = 1;

  return {
    async read(pages, { signal } = {}) {
      if (closed) throw new Error(CLOSED);
      if (running) throw new Error('A read is already running');
      running = true;
      try {
        signal?.throwIfAborted();
        const current = session ?? (await start(signal));
        const id = nextId++;
        const files = Array.isArray(pages) ? pages : [pages];
        // Ending the worker is the only way to stop the models mid-step; the next read starts a new one.
        const stop = () => current.fail(signal?.reason ?? new DOMException('The read was stopped', 'AbortError'));
        signal?.addEventListener('abort', stop, { once: true });
        try {
          return await current.exchange<ReadResult>(
            () => current.worker.postMessage({ type: 'read', id, files }),
            (data, done, fail) => {
              if (data.type === 'progress' && data.id === id)
                onProgress?.({ step: 'pages', done: data.done, total: data.total, quarters: data.quarters });
              else if (data.type === 'result' && data.id === id) done(data.result);
              else if (data.type === 'error' && (data.id === id || data.id === null)) fail(asError(data));
            },
          );
        } catch (error) {
          // A stopped, closed or crashed worker is no use for the next read.
          if (error instanceof ReadError && error.kind === 'memory') current.fail(error);
          if (session === current && (signal?.aborted || (error instanceof ReadError && error.kind === 'memory')))
            session = undefined;
          throw closed ? new Error(CLOSED) : error;
        } finally {
          signal?.removeEventListener('abort', stop);
        }
      } finally {
        running = false;
      }
    },
    close() {
      closed = true;
      session?.fail(new Error(CLOSED));
      session = undefined;
    },
  };
}
