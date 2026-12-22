/** Notes that travel: the notes file (a reader's notes on a book), and other readers' notes
 *  received on a book (`Feedback`). */
import { kv } from '../core/kv';
import { me, type Me } from '../core/identity';
import { readingOrder, shareOf, type KeyIndex } from '../core/book';
import type { BookData, Core, NoteAnchor } from '../core/types';
import { isReaction, type Annotation, type Reaction } from './annotations';
import { chapTitle } from './render';
import { isNotesMarkdown, parseNotesMarkdown } from './notesmd';
import { isWebAnno, fromWebAnno } from './webanno';
import { anchorOfBookmark, type Bookmark } from './bookmarks.svelte';

/* ---------- the notes file ---------- */

export const FORMAT = 'typeset-notes/1';

/** One note as it travels: where it is (as `NoteAnchor`), what it is, what it says. A
 *  marked paragraph is anchored to its opening words; a bookmark to its page's (one's
 *  own, put back with one's notes; dropped from another reader's: `Feedback.add`). A
 *  highlight over several paragraphs has them all in `anchors`, in reading order, and the
 *  first at the top as well: what a reader that knows only one sees (the version stays
 *  `/1`, which every reader opens). */
export interface FileNote extends NoteAnchor {
  anchors?: NoteAnchor[];
  id: string;
  kind: 'highlight' | 'mark' | 'bookmark';
  color?: number;
  note?: string;
  /** A reaction. */
  react?: Reaction;
  created: number;
  updated: number;
}

/** A reader's notes on one book, to send to whoever sent them the book. */
export interface NotesFile {
  format: typeof FORMAT;
  book: { id: string; title: string; author: string };
  from: Me;
  sent: number;
  notes: FileNote[];
  /** How far the reader got, unless they said not to send it. */
  progress?: Progress;
}

/** Where a reader is and the furthest they have read, as shares of the book (0 to 1),
 *  with the name of the chapter they are in; done: they reached the end. */
export interface Progress {
  at: number;
  furthest: number;
  where: string;
  done: boolean;
}

/** Where a note is: each of its paragraphs (one, unless `anchors` says more). */
export const anchorsOf = (n: NoteAnchor & { anchors?: NoteAnchor[] }): NoteAnchor[] => n.anchors ?? [n];
/** A note's words: each of its paragraphs' a blank line apart. */
export const passageOf = (n: NoteAnchor & { anchors?: NoteAnchor[] }) =>
  anchorsOf(n)
    .map(a => a.quote)
    .join('\n\n');

/** The most paragraphs one note is read over (a file is another's making). */
const MAX_ANCHORS = 200;

/** The opening words of a block, as an anchor for something that belongs to all of it. */
function opening(b: { key: string; t: string }, pos: number | undefined): NoteAnchor {
  const e = Math.min(b.t.length, 120);
  return { key: b.key, s: 0, e, quote: b.t.slice(0, e), prefix: '', suffix: b.t.slice(e, e + 32), pos };
}

/** Everything this reader added to a book, as notes that travel: highlights as they
 *  are, marked paragraphs by their opening words. */
export function fileNotes(
  book: BookData,
  ownNotes: Annotation[],
  markedKeys: Iterable<string>,
  keyIndex: KeyIndex,
): FileNote[] {
  const posOf = (key: string) => shareOf(book, keyIndex, key);
  const notes: FileNote[] = [];
  for (const a of ownNotes) {
    if (a.lost) continue;
    const at = a.ranges.map(r => ({ ...r, pos: r.pos ?? posOf(r.key) }));
    notes.push({
      id: a.id,
      kind: 'highlight',
      ...at[0],
      anchors: at.length > 1 ? at : undefined,
      color: a.color,
      note: a.note || undefined,
      react: a.react,
      created: a.created,
      updated: a.updated,
    });
  }
  const now = Date.now();
  for (const key of markedKeys) {
    const h = keyIndex.get(key);
    if (!h) continue;
    notes.push({
      id: 'm:' + key,
      kind: 'mark',
      ...opening(book.sections[h[0]].blocks[h[1]], posOf(key)),
      created: now,
      updated: now,
    });
  }
  return notes;
}

/** Everything this reader added to a book, as a notes file: their notes, and their
 *  bookmarks. */
