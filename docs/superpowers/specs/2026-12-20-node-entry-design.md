# A Node entry for homr-web: design

Date: 2026-12-20

## Intent

[fortissimo-api](https://github.com/claudiamatosa/fortissimo-api) reads sheet music on a server. homr-web already keeps the reading apart from the browser: the ONNX runtime and OpenCV.js are set from outside, and `createReader` takes any worker that has `postMessage` and `terminate`. This adds a second outer layer for Node beside the one for browsers.

## What was tested first

In Node 24.18.1, with `onnxruntime-node` 1.31.1 and `@napi-rs/canvas` 1.2.1:

- Two pages read on `onnxruntime-node` give MusicXML identical, byte for byte, to that of `onnxruntime-web`, at 11 s a page against 42 s on WebAssembly.
- The same pages as a PDF, drawn with PDF.js on the canvas library, give the same MusicXML, and the words of the PDF.
- The canvas library turns a photo upright from its EXIF orientation, as `createImageBitmap` does with `imageOrientation: 'from-image'`.

## Goals

- `@claudiamatosa/homr-web/node` exports `createReader`, `MODELS` and `ReadError`, with the types of the browser entry. Files are `Blob`s, which Node has.
- The same MusicXML, layout, warnings and errors as the browser entry for the same files.
- The browser entry behaves as before, and a browser project installs no native binaries.

## Non-goals

- A graphics card in Node. The processor only.
- Changing how music is read.

## Approaches

|      | A second outer layer (chosen)                                                                     | The browser worker with faked globals                         | A separate package          |
| ---- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------- |
| How  | A `worker_threads` worker and a page drawer for Node, sharing the reading with the browser worker | `OffscreenCanvas`, `self` and `navigator` made up in a thread | Copies the outer layer      |
| Cost | One function moves to a shared file                                                               | Breaks whenever the worker uses a new browser feature         | Two copies to keep the same |

## Design

- `src/reading.ts`: loading a model (with its SHA-256 check) and reading files, taken out of `src/worker.ts`. It is given how to draw pages, how to make a session and how to send a message. Both workers call it.
- `src/node/worker.ts`: the thread. OpenCV.js through `require`, `onnxruntime-node` with the `cpu` provider.
- `src/node/pages.ts`: PDFs with the legacy build of PDF.js, which is the one for Node, and pictures with `@napi-rs/canvas`. It uses `LIMITS`, the 300 dpi and `fitted` of `src/pages.ts`, so that sizes and limits can't differ. The two loops are written again: the browser ones are built on `OffscreenCanvas` and `createImageBitmap`, and changing them is not worth the risk to the entry that is in use.
- `src/node/index.ts`: `createReader` of `src/reader.ts`, given a thread in place of a web worker. No `providers` and no `assets` options: the PDF.js assets are read from the `pdfjs-dist` package.
- `onnxruntime-node` and `@napi-rs/canvas` are optional peer dependencies, and dev dependencies here.
- The test that PDF.js never builds code from text also covers the legacy build.

## Tests

- `src/reading.test.ts`: models are checked by SHA-256; warnings, layout, strips and progress come out as before; no staffs is `no-music`.
- `src/node/pages.test.ts`: a PDF and PNG, JPEG and WebP pictures are drawn at the right size; a turned photo comes out upright; a file of another kind, a broken PDF, too many pages and a picture that is too large fail as in the browser.
- `src/node/reader.test.ts`, with the built package and the real models, where `.tmp/models-out` exists: the pieces of the corpus give the MusicXML that the in-process reading gives; stopping a read ends the thread; a wrong model is `model`; a file with no music is `no-music`.
- The browser tests (`npm run e2e`) pass unchanged.

## Documentation

A "In Node" section in the README and on the docs site.
