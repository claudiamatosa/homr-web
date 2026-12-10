/** Page images as homr sees them: 8-bit, one channel or three in BGR order, as cv2.imread gives. */
import { cv, mat, track } from './cv.ts';

export interface Image {
  width: number;
  height: number;
  channels: 1 | 3;
  data: Uint8Array;
}

/** A Mat holding a copy of the image. */
export function toMat(image: Image) {
  const m = mat(image.height, image.width, image.channels === 1 ? cv().CV_8UC1 : cv().CV_8UC3);
  m.data.set(image.data);
  return m;
}

/** A copy of an 8-bit Mat's pixels. */
export function fromMat(m: { rows: number; cols: number; channels(): number; data: Uint8Array }): Image {
  const channels = m.channels();
  if (channels !== 1 && channels !== 3) throw new Error(`Expected 1 or 3 channels, not ${channels}`);
  return { width: m.cols, height: m.rows, channels, data: m.data.slice() };
}

/** BGR from the RGBA of a canvas or decoded PNG, as cv2.imread reads a page. */
export function bgr(rgba: { width: number; height: number; data: ArrayLike<number> }): Image {
  const data = new Uint8Array(rgba.width * rgba.height * 3);
  for (let i = 0, j = 0; j < data.length; i += 4, j += 3) {
    data[j] = rgba.data[i + 2];
    data[j + 1] = rgba.data[i + 1];
    data[j + 2] = rgba.data[i];
  }
  return { width: rgba.width, height: rgba.height, channels: 3, data };
}

export { track };
