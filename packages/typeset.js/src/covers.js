// Shared code for the covers in <typeset-library> and <typeset-open>: an image, or the title on a
// plain background.

/** The cover of an EPUB as an object URL, or null. cover.js is loaded at the first call. The caller
 *  frees the URL with `letGo`.
 *  @param {string} src
 *  @returns {Promise<string | null>} */
export const epubCover = src => import('./cover.js').then(c => c.epubCover(src)).catch(() => null);
/** Frees the object URL of a cover.
 *  @param {Promise<string | null> | undefined} cover */
export const letGo = cover => void cover?.then(url => url && URL.revokeObjectURL(url));

/** Whether a URL ends in .epub.
 *  @param {string | null | undefined} src */
export const isEpub = src => /\.epub([?#]|$)/i.test(src ?? '');

/** The value of `background-image` for a cover's URL.
 *  @param {string} cover */
export const pictureOf = cover => `url("${new URL(cover, document.baseURI).href.replace(/"/g, '%22')}")`;

export const COVER = `.c { box-sizing: border-box; width: 100%; aspect-ratio: 2 / 3; border-radius: 4px; background: color-mix(in oklab, currentColor 7%, transparent) center / cover no-repeat; box-shadow: 0 1px 2px rgb(0 0 0 / .18); display: grid; place-items: center; padding: 14px; text-align: center; font-size: 1.05em; line-height: 1.25; font-family: Georgia, serif; text-wrap: balance; }`;
