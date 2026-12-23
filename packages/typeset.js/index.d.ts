// typeset.js: the elements and functions a site's script uses (the elements' attributes, events
// and methods are the package's README).

/** A bundled theme's name, or a theme as the reader exports one. */
export type Theme =
  'book' | 'slate' | 'linen' | 'clear' | 'warm' | 'open' | { format: 'typeset-theme/1'; [k: string]: unknown };

/** What a book is opened with: <typeset-book>'s attributes, in camelCase or as written, or a
 *  file in place of an address; not `back` (closing the book is the way back). */
export interface BookOptions {
  /** The book: EPUB, Word (.docx), Markdown or plain text, by its address, or as a file the page
   *  has (`TypesetBook.load`). */
  src: string | Blob | ArrayBuffer;
  /** What a file is called, where it is not a `File`: `notes.md`. */
  name?: string;
  /** Only these chapters: "3", "1-3". */
  chapters?: string | number;
  /** Where it opens: "text" (its first chapter, past the title page), a chapter's number, from
   *  1, or an EPUB CFI. A place kept (`remember`) comes first. */
  start?: 'text' | number | `epubcfi(${string})`;
  /** This and the seven below are where the reader starts from: they may change them, and their
   *  change stays (on later visits, with `remember`). As attributes of an element, all eight can
   *  be changed while the book is open. */
  theme?: Exclude<Theme, object>;
  /** The type, in steps from the theme's own size: -6 to 6. */
  size?: number;
  /** -10 to 10, wider as it grows. */
  margins?: number;
  /** 1 to 2, of the type's size. */
  lineSpacing?: number;
  /** As many as fit, without it. */
  columns?: 1 | 2 | 3;
  align?: 'justify' | 'start';
  /** The system's, without it. */
  appearance?: 'light' | 'dark';
  /** A colour, or "page" (whatever is behind the element). */
  paper?: string;
  endHref?: string;
  endLabel?: string;
  /** Keep the reader's place, highlights, bookmarks and settings in the browser. */
  remember?: boolean;
  /** The reader's own interface; what it does not show, no key opens (`minimal`, `none`: turning
   *  pages and following links alone). */
  ui?: 'full' | 'minimal' | 'none';
  /** Any of "contents settings find highlights links arrows", space separated. */
  off?: string;
  title?: string;
}

/** An entry of the book's contents. */
export interface Part {
  /** Its number in the contents, from 1 (`goTo({ section })`). */
  section: number;
  /** Its number among the chapters, from 1; null, not a chapter (a preface). */
  chapter: number | null;
  title: string;
}

/** A match: its number among those found, from 1 (`goTo({ result })`), and its words with some
 *  of those either side. */
