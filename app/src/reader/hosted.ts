/** How the page around the book has it set: what the reader starts from, in place of our
 *  defaults, as the book opens and whenever the page changes it. What they have changed
 *  themselves stays theirs. All of it is for the visit, never kept (`themes`, settings'
 *  `startFrom`). */
import type { EmbedOptions } from '../core/embed';
import { settings, startFrom } from './settings.svelte';
import { BUILTIN, onPaper, themeById, themes } from './themes.svelte';
import { parseTheme } from './themefile';

/** What the page has asked for, and the theme it last named, by its attribute or by
 *  `setTheme`: whichever came later. */
let asked: EmbedOptions | null = null,
  theme = BUILTIN[0].id;

/** The book as the page's attributes have it. True if its text has to be set again for it;
 *  otherwise only its colours changed. */
export function setAs(o: EmbedOptions): boolean {
  const named = asked?.theme;
  asked = o;
  if (o.theme !== named) theme = o.theme === undefined ? BUILTIN[0].id : (known(o.theme) ?? BUILTIN[0].id);
  return apply(o);
}

/** The page's theme, by its name or one it made (`typeset-theme/1`, checked as any theme file
 *  is): shown whatever the reader chose before. False if it is neither. */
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
  // (its own paper: the theme it named, on that paper, read light or dark as the paper is; a
  // theme the page made has the paper it says)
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
    console.warn(`typeset.js: theme="${name}" is left out: it takes ${BUILTIN.map(t => `"${t.id}"`).join(' or ')}.`);
    return null;
  }
  themes.mine = null;
  return name;
}

function made(t: unknown): string | null {
  const parsed = t && typeof t === 'object' ? parseTheme(JSON.stringify(t)) : { error: 'This is not a theme.' };
  if ('error' in parsed) {
    console.warn(`typeset.js: the theme given is left out: ${parsed.error}`);
    return null;
  }
  themes.mine = { ...parsed.theme, id: 'page' };
  return themes.mine.id;
}
