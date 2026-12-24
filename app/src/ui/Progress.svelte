<script lang="ts">
  /** The page numbers and the progress line, in the band under the text, which geometry.ts keeps
   *  free. A page is a column, and pages are counted over the whole book.
   *
   *  While the controls are hidden, each column has its page number under it. While they are shown,
   *  there is a line for the whole book instead, with "N of Total" under it. Dragging the line, or
   *  its arrow keys, moves through the book: the page and the chapter are shown during the drag,
   *  and the book moves when it ends. The drag is relative to where the press began, and a press
   *  without a drag does nothing. A plain range input would go to the point pressed, so one
   *  accidental tap would jump far into the book.
   *
   *  While the text is laid out again (`ui.settling`), the numbers stay as they were until the
   *  whole book is laid out, because before that they are estimates.
   *
   *  When the book is in its box there are also arrows for the previous and next page. They are in
   *  this band so that they do not take width from the text. */
  import Icon from './Icon.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { embedOpts } from '../core/embed';
  import { slot } from '../reader/geometry';
  import { ui } from '../state.svelte';

  let { reader, shown, el = $bindable() }: { reader: Reader; shown: boolean; el?: HTMLElement } = $props();
  let dragging = $state(false),
    at = $state(0);
  let line: HTMLInputElement | undefined = $state();
  // A press on the line: where it began, and the page at that time. It becomes a drag once it has
  // moved by SLOP px, because a finger does not hold still.
  const SLOP = 8;
  let press: { x: number; from: number; id: number } | null = null;
  function down(e: PointerEvent) {
    if (e.button > 0 || !line) return;
    press = { x: e.clientX, from: page - 1, id: e.pointerId };
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
  }
  function move(e: PointerEvent) {
    if (!press || e.pointerId !== press.id || !line) return;
    // The line runs in the direction of the pages.
    const dx = (e.clientX - press.x) * (ui.rtl ? -1 : 1);
    if (!dragging && Math.abs(dx) < SLOP) return;
    dragging = true;
    at = Math.max(
      0,
      Math.min(pages - 1, Math.round(press.from + (dx / line.getBoundingClientRect().width) * (pages - 1))),
    );
  }
  function up(e: PointerEvent) {
    if (!press || e.pointerId !== press.id) return;
    const went = dragging;
    press = null;
    dragging = false;
    if (went) void reader.travelTo(at);
  }
  const cancel = () => {
    press = null;
    dragging = false;
  };
  /** In a book that is read from right to left, the Left arrow goes forward. The range inputs of
   *  browsers do this themselves, except Safari's, where Left always goes back. */
  function sideways(e: KeyboardEvent) {
    const way = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
    if (!ui.rtl || !way || !line || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    line.stepUp(way);
    void reader.travelTo(+line.value);
  }
  let kept = $state({ page: 0, pages: 0 });
  $effect(() => {
    if (!ui.settling) kept = { page: ui.page, pages: ui.pages };
  });
  const page = $derived(ui.settling ? kept.page : ui.page),
    pages = $derived(ui.settling ? kept.pages : ui.pages);
  const first = $derived(dragging ? at + 1 : page);
  const last = $derived(Math.min(pages, first + ui.cols - 1));
  const where = $derived(dragging ? reader.headFor(at) : ui.runhead);
  const fill = $derived(pages > 1 ? ((first - 1) / (pages - 1)) * 100 : 0);
  // The middle of each column in view, in px, for its page number.
  const mids = $derived.by(() => {
    ui.layoutVersion;
    ui.cols;
    const M = reader.M;
    return M ? Array.from({ length: M.N }, (_, i) => slot(M, i) + M.colW / 2) : [];
  });
  // The arrows are at the two ends of a capsule, with the progress line between them.
  // - While the controls are shown, the capsule has the same background and height as the round
  //   buttons in the corners, and is level with them. While reading, only the arrows and the page
  //   numbers are shown, in the same places.
  // - It keeps clear of the buttons in the corners (12 px from the edge, 44 px wide, with 8 px
  //   between), and does not reach the page numbers beside it. For two pages it is no longer than
  //   for one, so that the arrows are not far apart.
  // - A box narrower than 280 px has no capsule.
  const LONG = 300,
    CLEAR = 64,
    ARROW = 44;
  const capsule = $derived.by(() => {
    ui.layoutVersion;
    const W = reader.M?.W ?? 0;
    if (!embedOpts.features.arrows || ui.place !== 'box' || W < 280 || !mids.length) return null;
    const mid = (mids[0] + mids.at(-1)!) / 2;
    // The distances from the middle to the page numbers beside it. The capsule ends 26 px before
    // them, which is half the width of a number and some space.
    const beside = mids.map(x => Math.abs(x - mid)).filter(d => d > 1);
    const width = Math.min(LONG, W - 2 * CLEAR, ...beside.map(d => 2 * (d - 26)));
    return { mid, width, line: width - 2 * (ARROW + 4) };
  });
</script>

<div class={['progress', { shown: shown || dragging }]} bind:this={el}>
  {#if capsule}
    <div class="capsule" style:left="{capsule.mid}px" style:width="{capsule.width}px">
      <!-- The arrows move by one column, like the arrow keys. -->
      {#each ['left', 'right'] as const as side (side)}
        {const on = $derived((side === 'right') !== ui.rtl)}
        {const name = $derived(on ? 'Next page' : 'Previous page')}
        <button
          class={['arrow', side, { gone: dragging }]}
          onclick={() => reader.step(on ? 1 : -1, 1)}
          disabled={on ? ui.page + ui.cols - 1 >= ui.pages : ui.page <= 1}
          aria-label={name}
          title="{name} ({side === 'left' ? '←' : '→'})"
        >
          <Icon sign={side} />
        </button>
      {/each}
    </div>
  {/if}
  <!-- Nothing is shown until the number of pages is known. -->
  {#if pages}
    {#each mids as x, i}{#if page + i <= pages}<span class="pn" style:left="{x}px" aria-hidden="true">
          {page + i}
        </span>{/if}{/each}
    <!-- The grip is the area to press, which is larger than the line in it. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="grip"
      style:width={capsule && `${capsule.line}px`}
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={cancel}
    >
      <input
        type="range"
        dir={ui.rtl ? 'rtl' : 'ltr'}
        bind:this={line}
        class={{ held: dragging }}
        min="0"
        max={pages - 1}
        value={dragging ? at : page - 1}
        style:--fill="{fill}%"
        style:--on={ui.rtl ? '270deg' : '90deg'}
        aria-label="Place in the book"
        aria-valuetext="Page {first} of {pages}{where ? `, ${where}` : ''}"
        onkeydown={sideways}
        oninput={e => {
          dragging = true;
          at = +e.currentTarget.value;
        }}
        onchange={e => {
          dragging = false;
          void reader.travelTo(+e.currentTarget.value);
        }}
      />
    </div>
    <p class="where" style:max-width={capsule && `${capsule.width - 28}px`}>
      {first === last ? first : `${first}–${last}`} of {pages}{dragging && where ? ` · ${where}` : ''}
    </p>
  {/if}
</div>

<style>
  /* The band under the text. The page numbers are at the middle of its height. */
  .progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: var(--edge-bottom);
    /* In a box, the buttons in the corners are `--pad` farther from its edges. This is level with
       those buttons. */
    height: max(var(--foot, 52px), min(2 * (var(--pad, 0px) + 26px), var(--foot, 52px) + var(--pad, 0px)));
    z-index: 4;
    pointer-events: none;
    font: 500 13px/1 var(--f-ui);
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  /* These fade out and are then hidden: `visibility` changes at the end of the transition. */
  .pn,
  .where,
  input {
    position: absolute;
    top: 50%;
    transition:
      opacity var(--calm) ease,
      visibility var(--calm),
      translate var(--calm) ease;
  }
  .pn {
    translate: -50% -50%;
  }
  .capsule {
    position: absolute;
    top: 50%;
    translate: -50% -50%;
    height: 40px;
    border-radius: 22px;
    transition:
      background-color var(--calm) ease,
      box-shadow var(--calm) ease;
  }
  :global(.touchui) .capsule {
    height: 44px;
  }
  .shown .capsule {
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--rule);
    pointer-events: auto;
  }
  /* Only the colour of the icon changes on hover. The area to press is larger than the icon. On a
     touch screen it extends into the corner while the button there is hidden. */
  .arrow {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 44px;
    padding: 0;
    appearance: none;
    border: 0;
    border-radius: 22px;
    background: none;
    display: grid;
    place-items: center;
    color: var(--ink-3);
    cursor: pointer;
    pointer-events: auto;
    -webkit-tap-highlight-color: transparent;
    transition:
      color var(--calm),
      opacity var(--quick);
  }
  /* During a drag the arrows are hidden, because the label then also has the chapter's name. */
  .arrow.gone {
    opacity: 0;
    pointer-events: none;
  }
  .arrow.left {
    left: 0;
  }
  .arrow.right {
    right: 0;
  }
  .arrow::after {
    content: '';
    position: absolute;
    inset: -12px 0;
  }
  :global(.touchui) .progress:not(.shown) .arrow.left::after {
    left: -64px;
  }
  :global(.touchui) .progress:not(.shown) .arrow.right::after {
    right: -64px;
  }
  .shown .arrow {
    color: var(--ink-2);
  }
  :global(html:not(.touchui)) .arrow:hover:not(:disabled),
  .arrow:active:not(:disabled) {
    color: var(--ink);
  }
  .arrow:focus-visible {
    outline-offset: -3px;
  }
  .arrow:disabled {
    opacity: 0.35;
    cursor: default;
  }
  /* While the controls are shown, the line is where the numbers were. The numbers move down and
     fade out as "N of Total" fades in at the same place. */
  .shown .pn {
    translate: -50% calc(-50% + 8px);
  }
  .where {
    left: 50%;
    translate: -50% -50%;
    margin: 0;
    max-width: calc(100% - 32px);
    /* The element is clipped for the ellipsis. At a line height of 1 that cuts off the bottom of a
       g. */
    line-height: 1.4;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    opacity: 0;
    visibility: hidden;
  }
  /* The input is there for the keyboard and for screen readers. A pointer uses the grip, which has
     the height of the whole band. */
  input {
    left: 0;
    translate: 0 calc(-50% - 8px);
    width: 100%;
    height: 16px;
    margin: 0;
    background: none;
    appearance: none;
    -webkit-appearance: none;
    opacity: 0;
    pointer-events: none;
    /* The line, filled up to `--fill`. It is a variable because the track needs a separate rule for
       each browser engine below: an engine drops a rule that names the other's pseudo-element. */
    --track: linear-gradient(
      var(--on),
      color-mix(in oklab, var(--ink) 35%, transparent) var(--fill),
      color-mix(in oklab, var(--ink) 9%, transparent) var(--fill)
    );
  }
  .grip {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    translate: -50%;
    width: min(280px, 60%);
    touch-action: none;
    cursor: grab;
  }
  .shown .grip {
    pointer-events: auto;
  }
  .grip:active {
    cursor: grabbing;
  }
  .shown .pn {
    opacity: 0;
    visibility: hidden;
  }
  .shown .where,
  .shown input,
  :global(html.keyed) input:focus-visible {
    opacity: 1;
    visibility: visible;
  }
  .shown .where {
    translate: -50% calc(-50% + 8px);
  }
  /* The line is 2 px high. Its handle is visible only while it is held, hovered or focused. */
  input::-webkit-slider-runnable-track {
    height: 2px;
    border-radius: 1px;
    background: var(--track);
  }
  input::-moz-range-track {
    height: 2px;
    border-radius: 1px;
    background: var(--track);
  }
  input::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 12px;
    height: 12px;
    margin-top: -5px;
    border-radius: 6px;
    background: var(--surface);
    box-shadow: 0 0 0 1px color-mix(in oklab, var(--ink) 25%, transparent);
    opacity: 0;
    transition: opacity var(--quick);
  }
  input::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border: 0;
    border-radius: 6px;
    background: var(--surface);
    box-shadow: 0 0 0 1px color-mix(in oklab, var(--ink) 25%, transparent);
    opacity: 0;
    transition: opacity var(--quick);
  }
  .grip:hover input::-webkit-slider-thumb,
  input.held::-webkit-slider-thumb,
  :global(html.keyed) input:focus-visible::-webkit-slider-thumb {
    opacity: 1;
  }
  .grip:hover input::-moz-range-thumb,
  input.held::-moz-range-thumb,
  :global(html.keyed) input:focus-visible::-moz-range-thumb {
    opacity: 1;
  }
  /* The focus ring is on the handle. Around the input it would be a box as wide as the line. */
  :global(html.keyed) input:focus-visible {
    outline: none;
  }
  :global(html.keyed) input:focus-visible::-webkit-slider-thumb {
    box-shadow: 0 0 0 2px var(--focus);
  }
  :global(html.keyed) input:focus-visible::-moz-range-thumb {
    box-shadow: 0 0 0 2px var(--focus);
  }
</style>
