<script module lang="ts">
  /** The menu for a selection or a highlight: the colours and a note, and for a highlight also
   *  copying it with its reference and removing it. */
  const GAP = 12,
    EDGE = 10;
  type Band = [number, number];
  /** The menu's position in the stage, in px.
   *
   *  Opened with a mouse, it is above that text and centred on it, or below the text if there is no
   *  room above. Opened by touch, it is centred across the page, in one of the two bands without
   *  text (`bands`): above the text of the page, where the bar is, or below it, where the page
   *  number is. The band farther from the selection is taken. The system shows its own menu (Copy,
   *  Look Up) next to a selection, above or below it. iOS and Android do not report which, so the
   *  reader's menu is kept away from the selection. The menu of a tapped highlight is placed in the
   *  same way. */
  function place(
    c: { x: number; y: number; b?: number; finger?: boolean },
    w: number,
    h: number,
    W: number,
    H: number,
    bands: { top: Band; foot: Band },
  ) {
    const b = c.b ?? c.y,
      clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    if (c.finger) {
      const [s, e] = c.y - bands.top[1] >= bands.foot[0] - b ? bands.top : bands.foot;
      return { left: clamp((W - w) / 2, EDGE, W - EDGE - w), top: clamp((s + e - h) / 2, 0, H - h) };
    }
    let top = c.y - GAP - h;
    if (top < EDGE + 44) top = b + GAP;
    return { left: clamp(c.x - w / 2, EDGE, W - EDGE - w), top: clamp(top, EDGE, H - EDGE - h) };
  }
</script>

<script lang="ts">
  import Icon from './Icon.svelte';
  import { COLOURS } from '../reader/annotations';
  import type { Contents } from '../reader/contents.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import { insets } from '../reader/geometry';
  import { unselect } from '../reader/selection';

  let { reader, contents }: { reader: Reader; contents: Contents } = $props();
  /** Closes the menu and clears the selection. When the user changes the selection, input.ts closes
   *  only the menu. */
  const done = () => {
    ui.chip = null;
    unselect(reader.stage);
  };
  const ann = $derived(ui.chip?.ann ? (reader.ownNotes.list.find(a => a.id === ui.chip!.ann) ?? null) : null);

  function color(c: number) {
    const chip = ui.chip;
    if (!chip) return;
    if (chip.ann) reader.marking.recolor(chip.ann, c);
    else if (chip.sel) reader.marking.highlight(chip.sel, c);
    done();
  }
  function note() {
    const chip = ui.chip;
    if (!chip) return;
    const id = chip.ann ?? (chip.sel ? reader.marking.highlight(chip.sel, 1) : null);
    done();
    if (id) {
      ui.noteFor = id;
      ui.dialog = 'note';
    }
  }
  /** Copies the highlight. A selection is copied by the browser. */
  function copy() {
    const it = contents.notebook().find(n => n.id === ann?.id);
    if (it) void contents.copy(contents.citeEntry(it));
    done();
  }
  function remove() {
    if (ui.chip?.ann) reader.marking.unhighlight(ui.chip.ann);
    done();
  }
  /** Handles a key while the menu is open. Returns whether the key was used. */
  export function key(e: KeyboardEvent): boolean {
    const k = e.key;
    if (k >= '1' && k <= '4') {
      color(+k);
      return true;
    }
    if (k === 'n' || k === 'N') {
      note();
      return true;
    }
    if ((k === 'c' || k === 'C') && ui.chip?.ann) {
      copy();
      return true;
    }
    if ((k === 'x' || k === 'Delete' || k === 'Backspace') && ui.chip?.ann) {
      remove();
      return true;
    }
    if (k === 'Escape') {
      done();
      return true;
    }
    return false;
  }
  // The position depends on the menu's size, so the menu is hidden until it has been measured.
  let pop: HTMLElement | undefined = $state();
  let at: { left: number; top: number } | null = $state(null);
  $effect(() => {
    const c = ui.chip;
    at = null;
    if (!c || !pop) return;
    requestAnimationFrame(() => {
      const st = pop?.offsetParent as HTMLElement | null;
      const r = pop?.getBoundingClientRect(),
        M = reader.M,
        ins = insets();
      // The bands above and below the text of the page, which never contain text.
      if (r && st && M)
        at = place(c, r.width, r.height, st.clientWidth, st.clientHeight, {
          top: [ins.t, M.y0],
          foot: [M.y0 + M.colH, st.clientHeight - ins.b],
        });
    });
  });
</script>

{#if ui.chip}
  {const c = $derived(ui.chip)}
  <div
    class="chip-pop lift r12"
    bind:this={pop}
    style:left="{at?.left ?? 0}px"
    style:top="{at?.top ?? 0}px"
    style:visibility={at ? 'visible' : 'hidden'}
    role="toolbar"
    aria-label="Highlight"
  >
    {#each COLOURS as name, i}
      {const n = $derived(i + 1)}
      <button
        class={['dot', `h${n}`, { on: ann?.color === n }]}
        onclick={() => color(n)}
        aria-label="{name[0].toUpperCase() + name.slice(1)} highlight"
      ></button>
    {/each}
    <span class="sep"></span>
    <button
      class="act"
      onclick={note}
      aria-label={ann?.note ? 'Edit note' : 'Note'}
      title="{ann?.note ? 'Edit note' : 'Note'} (N)"
    >
      <Icon sign="note" />
    </button>
    {#if c.ann}
      <button class="act" onclick={copy} aria-label="Copy with reference" title="Copy with reference (C)">
        <Icon sign="copy" />
      </button>
      <button class="act" onclick={remove} aria-label="Remove highlight" title="Remove highlight (X)">
        <Icon sign="remove" />
      </button>
    {/if}
  </div>
{/if}

<style>
  /* `place` computes the position. The background is the same as that of the reader's other menus:
     a little lighter than the theme's paper (`uiPalette` in reader/palette.ts). */
  .chip-pop {
    position: absolute;
    z-index: 27;
    display: flex;
    align-items: center;
    gap: 0;
    padding: 0 6px;
    min-height: 40px;
    border-radius: var(--r-m);
    background: var(--surface);
    color: var(--ink);
    border: 1px solid var(--rule);
    animation: pop 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
    flex-wrap: wrap;
  }
  @keyframes pop {
    from {
      opacity: 0;
    }
  }
  button {
    appearance: none;
    cursor: pointer;
    border: 0;
    background: none;
    color: inherit;
  }
  .dot {
    width: 32px;
    height: 40px;
    display: grid;
    place-items: center;
    padding: 0;
  }
  .dot::before {
    content: '';
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--c);
  }
  .dot.on::before {
    box-shadow:
      0 0 0 2px var(--surface),
      0 0 0 4px var(--ink);
  }
  .dot.h1 {
    --c: var(--hs1);
  }
  .dot.h2 {
    --c: var(--hs2);
  }
  .dot.h3 {
    --c: var(--hs3);
  }
  .dot.h4 {
    --c: var(--hs4);
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--rule);
    margin: 0 6px;
  }
  .act {
    height: 40px;
    min-width: 40px;
    padding: 0;
    border-radius: 8px;
    font: 500 var(--t-s) / 1 var(--f-ui);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    white-space: nowrap;
    color: var(--ink-2);
  }
  :global(html:not(.touchui)) .act:hover,
  :global(html:not(.touchui)) .dot:hover {
    background: var(--hover);
    color: var(--ink);
  }
</style>
