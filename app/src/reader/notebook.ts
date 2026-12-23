/** A book's notebook: its highlights, notes and marked paragraphs in reading order, as the
 *  contents list them and as they are exported. */
import type { BookData } from '../core/types';
import { quoteOf, type Annotation } from './annotations';
import type { Anchor } from './strip';
import { highlightNote, markNote, type FileNote } from './notesfile';
import { chapTitle } from './render';
import { readingOrder, type KeyIndex } from '../core/book';

/** One entry in a notebook: a highlight (with or without a note) or a marked paragraph.
 *  `at` is where it is in the book, independent of layout; `order` sorts a book's entries
 *  into reading order; `file` is the note as it is exported. */
export interface NoteEntry {
  kind: 'ann' | 'mark';
  id: string;
  sec: number;
  where: string;
  quote: string;
  note: string;
  color: number;
  at: Anchor;
  order: number;
  file: FileNote;
}

/** Everything the reader has added to a book, in reading order. */
export function notebookOf(
  book: BookData,
  keyIndex: KeyIndex,
  ownNotes: Annotation[],
  markedKeys: Iterable<string>,
): NoteEntry[] {
  const out: NoteEntry[] = [];
  for (const a of ownNotes) {
    if (a.lost) continue;
    // (a highlight over several blocks is listed where it begins)
    const first = a.ranges[0],
      hit = keyIndex.get(first.key);
    if (!hit) continue;
    out.push({
      kind: 'ann',
      id: a.id,
      sec: hit[0],
      where: chapTitle(book, hit[0]),
      quote: quoteOf(a),
      note: a.note,
      color: a.color,
      at: { key: first.key, off: first.s },
      order: readingOrder(hit[0], hit[1], first.s),
      file: highlightNote(book, keyIndex, a),
    });
  }
  for (const key of markedKeys) {
    const hit = keyIndex.get(key);
    if (!hit) continue;
    const b = book.sections[hit[0]].blocks[hit[1]];
    out.push({
      kind: 'mark',
      id: key,
      sec: hit[0],
      where: chapTitle(book, hit[0]),
      quote: b.t.replace(/\n/g, ' / '),
      note: '',
      color: 0,
      at: { key, off: 0 },
      order: readingOrder(hit[0], hit[1], 0),
      file: markNote(book, keyIndex, b),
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
