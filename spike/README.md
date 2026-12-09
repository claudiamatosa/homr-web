# Feasibility test

A throwaway test, run on 9 December 2026, of whether homr can run in a browser. The scripts are kept because the recordings they make are useful for checking the port: the same inputs must give the same outputs.

## Result

homr can run in a browser within the 200 MB limit, at about 10 seconds of model time for each page.

### Size

homr 0.7.1 from PyPI downloads three models:

| Model | Size |
|---|---|
| Segmentation, `segnet_308` (fp16) | 28.7 MB |
| Transformer encoder, `encoder_pytorch_model_509` | 52.9 MB |
| Transformer decoder, `decoder_pytorch_model_509` | 47.4 MB |
| **Total** | **129 MB** |

Title detection would add 31.7 MB of RapidOCR models. It isn't needed, because people can type the song name. homr's `main` branch has newer models (`617`) and two small extra ones, `staff_relations` and `numbers_v1` (about 16 MB together). Check them before porting.

### Accuracy

The test music was "Ode to Joy" in D major for violin and piano, 16 bars, with dotted notes, eighths, a rest and three-note chords. `make_samples.py` draws it with Verovio as a clean PDF, then a "scan" of it that is greyer, blurred, smaller, noisy and turned 1.2°. Native homr read all four perfectly: the violin, and both piano staves, in every note, pitch and rhythm.

This music is easy. Before relying on it, test real scans and exports, with ties, triplets, accidentals, ledger lines and two voices on one staff.

### Speed in Chrome

Each model was given the exact inputs that native homr gave it (`record.py`), in onnxruntime-web 1.31.1, Chrome, Apple M-series GPU, with cross-origin isolation and 4 threads:

| Model | Native (CPU) | WebAssembly | WebGPU | Calls for one page |
|---|---|---|---|---|
| Segmentation | 0.49 s | 1.09 s | 0.16 s | 7 |
| Encoder | 0.22 s | 0.43 s | 0.06 s | 6 |
| Decoder, one step | 3.9 ms | 17 ms | 82 ms | 505 |

The fastest mix is segmentation and the encoder on WebGPU, and the decoder on WebAssembly: about 10 seconds of model work for a page with violin and piano. Native homr took 9.9 seconds in all, of which about 3 seconds was Python outside the models.

### Agreement with native homr

- Encoder: within 0.00001 on WebGPU and 0.000003 on WebAssembly.
- Decoder: the same token chosen at every step tested.
- Segmentation: the same class for 99.99% of pixels on WebGPU, and 100% on WebAssembly.

### What needs porting

About 10,400 lines of Python in `homr/`, mostly staff detection, dewarping, cleaning up the segmentation and writing MusicXML. It uses OpenCV and NumPy, so either the operations it needs are rewritten in TypeScript, or OpenCV.js is added (about 10 MB). PDFs need pdf.js in place of pypdfium2.

## Running it again

```sh
python -m venv ../venv && ../venv/bin/pip install "homr[cpu]==0.7.1" verovio resvg-py pillow
../venv/bin/homr --init
../venv/bin/python make_samples.py truth          # answers, PDFs and scans
../venv/bin/homr --no-title truth/violin-piano.pdf  # writes MusicXML next to the PDF, under the same name
../venv/bin/python compare.py answer.musicxml read.musicxml
../venv/bin/python record.py ../recorded truth/violin-piano.pdf
node web/serve.mjs &                               # needs a local port
CHANNEL=chrome PROVIDERS=webgpu,wasm node web/run.mjs
```

`homr` writes its MusicXML over a file with the same name, so keep the answers somewhere else. Playwright's own request routing doesn't reach the workers that onnxruntime-web starts for threads, so the page has to come from a real server.
