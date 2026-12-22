<script lang="ts">
  /** A book removed from the library: asked first, with what goes with it. */
  import type { Core, LibEntry } from '../../core/types';
  import Dialog from '../../ui/Dialog.svelte';
  import { sharedOf } from '../core/service';
  import { takeOut } from './library';

  let { core, book, onclose }: { core: Core; book: LibEntry; onclose: () => void } = $props();

  function remove() {
    onclose();
    void takeOut(core, book.id);
  }
</script>

<Dialog
  label="Remove a book"
  {onclose}
  onkey={e => {
    // (Enter is the button's it is on, and that is Keep it)
    if (e.key !== 'y') return false;
    remove();
    return true;
  }}
>
  <div>
    <p class="eyebrow">Remove from the library</p>
    <h2>{book.title}</h2>
    <p class="where">
      Your place, highlights and notes for this book are removed too.{#if sharedOf(book.id)}
        Its link stops working, and readers’ notes waiting for you go with it.{/if}
    </p>
  </div>
  <div class="acts two">
    <button class="btn" data-autofocus onclick={onclose}>Keep it</button>
    <button class="btn primary" onclick={remove}>Remove</button>
  </div>
</Dialog>
