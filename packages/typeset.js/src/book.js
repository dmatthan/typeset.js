// <typeset-book>: a book in a box on the page, its reader in a frame.
import { behind, painted } from './colour.js';
import { Over, takeStepBack } from './over.js';
import { Base, reader, tell } from './page.js';

// the messages between this page and the reader's frame: their version (app/src/core/embed.ts)
const PROTOCOL = 1;

// a book on the page: rounded corners and a 1 px border in the page's text colour, which
// the page's own styles on the element override. Expanded (`expand`): what holds the frame is
// shown as a popover, in the browser's top layer, over everything and past any ancestor that
// would confine a fixed box (a transform, a filter, `contain`); a browser without popovers has
// it fixed, as high as it goes. The page behind does not scroll, the element keeps its place
// there (removed, the page would reflow and the browser adjust its scroll), and the frame's
// background is the reader's paper. Over it, at the top and the foot, the strips Safari colours
// its bars from (`tint`): 6 px of each in the window, faint, not to be seen over a sheet or
// a dimmed page
const css = `
  :host { display: block; position: relative; width: min(100%, 500px); height: clamp(420px, 85vh, 650px); margin-inline: auto; border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px color-mix(in srgb, currentColor 14%, transparent); }
  :host([columns='2']) { width: min(100%, 1000px); }
  :host([columns='3']) { width: min(100%, 1500px); }
  .holder { position: absolute; inset: 0; display: block; width: auto; height: auto; margin: 0; border: 0; padding: 0; overflow: visible; background: none; color: inherit; }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  :host([full]) .holder { position: fixed; z-index: 2147483647; }
  :host([full]) iframe { background: var(--paper, transparent); }
  .edge { position: fixed; left: 0; right: 0; height: 16px; background: var(--paper); opacity: 0.12; pointer-events: none; }
  .edge.top { top: -10px; }
  .edge.foot { bottom: -10px; }
  :host([open]:not([papered])) { visibility: hidden; }
  :host([open]) { background: var(--paper, transparent); position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; border-radius: 0 !important; box-shadow: none !important; z-index: 2147483647 !important; }
`;

/** How a book is set: attributes of all three elements, given to the reader as they are written
 *  (it says in the console what it cannot read), and changed where the book is. */
export const SET = ['theme', 'paper', 'size', 'margins', 'line-spacing', 'columns', 'align', 'appearance'];
/** What a shelf's books are all opened with. */
export const SHELF = ['remember', 'start', 'ui', 'off', ...SET];
/** What one book is opened with, in a box or over the window. */
export const BOOK = ['src', 'chapters', 'end-href', 'end-label', ...SHELF];

/** An attribute of <typeset-open> or <typeset-library>, changed, is their open book's too.
 *  @param {TypesetBook | null} book
 *  @param {string} name
 *  @param {string | null} value */
export function passOn(book, name, value) {
  if (value === null) book?.removeAttribute(name);
  else book?.setAttribute(name, value);
}

/** What has been asked of any book's reader, so far. */
let asks = 0;

export class TypesetBook extends Base {
  static observedAttributes = [...BOOK, 'back', 'title'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    // (a book far down the page costs its reader nothing until they come near it)
    root.innerHTML = `<style>${css}</style><div class="holder" popover="manual"><iframe loading="lazy" allow="fullscreen; clipboard-write"></iframe></div>`;
    this.holder = /** @type {HTMLElement} */ (root.querySelector('.holder'));
    this.frame = /** @type {HTMLIFrameElement} */ (root.querySelector('iframe'));
    this.ready = false;
    /** what the frame's book was opened with, and how it was last set: as the reader's address
     *  has them */
    this.opened = this.set = '';
    /** a book the page handed over (`load`), in place of an address
     *  @type {{ file: Blob, name: string } | null} */
    this.given = null;
    /** an attribute has changed, and is seen to once the page's script has run */
    this.due = false;
    /** what the page has asked of the reader and not been answered yet, by number
     *  @type {Map<number, { resolve: (value: any) => void, reject: (e: Error) => void }>} */
    this.asked = new Map();
    // where the book is: in its box, or filling the page's window
    this.place = 'box';
    this.over = new Over(this, byHistory => this.collapse(byHistory));
    /** a book opened over the page (`open()`): what takes it away once it is back in its box
     *  @type {(() => void) | null} */
    this.closing = null;
    // what is sent only from the reader's own frame and origin, in this version, is heard
    /** @param {MessageEvent} e */
    this.onMessage = e => {
      if (e.source !== this.frame.contentWindow || e.origin !== reader.origin) return;
      const d = e.data;
      if (!d || typeof d !== 'object' || d.typeset !== PROTOCOL) return;
      const { typeset, type, ...detail } = d;
      // (the reader's asks of the page: bigger, out again, and its paper for the page's edges)
      if (type === 'expand') return this.expand();
      if (type === 'close') return this.collapse();
      if (type === 'answer') {
        const asked = this.asked.get(detail.id);
        this.asked.delete(detail.id);
        if (detail.error) asked?.reject(new Error(detail.error));
        else asked?.resolve(detail.value);
        return;
      }
      if (type === 'file') {
        if (this.given) this.post({ type, file: this.given.file });
        return;
      }
      if (type === 'paper') {
        this.papered(detail.paper);
        return;
      }
      if (!['ready', 'progress', 'end', 'error', 'back', 'select', 'highlights', 'press'].includes(type)) return;
      if (type === 'ready') {
        this.ready = true;
        if (this.place === 'window') this.send({ type: 'place', place: 'window' });
      }
      const go = tell(this, type, detail, type === 'back');
      // the reader's Back, with no address named: where the reader came from, unless the page
      // goes its own way
      if (type === 'back' && go) history.back();
    };
  }

