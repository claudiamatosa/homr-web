/** Loads OpenCV.js for tests in Node, where the port gets it through setCvLoader. */
import { createRequire } from 'node:module';
import * as ort from 'onnxruntime-web';
import { setCvLoader } from '../src/homr/cv.ts';
import { setOrt } from '../src/homr/onnx.ts';

const require = createRequire(import.meta.url);
setCvLoader(() => {
  const module = require('@techstark/opencv-js');
  // OpenCV.js starts when its then() is called, and gives the ready module to it. The module has a then() of its own,
  // so it is passed on wrapped, never as a promise's value.
  return new Promise((done) => module.then((cv: unknown) => done({ cv })));
});

setOrt(ort);
