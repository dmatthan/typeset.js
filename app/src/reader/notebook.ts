/** A book's notebook: its highlights and their notes in reading order, as the contents list
 *  them and as they are exported. */
import type { BookData, NoteAnchor } from '../core/types';
import { quoteOf, type Annotation } from './annotations';
import type { Anchor } from './strip';
import { chapTitle } from './render';
import { readingOrder, type KeyIndex } from '../core/book';

/** One entry in a notebook: a highlight, with or without a note.
 *  `at` is where it is in the book, independent of layout; `order` sorts a book's entries
 *  into reading order. */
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

/** A highlight's words as the book has them, each of its paragraphs a blank line apart. */
export const passageOf = (e: NoteEntry) => e.ranges.map(r => r.quote).join('\n\n');

/** Everything the reader has added to a book, in reading order. */
export function notebookOf(book: BookData, keyIndex: KeyIndex, ownNotes: Annotation[]): NoteEntry[] {
  const out: NoteEntry[] = [];
  for (const a of ownNotes) {
    if (a.lost) continue;
    // (a highlight over several blocks is listed where it begins)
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

/** Text as find matches it: case, accents, curly quotes and dashes folded away. */
export function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”‟″]/g, '"')
    .replace(/[‐-―]/g, '-');
}
