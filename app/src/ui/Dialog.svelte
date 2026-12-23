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
      // a dialog opened from another is mounted before the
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
  /* one row the height of the window, since a dialog's max-height is a share of its row; and
     one column the width of the window, so that wide content shrinks or wraps on a small
     phone and never widens the dialog past the screen */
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
    max-height: calc(100% - max(24px, var(--edge-top) + 12px));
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
    padding: 24px 22px calc(22px + var(--edge-bottom));
    display: grid;
    /* each row its whole height, in a low window too: else a row that scrolls of itself, such
       as a note's quoted words, is pressed to nothing before the dialog scrolls */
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
      padding: 20px 18px calc(18px + var(--edge-bottom));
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
  .dialog :global(.acts) {
    display: grid;
    gap: 8px;
  }
  .dialog :global(.acts.two) {
    grid-template-columns: 1fr 1fr;
  }
  .dialog :global(.hint) {
    font: 500 var(--t-s) / 1.5 var(--f-ui);
    color: var(--ink-3);
    margin: 0;
  }
</style>
