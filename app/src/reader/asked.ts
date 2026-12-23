/** What the page around the book asks of its reader and is answered (`ask` and `answer`,
 *  core/embed.ts), for an interface of its own: the reader's own finding and highlights, shown
 *  the page's way; and what the reader selects, told to it. */
import { tellPage } from '../core/embed';
import type { BookData } from '../core/types';
import { quoteOf, type Annotation } from './annotations';
import type { Reader } from './reader.svelte';
import { spans, unselect, type Sel } from './selection';
import type { Anchor } from './strip';
import { cfisOf, NOWHERE, partOf } from './told';

/** The highlights' colours by name, in the theme's order (themes.svelte.ts `HIGHLIGHTS`). */
const COLOURS = ['yellow', 'green', 'blue', 'pink'];
/** How long a selection rests before the page hears of it (ms): a hand still dragging is
 *  spared, and a press on the page's own button, which may end the selection, comes first. */
const RESTS = 300;

/** How many matches the page is given: a common word has thousands, and no list shows them. */
const MOST = 1000;

export class Asked {
  private last: Promise<unknown> = Promise.resolve();
  /** What is selected, as the page last heard of it. */
  private chosen: Sel | null = null;

  constructor(private r: Reader) {
    let t = 0;
    document.addEventListener('selectionchange', () => {
      clearTimeout(t);
      t = window.setTimeout(() => this.choose(this.r.input.selection()), RESTS);
    });
  }

  private choose(sel: Sel | null) {
    if (!sel && !this.chosen) return;
    this.chosen = sel;
    const book = this.r.book;
    if (sel && book) void this.tell(sel, book);
    else tellPage('select', { text: '', ...NOWHERE, cfi: null });
  }
  private async tell(sel: Sel, book: BookData) {
    const parts = [...spans(book, sel)].map(({ s, b, from, to }) => ({
      key: book.sections[s].blocks[b].key,
      from,
      to,
    }));
    const [from, to] = [parts[0], parts[parts.length - 1]];
    const [cfi] = await cfisOf(this.r.core, book, [
      [
        [from.key, from.from],
        [to.key, to.to],
      ],
    ]);
    // (another selected, or none, while it was asked for)
    if (this.chosen === sel) tellPage('select', { text: this.r.marking.selText(sel), ...partOf(book, sel.a[0]), cfi });
  }

  /** One after another, each answered with its own (the finder keeps only the last search). */
  answer(what: string, q: Record<string, unknown>): Promise<unknown> {
    const next = this.last.then((): unknown => {
      if (what === 'find') return this.find(String(q.query ?? ''));
      if (what === 'highlights') return this.highlights();
      if (what === 'highlight') return this.highlight(q.color, q.note);
      if (what === 'change') return this.change(String(q.highlight), q.color, q.note);
      if (what === 'remove') return this.r.marking.unhighlight(String(q.highlight));
      throw new Error(`The reader cannot be asked for “${what}”: is typeset.js as new as it is?`);
    });
    this.last = next.catch(() => {});
    return next;
  }

  /** What is found, marked in the book: how many matches there are, and the first of them, each
   *  by its number (from 1), its words and where it is. Nothing asked for puts the marks away. */
  private async find(query: string) {
    const { finder } = this.r,
      book = this.r.book!;
    finder.query = query;
    await finder.run();
    return {
      total: finder.total,
      results: finder.hits
        .slice(0, MOST)
        .map((h, i) => ({ result: i + 1, ...partOf(book, h.sec), ...finder.around(h) })),
    };
  }

  /** The reader's highlights in the book, in its order. */
  highlights() {
    return this.shown((this.r.ownNotes?.ordered() ?? []).filter(a => !a.lost));
  }
  private async shown(all: Annotation[]) {
    const { book, core } = this.r;
    const cfis = await cfisOf(
      core,
      book!,
      all.map(({ ranges }) => {
        const [from, to] = [ranges[0], ranges[ranges.length - 1]];
        return [
          [from.key, from.s],
          [to.key, to.e],
        ];
      }),
    );
    return all.map((a, i) => ({
      highlight: a.id,
      text: quoteOf(a),
      note: a.note,
      color: COLOURS[a.color - 1] ?? COLOURS[0],
      ...partOf(book!, this.r.ownNotes!.sections(a)[0]),
      cfi: cfis[i],
    }));
  }
  private async one(id: string) {
    const a = this.r.ownNotes?.list.find(x => x.id === id);
    return a ? (await this.shown([a]))[0] : null;
  }

  /** What is selected, highlighted, and the selection put away; null if nothing is. */
  private highlight(color: unknown, note: unknown) {
    const sel = this.chosen ?? this.r.input.selection();
    const hue = numbered(color) ?? 1;
    if (!sel) return null;
    const id = this.r.marking.highlight(sel, hue, typeof note === 'string' ? note : '');
    unselect(this.r.stage);
    this.choose(null);
    return id && this.one(id);
  }
  /** A highlight's colour or note, changed; null if there is none such. */
  private async change(id: string, color: unknown, note: unknown) {
    const hue = numbered(color);
    if (!(await this.one(id))) return null;
    if (hue) this.r.marking.recolor(id, hue);
    if (typeof note === 'string') this.r.marking.setNote(id, note);
    return this.one(id);
  }
  /** To a highlight, if it is not in view. */
  goTo(id: string) {
    const at = this.r.ownNotes?.list.find(a => a.id === id && !a.lost)?.ranges[0];
    if (at) this.show({ key: at.key, off: at.s });
  }
  /** To a place, if it is not in view. */
  show(at: Anchor) {
    const col = this.r.strip!.resolve(at);
    if (!this.r.focusCols().includes(col)) void this.r.travelTo(col, false);
  }
}

/** A colour's number, from 1, by its name; none if none was named. */
function numbered(color: unknown): number | undefined {
  if (color === undefined) return undefined;
  const i = COLOURS.indexOf(color as string);
  if (i < 0) throw new Error(`A highlight is ${COLOURS.slice(0, -1).join(', ')} or ${COLOURS.at(-1)}, not “${color}”.`);
  return i + 1;
}
