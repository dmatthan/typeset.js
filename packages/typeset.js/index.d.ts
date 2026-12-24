// The public types of typeset.js: the elements, their events, `open()` and `serveFrom()`. The
// README documents the attributes, events and methods.

/** The name of a bundled theme. */
export type ThemeName = 'book' | 'slate' | 'linen' | 'clear' | 'warm' | 'open';

/** The colours of a custom theme, such as `#1d2b33`. */
export interface ThemeColors {
  paper?: string;
  ink?: string;
  accent?: string;
}

/** A custom theme for `setTheme()`. The README gives the range and default of each field. */
export interface CustomTheme {
  format: 'typeset-theme/1';
  /** The name in the reader's list of themes. */
  name?: string;
  font?: {
    /** One of the bundled fonts. */
    family?: string;
    fallback?: 'serif' | 'sans';
    weight?: number;
    boldWeight?: number;
    boldTextWeight?: number;
    /** Axes of a variable font, such as `{ SOFT: 50 }`. */
    axes?: Record<string, number>;
  };
  layout?: {
    size?: number;
    lineSpacing?: number;
    characterSpacing?: number;
    wordSpacing?: number;
    margins?: number;
    justify?: boolean;
    hyphenate?: boolean;
    boldText?: boolean;
  };
  light?: ThemeColors;
  dark?: ThemeColors;
}

/** The options of `open()`: the attributes of <typeset-book> in camelCase, except `back`. */
export interface BookOptions {
  /** The book: EPUB, Word (.docx), Markdown or plain text, as a URL or a file. */
  src: string | Blob | ArrayBuffer;
  /** The file name of a `Blob` or an `ArrayBuffer`, such as `notes.md`. */
  name?: string;
  /** The chapters to show: "3" or "1-3". */
  chapters?: string | number;
  /** Where the book opens: "text" (the first chapter), a chapter number, from 1, or an EPUB CFI.
   *  A position saved by `remember` takes precedence. */
  start?: 'text' | number | `epubcfi(${string})`;
  /** The initial theme. The options from `theme` to `paper` set the initial appearance, which the
   *  user can change in the reader. The corresponding attributes can be changed while the book is
   *  open. */
  theme?: ThemeName;
  /** Type size, in steps from the default: -6 to 6. */
  size?: number;
  /** Page margins, in steps from the default: -10 (narrowest) to 10 (widest). */
  margins?: number;
  /** Line height as a multiple of the type size: 1 to 2. */
  lineSpacing?: number;
  /** Default: one or two, depending on the width. */
  columns?: 1 | 2 | 3;
  align?: 'justify' | 'start';
  /** Default: the system setting. */
  appearance?: 'light' | 'dark';
  /** Background: an opaque CSS colour, or "page" for the background behind the element. */
  paper?: string;
  /** URL of a link after the last page. */
  endHref?: string;
  /** Text of that link, at most 60 characters. */
  endLabel?: string;
  /** Saves the position, highlights, bookmarks and settings in the browser. */
  remember?: boolean;
  /** How much of the interface is shown. `minimal` is the title and page number. Keyboard shortcuts
   *  are limited accordingly. */
  ui?: 'full' | 'minimal' | 'none';
  /** Features to remove, separated by spaces: contents, settings, find, highlights, links,
   *  arrows. */
  off?: string;
  /** Accessible name of the iframe. */
  title?: string;
}

/** An entry in the book's contents. */
export interface Part {
  /** Its number in the contents, from 1. */
  section: number;
  /** Its number among the chapters, from 1. Null if it is not a chapter, such as a preface. */
  chapter: number | null;
  title: string;
}

