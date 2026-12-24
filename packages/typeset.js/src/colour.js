// Converts CSS colours to #rrggbb and finds the background colour behind an element.

/** A #rrggbb colour with its blue changed by one step. Any other value is returned unchanged.
 *  @param {string} hex */
export function beside(hex) {
  return /^#[0-9a-f]{6}$/i.test(hex) ? '#' + (parseInt(hex.slice(1), 16) ^ 1).toString(16).padStart(6, '0') : hex;
}

/** Any CSS colour as #rrggbb. Null if it is not a colour, or not opaque.
 *  @param {string} colour
 *  @returns {string | null} */
export function painted(colour) {
  // A new canvas always returns a 2d context.
  const c = /** @type {CanvasRenderingContext2D} */ (
    document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  );
  c.fillStyle = 'rgba(0, 0, 0, 0)';
  c.fillStyle = colour;
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return a < 255 ? null : '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}
/** The background colour behind an element: that of the nearest ancestor with an opaque one, or
 *  white.
 *  @param {Element} el */
export function behind(el) {
  for (let e = el.parentElement; e; e = e.parentElement) {
    const hex = painted(getComputedStyle(e).backgroundColor);
    if (hex) return hex;
  }
  return painted(getComputedStyle(document.documentElement).backgroundColor) || '#ffffff';
}
