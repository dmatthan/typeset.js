/** Measures words in letters that no bundled font has (Hebrew, Arabic, Thai). The browser draws
 *  them in a font of the device, whose widths only the browser can measure. The engine calls this
 *  once for each word at each size and style (crates/press/src/shape.rs). Whole words are measured
 *  because their letters can join or stack. It runs in the worker, on a canvas. Safari before 16.4
 *  has no canvas in a worker: the result is NaN, and the engine estimates the width. */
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
