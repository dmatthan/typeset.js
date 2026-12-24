/** The theme that is being made or edited in the theme dialog (ThemeEditor.svelte). */
import { optionsOf, type Theme } from '../reader/themes.svelte';
import { STOCK } from '../reader/palette';

class Editor {
  draft = $state<Theme | null>(null);
  isNew = $state(true);
  notes = $state<string[]>([]);

  /** Starts editing `base`. A new theme starts as a copy of `base` that includes the user's changes
   *  to its options, except the typeface. */
  start(base: Theme, isNew: boolean) {
    const b = $state.snapshot(base) as Theme;
    this.isNew = isNew;
    this.notes = [];
    this.draft = isNew
      ? {
          ...b,
          id: 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          name: 'My theme',
          options: { ...optionsOf(base) },
          light: b.light ?? { ...STOCK.light },
          dark: b.dark ?? { ...STOCK.dark },
        }
      : b;
  }
}
export const editor = new Editor();
