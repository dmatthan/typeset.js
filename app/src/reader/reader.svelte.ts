/** The reader: opens a book, lays it out, puts it on the page and moves it through it,
 *  and keeps what is open with it. Its other jobs are its collaborators: the look the text
 *  is set and painted in (appearance.ts), how far it has been read (progress.ts), bookmarks
 *  (bookmarks.svelte.ts), what a press on the text opens (references.ts), highlights (marking.ts),
 *  find (find.svelte.ts), the keyboard's cursor (cursor.ts), pictures (images.ts). */
import type { BookData, Core, LayoutParams, Place } from '../core/types';
import type { FontFile } from '../core/fonts';
import { flushKV, kv, readAgain } from '../core/kv';
import { nearest } from '../core/book';
import { embedMoved, embedOpts } from '../core/embed';
import { metrics, insets, type Metrics } from './geometry';
import { Strip, parseLayout, type Anchor, type SecLayout } from './strip';
import { columnHTML, leafHTML, chapName } from './render';
import { cfisOf, whereabouts } from './told';
import { Surface } from './surface';
import { Motion } from './motion';
import { settings, reduceMotion } from './settings.svelte';
import { themes, type Resolved } from './themes.svelte';
import { Appearance } from './appearance';
import { facesReady } from './faces';
import { Annotations } from './annotations';
import { Finder } from './find.svelte';
import { ReadingProgress } from './progress';
import { Bookmarks } from './bookmarks.svelte';
import { References } from './references';
import { Hold, lineStart } from './hold';
import { geomVars, setVars, typeVars } from './paint';
import { spokenPage } from './spoken';
import { ui, toast } from '../state.svelte';
import { Marking } from './marking';
import { unselect } from './selection';
import { ReaderInput } from './input';
import { Cursor } from './cursor';
import { BookImages } from './images';

/** Chapters asked of the engine at a time for the rest of the book (after the reader's
 *  own): a call of a few is a few tens of ms on a phone. */
const REST = 6;

/** What the text is to be set to, and which layout begun this is (`Reader.gen`). */
interface To {
  gen: number;
  look: Resolved;
  M: Metrics;
  /** The page as it was fades into the new (hold.ts). */
  fade?: boolean;
}

export class Reader {
  /* ---------- the open book ---------- */
  core: Core;
  book: BookData | null = null;
  strip: Strip | null = null;
  M!: Metrics;
  /** First column of the focus window, at rest (state: what shows of the page in view,
   *  its ribbon, its bookmark button, is worked out from it again when it lands). */
  cur = $state(0);
  /** This reader's highlights and notes on the open book. */
  ownNotes: Annotations | null = null;
  /** The first section is on the page: the book can be read, and its keys work. */
  reading = false;
  /** Settles once the whole book is laid out with the current settings, or its layout has failed.
   *  Until then the columns of the other sections are estimates, so a move to a place that the
   *  page names waits for this. A layout that replaces another settles the same promise. */
  whole: Promise<void> = Promise.resolve();
  /** The column the way back returns to, while there is one. */
  returnTo: number | null = $state(null);

  /* ---------- the page ---------- */
  stage!: HTMLElement;
  surface!: Surface;
  motion!: Motion;
  input!: ReaderInput;
  /** The page as it was, faded into the new one as the text is set again (hold.ts). */
  hold = new Hold();

