import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

// The example of docs/node.md is the source of site/examples/node.ts, which a test runs: this keeps the two the same.
test('the example in docs/node.md is the file that the site shows', () => {
  const page = readFileSync(resolve(import.meta.dirname, '..', 'docs', 'node.md'), 'utf8');
  const example = readFileSync(resolve(import.meta.dirname, 'examples', 'node.ts'), 'utf8').trim();
  expect(page).toContain(`\`\`\`ts\n${example}\n\`\`\``);
});
