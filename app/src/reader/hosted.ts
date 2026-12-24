/** Applies the settings that the host page gives. They act as the defaults: a setting that the user
 *  has changed keeps the user's value. They last for the visit and are never stored. */
import { either, ignored, type EmbedOptions } from '../core/embed';
import { settings, startFrom } from './settings.svelte';
import { BUILTIN, onPaper, themeById, themes } from './themes.svelte';
import { parseTheme } from './themefile';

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
 *  object (`typeset-theme/1`), which is checked as a theme file is. It replaces the theme that the
 *  user chose. Returns false if the theme is not valid. */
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
  // The page's paper replaces the paper of a built-in theme, which is then shown light or dark to
  // match. A theme object has its own paper.
  const on = o.paper && theme !== themes.mine?.id ? onPaper(themeById(theme), o.paper) : null;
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
  const parsed = t && typeof t === 'object' ? parseTheme(JSON.stringify(t)) : { error: 'This is not a theme.' };
  if ('error' in parsed) {
    console.warn(`typeset.js: ignoring the theme given to setTheme(). ${parsed.error}`);
    return null;
  }
  themes.mine = { ...parsed.theme, id: 'page' };
  return themes.mine.id;
}
