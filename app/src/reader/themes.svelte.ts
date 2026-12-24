/** The themes: the built-in ones, the user's own, and the options changed in each; resolved for
 *  light or dark into the type and colours to use. */
import { kv } from '../core/kv';
import { BUNDLED, BUNDLED_SMCP } from '../core/fonts';
import { hexToRgb, luminance } from './color';
import { onto, STOCK, type Palette } from './palette';

export interface Options {
  boldText: boolean;
  /** Line height as a multiple of the size. */
  lineSpacing: number;
  /** Letter spacing and extra word spacing, in hundredths of the size (%). */
  charSpacing: number;
  wordSpacing: number;
  /** The reader's margin steps, −10 to +10 (geometry.ts `spread`): each 8% of a page's
   *  tenth, positive wider margins and a shorter line. */
  margins: number;
  justify: boolean;
  hyphenate: boolean;
  /** The face the text is set in, when the reader has chosen another than the theme's
   *  own: a family a built-in theme is designed around (`typeOf`). */
  face?: string;
}
export interface TypeSpec {
  family: string;
  /** Which bundled faces set the characters the family lacks. */
  fallback: 'serif' | 'sans';
  weight: number;
  /** `<b>` and headings. */
  bold: number;
  /** Body weight with Bold Text on. */
  boldText: number;
  axes: Record<string, number>;
}
/** A theme: a typeface with its own settings, the layout options it is designed for, and
 *  a light and a dark palette. The reader may change any option; the change is kept per
 *  theme as a difference from its design, so resetting is deleting it. */
export interface Theme {
  id: string;
  name: string;
  /** The type's size on a phone, the theme's own design (as each of Apple's themes has its
   *  own): the face chosen in it does not change it; a larger screen and the reader's steps
   *  are counted from it (`sizeOf`). */
  size: number;
  type: TypeSpec;
  options: Options;
  /** null: the reader's own paper (Book). */
  light: Palette | null;
  dark: Palette | null;
}

/** A theme's setting, of two kinds as Apple's themes are: compact as a book (close leading,
 *  justified) or open (more leading, ragged); each matched to its Apple counterpart by the
 *  space between lines a reader sees, in our faces. Always hyphenated. */
const opts = (lineSpacing: number, justify: boolean, boldText = false): Options => ({
  boldText,
  lineSpacing,
  charSpacing: 0,
  wordSpacing: 0,
  margins: 0,
  justify,
  hyphenate: true,
});

export const BUILTIN: Theme[] = [
  {
    id: 'book',
    name: 'Book',
    size: 13,
    type: { family: 'Literata', fallback: 'serif', weight: 400, bold: 650, boldText: 520, axes: {} },
    options: opts(1.3, true),
    light: null,
    dark: null,
  },
  {
    id: 'slate',
    name: 'Slate',
    size: 17,
    type: { family: 'Newsreader', fallback: 'serif', weight: 400, bold: 600, boldText: 500, axes: {} },
    options: opts(1.2, true),
    light: { paper: '#e3e2df', ink: '#46443f', accent: '#5b6675' },
    dark: { paper: '#3c3c3f', ink: '#bebcb7', accent: '#a7b2c0' },
  },
  {
    id: 'linen',
    name: 'Linen',
    size: 17,
    type: { family: 'Charis', fallback: 'serif', weight: 400, bold: 700, boldText: 500, axes: {} },
    options: opts(1.55, false),
    light: { paper: '#f5f1e8', ink: '#1f1d1a', accent: '#86572c' },
    dark: { paper: '#232220', ink: '#d8d3c8', accent: '#d3a46e' },
  },
  {
    id: 'clear',
    name: 'Clear',
    size: 17,
    type: { family: 'Inter', fallback: 'sans', weight: 440, bold: 720, boldText: 560, axes: {} },
    options: opts(1.5, false, true),
    light: { paper: '#ffffff', ink: '#000000', accent: '#0a5fd0' },
    dark: { paper: '#0e0e0f', ink: '#f4f4f4', accent: '#5aa2ff' },
  },
  {
    id: 'warm',
    name: 'Warm',
    size: 16,
    type: { family: 'Fraunces', fallback: 'serif', weight: 370, bold: 600, boldText: 470, axes: { SOFT: 50, WONK: 0 } },
    options: opts(1.5, false),
    light: { paper: '#f0e4cd', ink: '#3d3024', accent: '#985a2c' },
    dark: { paper: '#3a2f25', ink: '#e6d5bb', accent: '#e0a86a' },
  },
  {
    id: 'open',
    name: 'Open',
    size: 15,
    type: { family: 'Nunito Sans', fallback: 'sans', weight: 430, bold: 720, boldText: 530, axes: { wdth: 102 } },
    options: opts(1.4, true),
    light: { paper: '#fbf6ea', ink: '#1e1a15', accent: '#b0502a' },
    dark: { paper: '#1a1713', ink: '#e8dfcf', accent: '#e89a5b' },
  },
];

