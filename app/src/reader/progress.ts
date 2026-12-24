/** Records which paragraphs of the open book the user has read, for the marks at the chapters in
 *  the contents. A paragraph is read when its page has been in view for `DWELL`. The list is stored
 *  per book (`seen.<id>`). */
import { kv } from '../core/kv';
import { F, FIELDS } from './strip';
import type { Reader } from './reader.svelte';

/** How long a page must be in view before its paragraphs count as read, in ms. */
const DWELL = 1600;

export class ReadingProgress {
  /** The keys of the paragraphs read. */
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

  /** Called when the page comes to rest with the columns `focus` in view. Their paragraphs count as
   *  read after `DWELL`. */
  arrive(focus: number[]) {
    clearTimeout(this.dwellT);
    this.dwellT = window.setTimeout(() => focus.forEach(col => this.see(col)), DWELL);
  }

  /** Records the paragraphs on column `col` as read. */
  private see(col: number) {
    const { strip, book } = this.r;
    const L = strip.linesAt(col);
    if (!L) return;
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
      this.seenT = window.setTimeout(() => kv.set('seen.' + book.id, [...this.seen]), 800);
    }
  }
}
