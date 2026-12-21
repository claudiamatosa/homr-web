# homr-web

Reads sheet music from PDFs and images in a web browser, and turns it into MusicXML. Nothing is uploaded: the models run on the device, in a web worker.

This is a browser port of [homr](https://github.com/liebharc/homr) by Christian Liebhardt and the homr contributors. All the music recognition comes from homr. This port only changes how it runs.

It reads the same music as homr on all its test pieces in Chrome, and on three of them in Firefox and in WebKit, the engine of Safari. It is not published on npm yet.

The [docs site](https://claudiamatosa.github.io/homr-web/) has the API, the models, what to serve, and a page that reads a file. `npm run site` builds it from `site/` into `.tmp/site`.

## Use

```sh
npm install "github:claudiamatosa/homr-web#e00a5db"
```

```ts
import { createReader, MODELS, ReadError } from '@claudiamatosa/homr-web';

// The library downloads nothing: the page fetches the models, and may keep them in a cache.
// MODELS lists the address of each model at a fixed Hugging Face commit, with its size and SHA-256.
const reader = await createReader({
  loadModel: async (model) => (await fetch(model.url)).arrayBuffer(),
  onProgress: ({ step, done, total }) => console.log(step, done, total),
});

try {
  // One or more pages, in order: PDFs, PNG, JPEG or WebP pictures. They are read as one piece.
  const { musicXml, pages, warnings, layout } = await reader.read(files, { signal });
} catch (error) {
  if (error instanceof ReadError) console.log(error.kind); // no-music, unreadable, too-large, model or memory
} finally {
  reader.close(); // ends the worker, which frees the models
}
```

- **Models:** about 175 MB in all. The SHA-256 of each model is checked: a stale cache or a proxy's error page fails at once with `kind: 'model'`.
- **Warnings:** `empty-page` (no staff found; the page is skipped), `low-resolution` (staff lines under 10 pixels apart, about 150 dpi or less), and `scaled-down` (a page or picture over 4800 pixels on its long side is drawn smaller).
- **Layout:** for each page that has music, where each line of music is (its top staff, as shares of the page from the top left) and the measure that starts it, counted through the piece as in the MusicXML. For a PDF it also has the page's words, from its text layer, with their places: titles, composers and movement headings can be found from them. Pictures and scans have no words: for them it has `strips` instead, the parts of the page where a title or a heading may be printed, for text recognition. They are above the first line, above an indented line and above a line with more space than usual above it, in RGBA, at most 2,000 pixels wide.
- **Limits:** at most 200 MB a file and 200 pages a read. A picture over 100 megapixels fails with `too-large`.
- **Images in PDFs:** a PDF with an image of more than 100 megapixels fails with `too-large` and the page number. The check depends on the warnings that PDF.js writes to the console, so don't remove `console` calls from the PDF.js code when you bundle it (for example with `drop_console`): such a PDF would then be drawn without the image.
- **Progress:** `models` steps count the models loaded, `pages` steps the pages read. A `pages` step also has `quarters`: how long the music read so far is, in quarter notes, from its time signatures (4/4 where none is printed). A page can use it to stop a piece that is too long before all of it has been read.
- **Stopping:** aborting the `signal` ends the worker at once; the next `read` starts a new one and calls `loadModel` again.
- **Speed:** segmentation and the encoder run on the graphics card through WebGPU where there is one, everything else on WebAssembly. In Chrome on a recent Mac a page takes about 9 seconds, or 17 without WebGPU. Pass `providers: 'wasm'` to never use WebGPU.

### What the page needs to serve

- **The worker and its files:** Vite (tested) copies them from the `new URL(..., import.meta.url)` references in the library: the worker, OpenCV.js and the WebAssembly file of onnxruntime. Other bundlers that follow these references should work too, but are not tested.
- **PDF.js's assets:** copy `node_modules/@claudiamatosa/homr-web/dist/pdfjs/` to the site, and pass its address as `assets` (it ends in a slash). Scans need its WebAssembly decoders; some PDFs need its fonts.
- **Threads (optional, faster):** serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Without them, WebAssembly runs on one thread.
- **Security policy:** the page itself can keep a strict policy with no `unsafe-eval`. The worker needs `'unsafe-eval'` and `'wasm-unsafe-eval'`, because OpenCV.js and onnxruntime-web build functions from text. Where the site can send headers, give the worker's files a policy of their own that allows those and `connect-src 'self'`. PDF.js, which reads the files, never builds code from text, and a test checks that.

### In Node

The same reader runs on a server, in a thread, on the processor:

```sh
npm install --save-exact onnxruntime-node@1.31.1 @napi-rs/canvas@1.2.1
```

```ts
import { readFile } from 'node:fs/promises';
import { createReader, ReadError } from '@claudiamatosa/homr-web/node';

/** Reads a score from the disk of the server, with the models in a folder named by the SHA-256 of each one. */
export async function toMusicXml(path: string, modelsFolder = 'models') {
  // The library downloads nothing. You choose where the models are kept on the server.
  // MODELS, from the same import, lists the address of each one with the size and SHA-256 of each, which the library checks.
  const reader = await createReader({
    loadModel: (model) => readFile(`${modelsFolder}/${model.sha256}.onnx`),
    onProgress: ({ step, done, total }) => console.log(step, done, total),
  });

  try {
    // The thread of the reader opens the file by path, so this thread never holds the bytes. Never pass a path that
    // a user of your service chose: make the name yourself.
    const { musicXml, warnings, layout } = await reader.read([path]);
    console.log(warnings, layout.length);
    return musicXml;
  } catch (error) {
    if (error instanceof ReadError) console.log(error.kind); // no-music, unreadable, too-large, model or memory
    throw error;
  } finally {
    reader.close(); // ends the thread, which frees the models
  }
}
```

Pass paths, as above, to keep the files out of the memory of the main thread: a path is sent to the thread as text, and the thread opens the file, one file after another. `read` takes paths as text or as `file:` URLs, and `Blob`s, in any mix (the type `NodeFile`). A path is opened as it is, so it must never come from someone who uses your service unless you made the name yourself. A file that can't be opened fails with a `ReadError` of kind `unreadable`, and the `cause` holds only the `code`, `errno` and `syscall` of the system error, such as `ENOENT` or `EISDIR`, or `ENOTREG` for a pipe, a socket or a device, never the path. If you hold the bytes already, pass `new Blob([bytes])`; a `Blob` from `openAsBlob` can't be posted to a thread, so `read` fails with a `ReadError` of kind `unreadable`.

- **Same results:** the same pages give the same MusicXML as in a browser, and the tests check this. `read`, `close`, progress, warnings, layout and `ReadError` are the same too, and `read` also takes paths.
- **Telemetry:** onnxruntime-node 1.31.1 contains telemetry of Microsoft. Unless `ORT_DISABLE_TELEMETRY=1` is in the real environment of the process before the library loads, it sends the brand of the processor, the version of the operating system, the size of the memory and the kind of container to `mobile.events.data.microsoft.com`, and keeps a device ID in a folder of your home. `createReader` sets the variable on the main thread before the thread of the reader starts, so nothing is sent. A thread can't set it, because it has a copy of the environment. If you call `createReader` from a worker thread of your own, set `ORT_DISABLE_TELEMETRY=1` in the main thread, or in the environment of the process, before that thread starts. Otherwise `createReader` throws. Setting it inside your thread, or with the `env` option of `new Worker`, doesn't count: the library reads the environment of the process. The variable stays set in `process.env`, so processes you start later inherit it. The thread of the reader checks the variable too, before it loads the library.
- **Console:** the Node entry writes nothing about a file to the console, so text from a file never reaches the log of your server.
- **Limits:** the same as in a browser. A PDF with an image of more than 100 megapixels fails with `too-large` and the page number. This limit doesn't cover everything: an image with a very large mask, or a stream that expands enormously, can still take a lot of memory, so on a server read each upload in a process with a memory limit of the system and a time limit.
- **The two libraries** are optional peer dependencies, so a browser project never downloads them.
- **No `providers` and `assets` options:** there is no graphics card to choose, and PDF.js reads the files it needs from the `pdfjs-dist` package.
- **Speed and memory:** about 11 seconds a page on a recent Mac, and about 1.6 GB while reading. `close()` ends the thread and gives the memory back.
- **Tests:** `npm run build`, then `npx vitest run src/node site`. Both folders need the build, and the tests that read music need the models in `.tmp/models-out`. A test fails if `dist/` is older than the sources.

## Related

[homr-web by jymen](https://github.com/jymen/homr-web), published on npm as `homr-web`, is another browser port of homr, of release 0.7.0. It reads one page image at a time, and also reads chord symbols, titles and tablature. This port follows homr's newer main branch (newer reading models, staff relations and number reading), reads multi-page PDFs as one piece, and is checked against homr step by step.

## Licences

- **Code:** [AGPL-3.0](LICENSE), with the [homr app permission](LICENSE_EXCEPTION.md), the same as the `homr/` folder of homr. Everything in this repository is a port of that folder, so it stays under both. The permission lets apps that only call this library keep their own licence.
- **Model weights:** [CC BY-SA 4.0](LICENSE_WEIGHTS.md), unchanged from homr. Credit them as: "homr model weights by the homr contributors, https://github.com/liebharc/homr, licensed under CC BY-SA 4.0".
- The training data and the starting weights have their own terms. See [homr's licence FAQ](https://github.com/liebharc/homr/blob/main/LICENSE_FAQ.md#model-weights) before using this commercially.

### If an app uses this library

Under the homr app permission, every app that uses it shows this line, for example on an About or credits screen:

> Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0

Link to homr first, then to this port. If you change this library and people use it over a network, publish your changes.