/** A book on another site's page, on that page's own paper (hosted.ts): the palette
 *  of the theme the page chose, read light or dark as the paper is, the paper exactly the
 *  page's, the theme's ink and accent kept where they read on it (`onto`). */
export function onPaper(t: Theme, paper: string): { palette: Palette; dark: boolean } | null {
  const rgb = hexToRgb(paper);
  if (!rgb) return null;
  const dark = luminance(rgb) < 0.18;
  return { palette: onto(paper, (dark ? t.dark : t.light) ?? STOCK[dark ? 'dark' : 'light']), dark };
}

const SANS =
  /sans|grotesk|grotesque|gothic|inter|helvetica|arial|figtree|manrope|mulish|nunito|jakarta|montserrat|lato|roboto|ubuntu|cantarell|noto sans|dejavu sans|liberation sans/i;
/** Whether a font family is a sans-serif, judged by its name. */
export const kindOf = (family: string): 'serif' | 'sans' => (SANS.test(family) ? 'sans' : 'serif');

/** The type a face is set in: a bundled face as its theme tunes it (weights, axes), or one a
 *  theme file names with a book's usual weights, serif or sans by its name. */
export function typeFor(family: string): TypeSpec {
  const f = FACES.find(x => x.family === family);
  return f
    ? { ...f, axes: { ...f.axes } }
    : { family, fallback: kindOf(family), weight: 400, bold: 700, boldText: 500, axes: {} };
}

export const themes = $state({
  user: kv.get<Theme[]>('themes', []),
  opts: kv.get<Record<string, Partial<Options>>>('themeOpts', {}),
  /** What a page around an embedded reader chose, for the visit, never kept (hosted.ts): its
   *  paper over one theme (by night or by day, as the paper reads), a theme it made, standing in
   *  the default's place, and its options, whatever the theme. Layers on the themes, not themes
   *  of their own. */
  paper: null as { of: string; dark: boolean; palette: Palette } | null,
  mine: null as Theme | null,
  asked: {} as Partial<Options>,
  /** The open book's own leading, where it sets one (reader.svelte.ts): Book's, as Apple
   *  Books' Original keeps a book's. A layer for the book, never kept. */
  leading: null as number | null,
});

/** Every theme, in the order they are offered: the built-in ones (the default's place a
 *  theme an embedding page made, if it made one), then the reader's own. */
export const allThemes = (): Theme[] => [...BUILTIN.map(t => (t.id === 'book' && themes.mine) || t), ...themes.user];
export const themeById = (id: string): Theme => allThemes().find(t => t.id === id) ?? BUILTIN[0];

/** The options a theme is designed with; Book's leading is the open book's where it sets one, to
 *  the panel's step and within what the themes' own span (1.2 to 1.6: a book set double for a
 *  manuscript, or solid, reads as neither), so that the reader's own change is a change from it
 *  and a reset goes back to it. */
