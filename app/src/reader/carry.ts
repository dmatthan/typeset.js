/** What a reader left in a book, carried to another version of it: the place, marked
 *  paragraphs, highlights and bookmarks, found again by their words. */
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

/** A place and marked paragraphs in `old` (an earlier reading or draft of a book), found
 *  again by their words in the book now kept as `to`; those not found are left out. */
export async function placeAgain(
  core: Core,
  old: BookData,
  to: string,
  pos: Place | null,
  markedKeys: string[],
): Promise<{ pos?: { key: string; off: number }; markedKeys: string[] }> {
  const anchors: NoteAnchor[] = [],
    what: ('pos' | 'mark')[] = [];
  if (pos?.key) {
    const a = anchorAt(old, pos.key, pos.off ?? 0);
    if (a) {
      anchors.push(a);
      what.push('pos');
    }
  }
  for (const k of markedKeys) {
    const a = anchorAt(old, k, 0);
    if (a) {
      anchors.push(a);
      what.push('mark');
    }
  }
  const out: { pos?: { key: string; off: number }; markedKeys: string[] } = { markedKeys: [] };
  if (!anchors.length) return out;
  (await core.place(to, anchors)).forEach((p, i) => {
    if (!p || p.how === 'lost') return;
    if (what[i] === 'pos') out.pos = { key: p.key, off: p.s };
    else out.markedKeys.push(p.key);
  });
  return out;
}

/** The place and marked paragraphs of a book read again (`old`: as it was read before),
 *  found again in it as it is now. Highlights and bookmarks find their words as it opens. */
export async function carryPlace(core: Core, old: BookData) {
  const id = old.id;
  const markedKeys = kv.get<string[]>('marks.' + id, []);
  const r = await placeAgain(core, old, id, kv.get<Place | null>('pos.' + id, null), markedKeys);
  if (r.pos) kv.set('pos.' + id, r.pos);
  if (markedKeys.length) kv.set('marks.' + id, r.markedKeys);
}

/** One's own in `old`, added to what the book now kept as `to` has: its place unless it has
 *  one. Highlights and bookmarks are copied as they are, and find their words as the book
 *  opens. */
export async function carryOwn(core: Core, old: BookData, to: string) {
  const from = old.id;
  const marked = kv.get<string[]>('marks.' + to, []);
  const found = await placeAgain(
    core,
    old,
    to,
    kv.get('pos.' + to, null) ? null : kv.get<Place | null>('pos.' + from, null),
    kv.get<string[]>('marks.' + from, []),
  );
  if (found.pos) kv.set('pos.' + to, found.pos);
  kv.set('marks.' + to, [...new Set([...marked, ...found.markedKeys])]);
  const ann = kv.get<Annotation[]>('ann.' + to, []);
  kv.set('ann.' + to, joined(ann, kv.get<Annotation[]>('ann.' + from, [])));
  saveBookmarks(to, joined(loadBookmarks(to), loadBookmarks(from)));
}

/** Two lists as one, by id: one in both as the first has it. */
function joined<T extends { id: string }>(has: T[], add: T[]): T[] {
  const ids = new Set(has.map(a => a.id));
  return [...has, ...add.filter(a => !ids.has(a.id))];
}
