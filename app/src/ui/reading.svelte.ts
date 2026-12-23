/** What the page sets up around the reader: the reader and its contents, the colour around
 *  the page, and the look following the appearance chosen. Called while the page starts. */
import type { Core } from '../core/types';
import { untrack } from 'svelte';
import { Reader } from '../reader/reader.svelte';
import { Contents } from '../reader/contents.svelte';
import { kv } from '../core/kv';
import { settings } from '../reader/settings.svelte';
import { resetOptions, setOption, themeById, themes } from '../reader/themes.svelte';
import { fitStats, resetFitStats, residual } from '../reader/verify';
import { ui } from '../state.svelte';

export function reading(core: Core): { reader: Reader; contents: Contents } {
  const reader = new Reader(core);
  const contents = new Contents(reader);
  // the tests drive the reader directly in development builds
  if (import.meta.env.DEV)
    (window as any).__typeset = {
      reader,
      contents,
      ui,
      kv,
      settings,
      themes,
      setOption,
      resetOptions,
      themeById,
      fitStats,
      resetFitStats,
      residual,
    };
  // the colour around the page: at once as the book shows, faded for the large picture
  let wasOpen = false;
  $effect(() => {
    void ui.lightbox;
    const ms = ui.open === wasOpen ? 250 : 0;
    wasOpen = ui.open;
    untrack(() => reader.appearance.paintEdges(ms));
  });
  // the appearance repaints, and only it: a theme, a face or an option
  // waits for its text to be set (`settingsChanged`), which the repaint must not read ahead of
  $effect(() => {
    settings.appearance;
    untrack(() => reader.appearance.themeChanged());
  });
  return { reader, contents };
}
