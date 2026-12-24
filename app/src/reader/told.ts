/** Describes places in the book in the form in which they are sent to the host page: parts by their
 *  number in the contents, and positions by page and fraction. The reader's own columns, section
 *  indices and block keys are not sent. */
import { tellPage } from '../core/embed';
import type { BookData, Core, Place, Spot } from '../core/types';
import { chapTitle } from './render';
import type { Anchor, Strip } from './strip';

/** An entry of the contents. `section` counts from 1, and `chapter` is the chapter's number, or
 *  null if the section is not a chapter. */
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
/** The entry of the contents for a section (from 0). */
export const partOf = (book: BookData, sec: number): Part => contentsOf(book)[sec];

/** The entry that a place is in, or `NOWHERE` if it is in none. */
export type Where = { [k in keyof Part]: Part[k] | null };
export const NOWHERE: Where = { section: null, chapter: null, title: null };

/** The EPUB CFIs of ranges of the text, null for those that have none (Word, Markdown). If the
 *  engine fails they are all null, so that the rest of the message is still sent. */
export const cfisOf = (core: Core, book: BookData, of: [Place, Place][]): Promise<(string | null)[]> =>
  of.length ? core.cfis(book.id, of).catch(() => of.map(() => null)) : Promise.resolve([]);

/** The anchor for a place that a CFI names. For a chapter's head it is the start of the section. */
export const anchorOf = (strip: Strip, { sec, key, off }: Spot): Anchor =>
  strip.keyIndex.has(key) ? { key, off } : { leaf: 'sect', sec, off: 0 };

/** The current position, with the columns `cols` in view. `at` is that of the last column, so that
 *  it is 1 when a spread shows the end of the book. `page` is that of the first, from 1. On the
 *  title page and the end page, the entry of the contents is `NOWHERE`. */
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
/** Sends `progress` 250 ms after the last change, and `end` the first time that the last page is
 *  reached. `cfi` gets the CFI of the place from the engine. */
export function tellProgress(where: ReturnType<typeof whereabouts>, end: boolean, cfi: () => Promise<string | null>) {
  clearTimeout(tellT);
  const mine = (tellT = window.setTimeout(() => void tell(), 250));
  const tell = async () => {
    // Five decimals are enough, because the longest book has fewer than 100,000 pages.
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
