/** Why a read failed, for the page to explain. */
export type ReadErrorKind = 'no-music' | 'unreadable' | 'too-large' | 'model' | 'memory';

export class ReadError extends Error {
  override name = 'ReadError';

  constructor(
    readonly kind: ReadErrorKind,
    message: string,
    /** The page it happened on, counting from 1 across all files, where known. */
    readonly page?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}
