<script lang="ts">
  /** Where the reader is, in the band under the text (geometry.ts keeps it free). While
   *  reading: each column's page number under it, nothing else (a page is a column, counted
   *  over the whole book). With the bar (a tap, the pointer near the top or the foot): a
   *  hairline through the book where the numbers were, and "N of Total" just below it; page
   *  turns bring neither. Dragged (or its arrow keys), the line moves through the book, the
   *  pages and the chapter following; let go, and the reader travels there. Only a drag
   *  moves it, from wherever it is pressed and by as far as the hand goes: a press that
   *  does not move goes nowhere (a range input moves to the point pressed, and one stray
   *  tap was a jump far into the book), as a slider on Apple's devices. While the text
   *  is set again (`ui.settling`) the numbers stay as they were, with the page held over it,
   *  until the whole book's are known (a first pass only estimates the chapters before).
   *  A book in its box on another site's page has quiet arrows about the middle of its foot, so
   *  that a reader there sees at once that it turns: here they are clear of the text and take
   *  nothing from its width. None bigger than the box (the reader as it is meant to be). */
  import type { Reader } from '../reader/reader.svelte';
  import { embedOpts } from '../core/embed';
  import { slot } from '../reader/geometry';
  import { ui } from '../state.svelte';

  let { reader, shown, el = $bindable() }: { reader: Reader; shown: boolean; el?: HTMLElement } = $props();
  let dragging = $state(false),
    at = $state(0);
  let line: HTMLInputElement | undefined = $state();
  // the hand on the line: where it was pressed, and the page then (a drag is a move of
  // more than SLOP, a finger's tremble less)
  const SLOP = 8;
  let press: { x: number; from: number; id: number } | null = null;
  function down(e: PointerEvent) {
    if (e.button > 0 || !line) return;
    press = { x: e.clientX, from: page - 1, id: e.pointerId };
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* (a pointer already gone) */
    }
  }
  function move(e: PointerEvent) {
    if (!press || e.pointerId !== press.id || !line) return;
    // (the line runs the way the pages do)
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
  /** Left goes on where the pages run from the right: Safari's slider, unlike others', takes
   *  Left for less whichever way it runs. */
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
  // under the middle of each column in view (as the layout puts them)
  const mids = $derived.by(() => {
    ui.layoutVersion;
    ui.cols;
    const M = reader.M;
    return M ? Array.from({ length: M.N }, (_, i) => slot(M, i) + M.colW / 2) : [];
  });
  // the arrows stand at the ends of a capsule, the line between them: with the bar it shows as
  // the corners' buttons do, on their surface, as tall and level with them, so that the foot is
  // one row (a circle, the capsule, a circle); while reading, only the arrows and the numbers.
  // It lies clear of the corners (a button 12 px in and 44 wide, 8 between), and nothing in it
  // moves as it comes and goes. It is as long for two pages as for one, in the middle between
  // their numbers and short of them: the arrows are never far apart. None in a box too narrow
  // for the three
  const LONG = 300,
    CLEAR = 64,
    ARROW = 44;
  const capsule = $derived.by(() => {
    ui.layoutVersion;
    const W = reader.M?.W ?? 0;
    if (!embedOpts.features.arrows || ui.place !== 'box' || W < 280 || !mids.length) return null;
    const mid = (mids[0] + mids.at(-1)!) / 2;
    // (a number off the middle, half its own width and some air)
    const beside = mids.map(x => Math.abs(x - mid)).filter(d => d > 1);
    const width = Math.min(LONG, W - 2 * CLEAR, ...beside.map(d => 2 * (d - 26)));
    return { mid, width, line: width - 2 * (ARROW + 4) };
  });
</script>

<div class={['progress', { shown: shown || dragging }]} bind:this={el}>
  <!-- (nothing until the book has pages: a place in nothing means nothing) -->
  {#if pages}
    {#each mids as x, i}{#if page + i <= pages}<span class="pn" style:left="{x}px" aria-hidden="true">
          {page + i}
        </span>{/if}{/each}
    {#if capsule}
      <div class="capsule" style:left="{capsule.mid}px" style:width="{capsule.width}px">
        <!-- (a page at a time, as an arrow key) -->
        {#each ['left', 'right'] as side (side)}
          {const on = $derived((side === 'right') !== ui.rtl)}
          {const name = $derived(on ? 'Next page' : 'Previous page')}
          <button
            class={['arrow', side, { gone: dragging }]}
            onclick={() => reader.step(on ? 1 : -1, 1)}
            disabled={on ? page + ui.cols - 1 >= pages : page <= 1}
            aria-label={name}
            title="{name} ({side === 'left' ? '←' : '→'})"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={side === 'left' ? 'M14.5 6l-6 6 6 6' : 'M9.5 6l6 6-6 6'} />
            </svg>
          </button>
        {/each}
      </div>
    {/if}
    <!-- (the line in the grip, the hand's room around it: a press on either is the grip's) -->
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
  /* the band under the text; its middle is where the numbers sit */
  .progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: env(safe-area-inset-bottom);
    /* (in a box on a page the corners' buttons keep off its edges, `--pad`: level with them) */
    height: max(var(--foot, 52px), min(2 * (var(--pad, 0px) + 26px), var(--foot, 52px) + var(--pad, 0px)));
    z-index: 4;
    pointer-events: none;
    font: 500 13px/1 var(--f-ui);
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  /* (faded, then out of the way: visibility follows the fade at its end) */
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
  /* (its ink alone answers the hand; the hand's room is more than is drawn: above and below,
     and for a finger, while reading, out to the corner, whose button is away) */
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
  /* (the line's label takes in the chapter's name as it is dragged) */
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
  .arrow svg {
    width: 20px;
    height: 20px;
    stroke: currentColor;
    fill: none;
    stroke-width: var(--stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* with the bar: the line takes the numbers' place, and the number steps down below it,
     becoming "N of Total" on the way (both move down together, the one fading into the other) */
  .shown .pn {
    translate: -50% calc(-50% + 8px);
  }
  .where {
    left: 50%;
    translate: -50% -50%;
    margin: 0;
    max-width: calc(100% - 32px);
    /* (its line as tall as its face: it clips, for the ellipsis, and lost the foot of a g) */
    line-height: 1.4;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    opacity: 0;
    visibility: hidden;
  }
  /* (the input takes keys, and tells a screen reader where the reader is; the hand's
     presses are the grip's, over the line and the band's height, for a finger) */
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
    /* the line, read up to --fill: one value for both engines' tracks below (a rule naming
       both pseudo-elements would be dropped whole by each engine, for the other's name) */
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
  /* the line: a hairline, read up to where the reader is; the handle only while held, hovered or focused */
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
  /* reached by the keyboard, the ring is on the handle: around the line it would be a box
     the width of the page */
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
