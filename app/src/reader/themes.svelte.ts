/** The themes: the built-in ones, the user's own, and the options that the user changed in each.
 *  `resolve` gives the type and colours of a theme for light or dark. */
import { kv } from '../core/kv';
import { BUNDLED, BUNDLED_SMCP } from '../core/fonts';
import { hexToRgb, luminance } from './color';
import { onto, STOCK, type Palette } from './palette';

export interface Options {
  boldText: boolean;
  /** Line height as a multiple of the type size. */
  lineSpacing: number;
  /** Letter spacing, and what is added to the word spaces, in percent of the type size. */
  charSpacing: number;
  wordSpacing: number;
  /** The user's steps for the margins, −10 to +10. Each step is 8% of the normal margin (`spread`
   *  in geometry.ts). Positive steps make the margins wider and the lines shorter. */
  margins: number;
  justify: boolean;
  hyphenate: boolean;
  /** The typeface that the user chose in place of the theme's own. It is one of those of the
   *  built-in themes (`typeOf`). */
  face?: string;
}
export interface TypeSpec {
  family: string;
  /** Which bundled typefaces are used for characters that the family does not have. */
  fallback: 'serif' | 'sans';
  weight: number;
  /** The weight of bold text and headings. */
  bold: number;
  /** The weight of the text when Bold Text is on. */
  boldText: number;
  axes: Record<string, number>;
}
/** A theme: a typeface with its settings, the layout options, and a light and a dark palette. The
 *  user may change any option. Only the differences from the theme are stored, per theme. */
export interface Theme {
  id: string;
  name: string;
  /** The type size on a phone. On a larger screen the text is larger, and the user's steps are
   *  counted from there (`sizeOf`). A typeface that the user chooses does not change it. */
  size: number;
  type: TypeSpec;
  options: Options;
  /** Null for the default colours in tokens.css (the theme Book). */
  light: Palette | null;
  dark: Palette | null;
}

/** The layout options of a built-in theme. The line spacings were chosen so that the space between
 *  the lines looks like that of the corresponding theme in Apple Books. All are hyphenated. */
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

/** The palette of a theme on the host page's paper (hosted.ts), with the theme's ink and accent,
 *  changed where their contrast is too low (`onto`). Whether it is dark is decided by the paper. */
export function onPaper(t: Theme, paper: string): { palette: Palette; dark: boolean } | null {
  const rgb = hexToRgb(paper);
  if (!rgb) return null;
  const dark = luminance(rgb) < 0.18;
  return { palette: onto(paper, (dark ? t.dark : t.light) ?? STOCK[dark ? 'dark' : 'light']), dark };
}

const SANS =
  /sans|grotesk|grotesque|gothic|inter|helvetica|arial|figtree|manrope|mulish|nunito|jakarta|montserrat|lato|roboto|ubuntu|cantarell|noto sans|dejavu sans|liberation sans/i;
/** Whether a font family is a sans-serif, guessed from its name. */
export const kindOf = (family: string): 'serif' | 'sans' => (SANS.test(family) ? 'sans' : 'serif');

/** The type settings for a family: those of the built-in theme that uses it, or the usual weights
 *  for a family that only a theme file names. */
export function typeFor(family: string): TypeSpec {
  const f = FACES.find(x => x.family === family);
  return f
    ? { ...f, axes: { ...f.axes } }
    : { family, fallback: kindOf(family), weight: 400, bold: 700, boldText: 500, axes: {} };
}

export const themes = $state({
  user: kv.get<Theme[]>('themes', []),
  opts: kv.get<Record<string, Partial<Options>>>('themeOpts', {}),
  /** What the host page set, for the visit (hosted.ts): its paper for one theme, a theme of its own
   *  (`mine`), which replaces Book in the list, and options for every theme (`asked`). None of it
   *  is stored. */
  paper: null as { of: string; dark: boolean; palette: Palette } | null,
  mine: null as Theme | null,
  asked: {} as Partial<Options>,
  /** The line spacing of the open book's own styles, or null. The theme Book uses it, as the theme
   *  Original does in Apple Books. It is not stored. */
  leading: null as number | null,
});

/** Every theme in the order in which they are listed: the built-in ones, then the user's own. A
 *  theme made by the host page replaces Book. */
export const allThemes = (): Theme[] => [...BUILTIN.map(t => (t.id === 'book' && themes.mine) || t), ...themes.user];
export const themeById = (id: string): Theme => allThemes().find(t => t.id === id) ?? BUILTIN[0];

/** The options of a theme before the user's changes. Book takes the line spacing of the open book,
 *  rounded to the steps of the settings panel and limited to 1.2 to 1.6, the range of the built-in
 *  themes. The user's changes are differences from these, and a reset returns to them. */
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

/** The typefaces that the user may choose for any theme: those of the built-in themes, with the
 *  weights set for each. */
export const FACES = BUILTIN.map(t => t.type);
/** The type of a theme: its own, or the typeface that the user chose for it. */
export function typeOf(t: Theme): TypeSpec {
  const face = optionsOf(t).face;
  return face === t.type.family ? t.type : (FACES.find(f => f.family === face) ?? t.type);
}

/* ---------- resolving a theme for the reader ---------- */

/** The font families for the engine and the CSS: the theme's typeface, then bundled ones for the
 *  characters it does not have. A family that the reader does not include is left out: if it
 *  is installed on the device, the browser would use it, but the engine cannot measure with it. */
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
  /** The size of the theme (`Theme.size`). */
  size: number;
  wght: number;
  bold: number;
  axes: [string, number][];
  synthSc: boolean;
  /** The colours for the current appearance, or null for those in tokens.css. */
  palette: Palette | null;
}

export function resolve(t: Theme, dark: boolean): Resolved {
  const o = optionsOf(t);
  const ty = typeOf(t);
  const wght = o.boldText ? ty.boldText : ty.weight;
  const bold = Math.min(1000, ty.bold + (wght - ty.weight));
  const chain = chainOf(ty);
  let palette: Palette | null = dark ? t.dark : t.light;
  // The host page's paper, if it is for this theme and this appearance.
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
