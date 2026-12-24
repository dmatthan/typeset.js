/** The strip: a list of every column of the book in order, built from the layouts of its sections.
 *  The length of a section is estimated until it is laid out. An anchor finds the same place in the
 *  text again after a new layout. */
import type { BookData } from '../core/types';
import { keyIndexOf, type KeyIndex } from '../core/book';

/** The fields of an entry in the line table. They match `encode` in crates/press/src/lib.rs. */
export const F = { col: 0, row: 1, block: 2, s: 3, e: 4, flags: 5, x: 6, avail: 7, natural: 8 } as const;
export const FIELDS = 9;
export const enum Flag {
  Justify = 1,
  Hyph = 2,
  Right = 4,
  Center = 8,
  Head = 16,
  Break = 128,
  First = 256,
  Bullet = 512,
  /** An image. `x`, `avail` and `natural` are its left edge, width and height. The spaces field is
   *  the number of rows it fills. */
  Image = 1024,
  ImageRow = 2048,
  /** `Cell`: a line in a table cell. `SameRow`: a line on the same row as the line before it.
   *  `Rule`: a rule in a table. */
  Cell = 4096,
  SameRow = 8192,
  Rule = 16384,
  /** Text with a size of its own, which the spaces field gives in 1/16 px: preformatted text, and
   *  the cells of a table that is set smaller to fit the column. */
  Sized = 32768,
}

/** The lines of one section, as views of the engine's buffer. */
export interface SecLayout {
  cols: number;
  n: number;
  /** The rows that the chapter's head fills at the top of the first column. */
  headRows: number;
  u: Uint32Array;
  f: Float32Array;
  /** The index of each column's first line. Its length is `cols` + 1. */
  colStart: Int32Array;
}

export function parseLayout(buf: ArrayBuffer): Map<number, SecLayout> {
  const u = new Uint32Array(buf),
    f = new Float32Array(buf);
  const out = new Map<number, SecLayout>();
  const ns = u[0];
  let at = 1 + 4 * ns;
  for (let i = 0; i < ns; i++) {
    const idx = u[1 + 4 * i],
      cols = u[2 + 4 * i],
      n = u[3 + 4 * i],
      headRows = u[4 + 4 * i];
    const lu = u.subarray(at, at + n * FIELDS),
      lf = f.subarray(at, at + n * FIELDS);
    const colStart = new Int32Array(cols + 1);
    let c = 0;
    for (let j = 0; j < n; j++) {
      const col = lu[j * FIELDS];
      while (c < col) colStart[++c] = j;
    }
    while (c < cols) colStart[++c] = n;
    out.set(idx, { cols, n, headRows, u: lu, f: lf, colStart });
    at += n * FIELDS;
  }
  return out;
}

export type ItemType = 'title' | 'sect' | 'colophon';
export interface Item {
  type: ItemType;
  start: number;
  n: number;
  sec: number;
}

export type Anchor = { key: string; off: number } | { leaf: ItemType; sec: number; off?: number };

export class Strip {
  items: Item[] = [];
  colItem = new Int32Array(0);
  N = 0;
  /** The first column of each section. */
  secStart: number[] = [];
  layouts = new Map<number, SecLayout>();
  keyIndex: KeyIndex;
  /** The words in a column, to estimate the length of sections that are not laid out yet. */
  private wordsPerCol = 250;

  constructor(public book: BookData) {
    this.keyIndex = keyIndexOf(book);
  }

  setEstimate(rows: number, measure: number, fs: number) {
    const charsPerLine = measure / (fs * 0.47);
    this.wordsPerCol = Math.max(40, (rows * charsPerLine) / 5.9);
  }

  compose() {
    const items: Item[] = [];
    let col = 0;
    const push = (type: ItemType, n: number, sec: number) => {
      items.push({ type, start: col, n, sec });
      col += n;
    };
    this.secStart = [];
    push('title', 1, -1);
    this.book.sections.forEach((s, si) => {
      const lay = this.layouts.get(si);
      const n = lay
        ? lay.cols
        : Math.max(1, Math.ceil(s.blocks.reduce((a, b) => a + b.t.length / 5.9, 0) / this.wordsPerCol));
      this.secStart[si] = col;
      push('sect', n, si);
    });
    push('colophon', 1, this.book.sections.length);
    this.items = items;
    this.N = col;
    this.colItem = new Int32Array(col);
    items.forEach((it, i) => this.colItem.fill(i, it.start, it.start + it.n));
  }

  itemAt(col: number): Item | undefined {
    return this.items[this.colItem[col]];
  }

  /** Whether the content of column `col` is known, not estimated. */
  isLaid(col: number) {
    const it = this.itemAt(col);
    return !!it && (it.type !== 'sect' || this.layouts.has(it.sec));
  }

  /** Replaces the estimates with the layout of the whole book. Returns a function that gives a
   *  column's new number from its old one. A column past the new end of its section becomes the
   *  section's last. */
  complete(layouts: Map<number, SecLayout>): (col: number) => number {
    const { items, colItem } = this;
    this.layouts = layouts;
    this.compose();
    return col => {
      const i = colItem[col],
        now = this.items[i];
      return now.start + Math.min(col - items[i].start, now.n - 1);
    };
  }

  /** The lines of column `col`, or null if it has no text or is not laid out yet. */
  linesAt(col: number): { sl: SecLayout; from: number; to: number; sec: number } | null {
    const it = this.itemAt(col);
    if (!it || it.type !== 'sect') return null;
    const sl = this.layouts.get(it.sec);
    if (!sl) return null;
    const local = col - it.start;
    if (local >= sl.cols) return null;
    return { sl, from: sl.colStart[local], to: sl.colStart[local + 1], sec: it.sec };
  }

  anchorAt(col: number): Anchor | null {
    const it = this.itemAt(col);
    if (!it) return null;
    if (it.type !== 'sect') return { leaf: it.type, sec: it.sec };
    const L = this.linesAt(col);
    if (L) {
      for (let j = L.from; j < L.to; j++) {
        const o = j * FIELDS;
        if (L.sl.u[o + F.flags] & Flag.Break) continue;
        return { key: this.book.sections[L.sec].blocks[L.sl.u[o + F.block]].key, off: L.sl.u[o + F.s] };
      }
    }
    return { leaf: 'sect', sec: it.sec, off: col - it.start };
  }

  resolve(a: Anchor | null): number {
    if (!a) return 0;
    if ('key' in a) {
      const hit = this.keyIndex.get(a.key);
      if (!hit) return 0;
      const [sec, b] = hit;
      const sl = this.layouts.get(sec);
      const start = this.secStart[sec] ?? 0;
      if (!sl) return start;
      let best = -1;
      for (let j = 0; j < sl.n; j++) {
        const o = j * FIELDS;
        if (sl.u[o + F.block] !== b) continue;
        if (best < 0 || sl.u[o + F.s] <= a.off) best = j;
        if (sl.u[o + F.e] > a.off) break;
      }
      return best < 0 ? start : start + sl.u[best * FIELDS + F.col];
    }
    const it = this.items.find(i => i.type === a.leaf && i.sec === a.sec);
    if (it) return it.start + Math.min(Math.max(0, a.off || 0), it.n - 1);
    if (a.leaf === 'colophon') return this.N - 1;
    return this.secStart[a.sec] ?? 0;
  }

  /** How far through the book column `col` is, from 0 to 1. */
  frac(col: number) {
    return this.N > 1 ? col / (this.N - 1) : 0;
  }
}