  /* ---------- what the reader does, by job ---------- */
  /** The theme, its faces and calibration, and the page painted with them. */
  appearance = new Appearance(this);
  /** Highlights, notes and the notebook they make (marking.ts). */
  marking = new Marking(this);
  /** Hears of a highlight pressed: the page's side (asked.ts). */
  onPress: ((id: string) => void) | null = null;
  /** Marking from the keyboard (V). */
  cursor = new Cursor(this);
  finder = new Finder(this);
  bookmarks = new Bookmarks(this);
  /** What this reader has read of the open book. */
  progress = new ReadingProgress(this);
  references = new References(this);
  images: BookImages;
  /* ---------- bookkeeping ---------- */
  /** Bumps with each layout begun: one another has replaced gives way to it. */
  private gen = 0;
  /** Bumps whenever the text is set with new parameters; a whole-book layout that
   *  arrives for older parameters is dropped, one for the current ones always applies. */
  private paramGen = 0;
  private wholeLaid: (() => void) | null = null;
  /** Called once the track is at rest (`setRest`). */
  private rested: (() => void) | null = null;
  /** Over when the text being set is on the page, or another layout has taken its place; until
   *  its typefaces have come (a download, perhaps), nothing waits for it. */
  private showing: Promise<unknown> = Promise.resolve();
  /** Changes of the settings: how many there have been, how many the look last taken has (`take`),
   *  and how many the text on the page is set for. While the first and the last differ, a
   *  relayout, whatever asked for it, sets the text again even if the geometry is unchanged. */
  private changes = { made: 0, taken: 0, set: 0 };
  private opening = false;
  /** The page changed while a book was opening: it is laid out again once open. */
  private relayoutDue = false;
  private resizeT = 0;
  private shownCol = -1;
  private saveT = 0;
  /** A trip's way back: where the reader was and where the trip ended, as places in the
   *  text (a relayout keeps them). Offered until the reader moves from where it ended. */
  private trip: { from: Anchor; to: Anchor } | null = null;
  /** Highlights and find hits for a block, as the renderer draws them (hits first). */
  private highlightsOf = (key: string) => {
    const f = this.finder.of(key),
      a = this.ownNotes?.of(key);
    return f && a ? [...f, ...a] : f || a;
  };

  constructor(core: Core) {
    this.core = core;
    this.images = new BookImages(core, () => this.book);
  }

