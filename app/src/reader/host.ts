/** The connection to the page around the reader: opens the book that the page names, runs the
 *  page's commands, and reports changes to the highlights. core/embed.ts documents the messages. */
import { embedOptions, embedOpts, onCommand, tellPage, type Command } from '../core/embed';
import { bookOfPage } from '../core/source';
import type { BookData } from '../core/types';
import { ui } from '../state.svelte';
import { Asked } from './asked';
import { carryOver } from './carry';
import { setAs, useTheme } from './hosted';
import type { Reader } from './reader.svelte';
import type { Anchor } from './strip';
import { anchorOf, contentsOf } from './told';

export class Host {
  private asked: Asked;
  /** Where the page last said the book is. */
  private place = embedOpts.place;
  /** The highlights as last sent, in JSON. */
  private sent = '';

  constructor(private r: Reader) {
    setAs(embedOpts);
    this.asked = new Asked(r);
    this.placed();
    document.addEventListener('fullscreenchange', () => this.placed());
    onCommand(c => void this.run(c));
  }

  /** Opens the page's book. Resolves to an error message if it could not. */
  async open(): Promise<string | undefined> {
    ui.busy = 'Opening the book…';
    const error = await this.load().catch((e: Error) => `The book could not be opened (${e.message}).`);
    if (error) {
      ui.busy = '';
      tellPage('error', { message: error });
      return error;
    }
    const book = this.r.book!,
      contents = contentsOf(book);
    tellPage('ready', { title: book.title, chapters: contents.filter(c => c.chapter).length, contents });
  }

  private async load(): Promise<string | undefined> {
    const { core } = this.r;
    const got = await bookOfPage(core);
    if ('error' in got) return got.error;
    if (got.old) await carryOver(core, got.old, got.id);
    const failed = await this.r.open(got.id, b => this.start(b));
    if (failed) throw failed;
  }

  /** Where a book opens that was not read before (`start`): `text` is the first chapter, or the
   *  first section of a book without chapters. */
  private async start(book: BookData): Promise<Anchor | null> {
    const { start } = embedOpts;
    if (!start) return null;
    if (typeof start === 'string' && start !== 'text') return this.findCfi(start);
    const chapters = contentsOf(book).filter(c => c.chapter);
    const section = start === 'text' ? (chapters[0]?.section ?? 1) : chapters[start - 1]?.section;
    if (section) return { leaf: 'sect', sec: section - 1, off: 0 };
    console.warn(`typeset.js: start="${start}" is left out: the book has ${chapters.length} chapters.`);
    return null;
  }

  private async findCfi(cfi: string): Promise<Anchor | null> {
    const { core, book, strip } = this.r;
    const spots = await core.findCfi(book!.id, cfi).catch(() => null);
    if (spots) return anchorOf(strip!, spots[0]);
    console.warn(`typeset.js: ${cfi} leads nowhere in the book: it is no EPUB CFI, or the book no EPUB.`);
    return null;
  }

  /** Updates `ui.place` and `ui.boxed`. The page says whether the book is in its box or fills the
   *  window; full screen is the browser's. */
  private placed() {
    ui.place = document.fullscreenElement ? 'screen' : this.place;
    const boxed = ui.place === 'box' && parent !== window;
    document.documentElement.classList.toggle('boxed', boxed);
    if (boxed === ui.boxed) return;
    ui.boxed = boxed;
    this.r.placeChanged();
  }

  /** Sends the highlights if they differ from those last sent. A page that answers the event by
   *  setting the same highlights would otherwise start a loop. */
  async tellHighlights() {
    const highlights = await this.asked.highlights();
    const now = JSON.stringify(highlights);
    if (now !== this.sent) tellPage('highlights', { highlights });
    this.sent = now;
  }

  private async run(c: Command) {
    const { r } = this;
    if (c.type === 'place') {
      this.place = c.place;
      return this.placed();
    }
    if (!r.book || !r.strip) return;
    if (c.type === 'turn') return r.step(c.by);
    if (c.type === 'theme') {
      if (useTheme(c.theme)) await r.settingsChanged();
      return;
    }
    if (c.type === 'set') {
      if (setAs(embedOptions(c.as))) await r.settingsChanged();
      else r.coloursChanged();
      return;
    }
    // Before the whole book is laid out, the columns of other chapters are estimates.
    await r.whole;
    if (!r.strip) return;
    if (c.type === 'goto') return this.goTo(c);
    const answer = await this.asked.answer(c.what, c.detail).then(
      value => ({ value }),
      (e: Error) => ({ error: e.message }),
    );
    tellPage('answer', { id: c.id, ...answer });
  }

  private async goTo(c: Command & { type: 'goto' }) {
    const { r } = this,
      strip = r.strip!;
    if (c.result !== undefined) {
      if (c.result >= 1 && c.result <= r.finder.hits.length) r.finder.go(c.result - 1);
      return;
    }
    if (c.highlight !== undefined) return this.asked.goTo(c.highlight);
    if (c.cfi !== undefined) {
      const at = await this.findCfi(c.cfi);
      if (at && r.strip) this.asked.show(at);
      return;
    }
    const part = contentsOf(r.book!).find(p =>
      c.chapter !== undefined ? p.chapter === c.chapter : p.section === c.section,
    );
    if (part) void r.travelTo(strip.secStart[part.section - 1], false);
    // The page's `at` is that of the last column in view (`whereabouts`).
    else if (c.at !== undefined) void r.travelTo(Math.round(c.at * (strip.N - 1)) - (r.M.N - 1), false);
  }
}
