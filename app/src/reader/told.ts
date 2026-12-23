/** The book as the page around it is told of it, for an interface of its own: parts by their
 *  number in the contents, places by page and fraction, never the reader's own columns,
 *  sections from 0 and keys. */
import type { BookData } from '../core/types';
import { chapTitle } from './render';
import type { Finder } from './find.svelte';
import type { Strip } from './strip';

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
    section: part?.section ?? null,
    chapter: part?.chapter ?? null,
    title: part?.title ?? null,
  };
}

/** How many matches the page is given: a common word has thousands, and no list shows them. */
const MOST = 1000;
/** What was found, for a list of the page's own: how many matches there are, and the first of
 *  them, each by its number (from 1), its words and where it is. */
export function findings(book: BookData, finder: Finder) {
  return {
    total: finder.total,
    results: finder.hits.slice(0, MOST).map((h, i) => ({ result: i + 1, ...partOf(book, h.sec), ...finder.around(h) })),
  };
}
