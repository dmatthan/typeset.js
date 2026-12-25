/** The class `Reader`: opens a book, lays it out, displays it and moves through it. Other modules
 *  do the rest: theme and type (appearance.ts), the paragraphs read (progress.ts), bookmarks
 *  (bookmarks.svelte.ts), notes, links and pictures in the text (references.ts, images.ts),
 *  highlights (marking.ts), search (find.svelte.ts) and the keyboard's cursor (cursor.ts). */
import { tick } from 'svelte';
import type { BookData, Core, LayoutParams, Place } from '../core/types';
import type { FontFile } from '../core/fonts';
import { flushKV, kv, readAgain } from '../core/kv';
import { nearest } from '../core/book';
import { embedOpts } from '../core/embed';
import { metrics, insets, type Metrics } from './geometry';
import { Strip, parseLayout, type Anchor, type SecLayout } from './strip';
import { columnHTML, leafHTML, chapName } from './render';
import { cfisOf, tellProgress, whereabouts } from './told';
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

/** The number of chapters laid out in one call to the engine, after the first section. A call for a
 *  few chapters takes a few tens of milliseconds on a phone. */
const REST = 6;

/** What a layout is made with. `gen` identifies the layout (`Reader.gen`). */
interface To {
  gen: number;
  look: Resolved;
  M: Metrics;
  /** Whether the old page fades into the new one (hold.ts). */
  fade?: boolean;
}

export class Reader {
  /* ---------- the open book ---------- */
  core: Core;
  /** The open book's columns, and the user's highlights in it. Null until the book has loaded. */
  opened: { strip: Strip; ownNotes: Annotations } | null = null;
  M!: Metrics;
  /** The first column in view when the track is at rest. It is reactive, because the ribbon and the
   *  bookmark button depend on it. */
  cur = $state(0);
  /** Whether the first section is displayed. From then on the keys work. */
  reading = false;
  /** Settles when the whole book is laid out with the current settings, or its layout has failed.
   *  Until then the columns of the other sections are estimates, so a move to a place that the host
   *  page names waits for this. A layout that replaces another settles the same promise. */
  whole: Promise<void> = Promise.resolve();
  /** The column that `goBack` returns to, or null if the button is not shown. */
  returnTo: number | null = $state(null);

  /* ---------- the page ---------- */
  stage!: HTMLElement;
  surface!: Surface;
  motion!: Motion;
  input!: ReaderInput;
  /** The copy of the old page that fades out when the text is laid out again (hold.ts). */
  hold = new Hold();

  /* ---------- the other modules ---------- */
  /** The theme, its typefaces and calibration, and the styles on the page. */
  appearance = new Appearance(this);
  /** Highlights, notes and the notebook. */
  marking = new Marking(this);
  /** Called with a highlight's id when the user clicks or taps it (asked.ts). */
  onPress: ((id: string) => void) | null = null;
  /** Highlighting from the keyboard (V). */
  cursor = new Cursor(this);
  finder = new Finder(this);
  bookmarks = new Bookmarks(this);
  /** The paragraphs of the open book that the user has read. */
  progress = new ReadingProgress(this);
  references = new References(this);
  images: BookImages;
  /* ---------- internal state ---------- */
  /** Counts the layouts started. A layout stops when a newer one has started. */
  private gen = 0;
  /** Counts the layouts made with new parameters. While the rest of the book is laid out, a change
   *  of this number stops it. A resize that only moves the columns does not change the number. */
  private paramGen = 0;
  private wholeLaid: (() => void) | null = null;
  /** Called when the track is at rest (`setRest`). */
  private rested: (() => void) | null = null;
  /** Settles when the layout in progress is displayed, or a newer one has replaced it. It is
   *  assigned only after that layout's fonts have loaded, so a slow font does not delay a newer
   *  change. */
  private showing: Promise<unknown> = Promise.resolve();
  /** Counts of the settings' changes: all of them (`made`), those in the look computed last
   *  (`taken`), and those in the text displayed (`set`). While `made` and `set` differ, a relayout
   *  lays the text out again even if the geometry is the same. */
  private changes = { made: 0, taken: 0, set: 0 };
  private opening = false;
  /** Whether the page changed while the book was opening. It is then laid out again once open. */
  private relayoutDue = false;
  private resizeT = 0;
  private shownCol = -1;
  private saveT = 0;
  /** The reading position: the top of the page that the user last moved to, or the passage that a
   *  jump was for. Every layout displays the page that contains it, and none changes it. */
  private place: Anchor | null = null;
  /** The passage that the jump in progress is for. */
  private bound: Anchor | null = null;
  /** Where the user was before the last jump, and where the jump ended. Both are places in the
   *  text, which a relayout does not change. Cleared when the user moves on from where the jump
   *  ended. */
  private trip: { from: Anchor; to: Anchor } | null = null;
  /** The highlights and search results in a block. The results come first, because the renderer
   *  draws the first of two that overlap. */
  private highlightsOf = (key: string) => {
    const f = this.finder.of(key),
      a = this.ownNotes.of(key);
    return f && a ? [...f, ...a] : f || a;
  };

