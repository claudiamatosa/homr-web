import { createHash } from 'node:crypto';
import { expect, test, vi } from 'vitest';
import { ReadError } from './errors.ts';
import { MODEL_NAMES } from './homr/models.ts';
import type { Session } from './homr/onnx.ts';
import type { DrawnPage } from './pages.ts';
import type { FromWorker } from './protocol.ts';
import { createReading, type Host } from './reading.ts';

const session = (): Session => ({ inputNames: [], outputNames: [], run: vi.fn(), release: vi.fn(async () => {}) });
const bytesOf = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function host(over: Partial<Host> = {}) {
  const posted: FromWorker[] = [];
  const made: string[] = [];
  const reading = createReading({
    post: (message) => posted.push(message),
    createSession: async (name) => {
      made.push(name);
      return session();
    },
    // biome-ignore lint/correctness/useYield: no page is ever drawn in these tests.
    drawPages: async function* (): AsyncGenerator<DrawnPage> {
      throw new Error('No page should be drawn');
    },
    countPages: async (files) => files.length,
    timings: () => false,
    ...over,
  });
  const loadAll = async () => {
    for (const name of MODEL_NAMES) await reading.loadModel(name, sha256(name), bytesOf(name));
  };
  return { reading, posted, made, loadAll };
}

test('starts a model whose bytes are the expected ones, and gives the bytes back', async () => {
  const { reading, made } = host();
  const bytes = bytesOf('segmentation');
  await reading.loadModel('segmentation', sha256('segmentation'), bytes);
  expect(made).toEqual(['segmentation']);
  expect(bytes.byteLength).toBe(0);
});

test('refuses a model that is not the expected one, without starting it', async () => {
  const { reading, made } = host();
  await expect(reading.loadModel('encoder', sha256('encoder'), bytesOf('an error page'))).rejects.toMatchObject({
    name: 'ReadError',
    kind: 'model',
  });
  expect(made).toEqual([]);
});

test('says which model could not be started', async () => {
  const { reading } = host({
    createSession: async () => {
      throw new Error('bad graph');
    },
  });
  await expect(reading.loadModel('decoder', sha256('decoder'), bytesOf('decoder'))).rejects.toMatchObject({
    kind: 'model',
    message: "The decoder model can't be started: bad graph",
  });
});

test('reads nothing until every model is loaded', async () => {
  const { reading } = host();
  await reading.loadModel('segmentation', sha256('segmentation'), bytesOf('segmentation'));
  await expect(reading.read(1, [new Blob(['x'])])).rejects.toMatchObject({ kind: 'model' });
});

test('refuses more than 200 files, and more than 200 pages, before drawing any', async () => {
  const { reading, loadAll } = host();
  await loadAll();
  const one = new Blob(['x']);
  await expect(
    reading.read(
      1,
      Array.from({ length: 201 }, () => one),
    ),
  ).rejects.toMatchObject({ kind: 'too-large' });
  const long = host({ countPages: async () => 201 });
  await long.loadAll();
  await expect(long.reading.read(1, [one])).rejects.toMatchObject({ kind: 'too-large' });
});

test('refuses a file of more than 200 MB', async () => {
  const { reading, loadAll } = host();
  await loadAll();
  const large = { size: 200 * 1024 ** 2 + 1 } as Blob;
  await expect(reading.read(1, [large])).rejects.toMatchObject({
    kind: 'too-large',
    message: 'File 1 is larger than 200 MB',
  });
});

test('reports a failure with its kind and page where they are known', () => {
  const { reading, posted } = host();
  reading.reportError(new ReadError('unreadable', 'Page 3 is broken', 3), 7);
  reading.reportError(new Error('WebAssembly: out of memory'), 7);
  reading.reportError(new Error('something else'), null);
  reading.reportError('text', null);
  expect(posted).toEqual([
    { type: 'error', id: 7, message: 'Page 3 is broken', kind: 'unreadable', page: 3 },
    { type: 'error', id: 7, message: 'WebAssembly: out of memory', kind: 'memory' },
    { type: 'error', id: null, message: 'something else' },
    { type: 'error', id: null, message: 'text' },
  ]);
});
