/** The book as the page around it is told of it, for an interface of its own: parts by their
 *  number in the contents, places by page and fraction, never the reader's own columns,
 *  sections from 0 and keys. */
import { tellPage } from '../core/embed';
import type { BookData, Core, Place, Spot } from '../core/types';
import { chapTitle } from './render';
import type { Anchor, Strip } from './strip';

/** An entry of the contents, counted from 1, and its chapter's number if it is a chapter. */
export interface Part {
  section: number;
  chapter: number | null;
  title: string;
}
const parts = new WeakMap<BookData, Part[]>();
export function contentsOf(book: BookData): Part[] {
  let all = parts.get(book);
  if (!all) {
    let chapters = 0;
    all = book.sections.map((s, i) => ({
      section: i + 1,
      chapter: s.k === 1 ? ++chapters : null,
      title: chapTitle(book, i),
    }));
    parts.set(book, all);
  }
  return all;
}
/** The part of the book a section is (from 0). */
export const partOf = (book: BookData, sec: number): Part => contentsOf(book)[sec];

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

let told = '',
  ended = false,
  tellT = 0;
/** Sends `progress`, and `end` the first time the last page is reached, a moment after the last
 *  change. `cfi` asks the engine for the CFI of the place. */
export function tellProgress(where: ReturnType<typeof whereabouts>, end: boolean, cfi: () => Promise<string | null>) {
  clearTimeout(tellT);
  const mine = (tellT = window.setTimeout(() => void tell(), 250));
  const tell = async () => {
    // (five decimals: the longest book has fewer than 100,000 pages)
    const here = { ...where, at: Math.round(where.at * 1e5) / 1e5, cfi: await cfi() };
    if (mine !== tellT) return;
    const now = JSON.stringify(here);
    if (now !== told) tellPage('progress', here);
    told = now;
    if (end && !ended) {
      ended = true;
      tellPage('end');
    }
  };
}
