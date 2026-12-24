/** The variables the page is drawn with, worked out apart from setting them: a new look or
 *  size is measured on a probe of its own while the page keeps its own, and both change
 *  together, in the frame that shows the text set for them (reader.svelte.ts, `commit`).
 *  A style that reached the page before its text did drew the lines already shown in a
 *  face, size or spacing they were not set for. */
import { FADE, type Metrics } from './geometry';
import type { Resolved } from './themes.svelte';
import { uiPalette, type Palette } from './palette';

export type Vars = Record<string, string>;

export function setVars(el: HTMLElement, vars: Vars) {
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
}

/** The optical sizes of text set at `px`, of its raised and lowered figures and of small capitals
 *  made from its capitals: those the press measures them at (shape.rs, `opsz`). */
export function optical(px: number): Vars {
  const at = (v: number) => String(Math.min(144, Math.max(6, v)));
  return { '--opsz': at(px), '--opsz-s': at(px * 0.7), '--opsz-sc': at(px * 0.78) };
}

/** The type the lines are set in, at a size: on the root (so calibration probes anywhere
 *  are set as the lines are), or on a probe measuring a look not yet the page's. */
export function typeVars(L: Resolved, fs: number): Vars {
  const o = L.options;
  return {
    '--f-text': L.css,
    '--wb': String(L.wght),
    '--wB': String(L.bold),
    '--w-sc': String(L.wght + 30),
    '--wB-sc': String(L.bold + 30),
    '--ls': ((o.charSpacing / 100) * fs).toFixed(3) + 'px',
    '--ws': ((o.wordSpacing / 100) * fs).toFixed(3) + 'px',
    ...optical(fs),
    '--fvs': L.axes.map(([k, v]) => `"${k}" ${v}, `).join('') + '"wght" 400,',
  };
}

/** Where the text lies: on the reader. `--fl` and `--fr` are the paper either side of the
 *  spread (the curtains, reader.css). */
export function geomVars(M: Metrics): Vars {
  return {
    '--fs': M.fs + 'px',
    '--lh': M.lh + 'px',
    '--colW': M.colW + 'px',
    '--colH': M.colH + 'px',
    '--G': M.G + 'px',
    '--fade': FADE + 'px',
    '--y0': M.y0 + 'px',
    '--foot': M.foot + 'px',
    '--pad': M.pad + 'px',
    '--fl': M.x0 - M.G / 2 + 'px',
    '--fr': M.x0 + M.focusW + M.G / 2 + 'px',
  };
}

/** The palette's tokens, set on the reader and all it shows (`.look`). */
export const PALETTE = [
  '--paper',
  '--ink',
  '--ink-2',
  '--ink-3',
  '--rule',
  '--accent',
  '--accent-ink',
  '--focus',
  '--wash',
  '--read',
  '--hover',
  '--surface',
  '--dialog',
  '--ground',
  '--hl1',
  '--hl2',
  '--hl3',
  '--hl4',
];

/** A theme's colours as those tokens (none: the reader's own, `tokens.css`): what lies on the
 *  page (a menu, a card, a panel, a dialog) on the theme's paper, a step lighter, and the
 *  quieter inks reading on all of it (more contrast asked for: nearer the ink). */
export function paletteVars(pal: Palette | null, dark: boolean, more: boolean): Vars | null {
  if (!pal) return null;
  const { paper, ink, accent } = pal,
    u = uiPalette(pal, dark, more);
  return {
    '--paper': paper,
    '--ink': ink,
    '--accent': accent,
    '--focus': accent,
    '--accent-ink': paper,
    '--surface': u.surface,
    '--dialog': u.dialog,
    '--ground': u.ground,
    '--ink-2': u.ink2,
    '--ink-3': u.ink3,
    '--rule': `color-mix(in oklab, ${ink} 16%, ${paper})`,
    '--wash': `color-mix(in srgb, ${accent} 13%, transparent)`,
    '--read': `color-mix(in srgb, ${ink} 5%, transparent)`,
    '--hover': `color-mix(in srgb, ${ink} 7%, transparent)`,
    '--hl1': u.hl[0],
    '--hl2': u.hl[1],
    '--hl3': u.hl[2],
    '--hl4': u.hl[3],
  };
}
