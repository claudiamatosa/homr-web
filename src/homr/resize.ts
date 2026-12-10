// Ported from homr (https://github.com/liebharc/homr), homr/resize.py, AGPL-3.0 with homr's exception.
// homr resizes with Pillow's Image.resize, whose default for colour images is bicubic resampling. resample() below
// ports Pillow 13.0.0's src/libImaging/Resample.c for 8-bit images (MIT-CMU licence, Pillow contributors), so that
// every pixel comes out the same.
import type { Image } from './image.ts';
import { pyRound } from './python.ts';

export function calcTargetImageSize(width: number, height: number): [number, number] {
  const targetWidth = 1920;
  if (width === targetWidth) return [width, height];
  return [targetWidth, pyRound(height * (targetWidth / width))];
}

export function resizeImage(image: Image): Image {
  const [width, height] = calcTargetImageSize(image.width, image.height);
  if (width === image.width && height === image.height) return image;
  return resample(image, width, height);
}

const PRECISION_BITS = 32 - 8 - 2;
const SUPPORT = 2;

function bicubic(x: number): number {
  const a = -0.5;
  if (x < 0) x = -x;
  if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
  if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
  return 0;
}

const clip8 = (value: number) => Math.max(0, Math.min(255, Math.floor(value / (1 << PRECISION_BITS))));

/** For each output position: the first input used, how many, and their weights in fixed point. */
function coefficients(inSize: number, outSize: number) {
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);
  const support = SUPPORT * filterScale;
  const ksize = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const kk = new Int32Array(outSize * ksize);
  const k = new Float64Array(ksize);
  const inverse = 1 / filterScale;
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    let ww = 0;
    const xmin = Math.max(0, Math.trunc(center - support + 0.5));
    const xmax = Math.min(inSize, Math.trunc(center + support + 0.5)) - xmin;
    for (let x = 0; x < xmax; x++) {
      k[x] = bicubic((x + xmin - center + 0.5) * inverse);
      ww += k[x];
    }
    for (let x = 0; x < ksize; x++) {
      const w = x < xmax && ww !== 0 ? k[x] / ww : x < xmax ? k[x] : 0;
      kk[xx * ksize + x] = Math.trunc(w < 0 ? -0.5 + w * (1 << PRECISION_BITS) : 0.5 + w * (1 << PRECISION_BITS));
    }
    bounds[xx * 2] = xmin;
    bounds[xx * 2 + 1] = xmax;
  }
  return { ksize, bounds, kk };
}

function horizontal(
  image: Image,
  width: number,
  rowFrom: number,
  rows: number,
  c: ReturnType<typeof coefficients>,
): Image {
  const ch = image.channels;
  const data = new Uint8Array(width * rows * ch);
  for (let yy = 0; yy < rows; yy++) {
    const lineIn = (yy + rowFrom) * image.width * ch;
    for (let xx = 0; xx < width; xx++) {
      const xmin = c.bounds[xx * 2];
      const xmax = c.bounds[xx * 2 + 1];
      for (let channel = 0; channel < ch; channel++) {
        let ss = 1 << (PRECISION_BITS - 1);
        for (let x = 0; x < xmax; x++) ss += image.data[lineIn + (x + xmin) * ch + channel] * c.kk[xx * c.ksize + x];
        data[(yy * width + xx) * ch + channel] = clip8(ss);
      }
    }
  }
  return { width, height: rows, channels: ch, data };
}

function vertical(image: Image, height: number, c: ReturnType<typeof coefficients>, shift = 0): Image {
  const ch = image.channels;
  const rowSize = image.width * ch;
  const data = new Uint8Array(rowSize * height);
  for (let yy = 0; yy < height; yy++) {
    const ymin = c.bounds[yy * 2] - shift;
    const ymax = c.bounds[yy * 2 + 1];
    for (let i = 0; i < rowSize; i++) {
      let ss = 1 << (PRECISION_BITS - 1);
      for (let y = 0; y < ymax; y++) ss += image.data[(y + ymin) * rowSize + i] * c.kk[yy * c.ksize + y];
      data[yy * rowSize + i] = clip8(ss);
    }
  }
  return { width: image.width, height, channels: ch, data };
}

/** Pillow's ImagingResample with the bicubic filter and the whole image as the box. */
export function resample(image: Image, width: number, height: number): Image {
  const needHorizontal = width !== image.width;
  const needVertical = height !== image.height;
  // Pillow runs the vertical pass first when the height shrinks more than twice as much as the width.
  const horizontalFirst = !(image.height - height > 0 && image.height - height > (image.width - width) * 2);
  const vert = needVertical || (needHorizontal && horizontalFirst) ? coefficients(image.height, height) : undefined;
  const horiz = needHorizontal ? coefficients(image.width, width) : undefined;
  if (horiz && horizontalFirst) {
    // Only the rows the vertical pass will read.
    const first = vert!.bounds[0];
    const last = vert!.bounds[height * 2 - 2] + vert!.bounds[height * 2 - 1];
    const temp = horizontal(image, width, first, last - first, horiz);
    return needVertical ? vertical(temp, height, vert!, first) : temp;
  }
  const temp = needVertical ? vertical(image, height, vert!) : image;
  return horiz ? horizontal(temp, width, 0, temp.height, horiz) : temp;
}
