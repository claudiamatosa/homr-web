// Ported from homr (https://github.com/liebharc/homr), homr/segmentation/inference_segnet.py, AGPL-3.0 with homr's
// exception. Runs the segmentation model over the page in tiles and keeps, for each pixel, the class it found.
import { fromFloat16, toFloat16 } from '../float16.ts';
import type { Image } from '../image.ts';
import { free, type Session, type Tensor } from '../onnx.ts';

export interface ExtractResult {
  staff: Image;
  symbols: Image;
  stemsRests: Image;
  notehead: Image;
  clefsKeys: Image;
}

const WIN_SIZE = 320;
/** homr reads 8 tiles at a time. One at a time gives the same classes, and needs far less memory. */
const BATCH_SIZE = 1;

/** A (3, size, size) tile at (x, y), white where it reaches past the page; the gray page in all three channels. */
function extractPatch(image: Image, y: number, x: number, size: number, out: Float32Array, at: number) {
  const plane = size * size;
  out.fill(255, at, at + 3 * plane);
  const [y0, x0] = [Math.max(y, 0), Math.max(x, 0)];
  const [y1, x1] = [Math.min(y + size, image.height), Math.min(x + size, image.width)];
  for (let yy = y0; yy < y1; yy++)
    for (let xx = x0; xx < x1; xx++) {
      const v = image.data[yy * image.width + xx];
      const p = (yy - y0) * size + (xx - x0);
      out[at + p] = v;
      out[at + plane + p] = v;
      out[at + 2 * plane + p] = v;
    }
}

/** The class with the highest score for each pixel of each tile, the first on ties, as np.argmax. */
function argmax(output: Tensor, tile: number, size: number): Uint8Array {
  const classes = output.dims[1];
  const plane = size * size;
  const value =
    output.type === 'float16'
      ? (i: number) => fromFloat16((output.data as Uint16Array)[i])
      : (i: number) => (output.data as Float32Array)[i];
  const result = new Uint8Array(plane);
  const base = tile * classes * plane;
  for (let p = 0; p < plane; p++) {
    let best = 0;
    let bestValue = value(base + p);
    for (let c = 1; c < classes; c++) {
      const v = value(base + c * plane + p);
      if (v > bestValue) {
        bestValue = v;
        best = c;
      }
    }
    result[p] = best;
  }
  return result;
}

/** homr's merge_patches: where tiles overlap, the mean of their classes, cut to a whole number. */
function mergePatches(patches: Uint8Array[], height: number, width: number, size: number, step: number): Uint8Array {
  const sum = new Float32Array(height * width);
  const weight = new Float32Array(height * width);
  let index = 0;
  for (let iy = 0; iy < height; iy += step) {
    const y = Math.min(iy, height - size);
    const [y0, y1] = [Math.max(y, 0), Math.min(y + size, height)];
    for (let ix = 0; ix < width; ix += step) {
      const x = Math.min(ix, width - size);
      const [x0, x1] = [Math.max(x, 0), Math.min(x + size, width)];
      const patch = patches[index++];
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const p = yy * width + xx;
          sum[p] = Math.fround(sum[p] + patch[(yy - y0) * size + (xx - x0)]);
          weight[p] = Math.fround(weight[p] + 1);
        }
    }
  }
  const merged = new Uint8Array(height * width);
  for (let p = 0; p < merged.length; p++) merged[p] = Math.trunc(Math.fround(sum[p] / (weight[p] || 1)));
  return merged;
}

const mask = (merged: Uint8Array, width: number, height: number, value: number): Image => ({
  width,
  height,
  channels: 1,
  data: merged.map((v) => (v === value ? 1 : 0)),
});

/** homr's extract and inference: the five masks of a gray page. */
export async function extract(
  image: Image,
  session: Session,
  { stepSize = -1, fp16 = false }: { stepSize?: number; fp16?: boolean } = {},
): Promise<ExtractResult> {
  const size = WIN_SIZE;
  const step = stepSize < 0 ? size >> 1 : stepSize;
  const { width: w, height: h } = image;
  const plane = 3 * size * size;
  const patches: Uint8Array[] = [];
  let batch: [number, number][] = [];

  const runBatch = async () => {
    const input = new Float32Array(batch.length * plane);
    for (const [i, [y, x]] of batch.entries()) extractPatch(image, y, x, size, input, i * plane);
    const data = fp16 ? Uint16Array.from(input, toFloat16) : input;
    const dims = [batch.length, 3, size, size];
    const { output } = await session.run({ input: { data, dims, type: fp16 ? 'float16' : 'float32' } });
    for (let i = 0; i < batch.length; i++) patches.push(argmax(output, i, size));
    free(output);
    batch = [];
  };

  for (let yLoop = 0; yLoop < Math.max(h, size); yLoop += step) {
    const y = Math.min(yLoop, h - size);
    for (let xLoop = 0; xLoop < Math.max(w, size); xLoop += step) {
      batch.push([y, Math.min(xLoop, w - size)]);
      if (batch.length === BATCH_SIZE) await runBatch();
    }
  }
  if (batch.length) await runBatch();

  const merged = mergePatches(patches, h, w, size, step);
  return {
    stemsRests: mask(merged, w, h, 1),
    notehead: mask(merged, w, h, 2),
    clefsKeys: mask(merged, w, h, 3),
    staff: mask(merged, w, h, 4),
    symbols: mask(merged, w, h, 5),
  };
}
