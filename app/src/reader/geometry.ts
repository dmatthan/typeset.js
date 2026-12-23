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
  /** How wide the arrows at the sides are, px; 0, none (an embed's: `ARROWS`). */
  arrows: number;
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
  /** The paper the margins give each arrow (`ARROWS`), px. */
  arrows: number;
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
/** The arrows a book on another site's page has at its sides, so that a reader there sees at
 *  once that it is a book to turn. Each has the paper between the box's edge and the curtain's
 *  inner side, up to 56 px of it, and is drawn in the middle of what the curtain's fade leaves
 *  bare: a page turning passes clear of it, and no press meant for the text lands on one. The
 *  margins are set to give the paper: 56 where the text beside keeps the narrowest measure
 *  the layout ever takes, else 32, about what a narrow box's margins are anyway. A reader
 *  who takes the margins in takes the arrows' paper too, and under 26 they are gone (the
 *  page still turns at its edges, by a swipe and by the keys). None when bigger than its box
 *  (the reader as it is meant to be), nor where the page asked for less of the reader or
 *  turned them off, nor in a box with no room for 32. */
const ARROWS = { full: 56, small: 32, least: 26 };
const arrowed = () => embedOpts.features.arrows && ui.place === 'box';

/** A spread of exactly the chosen columns filling the window, like an open book, each column
 *  a page. A page's margins are a tenth of its width (a phone's, as Apple Books sets them;
 *  a spread's pages each their own); the reader's steps (`q`, −10 to +10, the theme's
 *  `margins`) add or take 8% of that each, never under 30% of it (Apple's narrowest). The
 *  line's length is the law: 32 em at most (some 65 characters), so a wide window gets
 *  wider margins rather than longer lines, and there a step changes the line by what it
 *  would have changed the margins. With arrows (a box on another site's page), their room is
 *  the default a step goes from. Nothing beside the spread shows: during a
 *  turn columns pass under the paper at its sides. */
function spread(W: number, fs: number, phone: boolean, q: number, layout: Layout): Across {
  const G = phone ? 24 : Math.round(Math.min(84, Math.max(40, fs * 2.6, W * 0.035)));
  const comfortable = Math.round(fs * 25),
    minMeasure = Math.round(fs * 21),
    cap = Math.round(fs * 32);
  // for n columns and the reader's steps: the margin, and the column's width
  const set = (n: number, paper: number, steps = q) => {
    const room = paper && paper + Math.ceil(G / 2);
    const page = Math.round(W / n / 10),
      base = Math.max(page, room);
    const margin = Math.max(Math.round(page * 0.3), Math.round(base * (1 + 0.08 * steps)));
    const width = Math.floor((W - 2 * margin - (n - 1) * G) / n);
    // (the line capped: the step takes from it what it would have given the margins)
    return { margin, width, measure: Math.min(width, cap - 2 * (margin - base)) };
  };
  // a column 200 wide at the least, but never wider than the box with 12 to spare each side
  // (a sidebar's box on someone's page)
  const floor = Math.min(200, W - 24);
  // the arrows' paper, and how many columns, by the design's margins (the reader's steps change
  // a page's margins, never these)
  const leaves = (paper: number, least: number) => arrowed() && set(1, paper, 0).width >= least;
  const arrows = leaves(ARROWS.full, minMeasure) ? ARROWS.full : leaves(ARROWS.small, floor) ? ARROWS.small : 0;
  const done = (n: number) => ({ N: n, colW: Math.max(floor, set(n, arrows).measure), G, arrows });
  // auto: two columns when each still gets a comfortable measure, else one
  if (layout === 'auto') return done(set(2, arrows, 0).width >= comfortable ? 2 : 1);
  for (let n = layout; n > 1; n--) if (set(n, arrows, 0).width >= minMeasure) return done(n);
  return done(1);
}

/** The device's safe-area insets (a phone's notch and home indicator), in px: read from CSS `env()` through a probe, once a size is known. */
export function insets(): { t: number; b: number; l: number; r: number } {
  const p = document.createElement('div');
  p.style.cssText =
    'position:fixed;visibility:hidden;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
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
  const columns = spread(W - 2 * side, fs, phone, look.margins, layout);
  const { N, colW, G } = columns;
  const focusW = N * colW + (N - 1) * G;
  const cx = Math.round(W / 2);
  const x0 = Math.round(cx - focusW / 2);
  // (the narrower side's, where the text cannot stand in the very middle)
  const paper = Math.min(x0, W - x0 - focusW) - G / 2;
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
    arrows: columns.arrows && paper >= ARROWS.least ? Math.min(ARROWS.full, paper) : 0,
    rtl: ui.rtl,
  };
}