  /* ---------- mounting ---------- */
  mount(stage: HTMLElement, track: HTMLElement) {
    this.stage = stage;
    this.surface = new Surface(track, () => ({
      strip: this.strip!,
      M: this.M,
      column: col => this.columnHTML(col),
      isLeaf: col => this.strip!.itemAt(col)?.type !== 'sect',
    }));
    this.motion = new Motion({
      min: () => 0,
      max: () => Math.max(0, (this.strip?.N ?? 1) - (this.M?.N ?? 1)),
      spread: () => this.M?.N ?? 1,
      reduced: reduceMotion,
      frame: (p, v, glided) => this.frame(p, v, glided),
      glide: (at, times, t0) => {
        if (this.strip) this.surface.glide(at, times, t0);
      },
      rest: col => this.rest(col),
    });
    this.input = new ReaderInput(this);
    window.addEventListener('pagehide', () => {
      this.flush();
      void flushKV();
    });
    // (a phone switching apps hides the page without leaving it)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      this.flush();
      void flushKV();
    });
    new ResizeObserver(() => this.placeChanged()).observe(stage);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.coloursChanged());
    matchMedia('(prefers-contrast: more)').addEventListener('change', () => this.coloursChanged());
    void this.appearance.prewarm();
  }

  /** The stage's size changed, or whose place it is (a box on a page, the window: `ui.boxed`),
   *  and often both: the page as it is, kept in the middle of the window until it rests, then
   *  set again. */
  placeChanged() {
    if (!this.book) return;
    if (this.opening) {
      this.relayoutDue = true;
      return;
    }
    this.recentre();
    clearTimeout(this.resizeT);
    this.resizeT = window.setTimeout(() => void this.relayout(), 140);
  }

  /** Redraws the columns in view (marks, hits) without moving anything. */
  repaint() {
    if (this.strip) this.surface.reset(this.cur);
  }

  /** Brings column col into view: a short way on a calm curve; a long way with a quick
   *  fade, as the surface cannot build a hundred columns in passing. A trip past the
   *  columns in view (the contents, the progress line, a link, a search) leaves a way back
   *  to where the reader was (`goBack`); a trip the page around the reader asked for
   *  (`trip` false) does not. */
  async travelTo(col: number, trip = true) {
    if (!this.strip) return;
    col = Math.max(0, Math.min(Math.max(0, this.strip.N - this.M.N), col));
    const d = Math.abs(col - this.cur);
    if (!d) return;
    this.trip = trip && d >= this.M.N ? { from: this.strip.anchorAt(this.cur)!, to: this.strip.anchorAt(col)! } : null;
    if (d <= 6) {
      this.go(col);
      return;
    }
    const t = this.surface.track;
    if (reduceMotion()) {
      this.jump(col);
      return;
    }
    t.style.transition = 'opacity .11s ease-in';
    t.style.opacity = '0';
    await new Promise(r => setTimeout(r, 115));
    this.jump(col);
    requestAnimationFrame(() => {
      t.style.transition = 'opacity .2s ease-out';
      t.style.opacity = '1';
    });
  }

  private columnHTML(col: number): string {
    const strip = this.strip!;
    const it = strip.itemAt(col);
    if (!it) return '';
    if (it.type === 'sect') return columnHTML(strip, col, this.M, this.highlightsOf, this.images.src);
    return leafHTML(strip, it);
  }

  /** The page's style made `look`'s at `M`, in the frame the text set for them comes in
   *  (`recompose` follows at once): never before it. */
  private commit(look: Resolved, M: Metrics) {
    this.M = M;
    this.changes.set = this.changes.taken;
    this.appearance.paint(look);
    const reader = this.stage.parentElement!;
    setVars(reader, geomVars(M));
    ui.cols = M.N;
    ui.colsReduced = M.reduced;
    ui.phone = M.phone;
  }

  /** The window resizing: the page as it is, kept in the middle of it (set again once it
   *  rests: `relayout`), moved, not rebuilt. */
  private recentre() {
    const M = this.M;
    if (!M || !this.strip) return;
    const W = this.stage.clientWidth,
      cx = Math.round(W / 2),
      x0 = Math.round(cx - M.focusW / 2);
    if (x0 === M.x0 && W === M.W) return;
    this.M = { ...M, W, cx, x0 };
    setVars(this.stage.parentElement!, geomVars(this.M));
    if (!this.motion.moving) this.surface.place(this.cur);
  }

  /* ---------- open and layout ---------- */
  /** Opens the page's book where it was left. Resolves once the first section is on the page; the
   *  rest of the book is laid out after that (`whole`). Resolves to the error if it failed. */
  async open(id: string, start?: (b: BookData) => Promise<Anchor | null>): Promise<Error | undefined> {
    const gen = ++this.gen;
    performance.mark('open');
    this.opening = true;
    try {
      const book = await this.core.open(id);
      performance.mark('open:book');
      await readAgain(id);
      this.book = book;
      themes.leading = book.leading;
      await this.images.measure(book).catch(() => {});
      this.bookmarks.load(id);
      this.progress.load(id);
      this.strip = new Strip(book);
      this.ownNotes = new Annotations(book, this.strip.keyIndex);
      // notes made on another version of the text find their words again; if the engine cannot,
      // they keep the places they had, and the book opens
      await Promise.all([this.ownNotes.place(this.core), this.bookmarks.place(this.core)]).catch(() => {});
      Object.assign(ui, { title: book.title, rtl: book.rtl, lang: book.lang, open: true });
      await new Promise(r => requestAnimationFrame(r));
      const look = this.take();
      await this.layoutFrom(kv.get<Anchor | null>('pos.' + id, null) ?? (await start?.(book)) ?? null, {
        gen,
        look,
        M: this.measure(undefined, look),
      });
      this.begin();
    } catch (e) {
      // (the view put away again, for what the page is told: a book half open is not one)
      this.book = null;
      this.strip = null;
      ui.open = false;
      return e as Error;
    } finally {
      ui.busy = '';
      this.opening = false;
      if (this.relayoutDue && this.book) {
        this.relayoutDue = false;
        void this.relayout();
      }
    }
  }

  /** The look the settings ask for, to set the text in. */
  private take() {
    this.changes.taken = this.changes.made;
    return this.appearance.wanted();
  }

  /** The geometry for the stage as it is. */
  measure(size?: number, look = this.appearance.look) {
    return metrics(
      this.stage.clientWidth,
      this.stage.clientHeight,
      this.appearance.lookGeom(look),
      insets(),
      size,
      settings.layout,
    );
  }

  /** Lays out the section with `anchor` (without one, the section in view) and puts it on the
   *  page, then starts on the rest of the book (`whole`). */
  private async layoutFrom(anchor: Anchor | null, to: To) {
    const strip = this.strip!,
      book = this.book!;
    if (!this.wholeLaid) this.whole = new Promise(r => (this.wholeLaid = r));
    // (the numbers wait for the whole book's count: Progress.svelte)
    ui.settling = true;
    const near = anchor ?? strip.anchorAt(this.cur);
    let sec = 0;
    if (near && 'key' in near) sec = strip.keyIndex.get(near.key)?.[0] ?? 0;
    else if (near && 'sec' in near) sec = Math.max(0, Math.min(book.sections.length - 1, near.sec));
    // (what this section is drawn in: the rest of the book's faces come with the rest of it)
    const files = await facesReady(to.look, [book.sections[sec].f]);
    performance.mark('open:fonts');
    if (to.gen !== this.gen) return;
    const shown = this.show(sec, anchor, files, to);
    this.showing = shown.catch(() => {});
    const as = await shown;
    if (as) void this.setRest(sec, as.p, as.pg, to.look);
  }

  /** The layout begun last is complete, or has failed. */
  private laid() {
    ui.settling = false;
    this.wholeLaid?.();
    this.wholeLaid = null;
  }

  /** A layout failed: the text stays as it is, and the next relayout sets all of it again. */
  private failed(what: string, e: unknown) {
    this.changes.set = NaN;
    this.laid();
    toast(`${what}: ${(e as Error).message}`, 5000);
  }

  /** Sets a section, apart from the page, and puts the look and the text on it in one frame.
   *  Gives what the rest is set by; nothing if a newer layout has taken this one's place. */
  private async show(sec: number, anchor: Anchor | null, files: FontFile[], { gen, look, M, fade }: To) {
    const strip = this.strip!;
    await this.appearance.calibrate(look, M);
    performance.mark('open:calibrated');
    if (gen !== this.gen) return null;
    const p = this.appearance.params(M, look);
    const pg = ++this.paramGen;
    const first = parseLayout(await this.core.layout(strip.book.id, [sec], p, files));
    performance.mark('open:first-layout');
    if (gen !== this.gen) return null;
    // the page as it is, then (in the same frame) the new: its style and its text together
    const at = anchor ?? strip.anchorAt(this.cur),
      old = this.M;
    if (fade && old && !reduceMotion())
      this.hold.take(
        this.stage,
        this.surface.track,
        this.inView(),
        { ...typeVars(this.appearance.look, old.fs), ...geomVars(old) },
        this.lineOf(at),
      );
    this.commit(look, M);
    strip.setEstimate(M.rows, M.colW, M.fs);
    strip.layouts = first;
    this.recompose(at);
    if (fade && old) this.hold.release(this.lineOf(at), M.fs / old.fs);
    // a book's first page, opening, comes in softly over its paper (at the calm pace)
    else if (this.opening)
      this.surface.track.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: parseFloat(getComputedStyle(this.stage).getPropertyValue('--calm')) * 1000 || 300,
        easing: 'ease-out',
      });
    performance.mark('open:shown');
    this.appearance.calibrateNeighbours();
    return { p, pg };
  }

  /** Sets the rest of the book as section `sec`, on the page, is. */
  private async setRest(sec: number, p: LayoutParams, pg: number, look: Resolved) {
    const strip = this.strip!,
      book = strip.book;
    // the rest, a few chapters a call, nearest first: the engine answers one call at a time,
    // and a whole book in one is long (half a second on a desktop, seconds on a phone). A
    // change made meanwhile goes between two calls, and a superseded layout asks for no more.
    // (One call asked ahead, so the engine is never idle while the page takes an answer.)
    const all = new Map(strip.layouts);
    const calls = nearest(book.sections.length, sec, REST);
    try {
      const files = await facesReady(look, [book.f, ...book.sections.map(s => s.f)]);
      if (pg !== this.paramGen || this.strip !== strip) return;
      const ask = (i: number) => (i < calls.length ? this.core.layout(book.id, calls[i], p, files) : null);
      let next = ask(0);
      for (let i = 0; next; i++) {
        const buf = await next;
        if (pg !== this.paramGen || this.strip !== strip) return;
        next = ask(i + 1);
        for (const [k, v] of parseLayout(buf)) all.set(k, v);
      }
    } catch (e) {
      if (pg === this.paramGen) this.failed('Couldn’t lay out the book', e);
      return;
    }
    performance.mark('open:all-layout');
    // (a turn under way ends first)
    if (this.motion.moving) await new Promise<void>(r => (this.rested = r));
    if (pg !== this.paramGen || this.strip !== strip) return;
    this.join(all);
    this.laid();
  }

  /** The rest of the book takes its place around the page in view, which stays as it is, with
   *  what is open or selected on it. Its number changes: the sections before it were estimated. */
  private join(all: Map<number, SecLayout>) {
    const strip = this.strip!;
    const laid = new Map([...this.surface.rendered()].flatMap(([col, el]) => (strip.isLaid(col) ? [[el, col]] : [])));
    const at = this.focusCols().find(col => strip.isLaid(col)) ?? this.cur;
    const now = strip.complete(all),
      by = now(at) - at;
    this.cur = Math.max(0, Math.min(strip.N - this.M.N, this.cur + by));
    this.motion.renumber(this.cur);
    this.surface.renumber(by, this.cur, el => laid.has(el) && now(laid.get(el)!) === laid.get(el)! + by);
    this.arrive(this.cur, true);
    ui.layoutVersion++;
  }

  private recompose(anchor: Anchor | null, quiet = false) {
    const strip = this.strip!;
    strip.compose();
    this.cur = Math.min(Math.max(0, strip.N - this.M.N), Math.max(0, strip.resolve(anchor)));
    this.motion.jump(this.cur);
    this.surface.reset(this.cur);
    this.arrive(this.cur, quiet);
    ui.layoutVersion++;
  }

  private inView() {
    return Array.from({ length: this.M.N }, (_, i) => this.surface.columnEl(this.cur + i));
  }
  /** Where the line at `a` begins on the page in view. */
  private lineOf(a: Anchor | null | undefined) {
    const h = a && 'key' in a ? this.strip!.keyIndex.get(a.key) : null;
    if (!a || !h || !('key' in a)) return null;
    const cols = this.inView().filter(
      (c, i): c is HTMLElement => !!c && this.strip!.itemAt(this.cur + i)?.sec === h[0],
    );
    return lineStart(this.stage, cols, h[1], a.off);
  }

  async relayout() {
    if (!this.book || !this.strip) return;
    // (not a line set yet: the opening goes on to its place, then this)
    if (this.opening && !this.strip.layouts.size) {
      this.relayoutDue = true;
      return;
    }
    const gen = ++this.gen;
    const old = this.M,
      look = this.take(),
      M = this.measure(undefined, look);
    const force = this.changes.made !== this.changes.set;
    if (
      !force &&
      old &&
      M.W === old.W &&
      M.H === old.H &&
      M.fs === old.fs &&
      M.colW === old.colW &&
      M.rows === old.rows &&
      M.N === old.N
    )
      return;
    // same measure and rows: the text need not be set again, only the window moves
    if (!force && old && M.fs === old.fs && M.colW === old.colW && M.rows === old.rows && M.headRows === old.headRows) {
      const at = this.strip.anchorAt(this.cur);
      this.commit(look, M);
      this.recompose(at, true);
      return;
    }
    try {
      await this.layoutFrom(null, { gen, look, M, fade: true });
    } catch (e) {
      if (gen === this.gen) this.failed('Couldn’t set the page', e);
    }
  }
  /** A setting that the text is set by has changed: the text is set for it at once, and those
   *  that change while it is being set go in together after (a slider drawn along, a held key). */
  async settingsChanged() {
    if (!this.strip) return;
    this.changes.made++;
    await this.showing;
    // (unless the layout begun meanwhile has this change in it)
    if (this.changes.made !== this.changes.taken) await this.relayout();
    return this.whole;
  }
  /** The appearance has (light, dark), or a palette: painted at once, or, with text on its way
   *  for other settings, together with it. */
  coloursChanged() {
    if (this.changes.made !== this.changes.set) void this.relayout();
    else this.appearance.themeChanged();
  }

  /** What the reader left in the book, kept. */
  flush() {
    // (nothing of it set yet: the reader has not come to their place, and has changed nothing)
    if (!this.book || !this.strip?.layouts.size) return;
    clearTimeout(this.saveT);
    const id = this.book.id;
    kv.set('pos.' + id, this.strip.anchorAt(this.cur));
    this.progress.save(id);
  }

  /** Reading begins. The text takes the keyboard if the reader's frame has it: a book that opens
   *  in its box leaves the focus where it is on the page around it. */
  private begin() {
    this.reading = true;
    if (document.hasFocus()) this.stage.focus({ preventScroll: true });
  }

  /* ---------- position and movement ---------- */
  headFor(col: number) {
    const strip = this.strip!,
      it = strip.itemAt(col),
      b = strip.book;
    if (!it) return '';
    if (it.type === 'title') return b.title;
    if (it.type === 'colophon') return embedOpts.endHref ? 'The end' : 'Finis';
    const s = b.sections[it.sec];
    // a book without chapters is named by its title
    if (s.k === 0) return s.title || (b.sections.some(x => x.k === 1) ? 'Front matter' : b.title);
    return s.label && s.title ? `${s.num} · ${s.title}` : chapName(b, it.sec);
  }

  /** Columns in the focus window at rest. */
  focusCols(): number[] {
    const out: number[] = [];
    for (let col = this.cur; col < Math.min(this.strip!.N, this.cur + this.M.N); col++) out.push(col);
    return out;
  }

  /** Every frame the track moves. */
  private frame(p: number, v: number, glided = false) {
    if (!this.strip) return;
    // what stands by a line goes with it: a book's note at its marker, a selection and its menu
    if (ui.bookNote) ui.bookNote = null;
    if (ui.chip) ui.chip = null;
    unselect(this.stage);
    this.surface.place(p, v, glided, this.motion.target);
    const col = Math.round(p);
    if (col !== this.shownCol) {
      this.shownCol = col;
      ui.runhead = this.headFor(col);
      ui.page = col + 1;
    }
  }

  /** The track came to rest on a boundary. */
  private rest(col: number) {
    if (!this.strip) return;
    this.cur = col;
    this.surface.rebase(col);
    this.surface.place(col);
    this.arrive(col);
  }

  /** Back to where the reader was before the last trip. */
  goBack() {
    if (!this.strip || !this.trip) return;
    const col = this.strip.resolve(this.trip.from);
    this.trip = null;
    this.returnTo = null;
    void this.travelTo(col, false);
  }

  private arrive(col: number, quiet = false) {
    const strip = this.strip!;
    this.rested?.();
    this.rested = null;
    this.shownCol = col;
    // (the way back stays while the reader is where the trip ended)
    if (this.trip && strip.resolve(this.trip.to) !== col) this.trip = null;
    this.returnTo = this.trip ? strip.resolve(this.trip.from) : null;
    ui.runhead = this.headFor(col);
    ui.page = col + 1;
    ui.pages = strip.N;
    const focus = this.focusCols();
    this.progress.arrive(focus);
    clearTimeout(this.saveT);
    this.saveT = window.setTimeout(() => kv.set('pos.' + strip.book.id, strip.anchorAt(this.cur)), 400);
    // (by the view's last column: a spread ends with the book's last on its right)
    const last = focus[focus.length - 1] ?? col;
    embedMoved(whereabouts(strip, focus.length ? focus : [col]), last >= strip.N - 1, async () => {
      const at = strip.anchorAt(focus[0] ?? col);
      if (!at || !('key' in at)) return null;
      const here: Place = [at.key, at.off];
      return (await cfisOf(this.core, strip.book, [[here, here]]))[0];
    });
    // controls in leaves are reachable only while their leaf is in focus, and a screen
    // reader hears a leaf only then; the text in view it hears as a document (spoken.ts)
    for (const [c, el] of this.surface.rendered()) {
      for (const x of el.querySelectorAll<HTMLElement>('textarea, button, a[href]'))
        x.tabIndex = focus.includes(c) ? 0 : -1;
      if (el.classList.contains('leafcol')) el.setAttribute('aria-hidden', String(!focus.includes(c)));
    }
    const said = this.stage.querySelector('.spoken');
    if (said) said.innerHTML = spokenPage(strip, focus);
    if (
      !quiet &&
      document.activeElement?.closest?.('.leaf') &&
      !focus.some(c => this.surface.columnEl(c)?.contains(document.activeElement))
    )
      this.stage.focus({ preventScroll: true });
    if (this.cursor.active) this.cursor.move(0);
  }

  /** Moves to column col on a calm curve. */
  go(col: number) {
    if (this.strip) this.motion.toward(col);
  }

  /** A turn: the whole set in view (or `n` columns) on or back. */
  step(d: number, n?: number) {
    if (!this.strip || ui.contents || ui.dialog) return;
    this.motion.tap(d, n);
  }

  /** Lands on a column at once, with no animation of its own (what calls it animates, or
   *  nothing should move: a book opening, a relayout). */
  jump(col: number) {
    this.cur = Math.max(0, Math.min(Math.max(0, this.strip!.N - this.M.N), col));
    this.motion.jump(this.cur);
    this.surface.reset(this.cur);
    this.arrive(this.cur);
  }
}
