/** Computes the geometry of the page from the size of the window and the theme: the columns, their
 *  width, rows and margins. */
import { embedOpts } from '../core/embed';
import { settings, sizeOf, type Layout } from './settings.svelte';
import { ui } from '../state.svelte';

/** The height of the reader's bar, which is over the track. */
export const BAR = 52;

/** The geometry for one size of the stage, in px. */
export interface Metrics {
  W: number;
  H: number;
  phone: boolean;
  /** The type size (`sizeOf`). It does not depend on the typeface. */
  fs: number;
  lh: number;
  G: number;
  P: number;
  /** The number of columns in view. `focusW` is their total width, and `x0` their left edge. */
  N: number;
  focusW: number;
  x0: number;
  /** Whether there are fewer columns than the user chose, because the window is too narrow. */
  reduced: boolean;
  colW: number;
  colH: number;
  rows: number;
  y0: number;
  cx: number;
  headRows: number;
  /** The height of the area under the text, above the safe area, where the progress is shown
   *  (Progress.svelte). It never has text in it. */
  foot: number;
  /** What is added to the height of the areas above and below the text, so that the controls in the
   *  corners are as far from the top and bottom edges as from the sides. 0 without an interface. */
  pad: number;
  /** Whether the first column in view is the right one (`BookData.rtl`). Positions count columns in
   *  the same order either way. Only their place on the page (`across`) and the direction of input
   *  (input.ts) are mirrored. */
  rtl: boolean;
}

/** The width of `n` columns in px, negative in a book that turns from right to left. */
export const across = (M: Metrics, n: number) => (M.rtl ? -n : n) * M.P;
/** The left edge of column `i` of those in view. */
export const slot = (M: Metrics, i: number) => (M.rtl ? M.x0 + (M.N - 1) * M.P : M.x0) + across(M, i);

interface Across {
  N: number;
  colW: number;
  G: number;
}

/** The parts of a theme that the geometry depends on. */
export interface Look {
  /** The theme's own size (`Theme.size`). */
  size: number;
  lineSpacing: number;
  /** The user's steps for the margins, −10 to +10 (`spread`). */
  margins: number;
}

/** The width in px over which the curtains (reader.css) fade in, starting mid-gutter. */
export const FADE = 10;
/** The most that hanging punctuation (hang.rs) extends past its column, in em, in any bundled
 *  typeface. The widest are the quotation marks of Fraunces Italic. */
const HANG = 0.28;
/** The number of columns, their width and the gutter for a window of width `W`. The columns fill
 *  the window like the pages of a book.
 *  - A page's margins are a tenth of its width, as Apple Books sets them on a phone.
 *  - Each of the user's steps (`q`, −10 to +10) adds or removes 8% of that. The least is 30% of it.
 *  - A line is at most 32 em wide, some 65 characters. A wider window gets wider margins, not
 *    longer lines, and a step then changes the line by what it would have changed the margins.
 *  During a turn, the other columns are hidden by paper at the sides (the curtains). So half of a
 *  gutter must have room for the fade, for the punctuation that hangs into it, and for 2 px more,
 *  because a glyph that begins where the fade ends shows a pixel. On a phone it has no more. */
