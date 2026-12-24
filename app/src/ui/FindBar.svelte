<script lang="ts">
  /** The search bar over the top of the page: the query, the number of matches, and buttons for the
   *  previous and the next one. While the user types, a list of the results is shown under it, by
   *  chapter. Enter goes to the next match, the up and down arrows move through the list, and
   *  Escape closes the search and removes its marks from the text. */
  import Icon from './Icon.svelte';
  import { onMount, tick } from 'svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';

  let { reader }: { reader: Reader } = $props();
  // svelte-ignore state_referenced_locally
  const f = reader.finder;
  let input: HTMLInputElement;
  let list = $state<HTMLElement>();
  let focused = $state(true);
  /** Whether the list is shown. Typing and the arrow keys show it. Going to the next or previous
   *  match hides it, so that the match can be read in the text. */
  let listing = $state(true);
  const rows = $derived(f.hits.length ? f.rows() : []);
  const curRow = $derived.by(() => {
    let r = -1;
    for (let j = 0; j < rows.length && rows[j].i <= f.cur; j++) r = j;
    return r;
  });

  onMount(() => {
    input.focus();
    input.select();
  });
  export function refocus() {
    input?.focus();
    input?.select();
  }

  $effect(() => {
    curRow;
    void tick().then(() => list?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }));
  });

  function key(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      listing = false;
      e.shiftKey ? f.prev() : f.next();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!listing) {
        listing = true;
        return;
      }
      if (!rows.length) return;
      const j = Math.max(0, Math.min(rows.length - 1, curRow + (e.key === 'ArrowDown' ? 1 : -1)));
      f.go(rows[j].i);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }
  function close() {
    f.hide();
    reader.stage?.focus({ preventScroll: true });
  }
  const count = $derived(
    !f.query.trim()
      ? ''
      : !f.total
        ? 'No matches'
        : f.phrase
          ? `${f.cur + 1} of ${f.total}`
          : `${f.paragraphs} paragraph${f.paragraphs === 1 ? '' : 's'} with every word`,
  );
</script>

<div class="find" role="search">
  <div class="field lift r12">
    <span class="mag"><Icon sign="find" size={18} /></span>
    <input
      bind:this={input}
      value={f.query}
      oninput={e => {
        listing = true;
        f.type((e.target as HTMLInputElement).value);
      }}
      onkeydown={key}
      onfocus={() => (focused = true)}
      onblur={() => setTimeout(() => (focused = !!list?.matches(':hover')), 120)}
      placeholder="Find in book"
      aria-label="Find in book"
      spellcheck="false"
      autocomplete="off"
    />
    <span class="count" aria-live="polite">{count}</span>
    <button
      onclick={() => {
        listing = false;
        f.prev();
      }}
      disabled={!f.hits.length}
      aria-label="Previous match"
      title="Previous match (⇧ Enter)"
    >
      <Icon sign="up" />
    </button>
    <button
      onclick={() => {
        listing = false;
        f.next();
      }}
      disabled={!f.hits.length}
      aria-label="Next match"
      title="Next match (Enter)"
    >
      <Icon sign="down" />
    </button>
    <button onclick={close} aria-label="Close" title="Close (Esc)">
      <Icon sign="close" />
    </button>
  </div>
  {#if focused && listing && rows.length}
    <!-- The frame has the shadow and does not move. The list scrolls inside it. -->
    <div class="frame lift r12">
      <div class="list" bind:this={list} role="group" aria-label="Matches">
        {#each rows as r, j (r.i)}
          {#if j === 0 || rows[j - 1].sec !== r.sec}<div class="ch" lang={ui.lang}>{r.chapter}</div>{/if}
          <button
            class="hit"
            aria-current={j === curRow ? 'true' : undefined}
            onmousedown={e => e.preventDefault()}
            onclick={() => f.go(r.i)}
          >
            <span class="snip" lang={ui.lang}>{r.before}<b>{r.match}</b>{r.after}</span>
            {#if r.count > 1}<span class="n">{r.count}</span>{/if}
          </button>
        {/each}
        {#if f.hits.length < f.total || rows.length >= 400}<div class="more">
            Showing the first {rows.length} paragraphs. Refine the search to see the rest.
          </div>{/if}
      </div>
    </div>
  {/if}
</div>

<style>
  /* The column has the width of the bar. An `auto` column would be widened by the input. */
  .find {
    position: absolute;
    z-index: 44;
    top: calc(10px + var(--edge-top));
    left: 50%;
    transform: translateX(-50%);
    width: min(600px, calc(100% - 28px));
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    container-type: inline-size;
  }
  .field {
    display: flex;
    align-items: center;
    gap: 4px;
    box-sizing: border-box;
    height: 44px;
    padding: 0 6px 0 12px;
    border-radius: var(--r-m);
    background: var(--dialog);
    border: 1px solid var(--rule);
    color: var(--ink);
  }
  .mag {
    display: grid;
    color: var(--ink-3);
    flex: none;
  }
  /* On the narrowest phones the magnifier is hidden, to leave more room for the field. */
  @container (max-width: 340px) {
    .mag {
      display: none;
    }
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    outline: none;
    background: transparent;
    color: var(--ink);
    font: 500 var(--t-m) / 1 var(--f-ui);
    padding: 0 6px;
  }
  input::placeholder {
    color: var(--ink-3);
  }
  .count {
    font: 600 13px/1 var(--f-ui);
    color: var(--ink-3);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
    padding: 0 4px;
  }
  button {
    appearance: none;
    border: 0;
    background: none;
    color: var(--ink-2);
    cursor: pointer;
    padding: 0;
    font: inherit;
  }
  .field button {
    width: 32px;
    height: 32px;
    border-radius: calc(var(--r-m) - 7px);
    display: grid;
    place-items: center;
    flex: none;
  }
  :global(html:not(.touchui)) .field button:hover:not(:disabled) {
    background: var(--hover);
  }
  .field button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .frame {
    border-radius: var(--r-m);
    background: var(--dialog);
    border: 1px solid var(--rule);
  }
  .list {
    --ring-offset: -2px;
    max-height: min(56vh, 520px);
    overflow-y: auto;
    overflow-x: hidden;
    touch-action: pan-y;
    overscroll-behavior: contain;
    border-radius: inherit;
    padding: 6px;
  }
  .ch {
    position: sticky;
    top: -6px;
    background: var(--dialog);
    padding: 8px 10px 4px;
    font: 650 12.5px/1.2 var(--f-ui);
    color: var(--ink-3);
    z-index: 1;
  }
  .hit {
    display: flex;
    gap: 10px;
    align-items: baseline;
    width: 100%;
    text-align: left;
    padding: 8px 10px;
    border-radius: 9px;
  }
  :global(html:not(.touchui)) .hit:not([aria-current]):hover {
    background: var(--hover);
  }
  .hit[aria-current] {
    background: var(--wash);
  }
  .snip {
    flex: 1;
    font-size: 15px;
    line-height: 1.4;
  }
  .n {
    font: 600 13px/1 var(--f-ui);
    color: var(--ink-3);
  }
  .more {
    padding: 8px 10px;
    font: 500 13px/1.4 var(--f-ui);
    color: var(--ink-3);
  }
</style>
