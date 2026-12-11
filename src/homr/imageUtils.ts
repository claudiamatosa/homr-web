// Ported from homr (https://github.com/liebharc/homr), homr/image_utils.py, AGPL-3.0 with homr's exception.
import type { Image } from './image.ts';
import { pyInt, pyRound } from './python.ts';

const limitX = (image: Image, x: number) => Math.max(0, Math.min(pyInt(image.width - 1), pyInt(pyRound(x))));
const limitY = (image: Image, y: number) => Math.max(0, Math.min(pyInt(image.height - 1), pyInt(pyRound(y))));

/** A copy of part of an image. NumPy gives a view; nothing in homr writes through these views. */
export function cropImageAndReturnNewTop(
  image: Image,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): [Image, [number, number]] {
  const left = limitX(image, Math.min(x1, x2));
  const top = limitY(image, Math.min(y1, y2));
  const right = limitX(image, Math.max(x1, x2));
  const bottom = limitY(image, Math.max(y1, y2));
  return [slice(image, left, top, right, bottom), [left, top]];
}

export const cropImage = (image: Image, x1: number, y1: number, x2: number, y2: number) =>
  cropImageAndReturnNewTop(image, x1, y1, x2, y2)[0];

/** image[top:bottom, left:right], with NumPy's clipping of the ends. */
export function slice(image: Image, left: number, top: number, right: number, bottom: number): Image {
  const x0 = Math.max(0, Math.min(image.width, left));
  const x1 = Math.max(x0, Math.min(image.width, right));
  const y0 = Math.max(0, Math.min(image.height, top));
  const y1 = Math.max(y0, Math.min(image.height, bottom));
  const width = x1 - x0;
  const height = y1 - y0;
  const c = image.channels;
  const data = new Uint8Array(width * height * c);
  for (let y = 0; y < height; y++)
    data.set(image.data.subarray(((y0 + y) * image.width + x0) * c, ((y0 + y) * image.width + x1) * c), y * width * c);
  return { width, height, channels: c, data };
}
