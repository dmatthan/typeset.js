/** The notebook of a book: the highlights and their notes in reading order, for the contents and
 *  for export. */
import type { BookData, NoteAnchor } from '../core/types';
import { quoteOf, type Annotation } from './annotations';
import type { Anchor } from './strip';
import { chapTitle } from './render';
import { readingOrder, type KeyIndex } from '../core/book';

/** A highlight in the notebook, with or without a note. `at` is its place in the text, and `order`
 *  a number that sorts the entries into reading order. */
export interface NoteEntry {
  id: string;
  sec: number;
  where: string;
  quote: string;
  note: string;
  color: number;
  at: Anchor;
  order: number;
  ranges: NoteAnchor[];
  created: number;
  updated: number;
}

/** The text of a highlight as it is in the book, with a blank line between paragraphs. */
export const passageOf = (e: NoteEntry) => e.ranges.map(r => r.quote).join('\n\n');

/** The highlights of a book in reading order, without those whose text was not found. */
export function notebookOf(book: BookData, keyIndex: KeyIndex, ownNotes: Annotation[]): NoteEntry[] {
  const out: NoteEntry[] = [];
  for (const a of ownNotes) {
    if (a.lost) continue;
    // A highlight over several blocks is listed at its first.
    const first = a.ranges[0],
      hit = keyIndex.get(first.key);
    if (!hit) continue;
    out.push({
      id: a.id,
      sec: hit[0],
      where: chapTitle(book, hit[0]),
      quote: quoteOf(a),
      note: a.note,
      color: a.color,
      at: { key: first.key, off: first.s },
      order: readingOrder(hit[0], hit[1], first.s),
      ranges: a.ranges,
      created: a.created,
      updated: a.updated,
    });
  }
  return out.sort((a, z) => a.order - z.order);
}

/** Text for the filter of the contents: without differences in case, accents, quotation marks and
 *  dashes. The search in the book does the same in the engine (find.rs). */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―]/g, '-');
}
