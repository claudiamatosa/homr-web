import { expect, test, vi } from 'vitest';
import { ReadError } from './errors.ts';
import { MODELS } from './manifest.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { createReader, type WorkerLike } from './reader.ts';

/** A worker that answers as the real one would, and can be told to fail. */
class FakeWorker implements WorkerLike {
  static all: FakeWorker[] = [];
  sent: ToWorker[] = [];
  terminated = false;
  private listeners: { message: ((e: MessageEvent<FromWorker>) => void)[]; error: ((e: ErrorEvent) => void)[] } = {
    message: [],
    error: [],
  };
  /** What to answer a model with; ok by default. */
  modelAnswer: (name: string) => FromWorker = (name) => ({ type: 'loaded', name: name as never });
  constructor() {
    FakeWorker.all.push(this);
  }
  addEventListener(type: 'message' | 'error', listener: (e: never) => void) {
    (this.listeners[type] as unknown[]).push(listener);
  }
  postMessage(message: ToWorker) {
    this.sent.push(message);
    if (message.type === 'model') queueMicrotask(() => this.answer(this.modelAnswer(message.name)));
  }
  terminate() {
    this.terminated = true;
  }
  answer(message: FromWorker) {
    for (const l of this.listeners.message) l({ data: message } as MessageEvent<FromWorker>);
  }
  crash() {
    for (const l of this.listeners.error) l({ message: '' } as ErrorEvent);
  }
}

const bytes = () => new Uint8Array([1, 2, 3]);
const start = (worker = () => new FakeWorker()) => {
  FakeWorker.all = [];
  const loaded: string[] = [];
  const progress: unknown[] = [];
  const reader = createReader(
    {
      loadModel: async (model) => {
        loaded.push(model.name);
        return bytes();
      },
      onProgress: (p) => progress.push(p),
    },
    worker,
  );
  return { reader, loaded, progress };
};
const result = { musicXml: '<score-partwise/>', pages: [], warnings: [] };
const lastRead = (worker: FakeWorker) =>
  worker.sent.filter((m) => m.type === 'read').at(-1) as Extract<ToWorker, { type: 'read' }>;

test('loads the models in order, one at a time', async () => {
  const { reader, loaded, progress } = start();
  await reader;
  expect(loaded).toEqual(MODELS.map((m) => m.name));
  const sent = FakeWorker.all[0].sent.filter((m) => m.type === 'model').map((m) => (m as { name: string }).name);
  expect(sent).toEqual(MODELS.map((m) => m.name));
  expect(progress.at(-1)).toEqual({ step: 'models', done: MODELS.length, total: MODELS.length });
});

test('rejects with kind model when the worker says the fingerprint differs, and ends the worker', async () => {
  const worker = () => {
    const w = new FakeWorker();
    w.modelAnswer = () => ({ type: 'error', id: null, kind: 'model', message: 'Not the expected model' });
    return w;
  };
  const { reader } = start(worker);
  await expect(reader).rejects.toMatchObject({ kind: 'model' });
  await expect(reader).rejects.toBeInstanceOf(ReadError);
  expect(FakeWorker.all[0].terminated).toBe(true);
});

test('stops a read with AbortError, ends the worker and starts a new one for the next read', async () => {
  const { reader, loaded } = start();
  const r = await reader;
  const controller = new AbortController();
  const reading = r.read(new Blob(['x']), { signal: controller.signal });
  controller.abort();
  await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  expect(FakeWorker.all[0].terminated).toBe(true);
  const next = r.read([new Blob(['y'])]);
  await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(2));
  await vi.waitFor(() => expect(lastRead(FakeWorker.all[1])).toBeDefined());
  FakeWorker.all[1].answer({ type: 'result', id: lastRead(FakeWorker.all[1]).id, result });
  await expect(next).resolves.toEqual(result);
  expect(loaded).toHaveLength(MODELS.length * 2);
});

test('turns a worker crash into kind memory', async () => {
  const { reader } = start();
  const r = await reader;
  const reading = r.read(new Blob(['x']));
  await vi.waitFor(() => expect(lastRead(FakeWorker.all[0])).toBeDefined());
  FakeWorker.all[0].crash();
  await expect(reading).rejects.toMatchObject({ kind: 'memory' });
});

test('refuses a second read while one runs', async () => {
  const { reader } = start();
  const r = await reader;
  void r.read(new Blob(['x'])).catch(() => {});
  await expect(r.read(new Blob(['y']))).rejects.toThrow('A read is already running');
});

test('refuses to read after close, and close ends the worker', async () => {
  const { reader } = start();
  const r = await reader;
  r.close();
  expect(FakeWorker.all[0].terminated).toBe(true);
  await expect(r.read(new Blob(['x']))).rejects.toThrow('The reader is closed');
});

test('passes on progress and typed errors from a read', async () => {
  const { reader, progress } = start();
  const r = await reader;
  const reading = r.read([new Blob(['x'])]);
  await vi.waitFor(() => expect(lastRead(FakeWorker.all[0])).toBeDefined());
  const { id } = lastRead(FakeWorker.all[0]);
  FakeWorker.all[0].answer({ type: 'progress', id, step: 'pages', done: 1, total: 2 });
  FakeWorker.all[0].answer({ type: 'error', id, kind: 'no-music', message: 'No staffs found on any page' });
  await expect(reading).rejects.toMatchObject({ kind: 'no-music' });
  expect(progress.at(-1)).toEqual({ step: 'pages', done: 1, total: 2 });
});
