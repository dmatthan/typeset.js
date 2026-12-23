// A book on any page: <typeset-book>, <typeset-open> and <typeset-library>.
//
//   <script type="module" src="/typeset/typeset.js"></script>
//   <typeset-book src="/books/sample.epub"></typeset-book>
//
// The element is a page's shape by itself (500 by 650 px, less where there is less room; two
// or three pages wide with columns="2" or "3"), in the middle of its column; the page's own
// width, height and margin on it win, as on anything else. The reader runs in a frame
// from the folder this file is in, the site's own (`npx typeset.js public/typeset` puts it
// there); a copy of this file bundled into the site's own script is told where that
// folder is served: serveFrom('/typeset/') (the package's entry, index.js, says so).
//
// <typeset-book> attributes:
//   src        the book: EPUB, Word (.docx) or Markdown, by its address
//   chapters   only these, as "3" or "1-3" (the book's chapters, counted from 1)
//   start      where it opens: "text" (its first chapter, past the title page), a chapter's
//              number, or an EPUB CFI; a place kept (remember) comes first
//   theme      book (the default), slate, linen, clear, warm or open
//   size       the type, in steps from the theme's own size: -6 to 6
//   margins    -10 to 10, wider as it grows; line-spacing 1 to 2; columns 1, 2 or 3 (as many
//              as fit, without it); align "justify" or "start"; appearance "light" or "dark"
//              (the system's, without it). Each is where the reader starts from: they may
//              change it, and their change stays
//   paper      the paper the book is set on: a colour, or "page" (whatever is behind the
//              element); the theme's ink is kept where it reads on it, and a dark paper
//              reads dark. Without it, the theme's own paper
//   back       a way back, shown as Back: an address (opened in this page's window), or
//              with no value this page's own history ("typeset-back", which the page may
//              cancel to go its own way). Without it, none: the page is the way back
//   end-href   at the end, a way on ("Continue reading" by default: end-label)
//   end-label
//   remember   the reader's place and highlights kept in this browser (off by default)
//   ui         how much of the reader's own interface shows: full (the default), minimal
//              (the book's title above and the page's number below, alone) or none
//   off        what the reader does not offer, any of: contents settings find highlights links arrows
// One changed later opens the book again with it ("typeset-ready" comes again).
// Events: "typeset-ready" (detail.title, detail.chapters, how many, and detail.contents: each
// entry's section, from 1, its title, and its chapter's number if it is one),
// "typeset-progress" (detail.at, 0 to 1; page and pages; section, chapter and title, as in the
// contents; cfi, the first text in view), "typeset-end", "typeset-error" (detail.message), "typeset-back" (cancelable),
// "typeset-place" (detail.place: "box", or "window" when the reader's Expand fills the page's
// window; Full screen past it is the browser's, × Close puts it back in one press).
// Methods, once ready: next() and prev() turn the pages; goTo({ chapter }), goTo({ section })
// (an entry of the contents), goTo({ cfi }) (an EPUB's own way to name a place, as the events
// give it) or goTo({ at }) (0 to 1, as "typeset-progress" says it);
// await find(words), its matches marked in the book, gives { total, results } (at most the
// first 1000: each its number, goTo({ result }), its words, match, with those before and
// after, and its section, chapter and title), and find('') puts the marks away. await
// highlight({ color, note }) highlights what the reader has selected ("typeset-select",
// detail.text, '' when it goes; yellow, green, blue or pink), highlights() lists them,
// changeHighlight(id, { color, note }) and removeHighlight(id) as they say, goTo({ highlight })
// goes to one ("typeset-highlights", detail.highlights, whoever changes them; "typeset-press",
// one the reader presses), setHighlights(list) puts back those the page kept; setTheme(name, or a
// theme as the reader exports one: { format: "typeset-theme/1", … }).
//
// <typeset-open src="/books/sample.epub">…</typeset-open>: what it holds (the page's own
//   button, a picture, any element) opens the book over the whole window; holding
//   nothing, it shows the book's cover (an EPUB's own, read from the file; "cover" names
//   another, "title" the book). The reader opens with × Close, which, as the browser's Back
//   does, gives the page back as it was. Attributes as <typeset-book>'s, but back. Events:
//   "typeset-open", "typeset-close"; the reader's own come from the <typeset-book> it
//   opens (its "book", while open).
// open({ src, chapters, theme, … }): the same from a page's own script (import it from
//   this file); returns { book, close() }.
// serveFrom(path): where the reader's folder is served, when this file is not in it;
//   before any book is shown.
//
// <typeset-library src="/books.json">: a shelf from a list of books,
//   [{ "title", "author", "src", "cover" }], each opened in place. A book with no cover
//   named shows its EPUB's own, read from the file as its tile comes into view (a few
//   small range requests; a host that does not take them sends the file whole, read
//   only up to 4 MB). Its remember, ui, off and all that says how a book is set are each
//   book's. What a book tells comes from it, and "book" is the one open.

