import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { ReadError } from '../errors.ts';
import { forThread, nodeReader } from './thread.ts';

test('files for the thread: paths made absolute, file: URLs made paths, Blobs as they are', () => {
  const blob = new Blob(['x']);
  expect(forThread('a/b.pdf')).toEqual([resolve('a/b.pdf')]);
  expect(forThread([blob, pathToFileURL('/scores/one.pdf'), '/scores/two.png'])).toEqual([
    blob,
    '/scores/one.pdf',
    '/scores/two.png',
  ]);
  expect(() => forThread([blob, new URL('https://example.com/a.pdf')])).toThrow(
    expect.objectContaining({ name: 'ReadError', kind: 'unreadable', message: expect.stringMatching(/^File 2 /) }),
  );
});

test.each([
  ['with a host', 'file://server/private/score.pdf'],
  ['with an encoded slash', 'file:///private/a%2Fscore.pdf'],
])('a file: URL %s that cannot be made a path fails as a ReadError, with no path in it', (_, address) => {
  let error: unknown;
  try {
    forThread([new Blob(['x']), new URL(address)]);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(ReadError);
  expect(error).toMatchObject({
    kind: 'unreadable',
    message: "File 2 is a file: URL that can't be made a path",
    cause: expect.any(TypeError),
  });
  const { message, cause } = error as ReadError;
  expect(`${message} ${String(cause)}`).not.toContain('private');
});

/** A thread that loads any model, and fails each read with the next of `failures`, as src/node/worker.ts posts them. */
function fakeThread(failures: Record<string, unknown>[]) {
  const listeners: ((value: unknown) => void)[] = [];
  const emit = (value: unknown) =>
    queueMicrotask(() => {
      for (const listener of listeners) listener(value);
    });
  return {
    on(type: string, listener: (value: unknown) => void) {
      if (type === 'message') listeners.push(listener);
    },
    postMessage(message: { type: string; name?: string; id?: number }) {
      if (message.type === 'model') emit({ type: 'loaded', name: message.name });
      if (message.type === 'read') emit({ type: 'error', id: message.id, ...failures.shift() });
    },
    terminate: async () => 0,
  };
}

test('the code of a system error in the thread reaches the caller of read as the cause, without models', async () => {
  const thread = fakeThread([
    {
      message: "File 1 can't be opened",
      kind: 'unreadable',
      page: 1,
      cause: { code: 'ENOENT', errno: -2, syscall: 'stat' },
    },
    { message: 'File 1 is not a PDF, PNG, JPEG or WebP', kind: 'unreadable', page: 1 },
  ]);
  const reader = await nodeReader({ loadModel: async () => new Uint8Array(1) }, () => thread as never);
  try {
    const error = await reader.read('/private/missing.pdf').catch((caught) => caught);
    expect(error).toBeInstanceOf(ReadError);
    expect(error).toMatchObject({ kind: 'unreadable', page: 1, message: "File 1 can't be opened" });
    expect(error.cause).toEqual({ code: 'ENOENT', errno: -2, syscall: 'stat' });
    // A cause is never left over from an earlier read.
    const next = await reader.read('/private/text.pdf').catch((caught) => caught);
    expect(next).toMatchObject({ kind: 'unreadable', message: 'File 1 is not a PDF, PNG, JPEG or WebP' });
    expect(next.cause).toBeUndefined();
  } finally {
    reader.close();
  }
});
