/** The page that reads a chosen file. */
import { createReader, MODELS, ReadError, type ReadErrorKind, type Warning } from '@claudiamatosa/homr-web';
import { forgetModels, loadModel } from './models.ts';

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const files = find<HTMLInputElement>('files');
const example = find<HTMLButtonElement>('example');
const working = find('working');
const step = find('step');
const bar = find<HTMLProgressElement>('bar');
const status = find('status');
const result = find('result');

const FAILURES: Record<ReadErrorKind, string> = {
  'no-music': 'No music was found. Choose a page with printed sheet music.',
  unreadable: 'The file can’t be opened. It may be damaged, locked with a password, or not a PDF or picture.',
  'too-large':
    'The file is too large. Use at most 200 MB a file, 200 pages and 100 megapixels a picture or an image in a PDF.',
  model: 'The models couldn’t be loaded. Check the connection and try again.',
  memory: 'The browser ran out of memory. Close other tabs, or choose fewer pages.',
};
const WARNINGS: Record<Warning['kind'], string> = {
  'empty-page': 'no music was found, so the page was skipped.',
  'low-resolution': 'the picture is small, so expect mistakes.',
  'scaled-down': 'the page is very large, and was read at a smaller size.',
};
const TOTAL = MODELS.reduce((sum, model) => sum + model.bytes, 0);
const megabytes = (bytes: number) => Math.round(bytes / 1e6);

const show = (text: string, value: number) => {
  step.textContent = text;
  bar.value = value;
};

/** ?providers=wasm keeps the models off the graphics card: slower, with less memory, for trying on phones. */
const providers = new URLSearchParams(location.search).get('providers') === 'wasm' ? 'wasm' : 'auto';
find('slow').hidden = providers !== 'wasm';

let stopping = new AbortController();
find('stop').addEventListener('click', () => stopping.abort());

async function read(getFiles: (signal: AbortSignal) => Promise<Blob[]>) {
  stopping = new AbortController();
  const { signal } = stopping;
  files.disabled = example.disabled = true;
  result.hidden = true;
  status.textContent = '';
  working.hidden = false;
  show('Getting the models ready', 0);
  let loaded = 0;
  try {
    const chosen = await getFiles(signal);
    const reader = await createReader({
      providers,
      assets: new URL('./pdfjs/', location.href),
      loadModel: (model) =>
        loadModel(model, {
          signal,
          onBytes: (bytes) => {
            loaded += bytes;
            show(`Getting the models ready: ${megabytes(loaded)} of ${megabytes(TOTAL)} MB`, loaded / TOTAL);
          },
        }),
      onProgress: ({ step, done, total }) => {
        if (step === 'pages') show(`Reading: ${done} of ${total} pages done`, done / total);
      },
    });
    try {
      signal.throwIfAborted();
      show('Reading the music', 0);
      const { musicXml, pages, warnings } = await reader.read(chosen, { signal });
      const seconds = Math.round(pages.reduce((sum, page) => sum + page.seconds, 0));
      status.textContent = `Done: ${pages.length === 1 ? '1 page' : `${pages.length} pages`} in ${seconds} seconds.`;
      find('warnings').replaceChildren(
        ...warnings.map(({ kind, file, page }) => {
          const item = document.createElement('li');
          item.textContent = `File ${file}, page ${page}: ${WARNINGS[kind]}`;
          return item;
        }),
      );
      find('warnings').hidden = warnings.length === 0;
      find('xml').textContent = musicXml;
      result.hidden = false;
    } finally {
      reader.close();
    }
  } catch (error) {
    if (signal.aborted) status.textContent = 'Stopped.';
    else if (error instanceof ReadError) {
      if (error.kind === 'model') await forgetModels();
      status.textContent = FAILURES[error.kind];
    } else {
      console.error(error);
      status.textContent = 'Something went wrong. Reload the page and try again.';
    }
  } finally {
    working.hidden = true;
    files.disabled = example.disabled = false;
    files.value = '';
  }
}

find('download').addEventListener('click', () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([find('xml').textContent], { type: 'application/vnd.recordare.musicxml+xml' }),
  );
  link.download = 'music.musicxml';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
});
files.addEventListener('change', () => {
  const chosen = [...(files.files ?? [])];
  if (chosen.length) void read(async () => chosen);
});
example.addEventListener('click', () => {
  void read(async (signal) => {
    const response = await fetch(new URL('./example.pdf', location.href), { signal });
    if (!response.ok) throw new Error(`example.pdf: ${response.status}`);
    return [await response.blob()];
  });
});
