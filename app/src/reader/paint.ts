/** Computes the CSS variables for the type, the geometry and the colours. Computing them is
 *  separate from setting them, so that a new look can be measured on a probe while the page keeps
 *  its old style. The page's style and text then change in the same frame (`commit` in
 *  reader.svelte.ts). If the style changed first, the old lines would be drawn in a type that they
 *  were not laid out for. */
import { FADE, type Metrics } from './geometry';
import type { Resolved } from './themes.svelte';
import { uiPalette, type Palette } from './palette';

export type Vars = Record<string, string>;

export function setVars(el: HTMLElement, vars: Vars) {
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
}

/** The optical sizes for text of `px`, for its superscripts and subscripts, and for small capitals
 *  made from capitals. The engine measures with the same sizes (`opsz` in shape.rs). */
export function optical(px: number): Vars {
  const at = (v: number) => String(Math.min(144, Math.max(6, v)));
  return { '--opsz': at(px), '--opsz-s': at(px * 0.7), '--opsz-sc': at(px * 0.78) };
}

/** The variables for the type of the lines at a size. They are set on the root, or on a probe that
 *  measures a look before the page has it. */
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

/** The variables for the geometry, set on the reader. `--fl` and `--fr` are the edges of the paper
 *  at the sides of the columns (the curtains in reader.css). */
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

/** The colour variables of a theme, which are set on the element `.look`. */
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

/** The values of the `PALETTE` variables for a theme's colours, or null for the default colours in
 *  tokens.css. `more` is for users who ask for more contrast: the secondary inks are then closer to
 *  the ink. */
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
