// <typeset-book>: a book in a box on the page, its reader in a frame.
import { behind, painted } from './colour.js';
import { Over, takeStepBack } from './over.js';
import { Base, reader, tell } from './page.js';

// The version of the messages between the page and the reader's frame. app/src/core/embed.ts has
// the same number.
const PROTOCOL = 1;

// The styles of the box, which the page's own CSS can override.
//
// When the book fills the window, `.holder` is shown as a popover. The browser's top layer is above
// every element, and an ancestor with a transform, a filter or `contain` does not confine it. A
// browser without popovers gets a fixed element with the highest z-index. The host element keeps
// its size, so that the page does not reflow and its scroll position stays.
//
// `.edge` are the strips from which Safari takes the colour of its bars (`tint` in over.js). 6 px
// of each are in the window, at a low opacity, so that they do not show over a dialog.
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

/** The attributes for a book's appearance, which all three elements have. They are passed on as
 *  they are written, and the reader reports invalid values in the console. A change applies to the
 *  open book. */
export const SET = ['theme', 'paper', 'size', 'margins', 'line-spacing', 'columns', 'align', 'appearance'];
/** The attributes of <typeset-library> that are passed on to the book it opens. */
export const SHELF = ['remember', 'start', 'ui', 'off', ...SET];
/** The attributes for one book, of <typeset-book> and <typeset-open>. */
export const BOOK = ['src', 'chapters', 'end-href', 'end-label', ...SHELF];

/** Applies a changed attribute of <typeset-open> or <typeset-library> to its open book.
 *  @param {TypesetBook | null} book
 *  @param {string} name
 *  @param {string | null} value */
export function passOn(book, name, value) {
  if (value === null) book?.removeAttribute(name);
  else book?.setAttribute(name, value);
}

/** The number of the last request sent with `ask`. All books on the page share the count. */
let asks = 0;

export class TypesetBook extends Base {
  static observedAttributes = [...BOOK, 'back', 'title'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    // `loading="lazy"`: a book far down the page is loaded when the user scrolls near it.
    root.innerHTML = `<style>${css}</style><div class="holder" popover="manual"><iframe loading="lazy" allow="fullscreen; clipboard-write"></iframe></div>`;
    this.holder = /** @type {HTMLElement} */ (root.querySelector('.holder'));
    this.frame = /** @type {HTMLIFrameElement} */ (root.querySelector('iframe'));
    this.ready = false;
    /** The options that the frame's book was opened with, and its last appearance, both as in the
     *  hash of the reader's URL. */
    this.opened = this.set = '';
    /** The file passed to `load`, which is used instead of `src`.
     *  @type {{ file: Blob, name: string } | null} */
    this.given = null;
    /** An attribute has changed, and `update` is queued as a microtask. */
    this.due = false;
    /** The requests (`ask`) without an answer yet, by number.
     *  @type {Map<number, { resolve: (value: any) => void, reject: (e: Error) => void }>} */
    this.asked = new Map();
    // Whether the book is in its box or fills the window ('window').
    this.place = 'box';
    this.over = new Over(this, byHistory => this.collapse(byHistory));
    /** For a book opened with `open()`: called by `collapse`, removes the element.
     *  @type {(() => void) | null} */
    this.closing = null;
    // Handles messages from the reader's frame. Others are ignored: those with another source,
    // origin or version.
    /** @param {MessageEvent} e */
    this.onMessage = e => {
      if (e.source !== this.frame.contentWindow || e.origin !== reader.origin) return;
      const d = e.data;
      if (!d || typeof d !== 'object' || d.typeset !== PROTOCOL) return;
      const { typeset, type, ...detail } = d;
      // The reader's requests, which are not events for the page.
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
      // The user pressed Back, and `back` has no URL. The default action is to go back in the
      // page's history, unless a listener called preventDefault().
      if (type === 'back' && go) history.back();
    };
  }

  /** Fills the window with the book, until it is closed or the user presses the browser's Back. The
   *  browser's full screen is a further step, which the reader takes itself. */
  expand() {
    if (this.place === 'window') return;
    this.place = 'window';
    this.toggleAttribute('full', true);
    // Moving the frame to another parent would load it again. A popover stays where it is.
    this.holder.showPopover?.();
    this.over.begin();
    this.told();
  }

  /** Returns the book to its box. This is called for the reader's Close, for Escape and for the
   *  browser's Back (`byHistory`). A book opened with `open()` is removed. */
  collapse(byHistory = false) {
    if (this.place !== 'window') return;
    this.place = 'box';
    this.toggleAttribute('full', false);
    this.holder.hidePopover?.();
    this.over.end(byHistory);
    this.told();
    this.closing?.();
  }

  /** Applies the colour of the reader's paper, which the reader sends when it starts and after
   *  each change of theme. A book opened with `open()` is hidden until the first one, because
   *  Safari takes the colour of its bars from a fixed element when the element appears.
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

  /** Reports a change of `place` to the reader and to the page. */
  told() {
    if (this.ready) this.send({ type: 'place', place: this.place });
    tell(this, 'place', { place: this.place });
  }

  /** Turns to the next page, or the next two if two are in view. */
  next() {
    this.send({ type: 'turn', by: 1 });
  }
  /** Turns to the previous page, or the previous two. */
  prev() {
    this.send({ type: 'turn', by: -1 });
  }

  /** Goes to a chapter or an entry of the contents (from 1), a match of the last `find`, a
   *  highlight, a CFI, or a fraction of the book (0 to 1).
   *  @param {{ chapter: number } | { section: number } | { result: number } | { highlight: string } | { cfi: string } | { at: number }} where */
  goTo(where) {
    this.send({ type: 'goto', ...where });
  }

