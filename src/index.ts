/** homr-web: homr's optical music recognition in the browser. */
export { ReadError, type ReadErrorKind } from './errors.ts';
export type { LineLayout, Strip, TextItem } from './homr/layout.ts';
export { MODELS, type Model } from './manifest.ts';
export type { FromWorker, PageLayout, PageResult, Providers, ReadResult, ToWorker, Warning } from './protocol.ts';
export { createReader, type Progress, type Reader, type ReaderOptions } from './reader.ts';

/** Starts the library's worker; for its browser tests. */
export const startWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
