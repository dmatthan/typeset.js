/** What a reader left in a book, carried to another version of it: the place,
 *  highlights and bookmarks, found again by their words. */
import { kv } from '../core/kv';
import type { BookData, Core, NoteAnchor } from '../core/types';
import type { Annotation } from './annotations';
import { loadBookmarks, saveBookmarks } from './bookmarks.svelte';

/** Where a block's text is, as an anchor that finds it again in another reading of the
 *  book: its words from `off`, and the words around them. */
function anchorAt(book: BookData, key: string, off: number): NoteAnchor | null {
  for (const s of book.sections)
    for (const b of s.blocks) {
      if (b.key !== key) continue;
      const t = b.t;
      const at = Math.min(Math.max(0, off), Math.max(0, t.length - 1));
      let e = Math.min(t.length, at + 48);
      const sp = t.indexOf(' ', e);
      if (sp > 0 && sp - at < 80) e = sp;
      if (e <= at) return null;
      return {
        key,
        s: at,
        e,
        quote: t.slice(at, e),
        prefix: t.slice(Math.max(0, at - 32), at),
        suffix: t.slice(e, e + 32),
      };
    }
  return null;
}

type Place = { key?: string; off?: number };

/** The place kept of `old` (a book as it was before), found again by its words in the book now
 *  kept as `to`; none if they are not there. */
async function placeAgain(core: Core, old: BookData, to: string) {
  const pos = kv.get<Place | null>('pos.' + old.id, null);
  const at = pos?.key && anchorAt(old, pos.key, pos.off ?? 0);
  if (!at) return;
  const [found] = await core.place(to, [at]);
  if (found && found.how !== 'lost') kv.set('pos.' + to, { key: found.key, off: found.s });
}

/** The place in a book read again (`old`: as it was read before), found again in it as it is
 *  now. Highlights and bookmarks find their words as it opens. */
export const carryPlace = (core: Core, old: BookData) => placeAgain(core, old, old.id);

/** One's own in `old`, added to what the book now kept as `to` has: its place unless it has
 *  one. Highlights and bookmarks are copied as they are, and find their words as the book
 *  opens. */
export async function carryOwn(core: Core, old: BookData, to: string) {
  const from = old.id;
  if (!kv.get('pos.' + to, null)) await placeAgain(core, old, to);
  const ann = kv.get<Annotation[]>('ann.' + to, []);
  kv.set('ann.' + to, joined(ann, kv.get<Annotation[]>('ann.' + from, [])));
  saveBookmarks(to, joined(loadBookmarks(to), loadBookmarks(from)));
}

/** Two lists as one, by id: one in both as the first has it. */
function joined<T extends { id: string }>(has: T[], add: T[]): T[] {
  const ids = new Set(has.map(a => a.id));
  return [...has, ...add.filter(a => !ids.has(a.id))];
}
