<script lang="ts">
  /** A dialog: a card over the page (from the foot on a phone), focus kept in it, Escape
   *  or a press beside it closing it. */
  import type { Snippet } from 'svelte';
  import { onMount } from 'svelte';
  import { wrapTab } from './focus';

  let {
    label,
    onclose,
    onkey,
    children,
    wide = false,
  }: {
    label: string;
    onclose: () => void;
    onkey?: (e: KeyboardEvent) => boolean;
    children: Snippet;
    wide?: boolean;
  } = $props();
  let dialog: HTMLElement;
  let shown = $state(false);
  /** A press begun beside the dialog: only that puts it away (a touch screen's click for the
   *  tap that opened the dialog comes after it is there, onto the backdrop, and must not close
   *  it again). */
  let pressed = false;
  const prev = document.activeElement as HTMLElement | null;

  onMount(() => {
    const first =
      dialog.querySelector<HTMLElement>('[data-autofocus]') ||
      dialog.querySelector<HTMLElement>('button, input, [tabindex="0"]');
    first?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      shown = true;
      // a dialog opened from another (a book's dialog, then Share) is mounted before the
      // other gives focus back to what opened it: the focus is taken back here
      if (!dialog.contains(document.activeElement)) first?.focus({ preventScroll: true });
    });
    // focus outside the dialog (the control it was on went away, or the page took it)
    // still closes it with Escape
    const lost = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !dialog.contains(document.activeElement)) {
        e.preventDefault();
        onclose();
      }
    };
    addEventListener('keydown', lost);
    return () => {
      removeEventListener('keydown', lost);
      prev?.focus?.({ preventScroll: true });
    };
  });

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
      return;
    }
    if (e.key === 'Tab') {
      wrapTab(e, dialog);
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && onkey?.(e)) e.preventDefault();
  }
</script>

<div class={['wrap', { in: shown }]}>
  <div
    class="back"
    onpointerdown={() => (pressed = true)}
    onclick={() => {
      if (pressed) onclose();
      pressed = false;
    }}
    aria-hidden="true"
  ></div>
  <div
    class={['dialog lift', { wide }]}
    bind:this={dialog}
    role="dialog"
    aria-modal="true"
    aria-label={label}
    tabindex="-1"
    onkeydown={keydown}
  >
    <div class="scroll">{@render children()}</div>
  </div>
</div>

