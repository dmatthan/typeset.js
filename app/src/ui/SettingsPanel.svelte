<script lang="ts">
  /** The type and appearance panel. It opens above the menu button, and on a phone at the bottom of
   *  the screen. The first page has the size, the themes and the choice of light or dark. The
   *  second (Style) has the typeface, the spacing and the layout. Its options are changes to the
   *  current theme, and Reset removes them all. */
  import Icon from './Icon.svelte';
  import { copyText } from '../core/clipboard';
  import { closeOnPressOutside, wrapTab } from './focus';
  import { onMount, tick } from 'svelte';
  import { on } from 'svelte/events';
  import type { Reader } from '../reader/reader.svelte';
  import { ui, toast } from '../state.svelte';
  import { settings, save, sizeOf, SIZES, type Settings, type Layout } from '../reader/settings.svelte';
  import {
    allThemes,
    themes,
    themeById,
    optionsOf,
    optionChanged,
    anyOptionChanged,
    setOption,
    resetOptions,
    resolve,
    deleteUserTheme,
    FACES,
    typeOf,
    type Options,
    type Theme,
  } from '../reader/themes.svelte';
  import { STOCK } from '../reader/palette';
  import { exportTheme } from '../reader/themefile';
  import { loadPreviews, previewFace, previewFamily, previewsHere } from './previews.svelte';
  import { editor } from './editor.svelte';
  import { shell } from '../core/shell';

  let { reader }: { reader: Reader } = $props();
  type Page = 'main' | 'style';
  let page = $state<Page>('main');
  let panel: HTMLElement;
  const prev = document.activeElement as HTMLElement | null;

  const theme = $derived(themeById(settings.theme));
  const o = $derived(optionsOf(theme));
  const dark = $derived(reader.appearance.isDark());
  const size = $derived.by(() => {
    ui.layoutVersion;
    return reader.M.fs;
  });

  onMount(() => {
    focusFirst();
    // `.wrap` is a dialog, which the panel can open.
    const stop = closeOnPressOutside(t => panel.contains(t) || !!t.closest('.wrap'), close);
    // The panel handles its keys wherever the focus is.
    const stopKeys = on(window, 'keydown', key, { capture: true });
    return () => {
      stop();
      stopKeys();
      prev?.focus?.({ preventScroll: true });
    };
  });
  function focusFirst() {
    panel?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true });
  }
  async function go(p: Page) {
    page = p;
    await tick();
    focusFirst();
  }
  function close() {
    ui.dialog = null;
  }

  const relayout = () => void reader.settingsChanged();
  // The size is a number of steps from the theme's size, and applies to every theme. Nothing
  // happens at either end of the scale.
  function setSize(d: number) {
    if (sizeOf(reader.appearance.look.size, settings.step + d) === sizeOf(reader.appearance.look.size)) return;
    settings.step += d;
    save();
    relayout();
  }
  function set<K extends keyof Settings>(k: K, v: Settings[K]) {
    if (settings[k] === v) return;
    settings[k] = v;
    save();
    if (k === 'layout' || k === 'theme') relayout();
  }
  function opt<K extends keyof Options>(k: K, v: Options[K]) {
    if (o[k] === v) return;
    setOption(theme, k, v);
    relayout();
  }
  /** The range and the step of each slider. The theme's own value is 0, except for line spacing,
   *  which is an absolute number. */
  const R = {
    lineSpacing: [1, 2, 0.05],
    charSpacing: [-10, 10, 1],
    wordSpacing: [-50, 50, 5],
    margins: [-10, 10, 1],
  } as const;
  /** The faces to choose from: the bundled ones, and the theme's own if it is not one of them. */
  const faces = $derived(FACES.some(f => f.family === theme.type.family) ? FACES : [theme.type, ...FACES]);
  const pct = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + '%';

  function cycleTheme(d: number) {
    const list = allThemes(),
      i = list.findIndex(t => t.id === theme.id);
    set('theme', list[(i + d + list.length) % list.length].id);
  }
  function newTheme() {
    editor.start(theme, true);
    ui.dialog = 'theme';
  }
  function editTheme() {
    editor.start(theme, false);
    ui.dialog = 'theme';
  }
  async function exportIt() {
    const text = exportTheme({ ...theme, type: typeOf(theme), options: o });
    if (await copyText(text)) toast('Theme copied as text');
    shell.saveText(`${theme.name}.theme.json`, text, 'json');
  }
  function deleteIt() {
    // Read now, because `theme` changes with the setting.
    const { id, name } = theme;
    set('theme', 'book');
    deleteUserTheme(id);
    void go('main');
    toast(`${name} deleted`);
  }

  const APPEAR: Settings['appearance'][] = ['auto', 'light', 'dark'];
  const LAYOUTS: Layout[] = ['auto', 1, 2, 3];

  /** The panel's keys. Help.svelte lists them. T and Shift+T go in opposite directions, so the case
   *  of a letter matters. */
  const KEYS: Partial<Record<string, () => void>> = {
    Escape: () => (page !== 'main' ? void go('main') : close()),
    s: close,
    S: close,
    '-': () => setSize(-1),
    _: () => setSize(-1),
    '=': () => setSize(1),
    '+': () => setSize(1),
    t: () => cycleTheme(1),
    T: () => cycleTheme(-1),
    p: () => set('appearance', APPEAR[(APPEAR.indexOf(settings.appearance) + 1) % 3]),
    '1': () => set('layout', 1),
    '2': () => set('layout', 2),
    '3': () => set('layout', 3),
    a: () => set('layout', 'auto'),
    c: () => void go(page === 'style' ? 'main' : 'style'),
    b: () => opt('boldText', !o.boldText),
    j: () => opt('justify', !o.justify),
    y: () => opt('hyphenate', !o.hyphenate),
    n: newTheme,
  };
  /** The keys that go back from the second page to the first. */
  const BACK = new Set(['Backspace', 'ArrowLeft', 'h']);

  function key(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    // A text field handles its own keys, and the arrow keys move a slider.
    const typing = (e.target as Element).closest?.(
      'input[type=text], input[type=range], input:not([type]), textarea, [contenteditable]',
    );
    if (typing && k !== 'Escape') return;
    if (k === 'Tab') {
      wrapTab(e, panel);
      return;
    }
    const run =
      BACK.has(k) && page !== 'main'
        ? () => go('main')
        : k === '0' && page === 'style'
          ? () => {
              resetOptions(theme);
              relayout();
            }
          : KEYS[k];
    if (!run) return;
    run();
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  const card = (t: Theme) => {
    const p = resolve(t, dark).palette ?? STOCK[dark ? 'dark' : 'light'];
    return `--pp:${p.paper};--pi:${p.ink}`;
  };
  const face = (t: Theme) => {
    const r = resolve(t, dark);
    const ax = r.axes.map(([k, v]) => `"${k}" ${v}, `).join('');
    return `font-family:${previewFamily(typeOf(t))};font-weight:${r.wght};font-variation-settings:${ax}"wght" ${r.wght}`;
  };
  // The "Aa" of all the cards appears at the same time, once all their faces have loaded, or after
  // 1 s if one is slow. If all have loaded already, it is shown at once.
  const cardFaces = () =>
    allThemes().map(t => {
      const r = resolve(t, dark);
      return `${r.wght} 21px ${previewFace(typeOf(t))}`;
    });
  let facesIn = $state(previewsHere() && cardFaces().every(f => document.fonts.check(f, 'Aa')));
  $effect(() => {
    if (facesIn) return;
    const all = loadPreviews().then(() =>
      Promise.all(cardFaces().map(f => document.fonts.load(f, 'Aa').catch(() => []))),
    );
    void Promise.race([all, new Promise(r => setTimeout(r, 1000))]).then(() => (facesIn = true));
  });
</script>

{#snippet slider(label: string, k: keyof typeof R, value: string)}
  <label class="row sl">
    <span class="lbl">
      {label}{#if optionChanged(theme, k)}<span class="dot" title="Changed from {theme.name}’s design"></span>{/if}
    </span>
    <input
      type="range"
      min={R[k][0]}
      max={R[k][1]}
      step={R[k][2]}
      value={o[k]}
      aria-valuetext={value}
      oninput={e => opt(k, +e.currentTarget.value)}
    />
    <span class="val" aria-hidden="true">{value}</span>
  </label>
{/snippet}
{#snippet toggle(label: string, on: boolean, flip: () => void, keyName: string, changed = false)}
  <button
    class="row tg"
    role="switch"
    aria-checked={on}
    onclick={flip}
    title={keyName ? `${label} (${keyName})` : label}
  >
    <span class="lbl">
      {label}{#if changed}<span class="dot"></span>{/if}
    </span>
    <span class="sw" aria-hidden="true"></span>
  </button>
{/snippet}
{#snippet seg<T>(label: string, items: { v: T; t: string; k?: string }[], cur: T, pick: (v: T) => void)}
  <div class="seg" role="group" aria-label={label}>
    {#each items as it}
      <button aria-pressed={cur === it.v} onclick={() => pick(it.v)} title={it.k ? `${it.t} (${it.k})` : it.t}>
        {it.t}
      </button>
    {/each}
  </div>
{/snippet}

<div class="panel lift" bind:this={panel} role="dialog" aria-label="Type and appearance" tabindex="-1">
  {#key page}
    <div class="page">
      {#if page === 'main'}
        <div class="pill size" role="group" aria-label="Size">
          <button
            data-first
            onclick={() => setSize(-1)}
            aria-label="Smaller type"
            title="Smaller type (−)"
            disabled={size <= SIZES[0]}
          >
            <span class="a1">A</span>
          </button>
          <button
            onclick={() => setSize(1)}
            aria-label="Larger type"
            title="Larger type (+)"
            disabled={size >= SIZES[SIZES.length - 1]}
          >
            <span class="a2">A</span>
          </button>
        </div>
        <div class={['themes', { in: facesIn }]} role="group" aria-label="Theme">
          {#each allThemes() as t (t.id)}
            <button class="th" aria-pressed={t.id === theme.id} onclick={() => set('theme', t.id)}>
              <span class="aa" style="{card(t)};{face(t)}">Aa</span>
              <span class="nm">{t.name}</span>
            </button>
          {/each}
        </div>
        <div class="list">
          {@render toggle(
            'Match device',
            settings.appearance === 'auto',
            () => set('appearance', settings.appearance === 'auto' ? (dark ? 'dark' : 'light') : 'auto'),
            'P',
          )}
          {#if settings.appearance !== 'auto'}
            <div class="row">
              <span class="lbl">Appearance</span>
              {@render seg(
                'Appearance',
                [
                  { v: 'light', t: 'Light' },
                  { v: 'dark', t: 'Dark' },
                ],
                settings.appearance,
                v => set('appearance', v as Settings['appearance']),
              )}
            </div>
          {/if}
          <button class="row nav" onclick={() => go('style')} title="Style (C)">
            <span class="lbl">
              Style{#if anyOptionChanged(theme)}<span class="dot" title="Changed from {theme.name}’s design"
                ></span>{/if}
            </span>
            <span class="sum">
              Font, spacing, margins <span class="chev"><Icon sign="right" size={18} /></span>
            </span>
          </button>
          {#if ui.touch}
            <button class="row nav" onclick={() => (ui.dialog = 'help')}>
              <span class="lbl">Gestures</span>
              <span class="chev"><Icon sign="right" size={18} /></span>
            </button>
          {/if}
        </div>
      {:else}
        <header class="ph sub">
          <button class="back" data-first onclick={() => go('main')} aria-label="Back" title="Back (Esc)">
            <Icon sign="left" />
          </button>
          <h2>Style</h2>
          <button
            class="txt"
            disabled={!anyOptionChanged(theme)}
            onclick={() => {
              resetOptions(theme);
              relayout();
            }}
            title="Back to {theme.name}’s design (0)"
          >
            Reset
          </button>
        </header>
        <div class="faces" role="group" aria-label="Font">
          {#each faces as f (f.family)}
            <button aria-pressed={o.face === f.family} onclick={() => opt('face', f.family)}>
              <span style="font-family: {previewFamily(f)}">{f.family}</span>
              {#if f.family === theme.type.family}<span class="own">{theme.name}’s</span>{/if}
            </button>
          {/each}
        </div>
        <div class="list">
          {@render slider('Line spacing', 'lineSpacing', o.lineSpacing.toFixed(2))}
          {@render slider('Letter spacing', 'charSpacing', pct(o.charSpacing))}
          {@render slider('Word spacing', 'wordSpacing', pct(o.wordSpacing))}
          {@render slider('Margins', 'margins', pct(o.margins))}
        </div>
        <div class="list">
          {@render toggle('Justify', o.justify, () => opt('justify', !o.justify), 'J', optionChanged(theme, 'justify'))}
          {@render toggle(
            'Hyphenate',
            o.hyphenate,
            () => opt('hyphenate', !o.hyphenate),
            'Y',
            optionChanged(theme, 'hyphenate'),
          )}
          {@render toggle(
            'Bold text',
            o.boldText,
            () => opt('boldText', !o.boldText),
            'B',
            optionChanged(theme, 'boldText'),
          )}
          <!-- A window as narrow as a phone's has room for one column only. -->
          {#if !ui.phone}
            <div class="row">
              <span class="lbl">Columns</span>
              {@render seg(
                'Columns',
                LAYOUTS.map(v => ({ v, t: v === 'auto' ? 'Auto' : String(v), k: v === 'auto' ? 'A' : String(v) })),
                settings.layout,
                v => set('layout', v as Layout),
              )}
            </div>
            {#if settings.layout !== 'auto' && ui.colsReduced}<p class="note">
                Not enough width for {settings.layout} columns; showing {ui.cols}.
              </p>{/if}
          {/if}
          {@render toggle(
            'Less motion',
            settings.motion === 'reduce',
            () => set('motion', settings.motion === 'reduce' ? 'system' : 'reduce'),
            '',
          )}
        </div>
        <div class="foot">
          <button class="txt" onclick={newTheme} title="New theme (N)">New theme from this</button>
          {#if themes.user.some(t => t.id === theme.id)}
            <span class="sp"></span>
            <button class="txt" onclick={editTheme}>Edit</button>
            <button class="txt" onclick={exportIt}>Export</button>
            <button class="txt danger" onclick={deleteIt}>Delete</button>
          {/if}
        </div>
      {/if}
    </div>
  {/key}
</div>

<style>
  .panel {
    /* Above the menu button at the end of the foot. */
    position: absolute;
    z-index: 45;
    bottom: calc(var(--edge-bottom) + 64px);
    right: 10px;
    width: 344px;
    max-width: calc(100% - 20px);
    box-sizing: border-box;
    /* The panel is never taller than the window: its page scrolls inside it. The shadow is an
       image, so scrolling does not repaint it. */
    max-height: calc(100% - 76px);
    display: flex;
    flex-direction: column;
    background: var(--dialog);
    color: var(--ink);
    border-radius: var(--r-l);
    border: 1px solid var(--rule);
    outline: none;
    animation: open 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes open {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.98);
      transform-origin: bottom right;
    }
  }
  .page {
    padding: 14px 14px 12px;
    display: grid;
    gap: 10px;
    animation: page 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    touch-action: pan-y;
    overscroll-behavior: contain;
    border-radius: inherit;
  }
  @keyframes page {
    from {
      opacity: 0;
      transform: translateX(10px);
    }
  }
  .ph {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 30px;
    padding: 0 2px;
  }
  .ph h2 {
    margin: 0;
    font: 650 var(--t-m) / 1.2 var(--f-ui);
    color: var(--ink);
    flex: 1;
  }
  .ph.sub h2 {
    text-align: center;
  }
  .ph.sub > :last-child {
    min-width: 52px;
    text-align: right;
  }
  button {
    appearance: none;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    padding: 0;
  }
  button:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .back {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    color: var(--ink-2);
    background: var(--read);
  }
  :global(html:not(.touchui)) .back:hover {
    background: var(--hover);
  }
  :global(.touchui) .back {
    width: 40px;
    height: 40px;
  }
  .txt {
    font: 500 var(--t-s) / 1 var(--f-ui);
    color: var(--accent);
    padding: 6px 4px;
    border-radius: var(--r-s);
  }
  .txt.danger {
    color: var(--danger);
  }

  .pill {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    background: var(--read);
    border-radius: var(--r-m);
    padding: 3px;
    gap: 3px;
  }
  .pill button {
    height: 38px;
    border-radius: calc(var(--r-m) - 3px);
    display: grid;
    place-items: center;
    color: var(--ink-2);
  }
  :global(html:not(.touchui)) .pill button:hover:not(:disabled) {
    background: var(--hover);
  }
  .a1 {
    font: 600 14px/1 var(--f-book);
  }
  .a2 {
    font: 600 22px/1 var(--f-book);
  }

  .themes {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px 6px;
    padding: 2px 0;
  }
  .th {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 4px 0;
    border-radius: var(--r-m);
    color: var(--ink-2);
  }
  .th .aa {
    width: 52px;
    height: 52px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--pp);
    font-size: 21px;
    line-height: 1;
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--pi) 16%, transparent);
    color: transparent;
    transition: color var(--calm);
  }
  .themes.in .th .aa {
    color: var(--pi);
  }
  /* The element is clipped for the ellipsis, and at a line height of 1.2 that cuts off a p. */
  .th .nm {
    font: 500 13px/1.4 var(--f-ui);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .th[aria-pressed='true'] {
    color: var(--ink);
  }
  .th[aria-pressed='true'] .aa {
    box-shadow:
      0 0 0 2px var(--dialog),
      0 0 0 4px var(--accent);
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-height: 42px;
    padding: 0 4px;
    width: 100%;
    box-sizing: border-box;
    text-align: left;
    border-radius: var(--r-s);
  }
  .row.nav,
  .row.tg {
    cursor: pointer;
  }
  .sum {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    font: 400 var(--t-s) / 1 var(--f-ui);
    color: var(--ink-3);
  }
  /* The list of faces, each name in its own face. */
  .faces {
    display: grid;
    padding: 3px;
    border-radius: var(--r-m);
    background: var(--read);
  }
  .faces button {
    height: 34px;
    padding: 0 10px;
    border-radius: calc(var(--r-m) - 3px);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 16px;
    color: var(--ink);
  }
  .faces button[aria-pressed='true'] {
    background: var(--dialog);
    box-shadow: 0 0 0 1px var(--rule);
  }
  :global(html:not(.touchui)) .faces button:not([aria-pressed='true']):hover {
    background: var(--hover);
  }
  .faces .own {
    font: 400 13px/1 var(--f-ui);
    color: var(--ink-3);
  }
  .row.sl {
    display: grid;
    grid-template-columns: 96px minmax(0, 1fr) 44px;
    gap: 10px;
  }
  /* The slider's value: a number, or the change from the theme's value in percent. */
  .val {
    font: 500 var(--t-s) / 1 var(--f-ui);
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .sl input {
    width: 100%;
    margin: 0;
    accent-color: var(--accent);
  }
  :global(html:not(.touchui)) .row.nav:hover,
  :global(html:not(.touchui)) .row.tg:hover {
    background: var(--hover);
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font: 500 var(--t-s) / 1.25 var(--f-ui);
    color: var(--ink);
  }
  .chev {
    display: grid;
    color: var(--ink-3);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }
  .seg {
    display: inline-grid;
    grid-auto-flow: column;
    background: var(--read);
    border-radius: var(--r-m);
    padding: 3px;
    gap: 2px;
  }
  .seg button {
    height: 30px;
    min-width: 40px;
    padding: 0 10px;
    border-radius: calc(var(--r-m) - 3px);
    font: 600 13px/1 var(--f-ui);
    color: var(--ink-2);
  }
  :global(html:not(.touchui)) .seg button:not([aria-pressed='true']):hover {
    background: var(--hover);
  }
  .seg button[aria-pressed='true'] {
    background: var(--dialog);
    color: var(--ink);
    box-shadow: 0 0 0 1px var(--rule);
  }
  .note {
    margin: -4px 4px 0;
    font: 500 13px/1.4 var(--f-ui);
    color: var(--ink-3);
  }

  .list {
    display: grid;
  }
  .list > :global(*) + :global(*) {
    border-top: 1px solid var(--rule);
    border-radius: 0;
  }
  .sw {
    flex: none;
    width: 40px;
    height: 24px;
    border-radius: 12px;
    background: var(--rule);
    position: relative;
    transition: background-color var(--quick);
  }
  .sw::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: 0 1px 2px oklch(0 0 0 / 0.25);
    transition: transform var(--quick);
  }
  [aria-checked='true'] > .sw {
    background: var(--accent);
  }
  [aria-checked='true'] > .sw::after {
    transform: translateX(16px);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 0 0;
    border-top: 1px solid var(--rule);
    padding-top: 8px;
  }
  .foot .sp {
    flex: 1;
  }
  /* In a low window (a laptop at 200%) the rows are closer, so that the panel need not scroll. */
  @media (max-height: 700px) {
    .page {
      gap: 6px;
      padding: 10px 12px 10px;
    }
    .th {
      height: 58px;
    }
    .th .aa {
      font-size: 22px;
    }
    .row {
      min-height: 36px;
    }
    .pill button {
      height: 32px;
    }
  }
  /* On a phone the panel is at the bottom edge, as wide as the screen, above the home indicator.
     Its controls are 44 px high, for touch. */
  @media (max-width: 640px) {
    .panel {
      top: auto;
      left: 0;
      right: 0;
      bottom: var(--kb, 0px);
      width: auto;
      max-width: none;
      max-height: calc(100% - 52px - var(--edge-top));
      border-radius: var(--r-l) var(--r-l) 0 0;
      border-width: 1px 0 0;
      animation: rise 0.28s cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .page {
      padding: 14px 16px calc(12px + var(--edge-bottom));
      gap: 10px;
    }
    .th {
      height: 60px;
    }
    .th .aa {
      font-size: 22px;
    }
  }
  @keyframes rise {
    from {
      transform: translateY(24px);
      opacity: 0;
    }
  }
  :global(.touchui) .pill button {
    height: 42px;
  }
  :global(.touchui) .row {
    min-height: 44px;
  }
  :global(.touchui) .seg button {
    height: 38px;
    min-width: 46px;
  }
  :global(.touchui) .txt {
    padding: 12px 6px;
  }
</style>
