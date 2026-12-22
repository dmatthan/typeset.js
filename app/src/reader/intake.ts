/** Notes files taken in: dropped on the library or the open book, picked, or collected
 *  from the sharing service. One's own notes go back on their books (an export, or a copy
 *  from another device); another reader's are kept as feedback on theirs, placed beside
 *  the text at once if that book is open, else when it next opens. What happened is said
 *  plainly. */
import type { BookData, Core } from '../core/types';
import { count } from '../core/say';
import { parseNotes, receive, targetOf, type Feedback, type NotesFile } from './feedback';
import type { Annotations } from './annotations';
import type { NoteEntry } from './notebook';
import { isMine, restoreInto, restoreOwn, restored } from './restore';

/** A book's notebook as it is now (one's own notes put back on a book not open). */
export interface BookNotebook {
  book: BookData;
  entries: NoteEntry[];
}

/** The book open in the reader, whose notes are live. */
export interface OpenBook {
  book: BookData;
  ownNotes: Annotations;
  markedKeys: Set<string>;
  readersNotes: Feedback;
}

/** Takes notes files in. `names` name the files, for the message about any that were not
 *  notes. `changed`: something was put back or added; `notebooks`: the books not open that
 *  one's own notes went back on, with their notebooks as they are now (for whoever keeps a
 *  copy of them). */
export async function takeNotes(
  core: Core,
  texts: string[],
  library: { id: string; title: string }[],
  open?: OpenBook,
  names: string[] = [],
): Promise<{ said: string; changed: boolean; notebooks: BookNotebook[] }> {
  // every file read first: a folder from a dozen readers is one import, said once
  const files: NotesFile[] = [],
    bad: string[] = [];
  let why = '';
  const meta = open ? { id: open.book.id, title: open.book.title, author: open.book.author } : undefined;
  texts.forEach((t, i) => {
    const r = parseNotes(t, meta);
    if (typeof r === 'string') {
      bad.push(names[i] ?? r);
      why = r;
    } else files.push(...r);
  });
  if (!files.length)
    return { said: texts.length === 1 ? why : 'None of these files are notes.', changed: false, notebooks: [] };

  const said: string[] = [];
  const theirs = new Map<string, { title: string; readers: Map<string, string>; notes: number }>();
  const missing = new Map<string, number>();
  const notebooks: BookNotebook[] = [];
  let found = 0,
    changed = false;
  for (const f of files) {
    // (notes for the open book's title are for it, whichever draft they were made on)
    const t = open && targetOf(f, [open.book]) ? open.book : targetOf(f, library);
    if (!t) {
      missing.set(f.book.title, (missing.get(f.book.title) ?? 0) + 1);
      continue;
    }
    found++;
    const live = open && t.id === open.book.id ? open : null;
    if (isMine(f)) {
      try {
        if (live) said.push(restored(t.title, await restoreInto(f, live.book, core, live.ownNotes, live.markedKeys)));
        else {
          const own = await restoreOwn(f, t.id, core);
          notebooks.push({ book: own.book, entries: own.entries });
          said.push(restored(t.title, own));
        }
        changed = true;
      } catch (e) {
        said.push(`Your notes on “${t.title}” could not be put back: ${(e as Error).message}`);
      }
      continue;
    }
    if (!(live ? live.readersNotes.add(f) : receive(f, t.id))) continue;
    changed = true;
    const b = theirs.get(t.id) ?? { title: t.title, readers: new Map<string, string>(), notes: 0 };
    b.readers.set(f.from.id, f.from.name || 'A reader');
    b.notes += f.notes.length;
    theirs.set(t.id, b);
  }

  for (const [id, b] of theirs) {
    const who = b.readers.size === 1 ? [...b.readers.values()][0] : count(b.readers.size, 'reader', 'readers');
    if (open && id === open.book.id) {
      await open.readersNotes.place(core);
      const rs = open.readersNotes.list().filter(x => b.readers.has(x.id));
      const placed = rs.reduce((k, x) => k + x.count, 0),
        lost = rs.reduce((k, x) => k + x.lost, 0);
      said.push(`Notes from ${who}: ${placed} placed${lost ? `, ${lost} not found in this version` : ''}.`);
    } else
      said.push(
        `Notes from ${who} on “${b.title}”: ${count(b.notes, 'note', 'notes')}. Open the book to see them beside the text.`,
      );
  }
  if (found && !said.length) said.push('These notes are here already.');
  for (const [title, k] of missing)
    said.push(
      `${count(k, 'file is', 'files are')} for “${title}”, which is not in your library: add the book, then the notes again.`,
    );
  if (bad.length)
    said.push(
      `${count(bad.length, 'file was', 'files were')} not notes${bad.length <= 3 ? ` (${bad.join(', ')})` : ''}.`,
    );
  return { said: said.join(' '), changed, notebooks };
}