  /** Searches the book, as the reader's own search does, and marks the matches. An empty query
   *  removes the marks.
   *  @param {string} query
   *  @returns {Promise<{ total: number, results: object[] }>} */
  find(query) {
    return this.ask('find', { query: String(query) });
  }

  /** The user's highlights, in the order of the book. */
  highlights() {
    return this.ask('highlights');
  }
  /** Highlights the selected text. Resolves to the highlight, or to null if nothing is selected.
   *  @param {{ color?: string, note?: string }} [as] */
  highlight(as) {
    return this.ask('highlight', as);
  }
  /** Changes the colour or the note of a highlight. Resolves to the changed highlight, or to null
   *  if none has that id.
   *  @param {string} highlight
   *  @param {{ color?: string, note?: string }} as */
  changeHighlight(highlight, as) {
    return this.ask('change', { ...as, highlight });
  }
  /** Replaces all highlights with these, which are in the form that `highlights` returns. `text` or
   *  `cfi` is enough. Resolves to the resulting list.
   *  @param {object[]} highlights */
  setHighlights(highlights) {
    return this.ask('set', { highlights });
  }
  /** @param {string} highlight */
  async removeHighlight(highlight) {
    await this.ask('remove', { highlight });
  }

  /** Sets a theme, by name or as the object that the reader exports.
   *  @param {string | { format: 'typeset-theme/1', [k: string]: unknown }} theme */
  setTheme(theme) {
    this.send({ type: 'theme', theme });
  }

  /** Sends a request to the reader. Resolves to its answer.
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
  /** Rejects the open requests, because the reader that got them is gone. */
  unanswered() {
    for (const { reject } of this.asked.values())
      reject(new Error('The book was reopened or removed before the reader answered.'));
    this.asked.clear();
  }

  /** @param {{ type: string, [k: string]: unknown }} command */
  send(command) {
    // Attributes changed before this call are applied first.
    if (this.due) this.update();
    if (!this.ready) throw new Error('The book is not open yet. Wait for the typeset-ready event.');
    this.post(command);
  }
  /** @param {{ type: string, [k: string]: unknown }} message */
  post(message) {
    // The frame has a window, because its reader has already sent a message.
    /** @type {Window} */ (this.frame.contentWindow).postMessage({ typeset: PROTOCOL, ...message }, reader.origin);
  }

  connectedCallback() {
    addEventListener('message', this.onMessage);
    this.update();
    // Only the browsers of phones and tablets have bars that slide.
    if (matchMedia('(hover: none) and (pointer: coarse)').matches)
      import('./steady.js').then(s => s.steady(this)).catch(() => {});
  }
  disconnectedCallback() {
    removeEventListener('message', this.onMessage);
    this.unanswered();
    // If the element is added to the page again, its frame is loaded again.
    this.ready = false;
    if (this.place === 'window') {
      this.collapse(true);
      takeStepBack();
    }
  }
  /** Queues one `update` for all attributes changed in the same task. Setting `src` replaces a file
   *  passed to `load`.
   *  @param {string} name */
  attributeChangedCallback(name) {
    if (name === 'src') this.given = null;
    if (!this.isConnected || this.due) return;
    this.due = true;
    queueMicrotask(() => this.due && this.isConnected && this.update());
  }

  /** Opens a file in place of `src`. The end of its name identifies the format if the content does
   *  not, as for Markdown (`.md`).
   *  @param {Blob | ArrayBuffer} file
   *  @param {string} [name] by default, the name of a `File` */
  load(file, name) {
    if (!(file instanceof Blob || file instanceof ArrayBuffer))
      throw new TypeError('load() takes a File, a Blob or an ArrayBuffer. For a URL, set src.');
    const own = file instanceof File ? file.name : '';
    this.given = { file: file instanceof Blob ? file : new Blob([file]), name: name || own || 'book' };
    // Without `src` on the frame, `update` opens the file even if its name is that of the last one.
    this.ready = false;
    this.unanswered();
    this.frame.removeAttribute('src');
    if (this.isConnected) this.update();
  }

  /** Opens the book that the attributes give. If only the appearance has changed, it is sent to the
   *  open reader. Any other change loads a new frame. */
  update() {
    this.due = false;
    const src = this.getAttribute('src'),
      { given } = this;
    if (!src && !given) return;
    const p = new URLSearchParams();
    // Resolved against the page, because the frame has another base URL.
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
    // The reader then lays the book out for the window from the start.
    if (this.hasAttribute('open')) p.set('place', 'window');
    // The reader exchanges messages only with this origin.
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
      // A new frame each time. The URLs differ only in the hash, so an existing frame would not
      // load again, and it would add an entry to the page's history.
      const next = /** @type {HTMLIFrameElement} */ (this.frame.cloneNode());
      next.src = url;
      next.addEventListener('load', () => next === this.frame && this.arrived());
      this.frame.replaceWith(next);
      this.frame = next;
    }
  }

  /** The attributes for the appearance, as in the hash of the reader's URL. */
  setting() {
    const p = new URLSearchParams();
    for (const k of SET) {
      const v = this.getAttribute(k);
      // A paper that is not a colour is passed on unchanged, so that the reader reports it.
      const as = k !== 'paper' || !v ? v : v === 'page' ? behind(this) : (painted(v) ?? v);
      if (as) p.set(k, as);
    }
    return p.toString();
  }

  /** Checks after a load that the frame has the reader (app/src/embed.ts sets `data-reader`) and
   *  not an error page, or the page that the site returns for every unknown URL. If it does not,
   *  the page gets an error and the book is collapsed. This is only possible for a reader on the
   *  same origin. */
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