<style>
  /* (one row the height of the window: a dialog's max-height is a share of it; in a row
     sized by its content the share meant nothing, and a long dialog ran off the screen;
     one column the width of the window, likewise: content wider than a small phone
     shrinks or wraps rather than widening the dialog past the screen) */
  .wrap {
    position: absolute;
    inset: var(--vv-top, 0px) 0 var(--kb, 0px) 0;
    z-index: 50;
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    grid-template-columns: minmax(0, 1fr);
    align-items: end;
    justify-items: center;
  }
  .back {
    position: absolute;
    inset: 0;
    background: var(--scrim);
    opacity: 0;
    transition: opacity var(--calm);
  }
  .dialog {
    position: relative;
    box-sizing: border-box;
    width: min(100%, 500px);
    max-height: calc(100% - max(24px, env(safe-area-inset-top) + 12px));
    display: flex;
    flex-direction: column;
    background: var(--dialog);
    color: var(--ink);
    border-radius: var(--r-l) var(--r-l) 0 0;
    transform: translateY(20px);
    opacity: 0;
    transition:
      transform var(--calm) cubic-bezier(0.2, 0.8, 0.2, 1),
      opacity var(--calm);
    outline: none;
  }
  .scroll {
    min-height: 0;
    border-radius: inherit;
    overflow-y: auto;
    overflow-x: hidden;
    touch-action: pan-y;
    overscroll-behavior: contain;
    padding: 24px 22px calc(22px + env(safe-area-inset-bottom));
    display: grid;
    /* (each row its whole height, in a low window too: one that scrolls of itself, a note's
       quoted words, was pressed down to nothing before the dialog scrolled) */
    grid-auto-rows: max-content;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  .dialog.wide {
    width: min(100%, 720px);
  }
  .in .dialog {
    transform: none;
    opacity: 1;
  }
  .in .back {
    opacity: 1;
  }
  @media (max-width: 640px) {
    .scroll {
      padding: 20px 18px calc(18px + env(safe-area-inset-bottom));
      gap: 16px;
    }
  }
  @media (min-width: 640px) {
    .wrap {
      align-items: center;
    }
    .dialog {
      border-radius: var(--r-l);
    }
    .scroll {
      padding: 28px 28px 24px;
    }
  }
  .dialog :global(.eyebrow) {
    margin: 0;
    font: 600 var(--t-s) / 1.2 var(--f-ui);
    color: var(--ink-3);
  }
  .dialog :global(h2) {
    margin: 6px 0 0;
    font: 650 var(--t-xl) / 1.2 var(--f-ui);
    letter-spacing: -0.01em;
    color: var(--ink);
    text-wrap: balance;
  }
  .dialog :global(.where) {
    margin: 6px 0 0;
    font: 500 var(--t-m) / 1.45 var(--f-ui);
    color: var(--ink-2);
  }
  .dialog :global(.group) {
    display: grid;
    gap: 6px;
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
  }
  .dialog :global(.legend) {
    padding: 0;
    margin: 0 0 4px;
    font: 650 var(--t-s) / 1.2 var(--f-ui);
    color: var(--ink-2);
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .dialog :global(.opt) {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 14px;
    padding: 11px 12px;
    border-radius: var(--r-m);
    cursor: pointer;
  }
  :global(html:not(.touchui)) .dialog :global(.opt:hover) {
    background: var(--hover);
  }
  .dialog :global(.opt input) {
    appearance: none;
    margin: 0;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 2px solid var(--ink-3);
    display: grid;
    place-content: center;
  }
  .dialog :global(.opt input::before) {
    content: '';
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
    transform: scale(0);
    transition: transform var(--quick);
  }
  .dialog :global(.opt input:checked) {
    border-color: var(--accent);
  }
  .dialog :global(.opt input:checked::before) {
    transform: scale(1);
  }
  .dialog :global(.o-t) {
    font: 600 var(--t-m) / 1.3 var(--f-ui);
  }
  .dialog :global(.o-m) {
    font: 500 var(--t-s) / 1.3 var(--f-ui);
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .dialog :global(.tog) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 16px;
    padding: 8px 2px;
    cursor: pointer;
  }
  .dialog :global(.t-t) {
    font: 600 var(--t-m) / 1.3 var(--f-ui);
  }
  .dialog :global(.t-m) {
    display: block;
    font: 500 var(--t-s) / 1.4 var(--f-ui);
    color: var(--ink-3);
    margin-top: 2px;
  }
  .dialog :global(.tog input) {
    appearance: none;
    margin: 0;
    width: 46px;
    height: 28px;
    border-radius: 14px;
    background: var(--rule);
    position: relative;
    cursor: pointer;
    transition: background-color var(--quick);
  }
  .dialog :global(.tog input::after) {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: 0 1px 3px oklch(0 0 0 / 0.25);
    transition: transform var(--quick);
  }
  .dialog :global(.tog input:checked) {
    background: var(--accent);
  }
  .dialog :global(.tog input:checked::after) {
    transform: translateX(18px);
  }
  .dialog :global(.acts) {
    display: grid;
    gap: 8px;
  }
  .dialog :global(.acts.two) {
    grid-template-columns: 1fr 1fr;
  }
  /* a field with its button beside it */
  .dialog :global(.new) {
    display: flex;
    gap: 8px;
    margin-top: 8px;
  }
  .dialog :global(.new input) {
    flex: 1;
    min-width: 0;
    width: 0;
  }
  .dialog :global(.chips) {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .dialog :global(.chip) {
    appearance: none;
    cursor: pointer;
    border: 1.5px solid var(--rule);
    background: transparent;
    color: var(--ink-2);
    border-radius: var(--r-m);
    min-height: 42px;
    padding: 0 14px;
    font: 600 var(--t-m) / 1 var(--f-ui);
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .dialog :global(.chip[aria-pressed='true']) {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--wash);
  }
  .dialog :global(.hint) {
    font: 500 var(--t-s) / 1.5 var(--f-ui);
    color: var(--ink-3);
    margin: 0;
  }
  .dialog :global(.reset) {
    appearance: none;
    border: 0;
    background: none;
    cursor: pointer;
    padding: 0;
    font: 600 var(--t-s) / 1.2 var(--f-ui);
    color: var(--accent);
  }
</style>
