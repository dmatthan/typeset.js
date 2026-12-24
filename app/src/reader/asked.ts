/** Answers the host page's requests about searches and highlights (`ask` in core/embed.ts), so that
 *  a page can show its own interface for them. It also reports the user's selection, and clicks on
 *  highlights, to the page. */
import { either, tellPage } from '../core/embed';
import type { NoteAnchor } from '../core/types';
import { COLOURS, quoteOf, type Annotation } from './annotations';
import type { Reader } from './reader.svelte';
import { spans, unselect, type Sel } from './selection';
import type { Anchor } from './strip';
import { cfisOf, NOWHERE, partOf, type Where } from './told';

/** How long a selection must rest before it is reported, in ms, so that nothing is sent while the
 *  user is dragging. Also, a click on a button of the host page can clear the selection, and the
 *  button's command has to arrive before the empty selection is reported. */
const RESTS = 300;

/** The most search results that are sent. A common word has thousands, too many for a list. */
const MOST = 1000;

/** A highlight in the form in which it is sent to the page, and accepted from it. */
interface Shown extends Where {
  highlight: string;
  text: string;
  before: string;
  after: string;
  note: string;
  color: string;
  cfi: string | null;
}

export class Asked {
  private last: Promise<unknown> = Promise.resolve();
  /** The selection last reported to the page. */
  private chosen: Sel | null = null;

  constructor(private r: Reader) {
    r.onPress = id => void this.pressed(id);
    let t = 0;
    document.addEventListener('selectionchange', () => {
      clearTimeout(t);
      t = window.setTimeout(() => this.choose(this.r.input.selection()), RESTS);
    });
  }

  /** Reports a click on a highlight. */
  private async pressed(id: string) {
    const it = await this.one(id);
    if (it) tellPage('press', { ...it });
  }

  private choose(sel: Sel | null) {
    if (!sel && !this.chosen) return;
    this.chosen = sel;
    if (sel) void this.tell(sel);
    else tellPage('select', { text: '', ...NOWHERE, cfi: null });
  }
  private async tell(sel: Sel) {
    const { book } = this.r;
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
    // The selection may have changed while the engine computed the CFI.
    if (this.chosen === sel) tellPage('select', { text: this.r.marking.selText(sel), ...partOf(book, sel.a[0]), cfi });
  }

  /** Runs a request after the ones before it have finished. Without this, two searches at once
   *  would both get the result of the last, because `Finder` keeps only one. */
  answer(what: string, q: Record<string, unknown>): Promise<unknown> {
    const next = this.last.then((): unknown => {
      if (what === 'find') return this.find(String(q.query ?? ''));
      if (what === 'highlights') return this.highlights();
      if (what === 'highlight') return this.highlight(q.color, q.note);
      if (what === 'set') return this.set(Array.isArray(q.highlights) ? q.highlights : []);
      if (what === 'change') return this.change(String(q.highlight), q.color, q.note);
      if (what === 'remove') return this.r.marking.unhighlight(String(q.highlight));
      throw new Error(`Unknown request “${what}”. The package and the reader’s folder may be different versions.`);
    });
    this.last = next.catch(() => {});
    return next;
  }

  /** Searches, and marks the results in the book. Returns their total number and the first `MOST`,
   *  each with its number (from 1), its text and its place. An empty query removes the marks. */
  private async find(query: string) {
    const { finder } = this.r,
      { book } = this.r;
    finder.query = query;
    await finder.run();
    return {
      total: finder.total,
      results: finder.hits
        .slice(0, MOST)
        .map((h, i) => ({ result: i + 1, ...partOf(book, h.sec), ...finder.around(h) })),
    };
  }

