// open() and <typeset-open>, which open a book over the whole window.
import { BOOK, passOn, SET, TypesetBook } from './book.js';
import { COVER, epubCover, isEpub, letGo, pictureOf } from './covers.js';
import { Base, define, tell } from './page.js';

/** Opens a book over the whole window. `attrs` are the attributes of <typeset-book>, as written or
 *  in camelCase (`endHref`). `src` can also be a file, with `name` as its name. When the book is
 *  closed, its element is removed and the focus returns to where it was. Returns the element and a
 *  function that closes the book.
 *  @param {Record<string, unknown>} [attrs]
 *  @param {() => void} [onclose]
 *  @returns {{ book: TypesetBook, close: () => void }} */
export function open({ name, ...attrs } = {}, onclose) {
  // The elements are defined in a microtask (typeset.js), so a script may call this before that.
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
  document.body.append(book);
  /** @type {HTMLElement | null} */
  let focus = null;
  book.closing = () => {
    book.closing = null;
    book.remove();
    focus?.focus?.({ preventScroll: true });
    onclose?.();
  };
  book.expand();
  // expand() has closed any other book that filled the window, which returned the focus.
  focus = /** @type {HTMLElement | null} */ (document.activeElement);
  return { book, close: () => book.collapse() };
}

export class TypesetOpen extends Base {
  static observedAttributes = [...SET, 'src', 'title', 'cover'];

  constructor() {
    super();
    /** The result of `open` while the book is open.
     *  @type {{ book: TypesetBook, close: () => void } | null} */
    this.opened = null;
    /** The cover read from the EPUB file.
     *  @type {Promise<string | null> | undefined} */
    this.cover = undefined;
    /** The aria-label set by `show`. One set by the page is not replaced. */
    this.label = '';
    /** An attribute has changed, and `show` is queued as a microtask. */
    this.due = false;
    this.root = this.attachShadow({ mode: 'open' });
    this.root.innerHTML = `<style>
      :host { display: inline-block; }
      .cover { all: unset; box-sizing: border-box; display: block; width: 160px; cursor: pointer; }
      .cover:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; border-radius: 4px; }
      .cover[hidden] { display: none; }
      ${COVER}
    </style><slot></slot><button class="cover" part="cover"><span class="c"></span></button>`;
    // The cover is not the slot's fallback content, because white space between the tags would
    // replace it.
    const slot = /** @type {HTMLSlotElement} */ (this.root.querySelector('slot')),
      cover = /** @type {HTMLButtonElement} */ (this.root.querySelector('.cover'));
    slot.onslotchange = () => {
      cover.hidden = slot.assignedNodes().some(n => n instanceof Element || n.textContent?.trim());
    };
    this.addEventListener('click', e => {
      // A link inside the element opens the book, unless it is opened in a new tab or window.
      if (/** @type {Element} */ (e.target).closest('a[href]')) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || !this.getAttribute('src')) return;
        e.preventDefault();
      }
      this.open();
    });
    // If the content cannot be focused, as a picture, the element itself is (`show`).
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
    this.show();
  }

  /** Shows the cover, and sets the label, from the attributes. */
  show() {
    this.due = false;
    const title = this.getAttribute('title'),
      src = this.getAttribute('src'),
      label = title ? `Read ${title}` : 'Read the book';
    this.letGo();
    const cover = /** @type {HTMLButtonElement} */ (this.root.querySelector('.cover')),
      c = /** @type {HTMLElement} */ (this.root.querySelector('.c'));
    cover.setAttribute('aria-label', label);
    c.textContent = title ?? '';
    const own = this.getAttribute('cover');
    c.style.backgroundImage = own ? pictureOf(own) : '';
    if (own) c.textContent = '';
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
      if ((this.getAttribute('aria-label') ?? '') === this.label) this.setAttribute('aria-label', (this.label = label));
    }
  }

  /** @param {string} name
   *  @param {string | null} _was
   *  @param {string | null} value */
  attributeChangedCallback(name, _was, value) {
    if (SET.includes(name)) return passOn(this.book, name, value);
    if (!this.isConnected || this.due) return;
    this.due = true;
    queueMicrotask(() => this.due && this.isConnected && this.show());
  }

  disconnectedCallback() {
    this.letGo();
  }
  /** Frees the cover read from the EPUB file. */
  letGo() {
    letGo(this.cover);
    this.cover = undefined;
  }

  open() {
    if (this.opened || !this.getAttribute('src')) return;
    /** @type {Record<string, string | true>} */
    const attrs = {};
    for (const k of [...BOOK, 'title']) if (this.hasAttribute(k)) attrs[k] = this.getAttribute(k) || true;
    // `src` is not empty: it is checked above.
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
