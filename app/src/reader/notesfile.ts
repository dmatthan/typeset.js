/** A reader's notes as they leave the reader: the one form both exports are written from
 *  (Markdown: notesmd.ts; W3C Web Annotations: webanno.ts). Each note carries where it is by
 *  its words as well as its place, so that it can be found again on the book. */
import { me, type Me } from '../core/identity';
import { shareOf, type KeyIndex } from '../core/book';
import type { BookData, NoteAnchor } from '../core/types';
import type { Annotation } from './annotations';

/** The form's name and version, written into the Markdown. */
const FORMAT = 'typeset-notes/1';

/** One note: where it is (as `NoteAnchor`), what it is, what it says. A highlight over several
 *  paragraphs has them all in `anchors`, in reading order, and the first at the top as well. */
export interface FileNote extends NoteAnchor {
  anchors?: NoteAnchor[];
  id: string;
  kind: 'highlight';
  color?: number;
  note?: string;
  created: number;
  updated: number;
}

/** Notes on one book, and whose they are. */
export interface NotesFile {
  format: typeof FORMAT;
  book: { id: string; title: string; author: string };
  from: Me;
  sent: number;
  notes: FileNote[];
}

export function notesFile({ id, title, author }: BookData, notes: FileNote[]): NotesFile {
  return {
    format: FORMAT,
    book: { id, title, author },
    from: me(),
    sent: Date.now(),
    notes,
  };
}

/** A note's words: each of its paragraphs' a blank line apart. */
export const passageOf = (n: FileNote) => (n.anchors ?? [n]).map(a => a.quote).join('\n\n');

/** A highlight, with its note. */
export function highlightNote(book: BookData, keyIndex: KeyIndex, a: Annotation): FileNote {
  const at = a.ranges.map(r => ({ ...r, pos: r.pos ?? shareOf(book, keyIndex, r.key) }));
  return {
    id: a.id,
    kind: 'highlight',
    ...at[0],
    anchors: at.length > 1 ? at : undefined,
    color: a.color,
    note: a.note || undefined,
    created: a.created,
    updated: a.updated,
  };
}
