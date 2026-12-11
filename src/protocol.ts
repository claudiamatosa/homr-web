import type { ReadErrorKind } from './errors.ts';

/** The messages between the page's half of the library (src/index.ts) and its worker (src/worker.ts). */

/** Checks the worker can load OpenCV.js and make a session; used by the browser tests. */
export interface SmokeMessage {
  type: 'smoke';
  model: ArrayBuffer;
}

/** Draws pages and answers them; used by the browser tests. */
export interface PagesMessage {
  type: 'pages';
  files: Blob[];
  /** The URL of homr-web's PDF.js assets (dist/pdfjs). */
  assets: string;
}

export interface DrawnPageMessage {
  file: number;
  page: number;
  width: number;
  height: number;
  scaledFrom?: [number, number];
  /** BGR. */
  data: Uint8Array;
}

export type ToWorker = SmokeMessage | PagesMessage;

export type FromWorker =
  | { type: 'smoke'; cv: boolean; session: boolean }
  | { type: 'pages'; pages: DrawnPageMessage[] }
  | { type: 'error'; id: number | null; message: string; kind?: ReadErrorKind; page?: number };
