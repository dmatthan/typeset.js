<script lang="ts">
  /** The dialog that lists the keyboard shortcuts, or on a touch screen the gestures. It has only
   *  those of the features that the page offers. */
  import { features, type Features } from '../core/embed';
  import Dialog from './Dialog.svelte';
  import { ui } from '../state.svelte';
  let { onclose }: { onclose: () => void } = $props();
  const touch = $derived(ui.touch);
  /** The keys (on a touch screen, the gesture), what they do, and the feature that they belong to,
   *  if the page can turn it off. In the keys, " | " separates alternatives, a space separates keys
   *  that are pressed together, and "1–4" is a range. */
  type Row = [string, string, (keyof Features)?];
  type Group = [string, Row[], (keyof Features)?];
  const gestures: Group[] = [
    [
      'Reading',
      [
        ['Tap an edge', 'Next or previous page'],
        ['Swipe', 'Turn the page'],
        ['Tap the middle', 'Show or hide the controls'],
        ['Hold a word', 'Select text', 'highlights'],
        ['Tap a note marker', 'Open the note'],
        ['Tap a picture', 'Enlarge the picture'],
      ],
    ],
  ];
  const keyGroups: Group[] = [
    [
      'Reading',
      [
        ['Space | ⇧ Space', 'Next or previous page'],
        [ui.rtl ? '← | →' : '→ | ←', 'Next or previous column'],
        ['] | [', 'Next or previous chapter'],
        ['⌫', 'Back to where you were'],
        ['M', 'Contents', 'contents'],
        ['B', 'Bookmark', 'highlights'],
        ['/ | Ctrl F', 'Find in the book', 'find'],
        ['S', 'Type and appearance', 'settings'],
        ['C', 'Columns', 'settings'],
        ['F', 'Expand, or full screen', 'fullscreen'],
      ],
    ],
    [
      'Highlights',
      [
        ['1–4', 'Highlight in a colour'],
        ['N', 'Add a note'],
        ['C', 'Copy with reference'],
        ['X', 'Remove'],
      ],
      'highlights',
    ],
    [
      'A paragraph',
      [
        ['V', 'Choose a paragraph'],
        ['J | K', 'Next or previous paragraph'],
        ['O', 'Open note, link or picture'],
        ['X | N', 'Highlight, or add a note'],
      ],
      'highlights',
    ],
    [
      'Find',
      [
        ['Enter | ⇧ Enter', 'Next or previous match'],
        ['N | ⇧ N', 'The same, from the text'],
        ['Esc', 'Close the search'],
      ],
      'find',
    ],
    [
      'Type and appearance',
      [
        ['− | +', 'Smaller or larger type'],
        ['T | ⇧ T', 'Next or previous theme'],
        ['P', 'Light or dark'],
        ['C', 'Style'],
        ['B | J | Y', 'Bold, justify, hyphenate'],
        ['1 | 2 | 3 | A', 'Columns'],
        ['0', 'Reset the style'],
        ['N', 'New theme'],
      ],
      'settings',
    ],
    [
      'Anywhere',
      [
        ['?', 'Keyboard shortcuts'],
        ['Esc', 'Close'],
      ],
    ],
  ];
  const here = (n?: keyof Features) => !n || features[n];
  const shown = $derived(
    (touch ? gestures : keyGroups)
      .filter(([, , n]) => here(n))
      .map(([name, rows]) => [name, rows.filter(([, , n]) => here(n))] as const),
  );
  /** The keys of a row as they are drawn: for each alternative its keys, each as one key or as the
   *  two ends of a range. */
  const alternatives = (keys: string) =>
    keys.split(' | ').map(a => a.split(' ').map(k => (k.length > 1 && k.includes('–') ? k.split('–') : [k])));
</script>

<Dialog label={touch ? 'Gestures' : 'Keyboard shortcuts'} {onclose} wide>
  <h2>{touch ? 'Gestures' : 'Keyboard shortcuts'}</h2>
  <div class="cols">
    {#each shown as [name, rows]}
      <section>
        <h3>{name}</h3>
        <dl>
          {#each rows as [keys, what]}
            <div class="row">
              <dt class="keys">
                {#if touch}<span class="g">{keys}</span>
                {:else}
                  {#each alternatives(keys) as alt, i}
                    {#if i}<span class="or" aria-label="or">/</span>{/if}
                    {#each alt as k}{#if k.length === 2}<kbd>{k[0]}</kbd><span class="to" aria-label="to">–</span><kbd>
                          {k[1]}
                        </kbd>{:else}<kbd>{k[0]}</kbd>{/if}{/each}
                  {/each}
                {/if}
              </dt>
              <dd class="what">{what}</dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
  </div>
  <div class="acts"><button class="btn" data-autofocus onclick={onclose} title="Done (Esc)">Done</button></div>
</Dialog>

<style>
  .cols {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 22px 36px;
  }
  h3 {
    margin: 0 0 6px;
    font: 600 var(--t-s) / 1.3 var(--f-ui);
    color: var(--ink-3);
  }
  /* The column of keys is as wide as the widest keys in its group, so that keys never wrap. */
  dl {
    margin: 0;
    display: grid;
    grid-template-columns: max-content 1fr;
    column-gap: 16px;
  }
  .row {
    display: contents;
  }
  .keys {
    display: flex;
    align-items: center;
    gap: 3px;
    margin: 0;
    min-height: 30px;
  }
  dd {
    align-self: center;
  }
  dd {
    margin: 0;
    font: 400 var(--t-s) / 1.35 var(--f-ui);
    color: var(--ink);
  }
  /* A key, drawn as a key of a keyboard. */
  kbd {
    box-sizing: border-box;
    min-width: 24px;
    height: 24px;
    padding: 0 6px;
    display: inline-grid;
    place-items: center;
    border-radius: var(--r-xs);
    border: 1px solid var(--rule);
    box-shadow: 0 1px 0 var(--rule);
    background: var(--surface);
    font: 500 13px/1 var(--f-ui);
    color: var(--ink);
    opacity: 1;
  }
  .or,
  .to {
    font: 400 13px/1 var(--f-ui);
    color: var(--ink-3);
    padding: 0 1px;
  }
  .g {
    font: 500 var(--t-s) / 1.35 var(--f-ui);
    color: var(--ink);
  }
</style>