function spread(W: number, fs: number, phone: boolean, q: number, layout: Layout): Across {
  const G = phone ? 2 * (FADE + Math.ceil(fs * HANG) + 2) : Math.round(Math.min(84, Math.max(40, fs * 2.6, W * 0.035)));
  const comfortable = Math.round(fs * 25),
    minMeasure = Math.round(fs * 21),
    cap = Math.round(fs * 32);
  // The margin and the width of a column, for `n` columns and a number of steps.
  const set = (n: number, steps = q) => {
    const page = Math.round(W / n / 10);
    const margin = Math.max(Math.round(page * 0.3), Math.round(page * (1 + 0.08 * steps)));
    const width = Math.floor((W - 2 * margin - (n - 1) * G) / n);
    // At the widest line, the step is subtracted from the line.
    return { margin, width, measure: Math.min(width, cap - 2 * (margin - page)) };
  };
  // A column is at least 200 px wide, but leaves 12 px at each side of a narrow box.
  const floor = Math.min(200, W - 24);
  // The number of columns is decided with the theme's own margins, so that the user's steps do not
  // change it.
  const done = (n: number) => ({ N: n, colW: Math.max(floor, set(n).measure), G });
  // `auto`: two columns if each has a comfortable width, otherwise one.
  if (layout === 'auto') return done(set(2, 0).width >= comfortable ? 2 : 1);
  for (let n = layout; n > 1; n--) if (set(n, 0).width >= minMeasure) return done(n);
  return done(1);
}

/** The screen's safe areas in px (a phone's notch and home indicator), 0 for a book in a box. They
 *  are CSS values (`--edge-…` in tokens.css), so they are read from an element. */
export function insets(): { t: number; b: number; l: number; r: number } {
  const p = document.createElement('div');
  p.style.cssText =
    'position:fixed;visibility:hidden;padding:var(--edge-top) var(--edge-right) var(--edge-bottom) var(--edge-left)';
  document.body.append(p);
  const cs = getComputedStyle(p);
  const v = {
    t: parseFloat(cs.paddingTop) || 0,
    b: parseFloat(cs.paddingBottom) || 0,
    l: parseFloat(cs.paddingLeft) || 0,
    r: parseFloat(cs.paddingRight) || 0,
  };
  p.remove();
  return v;
}

export function metrics(
  W: number,
  H: number,
  look: Look,
  ins = { t: 0, b: 0, l: 0, r: 0 },
  size?: number,
  layout: Layout = settings.layout,
): Metrics {
  const phone = W < 640;
  // A phone held sideways is wide, but has room for only a few lines, so it gets a phone's smaller
  // areas above and below the text.
  const small = phone || H < 480;
  // `size` is given to calibrate the sizes next to the current one.
  const fs = size ?? sizeOf(look.size);
  const lh = Math.round(fs * look.lineSpacing);

  // The columns keep clear of the safe areas at the sides (a phone held sideways).
  const side = Math.max(ins.l, ins.r);
  const { N, colW, G } = spread(W - 2 * side, fs, phone, look.margins, layout);
  const focusW = N * colW + (N - 1) * G;
  const cx = Math.round(W / 2);
  const x0 = Math.round(cx - focusW / 2);
  // The area at the top is always reserved for the running head, so that the rest of the bar can
  // appear over it without moving the text. The area at the bottom has the progress
  // (Progress.svelte). Without an interface the margins above and below the text are equal.
  const bare = embedOpts.ui === 'none';
  const pad = bare ? 0 : 8;
  const foot = (bare ? (small ? 26 : 44) : small ? 52 : 60) + pad;
  let topM = ins.t + (bare ? foot : pad + BAR + (small ? 10 : 20)),
    botM = ins.b + foot;
  // As many rows as fit between the two areas. A box too low for one row takes the missing height
  // from the areas.
  if (H - topM - botM < lh) {
    const k = Math.max(0, H - lh) / (topM + botM);
    topM = Math.floor(topM * k);
    botM = Math.floor(botM * k);
  }
  const rows = Math.max(1, Math.min(46, Math.floor((H - topM - botM) / lh)));
  const colH = rows * lh;
  const y0 = topM + Math.max(0, Math.floor((H - topM - botM - colH) / 2));
  return {
    W,
    H,
    phone,
    fs,
    lh,
    G,
    P: colW + G,
    N,
    focusW,
    x0,
    reduced: layout !== 'auto' && N < layout,
    colW,
    colH,
    rows,
    y0,
    cx,
    headRows: rows < 16 ? 4 : phone ? 6 : 7,
    foot: botM - ins.b,
    pad,
    rtl: ui.rtl,
  };
}
