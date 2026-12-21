/**
 * What a worker of homr-web does with the messages it is sent: loads the models and reads files. A web worker and a
 * Node thread both call this, each saying how pages are drawn, how a session is made and how a message is sent.
 */
import { ReadError } from './errors.ts';
import { loadCv } from './homr/cv.ts';
import type { Image } from './homr/image.ts';
import { type Strip, stripsOf, type TextItem } from './homr/layout.ts';
import { MODEL_NAMES, type ModelName, type Models, modelsFromSessions } from './homr/models.ts';
import { freeBuffer, type Session } from './homr/onnx.ts';
import { NoStaffDetectedError, runHomr } from './homr/processImage.ts';
import { serialize } from './homr/xml.ts';
import { type DrawnPage, LIMITS } from './pages.ts';
import type { FromWorker, PageLayout, PageResult, Warning } from './protocol.ts';

/** What differs between a browser and Node. */
export interface Host {
  post(message: FromWorker, transfer?: ArrayBuffer[]): void;
  /** A session for the model with this name, on whatever the host runs models on. */
  createSession(name: ModelName, bytes: Uint8Array): Promise<Session>;
  drawPages(files: Blob[]): AsyncGenerator<DrawnPage>;
  countPages(files: Blob[]): Promise<number>;
  /** Whether the seconds of each stage go into the results. */
  timings(): boolean;
}

/** Below this staff space, in the page's own pixels, the page is likely too small to read well (150 dpi gives 10). */
const LOW_RESOLUTION = 10;

/** Errors from WebAssembly that mean memory ran out, which a phone may meet. */
const OUT_OF_MEMORY =
  /out of memory|memory access out of bounds|allocation failed|failed to allocate|Array buffer allocation/i;

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

export function createReading(host: Host) {
  const sessions: Partial<Record<ModelName, Session>> = {};
  let models: Models | undefined;

  async function loadModel(name: ModelName, sha256: string, bytes: ArrayBuffer) {
    // A stale cache or an error page from a proxy would otherwise fail later, in a confusing way.
    if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== sha256)
      throw new ReadError('model', `The ${name} model is not the expected one`);
    try {
      sessions[name] = await host.createSession(name, new Uint8Array(bytes));
    } catch (error) {
      throw new ReadError('model', `The ${name} model can't be started: ${(error as Error).message}`);
    } finally {
      // The session has a copy of its own. Left to itself, WebKit keeps all the models' bytes, 175 MB, while it reads.
      freeBuffer(bytes);
    }
    if (MODEL_NAMES.every((n) => sessions[n])) models = modelsFromSessions(sessions as Record<ModelName, Session>);
  }

  async function read(id: number, files: Blob[]) {
    if (!models) throw new ReadError('model', 'The models are not loaded');
    await loadCv();
    // The limits come first: counting the pages of a PDF reads all of it.
    if (files.length > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`);
    for (const [index, blob] of files.entries())
      if (blob.size > LIMITS.fileBytes) throw new ReadError('too-large', `File ${index + 1} is larger than 200 MB`);
    const total = await host.countPages(files);
    if (total > LIMITS.pages) throw new ReadError('too-large', `More than ${LIMITS.pages} pages`);
    const drawn: { file: number; page: number; text: TextItem[] }[] = [];
    const pages: PageResult[] = [];
    const layout: PageLayout[] = [];
    const warnings: Warning[] = [];
    /** The page being read: only one is kept, for cutting out its strips once its lines are known. */
    let current: Image | undefined;
    async function* images() {
      for await (const { file, page, image, scaledFrom, text = [] } of host.drawPages(files)) {
        drawn.push({ file, page, text });
        current = image;
        if (scaledFrom)
          warnings.push({ kind: 'scaled-down', file, page, from: scaledFrom, to: [image.width, image.height] });
        yield image;
      }
    }
    let xml: Awaited<ReturnType<typeof runHomr>>;
    try {
      xml = await runHomr(images(), models, {
        onPage: (index, seconds, { staves, staffSpace, stages, lines, quarters }) => {
          const { file, page, text } = drawn[index];
          pages.push({ file, page, staves, seconds, ...(host.timings() ? { stages } : {}) });
          // Pictures and scans have no words: the strips where headings may be are read by the page instead.
          const strips = staves > 0 && !text.length && current ? stripsOf(current, lines) : undefined;
          current = undefined;
          if (staves > 0) layout.push({ file, page, lines, text, ...(strips && { strips }) });
          if (staves === 0) warnings.push({ kind: 'empty-page', file, page });
          else if (staffSpace < LOW_RESOLUTION) warnings.push({ kind: 'low-resolution', file, page, staffSpace });
          host.post({ type: 'progress', id, step: 'pages', done: index + 1, total, quarters });
        },
      });
    } catch (error) {
      if (error instanceof NoStaffDetectedError) throw new ReadError('no-music', 'No staffs were found on any page');
      throw error;
    }
    host.post(
      { type: 'result', id, result: { musicXml: serialize(xml, { declaration: true }), pages, warnings, layout } },
      layout.flatMap(({ strips = [] }: { strips?: Strip[] }) => strips.map(({ data }) => data.buffer as ArrayBuffer)),
    );
  }

  /** Tells the other side that a message failed, with the kind of failure where it is known. */
  function reportError(error: unknown, id: number | null) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof ReadError) host.post({ type: 'error', id, message, kind: error.kind, page: error.page });
    else if (OUT_OF_MEMORY.test(message)) host.post({ type: 'error', id, message, kind: 'memory' });
    else host.post({ type: 'error', id, message });
  }

  return { loadModel, read, reportError };
}
