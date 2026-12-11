/** A NumPy-like array: values in C order with their shape. Used for contours and recorded arrays. */
export type TypedArray = Uint8Array | Int32Array | Float32Array | Float64Array | BigInt64Array | Uint16Array;

export interface NdArray {
  shape: number[];
  dtype: 'uint8' | 'bool' | 'int32' | 'int64' | 'float16' | 'float32' | 'float64';
  data: TypedArray;
}
