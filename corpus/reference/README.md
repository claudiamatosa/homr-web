# homr's reference answers

What homr itself reads from each test piece. homr-web must read the same music: the comparison is `test/sameMusic.ts`.

Made on 10 December 2026 with `node reference/runAll.ts`, and remade the same day with the versions below. The music was the same; only some layout positions in the MusicXML moved by a pixel.

`node reference/recordAll.ts` records what homr gives and returns at each step, in `.tmp/recordings`, for the tests of each step of the port.

Versions:

- homr at commit `a48efead7d740e536288f41edeeaaa7280d42273`, with the packages in `reference/requirements.txt` (onnxruntime 1.31.1 and opencv-python-headless 5.0.0.93, the same versions as onnxruntime-web and OpenCV.js in homr-web; numpy 2.5.5), Python 3.13.
- The models in `models.json`: segmentation fp16, encoder and decoder fp32, all on the CPU, as in the browser. No title detection.
- Pages drawn by `corpus/drawPages.ts` with PDF.js 6.5.438 in Chromium 159.0.8154.6 at 300 dpi.

Answers for the user's private pieces are made the same way but stay in `corpus/private`, out of git.

## How well homr reads the generated pieces

`node corpus/accuracy.ts` compares each answer with homr's reading. A chord counts as one note.

| Piece            | Clean PDF     | Scan | Notes |
| ---------------- | ------------- | ---- | ----- |
| ode-violin-piano | 0 differences | 0    | 159   |
| ties-accidentals | 3             | 3    | 52    |
| triplets         | 0             | 0    | 64    |
| two-pages        | 0             | 0    | 169   |
| two-voices       | 0             | 0    | 32    |

The three differences, in both versions: in bar 6 of "Ties and Accidentals", E7, D7 and C7, high above the staff on many ledger lines, are read as A6. These are homr's own mistakes, which homr-web must make too, not fix.
