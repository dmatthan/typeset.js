/** The user's highlights and notes in a book: stores them, and finds their text again when the book
 *  has changed. */
import type { BookData, Core, NoteAnchor } from '../core/types';
import { kv } from '../core/kv';
import { readingOrder, shareOf, type KeyIndex } from '../core/book';

/** A highlight, with one colour and one note, which may be empty. It has a range in each block that
 *  it covers, in reading order. The offsets are UTF-16. Each range has its text and some context,
 *  by which it is found again if the book has changed. */
export interface Annotation {
  id: string;
  /** At least one. `pos` is how far through the book the range is (0 to 1), which helps to find it
   *  in a changed book. */
  ranges: NoteAnchor[];
  /** 1 to 4, the highlight colours of the theme. */
  color: number;
  note: string;
  created: number;
  updated: number;
  /** The text was not found in this version of the book. The highlight is stored but not shown. */
  lost?: boolean;
}

/** The names of the colours 1 to 4 (`Annotation.color`). */
export const COLOURS = ['yellow', 'green', 'blue', 'pink'];

/** The part of a highlight in one block, as the renderer draws it. The dot of a note is at the
 *  first part, and the class `nt` is on the last. */
export interface Piece {
  id: string;
  s: number;
  e: number;
  color: number;
  note: string;
  first: boolean;
  last: boolean;
}

/** The text of a highlight. Blocks are separated by a blank line, and line breaks within a block
 *  (verse) by ` / `. */
export const quoteOf = (a: Pick<Annotation, 'ranges'>) => a.ranges.map(r => r.quote.replace(/\n/g, ' / ')).join('\n\n');

/** Converts a highlight stored by an older version, which has a single range and no `ranges`. */
function normal(a: Annotation & Partial<NoteAnchor>): Annotation {
  if (a.ranges?.length) return a;
  const { key, s, e, quote, prefix, suffix, pos, ...rest } = a;
  return {
    ...rest,
    ranges: [{ key: key!, s: s!, e: e!, quote: quote!, prefix: prefix ?? '', suffix: suffix ?? '', pos }],
  };
}

/** A range of a block's text. */
export interface Stretch {
  key: string;
  s: number;
  e: number;
}

/** The number of characters of context that are stored on either side of an anchor's text. */
const CONTEXT = 32;
/** An anchor for [s, e) of a block's text `t`: its text and context, by which it is found again in
 *  another version of the book. */
export const anchorOver = (t: string, key: string, s: number, e: number) => ({
  key,
  s,
  e,
  quote: t.slice(s, e),
  prefix: t.slice(Math.max(0, s - CONTEXT), s),
  suffix: t.slice(e, e + CONTEXT),
});

/** Whether the text and context of an anchor are still at its offsets in the block's text `t`. If
 *  not, `Core.place` looks for them. */
export const unmoved = (t: string | undefined, a: NoteAnchor) =>
  t !== undefined &&
  t.slice(a.s, a.e) === a.quote &&
  t.slice(0, a.s).endsWith(a.prefix ?? '') &&
  t.startsWith(a.suffix ?? '', a.e);

export class Annotations {
  list: Annotation[] = [];
  /** The parts of highlights in each block, in order. */
  private byKey = new Map<string, Piece[]>();

  constructor(
    private book: BookData,
    private keyIndex: KeyIndex,
  ) {
    this.list = kv.get<Annotation[]>('ann.' + book.id, []).map(normal);
    this.index();
  }

  private block(key: string) {
    const hit = this.keyIndex.get(key);
    return hit ? this.book.sections[hit[0]].blocks[hit[1]] : null;
  }

  /** An anchor for [s, e) of a block, including how far through the book it is. */
  range(key: string, s: number, e: number): NoteAnchor {
    return { ...anchorOver(this.block(key)!.t, key, s, e), pos: shareOf(this.book, this.keyIndex, key) };
  }
  private at = (r: { key: string; s: number }) => {
    const h = this.keyIndex.get(r.key);
    return h ? readingOrder(h[0], h[1], r.s) : Infinity;
  };

  /** Looks for the ranges whose text has changed or moved (crates/engine/src/anchor.rs). In an
   *  unchanged book there are none, and the engine is not called. A range that is not found is
   *  removed. If none of a highlight's ranges is found, the highlight is lost, and is looked for
   *  again when the book is next opened. */
  async place(core: Core) {
    const off: { a: Annotation; r: NoteAnchor }[] = [];
    for (const a of this.list)
      for (const r of a.ranges) if (a.lost || !unmoved(this.block(r.key)?.t, r)) off.push({ a, r });
    if (!off.length) return;
    const placed = await core.place(
      this.book.id,
      off.map(({ r }) => ({
        key: r.key,
        s: r.s,
        e: r.e,
        quote: r.quote,
        prefix: r.prefix,
        suffix: r.suffix,
        pos: r.pos,
      })),
    );
    const gone = new Set<NoteAnchor>();
    off.forEach(({ r }, i) => {
      const p = placed[i];
      if (!p || p.how === 'lost' || !this.block(p.key)) {
        gone.add(r);
        return;
      }
      Object.assign(r, this.range(p.key, p.s, p.e), { pos: r.pos });
    });
    for (const a of new Set(off.map(x => x.a))) {
      const kept = a.ranges.filter(r => !gone.has(r));
      a.lost = !kept.length;
      if (kept.length) a.ranges = kept.sort((x, y) => this.at(x) - this.at(y));
    }
    this.save();
  }

