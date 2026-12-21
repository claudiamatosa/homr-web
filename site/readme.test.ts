import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';

// The example of the README is the source of site/examples/node.ts, which a test runs: this keeps the two the same.
test('the example for Node in the README is the file that the site shows', () => {
  const readme = readFileSync(resolve(import.meta.dirname, '..', 'README.md'), 'utf8');
  const example = readFileSync(resolve(import.meta.dirname, 'examples', 'node.ts'), 'utf8').trim();
  expect(readme).toContain(`\`\`\`ts\n${example}\n\`\`\``);
});
