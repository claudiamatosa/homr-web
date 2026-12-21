import { existsSync, openAsBlob, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { beforeAll, describe, expect, test } from 'vitest';
import { haveModels, modelBytes } from '../../test/models.ts';
import { loadCv } from '../homr/cv.ts';
import { createModels } from '../homr/models.ts';
import { runHomr } from '../homr/processImage.ts';
import { serialize } from '../homr/xml.ts';
import { drawPages } from './pages.ts';

/**
 * The built package, read through a thread with the real models. Skipped where the models or the build are missing:
 * `npm run build` and scripts/prepareModels.ts make them.
 */
const built = resolve(import.meta.dirname, '..', '..', 'dist', 'node', 'index.js');
const ready = haveModels() && existsSync(built);
type Entry = typeof import('./index.ts');

const score = () => new Blob([readFileSync('corpus/pieces/two-pages/score.pdf')]);
const blank = () => {
  const canvas = createCanvas(1200, 1600);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, 1200, 1600);
  return new Blob([new Uint8Array(canvas.toBuffer('image/png'))]);
};

// Each test starts a thread and loads the six models, which takes minutes when other tests read music at the same time.
describe.skipIf(!ready)('the reader of the built package', { timeout: 900_000 }, () => {
  let entry: Entry;
  const loadModel: Parameters<Entry['createReader']>[0]['loadModel'] = async ({ name }) => modelBytes(name);

  beforeAll(async () => {
    entry = await import(/* @vite-ignore */ pathToFileURL(built).href);
  });

  test('reads a PDF in a thread, and finds the music that reading here finds', async () => {
    const steps: string[] = [];
    const reader = await entry.createReader({
      loadModel,
      onProgress: ({ step, done, total }) => steps.push(`${step} ${done}/${total}`),
    });
    try {
      const result = await reader.read(score());
      await loadCv();
      const models = await createModels(modelBytes);
      const pages = (async function* () {
        for await (const { image } of drawPages([score()])) yield image;
      })();
      const here = serialize(await runHomr(pages, models), { declaration: true });
      await models.release();
      expect(result.musicXml).toBe(here);
      expect(result.pages.map(({ file, page, staves }) => [file, page, staves > 0])).toEqual([
        [1, 1, true],
        [1, 2, true],
      ]);
      expect(result.layout).toHaveLength(2);
      expect(result.layout[0].text.length).toBeGreaterThan(0);
      expect(result.layout[0].lines[0].measure).toBe(0);
      expect(steps.slice(0, 6)).toEqual([
        'models 1/6',
        'models 2/6',
        'models 3/6',
        'models 4/6',
        'models 5/6',
        'models 6/6',
      ]);
      expect(steps.slice(6)).toEqual(['pages 1/2', 'pages 2/2']);
      // The same reader reads again.
      expect((await reader.read([score()])).musicXml).toBe(here);
    } finally {
      reader.close();
    }
  });

  test('reports no music on an empty page, and reads the next file', async () => {
    const reader = await entry.createReader({ loadModel });
    try {
      await expect(reader.read(blank())).rejects.toMatchObject({ name: 'ReadError', kind: 'no-music' });
      await expect(reader.read(new Blob(['not a page']))).rejects.toMatchObject({ kind: 'unreadable', page: 1 });
    } finally {
      reader.close();
    }
  });

  test('stops a read at once when asked to, and reads again afterwards', async () => {
    const reader = await entry.createReader({ loadModel });
    try {
      const stop = new AbortController();
      const reading = reader.read(score(), { signal: stop.signal });
      setTimeout(() => stop.abort(), 500);
      const started = performance.now();
      await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
      expect(performance.now() - started).toBeLessThan(5000);
      await expect(reader.read(blank())).rejects.toMatchObject({ kind: 'no-music' });
    } finally {
      reader.close();
    }
  });

  test('fails on a Blob from openAsBlob, which a thread can not be sent, and reads the next file', async () => {
    const reader = await entry.createReader({ loadModel });
    try {
      const file = await openAsBlob('corpus/pieces/two-pages/score.pdf');
      await expect(reader.read(file)).rejects.toMatchObject({
        name: 'ReadError',
        kind: 'unreadable',
        message: expect.stringContaining('new Blob([await readFile(path)])'),
      });
      await expect(reader.read(blank())).rejects.toMatchObject({ kind: 'no-music' });
    } finally {
      reader.close();
    }
  });

  test('fails on a model that is not the expected one', async () => {
    const wrong = entry.createReader({ loadModel: async () => new Uint8Array([1, 2, 3]) });
    await expect(wrong).rejects.toMatchObject({ name: 'ReadError', kind: 'model' });
  });

  test('reads nothing once it is closed', async () => {
    const reader = await entry.createReader({ loadModel });
    reader.close();
    await expect(reader.read(score())).rejects.toThrow('The reader is closed');
  });
});

test('the thread is given as the worker that the reader is written for', async () => {
  const { threadAsWorker } = await import('./index.ts');
  const listeners: Record<string, (value: unknown) => void> = {};
  const thread = {
    on: (type: string, listener: (value: unknown) => void) => {
      listeners[type] = listener;
    },
    postMessage: (...sent: unknown[]) => posted.push(sent),
    terminate: async () => 1,
  };
  const posted: unknown[][] = [];
  const worker = threadAsWorker(thread as never);
  const messages: unknown[] = [];
  const errors: string[] = [];
  worker.addEventListener('message', ({ data }) => messages.push(data));
  worker.addEventListener('error', ({ message }) => errors.push(message));

  worker.postMessage({ type: 'read', id: 1, files: [] });
  expect(posted).toEqual([[{ type: 'read', id: 1, files: [] }, []]]);
  listeners.message({ type: 'loaded', name: 'encoder' });
  expect(messages).toEqual([{ type: 'loaded', name: 'encoder' }]);
  listeners.error(new Error('out of memory'));
  listeners.exit(134);
  expect(errors).toEqual(['out of memory', 'The worker ended with code 134']);
  // An end that was asked for is not a failure.
  worker.terminate();
  listeners.exit(1);
  expect(errors).toHaveLength(2);
});

test('a Blob that reads from a file is refused with the original error as the cause', async () => {
  const { threadAsWorker } = await import('./index.ts');
  const original = Object.assign(new Error('File-backed Blobs are not cloneable'), { code: 'ERR_INVALID_STATE' });
  const thread = {
    on: () => {},
    postMessage: () => {
      throw original;
    },
  };
  const worker = threadAsWorker(thread as never);
  expect(() => worker.postMessage({ type: 'read', id: 1, files: [] })).toThrow(
    expect.objectContaining({ name: 'ReadError', kind: 'unreadable', cause: original }),
  );
  // Another error is passed on as it is.
  thread.postMessage = () => {
    throw new TypeError('other');
  };
  expect(() => worker.postMessage({ type: 'read', id: 1, files: [] })).toThrow(TypeError);
});
