/** The reader's settings (size, columns, theme, appearance, motion), kept as what differs
 *  from the defaults. */
import { kv } from '../core/kv';
import { ui } from '../state.svelte';

export type Appearance = 'auto' | 'light' | 'dark';
/** Columns in focus: a number, or 'auto' for as many as fit. */
export type Layout = 'auto' | 1 | 2 | 3;
export interface Settings {
  /** Steps of the size control from the theme's own size (`sizeOf`): carried from theme
   *  to theme, each keeping its own size. */
  step: number;
  layout: Layout;
  /** The theme's id (themes.svelte.ts); its own options live with it. */
  theme: string;
  appearance: Appearance;
  motion: 'system' | 'reduce';
}
/** The sizes the size control steps through. */
export const SIZES = [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 24, 26, 28];
/** The size the text is set at: the theme's own (a phone's: `Theme.size`), three steps up
 *  where the book has a larger screen to itself, then the reader's steps, within the scale.
 *  In its box on a page it is the theme's own on any screen, for one page or two (and
 *  Safari gives a frame its own size as the screen's). Only the layout asks (`metrics`,
 *  which keeps it as `M.fs`). */
export function sizeOf(themeSize: number, step = settings.step): number {
  const larger = !ui.boxed && typeof screen !== 'undefined' && Math.min(screen.width, screen.height) >= 600 ? 3 : 0;
  const i = SIZES.findIndex(s => s >= themeSize);
  return SIZES[Math.max(0, Math.min(SIZES.length - 1, (i < 0 ? SIZES.length - 1 : i) + larger + step))];
}
/** (less motion unless asked for: a key or a tap turns the page at once, as a book's page
 *  is simply there; a hand's drag still carries, and "Less motion" off follows the system) */
const DEFAULTS: Settings = {
  step: 0,
  layout: 'auto',
  theme: 'book',
  appearance: 'auto',
  motion: 'reduce',
};

/** Settings are stored as the changes from DEFAULTS, so "reset" is deleting them; a
 *  setting that no longer exists is left behind as they load. */
const changed = (): Partial<Settings> =>
  Object.fromEntries(Object.entries(kv.get('settings', {})).filter(([k]) => k in DEFAULTS));
export const settings: Settings = $state({ ...DEFAULTS, ...changed() });

/** Other defaults (the page around the book has it set so: hosted.ts): of those that are not what
 *  they were, what the reader has not changed follows. */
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
