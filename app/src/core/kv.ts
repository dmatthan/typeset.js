/** Small per-user state: settings, reading positions, highlights and bookmarks. Reads are
 *  synchronous, from memory. Writes go to localStorage in batches. Call `initKV` before the first
 *  read. */
import { merge } from './merge';

const P = 'typeset.';
const mem = new Map<string, string>();
/** The changes that are not written yet. Null means deleted. */
const dirty = new Map<string, string | null>();
let flushT = 0;
/** Whether the state is stored in localStorage. If the page did not set `remember`, it is kept only
 *  in memory. */
let stored = false;

/** The keys whose values are collections (highlights, bookmarks, settings), of which two tabs may
 *  each have changed some entries. Of any other key, the value written last is kept. */
const ENTRIES = /^((ann|bm|seen)\..*|settings|themes|themeOpts)$/;

/** The value of each key as this tab last read or wrote it. If another tab has written the key
 *  since, the two changes are merged with this value as their base. */
const known = new Map<string, string>();
function together(k: string, mine: string): string {
  const theirs = localStorage.getItem(P + k),
    base = known.get(k);
  if (theirs == null || theirs === base || !ENTRIES.test(k)) return mine;
  try {
    return JSON.stringify(merge(base && JSON.parse(base), JSON.parse(mine), JSON.parse(theirs)));
  } catch {
    return mine; // The stored value is damaged.
  }
}

/** Reads the stored keys that end in `suffix`, except those with a change not written yet. */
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

/** Reads the stored state. With `memory`, nothing is read, and nothing will be stored. */
export function initKV(opts: { memory?: boolean } = {}) {
  stored = !opts.memory;
  read();
}

/** Writes the changes. It runs 250 ms after the last change, and when the page is hidden or left
 *  (reader.svelte.ts). A change that cannot be written, because storage is full or turned off,
 *  stays in memory and is tried again with every write. */
export function flushKV() {
  clearTimeout(flushT);
  for (const [k, v] of dirty)
    try {
      if (stored) write(k, v);
      dirty.delete(k);
    } catch {
      /* The other keys are still written, since a smaller value may fit. */
    }
}

/** Reads the stored state of a book again, because another tab may have changed it. It has to be
 *  called before the book opens, when nothing on the page uses that state yet. */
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
  /** The keys that start with `prefix`. */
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
