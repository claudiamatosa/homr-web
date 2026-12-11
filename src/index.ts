/** homr-web: homr's optical music recognition in the browser. */
export type { FromWorker, ToWorker } from './protocol.ts';

/** Starts the library's worker. */
export const startWorker = () => new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
