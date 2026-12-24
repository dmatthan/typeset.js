/** Adds, removes and finds bookmarks, which are stored per book (`bm.<id>`). A bookmark has the
 *  place where its page begins (a block and an offset, which do not depend on the layout), the
 *  first words of the page with some context, and the time. The words are shown in the list. They
 *  are also used to find the place in another version of the book, as with a highlight. */
import { kv } from '../core/kv';
import type { BookData, Core, NoteAnchor } from '../core/types';
import { anchorOver, unmoved } from './annotations';
import type { Strip } from './strip';
import type { Reader } from './reader.svelte';

export interface Bookmark {
  id: string;
  key: string;
  off: number;
  quote: string;
  prefix: string;
  suffix: string;
  at: number;
}

/** The number of characters that a bookmark has of its page. */
const WORDS = 80;

export const loadBookmarks = (bookId: string) => kv.get<Bookmark[]>('bm.' + bookId, []);
export const saveBookmarks = (bookId: string, list: Bookmark[]) => kv.set('bm.' + bookId, list);

/** The place where the page at column `col` begins. Null if the page can have no bookmark: the
 *  title page, the end page and a column without text. */
export function markable(strip: Strip, col: number) {
  const a = strip.anchorAt(col);
  return a && 'key' in a && strip.keyIndex.has(a.key) ? a : null;
}

/** A bookmark for the page that begins at column `col`, or null if `markable` returns null. */
export function bookmarkAt(book: BookData, strip: Strip, col: number): Bookmark | null {
  const at = markable(strip, col);
  if (!at) return null;
  const h = strip.keyIndex.get(at.key)!;
  const t = book.sections[h[0]].blocks[h[1]].t;
  const { key, s: off, quote, prefix, suffix } = anchorOver(t, at.key, at.off, Math.min(t.length, at.off + WORDS));
  return {
    id: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ...{ key, off, quote, prefix, suffix },
    at: Date.now(),
  };
}

/** A bookmark's first words for the list, cut after a whole word, with an ellipsis. */
export const openingOf = (b: Bookmark) => (b.quote.length < WORDS ? b.quote : b.quote.replace(/\s+\S*$/, '') + '…');

/** The bookmarks on the columns `from` to `to`. */
export const bookmarksIn = (list: Bookmark[], strip: Strip, from: number, to: number) =>
  list.filter(b => {
    const col = strip.resolve({ key: b.key, off: b.off });
    return col >= from && col <= to;
  });

/** A bookmark as an anchor, by which `Core.place` finds it in the text again. */
export const anchorOfBookmark = (b: Bookmark): NoteAnchor => ({
  key: b.key,
  s: b.off,
  e: b.off + b.quote.length,
  quote: b.quote,
  prefix: b.prefix,
  suffix: b.suffix,
});

/** The bookmarks of the open book. */
export class Bookmarks {
  /** All stored bookmarks, in the order in which they were made. */
  list: Bookmark[] = $state([]);
  /** The ids of those whose text is not in this version of the book. */
  private lost = new Set<string>();

  constructor(private r: Reader) {}

  load(bookId: string) {
    this.list = loadBookmarks(bookId);
  }

  /** Looks for the bookmarks whose text has changed or moved, as `Annotations.place` does. One that
   *  is not found keeps its old place, for another version of the book, and is not shown. */
  async place(core: Core) {
    const { book, strip } = this.r;
    const off = this.list.filter(b => {
      const h = strip.keyIndex.get(b.key);
      return !unmoved(h && book.sections[h[0]].blocks[h[1]].t, anchorOfBookmark(b));
    });
    this.lost.clear();
    if (!off.length) return;
    const placed = await core.place(book.id, off.map(anchorOfBookmark));
    const now = new Map(off.map((b, i) => [b, placed[i]]));
    for (const [b, p] of now) if (p.how === 'lost') this.lost.add(b.id);
    this.list = this.list.map(b => {
      const p = now.get(b);
      return p && p.how !== 'lost' ? { ...b, key: p.key, off: p.s } : b;
    });
    saveBookmarks(book.id, this.list);
  }

  /** The bookmarks whose text is in this version of the book. Only these are shown. */
  here(): Bookmark[] {
    const { strip } = this.r;
    return this.list.filter(b => strip.keyIndex.has(b.key) && !this.lost.has(b.id));
  }

  /** The bookmarks on the columns in view. */
  inView(): Bookmark[] {
    const { M, cur } = this.r;
    return M ? bookmarksIn(this.here(), this.r.strip, cur, cur + M.N - 1) : [];
  }

  /** Whether the page in view has a bookmark or can have one (`markable`). */
  canMark(): boolean {
    const { opened, cur } = this.r;
    return !!opened && (this.inView().length > 0 || !!markable(opened.strip, cur));
  }

  /** Adds a bookmark for the page in view, or removes those that it has. */
  toggle() {
    const { book, strip, cur } = this.r;
    const here = this.inView();
    if (here.length) this.list = this.list.filter(b => !here.includes(b));
    else {
      const b = bookmarkAt(book, strip, cur);
      if (b) this.list = [...this.list, b];
    }
    saveBookmarks(book.id, this.list);
  }

  remove(id: string) {
    this.list = this.list.filter(b => b.id !== id);
    saveBookmarks(this.r.book.id, this.list);
  }
}
