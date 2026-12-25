/** The types of the engine's interface (`Core`): books, layouts, the anchors of highlights, and the
 *  list of stored books.
 *
 *  `BookData` has short field names, which are those of typeset_model::js. It is made each time a
 *  book opens and is never stored, so its names can be changed on both sides together. They are:
 *
 *    k     the kind of a section (0 front matter, 1 chapter) or of a block (`BlockKind`)
 *    t     the text of a block or a note
 *    r     its runs, three numbers for each: start, end, `Style` bits
 *    l     a block's links: start, end, target
 *    h     a section's head, as it is in the book
 *    b     the block of a head line
 *    z     the size of a head line, as a factor of the text's size
 *    a     the alignment of a head line: 0 start, 1 centred, 2 end
 *    img   the image of an image block, as an index in `images`
 *    tb    the shape of a table block
 *    m     the mark of a list item
 *    at    the key of the block where a note is printed
 *    f     the faces that a section, or the book's title and notes, is set in (`Faces`)
 *
 *  Elsewhere `s` and `e` are the start and end of a range in a block's text, in UTF-16 units. The
 *  fields of a `NoteAnchor` are stored in the browser, so their names cannot be changed. */
import type { FontFile } from './fonts';

/** The version of the importer: `typeset_ingest::VERSION` (scripts/rules.mjs checks that they are
 *  equal). A book that an earlier version imported is imported again (core/source.ts). */
export const IMPORTER_VERSION = 11;
/** Whether a stored book was imported by an earlier version of the importer. */
export const stale = (e: Kept) => (e.importer ?? 0) < IMPORTER_VERSION;

/** A book as the reader receives it, with offsets in UTF-16 units (`typeset_model::js`). */
export interface BookData {
  id: string;
  title: string;
  subtitle: string;
  author: string;
  lang: string;
  words: number;
  /** The line height of the book's text as a factor of its size, if an EPUB's styles set one. */
  leading: number | null;
  /** The pages turn from right to left: of two pages side by side, the right one comes first. */
  rtl: boolean;
  sections: SectionData[];
  notes: NoteData[];
  /** Each image's width, height (0 for a rich block not measured yet), description, type. */
  images: [number, number, string, string][];
  /** The faces that its title and notes are set in. */
  f: Faces;
}
/** The faces that a text is set in, each with its characters beyond ASCII, without repeats
 *  (crates/engine/src/faces.rs). A face is a sum of bits: italic and bold as in `Style`, 4 for the
 *  monospaced face, and 8 for the regular weight whatever the theme's weight is. The page loads the
 *  font files that have these characters. */
export type Faces = [face: number, letters: string][];
export interface SectionData {
  /** 0 front matter, 1 chapter */
  k: 0 | 1;
  part: string;
  label: string;
  num: string;
  title: string;
  blocks: BlockData[];
  /** The chapter's head as it is in the book. Each line has its size, as a factor of the text's
   *  size, and its alignment: 0 start, 1 centred, 2 end. The space above and below is in em of the
   *  text. Word and Markdown files have none. */
  h?: { lines: { b: BlockData; z: number; a: 0 | 1 | 2 }[]; above: number; below: number } | null;
  /** The faces that the section is set in. */
  f: Faces;
}
export interface BlockData {
  k: BlockKind;
  key: string;
  t: string;
  /** Three numbers for each run: start, end, style. */
  r: number[];
  /** Links: start, end, target. The target is `n:12` for a note, `b:<key>` for a block and
   *  `u:<url>` for a URL. */
  l?: [number, number, string][];
  /** The index of an image block's image. */
  img?: number;
  /** The shape of a table: its columns, its header rows, and the column span of each cell. */
  tb?: { cols: number; header_rows: number; spans: number[] };
  /** The mark of a list item ("3.", "•"). Empty for a further paragraph of an item. */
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
  Caption = 12,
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
  /** Row height in px. The height of an image is a whole number of rows. */
  lh: number;
  /** Glyph advances are rounded to whole px, as in browsers without subpixel positioning. */
  round: boolean;
  /** Glyph advances are rounded to 1/60 px, the unit in which Firefox lays out text. */
  appUnits: boolean;
  /** Font families in fallback order. */
  font: string[];
  /** The generic font after them is sans-serif, not serif. */
  sans: boolean;
  /** The weights of body text and of bold. */
  wght: number;
  bold: number;
  /** Letter spacing and additional word spacing, in px. */
  ls: number;
  ws: number;
  /** Other font axes, for example ["SOFT", 50]. */
  axes: [string, number][];
  /** How the browser kerns around word spaces, in faces that kern with the space: 0 not at all, 1
   *  only a glyph with the space after it (WebKit), 2 on both sides of the space (Chromium). */
  spaceKern: 0 | 1 | 2;
  /** The browser shapes each inline element separately, so there is no kerning across the edge of a
   *  link (WebKit). */
  linkRuns: boolean;
}

