/** ONNX models through onnxruntime-web, made from bytes the caller gives: the library fetches nothing itself. */
import * as ort from 'onnxruntime-web';

export type Provider = 'webgpu' | 'wasm';
export interface Tensor {
  data: Float32Array | Uint16Array | Int32Array | BigInt64Array | Uint8Array;
  dims: readonly number[];
  type: 'float32' | 'float16' | 'int32' | 'int64' | 'bool' | 'uint8';
}

export interface Session {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
}

export async function createSession(bytes: Uint8Array, providers: Provider[] = ['wasm']): Promise<Session> {
  const session = await ort.InferenceSession.create(bytes, { executionProviders: providers });
  return {
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    async run(feeds) {
      const tensors = Object.fromEntries(
        Object.entries(feeds).map(([name, t]) => [name, new ort.Tensor(t.type, t.data, t.dims)]),
      );
      const results = await session.run(tensors);
      return Object.fromEntries(
        Object.entries(results).map(([name, t]) => [
          name,
          { data: t.data as Tensor['data'], dims: t.dims, type: t.type as Tensor['type'] },
        ]),
      );
    },
    release: () => session.release(),
  };
}