export interface Found extends Part {
  result: number;
  before: string;
  match: string;
  after: string;
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';
/** Where something is in the book: an entry of its contents, or nowhere. */
export type Where = { [k in keyof Part]: Part[k] | null };

/** A reader's highlight, where it begins: nowhere, if the book has changed and no longer has its
 *  words. */
export interface Highlight extends Where {
  /** Its name here (`goTo({ highlight })`), the same as long as it is kept. */
  highlight: string;
  /** Its words; paragraphs are a blank line apart. */
  text: string;
  /** A little of what is on either side, by which its words are found again. */
  before: string;
  after: string;
  note: string;
  color: HighlightColor;
  cfi: string | null;
}

export interface TypesetBookEvents {
  /** `chapters`: how many. */
  'typeset-ready': CustomEvent<{ title: string; chapters: number; contents: Part[] }>;
  /** `at`: 0 to 1. `page`: the first in view, from 1, of `pages`, which change with the type
   *  and the window. `cfi`: the first text in view (an EPUB's; a place to keep, whatever the
   *  type). The part of the book is null on the title page and past the text. */
  'typeset-progress': CustomEvent<{ at: number; page: number; pages: number; cfi: string | null } & Where>;
  /** What the reader selects, and where it begins; `text` is empty when nothing is any more.
   *  `cfi`: from its beginning to its end, in an EPUB. */
  'typeset-select': CustomEvent<{ text: string; cfi: string | null } & Where>;
  /** All of them, whenever one is made, changed or removed, by the page or in the reader. */
  'typeset-highlights': CustomEvent<{ highlights: Highlight[] }>;
  /** One the reader presses. */
  'typeset-press': CustomEvent<Highlight>;
  'typeset-end': CustomEvent<Record<string, never>>;
  'typeset-error': CustomEvent<{ message: string }>;
  /** The reader's Back, with `back` and no address: cancel it to go the page's own way. */
  'typeset-back': CustomEvent<Record<string, never>>;
  /** Where the book is: in its box on the page, or filling the page's window. */
  'typeset-place': CustomEvent<{ place: 'box' | 'window' }>;
}

export interface TypesetOpenEvents {
  /** The book is over the window: the <typeset-book> whose own events tell of it. */
  'typeset-open': CustomEvent<{ book: TypesetBook }>;
  'typeset-close': CustomEvent<Record<string, never>>;
}

/** `addEventListener`, and its opposite, on an element that has events of its own beside the
 *  browser's. */
interface Listen<Element, Events, Options> {
  <K extends keyof (Events & HTMLElementEventMap)>(
    type: K,
    listener: (this: Element, e: (Events & HTMLElementEventMap)[K]) => void,
    options?: boolean | Options,
  ): void;
  (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | Options): void;
}

/** <typeset-book>: a book in its place on the page: a page's shape, unless the page's CSS
 *  sizes it. */
export interface TypesetBook extends HTMLElement {
  /** Opens a book the page has, in place of the one at `src`: a file its visitor chose, or one it
   *  fetched itself or made. `name`: a File's own, without it (a name in `.md` is Markdown). */
  load(file: Blob | ArrayBuffer, name?: string): void;
  /** Once ready: turns to the next page (or the next two, side by side), or back. */
  next(): void;
  prev(): void;
  /** Once ready: to a chapter (counted from 1), an entry of the contents, a match last found, a
   *  highlight, or a place (an EPUB CFI, or 0 to 1, as `typeset-progress` says them). */
  goTo(
    where:
      | { chapter: number }
      | { section: number }
      | { result: number }
      | { highlight: string }
      | { cfi: string }
      | { at: number },
  ): void;
  /** Once ready: finds words, as the reader's own Find does, and marks them in the book: how many
   *  matches there are, and the first 1000. An empty query puts the marks away. */
  find(query: string): Promise<{ total: number; results: Found[] }>;
  /** Once ready: the reader's highlights, in the book's order. */
  highlights(): Promise<Highlight[]>;
  /** Highlights what is selected (yellow, unless told); null when nothing is. One over others takes
   *  them in, their notes with them. */
  highlight(as?: { color?: HighlightColor; note?: string }): Promise<Highlight | null>;
  /** Null when there is none such. */
  changeHighlight(highlight: string, as: { color?: HighlightColor; note?: string }): Promise<Highlight | null>;
  removeHighlight(highlight: string): Promise<void>;
  /** Puts back what the page kept: the book has these highlights and no others. Each goes where its
   *  `cfi` leads if its words are there, otherwise where its words are found. The answer is all of
   *  them as they are then. One without a name (`highlight`) is given one. */
  setHighlights(highlights: (Partial<Highlight> & ({ text: string } | { cfi: string }))[]): Promise<Highlight[]>;
  setTheme(theme: Theme): void;
  /** Fills the page's window with the book, as the reader's own Expand does. */
  expand(): void;
  /** Puts it back in its box. */
  collapse(): void;
  addEventListener: Listen<TypesetBook, TypesetBookEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetBook, TypesetBookEvents, EventListenerOptions>;
}

/** <typeset-open>: what it holds (or the book's cover) opens the book over the window. */
export interface TypesetOpen extends HTMLElement {
  /** The <typeset-book> it opened, while open. */
  readonly book: TypesetBook | null;
  open(): void;
  close(): void;
  addEventListener: Listen<TypesetOpen, TypesetOpenEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetOpen, TypesetOpenEvents, EventListenerOptions>;
}

/** <typeset-library>: a shelf from a list of books, each opened in place. What the open book
 *  tells is heard on it. */
export interface TypesetLibrary extends HTMLElement {
  /** The <typeset-book> open in it. */
  readonly book: TypesetBook | null;
  addEventListener: Listen<TypesetLibrary, TypesetBookEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetLibrary, TypesetBookEvents, EventListenerOptions>;
}

/** A book over the whole window; closing it (×, Escape or the browser's Back) removes it
 *  and restores the page. */
export function open(options: BookOptions, onclose?: () => void): { book: TypesetBook; close(): void };

/** Where the reader's folder is served (`npx typeset.js` put it there), when not at /typeset/;
 *  before any book is shown. */
export function serveFrom(path: string): void;

declare global {
  interface HTMLElementTagNameMap {
    'typeset-book': TypesetBook;
    'typeset-open': TypesetOpen;
    'typeset-library': TypesetLibrary;
  }
}
