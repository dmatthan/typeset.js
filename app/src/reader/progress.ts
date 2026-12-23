/** How much of the open book this reader has read: the paragraphs they have seen (a page read
 *  once it has stayed in view a moment), which the contents show by the chapter. Kept per
 *  book (`seen.<id>`). The reader's (`reader.progress`). */
import { kv } from '../core/kv';
import { F, FIELDS } from './strip';
import type { Reader } from './reader.svelte';

/** How long a page stays in view before its paragraphs count as read (ms). */
const DWELL = 1600;

export class ReadingProgress {
  /** The paragraphs read, by key. */
  seen = new Set<string>();
  private dwellT = 0;
  private seenT = 0;

  constructor(private r: Reader) {}

  load(bookId: string) {
    this.seen = new Set(kv.get<string[]>('seen.' + bookId, []));
  }

  save(bookId: string) {
    clearTimeout(this.seenT);
    clearTimeout(this.dwellT);
    kv.set('seen.' + bookId, [...this.seen]);
  }

  /** The reader came to rest on columns `focus`: they count as read once they have stayed
   *  in view a moment. */
  arrive(focus: number[]) {
    clearTimeout(this.dwellT);
    this.dwellT = window.setTimeout(() => focus.forEach(col => this.see(col)), DWELL);
  }

  /** The paragraphs on column col, read. */
  private see(col: number) {
    const { strip, book } = this.r;
    const L = strip?.linesAt(col);
    if (!L || !book) return;
    let changed = false;
    const sec = book.sections[L.sec];
    for (let j = L.from; j < L.to; j++) {
      const key = sec.blocks[L.sl.u[j * FIELDS + F.block]].key;
      if (!this.seen.has(key)) {
        this.seen.add(key);
        changed = true;
      }
    }
    if (changed) {
      clearTimeout(this.seenT);
      this.seenT = window.setTimeout(() => this.r.book && kv.set('seen.' + this.r.book.id, [...this.seen]), 800);
    }
  }
}
