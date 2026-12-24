<script lang="ts">
  /** The menu button (⋯) at the end of the foot, and its menu: contents, bookmarks, find, settings
   *  and help, without what the page has turned off. The button is shown and hidden with the bar,
   *  and an open menu keeps both visible. The arrow keys move through the menu, Escape closes it
   *  and returns the focus to the button, and any other key closes it and has its usual effect. */
  import { on } from 'svelte/events';
  import { closeOnPressOutside } from './focus';
  import Icon, { type Sign } from './Icon.svelte';
  import { features } from '../core/embed';
  import type { Contents } from '../reader/contents.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import type FindBar from './FindBar.svelte';
  import { openFind } from './keys';

  let {
    reader,
    contents,
    findBar,
    shown,
    el = $bindable(),
  }: { reader: Reader; contents: Contents; findBar?: FindBar; shown: boolean; el?: HTMLElement } = $props();
  let open = $state(false),
    btn: HTMLButtonElement | undefined = $state(),
    menu: HTMLElement | undefined = $state();

  interface Item {
    when: boolean;
    label: string;
    icon: Sign;
    run: () => void;
  }
  const all = (): Item[] => [
    { when: features.contents, label: 'Contents', icon: 'contents', run: () => contents.open('contents') },
    {
      when: features.contents && features.highlights,
      label: 'Bookmarks',
      icon: 'bookmark',
      run: () => contents.open('bookmarks'),
    },
    {
      when: features.find,
      label: 'Find in the book',
      icon: 'find',
      run: () => openFind({ reader, contents, findBar }),
    },
    { when: features.settings, label: 'Type and appearance', icon: 'type', run: () => (ui.dialog = 'settings') },
    { when: true, label: 'Keys and gestures', icon: 'help', run: () => (ui.dialog = 'help') },
  ];
  const items = $derived(all().filter(it => it.when));

  const entries = () => [...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  // Without `preventScroll`, focusing an item could scroll the host page.
  const focus = (el?: HTMLElement) => el?.focus({ preventScroll: true });
  function show() {
    open = true;
    requestAnimationFrame(() => focus(entries()[0]));
  }
  function hide(back = false) {
    open = false;
    if (back) focus(btn);
  }
  function pick(it: Item) {
    // The focus goes to the button first, so that a dialog that the item opens returns it there.
    hide(true);
    it.run();
  }
  function keys(e: KeyboardEvent) {
    const all = entries(),
      i = all.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === 'ArrowDown'
        ? (i + 1) % all.length
        : e.key === 'ArrowUp'
          ? (i - 1 + all.length) % all.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? all.length - 1
              : -1;
    if (to >= 0) {
      e.preventDefault();
      e.stopPropagation();
      focus(all[to]);
      return;
    }
    // Enter and Space activate the item. Any other key closes the menu and has its usual effect.
    if (e.key !== 'Enter' && e.key !== ' ') hide();
  }
  // Escape is handled on the window: the first item is focused only a frame after the menu opens.
  $effect(() => {
    if (!open) return;
    const stop = closeOnPressOutside(t => !!el?.contains(t), hide);
    const stopKeys = on(
      window,
      'keydown',
      e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        hide(true);
      },
      { capture: true },
    );
    return () => {
      stop();
      stopKeys();
    };
  });
</script>

<div class={['more corner end', { shown: shown || open }]} bind:this={el}>
  {#if open}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <!-- The outer element has the shadow, and the inner one scrolls if the window is too low. -->
    <div class="menu lift r12" role="menu" aria-label="More" tabindex="-1" bind:this={menu} onkeydown={keys}>
      <div class="items">
        {#each items as it (it.label)}
          <button role="menuitem" tabindex="-1" onclick={() => pick(it)}>
            <Icon sign={it.icon} />
            <span>{it.label}</span>
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <button
    class="ibtn round"
    bind:this={btn}
    onclick={() => (open ? hide() : show())}
    aria-label="More"
    aria-haspopup="menu"
    aria-expanded={open}
    title="More"
  >
    <Icon sign="more" />
  </button>
</div>

<style>
  /* Its place at the end of the foot is set by `.corner.end` in reader.css, and the button's style
     by `.ibtn` in tokens.css. */
  .ibtn[aria-expanded='true'] {
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 6%, var(--surface));
  }
  /* The menu opens above the button. */
  .menu {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    min-width: 228px;
    box-sizing: border-box;
    border-radius: var(--r-l);
    background: var(--surface);
    border: 1px solid var(--rule);
    animation: rise 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
    transform-origin: bottom right;
  }
  .items {
    display: grid;
    padding: 6px;
    max-height: calc(100vh - 120px);
    overflow-y: auto;
    --ring-offset: -2px;
    border-radius: inherit;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.98);
    }
  }
  .menu button {
    appearance: none;
    border: 0;
    background: none;
    cursor: pointer;
    min-height: 40px;
    padding: 0 12px;
    border-radius: calc(var(--r-l) - 6px);
    display: flex;
    align-items: center;
    gap: 12px;
    text-align: left;
    white-space: nowrap;
    font: 400 var(--t-m) / 1.2 var(--f-ui);
    color: var(--ink);
  }
  .menu button :global(svg) {
    color: var(--ink-2);
  }
  .menu button span {
    flex: 1;
  }
  :global(html:not(.touchui)) .menu button:hover,
  :global(html.keyed) .menu button:focus-visible {
    background: var(--hover);
  }
</style>
