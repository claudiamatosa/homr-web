// Ported from homr (https://github.com/liebharc/homr), homr/autocrop.py, AGPL-3.0 with homr's exception.
// Finds the paper of a photo and crops to it. NumPy computes the colour checks in single precision; Math.fround
// keeps every step the same here.
import { cv, mat, matFromArray, matVector, withMats } from './cv.ts';
import { type Image, toMat } from './image.ts';
import { floorDiv } from './python.ts';

/** Light and shadows change the brightness of paper but hardly its colour. */
const MAX_CHROMATICITY_DIFFERENCE = Math.fround(0.07);
const f = Math.fround;

/** Colour without brightness: each channel divided by the sum, in single precision, as NumPy computes it. */
function chromaticity(b: number, g: number, r: number): [number, number, number] {
  const [x, y, z] = [f(b + 1), f(g + 1), f(r + 1)];
  const sum = f(f(x + y) + z);
  return [f(x / sum), f(y / sum), f(z / sum)];
}

/** NumPy's median of single-precision values. */
function median32(values: Float32Array): number {
  const sorted = values.slice().sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : f(f(sorted[middle - 1] + sorted[middle]) / 2);
}

/** NumPy's median of 8-bit values, in double precision. */
function median8(values: Uint8Array): number {
  const sorted = values.slice().sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Pixels as (n, 3) BGR values. */
type Pixels = Uint8Array;

function medianChromaticity(pixels: Pixels): [number, number, number] {
  const n = pixels.length / 3;
  const channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const c = chromaticity(pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]);
    channels[0][i] = c[0];
    channels[1][i] = c[1];
    channels[2][i] = c[2];
  }
  return [median32(channels[0]), median32(channels[1]), median32(channels[2])];
}

function isPaper(pixels: Pixels, paper: [number, number, number]): boolean {
  if (pixels.length === 0) return true;
  const c = medianChromaticity(pixels);
  const difference = f(
    f(f(Math.abs(f(c[0] - paper[0]))) + f(Math.abs(f(c[1] - paper[1])))) + f(Math.abs(f(c[2] - paper[2]))),
  );
  return difference <= MAX_CHROMATICITY_DIFFERENCE;
}

/** The pixels of image[top:bottom, left:right], row by row. */
function region(image: Image, left: number, top: number, right: number, bottom: number): Pixels {
  const [x0, x1] = [Math.max(0, left), Math.min(image.width, right)];
  const [y0, y1] = [Math.max(0, top), Math.min(image.height, bottom)];
  if (x1 <= x0 || y1 <= y0) return new Uint8Array(0);
  const out = new Uint8Array((x1 - x0) * (y1 - y0) * 3);
  let at = 0;
  for (let y = y0; y < y1; y++) {
    out.set(image.data.subarray((y * image.width + x0) * 3, (y * image.width + x1) * 3), at);
    at += (x1 - x0) * 3;
  }
  return out;
}

/** Extends the box to the image border on each side where the strip beside it is paper. */
function keepSidesWithPaper(image: Image, [x, y, w, h]: number[], paper: [number, number, number]): number[] {
  const left = isPaper(region(image, 0, y, x, y + h), paper) ? 0 : x;
  const right = isPaper(region(image, x + w, y, image.width, y + h), paper) ? image.width : x + w;
  const top = isPaper(region(image, x, 0, x + w, y), paper) ? 0 : y;
  const bottom = isPaper(region(image, x, y + h, x + w, image.height), paper) ? image.height : y + h;
  return [left, top, right - left, bottom - top];
}

/** Fills what is beside the sheet, such as the corners of a desk, with the colour of the paper. */
function removeSurroundings(crop: Image, sheet: Int32Array, paper: Pixels): Image {
  return withMats((keep) => {
    const { width, height } = crop;
    const besideSheet = keep(mat(height, width, cv().CV_8UC1, [1, 0, 0, 0]));
    const contour = keep(matFromArray(sheet.length / 2, 1, cv().CV_32SC2, sheet));
    const hull = keep(mat());
    cv().convexHull(contour, hull, false, true);
    const hulls = keep(matVector());
    hulls.push_back(hull);
    cv().fillPoly(besideSheet, hulls, new (cv().Scalar)(0), cv().LINE_8, 0, new (cv().Point)(0, 0));

    const paperColor = [0, 1, 2].map((c) => median8(paper.filter((_, i) => i % 3 === c)));
    const paperChromaticity = medianChromaticity(paper);

    // Single pixels are too noisy to compare their colour.
    const smooth = keep(mat());
    cv().blur(keep(toMat(crop)), smooth, new (cv().Size)(7, 7), new (cv().Point)(-1, -1), cv().BORDER_DEFAULT);
    const s = smooth.data as Uint8Array;
    const paperMean = (paperColor[0] + paperColor[1] + paperColor[2]) / 3;
    const background = keep(mat(height, width, cv().CV_8UC1, [0, 0, 0, 0]));
    const beside = besideSheet.data as Uint8Array;
    for (let i = 0; i < width * height; i++) {
      const [b, g, r] = [s[i * 3], s[i * 3 + 1], s[i * 3 + 2]];
      const c = chromaticity(b, g, r);
      const difference = f(
        f(f(Math.abs(f(c[0] - paperChromaticity[0]))) + f(Math.abs(f(c[1] - paperChromaticity[1])))) +
          f(Math.abs(f(c[2] - paperChromaticity[2]))),
      );
      // The colour of dark pixels is noise: ink in a shadow must stay.
      const bright = (b + g + r) / 3 > 0.25 * paperMean;
      background.data[i] = beside[i] & (bright ? 1 : 0) & (difference > MAX_CHROMATICITY_DIFFERENCE ? 1 : 0);
    }
    // Also the pixels at the edge of the paper, which mix paper and background.
    const dilated = keep(mat());
    const kernel = keep(mat(5, 5, cv().CV_8UC1, [1, 0, 0, 0]));
    cv().dilate(
      background,
      dilated,
      kernel,
      new (cv().Point)(-1, -1),
      1,
      cv().BORDER_CONSTANT,
      cv().morphologyDefaultBorderValue(),
    );
    const data = crop.data.slice();
    const fill = paperColor.map((v) => Math.trunc(v));
    for (let i = 0; i < width * height; i++) if ((dilated.data[i] & beside[i]) > 0) data.set(fill, i * 3);
    return { ...crop, data };
  });
}

