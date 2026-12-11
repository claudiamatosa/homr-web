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
}

export interface ReaderOptions {
  /** The model's bytes, from wherever the page keeps them: the library never downloads anything. */
  loadModel(model: Model): Promise<ArrayBuffer | Uint8Array>;
  onProgress?(progress: Progress): void;
  /** 'auto' uses WebGPU for segmentation and the encoder where there is a graphics card; 'wasm' never does. */
  providers?: Providers;
  /** Where homr-web's PDF.js assets (dist/pdfjs) are served, ending in a slash. */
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

  constructor(readonly worker: WorkerLike) {
    worker.addEventListener('message', ({ data }) => this.current?.onMessage(data));
    // The worker dies without a message when the tab runs out of memory.
    worker.addEventListener('error', (event) => {
      event.preventDefault?.();
      this.fail(new ReadError('memory', event.message || 'The reading stopped, likely for lack of memory'));
    });
  }

  /** Ends the exchange going on, if any, with an error. */
  fail(error: Error) {
    const current = this.current;
    this.current = undefined;
    current?.reject(error);
  }

  /** Sends, then passes each answer to handle until it calls done or fail. */
  exchange<T>(
    send: () => void,
    handle: (data: FromWorker, done: (value: T) => void, fail: (error: Error) => void) => void,
  ): Promise<T> {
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

export async function createReader(
  options: ReaderOptions,
  startWorker: () => WorkerLike = defaultWorker,
): Promise<Reader> {
  const { loadModel, onProgress, providers = 'auto', timings = false } = options;
  const assets = String(options.assets ?? new URL('./pdfjs/', import.meta.url));

  const start = async (): Promise<Session> => {
    const session = new Session(startWorker());
    try {
      session.worker.postMessage({ type: 'init', providers, assets, timings });
      for (const [index, model] of MODELS.entries()) {
        const bytes = ownBuffer(await loadModel(model));
        await session.exchange<void>(
          () => session.worker.postMessage({ type: 'model', name: model.name, sha256: model.sha256, bytes }, [bytes]),
          (data, done, fail) => {
            if (data.type === 'loaded' && data.name === model.name) done();
            else if (data.type === 'error') fail(asError(data));
          },
        );
        onProgress?.({ step: 'models', done: index + 1, total: MODELS.length });
      }
      return session;
    } catch (error) {
      session.worker.terminate();
      throw error instanceof ReadError ? error : new ReadError('model', (error as Error).message);
    }
  };

  let session: Session | undefined = await start();
  let closed = false;
  let running = false;
  let nextId = 1;

  return {
    async read(pages, { signal } = {}) {
      if (closed) throw new Error('The reader is closed');
      if (running) throw new Error('A read is already running');
      running = true;
      try {
        signal?.throwIfAborted();
        session ??= await start();
        const current = session;
        const id = nextId++;
        const files = Array.isArray(pages) ? pages : [pages];
        const stop = () => {
          // Ending the worker is the only way to stop the models mid-step; the next read starts a new one.
          current.worker.terminate();
          if (session === current) session = undefined;
          current.fail(new DOMException('The read was stopped', 'AbortError'));
        };
        signal?.addEventListener('abort', stop, { once: true });
        try {
          return await current.exchange<ReadResult>(
            () => current.worker.postMessage({ type: 'read', id, files }),
            (data, done, fail) => {
              if (data.type === 'progress' && data.id === id)
                onProgress?.({ step: 'pages', done: data.done, total: data.total });
              else if (data.type === 'result' && data.id === id) done(data.result);
              else if (data.type === 'error' && (data.id === id || data.id === null)) fail(asError(data));
            },
          );
        } catch (error) {
          // A worker that ran out of memory is no use for the next read.
          if (error instanceof ReadError && error.kind === 'memory') {
            current.worker.terminate();
            if (session === current) session = undefined;
          }
          throw error;
        } finally {
          signal?.removeEventListener('abort', stop);
        }
      } finally {
        running = false;
      }
    },
    close() {
      closed = true;
      session?.worker.terminate();
      session = undefined;
    },
  };
}
