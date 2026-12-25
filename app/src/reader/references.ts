/** Opens what the user clicks in the text: a note, a link out of the book, a reference to another
 *  place in the book, or a picture. */
import { features } from '../core/embed';
import { shell } from '../core/shell';
import { ui, toast } from '../state.svelte';
import type { Reader } from './reader.svelte';

export class References {
  constructor(private r: Reader) {}

  /** Shows note `i` of the book beside its marker. */
  openNote(i: number, at: HTMLElement) {
    if (!this.r.book.notes[i]) return;
    const rect = at.getBoundingClientRect(),
      st = this.r.stage.getBoundingClientRect();
    const below = rect.bottom - st.top < st.height * 0.6;
    ui.chip = null;
    ui.bookNote = {
      i,
      x: rect.left + rect.width / 2 - st.left,
      y: (below ? rect.bottom + 6 : rect.top - 6) - st.top,
      below,
    };
  }

  /** The column where a note is printed in the book, or null if it is not. */
  noteHome(i: number): number | null {
    const { book, strip } = this.r;
    const at = book.notes[i]?.at;
    return at ? strip.resolve({ key: at, off: 0 }) : null;
  }

  /** Opens a dialog that shows the address of a link out of the book, and opens it from there
   *  (LinkDialog). As in Apple Books, this is so that an accidental tap on a word does not leave
   *  the book. Links do nothing if the host page has turned them off. A URL that must not be opened
   *  is refused. */
  openLink(url: string) {
    if (!features.links) return;
    if (!shell.outward(url)) {
      toast('This link can’t be opened');
      return;
    }
    ui.chip = null;
    ui.leaving = url;
    ui.dialog = 'link';
  }

  /** Moves to the block that a reference names. */
  follow(key: string) {
    ui.bookNote = null;
    const at = { key, off: 0 };
    void this.r.travelTo(this.r.strip.resolve(at), true, at);
  }

  /** Shows picture `i` large. The animation starts at its place on the page. */
  openImage(i: number, fig: HTMLElement) {
    ui.bookNote = null;
    ui.chip = null;
    ui.lightbox = { i, rect: fig.getBoundingClientRect() };
  }
}
