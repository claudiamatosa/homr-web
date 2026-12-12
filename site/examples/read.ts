import { createReader, ReadError } from '@claudiamatosa/homr-web';
import { loadModel } from '../models.ts';

export async function toMusicXml(files: File[], signal?: AbortSignal) {
  const reader = await createReader({
    loadModel: (model) => loadModel(model, { signal }),
    assets: new URL('./pdfjs/', location.href),
    onProgress: ({ step, done, total }) => console.log(`${step}: ${done} of ${total}`),
  });
  try {
    // PDFs and pictures, in page order. They are read as one piece.
    const { musicXml, warnings } = await reader.read(files, { signal });
    for (const { kind, file, page } of warnings) console.warn(kind, file, page);
    return musicXml;
  } catch (error) {
    if (error instanceof ReadError) console.error(error.kind, error.page);
    throw error;
  } finally {
    reader.close(); // Ends the worker, which frees the models.
  }
}