// (imported on a server too, where a framework renders the page first: nothing is shown or
// defined there, and the browser's own import does both)
const inBrowser = 'HTMLElement' in globalThis;
const Base = inBrowser ? HTMLElement : /** @type {typeof HTMLElement} */ (class {});
/** An element tells its page: `composed`, so that a book opened inside another element (a shelf)
 *  is heard outside it. False if the page cancelled it.
 *  @param {HTMLElement} el
 *  @param {string} type
 *  @param {object} [detail]
 *  @param {boolean} [cancelable] */
const tell = (el, type, detail = {}, cancelable = false) =>
  el.dispatchEvent(new CustomEvent('typeset-' + type, { detail, bubbles: true, composed: true, cancelable }));

// (named apart: a bundler takes `new URL('…', import.meta.url)` with a literal for a file of
// its own to copy, and the reader is not one)
const EMBED = 'embed.html';
let reader = new URL(EMBED, import.meta.url);
/** @param {string} path */
export function serveFrom(path) {
  if (!inBrowser) return;
  reader = new URL(EMBED, new URL(path.replace(/\/?$/, '/'), location.href));
}
// the messages between this page and the reader's frame: their version (app/src/core/embed.ts)
const PROTOCOL = 1;

// a book on the page: rounded corners and a 1 px border in the page's text colour, which
// the page's own styles on the element override. Expanded (`expand`): the frame fixed over
// the page's window, the page behind it not scrolling, the element keeping its place in the
// page (removed, the page would reflow and the browser adjust its scroll), and the frame's
// background the reader's paper. Over it, at the top and the foot, the strips Safari colours
// its bars from (`tint`): 6 px of each in the window, faint, not to be seen over a sheet or
// a dimmed page
const css = `
  :host { display: block; position: relative; width: min(100%, 500px); height: clamp(420px, 85vh, 650px); margin-inline: auto; border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px color-mix(in srgb, currentColor 14%, transparent); }
  :host([columns='2']) { width: min(100%, 1000px); }
  :host([columns='3']) { width: min(100%, 1500px); }
  iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  :host([full]) iframe { position: fixed; z-index: 2147483647; background: var(--paper, transparent); }
  .edge { position: fixed; left: 0; right: 0; height: 16px; z-index: 2147483647; background: var(--paper); opacity: 0.12; pointer-events: none; }
  .edge.top { top: -10px; }
  .edge.foot { bottom: -10px; }
  :host([open]:not([papered])) { visibility: hidden; }
  :host([open]) { background: var(--paper, transparent); position: fixed !important; inset: 0 !important; width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; border-radius: 0 !important; box-shadow: none !important; z-index: 2147483647 !important; }
`;

/** While a closed book's step back is on its way (the browser takes it later, and says so by
 *  popstate): the books opened meanwhile, which would hear it as their own Back; each has
 *  its step once that one is taken.
 *  @type {Set<TypesetBook> | null} */
let leaving = null;
function leave() {
  /** @type {Set<TypesetBook>} */
  const next = (leaving = new Set());
  addEventListener(
    'popstate',
    () => {
      leaving = null;
      for (const book of next) book.step();
    },
    { once: true },
  );
  history.back();
}

/** How a book is set and what its reader offers: attributes of all three elements, given to
 *  the reader as they are written (it says in the console what it cannot read). */
const SETTING = ['start', 'theme', 'size', 'margins', 'line-spacing', 'columns', 'align', 'appearance', 'ui', 'off'];
/** What one book is opened with, in a box or over the window. */
const BOOK = ['src', 'chapters', 'paper', 'end-href', 'end-label', 'remember', ...SETTING];

