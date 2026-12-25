<script lang="ts">
  /** The view of the open book: the page, its controls (the bar, the foot, the menu), and the
   *  panels and dialogs. */
  import Icon from './Icon.svelte';
  import { embedOpts, features, wayBack } from '../core/embed';
  import { bigger, biggerName, closeOut } from './keys';
  import { on } from 'svelte/events';
  import { onMount, untrack } from 'svelte';
  import { slot } from '../reader/geometry';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import type { Contents as ContentsCtl } from '../reader/contents.svelte';
  import Contents from './Contents.svelte';
  import Progress from './Progress.svelte';
  import FindBar from './FindBar.svelte';
  import BookNote from './BookNote.svelte';
  import Lightbox from './Lightbox.svelte';
  import ReaderDialogs from './ReaderDialogs.svelte';
  import Chip from './Chip.svelte';
  import ReaderMenu from './ReaderMenu.svelte';

  let {
    reader,
    contents,
    chip = $bindable(),
    findBar = $bindable(),
  }: { reader: Reader; contents: ContentsCtl; chip?: Chip; findBar?: FindBar } = $props();
  let stage: HTMLElement, track: HTMLElement;
  // Undefined if the page set `ui` to `none`: there is then no bar.
  let bar: HTMLElement | undefined = $state();
  onMount(() => reader.mount(stage, track));
  // What the Back button does, if there is one.
  const back = wayBack();
  // The name of the button at the start of the foot (Expand, Full screen, Leave full screen), or
  // null if there is no such button.
  const step = $derived.by(() => {
    ui.place;
    return biggerName();
  });

  // The controls are the same at any size of the window. At the top are × Close or the page's Back
  // button, the book's title in the middle, and the bookmark button. In the foot are the button
  // that enlarges the book, the page number and the menu (ReaderMenu.svelte). They fade out while
  // the user reads. They are shown again when the mouse moves near the top or the bottom, when the
  // middle of the page is tapped, and when the keyboard focus reaches them. They lie over bands
  // that never contain text, so the layout of the page does not change.
  const ZONE = 76;
  let away = $state(false);
  let hideT = 0,
    seekT = 0;
  let foot: HTMLElement | undefined = $state(),
    more: HTMLElement | undefined = $state(),
    full: HTMLElement | undefined = $state();
  // The mouse is over the book. `:hover` alone can remain set after the mouse has left the iframe.
  let over = false;
  // The controls stay while one of them has the keyboard focus, is pressed or has its menu open, or
  // while the mouse is on a button. The arrows do not count, because they are used while reading.
  const held = () =>
    [bar, foot, more, full].some(el =>
      el?.querySelector(
        `:focus-visible, :active, [aria-expanded='true']${over ? ', :is(button, a):not(.arrow):hover' : ''}`,
      ),
    );
  // Whether the bar is hidden. It stays while the settings are open, and is hidden while searching.
  const stepped = $derived((away && ui.dialog !== 'settings') || reader.finder.open);
  // The title page and the last page have no text to put a bookmark on.
  const bookmarkable = $derived.by(() => {
    ui.layoutVersion;
    return reader.bookmarks.canMark();
  });
  // The right edge, in px, of each column in view that has a bookmark, for its ribbon.
  const marked = $derived.by(() => {
    ui.page;
    ui.cols;
    ui.layoutVersion;
    const M = reader.M;
    if (!M) return [];
    const { strip } = reader;
    const at = new Set(reader.bookmarks.inView().map(b => strip.resolve({ key: b.key, off: b.off })));
    return Array.from({ length: M.N }, (_, i) => i)
      .filter(i => at.has(reader.cur + i))
      .map(i => slot(M, i) + M.colW);
  });
  /** Shows the controls, and hides them after `ms` unless they are in use. */
  const show = (ms = 2500) => {
    clearTimeout(seekT);
    seekT = 0;
    away = false;
    hideSoon(ms);
  };
  const hideSoon = (ms = 700) => {
    clearTimeout(hideT);
    hideT = window.setTimeout(() => {
      if (held()) hideSoon();
      else away = true;
    }, ms);
  };
  // In the foot the controls are shown only after the mouse has been there for 120 ms, and not
  // while it is on an arrow. The mouse crosses this band on the way to the arrows.
  function onMove(e: PointerEvent) {
    if (!ui.open || e.buttons) return;
    over = e.pointerType === 'mouse';
    const r = stage?.getBoundingClientRect(),
      arrow = (e.target as Element | null)?.closest?.('.arrow');
    const top = e.clientY - (bar?.getBoundingClientRect().top ?? 0) < ZONE,
      foot = !!r && r.bottom - e.clientY < ZONE && !arrow;
    if (top || (foot && !away)) show();
    else if (foot) seekT ||= window.setTimeout(() => show(), 120);
    else leave();
  }
  function leave() {
    clearTimeout(seekT);
    seekT = 0;
    if (!away) hideSoon();
  }
  // Once the mouse is outside the book, the iframe gets no more mouse events.
  $effect(() =>
    on(document.documentElement, 'pointerleave', e => {
      if (e.pointerType !== 'mouse') return;
      over = false;
      leave();
    }),
  );
  // The controls are shown for a moment when a book opens and when a dialog closes.
  $effect(() => {
    if (ui.open && !ui.dialog) {
      show(1800);
    }
  });
  // A tap in the middle of the page (reader/input.ts) shows the controls for 4 s, or hides them.
  $effect(() => {
    if (!ui.barToggle) return;
    untrack(() => {
      if (away) {
        show(4000);
      } else {
        clearTimeout(hideT);
        away = true;
      }
    });
  });
