// Shared by the elements: the base class, their definition, their events, and the URL of the
// reader.

// False on a server, where a framework may import the package to render the page. The elements are
// then defined by the import in the browser.
export const inBrowser = 'HTMLElement' in globalThis;
export const Base = inBrowser ? HTMLElement : /** @type {typeof HTMLElement} */ (class {});

/** Defines a custom element, unless its name is already defined.
 *  @param {string} name
 *  @param {CustomElementConstructor} element */
export function define(name, element) {
  if (inBrowser && !customElements.get(name)) customElements.define(name, element);
}

/** Dispatches an event named `typeset-` and `type`. It is `composed`, so that the events of a book
 *  in <typeset-library> leave its shadow root. Returns false if a listener called
 *  preventDefault().
 *  @param {HTMLElement} el
 *  @param {string} type
 *  @param {object} [detail]
 *  @param {boolean} [cancelable] */
export const tell = (el, type, detail = {}, cancelable = false) =>
  el.dispatchEvent(new CustomEvent('typeset-' + type, { detail, bubbles: true, composed: true, cancelable }));

// Not written as a literal in `new URL()` below, because a bundler would copy the file.
const EMBED = 'embed.html';
/** The URL of the reader's page, which the frame loads. */
export let reader = new URL(EMBED, import.meta.url);
/** Sets the path of the reader's folder. The default is the folder of this script.
 *  @param {string} path */
export function serveFrom(path) {
  if (!inBrowser) return;
  reader = new URL(EMBED, new URL(path.replace(/\/?$/, '/'), location.href));
}
