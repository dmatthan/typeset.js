/** Small per-user state (settings, places, highlights, bookmarks). Reads are synchronous from
 *  memory; writes go to localStorage in batches. Call `initKV` before anything reads. */
import { merge } from './merge';

const P = 'typeset.';
const mem = new Map<string, string>();
/** Changed and not yet written (null: deleted). */
const dirty = new Map<string, string | null>();
let flushT = 0;
/** Kept in localStorage, or on this page only: a book on a page that did not ask for its
 *  reader's place and notes to be remembered. */
let stored = false;

/** What is made of entries (highlights, bookmarks, settings), where two tabs
 *  may each have changed some. Everything else is one value: the last written stays. */
const ENTRIES = /^((ann|bm|seen)\..*|settings|themes|themeOpts)$/;

/** Each key as this tab last read or wrote it. Another tab may have written since: a
 *  write puts what this tab changed on what is there, not its own copy in its place. */
const known = new Map<string, string>();
function together(k: string, mine: string): string {
  const theirs = localStorage.getItem(P + k),
    base = known.get(k);
  if (theirs == null || theirs === base || !ENTRIES.test(k)) return mine;
  try {
    return JSON.stringify(merge(base && JSON.parse(base), JSON.parse(mine), JSON.parse(theirs)));
  } catch {
    return mine; // (what is there is damaged)
  }
}

/** Reads the stored keys that end in `suffix`, but for those changed here since. */
function read(suffix = '') {
  if (!stored) return;
  try {
    const keys = Object.keys(localStorage)
      .filter(k => k.startsWith(P))
      .map(k => k.slice(P.length));
    for (const k of new Set([...keys, ...known.keys()])) {
      if (!k.endsWith(suffix) || dirty.has(k)) continue;
      const v = localStorage.getItem(P + k);
      for (const m of [known, mem]) v == null ? m.delete(k) : m.set(k, v);
    }
  } catch {
    /* storage unavailable */
  }
}

function write(k: string, v: string | null) {
  if (v == null) {
    localStorage.removeItem(P + k);
    known.delete(k);
  } else {
    localStorage.setItem(P + k, together(k, v));
    known.set(k, v);
  }
}

/** Reads what is stored (`memory`: nothing is, nor will be). */
export function initKV(opts: { memory?: boolean } = {}) {
  stored = !opts.memory;
  read();
}

/** Writes what has changed: a moment after each change, and as the page is hidden or left
 *  (reader.svelte.ts). What could not be written (a browser's storage is full, or off) is held
 *  here, and tried with every write. */
export function flushKV() {
  clearTimeout(flushT);
  for (const [k, v] of dirty)
    try {
      if (stored) write(k, v);
      dirty.delete(k);
    } catch {
      /* (each on its own: a value there is no room for keeps no other from being written) */
    }
}

/** What is kept about a book, read again: another tab may have changed it. Only while
 *  nothing here holds any of it (before the book opens). */
export function readAgain(bookId: string) {
  flushKV();
  read('.' + bookId);
}

function touch(k: string, v: string | null) {
  dirty.set(k, v);
  clearTimeout(flushT);
  flushT = window.setTimeout(flushKV, 250);
}

export const kv = {
  get<T>(k: string, d: T): T {
    const v = mem.get(k);
    if (v == null) return d;
    try {
      return JSON.parse(v) as T;
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    const s = JSON.stringify(v);
    if (mem.get(k) === s) return;
    mem.set(k, s);
    touch(k, s);
  },
  /** Keys starting with `prefix`. */
  keys(prefix: string): string[] {
    const out: string[] = [];
    for (const k of mem.keys()) if (k.startsWith(prefix)) out.push(k);
    return out;
  },
  del(k: string) {
    if (!mem.has(k)) return;
    mem.delete(k);
    touch(k, null);
  },
};