  constructor(core: Core) {
    this.core = core;
    this.images = new BookImages(core, () => this.book);
  }

  /** Only for code that runs while a book is open. */
  get strip(): Strip {
    return this.opened!.strip;
  }
  get book(): BookData {
    return this.strip.book;
  }
  get ownNotes(): Annotations {
    return this.opened!.ownNotes;
  }

  /* ---------- mounting ---------- */
  mount(stage: HTMLElement, track: HTMLElement) {
    this.stage = stage;
    this.surface = new Surface(track, () => ({
      strip: this.strip,
      M: this.M,
      column: col => this.columnHTML(col),
      isLeaf: col => this.strip.itemAt(col)?.type !== 'sect',
    }));
    this.motion = new Motion({
      max: () => (this.M ? Math.max(0, this.strip.N - this.M.N) : 0),
      spread: () => this.M?.N ?? 1,
      reduced: reduceMotion,
      frame: (p, v, glided) => this.frame(p, v, glided),
      glide: (at, times, t0) => this.surface.glide(at, times, t0),
      rest: col => this.rest(col),
    });
    this.input = new ReaderInput(this);
    window.addEventListener('pagehide', () => {
      this.flush();
      flushKV();
    });
    // Switching apps on a phone hides the page without a pagehide event.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      this.flush();
      flushKV();
    });
    new ResizeObserver(() => this.placeChanged()).observe(stage);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.coloursChanged());
    matchMedia('(prefers-contrast: more)').addEventListener('change', () => this.coloursChanged());
    void this.appearance.prewarm();
  }

  /** Called when the stage was resized, or the book moved between its box and the window
   *  (`ui.boxed`). Keeps the current columns centred, and lays the text out again 140 ms after the
   *  last call. */
  placeChanged() {
    if (!this.opened) return;
    if (this.opening) {
      this.relayoutDue = true;
      return;
    }
    this.recentre();
    clearTimeout(this.resizeT);
    this.resizeT = window.setTimeout(() => void this.relayout(), 140);
  }

  /** Renders the columns in view again, for example after a search. Nothing moves. */
  repaint() {
    this.surface.reset(this.cur);
  }

  /** Moves to column `col`: with an animation for up to 6 columns, otherwise with a quick fade,
   *  because the surface does not build all the columns between. After a jump past the columns in
   *  view (from the contents, the progress line, a link or a search), `goBack` returns to where the
   *  user was. `trip` is false for a move by the host page, after which `goBack` does nothing.
   *  `to` is the passage that the move is for, if it is for one. */
  async travelTo(col: number, trip = true, to?: Anchor) {
    col = Math.max(0, Math.min(Math.max(0, this.strip.N - this.M.N), col));
    const d = Math.abs(col - this.cur);
    if (!d) return;
    this.bound = to && this.strip.resolve(to) === col ? to : null;
    this.trip = trip && d >= this.M.N ? { from: this.place!, to: this.bound ?? this.strip.anchorAt(col)! } : null;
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
    const strip = this.strip,
      it = strip.itemAt(col);
    if (!it) return '';
    if (it.type === 'sect') return columnHTML(strip, col, this.M, this.highlightsOf, this.images.src);
    return leafHTML(strip, it);
  }

  /** Applies `look` and the geometry `M` to the page. `recompose` has to follow in the same frame,
   *  so that the old text is never drawn in the new style. */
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

  /** Moves to the page that contains `at`, if it is not in view. A new layout then keeps `at` in
   *  view. */
  visit(at: Anchor, trip = true) {
    const col = this.strip.resolve(at);
    if (this.focusCols().includes(col)) this.place = at;
    else void this.travelTo(col, trip, at);
  }

  /** Centres the current columns while the window is resized. They are moved, not rendered again;
   *  `relayout` follows when the resizing stops. */
  private recentre() {
    const M = this.M;
    if (!M) return;
    const W = this.stage.clientWidth,
      cx = Math.round(W / 2),
      x0 = Math.round(cx - M.focusW / 2);
    if (x0 === M.x0 && W === M.W) return;
    this.M = { ...M, W, cx, x0 };
    setVars(this.stage.parentElement!, geomVars(this.M));
    if (!this.motion.moving) this.surface.place(this.cur);
  }

  /* ---------- open and layout ---------- */
  /** Opens a book where the user left it, or else at `start`. Resolves when the first section is
   *  displayed; the rest of the book is laid out after that (`whole`). Resolves to the error if it
   *  failed. */
  async open(id: string, start?: (b: BookData) => Promise<Anchor | null>): Promise<Error | undefined> {
    const gen = ++this.gen;
    performance.mark('open');
    this.opening = true;
    try {
      const book = await this.core.open(id);
      performance.mark('open:book');
      readAgain(id);
      const strip = new Strip(book);
      this.opened = { strip, ownNotes: new Annotations(book, strip.keyIndex) };
      themes.leading = book.leading;
      await this.images.measure(book).catch(() => {});
      this.bookmarks.load(id);
      this.progress.load(id);
      // Highlights and bookmarks made in another version of the text are placed again by their
      // words. If the engine fails, they keep their old places and the book opens.
      await Promise.all([this.ownNotes.place(this.core), this.bookmarks.place(this.core)]).catch(() => {});
      Object.assign(ui, { title: book.title, rtl: book.rtl, lang: book.lang, open: true });
      // The stage has its size once Svelte has updated the page. An animation frame would not do:
      // WebKit runs one only every ten seconds or so while the book is out of view.
      await tick();
      const look = this.take();
      await this.layoutFrom(kv.get<Anchor | null>('pos.' + id, null) ?? (await start?.(book)) ?? null, {
        gen,
        look,
        M: this.measure(undefined, look),
      });
      this.begin();
    } catch (e) {
      // The host page's commands run while `opened` is set, so it is cleared after a failure.
      this.opened = null;
      ui.open = false;
      return e as Error;
    } finally {
      ui.busy = '';
      this.opening = false;
      if (this.relayoutDue && this.opened) {
        this.relayoutDue = false;
        void this.relayout();
      }
    }
  }

  /** The look that the settings ask for. Records which changes it includes. */
  private take() {
    this.changes.taken = this.changes.made;
    return this.appearance.wanted();
  }

  /** The geometry for the stage's current size. */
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

  /** Lays out the section that contains `anchor` (if null, the section in view) and displays it,
   *  then starts on the rest of the book (`whole`). */
  private async layoutFrom(anchor: Anchor | null, to: To) {
    const { strip, book } = this;
    if (!this.wholeLaid) this.whole = new Promise(r => (this.wholeLaid = r));
    // The page numbers keep their old values until the whole book is laid out (Progress.svelte).
    ui.settling = true;
    const near = anchor ?? this.place;
    let sec = 0;
    if (near && 'key' in near) sec = strip.keyIndex.get(near.key)?.[0] ?? 0;
    else if (near && 'sec' in near) sec = Math.max(0, Math.min(book.sections.length - 1, near.sec));
    // Only this section's fonts. `setRest` loads those of the other sections.
    const files = await facesReady(to.look, [book.sections[sec].f]);
    performance.mark('open:fonts');
    if (to.gen !== this.gen) return;
    const shown = this.show(sec, anchor, files, to);
    this.showing = shown.catch(() => {});
    const as = await shown;
    if (as) void this.setRest(sec, as.p, as.pg, to.look);
  }

  /** Called when the last layout started is complete, or has failed. */
  private laid() {
    ui.settling = false;
    this.wholeLaid?.();
    this.wholeLaid = null;
  }

  /** Reports a failed layout. The text stays as it is, and the next relayout does all of it. */
  private failed(what: string, e: unknown) {
    this.changes.set = NaN;
    this.laid();
    toast(`${what}: ${(e as Error).message}`, 5000);
  }

  /** Lays out one section, then replaces the page's style and text in one frame. Returns the
   *  parameters for the rest of the book, or null if a newer layout has started. */
  private async show(sec: number, anchor: Anchor | null, files: FontFile[], { gen, look, M, fade }: To) {
    const { strip } = this;
    await this.appearance.calibrate(look, M);
    performance.mark('open:calibrated');
    if (gen !== this.gen) return null;
    const p = this.appearance.params(M, look);
    const pg = ++this.paramGen;
    const first = parseLayout(await this.core.layout(strip.book.id, [sec], p, files));
    performance.mark('open:first-layout');
    if (gen !== this.gen) return null;
    // Copy the old page, then replace the style and the text, all in the same frame.
    const at = anchor ?? this.place,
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
    // When a book opens, its first page fades in, in the time that `--calm` gives.
    else if (this.opening)
      this.surface.track.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: parseFloat(getComputedStyle(this.stage).getPropertyValue('--calm')) * 1000 || 300,
        easing: 'ease-out',
      });
    performance.mark('open:shown');
    this.appearance.calibrateNeighbours();
    return { p, pg };
  }

  /** Lays out the rest of the book with the parameters of section `sec`, which is displayed. */
  private async setRest(sec: number, p: LayoutParams, pg: number, look: Resolved) {
    const { strip, book } = this;
    // A few chapters in each call, nearest first. The engine answers one call at a time, and a
    // whole book in one call takes half a second on a desktop and seconds on a phone. This way a
    // newer layout has to wait for two calls at most, and one that it replaces stops. The next call
    // is made before the answer to the last one is read, so that the engine is never idle.
    const all = new Map(strip.layouts);
    const calls = nearest(book.sections.length, sec, REST);
    try {
      const files = await facesReady(look, [book.f, ...book.sections.map(s => s.f)]);
      if (pg !== this.paramGen) return;
      const ask = (i: number) => (i < calls.length ? this.core.layout(book.id, calls[i], p, files) : null);
      let next = ask(0);
      for (let i = 0; next; i++) {
        const buf = await next;
        if (pg !== this.paramGen) return;
        next = ask(i + 1);
        for (const [k, v] of parseLayout(buf)) all.set(k, v);
      }
    } catch (e) {
      if (pg === this.paramGen) this.failed('Couldn’t lay out the book', e);
      return;
    }
    performance.mark('open:all-layout');
    // A turn in progress ends first.
    if (this.motion.moving) await new Promise<void>(r => (this.rested = r));
    if (pg !== this.paramGen) return;
    this.join(all);
    this.laid();
  }

  /** Puts the whole book's layout in place of the estimates. The columns in view stay as they are,
   *  with any selection or note open on them. Only their numbers change, because the sections
   *  before them had estimated lengths. */
  private join(all: Map<number, SecLayout>) {
    const { strip } = this;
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
    const { strip } = this;
    strip.compose();
    this.cur = Math.min(Math.max(0, strip.N - this.M.N), Math.max(0, strip.resolve(anchor)));
    this.place = anchor ?? strip.anchorAt(this.cur);
    this.bound = null;
    this.motion.jump(this.cur);
    this.surface.reset(this.cur);
    this.arrive(this.cur, quiet);
    ui.layoutVersion++;
  }

  private inView() {
    return Array.from({ length: this.M.N }, (_, i) => this.surface.columnEl(this.cur + i));
  }
  /** Where the line that contains `a` begins on the page in view, in the stage's coordinates. */
  private lineOf(a: Anchor | null | undefined) {
    const h = a && 'key' in a ? this.strip.keyIndex.get(a.key) : null;
    if (!a || !h || !('key' in a)) return null;
    const cols = this.inView().filter((c, i): c is HTMLElement => !!c && this.strip.itemAt(this.cur + i)?.sec === h[0]);
    return lineStart(this.stage, cols, h[1], a.off);
  }

  async relayout() {
    if (!this.opened) return;
    // The first section is not laid out yet: finish opening, then lay out again.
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
    // The lines stay the same. Only the position and number of the columns in view change.
    if (!force && old && M.fs === old.fs && M.colW === old.colW && M.rows === old.rows && M.headRows === old.headRows) {
      this.commit(look, M);
      this.recompose(this.place, true);
      return;
    }
    try {
      await this.layoutFrom(null, { gen, look, M, fade: true });
    } catch (e) {
      if (gen === this.gen) this.failed('Couldn’t apply the change', e);
    }
  }
  /** Called when a setting that affects the layout has changed. Lays the text out again at once.
   *  Changes made while that is in progress (dragging a slider, holding a key) are applied together
   *  after it. */
  async settingsChanged() {
    if (!this.opened) return;
    this.changes.made++;
    await this.showing;
    // A layout started in the meantime may already include this change.
    if (this.changes.made !== this.changes.taken) await this.relayout();
    return this.whole;
  }
  /** Called when the colours have changed (light or dark, another palette). Paints them at once, or
   *  together with the text if a layout for other settings is in progress. */
  coloursChanged() {
    if (this.changes.made !== this.changes.set) void this.relayout();
    else this.appearance.themeChanged();
  }

  /** Stores the reading position and the paragraphs read. */
  flush() {
    // With no section laid out, the column in view is not the user's place yet.
    if (!this.opened?.strip.layouts.size) return;
    clearTimeout(this.saveT);
    const id = this.book.id;
    kv.set('pos.' + id, this.place);
    this.progress.save(id);
  }

  /** Called when the first section is displayed. The text takes the keyboard focus only if the
   *  frame already has it: a book that opens in its box must not take it from the host page. */
  private begin() {
    this.reading = true;
    if (document.hasFocus()) this.stage.focus({ preventScroll: true });
  }

  /* ---------- position and movement ---------- */
  headFor(col: number) {
    const { strip } = this,
      it = strip.itemAt(col),
      b = strip.book;
    if (!it) return '';
    if (it.type === 'title') return b.title;
    if (it.type === 'colophon') return embedOpts.endHref ? 'The end' : 'Finis';
    const s = b.sections[it.sec];
    // In a book without chapters the running head is the book's title.
    if (s.k === 0) return s.title || (b.sections.some(x => x.k === 1) ? 'Front matter' : b.title);
    return s.label && s.title ? `${s.num} · ${s.title}` : chapName(b, it.sec);
  }

  /** The columns in view when the track is at rest. */
  focusCols(): number[] {
    const out: number[] = [];
    for (let col = this.cur; col < Math.min(this.strip.N, this.cur + this.M.N); col++) out.push(col);
    return out;
  }

  /** Called for every frame in which the track moves. */
  private frame(p: number, v: number, glided = false) {
    // A note and the menu of a selection are placed beside a line, so they close when it moves.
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

  /** Called when the track comes to rest on a column. */
  private rest(col: number) {
    this.cur = col;
    this.settle();
    this.surface.rebase(col);
    this.surface.place(col);
    this.arrive(col);
  }

  /** Records the reading position at the end of a movement. */
  private settle() {
    const { strip, bound } = this;
    this.place = bound && strip.resolve(bound) === this.cur ? bound : strip.anchorAt(this.cur);
    this.bound = null;
  }

  /** Returns to where the user was before the last jump. */
  goBack() {
    if (!this.trip) return;
    const { from } = this.trip;
    this.trip = null;
    this.returnTo = null;
    void this.travelTo(this.strip.resolve(from), false, from);
  }

  private arrive(col: number, quiet = false) {
    const { strip } = this;
    this.rested?.();
    this.rested = null;
    this.shownCol = col;
    // The button that returns to the previous place is shown until the user turns the page.
    if (this.trip && strip.resolve(this.trip.to) !== col) this.trip = null;
    this.returnTo = this.trip ? strip.resolve(this.trip.from) : null;
    ui.runhead = this.headFor(col);
    ui.page = col + 1;
    ui.pages = strip.N;
    const focus = this.focusCols();
    this.progress.arrive(focus);
    clearTimeout(this.saveT);
    this.saveT = window.setTimeout(() => kv.set('pos.' + strip.book.id, this.place), 400);
    // The end is reached when the last column in view is the book's last, also in a spread.
    const last = focus[focus.length - 1] ?? col;
    tellProgress(whereabouts(strip, focus.length ? focus : [col]), last >= strip.N - 1, async () => {
      const at = strip.anchorAt(focus[0] ?? col);
      if (!at || !('key' in at)) return null;
      const here: Place = [at.key, at.off];
      return (await cfisOf(this.core, strip.book, [[here, here]]))[0];
    });
    // The controls in a leaf can be focused, and a screen reader reads the leaf, only while it is
    // in view. The text in view is given to screen readers as a document (spoken.ts).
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

  /** Moves to column `col` with an animation. */
  go(col: number) {
    this.motion.toward(col);
  }

  /** Turns the page forwards (`d` 1) or back (-1), by all the columns in view or by `n`. */
  step(d: number, n?: number) {
    if (ui.contents || ui.dialog) return;
    this.motion.tap(d, n);
  }

  /** Moves to a column at once, without animation. */
  jump(col: number) {
    this.cur = Math.max(0, Math.min(Math.max(0, this.strip.N - this.M.N), col));
    this.settle();
    this.motion.jump(this.cur);
    this.surface.reset(this.cur);
    this.arrive(this.cur);
  }
}
