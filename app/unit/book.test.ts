/** Unit tests of places in a book's text (core/book.ts), and of how a date is written
 *  (core/say.ts). */
import { expect, test } from 'vitest';
import { nearest, readingOrder, shareAt } from '../src/core/book';
import { when } from '../src/core/say';
import type { BookData } from '../src/core/types';

const book = (...blocks: number[]) =>
  ({ sections: blocks.map(n => ({ blocks: Array(n).fill({}) })) }) as unknown as BookData;

test("shareAt() is the share of all the book's paragraphs that are before a paragraph", () => {
  const b = book(1, 0, 3);
  expect([shareAt(b, 0, 0), shareAt(b, 2, 0), shareAt(b, 2, 2)]).toEqual([0, 0.25, 0.75]);
  expect(shareAt(book(), 0, 0)).toBe(0);
});

test('readingOrder() sorts by section, paragraph and offset, in long paragraphs too', () => {
  const read = [
    readingOrder(0, 5),
    readingOrder(1, 0, 20_000),
    readingOrder(1, 1),
    readingOrder(1, 1, 3),
    readingOrder(2, 0),
  ];
  expect([...read].sort((a, b) => a - b)).toEqual(read);
});

test('nearest() lists every other section once, the nearest first', () => {
  expect(nearest(6, 1, 2)).toEqual([[2, 0], [3, 4], [5]]);
  expect(nearest(1, 0, 3)).toEqual([]);
  for (let n = 1; n < 12; n++)
    for (let from = 0; from < n; from++)
      expect(
        nearest(n, from, 4)
          .flat()
          .sort((a, b) => a - b),
      ).toEqual([...Array(n).keys()].filter(i => i !== from));
});

test('when() says Today and Yesterday by the calendar, not by the hours passed', () => {
  const at = (...d: [number, number, number, number]) => new Date(...d).getTime();
  const now = at(2026, 0, 2, 0);
  expect(when(at(2026, 0, 2, 23), now)).toBe('Today');
  expect(when(at(2026, 0, 1, 0), now)).toBe('Yesterday');
  expect(when(at(2025, 11, 31, 23), now)).toContain('2025');
  expect(when(at(2026, 5, 1, 12), at(2026, 7, 1, 12))).not.toContain('2026');
});
