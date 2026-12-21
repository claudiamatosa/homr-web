/** The thread of homr-web in Node: OpenCV.js, the models and the reading all run here, off the thread of the server. */
import { createRequire } from 'node:module';
import { parentPort } from 'node:worker_threads';
import { ReadError } from '../errors.ts';
import { type Cv, setCvLoader } from '../homr/cv.ts';
import { createSession, setOrt } from '../homr/onnx.ts';
import type { ToWorker } from '../protocol.ts';
import { createReading } from '../reading.ts';
import { type SystemCause, systemCause } from './files.ts';
import { countPages, drawPages } from './pages.ts';
import { requireTelemetryOff } from './telemetry.ts';

if (!parentPort) throw new Error('This file is the worker of homr-web: createReader starts it in a thread');
const port = parentPort;

const require = createRequire(import.meta.url);
setCvLoader(() => {
  const module = require('@techstark/opencv-js');
  // OpenCV.js starts when then() is called, and gives the ready module to it. The module has a then() too,
  // so it is passed on wrapped, never as the value of a promise.
  return new Promise((done) => module.then((cv: Cv) => done({ cv })));
});
// The check comes first and the library is loaded with require, not a static import, which would run before the check:
// onnxruntime-node sends usage data to Microsoft unless the variable is set when it loads.
requireTelemetryOff();
const ort = require('onnxruntime-node');
// onnxruntime-node has the same sessions and tensors as onnxruntime-web, on the processor of the computer.
setOrt(ort as unknown as Parameters<typeof setOrt>[0]);

let timings = false;
/** The code, errno and syscall of the system error behind the error being reported, if any (src/node/files.ts). */
let cause: SystemCause | undefined;
const reading = createReading({
  // src/reading.ts sends the kind, message and page of an error; the cause, without the path, is added here.
  post: (message, transfer = []) =>
    port.postMessage(message.type === 'error' && cause ? { ...message, cause } : message, transfer as never),
  createSession: (_name, bytes) => createSession(bytes, ['cpu']),
  // The files of a read are Blobs or absolute paths (src/node/files.ts). src/reading.ts is typed for Blobs: the size of a
  // path is undefined there, so the check of sizes in src/reading.ts passes it on, and countPages checks it, first.
  drawPages: (files) => drawPages(files),
  countPages,
  timings: () => timings,
});

port.on('message', async (data: ToWorker) => {
  const id = data.type === 'read' ? data.id : null;
  try {
    if (data.type === 'init') timings = data.timings;
    else if (data.type === 'model') {
      await reading.loadModel(data.name, data.sha256, data.bytes);
      port.postMessage({ type: 'loaded', name: data.name });
    } else if (data.type === 'read') await reading.read(data.id, data.files);
    else throw new Error(`The Node worker of homr-web has no "${data.type}" message`);
  } catch (error) {
    cause = error instanceof ReadError ? systemCause(error.cause) : undefined;
    try {
      reading.reportError(error, id);
    } finally {
      cause = undefined;
    }
  }
});
