/** Copies what the user stored for an earlier version of a book to the present one: the reading
 *  position, highlights and bookmarks. When the book opens, highlights and bookmarks are placed in
 *  its text again. */
import { keyIndexOf } from '../core/book';
import { kv } from '../core/kv';
import { usedElsewhere } from '../core/source';
import type { BookData, Core } from '../core/types';
import { anchorOver, type Annotation } from './annotations';
import { loadBookmarks, saveBookmarks } from './bookmarks.svelte';

/** The number of characters by which the reading position is found again. */
const WORDS = 48;

/** Finds the reading position of `old` in the book stored as `to`, by the text at that position. */
async function carryPosition(core: Core, old: BookData, to: string) {
  const pos = kv.get<{ key?: string; off?: number } | null>('pos.' + old.id, null);
  const hit = pos?.key ? keyIndexOf(old).get(pos.key) : undefined;
  if (!hit) return;
  const { key, t } = old.sections[hit[0]].blocks[hit[1]],
    off = Math.min(pos!.off ?? 0, Math.max(0, t.length - 1));
  if (!t) return;
  const [found] = await core.place(to, [anchorOver(t, key, off, Math.min(t.length, off + WORDS))]);
  if (found && found.how !== 'lost') kv.set('pos.' + to, { key: found.key, off: found.s });
}

/** Copies everything from `old` to the book stored as `id`, which keeps what it already has. Then
 *  deletes `old`, unless it is the same book or another URL on this site uses it. */
export async function carryOver(core: Core, old: BookData, id: string) {
  if (old.id === id) return carryPosition(core, old, id);
  if (!kv.get('pos.' + id, null)) await carryPosition(core, old, id);
  const notes = (id: string) => kv.get<Annotation[]>('ann.' + id, []);
  kv.set('ann.' + id, joined(notes(id), notes(old.id)));
  saveBookmarks(id, joined(loadBookmarks(id), loadBookmarks(old.id)));
  if (usedElsewhere(old.id)) return;
  await core.remove(old.id);
  for (const k of kv.keys('')) if (k.endsWith('.' + old.id)) kv.del(k);
}

/** Joins two lists. If both have an item with the same id, the one in the first is used. */
function joined<T extends { id: string }>(has: T[], add: T[]): T[] {
  const ids = new Set(has.map(a => a.id));
  return [...has, ...add.filter(a => !ids.has(a.id))];
}
