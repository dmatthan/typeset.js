// Where a layer's breach is written (layers.mjs), case by case: node --test 'scripts/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lines } from './layers.mjs';

test('an import that runs is found at its line, however it is quoted or written', () => {
  const text = [
    `import { a } from '../ui/keys';`,
    `import { b } from "../ui/keys";`,
    'export { c } from `../ui/keys`;',
    `const d = await import('../ui/keys');`,
    `import {`,
    `  reimport,`,
    `} from '../ui/keys';`,
  ].join('\n');
  assert.deepEqual(lines(text, '../ui/keys'), [1, 2, 3, 4, 7]);
});

test('an import of types alone is passed over', () => {
  const text = [
    `import type { A } from '../ui/keys';`,
    `export type { B } from "../ui/keys";`,
    `import type {`,
    `  importer,`,
    `} from '../ui/keys';`,
    `import { c } from '../ui/keys';`,
  ].join('\n');
  assert.deepEqual(lines(text, '../ui/keys'), [6]);
});

test('another module with the same start is not this one', () => {
  assert.deepEqual(lines(`import { a } from '../ui/keys.extra';`, '../ui/keys'), []);
});
