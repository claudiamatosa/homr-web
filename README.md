# homr-web

Reads sheet music from PDFs and images in a web browser, and turns it into MusicXML. Nothing is uploaded: the models run on the device, in a web worker.

This is a browser port of [homr](https://github.com/liebharc/homr) by Christian Liebhardt and the homr contributors. All the music recognition comes from homr. This port only changes how it runs.

It is a work in progress, and not published yet.

## Licences

- **Code:** [AGPL-3.0](LICENSE), with the [homr app permission](LICENSE_EXCEPTION.md), the same as the `homr/` folder of homr. Everything in this repository is a port of that folder, so it stays under both. The permission lets apps that only call this library keep their own licence.
- **Model weights:** [CC BY-SA 4.0](LICENSE_WEIGHTS.md), unchanged from homr. Credit them as: "homr model weights by the homr contributors, https://github.com/liebharc/homr, licensed under CC BY-SA 4.0".
- The training data and the starting weights have their own terms. See [homr's licence FAQ](https://github.com/liebharc/homr/blob/main/LICENSE_FAQ.md#model-weights) before using this commercially.

### If an app uses this library

The homr app permission asks every app that uses it to show this line, for example on an About or credits screen:

> Uses homr (https://github.com/liebharc/homr), licensed under AGPL-3.0

Link to homr first, then to this port. If you change this library and people use it over a network, publish your changes.
