<script lang="ts">
  /** A collection of the reader's own: renamed, or deleted. */
  import { toast } from '../../state.svelte';
  import Dialog from '../../ui/Dialog.svelte';
  import { deleteShelf, renameShelf, type Collection } from './shelves.svelte';

  let { collection: c, onclose }: { collection: Collection; onclose: () => void } = $props();
  // svelte-ignore state_referenced_locally
  let name = $state(c.name);
</script>

<Dialog label="Collection {c.name}" {onclose}>
  <div>
    <p class="eyebrow">Collection</p>
    <h2>{c.name}</h2>
    <p class="where">
      {c.books.length} book{c.books.length === 1 ? '' : 's'}. Deleting it leaves the books in the library.
    </p>
  </div>
  <form
    class="new"
    onsubmit={e => {
      e.preventDefault();
      renameShelf(c.id, name);
      onclose();
    }}
  >
    <input class="field" type="text" bind:value={name} aria-label="Name" data-autofocus />
    <button class="btn" type="submit" disabled={!name.trim() || name.trim() === c.name}>Rename</button>
  </form>
  <div class="acts two">
    <button
      class="btn quiet"
      onclick={() => {
        const said = `Deleted “${c.name}”.`;
        onclose();
        deleteShelf(c.id);
        toast(said);
      }}
    >
      Delete the collection
    </button>
    <button class="btn primary" onclick={onclose}>Done</button>
  </div>
</Dialog>
