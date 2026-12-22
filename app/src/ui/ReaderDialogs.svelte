<script lang="ts">
  /** The reader's own dialogs, each by its id (`ui.dialog`), where the page offers what they
   *  are for. A shell adds its own beside them (the app's: AppDialogs.svelte). */
  import { features } from '../core/embed';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import { editor } from './editor.svelte';
  import Help from './Help.svelte';
  import LinkDialog from './LinkDialog.svelte';
  import NoteDialog from './NoteDialog.svelte';
  import SettingsPanel from './SettingsPanel.svelte';
  import ThemeEditor from './ThemeEditor.svelte';

  let { reader }: { reader: Reader } = $props();
</script>

{#if features.settings && ui.dialog === 'settings'}<SettingsPanel {reader} />{/if}
{#if features.settings && ui.dialog === 'theme' && editor.draft}<ThemeEditor {reader} />{/if}
{#if ui.dialog === 'help'}<Help onclose={() => (ui.dialog = null)} />{/if}
{#if features.highlights && ui.dialog === 'note'}<NoteDialog {reader} />{/if}
{#if features.links && ui.dialog === 'link'}<LinkDialog />{/if}
