/**
 * The files of a read, as the thread of the Node entry gets them: Blobs, or paths that the thread opens itself, so that
 * the main thread never holds the bytes. Both give the size first, then the first bytes, then the whole file, and only
 * when each is needed. A path is opened as it is: the caller makes sure it names a file that may be read.
 */
import { constants } from 'node:fs';
import { type FileHandle, open, stat } from 'node:fs/promises';
import { ReadError } from '../errors.ts';
import { type FileKind, kindOf } from '../fileKind.ts';
import type { FromWorker } from '../protocol.ts';

/** A file in a message to the thread: a Blob, or the absolute path of a file. */
export type ThreadFile = Blob | string;

export interface Source {
  /** The size in bytes, from the Blob or from the file system, before anything is read. */
  readonly size: number;
  /** Up to the first 16 bytes, which show the kind of file. */
  head(): Promise<Uint8Array>;
  /** The whole file, read once into one buffer that nothing else holds. */
  bytes(): Promise<Uint8Array>;
  /** Closes the file. A Blob has nothing to close. */
  close(): Promise<void>;
}

const HEAD = 16;

const ofBlob = (blob: Blob): Source => ({
  size: blob.size,
  head: async () => new Uint8Array(await blob.slice(0, HEAD).arrayBuffer()),
  bytes: async () => new Uint8Array(await blob.arrayBuffer()),
  close: async () => {},
});

/** What crosses from the thread to the caller about a system error: the code, the errno and the syscall. */
export interface SystemCause {
  code: string;
  errno?: number;
  syscall?: string;
}

/**
 * The code, errno and syscall of a system error, and nothing else: the message and the `path` of a system error hold
 * the whole path, which may be private. Undefined for anything without a code.
 */
export function systemCause(error: unknown): SystemCause | undefined {
  const { code, errno, syscall } = (error ?? {}) as Partial<Record<keyof SystemCause, unknown>>;
  if (typeof code !== 'string') return undefined;
  return {
    code,
    ...(typeof errno === 'number' ? { errno } : {}),
    ...(typeof syscall === 'string' ? { syscall } : {}),
  };
}

/**
 * The message as the thread posts it: an error message gets the cause of a ReadError, as systemCause gives it, when
 * there is one; any other message stays as it is.
 */
export function withCause(message: FromWorker, error: unknown): FromWorker | (FromWorker & { cause: SystemCause }) {
  const cause = error instanceof ReadError ? systemCause(error.cause) : undefined;
  return message.type === 'error' && cause ? { ...message, cause } : message;
}

/** A file that is not a regular file or a folder: a pipe, a socket or a device, refused with this code. */
const notRegular = (syscall: string): SystemCause => ({ code: 'ENOTREG', syscall });

/**
 * The message holds the number of the file and never the path, which may be private. The cause holds only the code,
 * errno and syscall of the system error (systemCause), and exactly these cross the thread (src/node/worker.ts).
 */
const cantOpen = (file: number, page: number | undefined, cause?: unknown) =>
  new ReadError('unreadable', `File ${file} can't be opened`, page, { cause: systemCause(cause) });

/** Folders open, and fail with EISDIR from the system at the first read; anything else that is not a file is refused. */
const isAllowed = (stats: { isFile(): boolean; isDirectory(): boolean }) => stats.isFile() || stats.isDirectory();

async function ofPath(path: string, file: number, page: number | undefined): Promise<Source> {
  // Checked before opening, because opening some devices has side effects.
  let before: Awaited<ReturnType<typeof stat>>;
  try {
    before = await stat(path);
  } catch (error) {
    throw cantOpen(file, page, error);
  }
  if (!isAllowed(before)) throw cantOpen(file, page, notRegular('stat'));
  let handle: FileHandle;
  try {
    // Without O_NONBLOCK, opening a named pipe waits until something writes to it, which may be never: the name may
    // have been changed to one between the check above and this line.
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    throw cantOpen(file, page, error);
  }
  let size: number;
  try {
    // Checked again on what was opened, in case the name changed in between.
    const stats = await handle.stat();
    if (!isAllowed(stats)) throw cantOpen(file, page, notRegular('fstat'));
    size = stats.size;
  } catch (error) {
    await handle.close();
    throw error instanceof ReadError ? error : cantOpen(file, page, error);
  }
  /** Reads up to `length` bytes from the start, never more, even if the file has grown since it was measured. */
  const read = async (length: number) => {
    const buffer = new Uint8Array(length);
    let filled = 0;
    try {
      while (filled < length) {
        const { bytesRead } = await handle.read(buffer, filled, length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
    } catch (error) {
      throw cantOpen(file, page, error);
    }
    // A buffer of the exact length is given whole, so that PDF.js takes it without a copy.
    return filled === length ? buffer : buffer.slice(0, filled);
  };
  return {
    size,
    head: () => read(HEAD),
    bytes: () => read(size),
    close: () => handle.close(),
  };
}

/** Opens the file numbered `file`, counting from 1; `page` is the page it starts on, for errors. */
export const openFile = (thing: ThreadFile, file: number, page?: number): Promise<Source> =>
  typeof thing === 'string' ? ofPath(thing, file, page) : Promise.resolve(ofBlob(thing));

/**
 * The whole file, refused unless the kind of the first bytes is the kind found by `head()`: a file given by path is read
 * twice, and may be changed in between. Blobs can't change, and pass.
 */
export async function bytesOfKind(source: Source, kind: FileKind, file: number, page?: number): Promise<Uint8Array> {
  const bytes = await source.bytes();
  if (kindOf(bytes.subarray(0, HEAD)) !== kind) throw cantOpen(file, page);
  return bytes;
}