/** A search result. */
export interface Found extends Part {
  /** Its number, from 1. */
  result: number;
  /** Text before the match. */
  before: string;
  match: string;
  /** Text after the match. */
  after: string;
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink';
/** The entry of the contents that a position is in. All fields are null if it is in none. */
export type Where = { [k in keyof Part]: Part[k] | null };

/** A highlight. `section`, `chapter` and `title` are those of its start, or null if its text is no
 *  longer in the book. */
export interface Highlight extends Where {
  /** Its id, which does not change. */
  highlight: string;
  /** The highlighted text, with a blank line between paragraphs. */
  text: string;
  /** A few words of context, used to find the text again. */
  before: string;
  after: string;
  note: string;
  color: HighlightColor;
  cfi: string | null;
}

export interface TypesetBookEvents {
  /** The book is open. `chapters` is the number of chapters. */
  'typeset-ready': CustomEvent<{ title: string; chapters: number; contents: Part[] }>;
  /** The page in view has changed. `at` is from 0 to 1. `page` is the first page in view, from 1;
   *  `page` and `pages` depend on the type size and the box. `cfi` is the first text in view, or
   *  null if the book is not an EPUB. `section`, `chapter` and `title` are null on the title page
   *  and the closing page. */
  'typeset-progress': CustomEvent<{ at: number; page: number; pages: number; cfi: string | null } & Where>;
  /** The text selection has changed. `text` is empty when the selection is cleared. `cfi` is the
   *  range of the selection, or null if the book is not an EPUB. */
  'typeset-select': CustomEvent<{ text: string; cfi: string | null } & Where>;
  /** A highlight was added, changed or removed, by the user or by a script. `highlights` is the
   *  full list. */
  'typeset-highlights': CustomEvent<{ highlights: Highlight[] }>;
  /** The user clicked or tapped a highlight. */
  'typeset-press': CustomEvent<Highlight>;
  /** The last page was reached for the first time. */
  'typeset-end': CustomEvent<Record<string, never>>;
  /** The book could not be opened, or the reader was not found. */
  'typeset-error': CustomEvent<{ message: string }>;
  /** The user pressed Back, and `back` has no URL. The default action, going back in the page's
   *  history, can be cancelled with `preventDefault()`. */
  'typeset-back': CustomEvent<Record<string, never>>;
  /** The book was expanded to fill the window, or returned to its box. */
  'typeset-place': CustomEvent<{ place: 'box' | 'window' }>;
}

export interface TypesetOpenEvents {
  /** The book was opened. `book` is its <typeset-book>, which dispatches the reading events. */
  'typeset-open': CustomEvent<{ book: TypesetBook }>;
  /** The book was closed. */
  'typeset-close': CustomEvent<Record<string, never>>;
}

/** `addEventListener` and `removeEventListener` for an element with its own events. */
interface Listen<Element, Events, Options> {
  <K extends keyof (Events & HTMLElementEventMap)>(
    type: K,
    listener: (this: Element, e: (Events & HTMLElementEventMap)[K]) => void,
    options?: boolean | Options,
  ): void;
  (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | Options): void;
}

/** <typeset-book>: a book in a box on the page. */
export interface TypesetBook extends HTMLElement {
  /** Opens a file in place of `src`. `name` defaults to the name of a `File`; a name ending in
   *  `.md` identifies Markdown. */
  load(file: Blob | ArrayBuffer, name?: string): void;
  /** Turns to the next page, or pair of pages. Throws before `typeset-ready`. */
  next(): void;
  /** Turns to the previous page, or pair of pages. Throws before `typeset-ready`. */
  prev(): void;
  /** Goes to a chapter or an entry of the contents (from 1), a match of the last `find()`, a
   *  highlight, an EPUB CFI, or a fraction of the book (0 to 1). Throws before `typeset-ready`. */
  goTo(
    where:
      | { chapter: number }
      | { section: number }
      | { result: number }
      | { highlight: string }
      | { cfi: string }
      | { at: number },
  ): void;
  /** Searches the book and marks the matches. Resolves to the number of matches and the first 1000.
   *  An empty query removes the marks. Rejects before `typeset-ready`, as do the methods for
   *  highlights. */
  find(query: string): Promise<{ total: number; results: Found[] }>;
  /** The highlights, in the order of the book. */
  highlights(): Promise<Highlight[]>;
  /** Highlights the selected text, in yellow by default. Resolves to null if nothing is selected. A
   *  highlight that overlaps others is merged with them, including their notes. */
  highlight(as?: { color?: HighlightColor; note?: string }): Promise<Highlight | null>;
  /** Changes the colour or the note. Resolves to null if there is no highlight with that id. */
  changeHighlight(highlight: string, as: { color?: HighlightColor; note?: string }): Promise<Highlight | null>;
  removeHighlight(highlight: string): Promise<void>;
  /** Replaces all highlights. Each is placed by its `cfi` if its text is there, and otherwise by
   *  searching for its text. One without an id (`highlight`) is given one. Resolves to the
   *  resulting list. */
  setHighlights(highlights: (Partial<Highlight> & ({ text: string } | { cfi: string }))[]): Promise<Highlight[]>;
  /** Sets the theme, replacing the user's choice. Throws before `typeset-ready`. */
  setTheme(theme: ThemeName | CustomTheme): void;
  /** Fills the browser window with the book, like the Expand button. */
  expand(): void;
  /** Returns the book to its box. */
  collapse(): void;
  addEventListener: Listen<TypesetBook, TypesetBookEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetBook, TypesetBookEvents, EventListenerOptions>;
}

/** <typeset-open>: a button, a link or the book's cover, which opens the book over the whole
 *  window. */
export interface TypesetOpen extends HTMLElement {
  /** The open <typeset-book>, or null. */
  readonly book: TypesetBook | null;
  open(): void;
  close(): void;
  addEventListener: Listen<TypesetOpen, TypesetOpenEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetOpen, TypesetOpenEvents, EventListenerOptions>;
}

/** <typeset-library>: a grid of covers for a list of books, each of which opens in place. The
 *  events of the open book bubble to it. */
export interface TypesetLibrary extends HTMLElement {
  /** The open <typeset-book>, or null. */
  readonly book: TypesetBook | null;
  addEventListener: Listen<TypesetLibrary, TypesetBookEvents, AddEventListenerOptions>;
  removeEventListener: Listen<TypesetLibrary, TypesetBookEvents, EventListenerOptions>;
}

/** Opens a book over the whole window. When it is closed, by the user or with `close()`, the book
 *  is removed, the page is restored and `onclose` is called. */
export function open(options: BookOptions, onclose?: () => void): { book: TypesetBook; close(): void };

/** Sets the path that the reader's folder is served from, if it is not `/typeset/`. Call it before
 *  any book is shown. */
export function serveFrom(path: string): void;

declare global {
  interface HTMLElementTagNameMap {
    'typeset-book': TypesetBook;
    'typeset-open': TypesetOpen;
    'typeset-library': TypesetLibrary;
  }
}
