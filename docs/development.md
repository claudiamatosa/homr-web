# Development

Use the Node version in `.nvmrc`.

```sh
npm ci             # also builds dist
npm test           # unit tests
npm run lint       # Biome
npm run format     # fixes what Biome can fix
npm run typecheck  # TypeScript
npm run build      # compiles to dist
npm run site       # builds the docs site from site/ into .tmp/site
npm run e2e        # builds the site, then runs the browser tests
```

## Tests for the Node entry

Run `npm run build`, then `npx vitest run src/node site`. Both folders need the build, and a test fails if `dist/` is older than the sources. The tests that read music need the models in `.tmp/models-out`.

The example in [Use in Node](node.md) is the file `site/examples/node.ts`, which is also on the docs site. A test checks that they are the same.

## Related project

[homr-web by jymen](https://github.com/jymen/homr-web), published on npm as `homr-web`, is another browser port of homr, of release 0.7.0. It reads one page image at a time, and also reads chord symbols, titles and tablature.

This port follows the newer main branch of homr (newer reading models, staff relations and number reading), reads multi-page PDFs as one piece, and is checked against homr step by step.