  /** Bigger than its box: the book over the page's window, until its reader closes it or the
   *  browser goes back. Past it, the screen, is the frame's own (the browser's full screen). */
  expand() {
    if (this.place === 'window') return;
    this.place = 'window';
    this.toggleAttribute('full', true);
    // (the holder moves to the top layer, not the frame out of it: a frame moved loads again)
    this.holder.showPopover?.();
    this.over.begin();
    this.told();
  }

  /** Back in its box, from any height in one step (the reader's × Close, Escape, the
   *  browser's Back: `byHistory`); a book opened over the page (`open()`) goes with it. */
  collapse(byHistory = false) {
    if (this.place !== 'window') return;
    this.place = 'box';
    this.toggleAttribute('full', false);
    this.holder.hidePopover?.();
    this.over.end(byHistory);
    this.told();
    this.closing?.();
  }

  /** The reader's paper, as it says it (and again with each theme): the frame painted with
   *  it; a book over the page shown from then, never before (Safari takes its bars' colour
   *  from a fixed element as it is shown), and the reader focused.
   *  @param {string} paper */
  papered(paper) {
    this.over.paper = paper;
    this.style.setProperty('--paper', paper);
    if (!this.hasAttribute('papered')) {
      this.setAttribute('papered', '');
      if (this.hasAttribute('open')) this.frame.focus();
    }
    this.over.tint();
  }

  /** The reader and the page told where the book is now. */
  told() {
    if (this.ready) this.send({ type: 'place', place: this.place });
    tell(this, 'place', { place: this.place });
  }

  /** Turns to the next page (or the next two, side by side). */
  next() {
    this.send({ type: 'turn', by: 1 });
  }
  /** Turns back. */
  prev() {
    this.send({ type: 'turn', by: -1 });
  }

  /** Goes to a chapter ({ chapter: 3 }, counted from 1), an entry of the contents
   *  ({ section: 1 }, as they number them), a match last found ({ result: 1 }), a highlight
   *  ({ highlight: id }) or a place ({ cfi: 'epubcfi(…)' } or { at: 0.5 }).
   *  @param {{ chapter: number } | { section: number } | { result: number } | { highlight: string } | { cfi: string } | { at: number }} where */
  goTo(where) {
    this.send({ type: 'goto', ...where });
  }

  /** Finds words in the book, as its reader's Find does, and marks them there; none, and the
   *  marks go.
   *  @param {string} query
   *  @returns {Promise<{ total: number, results: object[] }>} */
  find(query) {
    return this.ask('find', { query: String(query) });
  }

  /** The reader's highlights, in the book's order. */
  highlights() {
    return this.ask('highlights');
  }
  /** What the reader has selected, highlighted: the highlight, or null when nothing is.
   *  @param {{ color?: string, note?: string }} [as] */
  highlight(as) {
    return this.ask('highlight', as);
  }
  /** A highlight in another colour, or with another note: as it is then, or null when there is
   *  none such.
   *  @param {string} highlight
   *  @param {{ color?: string, note?: string }} as */
  changeHighlight(highlight, as) {
    return this.ask('change', { ...as, highlight });
  }
  /** The book with these highlights and no others, as highlights() gave them (or as little as
   *  { text } or { cfi }): all of them as they are then.
   *  @param {object[]} highlights */
  setHighlights(highlights) {
    return this.ask('set', { highlights });
  }
  /** @param {string} highlight */
  async removeHighlight(highlight) {
    await this.ask('remove', { highlight });
  }

  /** A theme by name, or one made in the reader (its exported JSON, as an object).
   *  @param {string | { format: 'typeset-theme/1', [k: string]: unknown }} theme */
  setTheme(theme) {
    this.send({ type: 'theme', theme });
  }

  /** What the reader answers.
   *  @param {string} what
   *  @param {Record<string, unknown>} [detail]
   *  @returns {Promise<any>} */
  ask(what, detail) {
    return new Promise((resolve, reject) => {
      const id = ++asks;
      this.send({ ...detail, type: 'ask', what, id });
      this.asked.set(id, { resolve, reject });
    });
  }
  /** What was asked of a reader that is there no more. */
  unanswered() {
    for (const { reject } of this.asked.values())
      reject(new Error('The book was reopened or removed before the reader answered.'));
    this.asked.clear();
  }

