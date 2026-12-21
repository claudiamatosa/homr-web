import { openAsBlob } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createReader, ReadError } from '@claudiamatosa/homr-web/node';

// The library downloads nothing: the server decides where the models are kept.
// MODELS, from the same import, lists the address of each one with its size and SHA-256, which the library checks.
const reader = await createReader({
  loadModel: (model) => readFile(`models/${model.sha256}.onnx`),
  onProgress: ({ step, done, total }) => console.log(step, done, total),
});

try {
  // Files are Blobs, as in a browser. openAsBlob reads a file as it is needed, not all at once.
  const { musicXml, warnings, layout } = await reader.read([await openAsBlob('uploads/score.pdf')]);
  await writeFile('score.musicxml', musicXml);
  console.log(warnings, layout.length);
} catch (error) {
  if (error instanceof ReadError)
    console.log(error.kind); // no-music, unreadable, too-large, model or memory
  else throw error;
} finally {
  reader.close(); // ends the thread, which frees the models
}
