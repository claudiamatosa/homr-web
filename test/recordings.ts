/**
 * Reads the recordings of homr's steps made by reference/record_stages.py: JSON, with NumPy arrays in an .npz file
 * next to it. Recordings are made on one computer and kept out of git, in .tmp/recordings.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync } from 'fflate';

export const RECORDINGS = resolve(import.meta.dirname, '..', '.tmp', 'recordings');

export type TypedArray = Uint8Array | Int32Array | Float32Array | Float64Array | BigInt64Array | Uint16Array;

export interface NdArray {
  shape: number[];
  dtype: 'uint8' | 'bool' | 'int32' | 'int64' | 'float16' | 'float32' | 'float64';
  data: TypedArray;
}

const DTYPES: Record<string, [NdArray['dtype'], (buffer: ArrayBuffer, offset: number, length: number) => TypedArray]> =
  {
    '|u1': ['uint8', (b, o, n) => new Uint8Array(b, o, n)],
    '|b1': ['bool', (b, o, n) => new Uint8Array(b, o, n)],
    '<i4': ['int32', (b, o, n) => new Int32Array(b, o, n)],
    '<i8': ['int64', (b, o, n) => new BigInt64Array(b, o, n)],
    '<f2': ['float16', (b, o, n) => new Uint16Array(b, o, n)],
    '<f4': ['float32', (b, o, n) => new Float32Array(b, o, n)],
    '<f8': ['float64', (b, o, n) => new Float64Array(b, o, n)],
  };

/** Reads one .npy file: a header describing type and shape, then the values in C order. */
export function readNpy(bytes: Uint8Array): NdArray {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[6];
  const headerLength = major === 1 ? view.getUint16(8, true) : view.getUint32(8, true);
  const start = major === 1 ? 10 : 12;
  const header = new TextDecoder().decode(bytes.subarray(start, start + headerLength));
  const descr = /'descr':\s*'([^']+)'/.exec(header)?.[1] ?? '';
  const fortran = /'fortran_order':\s*True/.test(header);
  const shape = (/'shape':\s*\(([^)]*)\)/.exec(header)?.[1] ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
    .map(Number);
  const kind = DTYPES[descr];
  if (!kind || fortran) throw new Error(`Can't read a ${descr}${fortran ? ' Fortran-order' : ''} array`);
  const length = shape.reduce((a, b) => a * b, 1);
  // Copied, so that the typed array starts on a boundary its element size allows.
  const body = bytes.slice(start + headerLength);
  return { shape, dtype: kind[0], data: kind[1](body.buffer, 0, length) };
}

function resolveArrays(value: unknown, arrays: Record<string, NdArray>): unknown {
  if (Array.isArray(value)) return value.map((v) => resolveArrays(v, arrays));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.array === 'string' && Object.keys(record).length === 1) return arrays[record.array];
    return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, resolveArrays(v, arrays)]));
  }
  return value;
}

/** One recorded step of one page, with its arrays read. */
export function loadRecording(piece: string, variant: string, page: number, stage: string): Record<string, unknown> {
  const folder = join(RECORDINGS, piece, variant, String(page));
  const json = JSON.parse(readFileSync(join(folder, `${stage}.json`), 'utf8'));
  const npz = join(folder, `${stage}.npz`);
  const arrays: Record<string, NdArray> = {};
  if (existsSync(npz))
    for (const [name, bytes] of Object.entries(unzipSync(readFileSync(npz))))
      arrays[name.replace(/\.npy$/, '')] = readNpy(bytes);
  return resolveArrays(json, arrays) as Record<string, unknown>;
}

/** Every recorded page, by piece, version and page number. */
export function recordedPages(): { piece: string; variant: string; page: number }[] {
  if (!existsSync(RECORDINGS)) return [];
  const pages = [];
  // Folders starting with _ hold extra cases, such as _pieces.
  for (const piece of readdirSync(RECORDINGS)
    .filter((name) => !name.startsWith('_'))
    .sort())
    for (const variant of readdirSync(join(RECORDINGS, piece)).sort())
      for (const page of readdirSync(join(RECORDINGS, piece, variant)))
        if (/^\d+$/.test(page)) pages.push({ piece, variant, page: Number(page) });
  return pages.sort((a, b) => a.piece.localeCompare(b.piece) || a.variant.localeCompare(b.variant) || a.page - b.page);
}
