import type { ReadErrorKind } from './errors.ts';
import type { LineLayout, Strip, TextItem } from './homr/layout.ts';
import type { ModelName } from './homr/models.ts';
import type { Stage } from './homr/processImage.ts';

/** The messages between the page's half of the library (src/reader.ts) and its worker (src/worker.ts). */

export type Providers = 'auto' | 'wasm';

export interface PageResult {
  /** Which file, counting from 1. */
  file: number;
  /** Which page of that file, counting from 1. */
  page: number;
  /** Staffs found; 0 for a page that was skipped. */
  staves: number;
  seconds: number;
  /** Seconds each stage took, when the reader was made with timings. */
  stages?: Partial<Record<Stage, number>>;
}

export type Warning =
  | { kind: 'empty-page'; file: number; page: number }
  | { kind: 'low-resolution'; file: number; page: number; staffSpace: number }
  | { kind: 'scaled-down'; file: number; page: number; from: [number, number]; to: [number, number] };

/** Where the music and the words are on one page, for finding headings and titles. */
export interface PageLayout {
  /** Which file, counting from 1. */
  file: number;
  /** Which page of that file, counting from 1. */
  page: number;
  /** Each line of music, from top to bottom, with the measure that starts it, counted through the piece. */
  lines: LineLayout[];
  /** The words of a PDF page; empty for pictures and scans. */
  text: TextItem[];
  /** For pages without words: the parts of the page where a title or a heading may be, for text recognition. */
  strips?: Strip[];
}

export interface ReadResult {
  musicXml: string;
  pages: PageResult[];
  warnings: Warning[];
  /** One for each page that was read, in order. */
  layout: PageLayout[];
}

/** Checks the worker can load OpenCV.js and make a session; used by the browser tests. */
export interface SmokeMessage {
  type: 'smoke';
  model: ArrayBuffer;
}

/** Draws pages and answers them; used by the browser tests. */
export interface PagesMessage {
  type: 'pages';
  files: Blob[];
  /** The URL of the PDF.js assets of homr-web (dist/pdfjs). */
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

export type ToWorker =
  | SmokeMessage
  | PagesMessage
  | { type: 'init'; providers: Providers; assets: string; timings: boolean }
  | { type: 'model'; name: ModelName; sha256: string; bytes: ArrayBuffer }
  | { type: 'read'; id: number; files: Blob[] };

export type FromWorker =
  | { type: 'smoke'; cv: boolean; session: boolean }
  | { type: 'pages'; pages: DrawnPageMessage[] }
  | { type: 'loaded'; name: ModelName }
  | { type: 'progress'; id: number; step: 'pages'; done: number; total: number; quarters: number }
  | { type: 'result'; id: number; result: ReadResult }
  | { type: 'error'; id: number | null; message: string; kind?: ReadErrorKind; page?: number };
