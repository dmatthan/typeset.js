/** One's own highlights and notes on a book: kept, found again when the text has moved, and
 *  the reactions a manuscript's reader gives a passage. */
import type { BookData, Core, NoteAnchor } from '../core/types';
import { kv } from '../core/kv';
import { readingOrder, shareOf, type KeyIndex } from '../core/book';

/** One-tap reactions a reader of a manuscript gives a passage, in the order of their
 *  keys in the chip (5 to 8). */
export const REACTIONS = ['loved', 'confused', 'slow', 'typo'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACTION_LABEL: Record<Reaction, string> = {
  loved: 'Loved this',
  confused: 'Confused here',
  slow: 'Slow here',
  typo: 'A typo',
};
export const isReaction = (r: unknown): r is Reaction => REACTIONS.includes(r as Reaction);

/** A highlight (optionally with a note) over a passage: one range in each block it covers,
 *  in reading order, and one note, colour and reaction for all of it. Offsets are UTF-16
 *  into each block's text; each range's quote and its context let it find its text again
 *  if the book is re-imported and the blocks shift. */
export interface Annotation {
  id: string;
  /** At least one; `pos` in each: how far through the book it is (0–1), to help place it
   *  on a later draft. */
  ranges: NoteAnchor[];
  /** 1–4: the theme's highlight colours. */
  color: number;
  note: string;
  created: number;
  updated: number;
  /** Its words were reworded since: what they were. */
  was?: string;
  /** Not found in this version of the book: kept, but not drawn or listed. */
  lost?: boolean;
  /** A reaction, with or without a note. */
  react?: Reaction;
}

/** A highlight's part in one block, as the page draws it: its dot at the first part, its
 *  end (`nt`) at the last. */
export interface Piece {
  id: string;
  s: number;
  e: number;
  color: number;
  note: string;
  first: boolean;
  last: boolean;
}

/** A highlight's words: each block's a blank line apart (a line broken within a block, as
 *  verse is, as ` / `). */
export const quoteOf = (a: Annotation) => a.ranges.map(r => r.quote.replace(/\n/g, ' / ')).join('\n\n');

/** A highlight saved before one could run over blocks (`ann.<id>` on a device, in a backup,
 *  carried to a new draft) had one range at its top: read as its one range. */
function normal(a: Annotation & Partial<NoteAnchor>): Annotation {
  if (a.ranges?.length) return a;
  const { key, s, e, quote, prefix, suffix, pos, ...rest } = a;
  return {
    ...rest,
    ranges: [{ key: key!, s: s!, e: e!, quote: quote!, prefix: prefix ?? '', suffix: suffix ?? '', pos }],
  };
}

/** Characters of context kept either side of a highlight, to find it again. */
export const CTX = 32;

export class Annotations {
  list: Annotation[] = [];
  /** Each block's parts of highlights, in order. */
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

  /** A range over [s, e) of a block, with its words and their context. */
  private range(key: string, s: number, e: number): NoteAnchor {
    const t = this.block(key)!.t;
    return {
      key,
      s,
      e,
      quote: t.slice(s, e),
      prefix: t.slice(Math.max(0, s - CTX), s),
      suffix: t.slice(e, e + CTX),
      pos: shareOf(this.book, this.keyIndex, key),
    };
  }
  private at = (r: { key: string; s: number }) => {
    const h = this.keyIndex.get(r.key);
    return h ? readingOrder(h[0], h[1], r.s) : Infinity;
  };

  /** Checks every range still covers its words; those that do not are placed by the
   *  engine (moved, reworded, or not found: crates/engine/src/anchor.rs). Only those go to
   *  the engine, so an unchanged book costs nothing. A range not found is let go; the
   *  highlight is lost only when none of its ranges is found. */
  async place(core: Core) {
    const off: { a: Annotation; r: NoteAnchor }[] = [];
    for (const a of this.list)
      for (const r of a.ranges) {
        const b = this.block(r.key);
        if (!b || b.t.slice(r.s, r.e) !== r.quote) off.push({ a, r });
      }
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
    // (each highlight's words before any of its ranges moved: kept, if one was reworded)
    const before = new Map(off.map(({ a }) => [a, quoteOf(a)]));
    const gone = new Set<NoteAnchor>(),
      changed = new Set<Annotation>();
    off.forEach(({ a, r }, i) => {
      const p = placed[i];
      if (!p || p.how === 'lost' || !this.block(p.key)) {
        gone.add(r);
        return;
      }
      if (p.how === 'changed') changed.add(a);
      Object.assign(r, this.range(p.key, p.s, p.e), { pos: r.pos });
    });
    for (const a of new Set(off.map(x => x.a))) {
      if (changed.has(a) && !a.was) a.was = before.get(a);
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

  /** Adds annotations not here yet (by id), as they came: `place` then finds their
   *  words. One here already takes the other's note, colour and reaction if that was edited later
   *  (the same notes from another device). Returns the ones added, and how many were
   *  brought up to date. */
  merge(add: Annotation[]): Annotation[] & { updated?: number } {
    const have = new Map(this.list.map(a => [a.id, a]));
    const fresh: Annotation[] & { updated?: number } = [];
    let updated = 0;
    for (const a of add.map(normal)) {
      const mine = have.get(a.id);
      if (!mine) {
        fresh.push(a);
        continue;
      }
      const differs = a.note !== mine.note || a.color !== mine.color || a.react !== mine.react;
      if ((a.updated || 0) > (mine.updated || 0) && differs) {
        Object.assign(mine, { note: a.note, color: a.color, react: a.react, updated: a.updated });
        updated++;
      }
    }
    if (fresh.length) this.list.push(...fresh);
    if (fresh.length || updated) this.save();
    fresh.updated = updated;
    return fresh;
  }

  /** A highlight over `spans` (one stretch of each block a selection covers, in reading
   *  order), each taken to whole words. It absorbs every highlight it overlaps in any of
   *  them: their ranges join its own, their notes its note (a blank line apart), and it
   *  keeps the earliest one's id (so another device's copy of that one is this one). */
  add(spans: { key: string; s: number; e: number }[], color = 1, note = ''): Annotation | null {
    const word = (c: string | undefined) => !!c && /[\p{L}\p{N}’'-]/u.test(c);
    const got: { key: string; s: number; e: number }[] = [];
    for (let { key, s, e } of spans) {
      const b = this.block(key);
      if (!b || e <= s) continue;
      // trim spaces at the edges of a selection, then take whole words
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
    const earliest = [...over].sort((x, y) => x.created - y.created)[0];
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
      react: earliest?.react,
    };
    this.list.push(a);
    this.save();
    return a;
  }

  update(id: string, patch: Partial<Pick<Annotation, 'color' | 'note' | 'react'>>) {
    const a = this.list.find(x => x.id === id);
    if (!a) return;
    Object.assign(a, patch, { updated: Date.now() });
    this.save();
  }

  remove(id: string) {
    this.list = this.list.filter(a => a.id !== id);
    this.save();
  }

  /** The sections a highlight is in. */
  sections(a: Annotation): number[] {
    return [...new Set(a.ranges.map(r => this.keyIndex.get(r.key)?.[0] ?? -1))].filter(s => s >= 0);
  }

  /** Reading order, by where each begins: section, block, offset. */
  ordered(): Annotation[] {
    return [...this.list].sort((a, b) => this.at(a.ranges[0]) - this.at(b.ranges[0]));
  }
}
