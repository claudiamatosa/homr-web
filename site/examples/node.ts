import { readFile } from 'node:fs/promises';
import { createReader, ReadError } from '@claudiamatosa/homr-web/node';

/** Reads a score from the disk of the server, with the models in a folder named by the SHA-256 of each one. */
export async function toMusicXml(path: string, modelsFolder = 'models') {
  // The library downloads nothing. You choose where the models are kept on the server.
  // MODELS, from the same import, lists the address of each one with the size and SHA-256 of each, which the library checks.
  const reader = await createReader({
    loadModel: (model) => readFile(`${modelsFolder}/${model.sha256}.onnx`),
    onProgress: ({ step, done, total }) => console.log(step, done, total),
  });

  try {
    // The thread of the reader opens the file by path, so this thread never holds the bytes. Never pass a path that
    // a user of your service chose: make the name yourself.
    const { musicXml, warnings, layout } = await reader.read([path]);
    console.log(warnings, layout.length);
    return musicXml;
  } catch (error) {
    if (error instanceof ReadError) console.log(error.kind); // no-music, unreadable, too-large, model or memory
    throw error;
  } finally {
    reader.close(); // ends the thread, which frees the models
  }
}
