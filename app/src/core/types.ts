/** What the engine deals in (`Core`): books as the importer makes them, layouts, the books
 *  kept, notes' anchors.
 *
 *  The book (`BookData`) comes with short field names (typeset_model::js). It is made
 *  afresh each time a book opens and kept nowhere, so its names can change on both sides
 *  at once. What each holds:
 *
 *    k     a section's kind (0 front matter, 1 chapter), or a block's (`BlockKind`)
 *    t     a block's or a note's text
 *    r     its runs, three numbers to a run: start, end, `Style` bits
 *    l     a block's links: start, end, where to
 *    h     a section's head, as the book wrote it
 *    b     a head line's block
 *    z     a head line's size, the text's being 1
 *    a     a head line's place: 0 the start, 1 centred, 2 the end
 *    img   an image block's image (its index in `images`)
 *    tb    a table block's shape
 *    m     a list item's mark
 *    at    the key of the block a note is printed at
 *    f     the faces a section (or the book's title and notes) is set in (`Faces`)
 *
 *  Elsewhere `s` and `e` are a range's start and end in a block's text, UTF-16. A note's
 *  (`NoteAnchor`) are kept, so those keep their names. */
import type { FontFile } from './fonts';

/** What the importer makes of a file, as a number: `typeset_ingest::VERSION` (scripts/rules.mjs
 *  checks they agree).
 *  A book read by an earlier one is read again from its address (core/embed.ts). */
export const IMPORTER_VERSION = 10;
/** A book read by an earlier importer than this one. */
export const stale = (e: Kept) => (e.importer ?? 0) < IMPORTER_VERSION;

/** The book as the reader receives it (offsets are UTF-16). Mirrors typeset_model::js. */
export interface BookData {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  lang: string;
  words: number;
  /** The leading the book sets its text in, where it sets one (an EPUB's styles). */
  leading: number | null;
  /** Its pages turn from right to left: its first is the right one of two. */
  rtl: boolean;
  sections: SectionData[];
  notes: NoteData[];
  /** Each image's width, height (0 for a rich block not yet measured), description, type. */
  images: [number, number, string, string][];
  /** The faces its title and notes are set in. */
  f: Faces;
}
/** What text is set in: each face used (`Style`'s italic and bold; 4 the monospaced one; 8 at
 *  the regular weight whatever the theme's) with its characters beyond ASCII, each once
 *  (crates/engine/src/faces.rs). The page fetches the typefaces that have them. */
export type Faces = [face: number, letters: string][];
export interface SectionData {
  /** 0 front matter, 1 chapter */
  k: 0 | 1;
  part: string;
  label: string;
  num: string;
  title: string;
  blocks: BlockData[];
  /** The chapter's head as the book wrote it: its lines (each with its size, the text's
   *  being 1, and where it is set: 0 the start, 1 centred, 2 the end) and the space above
   *  and below, in the text's em; none for Word and Markdown. */
  h?: { lines: { b: BlockData; z: number; a: 0 | 1 | 2 }[]; above: number; below: number } | null;
  /** The faces it is set in. */
  f: Faces;
}
export interface BlockData {
  k: BlockKind;
  key: string;
  t: string;
  /** start, end, style triples */
  r: number[];
  /** Links: start, end, and where to: `n:12` a note, `b:<key>` a block, `u:<url>` the web. */
  l?: [number, number, string][];
  /** An image block's image. */
  img?: number;
  /** A table's shape: columns, header rows, each cell's column span. */
  tb?: { cols: number; header_rows: number; spans: number[] };
  /** What marks a list item ("3.", "•"); empty for a further paragraph of one. */
  m?: string;
}
export interface NoteData {
  label: string;
  t: string;
  r: number[];
  at: string | null;
}
export const enum BlockKind {
  P = 0,
  H = 1,
  Q = 2,
  Li = 3,
  Verse = 4,
  Attrib = 5,
  Sign = 6,
  Center = 7,
  Break = 8,
  Image = 9,
  Table = 10,
  Pre = 11,
}
export const enum Style {
  Italic = 1,
  Bold = 2,
  SmallCaps = 4,
  Sup = 8,
  Sub = 16,
  Struck = 32,
  Code = 64,
}

export interface LayoutParams {
  size: number;
  measure: number;
  rows: number;
  headRows: number;
  justify: boolean;
  hyphenate: boolean;
  /** Row height, px (images fill whole rows). */
  lh: number;
  /** Glyph advances rounded to whole px (browsers without subpixel positioning). */
  round: boolean;
  /** Glyph advances rounded to 1/60 px (Firefox lays text out in such units). */
  appUnits: boolean;
  /** Families in fallback order. */
  font: string[];
  /** The page's own fallback after them is a sans, not a serif. */
  sans: boolean;
  /** Weights of body text and bold. */
  wght: number;
  bold: number;
  /** Letter spacing and extra word spacing, px. */
  ls: number;
  ws: number;
  /** Further font axes, e.g. ["SOFT", 50]. */
  axes: [string, number][];
  /** How the browser kerns around word spaces, for faces that kern with the space:
   *  0 not at all, 1 a glyph with the space after it (WebKit), 2 both sides (Chromium). */
  spaceKern: 0 | 1 | 2;
  /** The browser shapes each inline element on its own: no kerning across a link's edge
   *  (WebKit). */
  linkRuns: boolean;
}