export function notesFile(
  book: BookData,
  ownNotes: Annotation[],
  markedKeys: Iterable<string>,
  keyIndex: KeyIndex,
  bookmarks: Bookmark[] = [],
): NotesFile {
  const m = me();
  const bms: FileNote[] = bookmarks.map(b => ({
    id: b.id,
    kind: 'bookmark',
    ...anchorOfBookmark(b),
    pos: shareOf(book, keyIndex, b.key),
    created: b.at,
    updated: b.at,
  }));
  return {
    format: FORMAT,
    book: { id: book.id, title: book.title, author: book.author },
    from: { id: m.id, name: m.name },
    sent: Date.now(),
    notes: [...fileNotes(book, ownNotes, markedKeys, keyIndex), ...bms],
  };
}

/** A notes file read back, checked; or why it is not one. A notes file is JSON (sent
 *  between readers) or Markdown with its anchors kept in comments (an export: one or
 *  more books; `notesmd.ts`). */
export function parseNotes(text: string, book?: { id: string; title: string; author: string }): NotesFile[] | string {
  // W3C Web Annotations: from here, or another tool's (placed on `book` by their words)
  if (isWebAnno(text)) {
    const f = fromWebAnno(text, book);
    if (typeof f === 'string') return f;
    const c = checked(f);
    return typeof c === 'string' ? c : [c];
  }
  if (isNotesMarkdown(text)) {
    const books = parseNotesMarkdown(text);
    if (typeof books === 'string') return books;
    const out: NotesFile[] = [];
    for (const b of books) {
      const f = checked(b);
      if (typeof f === 'string') return f;
      out.push(f);
    }
    return out.length ? out : 'This file has no notes in it.';
  }
  let v: any;
  try {
    v = JSON.parse(text);
  } catch {
    return 'This is not a notes file.';
  }
  const f = checked(v);
  return typeof f === 'string' ? f : [f];
}

function checked(v: any): NotesFile | string {
  if (v?.format !== FORMAT)
    return typeof v?.format === 'string' && v.format.startsWith('typeset-notes/')
      ? 'These notes come from a newer version of the app.'
      : 'This is not a notes file.';
  if (!v.book?.id || !v.from?.id || !Array.isArray(v.notes)) return 'This notes file is incomplete.';
  const placed = (a: any) =>
    a && typeof a.key === 'string' && typeof a.quote === 'string' && Number.isFinite(a.s) && Number.isFinite(a.e);
  const ok = (n: any) => placed(n) && ['highlight', 'mark', 'bookmark'].includes(n.kind);
  // (a note's paragraphs, each only what an anchor holds; any not as it should be, and the
  // note is read on its first alone, as a reader that knows only one would)
  const str = (x: unknown) => (typeof x === 'string' ? x : '');
  const anchors = (v: unknown): NoteAnchor[] | undefined =>
    Array.isArray(v) && v.length > 1 && v.length <= MAX_ANCHORS && v.every(placed)
      ? v.map(a => ({
          key: a.key,
          s: a.s,
          e: a.e,
          quote: a.quote,
          prefix: str(a.prefix),
          suffix: str(a.suffix),
          pos: Number.isFinite(a.pos) ? a.pos : undefined,
        }))
      : undefined;
  const share = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
  const pr =
    v.progress && typeof v.progress === 'object'
      ? {
          at: share(v.progress.at),
          furthest: share(v.progress.furthest),
          where: String(v.progress.where ?? '').slice(0, 80),
          done: v.progress.done === true,
        }
      : undefined;
  // (each note's own fields as they should be, else left out: the file is another's
  // making, and its notes go into the page)
  const note = (n: FileNote): FileNote => {
    const as = n.kind === 'highlight' ? anchors(n.anchors) : undefined;
    // (the top is the first paragraph: from `anchors`, where both are given)
    return { ...n, ...as?.[0], anchors: as, ...fields(n) };
  };
  const fields = (n: FileNote) => ({
    id: String(n.id ?? '').slice(0, 80),
    color: Number.isInteger(n.color) && n.color! >= 1 && n.color! <= 4 ? n.color : undefined,
    note: typeof n.note === 'string' ? n.note : undefined,
    react: isReaction(n.react) ? n.react : undefined,
  });
  return {
    ...v,
    from: { id: String(v.from.id), name: String(v.from.name || 'A reader').slice(0, 60) },
    notes: v.notes.filter(ok).map(note),
    progress: pr,
  };
}

/* ---------- other readers' notes on a book ---------- */

/** A note from another reader, placed on this book (never a bookmark: `forWriter`). */
export interface FbNote extends Omit<FileNote, 'kind'> {
  kind: 'highlight' | 'mark';
  lost?: boolean;
  was?: string;
  sec?: number;
}
/** What of a reader's file their writer sees: not their bookmarks (where they meant to come
 *  back to: nothing for the writer). */
