/** The books this page has open or kept: a book just read is held here, and can be read at once,
 *  until the browser has stored it (db.ts); where the browser refuses, for as long as the page
 *  is there. Nothing else asks where a book is. */
import * as db from './db';
import type { Kept, Read } from './types';

const held = new Map<string, Read>();
const storing = new Map<string, Promise<void>>();

/** Holds a book just read. Gives when it is stored; fails if it cannot be. */
export function hold(read: Read): Promise<void> {
  const { id } = read.kept;
  held.set(id, read);
  const stored = db.keep(read).then(() => {
    // (unless it was read again meanwhile)
    if (held.get(id) === read) held.delete(id);
  });
  storing.set(id, stored);
  return stored;
}

/** The book as the engine takes it. */
export async function saved(id: string): Promise<Uint8Array> {
  const b = held.get(id)?.saved ?? (await db.book(id).catch(() => undefined));
  if (!b) throw new Error('This book is no longer kept in this browser.');
  return b;
}

/** The book as it is now (its rich blocks measured), in place of the one saved. */
export async function save(id: string, now: Uint8Array): Promise<void> {
  const h = held.get(id);
  if (h) h.saved = now;
  await storing.get(id);
  await db.putBook(id, now);
}

export const image = async (id: string, idx: number) =>
  held.get(id)?.images[idx] ?? (await db.image(id, idx).catch(() => undefined)) ?? null;

/** The list of the books stored; none where the browser stores none. */
export const kept = (): Promise<Kept[]> => db.kept().catch(() => []);

export async function remove(id: string): Promise<void> {
  held.delete(id);
  await db.removeBook(id).catch(() => {});
}