/** Where a note was: its block, UTF-16 offsets (`s` start, `e` end), the words and a
 *  little either side, and how far through the book (0–1), if known. Highlights are kept in the
 *  browser with these fields (`ann.<id>`). */
export interface NoteAnchor {
  key: string;
  s: number;
  e: number;
  quote: string;
  /** The text before and after the quote. Empty at the edge of a paragraph, and absent if it is not
   *  known, as for a highlight that the page gives only as text. */
  prefix?: string;
  suffix?: string;
  pos?: number;
}
/** Where it is now. `same`: unmoved; `moved`: the same words elsewhere; `changed`: the
 *  words were reworded; `lost`: not found (key and offsets as they were). */
export interface Placed {
  key: string;
  s: number;
  e: number;
  how: 'same' | 'moved' | 'changed' | 'lost';
}

/** A place in the text by its block's key (UTF-16). */
export type Place = [key: string, off: number];
/** A place an EPUB CFI names: a block's key and its section. The block may be a line of the
 *  chapter's head, which is not one of the section's. */
export interface Spot {
  sec: number;
  key: string;
  off: number;
}

/** A book kept in this browser, in the list of them (db.ts). */
export interface Kept {
  id: string;
  /** The importer's version that read it (none: before versions were kept). */
  importer?: number;
}

/** The engine's worker, as the client calls it and the worker answers (core/web.ts,
 *  core/worker.ts): each operation's arguments and result as they travel. Both sides are
 *  typed by it, so an operation renamed or changed on one side alone fails type checking.
 *  `Core`'s own where they travel as they are; written out where the wire differs. */
export type WorkerOps = Pick<Core, 'layout' | 'find' | 'place' | 'cfis' | 'findCfi' | 'probe'> & {
  /** Reads a file: the book as it is saved, for the engine that will lay it out. */
  read(bytes: Uint8Array, name: string, chapters?: [number, number], has?: string[]): Promise<Read | string>;
  /** Takes a book another engine has read, as saved. */
  take(saved: Uint8Array): Promise<void>;
  /** The book, as JSON. */
  open(id: string): Promise<string>;
  /** The measured sizes, three numbers to a block; gives the book as it is then to be saved. */
  setImageSizes(id: string, flat: number[]): Promise<Uint8Array>;
  /** The book out of the engine's memory (it stays in storage). */
  forget(id: string): Promise<void>;
  memory(): Promise<{ wasm: number }>;
  faultForTest(overflow: boolean): Promise<void>;
};

/** A book just read from its file (`WorkerOps.read`). */
export interface Read {
  kept: Kept;
  saved: Uint8Array;
  /** By index; null for one with nothing to show. */
  images: ({ mime: string; bytes: Uint8Array } | null)[];
}

/** What the reader needs from the engine. */
export interface Core {
  /** A file is on its way: the engine that will read it starts now. */
  expectFile(): void;
  /** A book kept will most likely be opened: the engine takes it in now. */
  expect(id: string): void;
  /** Reads a file; with `chapters`, only those (an extract); not again, if its book is one of
   *  those the browser `has`. The book can be opened at once; `stored` is when it is kept, and
   *  fails if it cannot be. */
  importFile(
    bytes: Uint8Array,
    name: string,
    chapters?: [number, number],
    has?: string[],
  ): Promise<{ id: string; stored: Promise<void> }>;
  /** The book's content. */
  open(id: string): Promise<BookData>;
  /** Encoded layout table for the given sections (all when empty), measured with `files`: all
   *  they are drawn with (`filesFor`), of which the engine fetches those it has not got. */
  layout(id: string, sections: number[], p: LayoutParams, files: FontFile[]): Promise<ArrayBuffer>;
  /** A book, and all that is kept with it, removed. */
  remove(id: string): Promise<void>;
  /** Find in book: `[total, phrase, (sec, block, s, e) × hits]`, UTF-16 offsets. */
  find(id: string, query: string, limit: number): Promise<Uint32Array>;
  /** Places notes on a book as it is now (changed by its author, or read again): where
   *  each belongs and how it was found (see crates/engine/src/anchor.rs). */
  place(id: string, anchors: NoteAnchor[]): Promise<Placed[]>;
  /** The EPUB CFIs of stretches of the text (a place, where both ends are one), null for each
   *  that has none: Word and Markdown have none (see crates/engine/src/cfi.rs). */
  cfis(id: string, of: [Place, Place][]): Promise<(string | null)[]>;
  /** Where a CFI leads: a place, or a stretch's two; null if it is none, or the book has none. */
  findCfi(id: string, cfi: string): Promise<Spot[] | null>;
  /** [exact, whole px, 1/60 px] widths of each probe string in body text. */
  probe(p: LayoutParams, texts: string[], files: FontFile[]): Promise<number[]>;
  /** The books kept. */
  kept(): Promise<Kept[]>;
  /** A URL the page can show a book's image from. */
  imageURL(id: string, idx: number): Promise<string>;
  /** An image's bytes (a rich block's XHTML). */
  imageBytes(id: string, idx: number): Promise<Uint8Array>;
  /** Sizes measured for rich blocks, `[index, w, h]`, kept with the book. */
  setImageSizes(id: string, sizes: [number, number, number][]): Promise<void>;
}