  /** All highlights in reading order, followed by those whose text was not found, so that a page
   *  that stores the list does not lose them. */
  highlights() {
    const all = this.r.ownNotes.ordered();
    return this.shown([...all.filter(a => !a.lost), ...all.filter(a => a.lost)]);
  }
  private async shown(all: Annotation[]): Promise<Shown[]> {
    const { book, core, ownNotes } = this.r;
    const cfis = await cfisOf(
      core,
      book,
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
      before: a.ranges[0].prefix ?? '',
      after: a.ranges[a.ranges.length - 1].suffix ?? '',
      note: a.note,
      color: COLOURS[a.color - 1] ?? COLOURS[0],
      ...(a.lost ? NOWHERE : partOf(book, ownNotes.sections(a)[0])),
      cfi: a.lost ? null : cfis[i],
    }));
  }
  private async one(id: string) {
    const a = this.r.ownNotes.list.find(x => x.id === id);
    return a ? (await this.shown([a]))[0] : null;
  }

  /** Highlights the selection and clears it. Returns null if nothing is selected. */
  private highlight(color: unknown, note: unknown) {
    const sel = this.chosen ?? this.r.input.selection();
    const hue = numbered(color) ?? 1;
    if (!sel) return null;
    const id = this.r.marking.highlight(sel, hue, typeof note === 'string' ? note : '');
    unselect(this.r.stage);
    this.choose(null);
    return id && this.one(id);
  }
  /** Changes the colour or note of a highlight. Returns null if there is none with this id. */
  private async change(id: string, color: unknown, note: unknown) {
    const hue = numbered(color);
    if (!(await this.one(id))) return null;
    if (hue) this.r.marking.recolor(id, hue);
    if (typeof note === 'string') this.r.marking.setNote(id, note);
    return this.one(id);
  }
  /** Replaces all highlights with those that the page has stored. */
  private async set(given: Partial<Shown>[]) {
    const own = this.r.ownNotes;
    const now = Date.now();
    const all: Annotation[] = [];
    for (const [i, g] of given.entries()) {
      const id = g.highlight ? String(g.highlight) : `${now.toString(36)}-${i}`;
      const kept = own.list.find(a => a.id === id);
      all.push({
        id,
        ranges: await this.ranges(g),
        color: numbered(g.color) ?? 1,
        note: String(g.note ?? ''),
        created: kept?.created ?? now + i,
        updated: kept?.updated ?? now,
      });
    }
    await own.set(this.r.core, all);
    this.r.marking.refreshAll();
    return this.highlights();
  }
  /** The ranges of a highlight that the page gives. If the text at its CFI is the given text, or no
   *  text was given, they are the CFI's range. Otherwise they are anchors with the given text,
   *  which is then searched for near the place of the CFI. */
  private async ranges(g: Partial<Shown>): Promise<NoteAnchor[]> {
    const { book, strip, ownNotes } = this.r;
    const [from, to] = (g.cfi && (await this.r.core.findCfi(book.id, g.cfi).catch(() => null))) || [];
    const text = g.text?.trim();
    const start = from && strip.keyIndex.get(from.key),
      end = to && strip.keyIndex.get(to.key);
    if (start && end) {
      const there = [...spans(book, { a: [...start, from.off], z: [...end, to.off] })]
        .filter(x => x.to > x.from)
        .map(({ s, b, from, to }) => ownNotes.range(book.sections[s].blocks[b].key, from, to));
      if (there.length && (!text || text === quoteOf({ ranges: there }))) return there;
    }
    // `quoteOf` writes a line break inside a block as " / ", which a text can also contain itself.
    const inBook = (quote: string) => book.sections.some(s => s.blocks.some(b => b.t.includes(quote)));
    const lines = (quote: string) => (quote.includes(' / ') && !inBook(quote) ? quote.replaceAll(' / ', '\n') : quote);
    const words = (text ?? '').split('\n\n').filter(Boolean);
    return words.map((quote, i) => ({
      key: from?.key ?? '',
      s: 0,
      e: 0,
      quote: lines(quote),
      prefix: i === 0 ? g.before : '',
      suffix: i === words.length - 1 ? g.after : '',
    }));
  }

  /** Moves to a highlight if it is not in view. */
  goTo(id: string) {
    const at = this.r.ownNotes.list.find(a => a.id === id && !a.lost)?.ranges[0];
    if (at) this.show({ key: at.key, off: at.s });
  }
  /** Moves to a place if it is not in view. */
  show(at: Anchor) {
    const col = this.r.strip.resolve(at);
    if (!this.r.focusCols().includes(col)) void this.r.travelTo(col, false);
  }
}

/** The number of a colour, from 1, by its name. Undefined if no colour was given. */
function numbered(color: unknown): number | undefined {
  if (color === undefined) return undefined;
  const i = COLOURS.indexOf(color as string);
  if (i < 0) throw new Error(`Unknown highlight colour “${color}”; expected ${either(COLOURS)}.`);
  return i + 1;
}
