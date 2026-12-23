/** The reader's shared state: what is on the screen (the dialog, the contents, the
 *  selection's menu, a note or a picture over the page), and the toast. The reader and the
 *  interface's parts read and set it. */
import type { Sel } from './reader/selection';

/** Which dialog is open, or null for none: one at a time. */
export type DialogId = null | 'settings' | 'theme' | 'help' | 'note' | 'link';

/** Reactive state the chrome reads. */
export const ui = $state({
  /** The book is showing (not yet, while it is fetched and read). */
  open: false,
  title: '',
  /** The open book's pages turn from right to left (`BookData.rtl`). */
  rtl: false,
  /** The open book's language, said wherever its words are shown: for a screen reader's voice,
   *  and a face's forms for it, with which the press measured them. */
  lang: 'en',
  /** Where the reader is: the chapter (the book's title in one without chapters), and the
   *  page (the first column in view) of how many. */
  runhead: '',
  page: 0,
  pages: 0,
  dialog: null as DialogId,
  /** The contents and highlights are showing beside the text. */
  contents: false,
  toast: '',
  toastOn: false,
  busy: '',
  /** Columns in focus right now. */
  cols: 1,
  /** A phone-sized window: one column as a spread. */
  phone: false,
  /** A touch screen (ui/touch.ts): gestures, not keys; controls sized for a finger. */
  touch: false,
  /** The address a link out of the book goes to, asked about before it is opened. */
  leaving: '',
  /** The text being set again (a size, the window): the page's number is not shown until
   *  the whole book's is known (a first pass counts the chapters before by estimate). */
  settling: false,
  /** Where a book on another site's page is (the page says; core/embed.ts): in its box on
   *  the page, filling the page's window, or past it the screen (the browser's full screen,
   *  the frame's own). */
  place: 'box' as 'box' | 'window' | 'screen',
  /** In its box on a page around it (never a reader opened as a page of its own): what moves
   *  up and down over it is the page's (`html.boxed` too, for the styles). */
  boxed: false,
  /** Bumps when a tap asks the reader's bar to show or hide (touch). */
  barToggle: 0,
  /** Fewer columns than the reader chose, for want of room. */
  colsReduced: false,
  /** Bumps whenever the columns are composed again: a new measure, a setting, the whole
   *  book's layout arriving (column counts become exact). */
  layoutVersion: 0,
  /** The menu offered on a selection or a highlight: what it is for, and the box it keeps
   *  clear of (`x` its middle, `y` its top, `b` its bottom, in the stage's coordinates);
   *  `finger`: a finger's (a selection, beside which the system shows a menu of its own, or
   *  a highlight tapped), which goes in a band of the reader's own (Chip.svelte). */
  chip: null as null | { x: number; y: number; b?: number; finger?: boolean; sel: Sel | null; ann: string | null },
  /** The highlight whose note is open in the note dialog, by its id. */
  noteFor: '',
  /** A book note shown beside its marker: its index, and where (stage px). */
  bookNote: null as null | { i: number; x: number; y: number; below: boolean },
  /** An image shown large: its index and where it sits on the page (viewport px). */
  lightbox: null as null | { i: number; rect: { x: number; y: number; w: number; h: number } },
  /** Bumps when annotations change (what lists them follows). */
  annVersion: 0,
});

let toastT = 0;
export function toast(msg: string, ms = 2600) {
  ui.toast = msg;
  ui.toastOn = true;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => (ui.toastOn = false), ms);
}
