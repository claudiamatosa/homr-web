/** PDF.js's worker code, loaded into homr-web's worker so that PDF.js runs there without a worker of its own. */
declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}