/** What has been asked of any book's reader, so far. */
let asks = 0;

class TypesetBook extends Base {
  static observedAttributes = [...BOOK, 'back'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    // (a book far down the page costs its reader nothing until they come near it)
    root.innerHTML = `<style>${css}</style><iframe loading="lazy" allow="fullscreen; clipboard-write"></iframe>`;
    this.frame = /** @type {HTMLIFrameElement} */ (root.querySelector('iframe'));
    this.ready = false;
    /** what the page has asked of the reader and not been answered yet, by number
     *  @type {Map<number, { resolve: (value: any) => void, reject: (e: Error) => void }>} */
    this.asked = new Map();
    // where the book is: in its box, or filling the page's window
    this.place = 'box';
    // the reader's paper, as it last said it (not `paper`, an attribute's name: a framework
    // that finds a property of that name sets it in the attribute's place)
    this.tone = '';
    /** while the book fills the window: the page's theme-colors and background, as they were
     *  @type {{ metas: [HTMLMetaElement, string | null][], root: string } | null} */
    this.tinted = null;
    /** while the book fills the window: the strips at its edges (`tint`)
     *  @type {HTMLElement[]} */
    this.strips = [];
    /** while the frame fills the window: the page's overflow and scroll, as they were
     *  @type {{ overflow: string, x: number, y: number } | undefined} */
    this.held = undefined;
    /** a book opened over the page (`open()`): what takes it away once it is back in its box
     *  @type {(() => void) | null} */
    this.closing = null;
    this.onPop = () => this.collapse(true);
    // the window at another size (a phone turned): its edges tinted anew once it has settled,
    // by way of a colour a shade off (`tint`)
    this.turning = 0;
    this.onTurn = () => {
      clearTimeout(this.turning);
      this.turning = setTimeout(() => {
        this.tint(beside(this.tone));
        this.turning = setTimeout(() => this.tint(), 300);
      }, 400);
    };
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

  /** Bigger than its box: the book over the page's window, with a step in the page's
   *  history (the browser's Back gives the page back), the page's colour at its edges the
   *  reader's paper. Past it, the screen, is the frame's own (the browser's full screen). */
  expand() {
    if (this.place === 'window') return;
    this.place = 'window';
    this.fill(true);
    /** @type {[HTMLMetaElement, string | null][]} */
    const metas = [
      .../** @type {NodeListOf<HTMLMetaElement>} */ (document.querySelectorAll('meta[name="theme-color"]')),
    ].map(m => [m, m.content]);
    if (!metas.length) {
      const m = document.createElement('meta');
      m.name = 'theme-color';
      document.head.append(m);
      metas.push([m, null]);
    }
    this.tinted = { metas, root: document.documentElement.style.backgroundColor };
    this.tint();
    addEventListener('resize', this.onTurn);
    if (leaving) leaving.add(this);
    else this.step();
    this.told();
  }

  /** The step in the page's history that the browser's Back takes back. */
  step() {
    history.pushState({ typeset: 'place' }, '');
    addEventListener('popstate', this.onPop);
  }

  /** Back in its box, from any height in one step (the reader's × Close, Escape, the
   *  browser's Back: `byHistory`); a book opened over the page (`open()`) goes with it. */
  collapse(byHistory = false) {
    if (this.place !== 'window') return;
    this.place = 'box';
    removeEventListener('popstate', this.onPop);
    this.fill(false);
    if (this.tinted) {
      for (const [m, c] of this.tinted.metas) {
        if (c === null) m.remove();
        else m.content = c;
      }
      document.documentElement.style.backgroundColor = this.tinted.root;
      this.tinted = null;
      removeEventListener('resize', this.onTurn);
      clearTimeout(this.turning);
      this.edged([]);
    }
    // (closed before it had its step: none to take back)
    if (leaving) leaving.delete(this);
    else if (!byHistory && history.state?.typeset === 'place') leave();
    this.told();
    this.closing?.();
  }

  /** The reader's paper, as it says it (and again with each theme): the frame painted with
   *  it; a book over the page shown from then, never before (Safari takes its bars' colour
   *  from a fixed element as it is shown), and the reader focused.
   *  @param {string} paper */
  papered(paper) {
    this.tone = paper;
    this.style.setProperty('--paper', paper);
    if (!this.hasAttribute('papered')) {
      this.setAttribute('papered', '');
      if (this.hasAttribute('open')) this.frame.focus();
    }
    this.tint();
  }

  /** While the book fills the window, the page's edges in its paper: its theme-color (what
   *  most browsers colour their bars from), its background, and for Safari on an iPhone a
   *  strip at each edge. Safari takes a bar's colour from the fixed box it finds 4 px inside
   *  the edge, whatever its opacity from a tenth up (WebKit `fixedContainerEdges`), but once
   *  only from one the window's size, as the frame is; and it looks again as a fixed box
   *  comes or goes: so each paper has new strips, and none are left once the book is back in
   *  its box, or their colour would stay. After a phone is turned on its side and back it has
   *  the page's own colour in the bar, and new strips of the paper it had before leave it
   *  there (seen on iOS 27): only another colour is taken, so `onTurn` gives it one no eye
   *  tells apart, then the paper itself.
   *  @param {string} paper */
  tint(paper = this.tone) {
    if (!this.tinted || !paper) return;
    this.style.setProperty('--paper', paper);
    for (const [m] of this.tinted.metas) m.content = paper;
    document.documentElement.style.backgroundColor = paper;
    this.edged(['top', 'foot']);
  }
  /** @param {string[]} sides */
  edged(sides) {
    for (const strip of this.strips) strip.remove();
    this.strips = sides.map(side => {
      const strip = document.createElement('div');
      strip.className = `edge ${side}`;
      this.frame.after(strip);
      return strip;
    });
  }

  /** The reader and the page told where the book is now. */
  told() {
    if (this.ready) this.send({ type: 'place', place: this.place });
    tell(this, 'place', { place: this.place });
  }

  /** The page's window filled with the frame, the page behind held still; and given back as
   *  it was.
   *  @param {boolean} on */
  fill(on) {
    this.toggleAttribute('full', on);
    const s = document.documentElement.style;
    if (on && this.held === undefined) {
      this.held = { overflow: s.overflow, x: scrollX, y: scrollY };
      s.overflow = 'hidden';
    } else if (!on && this.held !== undefined) {
      s.overflow = this.held.overflow;
      scrollTo(this.held.x, this.held.y);
      this.held = undefined;
    }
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
    for (const { reject } of this.asked.values()) reject(new Error('The book was opened again, or taken away.'));
    this.asked.clear();
  }

  /** @param {{ type: string, [k: string]: unknown }} command */
  send(command) {
    if (!this.ready) throw new Error('The book is not open yet: wait for typeset-ready.');
    // (ready: the reader's frame has said so, from its window)
    /** @type {Window} */ (this.frame.contentWindow).postMessage({ typeset: PROTOCOL, ...command }, reader.origin);
  }

  connectedCallback() {
    addEventListener('message', this.onMessage);
    this.load();
    // (a mouse's window has no bars that slide)
    if (matchMedia('(hover: none) and (pointer: coarse)').matches)
      import('./steady.js').then(s => s.steady(this)).catch(() => {});
  }
  disconnectedCallback() {
    removeEventListener('message', this.onMessage);
    this.unanswered();
    if (this.place === 'window') {
      this.closing = null;
      this.collapse(true);
    }
  }
  attributeChangedCallback() {
    if (this.isConnected) this.load();
  }

  load() {
    const src = this.getAttribute('src');
    if (!src) return;
    const p = new URLSearchParams();
    // (the book's address as the page sees it: the frame is elsewhere)
    p.set('src', new URL(src, document.baseURI).href);
    for (const [attr, key] of [
      ['chapters', 'ch'],
      ['end-href', 'end'],
      ['end-label', 'endl'],
      ...SETTING.map(k => [k, k]),
    ]) {
      const v = this.getAttribute(attr);
      if (v) p.set(key, attr === 'end-href' ? new URL(v, document.baseURI).href : v);
    }
    if (this.hasAttribute('remember')) p.set('rem', '1');
    const paper = this.getAttribute('paper');
    if (paper) {
      const hex = paper === 'page' ? behind(this) : painted(paper);
      if (hex) p.set('paper', hex);
    }
    if (this.hasAttribute('back')) {
      const b = this.getAttribute('back');
      p.set('back', b ? new URL(b, document.baseURI).href : 'history');
    }
    // (opened over the page, never in a box: the reader is laid out for the window at once)
    if (this.hasAttribute('open')) p.set('place', 'window');
    // (this page's origin: the reader talks to it alone)
    p.set('host', location.origin);
    this.frame.title = this.getAttribute('title') || 'A book';
    const url = `${reader.href}#${p.toString()}`;
    if (this.frame.src !== url) {
      this.ready = false;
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

  /** What came for the frame, where this page may look (a reader on its own site): anything
   *  but the reader (no such page, or the site's own, given for every address) would say
   *  nothing, so it is said here, and a page under a book opened over it is given back. */
  arrived() {
    if (reader.origin !== location.origin) return;
    if (this.frame.contentDocument?.querySelector('script[src*="assets/embed-"]')) return;
    const at = new URL('.', reader).pathname;
    const message = `There is no reader at ${at} on this site. Put it there with “npx typeset.js”, or say where it is with serveFrom().`;
    console.error('typeset.js: ' + message);
    tell(this, 'error', { message });
    this.collapse();
  }
}

/** The colour one step of blue from a #rrggbb; another as it is.
 *  @param {string} hex */
function beside(hex) {
  return /^#[0-9a-f]{6}$/i.test(hex) ? '#' + (parseInt(hex.slice(1), 16) ^ 1).toString(16).padStart(6, '0') : hex;
}

/** A colour as it is painted, as #rrggbb (any CSS colour; null for none or a transparent
 *  one).
 *  @param {string} colour
 *  @returns {string | null} */
function painted(colour) {
  // (a new canvas's 2d context: there is one)
  const c = /** @type {CanvasRenderingContext2D} */ (
    document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  );
  c.fillStyle = 'rgba(0, 0, 0, 0)';
  c.fillStyle = colour;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return a < 255 ? null : '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}
/** The colour behind an element: the nearest that is not transparent, else the page's own
 *  canvas (white unless the page says otherwise).
 *  @param {Element} el */
function behind(el) {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const hex = painted(getComputedStyle(e).backgroundColor);
    if (hex) return hex;
  }
  return painted(getComputedStyle(document.documentElement).backgroundColor) || '#ffffff';
}

/** An EPUB's cover, as an object URL, or null (cover.js, fetched when a cover is first shown);
 *  who asked for it lets it go.
 *  @param {string} src
 *  @returns {Promise<string | null>} */
const epubCover = src => import('./cover.js').then(c => c.epubCover(src)).catch(() => null);
/** @param {Promise<string | null> | undefined} cover */
const letGo = cover => void cover?.then(url => url && URL.revokeObjectURL(url));

/** A book on a shelf, as the list names it.
 *  @typedef {{ title?: string, author?: string, src: string, cover?: string }} Book */

/** A book's cover as a shelf or a <typeset-open> shows it: its picture, or its title on a
 *  plain board. */
const COVER = `.c { box-sizing: border-box; width: 100%; aspect-ratio: 2 / 3; border-radius: 4px; background: color-mix(in oklab, currentColor 7%, transparent) center / cover no-repeat; box-shadow: 0 1px 2px rgb(0 0 0 / .18); display: grid; place-items: center; padding: 14px; text-align: center; font-size: 1.05em; line-height: 1.25; font-family: Georgia, serif; text-wrap: balance; }`;

class TypesetLibrary extends Base {
  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
    /** @type {Book[]} */
    this.books = [];
    /** each EPUB's own cover, by its address: read once, when its tile comes into view
     *  @type {Map<string, Promise<string | null>>} */
    this.covers = new Map();
    /** @type {IntersectionObserver | undefined} */
    this.seen = undefined;
  }

  async connectedCallback() {
    const src = this.getAttribute('src');
    if (!src) return;
    /** @type {Book[] | { books?: Book[] }} */
    let books = [];
    try {
      books = await (await fetch(new URL(src, document.baseURI))).json();
    } catch {
      this.root.textContent = 'The list of books could not be read.';
      return;
    }
    this.books = Array.isArray(books) ? books : (books.books ?? []);
    this.shelf();
  }
  disconnectedCallback() {
    this.covers.forEach(letGo);
    this.covers.clear();
  }

  /** the <typeset-book> open in it
   *  @returns {TypesetBook | null} */
  get book() {
    return this.root.querySelector('typeset-book');
  }

  shelf() {
    const r = this.root;
    // an EPUB's own cover, read when its tile comes into view (once per book)
    this.seen?.disconnect();
    const seen = (this.seen = new IntersectionObserver(
      es => {
        for (const { isIntersecting, target } of es) {
          if (!isIntersecting) continue;
          seen.unobserve(target);
          // (a tile is observed with its book: below)
          const c = /** @type {HTMLElement & { book: Book }} */ (target);
          const src = new URL(c.book.src, document.baseURI).href;
          if (!this.covers.has(src)) this.covers.set(src, epubCover(src));
          void this.covers.get(src)?.then(u => {
            if (u) {
              c.style.backgroundImage = `url("${u}")`;
              c.textContent = '';
              c.classList.add('own');
            }
          });
        }
      },
      { rootMargin: '200px' },
    ));
    r.innerHTML = `<style>
      :host { display: block; font: inherit; color: inherit; }
      .shelf { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 28px 20px; padding: 0; margin: 0; list-style: none; }
      button { all: unset; box-sizing: border-box; width: 100%; cursor: pointer; display: grid; gap: 8px; align-content: start; }
      button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; border-radius: 4px; }
      ${COVER}
      .t { font-weight: 600; line-height: 1.3; }
      .a { opacity: .7; font-size: .9em; }
    </style><ul class="shelf"></ul>`;
    const ul = /** @type {HTMLUListElement} */ (r.querySelector('.shelf'));
    for (const b of this.books) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      const c = document.createElement('span');
      c.className = 'c';
      if (b.cover) c.style.backgroundImage = `url("${new URL(b.cover, document.baseURI).href.replace(/"/g, '%22')}")`;
      else {
        c.textContent = b.title ?? '';
        if (/\.epub([?#]|$)/i.test(b.src ?? '')) seen.observe(Object.assign(c, { book: b }));
      }
      const t = Object.assign(document.createElement('span'), { className: 't', textContent: b.title ?? '' });
      const a = Object.assign(document.createElement('span'), { className: 'a', textContent: b.author ?? '' });
      btn.append(c, t, a);
      btn.onclick = () => this.open(b);
      li.append(btn);
      ul.append(li);
    }
  }

  /** @param {Book} b */
  open(b) {
    const r = this.root;
    r.innerHTML = `<style>
      :host { display: block; }
      .back { all: unset; cursor: pointer; display: inline-block; margin: 0 0 12px; font: inherit; text-decoration: underline; text-underline-offset: .2em; }
      .back:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    </style><button class="back">← All books</button>`;
    const book = document.createElement('typeset-book');
    book.setAttribute('src', new URL(b.src, document.baseURI).href);
    book.setAttribute('title', b.title ?? 'A book');
    for (const k of ['remember', ...SETTING])
      if (this.hasAttribute(k)) book.setAttribute(k, this.getAttribute(k) || '');
    r.append(book);
    /** @type {HTMLButtonElement} */ (r.querySelector('.back')).onclick = () => this.shelf();
  }
}

/** A book opened over the whole window, from `attrs` as <typeset-book> takes them (named as
 *  written or in camelCase: `endHref`): a book expanded at once, its box nowhere, so that
 *  closing it (the reader's × Close, Escape, the browser's Back) takes it away, the page as
 *  it was, the focus where it was. Returns the <typeset-book> and how to close it.
 *  @param {Record<string, unknown>} [attrs]
 *  @param {() => void} [onclose]
 *  @returns {{ book: TypesetBook, close: () => void }} */
export function open(attrs = {}, onclose) {
  const book = /** @type {TypesetBook} */ (document.createElement('typeset-book'));
  for (const [k, v] of Object.entries(attrs))
    if (v != null && v !== false)
      book.setAttribute(
        k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()),
        v === true ? '' : String(v),
      );
  book.setAttribute('open', '');
  const focus = /** @type {HTMLElement | null} */ (document.activeElement);
  document.body.append(book);
  book.closing = () => {
    book.closing = null;
    book.remove();
    focus?.focus?.({ preventScroll: true });
    onclose?.();
  };
  book.expand();
  return { book, close: () => book.collapse() };
}

class TypesetOpen extends Base {
  constructor() {
    super();
    /** the book while it is open, and how to close it
     *  @type {{ book: TypesetBook, close: () => void } | null} */
    this.opened = null;
    /** its EPUB's own cover
     *  @type {Promise<string | null> | undefined} */
    this.cover = undefined;
    this.root = this.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>
      :host { display: inline-block; }
      .cover { all: unset; box-sizing: border-box; display: block; width: 160px; cursor: pointer; }
      .cover:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; border-radius: 4px; }
      .cover[hidden] { display: none; }
      ${COVER}
    </style><slot></slot><button class="cover" part="cover"><span class="c"></span></button>`;
    // (not the slot's own fallback: the white space of a tag closed on the next line fills it)
    const slot = /** @type {HTMLSlotElement} */ (this.root.querySelector('slot')),
      cover = /** @type {HTMLButtonElement} */ (this.root.querySelector('.cover'));
    slot.onslotchange = () => {
      cover.hidden = slot.assignedNodes().some(n => n instanceof Element || n.textContent?.trim());
    };
    this.addEventListener('click', e => {
      // (a link opens the book in place of going where it leads, unless asked for a tab or a
      // window of its own)
      if (/** @type {Element} */ (e.target).closest('a[href]')) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || !this.getAttribute('src')) return;
        e.preventDefault();
      }
      this.open();
    });
    // (what it holds that cannot take the keyboard, a picture alone: the element takes it)
    this.addEventListener('keydown', e => {
      if (e.target === this && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        this.open();
      }
    });
  }

  get book() {
    return this.opened?.book ?? null;
  }

  connectedCallback() {
    const title = this.getAttribute('title'),
      src = this.getAttribute('src');
    const cover = /** @type {HTMLButtonElement} */ (this.root.querySelector('.cover')),
      c = /** @type {HTMLElement} */ (this.root.querySelector('.c'));
    cover.setAttribute('aria-label', title ? `Read ${title}` : 'Read the book');
    c.textContent = title ?? '';
    const own = this.getAttribute('cover');
    if (own) c.style.backgroundImage = `url("${new URL(own, document.baseURI).href.replace(/"/g, '%22')}")`;
    else if (src && /\.epub([?#]|$)/i.test(src)) {
      const read = (this.cover = epubCover(new URL(src, document.baseURI).href));
      void read.then(u => {
        if (!u || this.cover !== read) return;
        c.style.backgroundImage = `url("${u}")`;
        c.textContent = '';
      });
    }
    if (this.children.length && !this.querySelector('button, a[href], input, [tabindex]')) {
      this.tabIndex = 0;
      this.setAttribute('role', 'button');
      if (!this.hasAttribute('aria-label')) this.setAttribute('aria-label', title ? `Read ${title}` : 'Read the book');
    }
  }

  disconnectedCallback() {
    letGo(this.cover);
    this.cover = undefined;
  }

  open() {
    if (this.opened || !this.getAttribute('src')) return;
    /** @type {Record<string, string | true>} */
    const attrs = {};
    for (const k of [...BOOK, 'title']) if (this.hasAttribute(k)) attrs[k] = this.getAttribute(k) || true;
    // (its src is not empty: above)
    attrs.src = new URL(/** @type {string} */ (attrs.src), document.baseURI).href;
    this.opened = open(attrs, () => {
      this.opened = null;
      tell(this, 'close');
    });
    tell(this, 'open', { book: this.opened.book });
  }
}

// (once the script importing this has run: a serveFrom of its comes before any frame)
queueMicrotask(() => {
  if (!inBrowser) return;
  if (!customElements.get('typeset-book')) customElements.define('typeset-book', TypesetBook);
  if (!customElements.get('typeset-open')) customElements.define('typeset-open', TypesetOpen);
  if (!customElements.get('typeset-library')) customElements.define('typeset-library', TypesetLibrary);
});
