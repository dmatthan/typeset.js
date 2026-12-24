/** Search in the book: the query, its results, and which of them is current. */
import type { Reader } from './reader.svelte';
import type { Piece } from './annotations';
import { chapName } from './render';

/** A result: a range of a block, in UTF-16 offsets. */
export interface Hit {
  sec: number;
  block: number;
  key: string;
  s: number;
  e: number;
}

/** Searches the book for the search bar (ui/FindBar.svelte) and for the host page (asked.ts). The
 *  engine finds the matches. This class keeps the results, marks them on the page and moves between
 *  them. `open` is whether the search bar is shown. */
export class Finder {
  open = $state(false);
  query = $state('');
  hits = $state.raw<Hit[]>([]);
  total = $state(0);
  /** Whether the query was found as a phrase. If not, the hits are the query's words, in the
   *  paragraphs that have all of them. */
  phrase = $state(true);
  cur = $state(-1);
  /** The results in each block, for the renderer. */
  private byKey = new Map<string, Piece[]>();
  private seq = 0;
  private t = 0;

  constructor(private reader: Reader) {}

  show() {
    this.open = true;
  }
  hide() {
    this.open = false;
    // Cancel a search that is waiting or in progress.
    clearTimeout(this.t);
    this.seq++;
    this.query = '';
    this.hits = [];
    this.total = 0;
    this.cur = -1;
    this.byKey.clear();
    this.reader.repaint();
  }

  /** Runs the search 70 ms after the last key. The search itself takes only a few ms, but the page
   *  is rendered again after each. */
  type(q: string) {
    this.query = q;
    clearTimeout(this.t);
    this.t = window.setTimeout(() => void this.run(), 70);
  }

  async run() {
    const r = this.reader,
      { book } = r;
    const q = this.query.trim();
    const seq = ++this.seq;
    if (!q) {
      this.hits = [];
      this.total = 0;
      this.cur = -1;
      this.byKey.clear();
      r.repaint();
      return;
    }
    const v = await r.core.find(book.id, q, 5000);
    if (seq !== this.seq) return;
    const hits: Hit[] = [];
    for (let i = 2; i < v.length; i += 4) {
      const sec = v[i],
        block = v[i + 1];
      hits.push({
        sec,
        block,
        key: book.sections[sec].blocks[block].key,
        s: v[i + 2],
        e: v[i + 3],
      });
    }
    this.total = v[0];
    this.phrase = v[1] === 1;
    this.hits = hits;
    this.byKey.clear();
    hits.forEach((h, i) => {
      let arr = this.byKey.get(h.key);
      if (!arr) this.byKey.set(h.key, (arr = []));
      arr.push({ id: 'f' + i, s: h.s, e: h.e, color: 5, note: '', first: true, last: true });
    });
    // The current result is the first one at or after the page in view.
    const here = r.cur;
    const k = hits.findIndex(h => this.colOf(h) >= here);
    this.cur = hits.length ? (k < 0 ? 0 : k) : -1;
    this.paintCur();
    r.repaint();
  }

  /** The number of paragraphs with a hit. */
  get paragraphs() {
    return new Set(this.hits.map(h => h.key)).size;
  }

  colOf(h: Hit) {
    return this.reader.strip.resolve({ key: h.key, off: h.s });
  }

  /** The marks in one block. The current result has another colour. */
  of(key: string): Piece[] | undefined {
    return this.byKey.get(key);
  }
  private paintCur() {
    for (const arr of this.byKey.values()) for (const a of arr) a.color = 5;
    const h = this.hits[this.cur];
    if (h) {
      const a = this.byKey.get(h.key)?.find(x => x.s === h.s);
      if (a) a.color = 6;
    }
  }

  /** Makes result `i` the current one, and moves to it if it is not in view. Past either end of the
   *  results it continues at the other. */
  go(i: number) {
    if (!this.hits.length) return;
    this.cur = (i + this.hits.length) % this.hits.length;
    this.paintCur();
    const r = this.reader,
      col = this.colOf(this.hits[this.cur]);
    const inView = col >= r.cur && col < r.cur + r.M.N;
    r.repaint();
    if (!inView) void r.travelTo(col);
  }
  next() {
    this.go(this.cur + 1);
  }
  prev() {
    this.go(this.cur - 1);
  }

  /** The text of a result with some context. */
  around(h: Hit) {
    const t = this.reader.book.sections[h.sec].blocks[h.block].t;
    const a = Math.max(0, h.s - 48),
      z = Math.min(t.length, h.e + 90);
    return {
      before: (a > 0 ? '…' : '') + t.slice(a, h.s).replace(/^\S*\s/, a > 0 ? '' : '$&'),
      match: t.slice(h.s, h.e),
      after: t.slice(h.e, z) + (z < t.length ? '…' : ''),
    };
  }

  /** The rows of the list of results: one for each block, with the number of results in it. */
  rows(limit = 400) {
    const { book } = this.reader;
    const out: {
      sec: number;
      chapter: string;
      i: number;
      before: string;
      match: string;
      after: string;
      count: number;
    }[] = [];
    let last = '';
    for (let i = 0; i < this.hits.length && out.length < limit; i++) {
      const h = this.hits[i];
      const id = h.key;
      if (id === last) {
        out[out.length - 1].count++;
        continue;
      }
      last = id;
      out.push({ sec: h.sec, chapter: chapName(book, h.sec), i, ...this.around(h), count: 1 });
    }
    return out;
  }
}
