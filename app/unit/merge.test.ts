/** Two tabs' changes put together (core/merge.ts). */
import { expect, test } from 'vitest';
import { merge } from '../src/core/merge';

const note = (id: string, text = id) => ({ id, text });

test.each([
  ['only this tab changed it', [note('a')], [note('a', 'x')], [note('a')], [note('a', 'x')]],
  ['only the other did', [note('a')], [note('a')], [note('a', 'y')], [note('a', 'y')]],
  ['each added one', [note('a')], [note('a'), note('b')], [note('a'), note('c')], [note('a'), note('c'), note('b')]],
  ['each took one away', [note('a'), note('b')], [note('a')], [note('b')], []],
  [
    'one taken away here, another changed there',
    [note('a'), note('b')],
    [note('b')],
    [note('a'), note('b', 'y')],
    [note('b', 'y')],
  ],
  ['one changed here, taken away there', [note('a')], [note('a', 'x')], [], [note('a', 'x')]],
  ['one taken away here, changed there', [note('a')], [], [note('a', 'y')], [note('a', 'y')]],
  ['both changed one: this tab last', [note('a')], [note('a', 'x')], [note('a', 'y')], [note('a', 'x')]],
  ['words, not things', ['a', 'b'], ['a', 'c'], ['a', 'b', 'd'], ['a', 'd', 'c']],
  ['fields', { size: 1, theme: 'x' }, { size: 2, theme: 'x' }, { size: 1, theme: 'y' }, { size: 2, theme: 'y' }],
  [
    'fields of a thing in a list',
    [{ id: 'a', n: 1, c: 1 }],
    [{ id: 'a', n: 2, c: 1 }],
    [{ id: 'a', n: 1, c: 3 }],
    [{ id: 'a', n: 2, c: 3 }],
  ],
  ['nothing there before', undefined, [note('a')], [note('b')], [note('b'), note('a')]],
  ['of another shape', [1], [2], { a: 1 }, [2]],
])('%s', (_, base, mine, theirs, both) => {
  expect(merge(base, mine, theirs)).toEqual(both);
});