export const designOf = (t: Theme): Options => ({
  ...t.options,
  ...(t.id === 'book' && themes.leading
    ? { lineSpacing: Math.min(1.6, Math.max(1.2, Math.round(themes.leading * 20) / 20)) }
    : {}),
  hyphenate: t.options.hyphenate ?? true,
  face: t.type.family,
  ...themes.asked,
});
export function optionsOf(t: Theme): Options {
  return { ...designOf(t), ...themes.opts[t.id] };
}
export function optionChanged(t: Theme, k: keyof Options) {
  const o = themes.opts[t.id];
  return !!o && k in o && o[k] !== designOf(t)[k];
}
export const anyOptionChanged = (t: Theme) =>
  (Object.keys(designOf(t)) as (keyof Options)[]).some(k => optionChanged(t, k));
export function setOption<K extends keyof Options>(t: Theme, k: K, v: Options[K]) {
  const o = { ...themes.opts[t.id] };
  if (v === designOf(t)[k]) delete o[k];
  else o[k] = v;
  themes.opts = { ...themes.opts, [t.id]: o };
  kv.set('themeOpts', themes.opts);
}
export function resetOptions(t: Theme) {
  themes.opts = { ...themes.opts, [t.id]: {} };
  kv.set('themeOpts', themes.opts);
}

export function saveUserTheme(t: Theme) {
  const i = themes.user.findIndex(x => x.id === t.id);
  themes.user = i >= 0 ? themes.user.map(x => (x.id === t.id ? t : x)) : [...themes.user, t];
  kv.set('themes', themes.user);
}
export function deleteUserTheme(id: string) {
  themes.user = themes.user.filter(t => t.id !== id);
  const o = { ...themes.opts };
  delete o[id];
  themes.opts = o;
  kv.set('themes', themes.user);
  kv.set('themeOpts', themes.opts);
}

/** The faces a reader may set any theme in: those the built-in themes are designed around,
 *  each with its theme's sizing and weights (made for it, and measured). */
export const FACES = BUILTIN.map(t => t.type);
/** The type a theme is set in: its own, or the face the reader chose for it. */
export function typeOf(t: Theme): TypeSpec {
  const face = optionsOf(t).face;
  return face === t.type.family ? t.type : (FACES.find(f => f.family === face) ?? t.type);
}

/* ---------- resolving a theme for the reader ---------- */

/** The family chain the press and the CSS use: the theme's face, then bundled faces for
 *  whatever it lacks. A face the reader does not ship is not in it: the page may find that one
 *  installed, and would draw with it lines measured in another. */
export function chainOf(t: TypeSpec): string[] {
  const rest = t.fallback === 'sans' ? ['Inter', 'Literata'] : ['Literata', 'Inter'];
  return [t.family, ...rest.filter(f => f !== t.family)].filter(f => BUNDLED[f]);
}
export const cssFamily = (chain: string[], fallback?: 'serif' | 'sans') =>
  [
    ...chain.map(f => `"${f.replace(/"/g, '')}"`),
    ...(fallback ? [fallback === 'sans' ? 'sans-serif' : 'serif'] : []),
  ].join(', ');

export interface Resolved {
  theme: Theme;
  options: Options;
  chain: string[];
  css: string;
  /** The theme's size (`Theme.size`). */
  size: number;
  wght: number;
  bold: number;
  axes: [string, number][];
  synthSc: boolean;
  /** Colours for the current appearance; null keeps the reader's own paper. */
  palette: Palette | null;
}

export function resolve(t: Theme, dark: boolean): Resolved {
  const o = optionsOf(t);
  const ty = typeOf(t);
  const wght = o.boldText ? ty.boldText : ty.weight;
  const bold = Math.min(1000, ty.bold + (wght - ty.weight));
  const chain = chainOf(ty);
  let palette: Palette | null = dark ? t.dark : t.light;
  // (an embedding page's paper, over the theme it chose)
  const pp = themes.paper;
  if (pp && pp.of === t.id && pp.dark === dark) palette = pp.palette;
  return {
    theme: t,
    options: o,
    chain,
    css: cssFamily(chain, ty.fallback),
    size: t.size,
    wght,
    bold,
    axes: Object.entries(ty.axes).filter(([k]) => k.length === 4),
    synthSc: !BUNDLED_SMCP.has(chain[0]),
    palette,
  };
}
