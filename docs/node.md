# Use in Node

The same reader runs on a server, in a thread, on the processor. The same pages give the same MusicXML as in a browser, and the tests check this.

You need Node 24.18.1 or later, and two more libraries. They are optional peer dependencies, so a browser project never downloads them:

```sh
npm install --save-exact onnxruntime-node@1.31.1 @napi-rs/canvas@1.2.1
```

## Example

```ts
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
```

`read`, `close`, progress, warnings, layout and `ReadError` are the same as [in a browser](browser.md). There are no `providers` and `assets` options: there is no graphics card to choose, and PDF.js reads the files it needs from the `pdfjs-dist` package.

## Passing files

`read` takes paths as text or as `file:` URLs, and `Blob`s, in any mix (the type `NodeFile`).

- **Paths** keep the files out of the memory of the main thread: a path is sent to the thread as text, and the thread opens the file, one file after another.
- **Never pass a path that a user chose.** A path is opened as it is, so it must never come from someone who uses your service unless you made the name yourself.
- **Bytes you hold already:** pass `new Blob([bytes])`. A `Blob` from `openAsBlob` can't be posted to a thread, so `read` fails with a `ReadError` of kind `unreadable`.
- **A file that can't be opened** fails with a `ReadError` of kind `unreadable`. The `cause` holds only the `code`, `errno` and `syscall` of the system error, such as `ENOENT` or `EISDIR`, or `ENOTREG` for a pipe, a socket or a device, never the path.

## Limits and safety

The limits are the same as in a browser. A PDF with an image of more than 100 megapixels fails with `too-large` and the page number.

This limit doesn't cover everything: an image with a very large mask, or a stream that expands enormously, can still take a lot of memory. On a server, read each upload in a process with a memory limit of the system and a time limit.

The Node entry writes nothing about a file to the console, so text from a file never reaches the log of your server.

## Speed and memory

About 11 seconds a page on a recent Mac, and about 1.6 GB while reading. `close()` ends the thread and gives the memory back.

## Telemetry

onnxruntime-node 1.31.1 contains telemetry of Microsoft. `createReader` switches it off, so nothing is sent.

**If you call `createReader` from a worker thread of your own**, set `ORT_DISABLE_TELEMETRY=1` in the main thread, or in the environment of the process, before that thread starts. Otherwise `createReader` throws. Setting it inside your thread, or with the `env` option of `new Worker`, doesn't count: the library reads the environment of the process.

The details:

- Unless `ORT_DISABLE_TELEMETRY=1` is in the real environment of the process before the library loads, it sends the brand of the processor, the version of the operating system, the size of the memory and the kind of container to `mobile.events.data.microsoft.com`, and keeps a device ID in a folder of your home.
- `createReader` sets the variable on the main thread before the thread of the reader starts. A thread can't set it, because it has a copy of the environment. The thread of the reader checks the variable too, before it loads the library.
- The variable stays set in `process.env`, so processes you start later inherit it.
