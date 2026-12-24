/** Adds, changes and removes highlights and notes, and renders their columns again. */
import { ui } from '../state.svelte';
import { notebookOf } from './notebook';
import type { Reader } from './reader.svelte';
import { spans, selText, type Sel } from './selection';

export class Marking {
  constructor(private r: Reader) {}

  /* ---------- the notebook ---------- */
  /** The highlights with their notes, in reading order. */
  notebook() {
    return notebookOf(this.r.book, this.r.strip.keyIndex, this.r.ownNotes.list);
  }

  /* ---------- highlights and notes ---------- */
  /** Renders the columns of a section again, after its highlights changed. */
  refreshSection(sec: number) {
    for (const [col] of this.r.surface.rendered())
      if (this.r.strip.itemAt(col)?.sec === sec) this.r.surface.refresh(col);
    ui.annVersion++;
  }

  /** Renders all columns again, after the whole list of highlights was replaced. */
  refreshAll() {
    for (const [col] of this.r.surface.rendered()) this.r.surface.refresh(col);
    ui.annVersion++;
  }

  /** Highlights a selection, which may cover several blocks. Returns the highlight's id. */
  highlight(sel: Sel, color = 1, note = ''): string | null {
    const { book, ownNotes } = this.r;
    const parts = [...spans(book, sel)]
      .map(({ s, b, from, to }) => ({
        key: book.sections[s].blocks[b].key,
        s: from,
        e: to,
        t: book.sections[s].blocks[b].t,
      }))
      .filter(x => x.t);
    const a = ownNotes.add(parts, color, note);
    if (a) for (const s of ownNotes.sections(a)) this.refreshSection(s);
    return a?.id ?? null;
  }

  recolor(id: string, color: number) {
    this.r.ownNotes.update(id, { color });
    this.refreshAnn(id);
  }
  setNote(id: string, note: string) {
    this.r.ownNotes.update(id, { note });
    this.refreshAnn(id);
  }
  unhighlight(id: string) {
    const a = this.r.ownNotes.list.find(x => x.id === id);
    this.r.ownNotes.remove(id);
    if (a) for (const s of this.r.ownNotes.sections(a)) this.refreshSection(s);
  }
  private refreshAnn(id: string) {
    const a = this.r.ownNotes.list.find(x => x.id === id);
    if (a) for (const s of this.r.ownNotes.sections(a)) this.refreshSection(s);
  }

  /** The text of a selection, for copying. */
  selText(sel: Sel): string {
    return selText(this.r.book, sel);
  }
}
