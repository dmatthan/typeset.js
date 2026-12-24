/** The colours of a theme: paper, ink and accent, and the interface's colours computed from
 *  them. */
import { contrast, fitContrast, fromOklch, hexToRgb, mix, toOklch } from './color';

export interface Palette {
  paper: string;
  ink: string;
  accent: string;
}
/** The reader's own palette (the default theme's: `tokens.css`, which CSS keeps), as colours
 *  for what needs one written down: a theme exported or begun from the default, a book on a
 *  page's own paper. The two are held to agree (tests/look.spec.ts). */
export const STOCK = {
  light: { paper: fromOklch(0.982, 0.006, 80), ink: fromOklch(0.23, 0.008, 70), accent: fromOklch(0.5, 0.11, 255) },
  dark: { paper: fromOklch(0.205, 0.006, 80), ink: fromOklch(0.88, 0.012, 84), accent: fromOklch(0.76, 0.1, 262) },
};

/** A palette on `paper`: `from`'s ink and accent kept where they read on it, else moved,
 *  hue kept, until they do (7:1 for the text, 3.2:1 for the accent). */
export function onto(paper: string, from: Palette): Palette {
  return { paper, ink: fitContrast(paper, from.ink, 7, 21), accent: fitContrast(paper, from.accent, 3.2, 21) };
}

/** The same palette by night (a theme made from a paper alone): a dim paper of the day's
 *  hue, barely coloured, as the stock night's; a soft light ink of the day ink's hue; the
 *  accent lifted; fitted as `onto` fits. */
export function nightOf(day: Palette): Palette {
  const lch = (c: string) => toOklch(hexToRgb(c)!);
  const [, pc, ph] = lch(day.paper),
    [, ic, ih] = lch(day.ink),
    [al, ac, ah] = lch(day.accent);
  const paper = fromOklch(0.205, Math.min(pc, 0.012), ph);
  return onto(paper, {
    paper,
    ink: fromOklch(0.88, Math.min(ic, 0.015), ih),
    accent: fromOklch(Math.max(al, 0.74), ac, ah),
  });
}

/** What a theme's palette gives the interface on its page: a surface for what lies on it
 *  (a menu, a card, a panel; `dialog`, a dialog), the paper a step lighter (by day toward
 *  white, by night toward the ink, as the reader's own are), and a ground a step darker for
 *  what sits beside it (the contents); and the quieter inks, `ink2` for
 *  what is secondary, `ink3` for what is quietest (the running head, the page's number),
 *  set toward the paper but never below 4.5:1 (WCAG AA) on the paper or any of these,
 *  which a mix alone does not promise. `more`: more contrast asked for. */
export function uiPalette(p: Palette, dark: boolean, more = false) {
  const surface = dark ? mix(p.paper, p.ink, 0.03) : mix(p.paper, '#ffffff', 0.4);
  const dialog = dark ? mix(p.paper, p.ink, 0.05) : mix(p.paper, '#ffffff', 0.25);
  const ground = dark ? mix(p.paper, '#000000', 0.2) : mix(p.paper, p.ink, 0.035);
  const worst = (c: string) => Math.min(...[p.paper, surface, dialog, ground].map(g => contrast(c, g)));
  // the most of the way to the paper (at most `t`) that still reads at 4.5:1 (4.6, for
  // rounding): the ink itself reads (7:1 and more), so the search has an answer
  const quiet = (t: number) => {
    if (worst(mix(p.ink, p.paper, t)) >= 4.6) return t;
    let lo = 0,
      hi = t;
    for (let i = 0; i < 20; i++) {
      const m = (lo + hi) / 2;
      if (worst(mix(p.ink, p.paper, m)) >= 4.6) lo = m;
      else hi = m;
    }
    return lo;
  };
  const t3 = quiet(more ? 0.16 : 0.38),
    t2 = Math.min(more ? 0.1 : 0.26, t3 * 0.68);
  return {
    surface,
    dialog,
    ground,
    ink2: mix(p.ink, p.paper, t2),
    ink3: mix(p.ink, p.paper, t3),
    hl: highlights(p, dark),
  };
}

/** The highlights' colours (yellow, green, blue, pink), by day a pastel and by night a
 *  jewel tone laid thinly on the paper, as much of each as leaves the ink over it reading
 *  at 4.5:1 (it is closest under the yellow, on a grey paper with a dim ink: Slate's by
 *  night). The default theme's are its tokens' (tokens.css), the same. */
export const HIGHLIGHTS = {
  light: [
    [0.9, 0.12, 95, 0.55],
    [0.88, 0.1, 150, 0.5],
    [0.86, 0.08, 240, 0.5],
    [0.86, 0.1, 350, 0.45],
  ],
  dark: [
    [0.8, 0.16, 88, 0.42],
    [0.75, 0.15, 155, 0.38],
    [0.72, 0.13, 250, 0.44],
    [0.74, 0.15, 350, 0.4],
  ],
} as const;
function highlights(p: Palette, dark: boolean): string[] {
  return HIGHLIGHTS[dark ? 'dark' : 'light'].map(([L, C, H, a]) => {
    const c = fromOklch(L, C, H);
    let k = a;
    while (k > 0.12 && contrast(p.ink, mix(p.paper, c, k)) < 4.6) k -= 0.02;
    return (
      c +
      Math.round(k * 255)
        .toString(16)
        .padStart(2, '0')
    );
  });
}
