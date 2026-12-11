/** The messages between the page's half of the library (src/index.ts) and its worker (src/worker.ts). */

/** Checks the worker can load OpenCV.js and make a session; used by the browser tests. */
export interface SmokeMessage {
  type: 'smoke';
  model: ArrayBuffer;
}

export type ToWorker = SmokeMessage;

export type FromWorker =
  | { type: 'smoke'; cv: boolean; session: boolean }
  | { type: 'error'; id: number | null; message: string };
