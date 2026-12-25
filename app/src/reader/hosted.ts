/** Applies the settings that the host page gives. They act as the defaults: a setting that the user
 *  has changed keeps the user's value. They last for the visit and are never stored. */
import { either, ignored, type EmbedOptions } from '../core/embed';
import { customTheme } from './customtheme';
import { settings, startFrom } from './settings.svelte';
import { BUILTIN, onPaper, themeById, themes } from './themes.svelte';

/** The options last given by the page, and the theme it named last, by its attribute or by
 *  `setTheme`. */
let asked: EmbedOptions | null = null,
  theme = BUILTIN[0].id;

/** Applies the page's attributes. Returns true if the text has to be laid out again, false if at
 *  most the colours changed. */
export function setAs(o: EmbedOptions): boolean {
  const named = asked?.theme;
  asked = o;
  if (o.theme !== named) theme = o.theme === undefined ? BUILTIN[0].id : (known(o.theme) ?? BUILTIN[0].id);
  return apply(o);
}

/** Shows the theme that the page passed to `setTheme`: the name of a built-in one, or a theme
 *  object (customtheme.ts). It replaces the theme that the user chose. Returns false if it is not a
 *  theme. */
export function useTheme(t: unknown): boolean {
  const id = typeof t === 'string' ? known(t) : made(t);
  if (!id) return false;
  theme = id;
  if (asked) apply(asked);
  settings.theme = id;
  return true;
}

function apply(o: EmbedOptions): boolean {
  const before = JSON.stringify([settings.step, settings.layout, settings.theme, themes.asked]);
  // The page's paper replaces the paper of the theme, which is then shown light or dark to match.
  // It does not replace a paper given in a theme object.
  const now = themeById(theme);
  const on = o.paper && !now.ownPaper ? onPaper(now, o.paper) : null;
  themes.paper = on && { of: theme, ...on };
  themes.asked = o.options;
  startFrom({
    step: o.size ?? 0,
    layout: o.columns ?? 'auto',
    theme,
    appearance: on ? (on.dark ? 'dark' : 'light') : (o.appearance ?? 'auto'),
  });
  return JSON.stringify([settings.step, settings.layout, settings.theme, themes.asked]) !== before;
}

function known(name: string): string | null {
  if (!BUILTIN.some(t => t.id === name)) {
    ignored('theme', name, either(BUILTIN.map(t => `"${t.id}"`)));
    return null;
  }
  themes.mine = null;
  return name;
}

function made(t: unknown): string | null {
  const theme = customTheme(t);
  if ('error' in theme) {
    console.warn(`typeset.js: ignoring the theme given to setTheme(). ${theme.error}`);
    return null;
  }
  themes.mine = theme;
  return theme.id;
}
