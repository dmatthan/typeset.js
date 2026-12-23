<script lang="ts">
  /** The reader's view: the page, its controls (the bar, the foot, the menu), and the
   *  panels and dialogs it opens. */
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
    hidden,
    chip = $bindable(),
    findBar = $bindable(),
  }: { reader: Reader; contents: ContentsCtl; hidden: boolean; chip?: Chip; findBar?: FindBar } = $props();
  let stage: HTMLElement, track: HTMLElement;
  // (none when the page around an embedded reader shows no bar)
  let bar: HTMLElement | undefined = $state();
  onMount(() => reader.mount(stage, track));
  // a book on another site's page: its way back (if any), and full screen at the foot's
  // start (the browser's, or where a frame has none, as on an iPhone, the page's window
  // filled with the book)
  const back = wayBack();
  // the corner's step up (Expand, Full screen, Leave full screen), named; none where none
  const step = $derived.by(() => {
    ui.place;
    return biggerName();
  });

  // The controls, few and the same at any size: at the top × Close (or a page's own Back),
  // the book's title in the middle of the window, a bookmark; at the foot where the reader
  // is and the menu with the rest (ReaderMenu.svelte). They fade away while
  // reading, and come back when the pointer seeks either band (the top's, the foot's), a
  // finger taps the middle, or keyboard focus reaches them. Nothing here changes the
  // page's layout: all of it floats over bands the text never uses.
  const ZONE = 76;
  let away = $state(false);
  let hideT = 0,
    seekT = 0;
  let foot: HTMLElement | undefined = $state(),
    more: HTMLElement | undefined = $state(),
    full: HTMLElement | undefined = $state();
  // the mouse is over the book (`:hover` alone may stay behind as it leaves the frame)
  let over = false;
  // what keeps them: the keyboard's focus, a press, the menu open, the mouse on a button (not
  // on an arrow, there to turn pages)
  const held = () =>
    [bar, foot, more, full].some(el =>
      el?.querySelector(
        `:focus-visible, :active, [aria-expanded='true']${over ? ', :is(button, a):not(.arrow):hover' : ''}`,
      ),
    );
  // the bar put away (Type and appearance keeps it, and finding hides it)
  const stepped = $derived((away && ui.dialog !== 'settings') || reader.finder.open);
  // a page with nothing of its own to come back to (the title page, the colophon) offers no
  // bookmark
  const bookmarkable = $derived.by(() => {
    ui.layoutVersion;
    return reader.bookmarks.canMark();
  });
  // the page in view marked (a ribbon over each column that is, while reading)
  const marked = $derived.by(() => {
    ui.page;
    ui.cols;
    ui.layoutVersion;
    const M = reader.M,
      strip = reader.strip;
    if (!M || !strip) return [];
    const at = new Set(reader.bookmarks.inView().map(b => strip.resolve({ key: b.key, off: b.off })));
    return Array.from({ length: M.N }, (_, i) => i)
      .filter(i => at.has(reader.cur + i))
      .map(i => slot(M, i) + M.colW);
  });
  /** They come, and go again after `ms` unless something calls or keeps them. */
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
  // (at the foot, once the pointer rests there a moment, off the arrows: it goes to them to
  // turn pages, one after another, and crosses the band on its way)
  function onMove(e: PointerEvent) {
    if (hidden || e.buttons) return;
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
  // (out of the book, the frame hears no more of the mouse)
  $effect(() =>
    on(document.documentElement, 'pointerleave', e => {
      if (e.pointerType !== 'mouse') return;
      over = false;
      leave();
    }),
  );
  // a book opening shows the bar for a moment, then it steps aside
  $effect(() => {
    if (!hidden && !ui.dialog) {
      show(1800);
    }
  });
  // a finger's tap in the middle of the page shows the bar (for a few seconds), or puts it
  // away (reader.svelte.ts)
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

<!-- the reader and all it shows (its menus, panels and dialogs), under the theme's colours
     (reader.svelte.ts, paint); no box of its own -->
<div class="look">
  <section
    class="reader"
    {hidden}
    aria-label="Reader"
    ondragover={e => {
      // (the book takes no files: refused, so the browser opens none in its place either)
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'none';
    }}
    ondrop={e => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    }}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- a tap in the bar’s band while it is away brings it back (a phone has no pointer to
       seek it with); its buttons take taps only once they show -->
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
        <!-- (the sides keep their width, empty or not: the title stays in the middle) -->
        <div class="side">
          <!-- a book bigger than its place on the page: × Close, back there in one press, the
           same everywhere -->
          {#if ui.place !== 'box' && embedOpts.ui === 'full'}
            <button class="ibtn" onclick={closeOut} aria-label="Close" title="Close (Esc)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg>
            </button>
          {:else if back && embedOpts.ui === 'full'}
            {#if 'href' in back}
              <a class="ibtn" href={back.href} target="_top" aria-label="Back" title="Back">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
              </a>
            {:else}
              <button class="ibtn" onclick={back.go} aria-label="Back" title="Back">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5 8 12l6.5 6.5" /></svg>
              </button>
            {/if}
          {/if}
        </div>
        <!-- (after a trip, the way back to where the reader was, in the title's place, until
         they read on) -->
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
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path class={{ on: marked.length > 0 }} d="M7 4h10v16l-5-4-5 4z" />
              </svg>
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
      aria-label="Book text. Space turns the page, arrow keys move one column. Press ? for all keys."
    >
      <div class="spoken" lang={ui.lang} aria-live="polite"></div>
      <div class="track" lang={ui.lang} bind:this={track}></div>
      <div class="curtain l"></div>
      <div class="curtain r"></div>
      <Chip {reader} bind:this={chip} />
      {#if ui.bookNote && reader.book}<BookNote {reader} />{/if}
    </div>
    {#if embedOpts.ui !== 'none'}<Progress {reader} shown={!away} bind:el={foot} />{/if}
    {#if embedOpts.ui === 'full'}<ReaderMenu {reader} {contents} {findBar} shown={!away} bind:el={more} />{/if}
    {#if step}
      <div class={['full corner start', { shown: !away }]} bind:this={full}>
        <button class="ibtn" onclick={bigger} aria-label={step} title="{step} (F)">
          {#if ui.place === 'screen'}<svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 14h6v6M10 14l-7 7M20 10h-6V4M14 10l7-7" />
            </svg>
          {:else}<svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
            </svg>{/if}
        </button>
      </div>
    {/if}
    <!-- a marked page's ribbon, at its top corner, while reading (with the bar, its button says it) -->
    {#each marked as x (x)}<span class={['ribbon', { hid: !stepped }]} style:left="{x - 22}px" aria-hidden="true"
      ></span>{/each}
    {#if ui.lightbox && reader.book}<Lightbox {reader} />{/if}
    {#if !hidden && reader.finder.open}<FindBar {reader} bind:this={findBar} />{/if}
  </section>

  {#if features.contents}<Contents {contents} {reader} />{/if}

  {#if !hidden}<ReaderDialogs {reader} />{/if}
</div>

<style>
  .look {
    display: contents;
  }
  /* (under the contents, the selection's menu and the dialogs) */
  .bar {
    position: absolute;
    top: calc(env(safe-area-inset-top) + var(--pad, 0px));
    left: env(safe-area-inset-left);
    right: env(safe-area-inset-right);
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
  /* (a finger's buttons are larger: the same distance from the side as from the top) */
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
  /* (text: it takes no presses) */
  .runhead {
    justify-self: center;
    max-width: 100%;
    pointer-events: none;
  }
  .side.right {
    justify-content: flex-end;
  }
  /* a control at the top: a round button on the page's surface (.ibtn, tokens.css) */
  .ibtn svg {
    width: 20px;
    height: 20px;
    stroke: currentColor;
    fill: none;
    stroke-width: var(--stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* a marked page's bookmark, filled */
  .ibtn path.on {
    fill: var(--accent);
    stroke: var(--accent);
  }
  .side,
  .runhead {
    position: relative;
  }
  /* (its line as tall as its face: the box clips, for the ellipsis, and a line set solid lost
     the foot of a g or a q) */
  .runhead {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    text-align: center;
    font: 500 var(--t-s) / 1.4 var(--f-ui);
    color: var(--ink-3);
  }
  /* the way back: a pill on the page's surface, as the round buttons beside it */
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
  /* a marked page's ribbon, hanging from the top of its column's corner */
  .ribbon {
    position: absolute;
    z-index: 4;
    top: env(safe-area-inset-top);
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
