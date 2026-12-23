/** The book as the page around it is told of it, for an interface of its own: parts by their
 *  number in the contents, places by page and fraction, never the reader's own columns,
 *  sections from 0 and keys. */
import type { BookData, Core, Place, Spot } from '../core/types';
import { chapTitle } from './render';
import type { Anchor, Strip } from './strip';

/** An entry of the contents, counted from 1, and its chapter's number if it is a chapter. */
export interface Part {
  section: number;
  chapter: number | null;
  title: string;
}
export function contentsOf(book: BookData): Part[] {
  let chapters = 0;
  return book.sections.map((s, i) => ({
    section: i + 1,
    chapter: s.k === 1 ? ++chapters : null,
    title: chapTitle(book, i),
  }));
}
const parts = new WeakMap<BookData, Part[]>();
/** The part of the book a section is (from 0). */
export function partOf(book: BookData, sec: number): Part {
  let all = parts.get(book);
  if (!all) parts.set(book, (all = contentsOf(book)));
  return all[sec];
}

/** The part of the book something is in, or none. */
export type Where = { [k in keyof Part]: Part[k] | null };
export const NOWHERE: Where = { section: null, chapter: null, title: null };

/** The EPUB CFIs of stretches of the book's text, null where there is none (Word, Markdown): an
 *  engine that fails takes nothing else the page is told with it. */
export const cfisOf = (core: Core, book: BookData, of: [Place, Place][]): Promise<(string | null)[]> =>
  of.length ? core.cfis(book.id, of).catch(() => of.map(() => null)) : Promise.resolve([]);

/** A place a CFI names, as the reader keeps its own: a chapter's head is its section's start. */
export const anchorOf = (strip: Strip, { sec, key, off }: Spot): Anchor =>
  strip.keyIndex.has(key) ? { key, off } : { leaf: 'sect', sec, off: 0 };

/** Where the reader is, `cols` in view: how far through the book (by the last, so that a
 *  spread that ends it is the end), the first one's page, from 1, and the part of the book
 *  it is in (none on the title page and after the text). */
export function whereabouts(strip: Strip, cols: number[]) {
  const first = strip.itemAt(cols[0]);
  const part = first && first.type !== 'title' && first.type !== 'colophon' ? partOf(strip.book, first.sec) : null;
  return {
    at: strip.frac(cols[cols.length - 1]),
    page: cols[0] + 1,
    pages: strip.N,
    ...(part ?? NOWHERE),
  };
}
