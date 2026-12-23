// A book opened over the page: open(), and <typeset-open>, whose press opens one.
import { BOOK, passOn, SET, TypesetBook } from './book.js';
import { COVER, epubCover, isEpub, letGo, pictureOf } from './covers.js';
import { Base, define, tell } from './page.js';

/** A book opened over the whole window, from `attrs` as <typeset-book> takes them (named as
 *  written or in camelCase: `endHref`; `src`, a file too, which `name` names): a book expanded at
 *  once, its box nowhere, so that closing it (the reader's × Close, Escape, the browser's Back)
 *  takes it away, the page as it was, the focus where it was. Returns the <typeset-book> and how to
 *  close it.
 *  @param {Record<string, unknown>} [attrs]
 *  @param {() => void} [onclose]
 *  @returns {{ book: TypesetBook, close: () => void }} */
export function open({ name, ...attrs } = {}, onclose) {
  // (in a script's first lines, before the elements are defined)
  define('typeset-book', TypesetBook);
  const book = /** @type {TypesetBook} */ (document.createElement('typeset-book'));
  for (const [k, v] of Object.entries(attrs))
    if (k === 'src' && v && typeof v === 'object') book.load(/** @type {Blob} */ (v), /** @type {string} */ (name));
    else if (v != null && v !== false)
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

export class TypesetOpen extends Base {
  static observedAttributes = SET;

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
    if (own) c.style.backgroundImage = pictureOf(own);
    else if (src && isEpub(src)) {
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

  /** @param {string} name
   *  @param {string | null} _was
   *  @param {string | null} value */
  attributeChangedCallback(name, _was, value) {
    passOn(this.book, name, value);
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
  close() {
    this.opened?.close();
  }
}