const forWriter = (f: NotesFile) => f.notes.filter((n): n is FbNote => n.kind !== 'bookmark');
interface FbReader {
  name: string;
  sent: number;
  notes: FbNote[];
  progress?: Progress;
}
/** Reader colours: the n-th reader of a book is drawn in `--r{n % 6 + 1}`. */
export const READER_COLOURS = 6;

/** Feedback received on one book: each reader's latest notes, placed on the text as it
 *  is now. Kept per book (`fb.<id>`); a reader's new file replaces their old one. */
export class Feedback {
  readers: Record<string, FbReader>;
  /** Readers not shown just now. */
  hidden = new Set<string>();
  /** Each block's notes, one entry for each of a note's paragraphs (`a`: the one in this
   *  block; `first`: it is the note's first, where its dot is). */
  private byKey = new Map<string, { r: string; n: FbNote; a: NoteAnchor; first: boolean }[]>();
  /** Notes on a passage the writer has settled (done, or won't change): off the page and
   *  out of the notes beside it, kept in the readers' list. */
  private settled = new Set<string>();

  constructor(
    private book: BookData,
    private keyIndex: KeyIndex,
  ) {
    this.readers = kv.get<Record<string, FbReader>>('fb.' + book.id, {});
    this.status = kv.get<Record<string, 'done' | 'wont'>>('fbst.' + book.id, {});
    this.index();
  }

