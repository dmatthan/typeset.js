// The page a book is on, as every element here needs it: whether there is one, where the reader's
// folder is served, and how an element tells of what happens in it.

// (imported on a server too, where a framework renders the page first: nothing is shown or
// defined there, and the browser's own import does both)
export const inBrowser = 'HTMLElement' in globalThis;
export const Base = inBrowser ? HTMLElement : /** @type {typeof HTMLElement} */ (class {});

/** An element known to the browser by its name, once.
 *  @param {string} name
 *  @param {CustomElementConstructor} element */
export function define(name, element) {
  if (inBrowser && !customElements.get(name)) customElements.define(name, element);
}

/** An element tells its page: `composed`, so that a book opened inside another element (a shelf)
 *  is heard outside it. False if the page cancelled it.
 *  @param {HTMLElement} el
 *  @param {string} type
 *  @param {object} [detail]
 *  @param {boolean} [cancelable] */
export const tell = (el, type, detail = {}, cancelable = false) =>
  el.dispatchEvent(new CustomEvent('typeset-' + type, { detail, bubbles: true, composed: true, cancelable }));

// (named apart: a bundler takes `new URL('…', import.meta.url)` with a literal for a file of
// its own to copy, and the reader is not one)
const EMBED = 'embed.html';
/** The reader's own page. */
export let reader = new URL(EMBED, import.meta.url);
/** Where the reader's folder is served, when not beside this script.
 *  @param {string} path */
export function serveFrom(path) {
  if (!inBrowser) return;
  reader = new URL(EMBED, new URL(path.replace(/\/?$/, '/'), location.href));
}
