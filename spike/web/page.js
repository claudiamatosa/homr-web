// Runs each recorded homr model call in onnxruntime-web and compares the result with native ONNX Runtime.
import * as ort from '/ort/ort.webgpu.bundle.min.mjs';

ort.env.wasm.numThreads = navigator.hardwareConcurrency > 4 ? 4 : 1;
ort.env.wasm.wasmPaths = '/ort/';

const half = (h) => {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? Number.NaN : s * Number.POSITIVE_INFINITY;
  return s * 2 ** (e - 15) * (1 + f / 1024);
};

const TYPES = {
  float32: ['float32', Float32Array],
  float16: ['float16', Uint16Array],
  int64: ['int64', BigInt64Array],
  int32: ['int32', Int32Array],
  bool: ['bool', Uint8Array],
};

async function tensors(spec) {
  const out = {};
  for (const [name, { file, dtype, shape }] of Object.entries(spec)) {
    const [type, Array] = TYPES[dtype];
    const buffer = await (await fetch(`/recorded/${file}`)).arrayBuffer();
    out[name] = new ort.Tensor(type, new Array(buffer), shape);
  }
  return out;
}

const numbers = (t) =>
  t.data instanceof Uint16Array
    ? Array.from(t.data, (v) => half(v))
    : Array.from(t.data, Number);

function compare(got, want) {
  const a = numbers(got);
  const b = numbers(want);
  let worst = 0;
  let scale = 0;
  for (let i = 0; i < b.length; i++) {
    worst = Math.max(worst, Math.abs(a[i] - b[i]));
    scale = Math.max(scale, Math.abs(b[i]));
  }
  return { worst: +worst.toPrecision(3), scale: +scale.toPrecision(3), same: a.length === b.length };
}

/** For logits, what matters is which token wins at each position. */
function argmaxAgrees(got, want) {
  const a = numbers(got);
  const b = numbers(want);
  const n = want.dims.at(-1);
  let agree = 0;
  let total = 0;
  for (let i = 0; i < b.length; i += n) {
    let ia = 0;
    let ib = 0;
    for (let j = 1; j < n; j++) {
      if (a[i + j] > a[i + ia]) ia = j;
      if (b[i + j] > b[i + ib]) ib = j;
    }
    agree += ia === ib;
    total++;
  }
  return `${agree}/${total}`;
}

/** Segmentation gives one score per class for each pixel: what matters is which class wins. */
function pixelClasses(got, want) {
  const a = numbers(got);
  const b = numbers(want);
  const [n, c, h, w] = want.dims;
  const plane = h * w;
  let agree = 0;
  for (let i = 0; i < n; i++)
    for (let p = 0; p < plane; p++) {
      let ia = 0;
      let ib = 0;
      for (let k = 1; k < c; k++) {
        if (a[i * c * plane + k * plane + p] > a[i * c * plane + ia * plane + p]) ia = k;
        if (b[i * c * plane + k * plane + p] > b[i * c * plane + ib * plane + p]) ib = k;
      }
      agree += ia === ib;
    }
  return `${((agree / (n * plane)) * 100).toFixed(3)}% of ${n * plane} pixels`;
}

window.runModel = async (model, path, calls, provider) => {
  const result = { model, provider };
  try {
    let start = performance.now();
    const bytes = await (await fetch(`/models/${path}`)).arrayBuffer();
    result.fetchMs = Math.round(performance.now() - start);
    result.mb = +(bytes.byteLength / 1e6).toFixed(1);
    start = performance.now();
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: [provider],
      graphOptimizationLevel: 'all',
    });
    result.createMs = Math.round(performance.now() - start);
    result.calls = [];
    for (const call of calls) {
      const spec = await (await fetch(`/recorded/${model}.${call}.json`)).json();
      const feeds = await tensors(spec.inputs);
      const want = await tensors(spec.outputs);
      start = performance.now();
      let out = await session.run(feeds);
      const firstMs = performance.now() - start;
      start = performance.now();
      for (let i = 0; i < 3; i++) out = await session.run(feeds);
      const ms = (performance.now() - start) / 3;
      const checks = {};
      for (const name of Object.keys(spec.outputs)) {
        if (!out[name]) {
          checks[name] = 'missing';
          continue;
        }
        if (name.startsWith('cache_out')) continue;
        checks[name] = compare(out[name], want[name]);
        if (name.startsWith('out_')) checks[name].argmax = argmaxAgrees(out[name], want[name]);
        if (model.startsWith('segnet')) checks[name].pixels = pixelClasses(out[name], want[name]);
      }
      result.calls.push({ call, firstMs: Math.round(firstMs), ms: +ms.toFixed(1), checks });
    }
    await session.release();
  } catch (e) {
    result.error = String(e?.message ?? e).slice(0, 400);
  }
  return result;
};

window.gpu = async () => {
  if (!navigator.gpu) return 'no navigator.gpu';
  const adapter = await navigator.gpu.requestAdapter();
  return adapter ? `${adapter.info?.vendor} ${adapter.info?.architecture}` : 'no adapter';
};
