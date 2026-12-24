# Use in a browser

The [docs site](https://claudiamatosa.github.io/homr-web/) has the whole API. This page has a fuller example and the details.

## Example

```ts
import { createReader, MODELS, ReadError } from '@claudiamatosa/homr-web';

// The library downloads nothing: the page fetches the models, and may keep them in a cache.
// MODELS lists the address of each model at a fixed Hugging Face commit, with the size and SHA-256.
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

## Models

The models are about 175 MB in all. The SHA-256 of each model is checked: a stale cache or an error page from a proxy fails at once with `kind: 'model'`.

## Results

### Warnings

| Warning          | Meaning                                                               |
| ---------------- | --------------------------------------------------------------------- |
| `empty-page`     | No staff was found, and the page is skipped.                          |
| `low-resolution` | The staff lines are under 10 pixels apart, about 150 dpi or less.     |
| `scaled-down`    | A page or picture over 4800 pixels on the long side is drawn smaller. |

### Layout

For each page that has music, `layout` holds where each line of music is (the top staff, as shares of the page from the top left) and the measure that starts the line, counted through the piece as in the MusicXML.

- **PDFs with text:** `layout` also has the words of the page, from the text layer, with their places. Titles, composers and movement headings can be found from them.
- **Pictures and scans:** there are no words. `strips` holds the parts of the page where a title or a heading may be printed, for text recognition: above the first line, above an indented line and above a line with more space than usual above it. The strips are in RGBA, at most 2,000 pixels wide.

## Progress and stopping

- `models` steps count the models loaded, and `pages` steps the pages read.
- A `pages` step also has `quarters`: how long the music read so far is, in quarter notes, from the time signatures (4/4 where none is printed). A page can use it to stop a piece that is too long before all of it has been read.
- Aborting the `signal` ends the worker at once. The next `read` starts a new one and calls `loadModel` again.

## Limits

- At most 200 MB a file and 200 pages a read. A picture over 100 megapixels fails with `too-large`.
- A PDF with an image of more than 100 megapixels fails with `too-large` and the page number. The check depends on the warnings that PDF.js writes to the console, so don't remove `console` calls from the PDF.js code when you bundle it (for example with `drop_console`): such a PDF would then be drawn without the image.

## Speed

Segmentation and the encoder run on the graphics card through WebGPU where there is one, and everything else on WebAssembly. In Chrome on a recent Mac a page takes about 9 seconds, or 17 without WebGPU. Pass `providers: 'wasm'` to never use WebGPU.

## What the page needs to serve

- **The worker and the files for it:** Vite (tested) copies them from the `new URL(..., import.meta.url)` references in the library: the worker, OpenCV.js and the WebAssembly file of onnxruntime. Other bundlers that follow these references should work too, but are not tested.
- **The files of PDF.js:** copy `node_modules/@claudiamatosa/homr-web/dist/pdfjs/` to the site, and pass the address as `assets` (ending in a slash). Scans need the WebAssembly decoders in it, and some PDFs need the fonts.
- **Threads (optional, faster):** serve the page with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`. Without them, WebAssembly runs on one thread.
- **Security policy:** the page itself can keep a strict policy with no `unsafe-eval`. The worker needs `'unsafe-eval'` and `'wasm-unsafe-eval'`, because OpenCV.js and onnxruntime-web build functions from text. Where the site can send headers, give the files of the worker a separate policy that allows those and `connect-src 'self'`. PDF.js, which reads the files, never builds code from text, and a test checks that.
