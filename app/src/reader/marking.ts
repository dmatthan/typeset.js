/** What a reader marks on the book: highlights with their notes and reactions, marked
 *  paragraphs, and the notebook they make (in reading order, told to whoever keeps a copy
 *  of it: `reader.onNotebook`). The reader holds the book and its annotations; this
 *  changes them and redraws what shows them. */
import { kv } from '../core/kv';
import { ui } from '../state.svelte';
import type { Reaction } from './annotations';
import { notebookOf } from './notebook';
import type { Reader } from './reader.svelte';
import { spans, selText, type Sel } from './selection';

export class Marking {
  constructor(private r: Reader) {}

  /* ---------- marks ---------- */
  toggleMark(key: string) {
    if (this.r.markedKeys.has(key)) this.r.markedKeys.delete(key);
    else this.r.markedKeys.add(key);
    this.paintMark(key);
    kv.set('marks.' + this.r.book!.id, [...this.r.markedKeys]);
    this.notebookChanged();
  }

  /* ---------- the notebook ---------- */
  /** Everything added to this book, in reading order. */
  notebook() {
    return notebookOf(this.r.book!, this.r.strip!.keyIndex, this.r.ownNotes?.list ?? [], this.r.markedKeys);
  }
  private changedT = 0;
  /** The notebook has changed: told (`reader.onNotebook`) a moment later, once for a run
   *  of changes. */
  notebookChanged() {
    clearTimeout(this.changedT);
    this.changedT = window.setTimeout(() => {
      this.changedT = 0;
      this.tell(false);
    }, 400);
  }
  /** Told now, if a change is waiting to be (the book closing). */
  flushNotebook() {
    if (!this.changedT) return;
    clearTimeout(this.changedT);
    this.changedT = 0;
    this.tell(false);
  }
  /** Tells the notebook of the open book; `opening`: it has just opened, unchanged. */
  tell(opening: boolean) {
    const book = this.r.book;
    if (book && this.r.strip) this.r.onNotebook(book, () => this.notebook(), opening);
  }

  paintMark(key: string) {
    const hit = this.r.strip?.keyIndex.get(key);
    if (!hit) return;
    const on = this.r.markedKeys.has(key);
    for (const [col, el] of this.r.surface.rendered()) {
      const it = this.r.strip!.itemAt(col);
      if (!it || it.sec !== hit[0] || it.type !== 'sect') continue;
      for (const ln of el.querySelectorAll(`.ln[data-b="${hit[1]}"]`)) ln.classList.toggle('mk', on);
    }
  }

  /* ---------- highlights and notes ---------- */
  /** Re-renders every visible column of a section after its annotations changed. */
  refreshSection(sec: number) {
    for (const [col] of this.r.surface.rendered())
      if (this.r.strip!.itemAt(col)?.sec === sec) this.r.surface.refresh(col);
    ui.annVersion++;
    this.notebookChanged();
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
  /** A reaction on a highlight, or on a selection (highlighted for it); the same one
   *  again takes it off. */
  react(on: { ann?: string | null; sel?: Sel | null }, r: Reaction): string | null {
    const id = on.ann ?? (on.sel ? this.highlight(on.sel, 1) : null);
    if (!id) return null;
    const a = this.r.ownNotes!.list.find(x => x.id === id);
    this.r.ownNotes!.update(id, { react: a?.react === r ? undefined : r });
    this.refreshAnn(id);
    return id;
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
