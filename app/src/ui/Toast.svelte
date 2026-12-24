<script lang="ts">
  /** A short message at the bottom of the window, which disappears after a few seconds. */
  import { ui } from '../state.svelte';
</script>

<div class={['toast lift r12', { show: ui.toastOn }]} role="status" aria-live="polite">{ui.toast}</div>

<style>
  .toast {
    /* It is centred by its margins, so that a long message can use the width of the window. Any
       word may break, because messages can contain file names. */
    position: absolute;
    left: 0;
    right: 0;
    margin: 0 auto;
    width: fit-content;
    bottom: calc(24px + max(var(--edge-bottom), var(--kb, 0px)));
    z-index: 60;
    transform: translateY(12px);
    opacity: 0;
    overflow-wrap: anywhere;
    padding: 12px 18px;
    border-radius: var(--r-m);
    max-width: min(620px, calc(100% - 32px));
    box-sizing: border-box;
    background: var(--ink);
    color: var(--surface);
    font: 600 var(--t-m) / 1.35 var(--f-ui);
    transition:
      opacity var(--calm),
      transform var(--calm);
    pointer-events: none;
    text-align: center;
  }
  .toast.show {
    opacity: 1;
    transform: none;
  }
</style>
