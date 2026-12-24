// The books stored in this browser, in IndexedDB. Only the page reads and writes them. It passes a
// book to the engine when the engine needs it (books.ts).
import type { Kept, Read } from './types';

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    // Versions before 0.5 stored data in `covers` and `sources`. It is removed with its book.
    const q = indexedDB.open('typeset', 4);
    q.onupgradeneeded = () => {
      const d = q.result;
      for (const s of ['books', 'meta', 'covers', 'images', 'sources'])
        if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  }));
}

function tx<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return all([store], mode, s => f(s(store)));
}
/** Runs `f` on several stores in one transaction, so either all of its changes are made or none. */
async function all<T>(
  stores: string[],
  mode: IDBTransactionMode,
  f: (s: (name: string) => IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    const r = f(name => t.objectStore(name));
    t.oncomplete = () => res(r.result);
    t.onerror = () => rej(t.error);
    // The transaction can be aborted without an error, for example when storage is full or the
    // browser closes the database.
    t.onabort = () => rej(t.error ?? new Error('The browser aborted the transaction.'));
  });
}

export async function kept(): Promise<Kept[]> {
  return (await tx<Kept[] | undefined>('meta', 'readonly', s => s.get('library'))) || [];
}

/** Changes the value of `key` in `meta`. The value is read and written in one transaction, so that
 *  of two changes made at the same time, in one tab or in two, neither is lost. */
async function change<T>(key: string, f: (was: T | undefined) => T): Promise<void> {
  await tx<T | undefined>('meta', 'readwrite', s => changing(s, key, f));
}
function changing<T>(s: IDBObjectStore, key: string, f: (was: T | undefined) => T): IDBRequest<T | undefined> {
  const q = s.get(key);
  q.onsuccess = () => s.put(f(q.result), key);
  return q;
}

const imagesOf = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);
export const image = (id: string, idx: number) =>
  tx<Read['images'][number] | undefined>('images', 'readonly', s => s.get(`${id}/${idx}`));
export const book = (id: string) => tx<Uint8Array | undefined>('books', 'readonly', s => s.get(id));
export const putBook = (id: string, saved: Uint8Array) => tx('books', 'readwrite', s => s.put(saved, id));

/** Stores an imported book: the book, its images (in place of those from an earlier import) and its
 *  entry in the list. */
export const keep = ({ kept: k, saved, images }: Read) =>
  all<Kept[] | undefined>(['books', 'images', 'meta'], 'readwrite', s => {
    s('books').put(saved, k.id);
    s('images').delete(imagesOf(k.id));
    images.forEach((im, i) => im && s('images').put(im, `${k.id}/${i}`));
    return changing<Kept[]>(s('meta'), 'library', list => [...(list ?? []).filter(e => e.id !== k.id), k]);
  });

/** Removes a book, its images and its entry in the list. */
export const removeBook = (id: string) =>
  all<Kept[] | undefined>(['books', 'sources', 'covers', 'images', 'meta'], 'readwrite', s => {
    for (const store of ['books', 'sources', 'covers']) s(store).delete(id);
    s('images').delete(imagesOf(id));
    return changing<Kept[]>(s('meta'), 'library', list => (list ?? []).filter(e => e.id !== id));
  });

/** How long a book is stored if the page did not set `remember`, in ms. A visit within that time
 *  does not import it again. */
const PASSING = 86_400_000;

/** Records that a book was imported, and removes the books that have expired. A book is stored
 *  permanently if `keep` is set, or if it was already stored permanently (`before` lists the books
 *  stored before the import). Any other book expires `PASSING` ms after its last import. */
export async function visited(id: string, keep: boolean, before: Kept[]) {
  const now = Date.now(),
    here = before.some(e => e.id === id);
  let old: string[] = [];
  await change<Record<string, number>>('passing', was => {
    const p = { ...was };
    if (keep) delete p[id];
    else if (p[id] || !here) p[id] = now;
    old = Object.keys(p).filter(k => now - p[k] > PASSING);
    for (const k of old) delete p[k];
    return p;
  });
  for (const k of old) await removeBook(k);
}
