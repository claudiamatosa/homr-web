# homr-web

Turn PDFs and pictures of printed sheet music into MusicXML, in a web browser or in Node.

In a browser, nothing is uploaded: the music is read on the device. [Try it with a file](https://claudiamatosa.github.io/homr-web/try.html).

This is a port of [homr](https://github.com/liebharc/homr) by Christian Liebhardt and the homr contributors. All the music recognition comes from homr. This port only changes how it runs.

## Install

The package is not on npm yet. Install it from GitHub, at a fixed commit:

```sh
npm install "github:claudiamatosa/homr-web#ff4ab9e"
```

## Read a file in the browser

```ts
import { createReader } from '@claudiamatosa/homr-web';

const reader = await createReader({
  loadModel: async (model) => (await fetch(model.url)).arrayBuffer(),
});

// `files` are PDFs, PNG, JPEG or WebP pictures, in page order. They are read as one piece.
const { musicXml, warnings } = await reader.read(files);

reader.close(); // frees the memory
```

Before you use this on a page:

- The models are about 175 MB, so keep them in a cache after the first download.
- Scans and some PDFs need extra files on your site. See [What the page needs to serve](docs/browser.md#what-the-page-needs-to-serve).
- A page of music takes about 9 seconds in Chrome on a recent Mac, or 17 without WebGPU.

To read files on a server, see [Use in Node](docs/node.md).

## What to expect

- Printed music only, not handwriting. Phone photos are not tested yet.
- At most 200 MB a file, 200 pages a read and 100 megapixels a picture.
- The results are the same as from homr on all the test pieces in Chrome, and on three of them in Firefox and in WebKit, the engine of Safari.

## Read more

- [Docs site](https://claudiamatosa.github.io/homr-web/): the API, the models and what to serve
- [Use in a browser](docs/browser.md): errors, warnings, limits, progress and security policy
- [Use in Node](docs/node.md): reading files on a server, safety and telemetry
- [Development](docs/development.md): the commands, the tests and a related project

## Licences

- **Code:** [AGPL-3.0](LICENSE), with the [homr app permission](LICENSE_EXCEPTION.md), the same as the `homr/` folder of homr. The permission lets apps that only call this library keep a licence of their own.
- **Model weights:** [CC BY-SA 4.0](LICENSE_WEIGHTS.md), unchanged from homr.
- **Check before commercial use:** the training data and the starting weights are under separate terms. See the [licence FAQ of homr](https://github.com/liebharc/homr/blob/main/LICENSE_FAQ.md#model-weights).

### If an app uses this library

Under the homr app permission, every app that uses the library shows this line, for example on an About or credits screen:

> Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0

Link to homr first, then to this port. Credit the model weights as:

> homr model weights by the homr contributors, https://github.com/liebharc/homr, licensed under CC BY-SA 4.0

If you change this library and people use it over a network, publish your changes.
