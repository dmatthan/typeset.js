/** The library's copy of each book's notebook (its digest), so the library can list every
 *  book's at once without opening them. The reader tells the app when a book's notebook
 *  changes (`reader.onNotebook`); the copy is the app's, kept as `nb.<book id>`. */
import type { BookData } from '../../core/types';
import { kv } from '../../core/kv';
import type { NoteEntry } from '../../reader/notebook';

/** What the library keeps of a book's notebook. */
export interface Digest {
  title: string;
  author: string;
  updated: number;
  items: NoteEntry[];
}

/** A book's notebook kept for the library (none kept for an empty one). */
export function saveDigest(book: BookData, items: NoteEntry[]) {
  const k = 'nb.' + book.id;
  if (!items.length) {
    kv.del(k);
    return;
  }
  kv.set(k, { title: book.title, author: book.author, updated: Date.now(), items } satisfies Digest);
}

/** Whether the library has a book's notebook (a book opened before it kept one has not). */
export const hasDigest = (id: string) => kv.get('nb.' + id, null) !== null;

/** Every book's digest, by book id. */
export function digests(): Map<string, Digest> {
  const out = new Map<string, Digest>();
  for (const k of kv.keys('nb.')) {
    const d = kv.get<Digest | null>(k, null);
    if (d?.items?.length) out.set(k.slice(3), d);
  }
  return out;
}
