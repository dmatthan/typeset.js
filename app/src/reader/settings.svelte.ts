/** The user's settings: size, columns, theme, appearance and motion. */
import { kv } from '../core/kv';
import { ui } from '../state.svelte';

export type Appearance = 'auto' | 'light' | 'dark';
/** The number of columns in view. `auto` is one or two, depending on the width. */
export type Layout = 'auto' | 1 | 2 | 3;
export interface Settings {
  /** Steps of the size control, up or down from the theme's own size (`sizeOf`). They stay when the
   *  theme changes. */
  step: number;
  layout: Layout;
  /** The theme's id (themes.svelte.ts). The options changed in a theme are stored separately. */
  theme: string;
  appearance: Appearance;
  motion: 'system' | 'reduce';
}
/** The sizes that the size control steps through, in px. */
export const SIZES = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26, 28];
/** The type size in px: the theme's size, which is for a phone, three steps larger if the book
 *  fills a larger screen, and then the user's steps. In a box on a page the three steps are not
 *  added. In Safari, `screen` in an iframe has the size of the iframe. */
export function sizeOf(themeSize: number, step = settings.step): number {
  const larger = !ui.boxed && typeof screen !== 'undefined' && Math.min(screen.width, screen.height) >= 600 ? 3 : 0;
  const i = SIZES.findIndex(s => s >= themeSize);
  return SIZES[Math.max(0, Math.min(SIZES.length - 1, (i < 0 ? SIZES.length - 1 : i) + larger + step))];
}
/** The defaults. Motion is reduced, so keys and taps turn the page without animation. A drag still
 *  moves the page with the finger. With `system`, the setting of the operating system applies. */
const DEFAULTS: Settings = {
  step: 0,
  layout: 'auto',
  theme: 'book',
  appearance: 'auto',
  motion: 'reduce',
};

/** The stored settings: those that differ from `DEFAULTS`. Unknown ones are ignored. */
const changed = (): Partial<Settings> =>
  Object.fromEntries(Object.entries(kv.get('settings', {})).filter(([k]) => k in DEFAULTS));
export const settings: Settings = $state({ ...DEFAULTS, ...changed() });

/** Replaces the defaults with those of the host page (hosted.ts). A setting that the user has
 *  changed keeps its value; the others take the new default. */
export function startFrom(defaults: Omit<Settings, 'motion'>) {
  const theirs = changed();
  for (const k of Object.keys(defaults) as (keyof typeof defaults)[])
    if (defaults[k] !== DEFAULTS[k]) (settings as any)[k] = theirs[k] ?? defaults[k];
  Object.assign(DEFAULTS, defaults);
}

export function save() {
  const diff: Partial<Settings> = {};
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[])
    if (settings[k] !== DEFAULTS[k]) (diff as any)[k] = settings[k];
  kv.set('settings', diff);
}
export const reduceMotion = () =>
  settings.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
