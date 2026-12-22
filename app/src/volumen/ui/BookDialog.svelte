<script lang="ts">
  /** A book of the library: its collections, then what can be done with it (one list, as a
   *  phone's menus have it), Done. */
  import type { LibEntry } from '../../core/types';
  import { ui, toast } from '../../state.svelte';
  import Dialog from '../../ui/Dialog.svelte';
  import { stale } from '../reader/reread';
  import { addToShelf, createShelf, shelves, toggleShelf } from './shelves.svelte';

  let { book, onclose }: { book: LibEntry; onclose: () => void } = $props();
  let newName = $state('');

  function addNew() {
    const c = createShelf(newName);
    if (c) {
      addToShelf(c.id, book.id);
      newName = '';
      toast(`In “${c.name}”.`);
    }
  }
  /** 1 to 9 put it in a collection or take it out; X removes it. */
  function key(e: KeyboardEvent) {
    if ((e.target as Element).closest?.('input')) return false;
    const c = e.key >= '1' && e.key <= '9' ? shelves.list[+e.key - 1] : undefined;
    if (c) toggleShelf(c.id, book.id);
    else if (e.key === 'x' || e.key === 'Delete') ui.dialog = 'remove';
    else return false;
    return true;
  }
</script>

<Dialog label={book.title} {onclose} onkey={key}>
  <div>
    <h2>{book.title}</h2>
    {#if book.author}<p class="by">{book.author}</p>{/if}
    {#if stale(book) && !book.source}<p class="where">
        Opened by an earlier version. Add the file again to update it.
      </p>{/if}
  </div>
  <div class="cols" role="group" aria-label="Collections">
    <h3>Collections</h3>
    {#each shelves.list as c (c.id)}
      <label class="col-row">
        <input type="checkbox" checked={c.books.includes(book.id)} onchange={() => toggleShelf(c.id, book.id)} /><span
          class="cn"
        >
          {c.name}
        </span>
      </label>
    {/each}
    <form
      class="new"
      onsubmit={e => {
        e.preventDefault();
        addNew();
      }}
    >
      <input class="field" type="text" placeholder="New collection" bind:value={newName} aria-label="New collection" />
      <button class="btn" type="submit" disabled={!newName.trim()}>Add</button>
    </form>
  </div>
  <div class="actions" role="group" aria-label="Actions">
    <button onclick={() => (ui.dialog = 'share')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M6 12v7h12v-7" /></svg>Share as a link…
    </button>
    {#if book.source}<button onclick={() => (ui.dialog = 'epub')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M8 11l4 4 4-4M5 19h14" /></svg>Save as EPUB…
      </button>{/if}
    <button class="danger" onclick={() => (ui.dialog = 'remove')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>Remove from
      library…
    </button>
  </div>
  <div class="acts">
    <button class="btn primary" data-autofocus onclick={onclose}>Done</button>
  </div>
</Dialog>

<style>
  .by {
    margin: 4px 0 0;
    font: 500 var(--t-m) / 1.3 var(--f-ui);
    color: var(--ink-3);
  }
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px;
  }
  .cols h3 {
    margin: 0 0 4px;
    font: 600 var(--t-s) / 1.3 var(--f-ui);
    color: var(--ink-3);
  }
  /* what can be done with the book: rows of one group, a hairline between them */
  /* (the first and last rows rounded as the list is: a list that clipped them could be
     squeezed by a short dialog, its rows cut off) */
  .actions {
    display: grid;
    border-radius: var(--r-m);
    background: var(--surface);
    border: 1px solid var(--rule);
  }
  .actions button:first-child {
    border-radius: calc(var(--r-m) - 1px) calc(var(--r-m) - 1px) 0 0;
  }
  .actions button:last-child {
    border-radius: 0 0 calc(var(--r-m) - 1px) calc(var(--r-m) - 1px);
  }
  .actions button {
    appearance: none;
    border: 0;
    background: none;
    cursor: pointer;
    min-height: 48px;
    padding: 0 16px;
    display: flex;
    align-items: center;
    gap: 12px;
    text-align: left;
    font: 500 var(--t-m) / 1.2 var(--f-ui);
    color: var(--ink);
  }
  .actions button + button {
    border-top: 1px solid var(--rule);
  }
  .actions svg {
    flex: none;
    width: 20px;
    height: 20px;
    stroke: currentColor;
    fill: none;
    stroke-width: var(--stroke);
    stroke-linecap: round;
    stroke-linejoin: round;
    color: var(--ink-2);
  }
  .actions .danger,
  .actions .danger svg {
    color: var(--danger);
  }
  :global(html:not(.touchui)) .actions button:hover {
    background: var(--hover);
  }
  .col-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    padding: 0 10px;
    border-radius: var(--r-s);
    cursor: pointer;
    font: 600 var(--t-m) / 1.2 var(--f-ui);
    color: var(--ink);
  }
  :global(html:not(.touchui)) .col-row:hover {
    background: var(--hover);
  }
  .col-row input {
    width: 18px;
    height: 18px;
    accent-color: var(--accent);
    margin: 0;
  }
  .col-row .cn {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
