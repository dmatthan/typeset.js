// The page while a book fills its window: held still behind the book, with a step in its history
// that the browser's Back takes back, and its edges, which a browser colours its bars from, in
// the reader's paper.
import { beside } from './colour.js';

/** While a closed book's step back is on its way (the browser takes it later, and says so by
 *  popstate): the books opened meanwhile, which would hear it as their own Back; each has
 *  its step once that one is taken.
 *  @type {Set<Over> | null} */
let leaving = null;
/** The book that fills the window, if one does: one at a time.
 *  @type {Over | null} */
let filling = null;

/** Takes back the step of a book that was removed from the page while it filled the window. Not
 *  if the page has added a step since, as a router may that removed the book. */
export function takeStepBack() {
  setTimeout(() => {
    if (!leaving && !filling && history.state?.typeset === 'place') leave();
  });
}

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
  /** @param {HTMLElement} book the element, which takes the paper as `--paper`
   *  @param {(byHistory: boolean) => void} close puts the book back in its box, for the browser's
   *    Back (`byHistory`) or for another book that takes the window */
  constructor(book, close) {
    this.book = book;
    this.close = close;
    this.on = false;
    /** the reader's paper, as it last said it */
    this.paper = '';
    /** the page's theme-colors and background, as they were
     *  @type {{ metas: [HTMLMetaElement, string | null][], root: string }} */
    this.colours = { metas: [], root: '' };
    /** the page's overflow and scroll, as they were */
    this.held = { overflow: '', x: 0, y: 0 };
    /** the strips at the window's edges (`tint`)
     *  @type {HTMLElement[]} */
    this.strips = [];
    this.onPop = () => close(true);
    // the window at another size (a phone turned): its edges tinted anew once it has settled,
    // by way of a colour a shade off (`tint`)
    this.turning = 0;
    this.onTurn = () => {
      clearTimeout(this.turning);
      this.turning = setTimeout(() => {
        this.tint(beside(this.paper));
        this.turning = setTimeout(() => this.tint(), 300);
      }, 400);
    };
  }

  /** The book fills the window from now on. */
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

  /** The step in the page's history that the browser's Back takes back. */
  step() {
    history.pushState({ typeset: 'place' }, '');
    addEventListener('popstate', this.onPop);
  }

  /** The page as it was. Its step in the history is taken back too, unless that is how the book
   *  was closed (`byHistory`).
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
    // (closed before it had its step: none to take back)
    if (leaving) leaving.delete(this);
    else if (!byHistory && history.state?.typeset === 'place') leave();
  }

  /** While the book fills the window, the page's edges take its paper: the page's theme-color
   *  (most browsers colour their bars from it), its background, and, for Safari on an iPhone, a
   *  strip at the top and the foot.
   *
   *  Safari colours a bar from the fixed box it finds 4 px inside that edge (WebKit's
   *  `fixedContainerEdges`), and looks again when a fixed box comes or goes; from one the window's
   *  size, as the frame is, it takes a colour only once. So each paper has new strips, and they go
   *  with the book, or their colour would stay.
   *
   *  A phone turned on its side and back has the page's own colour in its bar, and strips of the
   *  same paper as before do not change it (Safari on iOS 27). `onTurn` therefore gives the paper
   *  in a shade no eye tells apart, then the paper itself.
   *  @param {string} paper */
  tint(paper = this.paper) {
    if (!this.on || !paper) return;
    this.book.style.setProperty('--paper', paper);
    for (const [m] of this.colours.metas) m.content = paper;
    document.documentElement.style.backgroundColor = paper;
    this.edged(['top', 'foot']);
  }
  /** @param {string[]} sides */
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
