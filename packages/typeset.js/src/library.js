// <typeset-library>: a shelf of books from a list, each opened in its place.
import { passOn, SET, SHELF } from './book.js';
import { COVER, epubCover, isEpub, letGo, pictureOf } from './covers.js';
import { Base, tell } from './page.js';

/** @import { TypesetBook } from './book.js' */

/** A book on a shelf, as the list names it.
 *  @typedef {{ title?: string, author?: string, src: string, cover?: string }} Book */

export class TypesetLibrary extends Base {
  static observedAttributes = [...SET, 'src'];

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

  connectedCallback() {
    void this.read();
  }
  disconnectedCallback() {
    this.seen?.disconnect();
    this.covers.forEach(letGo);
    this.covers.clear();
  }

  /** Reads the list at `src` and shows it. */
  async read() {
    const src = this.getAttribute('src');
    if (!src) return;
    const shown = () => this.isConnected && this.getAttribute('src') === src;
    try {
      const answer = await fetch(new URL(src, document.baseURI));
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      /** @type {Book[] | { books?: Book[] }} */
      const books = await answer.json();
      if (!shown()) return;
      this.books = Array.isArray(books) ? books : (books.books ?? []);
      this.shelf();
    } catch (e) {
      if (!shown()) return;
      const message = `The list of books at ${src} could not be read (${/** @type {Error} */ (e).message}).`;
      this.root.textContent = 'The list of books could not be read.';
      console.error('typeset.js: ' + message);
      tell(this, 'error', { message });
    }
  }

  /** @param {string} name
   *  @param {string | null} _was
   *  @param {string | null} value */
  attributeChangedCallback(name, _was, value) {
    if (name !== 'src') passOn(this.book, name, value);
    else if (this.isConnected) void this.read();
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
      if (b.cover) c.style.backgroundImage = pictureOf(b.cover);
      else {
        c.textContent = b.title ?? '';
        if (isEpub(b.src)) seen.observe(Object.assign(c, { book: b }));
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
    for (const k of SHELF) if (this.hasAttribute(k)) book.setAttribute(k, this.getAttribute(k) || '');
    r.append(book);
    /** @type {HTMLButtonElement} */ (r.querySelector('.back')).onclick = () => this.shelf();
  }
}
