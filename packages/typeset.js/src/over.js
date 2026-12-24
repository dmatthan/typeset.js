// Changes the page while a book fills the window. Scrolling is turned off, an entry is added to the
// history so that the browser's Back closes the book, and the page gets the reader's paper as its
// colour, because browsers take the colour of their bars from it.
import { beside } from './colour.js';

/** The books opened while the `history.back()` of a closed book is pending, or null if none is.
 *  Each adds its own history entry after that popstate event, because it would otherwise take the
 *  event for the user's Back.
 *  @type {Set<Over> | null} */
let leaving = null;
/** The book that fills the window, or null.
 *  @type {Over | null} */
let filling = null;

/** Removes the history entry of a book whose element was removed while it filled the window. If the
 *  page has added an entry since, as a router does that changes the view, nothing is removed. */
export function takeStepBack() {
  setTimeout(() => {
    if (!leaving && !filling && history.state?.typeset === 'place') leave();
  });
}

/** Goes back over a book's history entry. */
function leave() {
  /** @type {Set<Over>} */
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

export class Over {
  /** @param {HTMLElement} book the element, on which `--paper` is set
   *  @param {(byHistory: boolean) => void} close returns the book to its box. It is called for the
   *    browser's Back (`byHistory`), and when another book is to fill the window */
  constructor(book, close) {
    this.book = book;
    this.close = close;
    this.on = false;
    /** The colour of the reader's paper. */
    this.paper = '';
    /** The page's own theme-color elements and background.
     *  @type {{ metas: [HTMLMetaElement, string | null][], root: string }} */
    this.colours = { metas: [], root: '' };
    /** The page's own overflow and scroll position. */
    this.held = { overflow: '', x: 0, y: 0 };
    /** The strips at the edges of the window (`tint`).
     *  @type {HTMLElement[]} */
    this.strips = [];
    this.onPop = () => close(true);
    // After a phone is turned, the edges are coloured again once the size is final. See `tint` for
    // the colour in between.
    this.turning = 0;
    this.onTurn = () => {
      clearTimeout(this.turning);
      this.turning = setTimeout(() => {
        this.tint(beside(this.paper));
        this.turning = setTimeout(() => this.tint(), 300);
      }, 400);
    };
  }

  /** Changes the page for a book that fills the window. */
  begin() {
    filling?.close(false);
    filling = this;
    this.on = true;
    const root = document.documentElement.style;
    this.held = { overflow: root.overflow, x: scrollX, y: scrollY };
    root.overflow = 'hidden';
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
    this.colours = { metas, root: root.backgroundColor };
    this.tint();
    addEventListener('resize', this.onTurn);
    if (leaving) leaving.add(this);
    else this.step();
  }

  /** Adds the history entry that the browser's Back removes. */
  step() {
    history.pushState({ typeset: 'place' }, '');
    addEventListener('popstate', this.onPop);
  }

  /** Restores the page, and removes the history entry unless the browser's Back has (`byHistory`).
   *  @param {boolean} byHistory */
  end(byHistory) {
    this.on = false;
    if (filling === this) filling = null;
    removeEventListener('popstate', this.onPop);
    removeEventListener('resize', this.onTurn);
    clearTimeout(this.turning);
    const root = document.documentElement.style;
    root.overflow = this.held.overflow;
    scrollTo(this.held.x, this.held.y);
    for (const [m, c] of this.colours.metas) {
      if (c === null) m.remove();
      else m.content = c;
    }
    root.backgroundColor = this.colours.root;
    this.edged([]);
    // A book in `leaving` has no history entry yet.
    if (leaving) leaving.delete(this);
    else if (!byHistory && history.state?.typeset === 'place') leave();
  }

  /** Colours the edges of the page with the reader's paper: theme-color, from which most browsers
   *  colour their bars, the page's background, and two strips for Safari on the iPhone.
   *
   *  Safari takes the colour of a bar from the fixed element that it finds 4 px inside that edge
   *  (WebKit's `fixedContainerEdges`). It looks again when a fixed element is added or removed.
   *  From an element of the window's size, such as the frame, it takes the colour only once. The
   *  strips are therefore replaced for each paper, and removed with the book.
   *
   *  After a phone is turned to its side and back, Safari on iOS 27 shows the page's own colour,
   *  and ignores new strips that have the same colour as the last ones. `onTurn` therefore first
   *  sets a colour that differs by one step of blue (`beside`), and then the paper.
   *  @param {string} paper */
  tint(paper = this.paper) {
    if (!this.on || !paper) return;
    this.book.style.setProperty('--paper', paper);
    for (const [m] of this.colours.metas) m.content = paper;
    document.documentElement.style.backgroundColor = paper;
    this.edged(['top', 'foot']);
  }
  /** Replaces the strips. An empty list removes them.
   *  @param {string[]} sides */
  edged(sides) {
    for (const strip of this.strips) strip.remove();
    this.strips = sides.map(side => {
      const strip = document.createElement('div');
      strip.className = `edge ${side}`;
      this.book.shadowRoot?.querySelector('.holder')?.append(strip);
      return strip;
    });
  }
}
