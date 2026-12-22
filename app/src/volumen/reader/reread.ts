/** A book read again by a newer importer: its notes, marks and place carried over to the
 *  new reading. */
import type { BookData, Core, LibEntry } from '../../core/types';
import { IMPORTER_VERSION } from '../../core/types';
import { kv } from '../../core/kv';
import { keyIndexOf, type KeyIndex } from '../../core/book';
import { Annotations } from '../../reader/annotations';
import { placeAgain, type Place } from '../../reader/carry';
import { notebookOf } from '../../reader/notebook';
import { saveDigest } from './digests';

/** A book read by an earlier importer than this one. */
export const stale = (e: LibEntry) => (e.importer ?? 0) < IMPORTER_VERSION;

/** One's own highlights placed on a book's words as they are now, and the library's copy
 *  of its notebook made again. */
export async function placeOwnNotes(
  core: Core,
  book: BookData,
  keyIndex: KeyIndex = keyIndexOf(book),
): Promise<Annotations> {
  const ownNotes = new Annotations(book, keyIndex);
  await ownNotes.place(core);
  saveDigest(book, notebookOf(book, keyIndex, ownNotes.list, kv.get<string[]>('marks.' + book.id, [])));
  return ownNotes;
}

/** Reads a book again from its kept file with the importer as it is now (a later one sets
 *  more of what the publisher made: rich blocks, the publisher's styles). The reader's
 *  place and marked paragraphs go with it, found again by their words; highlights and
 *  bookmarks find theirs as the book opens (annotations.ts, bookmarks.svelte.ts), and the
 *  library's notebook is made again. */
export async function reread(core: Core, e: LibEntry): Promise<LibEntry> {
  const id = e.id;
  const old = await core.open(id);
  const markedKeys = kv.get<string[]>('marks.' + id, []);
  const fresh = await core.reimport(id);
  const r = await placeAgain(core, old, id, kv.get<Place | null>('pos.' + id, null), markedKeys);
  if (r.pos) kv.set('pos.' + id, r.pos);
  if (markedKeys.length) kv.set('marks.' + id, r.markedKeys);
  await placeOwnNotes(core, await core.open(id));
  return fresh;
}
