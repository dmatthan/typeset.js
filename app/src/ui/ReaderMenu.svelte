<script lang="ts">
  /** The reader's other controls, behind one button at the end of the foot (⋯): all that is
   *  not the way back, a bookmark or full screen (at the foot's start), in a short menu that
   *  is the same at any size and on any device (only what the page offers). It shows with the bar
   *  and goes with it; open, it holds them. The keys: the arrows go through it, Escape puts
   *  it away (back to its button), any other key does what it does in the reader. */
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
  // (focus moved without scrolling: on another site's page, the page itself would scroll)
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
    // (focus on the button, where what the item opens gives it back)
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
    // (Enter and Space press the item; any other key is the reader's, the menu put away)
    if (e.key !== 'Enter' && e.key !== ' ') hide();
  }
  // a press anywhere else puts it away; Escape does from the moment it opens (its first
  // item takes focus a frame later, and a key before then was the reader's)
  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!el?.contains(e.target as Node)) hide();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        hide(true);
      }
    };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', esc, true);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', esc, true);
    };
  });
</script>

<div class={['more corner end', { shown: shown || open }]} bind:this={el}>
  {#if open}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <!-- (the shadow on the outer box, the scrolling, in a window too short for it, inside) -->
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
  /* (at the end of the foot, level with the page's number: .corner.end, reader.css; the
     button: .ibtn, tokens.css) */
  .ibtn[aria-expanded='true'] {
    color: var(--ink);
    background: color-mix(in srgb, var(--ink) 6%, var(--surface));
  }
  /* the menu rises from the button, on the surface every menu of the reader's has */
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
