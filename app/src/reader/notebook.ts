/** A book's notebook: its highlights, notes and marked paragraphs in reading order, as the
 *  contents list them (and the app's library, from the copy it keeps:
 *  `reader.onNotebook`). */
import type { BookData } from '../core/types';
import { quoteOf, type Annotation } from './annotations';
import type { Anchor } from './strip';
import { fileNotes, FORMAT, passageOf, type FileNote } from './feedback';
import { me } from '../core/identity';
import type { MdBook } from './notesmd';
import { chapTitle } from './render';
import { readingOrder, type KeyIndex } from '../core/book';

/** One entry in a notebook: a highlight (with or without a note) or a marked paragraph.
 *  `at` is where it is in the book, independent of layout; `order` sorts a book's entries
 *  into reading order; `file` is the note as it travels (in a notes file, or a Markdown
 *  export that can be put back on the book). */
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
  file?: FileNote;
}

/** Everything the reader has added to a book, in reading order. */
export function notebookOf(
  book: BookData,
  keyIndex: KeyIndex,
  ownNotes: Annotation[],
  markedKeys: Iterable<string>,
): NoteEntry[] {
  const out: NoteEntry[] = [];
  const files = new Map(fileNotes(book, ownNotes, markedKeys, keyIndex).map(f => [f.id, f]));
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
      file: files.get(a.id),
    });
  }
  for (const key of markedKeys) {
    const hit = keyIndex.get(key);
    if (!hit) continue;
    out.push({
      kind: 'mark',
      id: key,
      sec: hit[0],
      where: chapTitle(book, hit[0]),
      quote: book.sections[hit[0]].blocks[hit[1]].t.replace(/\n/g, ' / '),
      note: '',
      color: 0,
      at: { key, off: 0 },
      order: readingOrder(hit[0], hit[1], 0),
      file: files.get('m:' + key),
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

/** A book's notebook entries as Markdown that can be put back on the book
 *  (`notesmd.ts`). Entries from a digest written before notes carried their anchors get
 *  one made from what the digest has (exact on the same book). */
export function markdownOf(book: { id: string; title: string; author: string }, items: NoteEntry[]): MdBook {
  const m = me();
  const entries = items.map(it => {
    const shown = it.quote.replace(/ \/ /g, '\n');
    const key = 'key' in it.at ? it.at.key : '';
    const s = 'key' in it.at ? it.at.off : 0;
    const file: FileNote = it.file ?? {
      id: it.kind === 'mark' ? 'm:' + key : it.id,
      kind: it.kind === 'mark' ? 'mark' : 'highlight',
      key,
      s,
      e: s + shown.length,
      quote: shown,
      prefix: '',
      suffix: '',
      color: it.color || undefined,
      note: it.note || undefined,
      created: 0,
      updated: 0,
    };
    // (a highlight: all its words, each paragraph's a blank line apart)
    return { where: it.where, shown: it.kind === 'ann' ? passageOf(file) : shown, file };
  });
  return { file: { format: FORMAT, book, from: { id: m.id, name: m.name }, sent: Date.now() }, entries };
}
