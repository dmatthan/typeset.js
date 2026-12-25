/** What the contents panel shows (ui/Contents.svelte): the chapters with their pages, the
 *  bookmarks, and the highlights with their notes. Also exports the highlights. */
import { copyText } from '../core/clipboard';
import { BlockKind } from '../core/types';
import { ui, toast } from '../state.svelte';
import { openingOf } from './bookmarks.svelte';
import { passageOf, type NoteEntry } from './notebook';
import { notesMarkdown } from './notesmd';
import type { Reader } from './reader.svelte';
import type { Anchor } from './strip';
import { chapTitle } from './render';
import { cfisOf } from './told';
import { toWebAnno } from './webanno';

/** An entry of the notebook, with its current column. */
export type NoteItem = NoteEntry & { col: number };
export interface Chapter {
  sec: number;
  title: string;
  page: number;
  read: boolean;
  current: boolean;
}
/** A bookmark in the list, with its current page, its chapter and its first words. */
export interface BookmarkItem {
  id: string;
  col: number;
  page: number;
  where: string;
  quote: string;
  at: number;
}

/** The tab that is open. */
export const cs = $state({
  tab: 'contents' as 'contents' | 'bookmarks' | 'highlights',
});

export class Contents {
  constructor(private r: Reader) {}

  open(tab = cs.tab) {
    const r = this.r;
    if (ui.contents || ui.dialog) return;
    r.cursor.end();
    ui.chip = null;
    cs.tab = tab;
    ui.contents = true;
  }

  close() {
    if (!ui.contents) return;
    ui.contents = false;
    this.r.stage?.focus({ preventScroll: true });
  }

  /** The bookmarks in the book's order. Reads the reactive `reader.bookmarks.list`, so a component
   *  that derives from this is updated. */
  bookmarks(): BookmarkItem[] {
    const r = this.r,
      strip = r.strip;
    return r.bookmarks
      .here()
      .map(b => {
        const col = strip.resolve({ key: b.key, off: b.off });
        return { id: b.id, col, page: col + 1, where: r.headFor(col), quote: openingOf(b), at: b.at };
      })
      .sort((a, z) => a.col - z.col);
  }

  /** Moves to the start of the next chapter (`d` 1), or to the start of this one (-1). If this
   *  one's start is already in view, -1 moves to the chapter before. */
  chapter(d: 1 | -1) {
    const r = this.r,
      strip = r.strip;
    const here = strip.itemAt(r.cur)?.sec ?? 0,
      n = strip.secStart.length;
    const sec = d > 0 ? Math.min(n - 1, here + 1) : r.cur > strip.secStart[here] ? here : Math.max(0, here - 1);
    void r.travelTo(strip.secStart[sec]);
  }

  /** The keys while the contents are open: Escape and M close them. The controls in the panel
   *  handle the others. */
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' || e.key === 'm' || e.key === 'M') {
      this.close();
      return true;
    }
    return false;
  }

  /** Moves to a column, for the passage `at` if one is given, and closes the contents. */
  go(col: number, at?: Anchor) {
    this.close();
    void this.r.travelTo(col, true, at);
  }

  /** The chapters, each with its first page, whether it is in view, and whether it is read. */
  chapters(): Chapter[] {
    const { strip, book, cur, progress } = this.r;
    const here = strip.itemAt(cur)?.sec;
    return book.sections.map((s, sec) => {
      let n = 0,
        seen = 0;
      for (const b of s.blocks) {
        if (b.k === BlockKind.Break) continue;
        n++;
        if (progress.seen.has(b.key)) seen++;
      }
      return {
        sec,
        title: chapTitle(book, sec),
        page: strip.secStart[sec] + 1,
        read: n > 0 && seen / n > 0.95,
        current: here === sec,
      };
    });
  }

  /** The highlights with their notes, in reading order. */
  notebook(): NoteItem[] {
    const { strip, marking } = this.r;
    return marking.notebook().map(e => ({ ...e, col: strip.resolve(e.at) }));
  }

  /** The highlights as Markdown, grouped by chapter. */
  markdown(items: NoteItem[]): string {
    return notesMarkdown(this.r.book, items);
  }

  /** The highlights as Web Annotations, in JSON. */
  async annotations(items: NoteItem[]): Promise<string> {
    const { book } = this.r;
    const cfis = await Promise.all(
      items.map(it =>
        cfisOf(
          this.r.core,
          book,
          it.ranges.map(({ key, s, e }) => [
            [key, s],
            [key, e],
          ]),
        ),
      ),
    );
    return JSON.stringify(toWebAnno(book, items, cfis), null, 1);
  }

  /** One highlight as text for copying: its text, author, title and chapter, and its note. */
  citeEntry(it: NoteItem): string {
    const { book } = this.r;
    return `“${passageOf(it)}”\n— ${book.author ? book.author + ', ' : ''}${book.title}, ${it.where.replace(/\s+·\s+/g, ': ')}${it.note ? '\n\n' + it.note : ''}`;
  }

  async copy(text: string) {
    toast((await copyText(text)) ? 'Copied' : 'Could not copy. Select the text and copy it instead.');
  }
}
