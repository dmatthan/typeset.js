/** The reader's keyboard shortcuts, without those that the page has turned off (`features`). The
 *  keys that turn pages or choose paragraphs are in reader/input.ts. Help.svelte lists all keys. */
import { embedOpts, features, tellPage, type Features } from '../core/embed';
import { shell } from '../core/shell';
import type { Contents } from '../reader/contents.svelte';
import type { Reader } from '../reader/reader.svelte';
import { settings, save, type Layout } from '../reader/settings.svelte';
import { ui, toast } from '../state.svelte';

/** What the shortcuts act on. The menu of a selection and the search bar exist only while shown. */
export interface Keyed {
  reader: Reader;
  contents: Contents;
  chip?: { key(e: KeyboardEvent): boolean };
  findBar?: { refocus(): void };
}

/** Whether the focus is in a text field, which handles its own keys. */
export const typing = (t: EventTarget | null) => !!(t as Element)?.closest?.('textarea, input, [contenteditable]');

/** Makes the book one step larger: from its box to the page's window, which the page does, and from
 *  there to the browser's full screen. From full screen it returns to the window. An iframe on an
 *  iPhone has no full screen. */
export function bigger() {
  if (ui.place === 'box') tellPage('expand');
  else if (ui.place === 'screen' || document.fullscreenEnabled) void shell.toggleFullscreen();
}
/** The name of what `bigger` would do, for its button. Null if it would do nothing. */
export function biggerName(): string | null {
  if (embedOpts.ui !== 'full') return null;
  return ui.place === 'box'
    ? 'Expand'
    : ui.place === 'screen'
      ? 'Leave full screen'
      : document.fullscreenEnabled
        ? 'Full screen'
        : null;
}
/** Closes the enlarged book: leaves full screen, and asks the page to put the book back in its box.
 *  The page removes a book that was opened with open(). */
export function closeOut() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  tellPage('close');
}

export function openFind(k: Keyed) {
  if (!features.find) return;
  k.contents.close();
  ui.dialog = null;
  ui.chip = null;
  if (k.reader.finder.open) k.findBar?.refocus();
  else k.reader.finder.show();
}

const ORDER: Layout[] = ['auto', 1, 2, 3];
const NAMES = ['one column', 'two columns', 'three columns'];
async function cycleLayout(reader: Reader) {
  settings.layout = ORDER[(ORDER.indexOf(settings.layout) + 1) % ORDER.length];
  save();
  await reader.settingsChanged();
  const name = NAMES[ui.cols - 1];
  toast(
    settings.layout === 'auto'
      ? `Auto: ${name}`
      : ui.colsReduced
        ? `Not enough width for ${NAMES[(settings.layout as number) - 1]}; showing ${name}`
        : name[0].toUpperCase() + name.slice(1),
  );
}

/** The shortcuts of the interface, each with the feature that it needs. Letters can be capitals. */
const KEYS: Partial<Record<string, { need?: keyof Features; run: (k: Keyed) => void }>> = {
  m: { need: 'contents', run: k => k.contents.open() },
  b: { need: 'highlights', run: k => k.reader.bookmarks.toggle() },
  Backspace: { run: k => k.reader.goBack() },
  ']': { run: k => k.contents.chapter(1) },
  '[': { run: k => k.contents.chapter(-1) },
  s: { need: 'settings', run: () => (ui.dialog = 'settings') },
  '?': { need: 'help', run: () => (ui.dialog = 'help') },
  '/': { need: 'find', run: openFind },
  v: { need: 'highlights', run: k => k.reader.cursor.start() },
  c: { need: 'settings', run: k => void cycleLayout(k.reader) },
};

/** Handles a key, and returns whether it was used. The caller then prevents the browser's default.
 *  An enlarged picture handles all keys itself (Lightbox.svelte). In a text field only Ctrl+F and
 *  Escape are used, and Escape leaves the field. An open dialog, the contents and the menu of a
 *  selection handle their own keys. Other keys go to reader/input.ts first, then to `KEYS`. */
export function readerKey(e: KeyboardEvent, k: Keyed): boolean {
  if (e.metaKey || e.altKey || ui.lightbox) return false;
  if (e.ctrlKey) {
    const find = (e.key === 'f' || e.key === 'F') && ui.open && features.find;
    if (find) openFind(k);
    return find;
  }
  if (typing(e.target)) {
    if (e.key !== 'Escape') return false;
    (e.target as HTMLElement).blur();
    k.reader.stage?.focus({ preventScroll: true });
    return true;
  }
  if (features.fullscreen && (e.key === 'F11' || (e.key === 'f' && !ui.dialog))) {
    bigger();
    return true;
  }
  if (ui.dialog || !ui.open) return false;
  if (ui.contents) return k.contents.key(e);
  if (ui.chip) return !!k.chip?.key(e);
  if (k.reader.input.key(e)) return true;
  // If there is nothing else to close, Escape returns the book from the window to its box.
  if (e.key === 'Escape' && ui.place === 'window') {
    closeOut();
    return true;
  }
  const key = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!key || (key.need && !features[key.need])) return false;
  key.run(k);
  return true;
}
