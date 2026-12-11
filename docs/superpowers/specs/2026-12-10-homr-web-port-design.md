# homr-web: homr in the browser

Date: 10 December 2026. Status: design, for approval.

## Why

Counterpoint lets a beginner violinist practise from sheet music their teacher gave them. MusicXML already works. Most teachers hand out PDFs or paper, so the app must also read scans, photos and PDFs. [homr](https://github.com/liebharc/homr) reads printed music well (the feasibility test in `spike/README.md` read the test piece perfectly), but it is Python. This project ports it to TypeScript as the npm library homr-web, so any web page can read sheet music on the person's own computer, with nothing sent anywhere.

## Goals

- `homr-web` on npm: give it a PDF or an image, get MusicXML back, as native homr would give for the same input.
- Runs entirely in the browser, in a worker, with models downloaded once and checked.
- Under 200 MB to download in all, models included (the user, 10 December: the limit is download size).
- Works in Chrome, Firefox and Safari on desktop and tablet, more slowly where WebGPU is missing. Phones are best effort: if reading fails there, for example because the tab runs out of memory, the page gets a clear error to show (the user, 10 December).
- A docs site on GitHub Pages with the API, the credits and a page that reads a file in the browser.
- The models on Hugging Face, put there by a GitHub Actions workflow, so the app can download them.

## Non-goals

- Title detection (homr's RapidOCR step, 32 MB). People type the song name.
- homr's training code, debug images, cache files and command line.
- Reading handwriting, or anything native homr can't read.
- PDF reading inside Counterpoint. That is the next project, using this library (screens D1 to D3 are already designed).

## Anti-goals

- Results that differ from native homr on the test pieces.
- The library contacting any server by itself. The page using it decides where models come from.
- The page freezing while music is read.
- Memory left behind after reading: the worker is ended with `terminate()`.

## Constraints

- **Licence:** AGPL-3.0 with homr's `LICENSE_EXCEPTION.md`, as already in the repository; the weights are CC BY-SA 4.0 (`LICENSE_WEIGHTS.md`). Each ported file says it is ported from homr, with the original file name. Pages using the library show the notices in `LICENSE_EXCEPTION.md`.
- **Pinned:** homr commit `a48efead7d740e536288f41edeeaaa7280d42273` (9 December 2026). Models by Hugging Face commit and SHA-256. Packages by exact version. GitHub actions by commit.
- **Same versions as Counterpoint** where shared: onnxruntime-web 1.31.1.
- **Security:** files are untrusted. PDF.js runs without `eval`, sizes and page counts are limited, and nothing in a file can make the library fetch anything.

## Approaches considered

### Where the models are kept (decided by the user, 10 December)

1. **Hugging Face, uploaded by a GitHub Actions workflow (chosen).** Browsers can download from Hugging Face, which Counterpoint already does for its audio models. The workflow records where each file came from.
2. Inside the Counterpoint site, copied at build time: no new account, but every deploy carries about 145 MB.
3. homr-web's GitHub Pages site: simple, but a soft limit of about 100 GB of downloads a month, about 700 first-time downloads.

homr's own release can't be used directly: browsers can't download GitHub release files from another site.

### Image operations (decided by the builder, accepted by the user)

1. **OpenCV.js (chosen).** homr uses about 40 OpenCV functions, including contours, ellipse fitting, `remap`, `HoughLinesP`, `Subdiv2D` and CLAHE. Using the same library keeps results the same. A few MB, inside the budget.
2. Rewriting each function in TypeScript: smaller, but a large source of subtle differences, and much more work.

### What is ported (decided by the builder, accepted by the user)

homr's `main` at the pinned commit, not release 0.7.1: newer reading models (617) and two steps 0.7.1 lacks, staff relations and number reading (triplet "3"s and the like). Download about 145 MB.

## Design

### The models

`models.json` in the repository lists each model: the homr release file, its SHA-256 from the release, the ONNX file inside it, and once uploaded, the Hugging Face commit, size and SHA-256 of the ONNX file.

| Model           | homr release file                       | Use                               |
| --------------- | --------------------------------------- | --------------------------------- |
| Segmentation    | `segnet_308-…zip` (fp32)                | finds staff lines, notes, symbols |
| Encoder         | `encoder_pytorch_model_617-…zip` (fp32) | reads one staff image             |
| Decoder         | `decoder_pytorch_model_617-…zip` (fp32) | writes the tokens for that staff  |
| Staff relations | `staff_relations_pdmx2-…zip`            | which staves belong together      |
| Staff pieces    | `staff_pieces_h1-…zip`                  | joins pieces of one staff         |
| Numbers         | `numbers_v1.zip`                        | reads tuplet and other numbers    |

The spike measured fp16 segmentation and fp32 encoder and decoder as the fastest mix in Chrome. Checked against native homr (10 December): onnxruntime-web computes the fp16 segmentation model in half precision, which overflows and loses most noteheads, while Python's onnxruntime converts it to full precision on the CPU. With the fp32 model both give the same class for every pixel, so homr-web uses fp32 for all three, as homr does without a GPU. Download about 175 MB.

**Upload workflow** (`.github/workflows/upload-models.yml`), started by hand: downloads each release file, stops unless its SHA-256 matches `models.json`, unzips, uploads the ONNX files and a model card to `hyperraccoon/homr-web` on Hugging Face with the `HF_TOKEN` repository secret, and prints the new Hugging Face commit and each file's size and SHA-256 for `models.json`. The model card names the licence (CC BY-SA 4.0), credits the homr contributors with a link to homr, and says the files are unchanged.

### The library

```ts
const reader = await createReader({
  loadModel: (model) => fetchAndCheck(model), // the page's own download and cache; the library never fetches
  onProgress: ({ step, done, total }) => {},
});
const { musicXml, pages, warnings } = await reader.read(file, { signal });
reader.close(); // ends the worker, freeing the models
```

- `MODELS` is exported from `models.json`: name, URL at the pinned Hugging Face commit, bytes and SHA-256. Counterpoint's existing `prepareModel` can take these as they are.
- `read` accepts an ordered list of pages: PDFs (`application/pdf`) and images (PNG, JPEG, WebP), as `Blob`s, so one photo per page works (the user, 10 December). PDFs are drawn page by page with PDF.js at the resolution homr uses (300 dpi). All pages are read as one piece, in order, as homr does with several files: each page carries on the time signature where the last ended, and the pages are joined into one MusicXML with homr's `relieur` step. Images are turned the right way up from their EXIF data before reading. Very large images are scaled down first, to keep memory in check.
- Everything runs in a module worker the library starts. Segmentation and the encoder use WebGPU where available, else WebAssembly; the decoder uses WebAssembly, as measured in the spike.
- `warnings` carries what the page might want to tell the person, such as no staves found or a page that looks too small or blurred to read well. Which signals to use is the builder's call, grounded in what homr computes.
- Errors are typed (`no-music`, `unreadable`, `too-large`, `model`), like Counterpoint's `EngineError`.

### The port

One TypeScript module per homr module, same names and the same order of steps, so a reader can compare them side by side. NumPy code becomes typed arrays with small helpers; OpenCV calls stay OpenCV.js calls. homr's MusicXML writer is ported as it is.

### Proving it matches

**"The same as homr" means the same music**, not the same bytes: the same parts, bars, notes, pitches, rhythms, ties, tuplets and symbols in the MusicXML (the builder's call). The reference is homr at the pinned commit, run in Python with the same model precisions the browser uses (all fp32), on the same page images the browser draws with PDF.js. Differences then come only from the port. Results on WebGPU and on WebAssembly must both match; if a piece differs on WebGPU, the release waits until the difference is understood.

- A test corpus of public-domain pieces, drawn as clean PDFs and as "scans" (`spike/make_samples.py` already does this), covering ties, triplets, accidentals, ledger lines, two voices on one staff, several pages and violin with piano.
- Real files from the user (10 December): a MuseScore songbook (7 pages), Rieding's Concerto in B minor, Op. 35, scanned (IMSLP 52908, 42 pages, public domain), and two Sibelius exports. The Rieding scan goes in the repository. The others' arrangers and licences are unknown, so they stay in a folder git ignores, and the tests read them only where it exists. Phone photos are still wanted; until some are added, the docs promise only prints, exports and scans.
- Native homr at the pinned commit records, for each piece, the inputs and outputs of each step and the final MusicXML (`spike/record.py` already records the model inputs and outputs).
- Unit tests in Node check each ported step against those recordings, using recorded model outputs so they don't need the models.
- Browser tests in Chrome (Playwright) read the whole corpus with the real models and compare the MusicXML with native homr's.

### Docs site

On GitHub Pages, published by GitHub Actions (actions pinned by commit) from `main`: how to install and use the library, the API, how to load and check the models, the licence and the credits for homr and the weights, and a page that reads a chosen file in the browser.

### Publishing

To npm from GitHub Actions when a version is tagged, with provenance, using npm's trusted publishing so no npm token is stored. The user sets up the package's trusted publisher on npmjs.com once.

## Left to the builder

- How NumPy helpers and OpenCV.js are wrapped, and which OpenCV.js build is used, within the size budget and pinned.
- The tool for the docs site.
- Which quality signals become warnings.
- The order of porting, as long as each step is checked against the recordings before the next.

## Order of work

1. Model upload workflow and `models.json` (needs the Hugging Face repository and the `HF_TOKEN` secret, both done by the user).
2. The test corpus and recordings from native homr.
3. The port, step by step: images and PDFs, segmentation, staff detection and dewarping, staff parsing with the transformer, staff relations and numbers, MusicXML.
4. The library API, worker and browser tests.
5. Docs site and publishing.

Then Counterpoint's PDF reading, as its own project.
