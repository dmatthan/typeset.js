/** The reading geometry: from a window's size and a theme, the columns, their measure, rows
 *  and margins. */
import { embedOpts } from '../core/embed';
import { settings, sizeOf, type Layout } from './settings.svelte';
import { ui } from '../state.svelte';

/** Height of the reader's bar, which floats over the track. */
export const BAR = 52;

/** Reading geometry for a stage size. */
export interface Metrics {
  W: number;
  H: number;
  phone: boolean;
  /** The type's size (`sizeOf`: the theme's, the screen's, the reader's steps), whatever the
   *  face: one size is one size, as a type size is anywhere. */
  fs: number;
  lh: number;
  G: number;
  P: number;
  /** Columns in the focus window, and its width and left edge. */
  N: number;
  focusW: number;
  x0: number;
  /** Whether the requested layout had to give way to a narrower window. */
  reduced: boolean;
  colW: number;
  colH: number;
  rows: number;
  y0: number;
  cx: number;
  headRows: number;
  /** The band under the text, above the window's safe area, that holds where the reader is
   *  (Progress.svelte): nothing of the text is ever in it. */
  foot: number;
  /** What the bands above and below the text gain in a box with an edge of its own (a
   *  book on another site's page): the controls in its corners as far from either edge. */
  pad: number;
  /** The first column in view is the right one, the next to its left (`BookData.rtl`). The
   *  position (motion.ts) counts columns either way: only what puts them on the page
   *  (`across`) and what the hand means by a side (input.ts) differ. */
  rtl: boolean;
}

/** `n` columns on, across the page, in px. */
export const across = (M: Metrics, n: number) => (M.rtl ? -n : n) * M.P;
/** The left edge of the `i`th column in view. */
export const slot = (M: Metrics, i: number) => (M.rtl ? M.x0 + (M.N - 1) * M.P : M.x0) + across(M, i);

interface Across {
  N: number;
  colW: number;
  G: number;
}

/** What a theme contributes to the geometry. */
export interface Look {
  /** The theme's own size (`Theme.size`). */
  size: number;
  lineSpacing: number;
  /** The reader's margin steps, −10 to +10 (`spread`). */
  margins: number;
}
export const PLAIN_LOOK: Look = { size: 13, lineSpacing: 1.2, margins: 0 };

/** The curtains' fade, px, from the gutter's middle out (reader.css). */
export const FADE = 10;
/** The most a line's punctuation is seen to stand out past its column, in em: the ink of what
 *  the press hangs (hang.rs), in any bundled face (Fraunces' italic quotation marks). */
const HANG = 0.28;
/** A spread of exactly the chosen columns filling the window, like an open book, each column
 *  a page.
 *  - A page's margins are a tenth of its width, as Apple Books sets a phone's.
 *  - Each of the reader's steps (`q`, −10 to +10: the theme's `margins`) adds or takes 8% of that,
 *    down to 30% of it at the least.
 *  - A line is 32 em at most, some 65 characters: a wide window gets wider margins, not longer
 *    lines, and there a step changes the line by what it would have changed the margins.
 *  Nothing beside the spread shows: during a turn, columns pass under the paper at its sides. So
 *  each half of a gutter holds the fade and what the lines beyond hang into it, and 2 px (a fade
 *  that ends where a glyph begins lets a pixel of it through); a phone's is no wider than that. */
function spread(W: number, fs: number, phone: boolean, q: number, layout: Layout): Across {
  const G = phone ? 2 * (FADE + Math.ceil(fs * HANG) + 2) : Math.round(Math.min(84, Math.max(40, fs * 2.6, W * 0.035)));
  const comfortable = Math.round(fs * 25),
    minMeasure = Math.round(fs * 21),
    cap = Math.round(fs * 32);
  // for n columns and the reader's steps: the margin, and the column's width
  const set = (n: number, steps = q) => {
    const page = Math.round(W / n / 10);
    const margin = Math.max(Math.round(page * 0.3), Math.round(page * (1 + 0.08 * steps)));
    const width = Math.floor((W - 2 * margin - (n - 1) * G) / n);
    // (the line capped: the step takes from it what it would have given the margins)
    return { margin, width, measure: Math.min(width, cap - 2 * (margin - page)) };
  };
  // a column 200 wide at the least, but never wider than the box with 12 to spare each side
  // (a sidebar's box on someone's page)
  const floor = Math.min(200, W - 24);
  // (how many columns, by the design's margins: the reader's steps change a page's margins, never
  // these)
  const done = (n: number) => ({ N: n, colW: Math.max(floor, set(n).measure), G });
  // auto: two columns when each still gets a comfortable measure, else one
  if (layout === 'auto') return done(set(2, 0).width >= comfortable ? 2 : 1);
  for (let n = layout; n > 1; n--) if (set(n, 0).width >= minMeasure) return done(n);
  return done(1);
}

/** The screen's edges kept clear (a phone's notch and home indicator; none for a book in a box),
 *  in px: read from CSS (`--edge-…`, tokens.css) through a probe, once a size is known. */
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
  look: Look = PLAIN_LOOK,
  ins = { t: 0, b: 0, l: 0, r: 0 },
  size?: number,
  layout: Layout = settings.layout,
): Metrics {
  const phone = W < 640;
  // a phone's bands for a phone held sideways too (a short window): wide, but with room for
  // only a few lines
  const small = phone || H < 480;
  // (a size given: a probe's, measuring the sizes either side ahead of a step)
  const fs = size ?? sizeOf(look.size);
  const lh = Math.round(fs * look.lineSpacing);

  // the columns keep clear of the insets at the sides (a phone held sideways)
  const side = Math.max(ins.l, ins.r);
  const { N, colW, G } = spread(W - 2 * side, fs, phone, look.margins, layout);
  const focusW = N * colW + (N - 1) * G;
  const cx = Math.round(W / 2);
  const x0 = Math.round(cx - focusW / 2);
  // the running head stays at the top, so its band is always reserved: the rest of the bar
  // fades in and out over it without moving the text; the foot holds where the reader is
  // (Progress.svelte) and its line. With no interface at all (a page that shows its own),
  // the text sits as far from the top as from the bottom
  const bare = embedOpts.ui === 'none';
  // (a box on a page shows its edges: the controls in its corners keep as far from the side
  // as from the top or the foot)
  const pad = bare ? 0 : 8;
  const foot = (bare ? (small ? 26 : 44) : small ? 52 : 60) + pad;
  let topM = ins.t + (bare ? foot : pad + BAR + (small ? 10 : 20)),
    botM = ins.b + foot;
  // as many rows as fit between the head and the foot, never one under them; a box too short
  // for even one (a strip on someone's page) gives up some of its head and foot for it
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
