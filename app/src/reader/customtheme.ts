/** Reads a theme that the host page passes to `setTheme` as an object. Its fields are documented in
 *  the package's README. */
import { BUNDLED } from '../core/fonts';
import { hexToRgb } from './color';
import { onto, STOCK, type Palette } from './palette';
import { FACES, type Theme } from './themes.svelte';

const FORMAT = 'typeset-theme/1';

const isColour = (v: unknown): v is string => typeof v === 'string' && !!hexToRgb(v);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const fields = (v: unknown) => (isObject(v) ? v : {});
/** A number, limited to the range `lo` to `hi`. */
const within = (v: unknown, lo: number, hi: number, otherwise: number) =>
  typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : otherwise;

/** The axes of a variable font, by their tags. The weight and the optical size are set by the
 *  reader. */
function axesOf(v: unknown): Record<string, number> {
  const all = Object.entries(fields(v)).filter(
    (e): e is [string, number] =>
      /^[A-Za-z0-9 ]{4}$/.test(e[0]) && !['wght', 'opsz'].includes(e[0]) && typeof e[1] === 'number',
  );
  return Object.fromEntries(all);
}

/** The colours for light or dark. One that is missing or not a hex colour is taken from the default
 *  theme. An ink or accent with too little contrast on its paper is changed (`onto`). */
function paletteOf(v: unknown, stock: Palette): Palette {
  const given = fields(v);
  const colour = (k: keyof Palette) => {
    const c = given[k];
    return isColour(c) ? c.toLowerCase() : stock[k];
  };
  return onto(colour('paper'), { paper: colour('paper'), ink: colour('ink'), accent: colour('accent') });
}

/** The theme described by `v`, or a message if it is not one. Values that are missing or not valid
 *  get a default, and numbers out of range are limited to it. */
export function customTheme(v: unknown): Theme | { error: string } {
  if (!isObject(v)) return { error: 'It is not an object.' };
  if (v.format !== FORMAT) return { error: `Its "format" is not "${FORMAT}".` };
  const font = fields(v.font),
    layout = fields(v.layout);
  const family = typeof font.family === 'string' ? font.family.trim() : '';
  const sans = (font.fallback ?? FACES.find(f => f.family === family)?.fallback) === 'sans';
  const weight = within(font.weight, 200, 800, 400);
  return {
    id: 'page',
    name: typeof v.name === 'string' && v.name.trim() ? v.name.trim().slice(0, 40) : 'Untitled',
    size: Math.round(within(layout.size, 12, 22, 13)),
    type: {
      // The engine has only the bundled fonts to measure with.
      family: BUNDLED[family] ? family : sans ? 'Inter' : 'Literata',
      fallback: sans ? 'sans' : 'serif',
      weight,
      bold: within(font.boldWeight, weight + 100, 1000, Math.min(900, weight + 250)),
      boldText: within(font.boldTextWeight, weight, 900, Math.min(900, weight + 100)),
      axes: axesOf(font.axes),
    },
    options: {
      boldText: layout.boldText === true,
      lineSpacing: within(layout.lineSpacing, 1, 2, 1.2),
      charSpacing: Math.round(within(layout.characterSpacing, -10, 10, 0)),
      wordSpacing: Math.round(within(layout.wordSpacing, -50, 50, 0)),
      margins: Math.round(within(layout.margins, -10, 10, 0)),
      justify: layout.justify !== false,
      hyphenate: layout.hyphenate !== false,
    },
    light: paletteOf(v.light, STOCK.light),
    dark: paletteOf(v.dark, STOCK.dark),
    ownPaper: [v.light, v.dark].some(p => isColour(fields(p).paper)),
  };
}
