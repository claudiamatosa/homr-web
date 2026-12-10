/** Recorded NumPy images as the port's Image, and back. */
import type { Image } from '../src/homr/image.ts';
import type { NdArray } from '../src/homr/ndarray.ts';

export function imageOf(array: NdArray): Image {
  const [height, width, channels = 1] = array.shape;
  if (array.dtype !== 'uint8' && array.dtype !== 'bool') throw new Error(`Not an 8-bit image: ${array.dtype}`);
  return { width, height, channels: channels as 1 | 3, data: array.data as Uint8Array };
}

export const arrayOf = (image: Image): NdArray => ({
  shape: image.channels === 1 ? [image.height, image.width] : [image.height, image.width, image.channels],
  dtype: 'uint8',
  data: image.data,
});
