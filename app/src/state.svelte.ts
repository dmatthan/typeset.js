/** The shared state of the reader: the open book's title and page, what is shown over the page (a
 *  dialog, the contents, a menu, a note, a picture), and the short messages (`toast`). Both
 *  reader/ and ui/ read and set it. */
import type { Sel } from './reader/selection';

/** The dialog that is open, or null. Only one can be open at a time. */
export type DialogId = null | 'settings' | 'theme' | 'help' | 'note' | 'link';

/** Reactive state for the interface. */
export const ui = $state({
  /** A book is displayed. False while it is fetched and imported. */
  open: false,
  title: '',
  /** The pages of the open book turn from right to left (`BookData.rtl`). */
  rtl: false,
  /** The language of the open book. Every element that shows the book's words has it as its `lang`,
   *  for the voice of a screen reader, and for the letterforms that the font has for the language,
   *  which the engine also measures. */
  lang: 'en',
  /** The current chapter (the book's title, if it has no chapters), the number of the first page in
   *  view, and the number of pages. */
  runhead: '',
  page: 0,
  pages: 0,
  dialog: null as DialogId,
  /** The panel with the contents and highlights is open. */
  contents: false,
  toast: '',
  toastOn: false,
  busy: '',
  /** The number of columns in view. */
  cols: 1,
  /** The window is narrower than 640 px (`metrics`). The choice of columns is then not offered. */
  phone: false,
  /** The device has a touch screen (ui/touch.ts). Gestures are described instead of keys, and
   *  controls are larger. */
  touch: false,
  /** The URL of a link out of the book, while the link dialog asks whether to open it. */
  leaving: '',
  /** The text is being laid out again. Until the whole book is laid out, the page number is an
   *  estimate, so the interface keeps the last exact one. */
  settling: false,
  /** Where the book is: in its box on the host page, filling the host page's window, or in the
   *  browser's full screen. The host page reports the first two (core/embed.ts). */
  place: 'box' as 'box' | 'window' | 'screen',
  /** The book is in its box on a host page. A vertical wheel or swipe then scrolls that page. The
   *  styles use the class `boxed` on the root element. */
  boxed: false,
  /** Counts the taps that show or hide the bar (touch). */
  barToggle: 0,
  /** The window is too narrow for the number of columns that the user chose. */
  colsReduced: false,
  /** Counts the times that the columns changed: after a new layout, and when the rest of the book
   *  is laid out and the number of pages is exact. */
  layoutVersion: 0,
  /** The menu of a selection (`sel`) or of a highlight (`ann`, its id). The menu does not cover the
   *  text that it is for: `x` is the middle of that text, `y` its top and `b` its bottom, in px in
   *  the stage. `finger` is set if it was opened by touch, and the menu is then above or below the
   *  text of the page (Chip.svelte). */
  chip: null as null | { x: number; y: number; b?: number; finger?: boolean; sel: Sel | null; ann: string | null },
  /** The id of the highlight whose note is open in the note dialog. */
  noteFor: '',
  /** The book's note shown beside its marker: its index, and its place in the stage in px. */
  bookNote: null as null | { i: number; x: number; y: number; below: boolean },
  /** The image shown large: its index, and its place on the page in px from the window's corner. */
  lightbox: null as null | { i: number; rect: DOMRect },
  /** Counts the changes to the highlights. */
  annVersion: 0,
});

let toastT = 0;
export function toast(msg: string, ms = 2600) {
  ui.toast = msg;
  ui.toastOn = true;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => (ui.toastOn = false), ms);
}
