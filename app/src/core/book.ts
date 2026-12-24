/** Places in a book's model: the block that has a key, how far through the book a block is, and the
 *  reading order. All are counted in blocks, so they do not change with the layout. */
import type { BookData } from './types';

/** For each block's key, its section and its index in that section. */
export type KeyIndex = Map<string, [number, number]>;

export function keyIndexOf(book: BookData): KeyIndex {
  const m: KeyIndex = new Map();
  book.sections.forEach((s, si) => s.blocks.forEach((b, bi) => m.set(b.key, [si, bi])));
  return m;
}

/** The number of blocks before each section, and in the whole book. */
const ordinals = new WeakMap<BookData, { start: number[]; total: number }>();
export function blockOrdinals(book: BookData) {
  let o = ordinals.get(book);
  if (!o) {
    const start: number[] = [];
    let n = 0;
    for (const s of book.sections) {
      start.push(n);
      n += s.blocks.length;
    }
    o = { start, total: Math.max(1, n) };
    ordinals.set(book, o);
  }
  return o;
}

/** How far through the book block `bi` of section `sec` is, from 0 to 1. */
export function shareAt(book: BookData, sec: number, bi: number): number {
  const { start, total } = blockOrdinals(book);
  return ((start[sec] ?? 0) + bi) / total;
}

/** How far through the book a block is, by its key. Undefined if the book has no such block. */
export function shareOf(book: BookData, keyIndex: KeyIndex, key: string): number | undefined {
  const h = keyIndex.get(key);
  return h ? shareAt(book, h[0], h[1]) : undefined;
}

/** A number that sorts places into reading order: by section, block and offset. */
export const readingOrder = (sec: number, block: number, off = 0) => sec * 1e9 + block * 1e4 + Math.min(off, 9999);

/** The sections of a book except `from`, in groups of `n`. The nearest to `from` come first,
 *  because the user will probably read them next. */
export function nearest(count: number, from: number, n: number): number[][] {
  const order: number[] = [];
  for (let d = 1; order.length < count - 1; d++) {
    if (from + d < count) order.push(from + d);
    if (from - d >= 0) order.push(from - d);
  }
  const out: number[][] = [];
  for (let i = 0; i < order.length; i += n) out.push(order.slice(i, i + n));
  return out;
}
