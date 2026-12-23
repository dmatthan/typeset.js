/** How wide the browser draws words in letters none of the reader's faces has (Hebrew,
 *  Arabic, Thai): it sets them in a face of the device's own, which only it can measure. The
 *  engine asks for a word once at each size and style (crates/press/src/shape.rs), so that
 *  letters that join or stack are measured as they are drawn. In the worker, on a canvas;
 *  where a worker has none (Safari before 16.4) the answer is NaN, and the engine guesses. */
const canvas = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
let font = '';

export const ruler = {
  width(text: string, px: number, wght: number, italic: boolean, sans: boolean): number {
    if (!canvas) return NaN;
    const now = `${italic ? 'italic ' : ''}${Math.round(wght)} ${px}px ${sans ? 'sans-serif' : 'serif'}`;
    if (now !== font) canvas.font = font = now;
    return canvas.measureText(text).width;
  },
};
