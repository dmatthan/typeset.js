<script lang="ts">
  /** The writer has sent a newer draft to the link this book came by: read it, with
   *  this reader's notes carried over, or later. Asked when the book opens, never while
   *  it is being read. */
  import { count } from '../../core/say';
  import Dialog from '../../ui/Dialog.svelte';
  import type { Reader } from '../../reader/reader.svelte';
  import { ui, toast } from '../../state.svelte';
  import { app } from '../state.svelte';
  import { takeNewDraft } from '../reader/draft';
  import { removeBook } from './library';

  let { reader }: { reader: Reader } = $props();
  let busy = $state(false);
  // svelte-ignore state_referenced_locally
  const version = app.newDraft ?? 0;
  function later() {
    ui.dialog = null;
    app.newDraft = null;
  }
  async function take() {
    busy = true;
    try {
      const old = (await reader.core.library()).find(e => e.id === reader.book?.id);
      if (!old) return;
      const taken = await takeNewDraft(reader.core, old, version);
      ui.dialog = null;
      app.newDraft = null;
      if (!taken) {
        toast('You have this draft already.');
        return;
      }
      const { entry, carried } = taken;
      reader.close();
      await removeBook(reader.core, old.id);
      app.libVersion++;
      await reader.open(entry.id);
      toast(
        `The new draft. ${carried.mine ? `${count(carried.mine, 'note of yours', 'notes of yours')} carried over${carried.mineLost ? `; ${carried.mineLost} on words no longer there, kept in your notebook` : ''}.` : ''}`,
        6000,
      );
    } catch (e) {
      toast(`The new draft could not be opened: ${(e as Error).message}`, 6000);
      busy = false;
    }
  }
</script>

<Dialog label="A new draft" onclose={later}>
  <div>
    <p class="eyebrow">A new draft</p>
    <h2>{reader.book?.title}</h2>
    <p class="where">A newer draft is ready. Your highlights and notes come with you.</p>
  </div>
  <div class="acts two">
    <button class="btn" disabled={busy} onclick={later}>Later</button>
    <button class="btn primary" disabled={busy} data-autofocus onclick={take}>
      {busy ? 'Opening…' : 'Read the new draft'}
    </button>
  </div>
</Dialog>