/** Crops to the paper, and returns the top left corner of the crop in the image. */
export function autocropWithOffset(image: Image): { image: Image; topLeft: [number, number] } {
  return withMats((keep) => {
    const img = keep(toMat(image));
    const gray = keep(mat());
    cv().cvtColor(img, gray, cv().COLOR_BGR2GRAY);
    // The most common value of the first channel, as calcHist and argmax find it.
    const histogram = new Array(256).fill(0);
    for (let i = 0; i < image.data.length; i += 3) histogram[image.data[i]]++;
    const dominant = histogram.indexOf(Math.max(...histogram));

    const thresh = keep(mat());
    cv().threshold(gray, thresh, dominant - 30, 255, cv().THRESH_BINARY);
    const anchor = new (cv().Point)(-1, -1);
    const border = cv().morphologyDefaultBorderValue();
    const closed = keep(mat());
    cv().morphologyEx(
      thresh,
      closed,
      cv().MORPH_CLOSE,
      keep(mat(7, 7, cv().CV_8UC1, [1, 0, 0, 0])),
      anchor,
      1,
      cv().BORDER_CONSTANT,
      border,
    );
    const eroded = keep(mat());
    cv().morphologyEx(
      closed,
      eroded,
      cv().MORPH_ERODE,
      keep(mat(9, 9, cv().CV_8UC1, [1, 0, 0, 0])),
      anchor,
      1,
      cv().BORDER_CONSTANT,
      border,
    );

    const contours = keep(matVector());
    cv().findContours(eroded, contours, keep(mat()), cv().RETR_EXTERNAL, cv().CHAIN_APPROX_SIMPLE);
    let biggest = -1;
    let biggestArea = 0;
    for (let i = 0; i < contours.size(); i++) {
      const contour = keep(contours.get(i));
      const area = cv().contourArea(contour, false);
      if (area > biggestArea) {
        biggestArea = area;
        biggest = i;
      }
    }
    const unchanged = { image, topLeft: [0, 0] as [number, number] };
    if (biggest < 0) return unchanged;
    const contour = keep(contours.get(biggest));
    const bounds = cv().boundingRect(contour);
    const { x, y, width: w, height: h } = bounds;
    // Without a large contour, the picture is taken to have no page borders.
    if (w < image.width * 0.25 || h < image.height * 0.25) return unchanged;

    // A sample of the paper is enough to know its colour.
    const t = thresh.data as Uint8Array;
    const sample: number[] = [];
    let count = 0;
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++)
        if (t[yy * image.width + xx] > 0 && count++ % 10 === 0) {
          const at = (yy * image.width + xx) * 3;
          sample.push(image.data[at], image.data[at + 1], image.data[at + 2]);
        }
    if (sample.length === 0) return unchanged;
    const paper = Uint8Array.from(sample);
    const paperChromaticity = medianChromaticity(paper);

    // The contour was eroded: a margin keeps staffs at the edge of the paper.
    const margin = Math.max(5, floorDiv(Math.max(image.width, image.height), 100));
    const [x0, y0] = [Math.max(0, x - margin), Math.max(0, y - margin)];
    const [x1, y1] = [Math.min(image.width, x + w + margin), Math.min(image.height, y + h + margin)];
    const [cx, cy, cw, ch] = keepSidesWithPaper(image, [x0, y0, x1 - x0, y1 - y0], paperChromaticity);
    if (cx === 0 && cy === 0 && cw === image.width && ch === image.height) return unchanged;
    const cropped: Image = { width: cw, height: ch, channels: 3, data: region(image, cx, cy, cx + cw, cy + ch) };
    const sheet = Int32Array.from(contour.data32S as Int32Array, (v, i) => v - (i % 2 === 0 ? cx : cy));
    return { image: removeSurroundings(cropped, sheet, paper), topLeft: [cx, cy] };
  });
}
