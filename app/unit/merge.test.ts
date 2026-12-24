/** Unit tests of merging the changes made in two tabs (core/merge.ts). */
import { expect, test } from 'vitest';
import { merge } from '../src/core/merge';

const note = (id: string, text = id) => ({ id, text });

test.each([
  ['a change in this tab only', [note('a')], [note('a', 'x')], [note('a')], [note('a', 'x')]],
  ['a change in the other tab only', [note('a')], [note('a')], [note('a', 'y')], [note('a', 'y')]],
  [
    'an item added in each tab',
    [note('a')],
    [note('a'), note('b')],
    [note('a'), note('c')],
    [note('a'), note('c'), note('b')],
  ],
  ['an item removed in each tab', [note('a'), note('b')], [note('a')], [note('b')], []],
  [
    'one item removed here, another changed there',
    [note('a'), note('b')],
    [note('b')],
    [note('a'), note('b', 'y')],
    [note('b', 'y')],
  ],
  ['an item changed here and removed there is kept', [note('a')], [note('a', 'x')], [], [note('a', 'x')]],
  ['an item removed here and changed there is kept', [note('a')], [], [note('a', 'y')], [note('a', 'y')]],
  [
    'an item changed in both tabs has the change of this tab',
    [note('a')],
    [note('a', 'x')],
    [note('a', 'y')],
    [note('a', 'x')],
  ],
  ['a list of strings', ['a', 'b'], ['a', 'c'], ['a', 'b', 'd'], ['a', 'd', 'c']],
  [
    'different fields of an object',
    { size: 1, theme: 'x' },
    { size: 2, theme: 'x' },
    { size: 1, theme: 'y' },
    { size: 2, theme: 'y' },
  ],
  [
    'different fields of an item in a list',
    [{ id: 'a', n: 1, c: 1 }],
    [{ id: 'a', n: 2, c: 1 }],
    [{ id: 'a', n: 1, c: 3 }],
    [{ id: 'a', n: 2, c: 3 }],
  ],
  ['no earlier value', undefined, [note('a')], [note('b')], [note('b'), note('a')]],
  ['a value of another type in the other tab', [1], [2], { a: 1 }, [2]],
])('%s', (_, base, mine, theirs, both) => {
  expect(merge(base, mine, theirs)).toEqual(both);
});
