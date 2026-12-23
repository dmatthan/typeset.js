/** What a reader marks on the book: highlights with their notes, and the notebook they make, in
 *  reading order. The reader holds the book and its annotations; this changes them and redraws what
 *  shows them. */
import { ui } from '../state.svelte';
import { notebookOf } from './notebook';
import type { Reader } from './reader.svelte';
import { spans, selText, type Sel } from './selection';

export class Marking {
  constructor(private r: Reader) {}

  /* ---------- the notebook ---------- */
  /** Everything added to this book, in reading order. */
  notebook() {
    return notebookOf(this.r.book!, this.r.strip!.keyIndex, this.r.ownNotes?.list ?? []);
  }

  /* ---------- highlights and notes ---------- */
  /** Re-renders every visible column of a section after its annotations changed. */
  refreshSection(sec: number) {
    for (const [col] of this.r.surface.rendered())
      if (this.r.strip!.itemAt(col)?.sec === sec) this.r.surface.refresh(col);
    ui.annVersion++;
  }

  /** Re-renders every visible column after all of the highlights changed. */
  refreshAll() {
    for (const [col] of this.r.surface.rendered()) this.r.surface.refresh(col);
    ui.annVersion++;
  }

  /** Highlights a selection: one highlight, however many blocks it covers. Returns it. */
  highlight(sel: Sel, color = 1, note = ''): string | null {
    const book = this.r.book!,
      ownNotes = this.r.ownNotes!;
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
    this.r.ownNotes!.update(id, { color });
    this.refreshAnn(id);
  }
  setNote(id: string, note: string) {
    this.r.ownNotes!.update(id, { note });
    this.refreshAnn(id);
  }
  unhighlight(id: string) {
    const a = this.r.ownNotes!.list.find(x => x.id === id);
    this.r.ownNotes!.remove(id);
    if (a) for (const s of this.r.ownNotes!.sections(a)) this.refreshSection(s);
  }
  private refreshAnn(id: string) {
    const a = this.r.ownNotes!.list.find(x => x.id === id);
    if (a) for (const s of this.r.ownNotes!.sections(a)) this.refreshSection(s);
  }

  /** The quote of a selection, for copying. */
  selText(sel: Sel): string {
    return selText(this.r.book!, sel);
  }
}