  /** Readers in the order they first sent notes, with their colour. */
  list() {
    return Object.entries(this.readers).map(([id, r], i) => ({
      id,
      name: r.name,
      sent: r.sent,
      colour: (i % READER_COLOURS) + 1,
      count: r.notes.filter(n => !n.lost).length,
      lost: r.notes.filter(n => n.lost).length,
      progress: r.progress,
    }));
  }
  /** The reactions of the readers shown, counted: what a manuscript's readers felt. */
  reactions(): [Reaction, number][] {
    const n = new Map<Reaction, number>();
    for (const [r, rd] of Object.entries(this.readers))
      if (!this.hidden.has(r))
        for (const x of rd.notes) if (x.react && !x.lost) n.set(x.react, (n.get(x.react) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }
  colourOf(id: string) {
    return (Object.keys(this.readers).indexOf(id) % READER_COLOURS) + 1;
  }
  get size() {
    return Object.keys(this.readers).length;
  }

  /** Readers' notes in each section (those shown, placed on this version), for the
   *  contents' chapters: where the feedback is. */
  perSection(): Map<number, number> {
    const out = new Map<number, number>();
    for (const [r, rd] of Object.entries(this.readers)) {
      if (this.hidden.has(r)) continue;
      for (const n of rd.notes) {
        const h = !n.lost && this.keyIndex.get(n.key);
        if (h) out.set(h[0], (out.get(h[0]) ?? 0) + 1);
      }
    }
    return out;
  }

  private index() {
    this.byKey.clear();
    this.settled.clear();
    for (const g of this.gathered())
      if (this.status[this.passageId(g)]) for (const v of g.voices) this.settled.add(v.rid + '|' + v.n.id);
    for (const [r, rd] of Object.entries(this.readers)) {
      if (this.hidden.has(r)) continue;
      for (const n of rd.notes) {
        if (n.lost || this.settled.has(r + '|' + n.id)) continue;
        anchorsOf(n).forEach((a, i) => {
          let at = this.byKey.get(a.key);
          if (!at) this.byKey.set(a.key, (at = []));
          at.push({ r, n, a, first: i === 0 });
        });
      }
    }
  }
  private save() {
    kv.set('fb.' + this.book.id, this.readers);
    this.index();
  }

  /** A reader's notes, replacing their older ones (an older file changes nothing: false). */
  add(f: NotesFile): boolean {
    const had = this.readers[f.from.id];
    if (had && had.sent > f.sent) return false;
    this.readers[f.from.id] = {
      name: f.from.name || 'A reader',
      sent: f.sent,
      notes: forWriter(f).map(n => ({ ...n, anchors: n.anchors?.map(a => ({ ...a })) })),
      progress: f.progress,
    };
    this.save();
    return true;
  }
  remove(id: string) {
    delete this.readers[id];
    this.hidden.delete(id);
    this.save();
  }
  toggle(id: string) {
    if (this.hidden.has(id)) this.hidden.delete(id);
    else this.hidden.add(id);
    this.index();
  }

  /** Places every note not on its words (made on another version, or newly arrived): each
   *  of its paragraphs; those not found are let go, and the note is lost only when none is. */
  async place(core: Core) {
    const off: { n: FbNote; a: NoteAnchor }[] = [];
    for (const rd of Object.values(this.readers))
      for (const n of rd.notes)
        for (const a of anchorsOf(n)) {
          const h = this.keyIndex.get(a.key);
          const b = h && this.book.sections[h[0]].blocks[h[1]];
          if (!b || b.t.slice(a.s, a.e) !== a.quote) off.push({ n, a });
        }
    if (off.length) {
      const placed = await core.place(
        this.book.id,
        off.map(({ a }) => ({
          key: a.key,
          s: a.s,
          e: a.e,
          quote: a.quote,
          prefix: a.prefix,
          suffix: a.suffix,
          pos: a.pos,
        })),
      );
      const gone = new Set<NoteAnchor>();
      // (each note's words before any of its paragraphs moves; kept as it was if one changed)
      const before = new Map(off.map(({ n }) => [n, passageOf(n)]));
      const changed = new Set<FbNote>();
      off.forEach(({ n, a }, i) => {
        const p = placed[i];
        const h = p && p.how !== 'lost' ? this.keyIndex.get(p.key) : undefined;
        if (!p || !h) {
          gone.add(a);
          return;
        }
        const t = this.book.sections[h[0]].blocks[h[1]].t;
        if (p.how === 'changed') changed.add(n);
        Object.assign(a, { key: p.key, s: p.s, e: p.e, quote: t.slice(p.s, p.e) });
      });
      for (const n of new Set(off.map(x => x.n))) {
        const kept = anchorsOf(n).filter(a => !gone.has(a));
        if (changed.has(n) && !n.was) n.was = before.get(n);
        n.lost = !kept.length;
        if (!kept.length) continue;
        // (the top is the first paragraph still found)
        n.anchors = kept.length > 1 ? kept : undefined;
        Object.assign(n, { key: kept[0].key, s: kept[0].s, e: kept[0].e, quote: kept[0].quote });
      }
    }
    for (const rd of Object.values(this.readers)) for (const n of rd.notes) n.sec = this.keyIndex.get(n.key)?.[0];
    this.save();
  }

  /** Stretches of a block that readers marked, each with the colours of the readers who
   *  did (overlapping notes are cut into stretches with all of theirs). */
  segments(key: string): { s: number; e: number; colours: number[]; ids: string[] }[] {
    const ns = this.byKey.get(key)?.filter(x => x.n.kind === 'highlight');
    if (!ns?.length) return [];
    const cuts = [...new Set(ns.flatMap(x => [x.a.s, x.a.e]))].sort((a, b) => a - b);
    const out: { s: number; e: number; colours: number[]; ids: string[] }[] = [];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const [s, e] = [cuts[i], cuts[i + 1]];
      const on = ns.filter(x => x.a.s <= s && x.a.e >= e);
      if (!on.length) continue;
      const colours = [...new Set(on.map(x => this.colourOf(x.r)))];
      out.push({ s, e, colours, ids: on.map(x => x.r + '|' + x.n.id) });
    }
    return out;
  }

  /** Notes with something written that begin in a block: for the gutter's dots and their
   *  cards (a note over several paragraphs has its dot at its first). */
  written(key: string) {
    return (this.byKey.get(key) ?? []).filter(x => x.first && x.n.note && x.n.kind === 'highlight');
  }
  /** Where every readers' note on the page is (those with words: each has a card). */
  writtenAt(): { key: string; off: number }[] {
    const out: { key: string; off: number }[] = [];
    for (const [key, xs] of this.byKey)
      for (const x of xs) if (x.first && x.n.note && x.n.kind === 'highlight') out.push({ key, off: x.a.s });
    return out;
  }
  /** Paragraphs readers marked, in a block. */
  marked(key: string) {
    return (this.byKey.get(key) ?? []).filter(x => x.n.kind === 'mark');
  }

  /** One note by its reader and id. */
  find(rid: string) {
    const [r, id] = rid.split('|');
    const rd = this.readers[r];
    const n = rd?.notes.find(x => x.id === id);
    return n && { reader: rd.name, colour: this.colourOf(r), n };
  }

  /** What the writer decided about a passage (kept per book, `fbst.<id>`): done, or
   *  won't change; none is open. A passage is known by where it begins. */
  status: Record<string, 'done' | 'wont'> = {};
  passageId = (g: { key: string; s: number }) => `${g.key}:${g.s}`;
  setStatus(g: { key: string; s: number }, st: 'done' | 'wont' | null) {
    const id = this.passageId(g);
    if (st) this.status[id] = st;
    else delete this.status[id];
    kv.set('fbst.' + this.book.id, this.status);
    this.index();
  }
  /** A note's passage settled from its card beside the text (Resolve): done. */
  resolve(rid: string) {
    const g = this.gathered().find(x => x.voices.some(v => v.rid + '|' + v.n.id === rid));
    if (g) this.setStatus(g, 'done');
  }

  /** Passages as `gathered`, with what the writer decided about each. */
  passages() {
    return this.gathered().map(g => ({ ...g, st: this.status[this.passageId(g)] as 'done' | 'wont' | undefined }));
  }

  /** Everything, gathered by passage in reading order: notes on overlapping words are one
   *  entry with every reader's voice (a note over several paragraphs joins any it overlaps
   *  in one of them). A passage is known by where it begins (`key`, `s`); `quote` is all
   *  its words. */
  gathered() {
    const all: { r: string; n: FbNote }[] = [];
    // (a note not on this version's words, or not yet placed on them, is on no passage)
    for (const [r, rd] of Object.entries(this.readers))
      if (!this.hidden.has(r))
        for (const n of rd.notes) if (!n.lost && anchorsOf(n).every(a => this.keyIndex.has(a.key))) all.push({ r, n });
    const at = (a: { key: string; s: number }) => {
      const h = this.keyIndex.get(a.key);
      return h ? readingOrder(h[0], h[1], a.s) : Infinity;
    };
    all.sort((a, b) => at(a.n) - at(b.n));
    const groups: {
      key: string;
      sec: number;
      where: string;
      s: number;
      e: number;
      quote: string;
      ranges: { key: string; s: number; e: number }[];
      voices: {
        reader: string;
        colour: number;
        kind: FbNote['kind'];
        note?: string;
        react?: Reaction;
        was?: string;
        rid: string;
        n: FbNote;
      }[];
    }[] = [];
    const over = (a: { key: string; s: number; e: number }, b: { key: string; s: number; e: number }) =>
      a.key === b.key && a.s < b.e && b.s < a.e;
    for (const x of all) {
      const voice = {
        reader: this.readers[x.r].name,
        colour: this.colourOf(x.r),
        kind: x.n.kind,
        note: x.n.note,
        react: x.n.react,
        was: x.n.was,
        rid: x.r,
        n: x.n,
      };
      const rs = anchorsOf(x.n).map(({ key, s, e }) => ({ key, s, e }));
      const g = groups.find(g => rs.some(a => g.ranges.some(b => over(a, b))));
      if (!g) {
        const h = this.keyIndex.get(rs[0].key)!;
        groups.push({ ...rs[0], sec: h[0], where: chapTitle(this.book, h[0]), quote: '', ranges: rs, voices: [voice] });
        continue;
      }
      g.voices.push(voice);
      for (const a of rs) {
        const b = g.ranges.find(b => over(a, b));
        if (b) [b.s, b.e] = [Math.min(a.s, b.s), Math.max(a.e, b.e)];
        else g.ranges.push(a);
      }
      g.ranges.sort((a, b) => at(a) - at(b));
      Object.assign(g, { key: g.ranges[0].key, s: g.ranges[0].s, e: g.ranges[0].e });
    }
    for (const g of groups)
      g.quote = g.ranges
        .map(r => {
          const h = this.keyIndex.get(r.key)!;
          return this.book.sections[h[0]].blocks[h[1]].t.slice(r.s, r.e);
        })
        .join('\n\n');
    return groups;
  }
}

/** Which book in the library a notes file is for: the same file, else a book of the same
 *  title (another draft: its notes are placed on the text as it is now). */
export function targetOf(f: NotesFile, library: { id: string; title: string }[]) {
  return (
    library.find(b => b.id === f.book.id) ??
    library.find(b => b.title.trim().toLowerCase() === f.book.title.trim().toLowerCase()) ??
    null
  );
}

/** Stores a notes file against a book without opening it (placed when it opens). A
 *  reader's newer file replaces their older; an older one changes nothing (false). */
export function receive(f: NotesFile, bookId: string): boolean {
  const all = kv.get<Record<string, FbReader>>('fb.' + bookId, {});
  const had = all[f.from.id];
  if (had && had.sent > f.sent) return false;
  all[f.from.id] = { name: f.from.name || 'A reader', sent: f.sent, notes: forWriter(f), progress: f.progress };
  kv.set('fb.' + bookId, all);
  return true;
}
