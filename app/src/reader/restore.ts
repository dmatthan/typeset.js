/** One's own notes put back on a book from a notes file. */
import type { BookData, Core } from '../core/types';
import { kv } from '../core/kv';
import { keyIndexOf } from '../core/book';
import { count } from '../core/say';
import { Annotations, type Annotation } from './annotations';
import { me } from '../core/identity';
import { anchorsOf, type FileNote, type NotesFile } from './feedback';
import { notebookOf } from './notebook';
import { loadBookmarks, saveBookmarks } from './bookmarks.svelte';

/** Whether a notes file is this reader's own (an export, or a copy from another device of
 *  theirs): put back as their notes, not shown as someone's feedback. */
export const isMine = (f: NotesFile) => f.from.id === me().id;

const annotationOf = (n: FileNote): Annotation => ({
  id: n.id,
  ranges: anchorsOf(n).map(a => ({ ...a, prefix: a.prefix ?? '', suffix: a.suffix ?? '' })),
  color: n.color ?? 1,
  note: n.note ?? '',
  react: n.react,
  created: n.created || Date.now(),
  updated: n.updated || Date.now(),
});
const anchorOf = (n: FileNote) => ({
  key: n.key,
  s: n.s,
  e: n.e,
  quote: n.quote,
  prefix: n.prefix ?? '',
  suffix: n.suffix ?? '',
  pos: n.pos,
});

/** One's own notes put back on a book: highlights merged (by id) and found in its text
 *  (exactly on the same book; by their words on another version of it), marked
 *  paragraphs and bookmarks found by their opening words. `ownNotes` and `markedKeys` are the
 *  book's own, saved as they change (bookmarks are read and saved here: `bm.<id>`).
 *  Returns how many came back and how many were not found. */
export async function restoreInto(
  f: NotesFile,
  book: BookData,
  core: Core,
  ownNotes: Annotations,
  markedKeys: Set<string>,
) {
  const fresh = ownNotes.merge(f.notes.filter(n => n.kind === 'highlight').map(annotationOf));
  await ownNotes.place(core);
  const ids = new Set(fresh.map(a => a.id));
  let lost = ownNotes.list.filter(a => ids.has(a.id) && a.lost).length;
  let back = fresh.length - lost + (fresh.updated ?? 0);
  const mk = f.notes.filter(n => n.kind === 'mark');
  if (mk.length) {
    const placed = await core.place(book.id, mk.map(anchorOf));
    for (const p of placed) {
      if (p && p.how !== 'lost') {
        if (!markedKeys.has(p.key)) {
          markedKeys.add(p.key);
          back++;
        }
      } else lost++;
    }
    kv.set('marks.' + book.id, [...markedKeys]);
  }
  const bk = f.notes.filter(n => n.kind === 'bookmark');
  if (bk.length) {
    const list = loadBookmarks(book.id),
      placed = await core.place(book.id, bk.map(anchorOf));
    placed.forEach((p, i) => {
      if (!p || p.how === 'lost') {
        lost++;
        return;
      }
      if (list.some(b => b.id === bk[i].id || (b.key === p.key && b.off === p.s))) return;
      list.push({
        id: bk[i].id,
        key: p.key,
        off: p.s,
        quote: bk[i].quote,
        prefix: bk[i].prefix ?? '',
        suffix: bk[i].suffix ?? '',
        at: bk[i].created || Date.now(),
      });
      back++;
    });
    saveBookmarks(book.id, list);
  }
  return { back, lost };
}

/** The same for a book that is not open; with the book, and its notebook as it is now
 *  (for whoever keeps a copy of it). */
export async function restoreOwn(f: NotesFile, bookId: string, core: Core) {
  const book = await core.open(bookId);
  const keyIndex = keyIndexOf(book);
  const ownNotes = new Annotations(book, keyIndex);
  const markedKeys = new Set(kv.get<string[]>('marks.' + bookId, []));
  const r = await restoreInto(f, book, core, ownNotes, markedKeys);
  return { ...r, book, entries: notebookOf(book, keyIndex, ownNotes.list, markedKeys) };
}

/** What came back, said plainly. */
export function restored(title: string, r: { back: number; lost: number }) {
  if (!r.back && !r.lost) return `Your notes on “${title}” are all here already.`;
  return `${count(r.back, 'of your notes', 'of your notes')} put back on “${title}”${r.lost ? `; ${count(r.lost, 'was', 'were')} not found in this version` : ''}.`;
}
