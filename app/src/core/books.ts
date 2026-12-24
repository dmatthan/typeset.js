/** The books that are open or stored. A book that was just imported is held in memory, and can be
 *  opened, until the browser has stored it (db.ts). If the browser cannot store it, it is held for
 *  as long as the page is open. */
import * as db from './db';
import type { Kept, Read } from './types';

const held = new Map<string, Read>();
const storing = new Map<string, Promise<void>>();

/** Holds an imported book and stores it. Resolves when it is stored, or rejects. */
export function hold(read: Read): Promise<void> {
  const { id } = read.kept;
  held.set(id, read);
  const stored = db.keep(read).then(() => {
    // The book may have been imported again in the meantime.
    if (held.get(id) === read) held.delete(id);
  });
  storing.set(id, stored);
  return stored;
}

/** The saved form of a book, which the engine loads. */
export async function saved(id: string): Promise<Uint8Array> {
  const b = held.get(id)?.saved ?? (await db.book(id).catch(() => undefined));
  if (!b) throw new Error('The stored copy of this book is missing.');
  return b;
}

/** Replaces the saved form of a book, after the sizes of its rich blocks were measured. */
export async function save(id: string, now: Uint8Array): Promise<void> {
  const h = held.get(id);
  if (h) h.saved = now;
  await storing.get(id);
  await db.putBook(id, now);
}

export const image = async (id: string, idx: number) =>
  held.get(id)?.images[idx] ?? (await db.image(id, idx).catch(() => undefined)) ?? null;

/** The list of the stored books, empty if the browser stores none. */
export const kept = (): Promise<Kept[]> => db.kept().catch(() => []);

export async function remove(id: string): Promise<void> {
  held.delete(id);
  await db.removeBook(id).catch(() => {});
}