  /** @param {{ type: string, [k: string]: unknown }} command */
  send(command) {
    // (what the page changed before it comes first)
    if (this.due) this.update();
    if (!this.ready) throw new Error('The book is not open yet. Wait for the typeset-ready event.');
    this.post(command);
  }
  /** @param {{ type: string, [k: string]: unknown }} message */
  post(message) {
    // (the reader's frame has spoken, from its window)
    /** @type {Window} */ (this.frame.contentWindow).postMessage({ typeset: PROTOCOL, ...message }, reader.origin);
  }

  connectedCallback() {
    addEventListener('message', this.onMessage);
    this.update();
    // (a mouse's window has no bars that slide)
    if (matchMedia('(hover: none) and (pointer: coarse)').matches)
      import('./steady.js').then(s => s.steady(this)).catch(() => {});
  }
  disconnectedCallback() {
    removeEventListener('message', this.onMessage);
    this.unanswered();
    // (put back on the page, the frame loads again)
    this.ready = false;
    if (this.place === 'window') {
      this.collapse(true);
      takeStepBack();
    }
  }
  /** Several changed together are one change. Of an address and a file, the last named is the book.
   *  @param {string} name */
  attributeChangedCallback(name) {
    if (name === 'src') this.given = null;
    if (!this.isConnected || this.due) return;
    this.due = true;
    queueMicrotask(() => this.due && this.isConnected && this.update());
  }

  /** Opens a book the page has, in place of the one at `src`: a file its visitor chose, or one it
   *  fetched itself or made. Its name says what it is where its content does not (`.md`).
   *  @param {Blob | ArrayBuffer} file
   *  @param {string} [name] a File's own, without it */
  load(file, name) {
    if (!(file instanceof Blob || file instanceof ArrayBuffer))
      throw new TypeError('load() takes a File, a Blob or an ArrayBuffer. For a URL, set src.');
    const own = file instanceof File ? file.name : '';
    this.given = { file: file instanceof Blob ? file : new Blob([file]), name: name || own || 'book' };
    // (another book, whatever its name)
    this.ready = false;
    this.unanswered();
    this.frame.removeAttribute('src');
    if (this.isConnected) this.update();
  }

  /** The book the attributes name, as they have it set: another way of setting it goes to the
   *  reader that is there; anything else is another frame. */
  update() {
    this.due = false;
    const src = this.getAttribute('src'),
      { given } = this;
    if (!src && !given) return;
    const p = new URLSearchParams();
    // (the book's address as the page sees it: the frame is elsewhere)
    if (given) p.set('file', given.name);
    else p.set('src', new URL(/** @type {string} */ (src), document.baseURI).href);
    for (const [attr, key] of [
      ['chapters', 'ch'],
      ['end-href', 'end'],
      ['end-label', 'endl'],
      ['start', 'start'],
      ['ui', 'ui'],
      ['off', 'off'],
    ]) {
      const v = this.getAttribute(attr);
      if (v) p.set(key, attr === 'end-href' ? new URL(v, document.baseURI).href : v);
    }
    if (this.hasAttribute('remember')) p.set('rem', '1');
    if (this.hasAttribute('back')) {
      const b = this.getAttribute('back');
      p.set('back', b ? new URL(b, document.baseURI).href : 'history');
    }
    // (opened over the page, never in a box: the reader is laid out for the window at once)
    if (this.hasAttribute('open')) p.set('place', 'window');
    // (this page's origin: the reader talks to it alone)
    p.set('host', location.origin);
    this.frame.title = this.getAttribute('title') || 'A book';
    const opened = p.toString(),
      set = this.setting();
    if (this.ready && opened === this.opened) {
      if (set !== this.set) this.send({ type: 'set', as: set });
      this.set = set;
      return;
    }
    const url = `${reader.href}#${opened}&${set}`;
    if (this.frame.src !== url) {
      this.ready = false;
      this.opened = opened;
      this.set = set;
      this.unanswered();
      // (a new frame each time: one already open would not load an address new only after its
      // #, and going there would be a step in the page's history)
      const next = /** @type {HTMLIFrameElement} */ (this.frame.cloneNode());
      next.src = url;
      next.addEventListener('load', () => next === this.frame && this.arrived());
      this.frame.replaceWith(next);
      this.frame = next;
    }
  }

  /** How the attributes have the book set, as the reader's address has it. */
  setting() {
    const p = new URLSearchParams();
    for (const k of SET) {
      const v = this.getAttribute(k);
      // (a paper that is no colour goes as it is written, for the reader to say so)
      const as = k !== 'paper' || !v ? v : v === 'page' ? behind(this) : (painted(v) ?? v);
      if (as) p.set(k, as);
    }
    return p.toString();
  }

  /** What came for the frame, where this page may look (a reader on its own site): anything
   *  but the reader (no such page, or the site's own, given for every address) would say
   *  nothing, so it is said here, and a page under a book opened over it is given back. */
  arrived() {
    if (reader.origin !== location.origin) return;
    if (this.frame.contentDocument?.documentElement.dataset.reader === '') return;
    const at = new URL('.', reader).pathname;
    const message = `The reader was not found at ${at}, or some of its files are missing. Copy it there with “npx typeset.js”, or set its location with serveFrom().`;
    console.error('typeset.js: ' + message);
    tell(this, 'error', { message });
    this.collapse();
  }
}