</script>

<svelte:window onpointermove={onMove} />

<!-- The reader and everything it shows. appearance.ts sets the theme's colours on this element. It
     has no box of its own. -->
<div class="look">
  <section
    class="reader"
    hidden={!ui.open}
    aria-label="Reader"
    ondragover={e => {
      // Files cannot be dropped on the book. Without this, the browser would open the file instead.
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    }}
    ondrop={e => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    }}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- A tap on the hidden bar shows it, because on a touch screen there is no pointer that could
         move near it. Its buttons can be pressed only while it is shown. -->
    {#if embedOpts.ui !== 'none'}
      <header
        class={['bar', { away: stepped }]}
        bind:this={bar}
        onfocusin={() => show()}
        onfocusout={() => hideSoon()}
        onpointerup={e => {
          if (away && e.pointerType !== 'mouse') {
            show(4000);
          }
        }}
      >
        <!-- Both sides have a fixed width, so that the title stays centred if one is empty. -->
        <div class="side">
          <!-- An enlarged book has × Close, which returns it to its box in one step. -->
          {#if ui.place !== 'box' && embedOpts.ui === 'full'}
            <button class="ibtn" onclick={closeOut} aria-label="Close" title="Close (Esc)">
              <Icon sign="close" />
            </button>
          {:else if back && embedOpts.ui === 'full'}
            {#if 'href' in back}
              <a class="ibtn" href={back.href} target="_top" aria-label="Back" title="Back">
                <Icon sign="left" />
              </a>
            {:else}
              <button class="ibtn" onclick={back.go} aria-label="Back" title="Back">
                <Icon sign="left" />
              </button>
            {/if}
          {/if}
        </div>
        <!-- After a jump through the book, a button that returns to the previous place is shown
             instead of the title, until the user turns the page. -->
        {#if reader.returnTo !== null && embedOpts.ui === 'full'}
          <button class="return" onclick={() => reader.goBack()} title="Back to where you were (⌫)">
            Back to page {reader.returnTo + 1}
          </button>
        {:else}
          <div class="runhead" lang={ui.lang}>{ui.title}</div>
        {/if}
        <div class="side right">
          {#if features.highlights && bookmarkable}
            <button
              class="ibtn"
              onclick={() => reader.bookmarks.toggle()}
              aria-pressed={marked.length > 0}
              aria-label="Bookmark this page"
              title="Bookmark this page (B)"
            >
              <Icon sign="bookmark" filled={marked.length > 0} />
            </button>
          {/if}
        </div>
      </header>
    {/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="stage"
      bind:this={stage}
      tabindex="0"
      role="region"
      aria-label="Book text. Space turns the page, arrow keys move one column.{features.help
        ? ' Press ? for all keys.'
        : ''}"
    >
      <div class="spoken" lang={ui.lang} aria-live="polite"></div>
      <div class="track" lang={ui.lang} bind:this={track}></div>
      <div class="curtain l"></div>
      <div class="curtain r"></div>
      <Chip {reader} {contents} bind:this={chip} />
      {#if ui.bookNote}<BookNote {reader} />{/if}
    </div>
    {#if embedOpts.ui !== 'none'}<Progress {reader} shown={!away} bind:el={foot} />{/if}
    {#if embedOpts.ui === 'full'}<ReaderMenu {reader} {contents} {findBar} shown={!away} bind:el={more} />{/if}
    {#if step}
      <div class={['full corner start', { shown: !away }]} bind:this={full}>
        <button class="ibtn" onclick={bigger} aria-label={step} title="{step} (F)">
          <Icon sign={ui.place === 'screen' ? 'shrink' : 'expand'} />
        </button>
      </div>
    {/if}
    <!-- The ribbon of a page with a bookmark, at the top corner of its column. It is hidden while
         the bar is shown, because the bookmark button then shows the same. -->
    {#each marked as x (x)}<span class={['ribbon', { hid: !stepped }]} style:left="{x - 22}px" aria-hidden="true"
      ></span>{/each}
    {#if ui.lightbox}<Lightbox {reader} />{/if}
    {#if ui.open && reader.finder.open}<FindBar {reader} bind:this={findBar} />{/if}
  </section>

  {#if features.contents}<Contents {contents} {reader} />{/if}

  {#if ui.open}<ReaderDialogs {reader} />{/if}
</div>

<style>
  .look {
    display: contents;
  }
  /* The bar is under the contents, the menu of a selection and the dialogs. */
  .bar {
    position: absolute;
    top: calc(var(--edge-top) + var(--pad, 0px));
    left: var(--edge-left);
    right: var(--edge-right);
    z-index: 26;
    height: 52px;
    will-change: transform;
    transform: translateZ(0);
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 44px;
    align-items: center;
    padding-inline: calc(10px + var(--pad, 0px) / 2);
    gap: 8px;
    color: var(--ink-3);
  }
  /* On a touch screen the buttons are larger. They stay as far from the side as from the top. */
  :global(.touchui) .bar {
    padding-inline: calc(10px + var(--pad, 0px) / 4);
  }
  .side {
    display: flex;
    align-items: center;
    gap: 4px;
    transition: opacity var(--calm) ease;
  }
  .away .side {
    opacity: 0;
    pointer-events: none;
  }
  .runhead {
    justify-self: center;
    max-width: 100%;
    pointer-events: none;
  }
  .side.right {
    justify-content: flex-end;
  }
  .side,
  .runhead {
    position: relative;
  }
  /* The element is clipped for the ellipsis. At a line height of 1 that cuts off the bottom of a g
     or a q. It has no height on a page of five rows or fewer, where the head of a chapter, or in a
     lower box the text, extends into the area above the text. */
  .runhead {
    max-height: calc((var(--colH) - 5 * var(--lh)) * 9);
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-align: center;
    font: 500 var(--t-s) / 1.4 var(--f-ui);
    color: var(--ink-3);
  }
  /* The button that returns to the previous place has the style of the round buttons beside it. */
  .return {
    justify-self: center;
    max-width: 100%;
    height: 40px;
    padding: 0 16px;
    border-radius: 20px;
    appearance: none;
    border: 0;
    cursor: pointer;
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--rule);
    color: var(--ink-2);
    font: 500 var(--t-s) / 1 var(--f-ui);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition:
      color var(--quick),
      background-color var(--quick);
  }
  :global(.touchui) .return {
    height: 44px;
    border-radius: 22px;
  }
  :global(html:not(.touchui)) .return:hover {
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 6%, var(--surface));
  }
  .ribbon {
    position: absolute;
    z-index: 4;
    top: var(--edge-top);
    width: 12px;
    height: 20px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%);
    transition: opacity var(--calm) ease;
    pointer-events: none;
  }
  .ribbon.hid {
    opacity: 0;
  }
</style>
