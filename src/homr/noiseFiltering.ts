// Ported from homr (https://github.com/liebharc/homr), homr/noise_filtering.py, AGPL-3.0 with homr's exception.
// Blanks parts of the page whose staff mask is noisy, such as the texture of a photo's background.
import * as constants from './constants.ts';
import { cv, mat, matFromArray, withMats } from './cv.ts';
import { type Image, toMat } from './image.ts';
import { InputPredictions } from './model.ts';
import { floorDiv } from './python.ts';

const KERNEL = [1, -2, 1, -2, 4, -2, 1, -2, 1];

/** The mean absolute response of a 3 × 3 filter, as homr's estimate_noise. */
function estimateNoise(tile: Image): number {
  return withMats((keep) => {
    const out = keep(mat());
    const kernel = keep(matFromArray(3, 3, cv().CV_64F, KERNEL));
    cv().filter2D(keep(toMat(tile)), out, cv().CV_64F, kernel, new (cv().Point)(-1, -1), 0, cv().BORDER_DEFAULT);
    let sum = 0;
    for (const v of out.data64F as Float64Array) sum += Math.abs(v);
    return sum / (tile.height * tile.width);
  });
}

function tileOf(image: Image, x1: number, y1: number, x2: number, y2: number): Image {
  const [x0, xe, y0, ye] = [x1, Math.min(x2, image.width), y1, Math.min(y2, image.height)];
  const width = xe - x0;
  const data = new Uint8Array(width * (ye - y0));
  for (let y = y0; y < ye; y++)
    data.set(image.data.subarray(y * image.width + x0, y * image.width + xe), (y - y0) * width);
  return { width, height: ye - y0, channels: 1, data };
}

/** NumPy's assignment of a float into a uint8 array: the integer part, kept in 0..255. */
const toUint8 = (value: number) => Math.min(255, Math.max(0, Math.trunc(value)));

function createNoiseGrid(gray: Image): Uint8Array | null {
  const [height, width] = [gray.height, gray.width];
  const [m, n] = [floorDiv(height, 20), floorDiv(width, 20)];
  const rows = Math.ceil(height / m);
  const columns = Math.ceil(width / n);
  const grid = new Uint8Array(rows * columns);
  for (let i = 0, y1 = 0; y1 < height; i++, y1 += m)
    for (let j = 0, x1 = 0; x1 < width; j++, x1 += n)
      grid[i * columns + j] = toUint8(estimateNoise(tileOf(gray, x1, y1, x1 + n, y1 + m)));

  const mask = new Uint8Array(height * width);
  let filtered = 0;
  let total = 0;
  const limit = constants.imageNoiseLimit;
  for (let i = 0, y1 = 0; y1 < height; i++, y1 += m)
    for (let j = 0, x1 = 0; x1 < width; j++, x1 += n) {
      const noise = grid[i * columns + j];
      const neighbours = [];
      if (i > 0) neighbours.push(grid[(i - 1) * columns + j]);
      if (j > 0) neighbours.push(grid[i * columns + j - 1]);
      if (i < rows - 1) neighbours.push(grid[(i + 1) * columns + j]);
      if (j < columns - 1) neighbours.push(grid[i * columns + j + 1]);
      if (noise > limit && neighbours.some((v) => v > limit)) filtered++;
      else
        for (let y = y1; y < Math.min(y1 + m, height); y++)
          mask.fill(255, y * width + x1, y * width + Math.min(x1 + n, width));
      total++;
    }
  if (filtered / total > 0.5) return null;
  return filtered > 0 ? mask : null;
}

/** cv2.bitwise_and(image, image, mask=mask): the image where the mask is set, black elsewhere. */
function applyMask(image: Image, mask: Uint8Array): Image {
  const c = image.channels;
  const data = new Uint8Array(image.data.length);
  for (let p = 0; p < mask.length; p++)
    if (mask[p]) for (let k = 0; k < c; k++) data[p * c + k] = image.data[p * c + k];
  return { ...image, data };
}

export function filterPredictions(prediction: InputPredictions): InputPredictions {
  const staff255 = { ...prediction.staff, data: prediction.staff.data.map((v) => (v * 255) & 0xff) };
  const mask = createNoiseGrid(staff255);
  if (mask === null) return prediction;
  return new InputPredictions(
    applyMask(prediction.original, mask),
    applyMask(prediction.preprocessed, mask),
    applyMask(prediction.notehead, mask),
    applyMask(prediction.symbols, mask),
    applyMask(prediction.staff, mask),
    applyMask(prediction.clefsKeys, mask),
    applyMask(prediction.stemsRest, mask),
  );
}
