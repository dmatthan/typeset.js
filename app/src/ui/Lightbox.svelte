<script lang="ts">
  /** An enlarged picture. It grows from its place on the page to the middle of the window, over a
   *  darkened page, and shrinks back when it is closed. Only `transform` and `opacity` are
   *  animated, which the browser does without repainting. */
  import { onMount } from 'svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import { reduceMotion } from '../reader/settings.svelte';
  import { RICH } from '../reader/rich';

  let { reader }: { reader: Reader } = $props();
  const { i, rect } = ui.lightbox!;
  // svelte-ignore state_referenced_locally
  const [iw, ih, alt, mime] = reader.book.images[i] ?? [1, 1, '', ''];
  // A rich block (reader/rich.ts) is dark ink on a transparent background, so it is shown on a card
  // of paper. Its description is its whole text, which would be too long for a caption.
  const rich = mime === RICH;
  // svelte-ignore state_referenced_locally
  const src = reader.images.src(i);
  let shown = $state(false);
  let leaving = $state(false);

  let vw = $state(innerWidth),
    vh = $state(innerHeight);
  const capH = alt ? 56 : 0;
  // The scale fits the window, and is at most twice the image's own size.
  const k = $derived(Math.min((vw * 0.92) / iw, (vh * 0.88 - capH) / ih, 2));
  const tw = $derived(iw * k),
    th = $derived(ih * k),
    tx = $derived((vw - tw) / 2),
    ty = $derived((vh - capH - th) / 2);
  /** The figures on the page that show this image. */
  const figures = () => [...document.querySelectorAll<HTMLElement>(`.col figure.img[data-i="${i}"]`)];
  let at = $state.raw(rect);
  const from = $derived(`translate(${at.x - tx}px, ${at.y - ty}px) scale(${at.width / tw}, ${at.height / th})`);

  /** Set by a press on the picture. A click closes it only after such a press: on a touch screen,
   *  the click of the tap that opened the picture arrives when it is already shown. */
  let pressed = false;
  function close() {
    if (leaving) return;
    leaving = true;
    // The text may have been laid out again since, if the window was resized.
    at =
      figures()
        .map(f => f.getBoundingClientRect())
        .find(r => r.right > 0 && r.left < vw) ?? at;
    shown = false;
    setTimeout(() => (ui.lightbox = null), reduceMotion() ? 0 : 280);
  }
  // The image on the page is hidden while the enlarged one is shown, so that it seems to move out
  // of the page and back.
  const onPage = figures();
  onMount(() => {
    for (const f of onPage) f.style.visibility = 'hidden';
    requestAnimationFrame(() => requestAnimationFrame(() => (shown = true)));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      for (const f of onPage) f.style.visibility = '';
    };
  });
</script>

<svelte:window bind:innerWidth={vw} bind:innerHeight={vh} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  class={['lb', { shown, rich, reduced: reduceMotion() }]}
  role="dialog"
  aria-label={rich ? 'Figure' : alt || 'Image'}
  tabindex="-1"
  onpointerdown={() => (pressed = true)}
  onclick={() => {
    if (pressed) close();
    pressed = false;
  }}
>
  <div class="scrim"></div>
  {#if rich}<div class="card" style="left:{tx - 20}px;top:{ty - 20}px;width:{tw + 40}px;height:{th + 40}px"></div>{/if}
  <!-- `data-i` is for a picture whose URL is not known yet (reader/images.ts). -->
  <img
    {src}
    {alt}
    data-i={i}
    lang={ui.lang}
    style="left:{tx}px;top:{ty}px;width:{tw}px;height:{th}px;transform:{shown ? 'none' : from}"
  />
  {#if alt && !rich}<p class="cap" lang={ui.lang} style="top:{ty + th + 16}px">{alt}</p>{/if}
</div>

<style>
  .lb {
    position: fixed;
    inset: 0;
    z-index: 80;
    cursor: zoom-out;
  }
  .scrim {
    position: absolute;
    inset: 0;
    opacity: 0;
    transition: opacity var(--calm) ease;
    background: radial-gradient(
      ellipse at 50% 46%,
      oklch(0.13 0.008 260 / 0.84) 0%,
      oklch(0.09 0.008 260 / 0.92) 60%,
      oklch(0.05 0.008 260 / 0.97) 100%
    );
  }
  img {
    position: absolute;
    transform-origin: 0 0;
    border-radius: var(--r-xs);
    will-change: transform;
    transition: transform var(--calm) cubic-bezier(0.2, 0.8, 0.2, 1);
    box-shadow: 0 0 0 1px oklch(1 0 0 / 0.06);
    object-fit: contain;
    image-rendering: auto;
    /* Line art is often transparent, so it gets the paper as its background. */
    background: var(--paper);
  }
  .cap {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    width: min(720px, 86vw);
    margin: 0;
    text-align: center;
    font: 500 14px/1.45 var(--f-ui);
    color: oklch(0.92 0.005 260 / 0.82);
    opacity: 0;
    transition: opacity var(--quick) ease var(--quick);
  }
  .shown .scrim {
    opacity: 1;
  }
  .shown .cap {
    opacity: 1;
  }
  .reduced img,
  .reduced .scrim,
  .reduced .cap {
    transition: none;
  }
  /* The card behind a rich block. The block's dark ink is inverted on dark paper, as on the page
     (reader.css). */
  .card {
    position: absolute;
    border-radius: var(--r-l);
    background: var(--paper);
    opacity: 0;
    transition: opacity var(--calm) ease;
  }
  .shown .card {
    opacity: 1;
  }
  .lb.rich img {
    background: none;
    box-shadow: none;
  }
  :global(.dark-paper) .lb.rich img {
    filter: invert(1) hue-rotate(180deg);
  }
</style>
