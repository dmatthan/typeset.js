/** The colours of a theme, and the colours of the interface, which are computed from them. */
import { contrast, fitContrast, fromOklch, hexToRgb, mix, toOklch } from './color';

export interface Palette {
  paper: string;
  ink: string;
  accent: string;
}
/** The colours of the default theme. CSS has them in tokens.css; this copy is for code that needs
 *  their values, such as the export of a theme. tests/look.spec.ts checks that the two agree. */
export const STOCK = {
  light: { paper: fromOklch(0.982, 0.006, 80), ink: fromOklch(0.23, 0.008, 70), accent: fromOklch(0.5, 0.11, 255) },
  dark: { paper: fromOklch(0.205, 0.006, 80), ink: fromOklch(0.88, 0.012, 84), accent: fromOklch(0.76, 0.1, 262) },
};

/** A palette with the paper `paper`, and the ink and accent of `from`. Where their contrast
 *  with the paper is below 7:1 (the ink) or 3.2:1 (the accent), their lightness is changed. */
export function onto(paper: string, from: Palette): Palette {
  return { paper, ink: fitContrast(paper, from.ink, 7, 21), accent: fitContrast(paper, from.accent, 3.2, 21) };
}

/** A dark palette computed from a light one, for a theme made from a paper alone. The dark paper
 *  and light ink keep the hues of `day` with little chroma, as in the default dark palette. The
 *  accent is made lighter. The contrasts are those of `onto`. */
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

/** The interface's colours for a theme.
 *
 *  `surface` (menus, cards, panels) and `dialog` are a little lighter than the paper: mixed with
 *  white, or with the ink in a dark theme. `ground`, beside the page (the contents), is a little
 *  darker. `ink2` is for secondary text and `ink3` for the running head and the page number. They
 *  are the ink mixed with paper, with a contrast of at least 4.5:1 (WCAG AA) on all these
 *  backgrounds. `more` is for users who ask for more contrast. */
export function uiPalette(p: Palette, dark: boolean, more = false) {
  const surface = dark ? mix(p.paper, p.ink, 0.03) : mix(p.paper, '#ffffff', 0.4);
  const dialog = dark ? mix(p.paper, p.ink, 0.05) : mix(p.paper, '#ffffff', 0.25);
  const ground = dark ? mix(p.paper, '#000000', 0.2) : mix(p.paper, p.ink, 0.035);
  const worst = (c: string) => Math.min(...[p.paper, surface, dialog, ground].map(g => contrast(c, g)));
  // The largest share of paper, up to `t`, that leaves a contrast of 4.5:1 on every background. The
  // test is 4.6, to allow for rounding.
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

/** The highlight colours (yellow, green, blue, pink) as lightness, chroma, hue and opacity. The
 *  opacity is reduced where needed to keep the contrast of the ink over the highlight at 4.5:1. The
 *  contrast is lowest on yellow in dark Slate. tokens.css has the colours of the default theme. */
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
