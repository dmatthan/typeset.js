// The books kept in this browser, in IndexedDB, read and written by the page (their list and
// their images: nothing there needs the engine) and by the engine's workers (books as they
// are imported and opened).
import type { Kept } from './types';

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    // (`covers` and `sources`: kept by versions before 0.5, and removed with their books)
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

export async function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const r = f(t.objectStore(store));
    t.oncomplete = () => res(r.result);
    t.onerror = () => rej(t.error);
    // (aborted without an error of its own: storage full, or the browser closing it)
    t.onabort = () => rej(t.error ?? new Error('The browser stopped saving.'));
  });
}

export async function kept(): Promise<Kept[]> {
  return (await tx<Kept[] | undefined>('meta', 'readonly', s => s.get('library'))) || [];
}

/** Changes to what `meta` holds under `key`: read and written in one transaction, so that
 *  of two at once, in one tab or two, neither is lost. */
async function change<T>(key: string, f: (was: T | undefined) => T): Promise<void> {
  await tx<T | undefined>('meta', 'readwrite', s => {
    const q = s.get(key);
    q.onsuccess = () => s.put(f(q.result), key);
    return q;
  });
}
/** Changes to the list of the books kept. */
export const changeList = (f: (list: Kept[]) => Kept[]) => change<Kept[]>('library', list => f(list ?? []));

export async function image(id: string, idx: number) {
  const v = await tx<{ mime: string; bytes: Uint8Array } | undefined>('images', 'readonly', s => s.get(`${id}/${idx}`));
  return v ? { mime: v.mime, bytes: v.bytes.slice().buffer } : null;
}

/** A book and everything kept with it: its model, its images, its place in the list. */
export async function removeBook(id: string) {
  await tx('books', 'readwrite', s => s.delete(id));
  await tx('sources', 'readwrite', s => s.delete(id));
  await tx('covers', 'readwrite', s => s.delete(id));
  await tx('images', 'readwrite', s => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`)));
  await changeList(list => list.filter(e => e.id !== id));
}

/** How long a book opened where its reader is not remembered stays (a page read again the
 *  same day finds it). */
const PASSING = 86_400_000;

/** A book opened in another site's page: kept for good if its reader is remembered there
 *  (`keep`) or it was here before, else gone some time after its last opening, when
 *  another book opens. */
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