/** The place of a highlight: its block, its start and end in the block (`s`, `e`, in UTF-16 units),
 *  its text and a little of the text before and after it, and how far through the book it is (0 to
 *  1), if known. Highlights are stored in the browser with these fields (`ann.<id>`). */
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
/** The place found for an anchor. `same`: the text is where it was. `moved`: the same text is
 *  elsewhere. `changed`: the text was reworded. `lost`: it was not found, and the key and offsets
 *  are the old ones. */
export interface Placed {
  key: string;
  s: number;
  e: number;
  how: 'same' | 'moved' | 'changed' | 'lost';
}

/** A place in the text: a block's key, and an offset in UTF-16 units. */
export type Place = [key: string, off: number];
/** The place that an EPUB CFI names. The block may be a line of the chapter's head, which is not
 *  among the blocks of its section. */
export interface Spot {
  sec: number;
  key: string;
  off: number;
}

/** A stored book, as an entry of their list (db.ts). */
export interface Kept {
  id: string;
  /** The version of the importer that read it. Old entries do not have one. */
  importer?: number;
}

/** The operations of the engine's worker, with their arguments and results as they are sent. The
 *  page's side (core/engine.ts) and the worker (core/worker.ts) both use this type, so a change on
 *  one side only fails type checking. Operations that are sent unchanged are taken from `Core`. */
export type WorkerOps = Pick<Core, 'layout' | 'find' | 'place' | 'cfis' | 'findCfi' | 'probe'> & {
  /** Imports a file, and returns the book in its saved form. If the book is one of those in `has`,
   *  it returns only the id. */
  read(bytes: Uint8Array, name: string, chapters?: [number, number], has?: string[]): Promise<Read | string>;
  /** Loads a book in its saved form. */
  take(saved: Uint8Array): Promise<void>;
  /** The book as JSON (`BookData`). */
  open(id: string): Promise<string>;
  /** Sets the sizes of rich blocks, three numbers for each, and returns the book to be saved. */
  setImageSizes(id: string, flat: number[]): Promise<Uint8Array>;
  /** Removes a book from the engine's memory. It stays stored. */
  forget(id: string): Promise<void>;
  memory(): Promise<{ wasm: number }>;
  faultForTest(overflow: boolean): Promise<void>;
};

/** A book that was just imported (`WorkerOps.read`). */
export interface Read {
  kept: Kept;
  saved: Uint8Array;
  /** By index. Null for an image that cannot be shown. */
  images: ({ mime: string; bytes: Uint8Array } | null)[];
}

/** What the reader uses of the engine and of the stored books. */
export interface Core {
  /** Starts the worker that will import a file, before the file has arrived. */
  expectFile(): void;
  /** Loads a stored book into the engine, before it is opened. */
  expect(id: string): void;
  /** Imports a file, or only the given `chapters` of it. If the book is one of those in `has`, it
   *  is not imported again. The book can be opened at once. `stored` resolves when the book is
   *  stored, and rejects if it cannot be. */
  importFile(
    bytes: Uint8Array,
    name: string,
    chapters?: [number, number],
    has?: string[],
  ): Promise<{ id: string; stored: Promise<void> }>;
  /** The book's content. */
  open(id: string): Promise<BookData>;
  /** The layout table of the given sections, or of all if none are given (`encode` in
   *  crates/press/src/lib.rs). `files` are all the font files that the text is drawn with
   *  (`filesFor`). The worker fetches those that the engine does not have. */
  layout(id: string, sections: number[], p: LayoutParams, files: FontFile[]): Promise<ArrayBuffer>;
  /** Removes a book and everything stored with it. */
  remove(id: string): Promise<void>;
  /** Searches a book. The result is `[total, phrase, (sec, block, s, e) × hits]`. */
  find(id: string, query: string, limit: number): Promise<Uint32Array>;
  /** Finds the places of highlights in the present version of a book, which may have changed since
   *  they were made (crates/engine/src/anchor.rs). */
  place(id: string, anchors: NoteAnchor[]): Promise<Placed[]>;
  /** The EPUB CFI of each range of the text, or of a place if both ends are the same. Null where
   *  there is none, as in Word and Markdown files (crates/engine/src/cfi.rs). */
  cfis(id: string, of: [Place, Place][]): Promise<(string | null)[]>;
  /** The place that a CFI names, or the two ends of a range. Null if there is no such place. */
  findCfi(id: string, cfi: string): Promise<Spot[] | null>;
  /** The widths of each string in body text: exact, with advances of whole px, and of 1/60 px. */
  probe(p: LayoutParams, texts: string[], files: FontFile[]): Promise<number[]>;
  /** The stored books. */
  kept(): Promise<Kept[]>;
  /** A URL of a book's image, for display in the page. */
  imageURL(id: string, idx: number): Promise<string>;
  /** The content of an image. For a rich block it is XHTML. */
  imageBytes(id: string, idx: number): Promise<Uint8Array>;
  /** Stores the measured sizes of rich blocks, `[index, width, height]`, with the book. */
  setImageSizes(id: string, sizes: [number, number, number][]): Promise<void>;
}
