/**
 * The files of a read, as the thread of the Node entry gets them: Blobs, or paths that the thread opens itself, so that
 * the main thread never holds the bytes. Both give the size first, then the first bytes, then the whole file, and only
 * when each is needed. A path is opened as it is: the caller makes sure it names a file that may be read.
 */
import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { ReadError } from '../errors.ts';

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

/**
 * The message names the number of the file and never the path, which may be private. The error from the system is the
 * cause, for the log of the server.
 */
const cantOpen = (file: number, page: number | undefined, cause: unknown) =>
  new ReadError('unreadable', `File ${file} can't be opened`, page, { cause });

async function ofPath(path: string, file: number, page: number | undefined): Promise<Source> {
  let handle: FileHandle;
  try {
    // Without O_NONBLOCK, opening a named pipe waits until something writes to it, which may be never.
    handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    throw cantOpen(file, page, error);
  }
  let size: number;
  try {
    const stats = await handle.stat();
    // A folder opens, and fails with EISDIR from the system at the first read. Pipes, sockets and devices are refused
    // here: the size of the file system means nothing for them.
    if (!stats.isFile() && !stats.isDirectory())
      throw cantOpen(file, page, new Error('Not a regular file or a folder'));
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
