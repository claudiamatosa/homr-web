/** The worker code of PDF.js, loaded into the worker of homr-web, so that PDF.js runs there without a separate worker. */
declare module 'pdfjs-dist/build/pdf.worker.mjs' {
  export const WorkerMessageHandler: unknown;
}
