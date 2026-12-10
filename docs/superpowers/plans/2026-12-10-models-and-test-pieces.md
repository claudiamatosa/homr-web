# Models and test pieces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The models on Hugging Face, put there by a GitHub Actions workflow, and a set of test pieces with homr's own answers, ready for the port to be checked against.

**Architecture:** `models.json` lists each model. A Node script downloads homr's release files, checks them and unzips them; a workflow started by hand runs it and uploads the result with a model card. The test pieces are MusicXML drawn as PDFs and "scans", plus real files; PDF.js in Chrome draws their pages, and homr at the pinned commit reads those page images to make the reference answers.

**Tech Stack:** Node 24.18.1, TypeScript 7.0.2, Vitest 5.1.2, Biome 2.6.10, fflate 0.8.4, Playwright 1.65.2, pdfjs-dist (exact version current on the day), Python with uv, homr at `a48efead7d740e536288f41edeeaaa7280d42273`, Verovio, huggingface_hub (exact version current on the day).

**Spec:** `docs/superpowers/specs/2026-12-10-homr-web-port-design.md`

This is the first of several plans. The port, the library and its interface, and the docs site with publishing each get their own plan. They are written once this one's recordings exist, because the port is checked against them.

## Global Constraints

- AGPL-3.0 with homr's `LICENSE_EXCEPTION.md`; weights CC BY-SA 4.0. The model card credits the homr contributors, links to https://github.com/liebharc/homr, names CC BY-SA 4.0 and says the files are unchanged.
- Pinned: homr commit `a48efead7d740e536288f41edeeaaa7280d42273`; packages by exact version; GitHub actions by commit (as in Counterpoint: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1`, `actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0`); Python packages by exact version and hash.
- Hugging Face repository: `hyperraccoon/homr-web`. Token: the `HF_TOKEN` repository secret.
- Models (homr release `onnx_checkpoints`), with the SHA-256 GitHub lists for each release file:
  - `segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f_fp16.zip`: `8d05a37fe76829673bc9def0a7caf168e5860aa4d1a8f7ac1b6123aa69fe3d82`
  - `encoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497.zip`: `788a5a12836a4ec650ce1003f804ca9bcedfef748a2731bae403fd7be950cf89`
  - `decoder_pytorch_model_617-b37c78a93962ecd3b4d64c17c1e4e9452e695497.zip`: `92de68e9e5c83164e23c65b8e07f6ace3cc8df86eac26635bceeed7e6a33c978`
  - `staff_relations_pdmx2-cc40992a36690003f7ed2bebe197016f19242fa6.zip`: `d661c4c5b01d59e5a7a62d5d2f6e85ca59f511f752803fccbb71ec1fdc637034`
  - `staff_pieces_h1-165e413e0edb2d8d2486e2bface8f345e6641ec9.zip`: `fab3364f98cb161ca7bbbd4ad71f0770b038b92a319a9fdd4604c3c745e34eb3`
  - `numbers_v1.zip`: `9e110413494360be33db1653a403df90085f2cf3e73e6b34cfa7519fdd027473`
- Reference answers come from homr run on the CPU with fp16 segmentation and fp32 encoder and decoder, without title detection, on page images drawn by PDF.js at 300 dpi.
- The user's files other than the Rieding scan never enter git.
- Writing for the user and in docs: plain English, no possessives or human verbs for things.

## Review Focus

1. A release file that changed upstream since its fingerprint was recorded: the workflow must stop before uploading anything.
2. A zip that holds extra files, folders, or a name with `../`: only the expected `.onnx` file is written, and only inside the output folder.
3. The workflow started without `HF_TOKEN` set: it fails at the start with a message naming the secret, not halfway through.
4. PDF.js drawing pages differently on another machine: pages are drawn in Playwright's pinned Chromium only, and the tool says so if run elsewhere.
5. The private folder missing (CI, other contributors): everything still runs, skipping those pieces with a line saying so.

---

### Task 1: Repository setup, model list and the preparing script

**Files:**

- Create: `package.json`, `package-lock.json`, `.nvmrc` (`24.18.1`), `tsconfig.json`, `biome.json`, `.gitignore`
- Create: `models.json`
- Create: `scripts/prepareModels.ts`
- Test: `scripts/prepareModels.test.ts`

**Interfaces:**

- Produces:
  - `models.json`: `{ "homrCommit": string, "release": "https://github.com/liebharc/homr/releases/download/onnx_checkpoints/", "huggingFace": { "repository": "hyperraccoon/homr-web", "commit": string | null }, "models": ModelEntry[] }`, with `ModelEntry = { name: 'segmentation' | 'encoder' | 'decoder' | 'staffRelations' | 'staffPieces' | 'numbers'; release: string; releaseSha256: string; onnx: string; bytes: number | null; sha256: string | null }`.
  - `prepareModels(manifest, { fetchFile: (url: string) => Promise<Uint8Array>; outDir: string }): Promise<{ name: string; onnx: string; bytes: number; sha256: string }[]>`
  - CLI: `node scripts/prepareModels.ts <outDir>` writes the ONNX files and `<outDir>/prepared.json` (the returned list).

- [ ] **Step 1: Set up the package.** `"type": "module"`, `"private": true` for now, `"license": "AGPL-3.0-only"`. Exact devDependencies: `typescript` 7.0.2, `vitest` 5.1.2, `@biomejs/biome` 2.6.10, `fflate` 0.8.4, `@types/node` matching Node 24. Scripts: `format`, `lint`, `typecheck`, `test`, as in Counterpoint. `.gitignore`: `node_modules`, `.tmp`, `models/`, `corpus/private/`, `corpus/pages/`. Node runs `.ts` files directly (type stripping).

- [ ] **Step 2: Write `models.json`** with the six models from Global Constraints. `onnx` is the file name inside each zip: list each zip's contents once (download it into `.tmp`) and record the `.onnx` name. `bytes`, `sha256` and `huggingFace.commit` stay `null` until Task 2's run.

- [ ] **Step 3: Write the failing tests** in `scripts/prepareModels.test.ts`, building zips in memory with fflate and passing a fake `fetchFile`:
  - `writes the model inside each release file, with its size and fingerprint`: a zip holding `model.onnx` with bytes `[1, 2, 3]` → `outDir/model.onnx` holds them; the result has `bytes: 3` and the SHA-256 of those bytes.
  - `stops before writing anything when a release file has changed`: the second entry's zip doesn't match `releaseSha256` → rejects with a message naming that release file; `outDir` holds no files.
  - `writes only the expected model`: a zip with `model.onnx`, `../evil.onnx` and `notes/readme.txt` → only `outDir/model.onnx` exists.
  - `refuses a release file without the expected model`: rejects, naming the missing `.onnx`.
  - `fetches from homr's release`: `fetchFile` is called with `release + entry.release`.

- [ ] **Step 4: Run them.** `npx vitest run scripts/prepareModels.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 5: Implement `prepareModels`.** Download and check every release file first, then write; SHA-256 with `node:crypto`; unzip with fflate, taking only the entry whose name equals `entry.onnx`. The CLI's `fetchFile` uses `fetch` and fails on non-2xx statuses.

- [ ] **Step 6: Run the tests.** Expected: PASS. Then `npm run format && npm run lint && npm run typecheck && npm test`, all exit 0.

- [ ] **Step 7: Commit:** "Prepare homr's models for upload".

### Task 2: The upload workflow and the model card

**Files:**

- Create: `scripts/modelCard.ts`
- Test: `scripts/modelCard.test.ts`
- Create: `scripts/upload/requirements.txt` (huggingface_hub, exact version with hashes)
- Create: `scripts/upload/upload.py`
- Create: `.github/workflows/upload-models.yml`
- Modify: `models.json` (after the run)

**Interfaces:**

- Consumes: `prepareModels` CLI and `prepared.json` from Task 1.
- Produces: `modelCard(manifest, prepared): string`, the Hugging Face `README.md`; after the run, `models.json` with `huggingFace.commit`, `bytes` and `sha256` filled in, which later plans export as `MODELS`.

- [ ] **Step 1: Write the failing tests** in `scripts/modelCard.test.ts`:
  - `names the licence for Hugging Face`: the card starts with front matter containing `license: cc-by-sa-4.0`.
  - `credits homr`: contains `homr contributors` and `https://github.com/liebharc/homr`, and the homr commit.
  - `says the files are unchanged, with their fingerprints`: contains "unchanged" and, for each prepared model, its file name, size and SHA-256.

- [ ] **Step 2: Run them.** Expected: FAIL. **Step 3:** implement `modelCard`; the CLI `node scripts/modelCard.ts <outDir>` writes `<outDir>/README.md`. **Step 4:** run them. Expected: PASS.

- [ ] **Step 5: Write `upload.py`**: reads `HF_TOKEN` and exits with "The HF_TOKEN repository secret is missing" if empty; `HfApi().upload_folder(repo_id="hyperraccoon/homr-web", repo_type="model", folder_path=<outDir>, allow_patterns=["*.onnx", "README.md"], commit_message=…)`; prints the commit id. `requirements.txt` is compiled with hashes (`uv pip compile --generate-hashes`), so pip installs only what was checked.

- [ ] **Step 6: Write the workflow.** `on: workflow_dispatch` only; `permissions: contents: read`; one job. Steps, actions pinned by commit (find `actions/setup-python`'s current release commit with `gh api`):
  1. Check `HF_TOKEN` is set, first.
  2. Checkout without persisted credentials; setup-node from `.nvmrc`; `npm ci`.
  3. `node scripts/prepareModels.ts models` then `node scripts/modelCard.ts models`.
  4. setup-python; `pip install --require-hashes -r scripts/upload/requirements.txt`; `python scripts/upload/upload.py models`.
  5. Write the commit id and `prepared.json` as a table to `$GITHUB_STEP_SUMMARY`, for `models.json`.

- [ ] **Step 7: Check the workflow locally** as far as it goes without the token: run steps 3 into `.tmp/models` and read the card. Expected: six ONNX files, about 145 MB together, and a card with all six fingerprints.

- [ ] **Step 8: Commit:** "Upload the models to Hugging Face from GitHub". Push `main` to GitHub after asking the user. Ask them to run "Upload models" from the Actions tab.

- [ ] **Step 9: Record the upload.** From the run summary, fill in `huggingFace.commit`, `bytes` and `sha256` in `models.json`. Check that a page can download one: `curl -sI -H "Origin: https://example.org" https://huggingface.co/hyperraccoon/homr-web/resolve/<commit>/<onnx>` shows `access-control-allow-origin`, and its downloaded SHA-256 matches. Commit: "Record the uploaded models".

### Task 3: The test pieces

**Files:**

- Create: `corpus/make_pieces.py` (from `spike/make_samples.py`), `corpus/requirements.txt` (verovio, resvg-py, pillow, pypdf; exact versions with hashes)
- Create: `corpus/pieces/<piece>/answer.musicxml`, `score.pdf`, `scan.pdf` for each generated piece
- Create: `corpus/real/rieding-op35/score.pdf` (first 3 pages of IMSLP 52908), `corpus/real/rieding-op35/SOURCE.md`
- Create: `corpus/private/README.md` is not committed; `corpus/README.md` is.
- Create: `corpus/drawPages.ts`, `corpus/pieces.ts`
- Test: `corpus/pieces.test.ts`

**Interfaces:**

- Produces:
  - `listPieces(root = 'corpus'): Piece[]`, with `Piece = { name: string; kind: 'generated' | 'real' | 'private'; files: string[] /* PDFs or images, in page order */; answer?: string /* answer.musicxml, generated pieces only */ }`. Private pieces are listed only if `corpus/private` exists, each subfolder one piece.
  - `node corpus/drawPages.ts` draws every page of every piece with PDF.js in Playwright's Chromium at 300 dpi into `corpus/pages/<piece>/<variant>/NNN.png` (`variant` is `score` or `scan` for generated pieces, `pages` otherwise; images are copied).

- [ ] **Step 1: Write the generated pieces** in `make_pieces.py`, all original or traditional melodies, each an answer MusicXML, a clean PDF and a scan PDF (the spike's greyer, blurred, noisy, turned 1.2° version, as an image PDF):
  - `ode-violin-piano`: the spike's piece, violin and piano.
  - `ties-accidentals`: violin, ties across bar lines, sharps, flats and naturals inside bars, ledger lines from G3 to E7.
  - `triplets`: violin, eighth-note triplets and a quarter-note triplet, in 3/4 and 6/8.
  - `two-voices`: violin with double stops and a passage in two voices on one staff.
  - `two-pages`: violin, 48 bars, long enough for two pages, with a time change from 4/4 to 3/4 on page 2.

- [ ] **Step 2: Add the real piece.** Take pages 1 to 3 of the user's `IMSLP52908-Concierto-en-Si-menor-Rieding.pdf` (in Counterpoint's `.tmp/sheet-music`) with pypdf. Check its IMSLP page says public domain, and write `SOURCE.md` with the IMSLP number, the edition and the licence as IMSLP states it. Copy the user's other three files into `corpus/private/<name>/`.

- [ ] **Step 3: Write the failing tests** in `corpus/pieces.test.ts`:
  - `lists every generated piece with its answer and both PDFs`: five generated pieces, each with `answer` set.
  - `lists the real piece`: `rieding-op35`, kind `real`, no answer.
  - `skips private pieces when their folder is missing`: with a temporary root without `private`, no private pieces and no error.
  - `keeps pages in order`: a private folder with `page-10.png`, `page-2.png` and `page-1.png` lists them 1, 2, 10.

- [ ] **Step 4: Run them.** Expected: FAIL. **Step 5:** implement `listPieces`. **Step 6:** run them. Expected: PASS.

- [ ] **Step 7: Write `drawPages.ts`.** Add `@playwright/test` 1.65.2 and `pdfjs-dist` (exact) as devDependencies. It serves `pdfjs-dist` and each PDF to a blank page in Playwright's Chromium, draws each page at a scale of 300 / 72 with `isEvalSupported: false`, and saves the canvas as PNG. It prints the Chromium version it used, and refuses to run with any other browser.

- [ ] **Step 8: Run it.** `node corpus/drawPages.ts`. Expected: PNGs for every page, each A4 page about 2480 × 3508 pixels; the Rieding pages roughly the size of their scan.

- [ ] **Step 9: Commit:** "Add the test pieces" (the PDFs, answers, scripts and tests; not `corpus/pages` or `corpus/private`).

### Task 4: homr's reference answers, and comparing music

**Files:**

- Create: `reference/requirements.txt` (homr from git at the pinned commit, with its dependencies, exact and hashed), `reference/run_homr.py`
- Create: `corpus/reference/<piece>/<variant>.musicxml`, `corpus/reference/README.md`
- Create: `test/sameMusic.ts`
- Test: `test/sameMusic.test.ts`

**Interfaces:**

- Consumes: `corpus/pages` from Task 3.
- Produces:
  - `reference/run_homr.py <pages folder> <out.musicxml>`: homr's answer for one piece, its pages read in order as one piece.
  - `musicOf(xml: string): Music` and `differences(expected: Music, actual: Music): string[]` in `test/sameMusic.ts`. `Music` holds, per part and bar: time and key changes, clef, and each note or rest with pitch (step, alter, octave), duration as a fraction of a whole note, tie start and stop, tuplet ratio, chord membership, grace and voice. Each difference reads like `part 1, bar 12, note 3: expected F♯5 quarter, found F5 quarter`.

- [ ] **Step 1: Write the failing tests** in `test/sameMusic.test.ts`:
  - `finds no differences in the same music written differently`: the same bar with `divisions` 1 and 960, attributes in another order, and different layout → `[]`.
  - `names a wrong pitch by part, bar and note`: one changed `<step>` → one difference with `part 1, bar 1, note 2`.
  - `notices rhythm, ties, tuplets and missing bars`: each change gives one difference.
  - `ignores layout and credits`: changes to `<print>`, `<credit>`, `<defaults>` and stem directions → `[]`.

- [ ] **Step 2: Run them.** Expected: FAIL. **Step 3:** implement with a DOM parser (add `linkedom`, exact, as a devDependency, for Node). **Step 4:** run them. Expected: PASS.

- [ ] **Step 5: Write `run_homr.py`.** Install into `.tmp/venv` with uv (`UV_CACHE_DIR` inside `.tmp` where a sandbox requires it). Before calling homr's `run_homr`, it makes `coreml_available`, `cuda_available` and `rocm_available` return `False`, and passes `segnet_use_gpu=True`, `transformer_use_gpu=False`, so segmentation runs the fp16 model on the CPU and the transformer the fp32 models, as in the browser. No title detection, no debug, no cache. It copies the pages into a temporary folder first, because homr writes next to its input.

- [ ] **Step 6: Make the references.** For every piece and variant, `python reference/run_homr.py corpus/pages/<piece>/<variant> corpus/reference/<piece>/<variant>.musicxml`. Expected: one MusicXML each; private pieces' references go in `corpus/private/<name>/reference/`, not in git.

- [ ] **Step 7: Record how well homr reads the generated pieces.** A small script, `corpus/accuracy.ts`, prints `differences(answer, reference)` per generated piece and variant. Write the counts into `corpus/reference/README.md`, with homr's commit, the models, and the date. These are homr's own mistakes: the port must make the same ones, not fix them.

- [ ] **Step 8:** `npm run format && npm run lint && npm run typecheck && npm test`, all exit 0. **Commit:** "Record homr's answers for the test pieces".