  private index() {
    this.byKey.clear();
    for (const a of this.list) {
      if (a.lost) continue;
      a.ranges.forEach((r, i) => {
        let arr = this.byKey.get(r.key);
        if (!arr) this.byKey.set(r.key, (arr = []));
        arr.push({
          id: a.id,
          s: r.s,
          e: r.e,
          color: a.color,
          note: a.note,
          first: i === 0,
          last: i === a.ranges.length - 1,
        });
      });
    }
    for (const arr of this.byKey.values()) arr.sort((x, y) => x.s - y.s);
  }

  private save() {
    kv.set('ann.' + this.book.id, this.list);
    this.index();
  }

  of(key: string): Piece[] | undefined {
    return this.byKey.get(key);
  }

  /** Adds a highlight over `spans`, the range of each block that a selection covers, in reading
   *  order. Each range is extended to whole words. Highlights that it overlaps are merged into it:
   *  it takes their ranges and notes (separated by blank lines), and the id of the oldest. `was` is
   *  the same highlight as it was stored before, if there is one. */
  add(spans: Stretch[], color = 1, note = '', was?: Annotation): Annotation | null {
    const word = (c: string | undefined) => !!c && /[\p{L}\p{N}’'-]/u.test(c);
    const got: Stretch[] = [];
    for (let { key, s, e } of spans) {
      const b = this.block(key);
      if (!b || e <= s) continue;
      // Remove spaces at the ends of the selection, then extend it to whole words.
      while (s < e && /\s/.test(b.t[s])) s++;
      while (e > s && /\s/.test(b.t[e - 1])) e--;
      while (s > 0 && word(b.t[s - 1]) && word(b.t[s])) s--;
      while (e < b.t.length && word(b.t[e - 1]) && word(b.t[e])) e++;
      if (e > s) got.push({ key, s, e });
    }
    if (!got.length) return null;
    const over = this.list.filter(
      a => !a.lost && a.ranges.some(r => got.some(g => g.key === r.key && r.s < g.e && g.s < r.e)),
    );
    for (const o of over)
      for (const r of o.ranges) {
        const g = got.find(g => g.key === r.key);
        if (g) [g.s, g.e] = [Math.min(g.s, r.s), Math.max(g.e, r.e)];
        else got.push({ key: r.key, s: r.s, e: r.e });
      }
    got.sort((x, y) => this.at(x) - this.at(y));
    const earliest = [...over, ...(was ? [was] : [])].sort((x, y) => x.created - y.created)[0];
    const notes = [note, ...over.map(o => o.note)].filter(Boolean);
    this.list = this.list.filter(a => !over.includes(a));
    const now = Date.now();
    const a: Annotation = {
      id: earliest?.id ?? now.toString(36) + Math.random().toString(36).slice(2, 6),
      ranges: got.map(g => this.range(g.key, g.s, g.e)),
      color,
      note: [...new Set(notes)].join('\n\n'),
      created: earliest?.created ?? now,
      updated: now,
    };
    this.list.push(a);
    this.save();
    return a;
  }

  /** Replaces all highlights with `all`, and looks for their text as `place` does. */
  async set(core: Core, all: Annotation[]) {
    const had = this.list;
    this.list = all;
    try {
      await this.place(core);
    } catch (e) {
      this.list = had;
      throw e;
    }
    // Highlights made elsewhere may overlap, so each is added with `add`, which merges them.
    const placed = this.list.filter(a => !a.lost);
    this.list = this.list.filter(a => a.lost);
    for (const a of placed) this.add(a.ranges, a.color, a.note, a);
    this.save();
  }

  update(id: string, patch: Partial<Pick<Annotation, 'color' | 'note'>>) {
    const a = this.list.find(x => x.id === id);
    if (!a) return;
    Object.assign(a, patch, { updated: Date.now() });
    this.save();
  }

  remove(id: string) {
    this.list = this.list.filter(a => a.id !== id);
    this.save();
  }

  /** The sections that a highlight is in. */
  sections(a: Annotation): number[] {
    return [...new Set(a.ranges.map(r => this.keyIndex.get(r.key)?.[0] ?? -1))].filter(s => s >= 0);
  }

  /** The highlights in reading order, by where each begins. */
  ordered(): Annotation[] {
    return [...this.list].sort((a, b) => this.at(a.ranges[0]) - this.at(b.ranges[0]));
  }
}
