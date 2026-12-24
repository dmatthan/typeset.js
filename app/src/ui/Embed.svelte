<script lang="ts">
  /** The root component: the reader, its keys, and the messages shown over it. */
  import { untrack } from 'svelte';
  import { kv } from '../core/kv';
  import type { Core } from '../core/types';
  import { Contents } from '../reader/contents.svelte';
  import { Host } from '../reader/host';
  import { Reader } from '../reader/reader.svelte';
  import { settings } from '../reader/settings.svelte';
  import { resetOptions, setOption, themeById, themes } from '../reader/themes.svelte';
  import { residual } from '../reader/verify';
  import { ui } from '../state.svelte';
  import type Chip from './Chip.svelte';
  import type FindBar from './FindBar.svelte';
  import { readerKey, type Keyed } from './keys';
  import ReaderView from './ReaderView.svelte';
  import Toast from './Toast.svelte';

  let { core }: { core: Core } = $props();
  // svelte-ignore state_referenced_locally
  const reader = new Reader(core);
  const contents = new Contents(reader);
  const host = new Host(reader);
  // The browser tests and the benches use these, in development builds only.
  if (import.meta.env.DEV)
    Object.assign(window, {
      __typeset: { reader, contents, ui, kv, settings, themes, setOption, resetOptions, themeById, residual },
    });

  let findBar = $state<FindBar>(),
    chip = $state<Chip>();
  const keyed: Keyed = {
    reader,
    contents,
    get chip() {
      return chip;
    },
    get findBar() {
      return findBar;
    },
  };

  let error = $state<string>();
  void host.open().then(e => (error = e));

  $effect(() => {
    if (ui.annVersion) void host.tellHighlights();
  });
  // The colour around the page changes at once when a book opens, and fades for a large picture.
  let wasOpen = false;
  $effect(() => {
    void ui.lightbox;
    const ms = ui.open === wasOpen ? 250 : 0;
    wasOpen = ui.open;
    untrack(() => reader.appearance.paintEdges(ms));
  });
  // Only light and dark are applied here. A change of theme, font or spacing is applied by
  // `settingsChanged`, once the text is laid out for it.
  $effect(() => {
    settings.appearance;
    untrack(() => reader.coloursChanged());
  });
</script>

<svelte:window
  onkeydown={e => {
    if (readerKey(e, keyed)) e.preventDefault();
  }}
  onkeyup={e => reader.input.keyUp(e)}
  onblur={() => reader.input.blur()}
/>

<div class="app">
  {#if error}<p class="failed embed-wait" role="status">{error}</p>{/if}
  <ReaderView {reader} {contents} bind:chip bind:findBar />
  {#if ui.busy}<div class="busy" role="status">{ui.busy}</div>{/if}
  <Toast />
</div>

<style>
  /* `clip`, not `hidden`: an element with hidden overflow can still be scrolled, for instance when
     focus moves to a control at its edge */
  .app {
    position: relative;
    height: 100%;
    overflow: clip;
  }
  /* shown after 0.4 s, so not at all when a book opens quickly */
  .busy {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    font: 600 var(--t-m) / 1 var(--f-ui);
    color: var(--ink-3);
    animation: wait var(--calm) ease-out 0.4s both;
  }
  @keyframes wait {
    from {
      opacity: 0;
    }
  }
</style>
