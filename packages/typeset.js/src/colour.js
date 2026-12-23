// Colours, as the elements measure them on the page.

/** The colour one step of blue from a #rrggbb; another as it is.
 *  @param {string} hex */
export function beside(hex) {
  return /^#[0-9a-f]{6}$/i.test(hex) ? '#' + (parseInt(hex.slice(1), 16) ^ 1).toString(16).padStart(6, '0') : hex;
}

/** A colour as it is painted, as #rrggbb (any CSS colour; null for none or a transparent
 *  one).
 *  @param {string} colour
 *  @returns {string | null} */
export function painted(colour) {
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
export function behind(el) {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const hex = painted(getComputedStyle(e).backgroundColor);
    if (hex) return hex;
  }
  return painted(getComputedStyle(document.documentElement).backgroundColor) || '#ffffff';
}
