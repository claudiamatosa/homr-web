/** ONNX models through onnxruntime-web, made from bytes the caller gives: the library fetches nothing itself. */
import type * as Ort from 'onnxruntime-web';

let ort: typeof Ort | undefined;

/**
 * Sets the onnxruntime-web build in use: the plain one in Node's tests, the WebGPU one in the worker. Its WebGPU
 * build fetches its WebAssembly file by URL, which Node can't.
 */
export function setOrt(module: typeof Ort) {
  ort = module;
}

function runtime(): typeof Ort {
  if (!ort) throw new Error('No onnxruntime-web: call setOrt first');
  return ort;
}

/** `cpu` is the processor in onnxruntime-node, where there is no WebAssembly build. */
export type Provider = 'webgpu' | 'wasm' | 'cpu';
export interface Tensor {
  data: Float32Array | Uint16Array | Int32Array | BigInt64Array | Uint8Array;
  dims: readonly number[];
  type: 'float32' | 'float16' | 'int32' | 'int64' | 'bool' | 'uint8';
}

/**
 * Gives back a tensor's memory at once. WebKit lets large buffers pile up for gigabytes before it collects them, which
 * makes iPhones close the page. Nothing may use the tensor afterwards. Browsers without transfer() collect it later.
 */
export const free = ({ data }: Tensor) => freeBuffer(data.buffer as ArrayBuffer);

/** As free, for any buffer. */
export function freeBuffer(buffer: ArrayBuffer) {
  if (buffer.byteLength) buffer.transfer?.(0);
}

export interface Session {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, Tensor>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
}

export async function createSession(bytes: Uint8Array, providers: Provider[] = ['wasm']): Promise<Session> {
  const session = await runtime().InferenceSession.create(bytes, {
    executionProviders: providers,
    // Only errors: onnxruntime reports where it placed each node as a warning, on the console.
    logSeverityLevel: 3,
  });
  return {
    inputNames: session.inputNames,
    outputNames: session.outputNames,
    async run(feeds) {
      const tensors = Object.fromEntries(
        Object.entries(feeds).map(([name, t]) => [name, new (runtime().Tensor)(t.type, t.data, t.dims)]),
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
