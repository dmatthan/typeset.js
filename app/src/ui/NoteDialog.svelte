<script lang="ts">
  /** The dialog for a highlight's note, with the highlighted text. */
  import Dialog from './Dialog.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import { chapTitle } from '../reader/render';
  import { quoteOf } from '../reader/annotations';

  let { reader }: { reader: Reader } = $props();
  // svelte-ignore state_referenced_locally
  const a = reader.ownNotes.list.find(x => x.id === ui.noteFor);
  let text = $state(a?.note ?? '');
  let ta: HTMLTextAreaElement | undefined = $state();
  // The field gets the focus, except on a touch screen when there is a note already. The user can
  // then read the note before a tap on the field opens the keyboard.
  $effect(() => {
    if (!a?.note || !ui.touch) ta?.focus();
  });
  // svelte-ignore state_referenced_locally
  const key = a?.ranges[0].key;
  // svelte-ignore state_referenced_locally
  const where = key ? chapTitle(reader.book, reader.strip.keyIndex.get(key)?.[0] ?? 0) : '';

  function close() {
    ui.dialog = null;
    ui.noteFor = '';
  }
  function done() {
    if (a) reader.marking.setNote(a.id, text.trim());
    close();
  }
  function removeAll() {
    if (a) reader.marking.unhighlight(a.id);
    close();
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      done();
    }
  }
</script>

<Dialog label="Note" onclose={done} wide>
  <div>
    <p class="eyebrow">{where}</p>
    <h2>Note</h2>
  </div>
  {#if a}<blockquote class="q">“{quoteOf(a)}”</blockquote>{/if}
  <textarea bind:this={ta} bind:value={text} onkeydown={keys} rows="5" placeholder="Add a note" aria-label="Your note"
  ></textarea>
  <div class="acts two">
    <button class="btn quiet" onclick={removeAll}>Remove highlight</button>
    <button class="btn primary" onclick={done}>Done</button>
  </div>
</Dialog>

<style>
  /* The highlighted text, in the book's typeface. */
  .q {
    margin: 0;
    /* Text from several paragraphs has a blank line between them. */
    white-space: pre-line;
    font: italic 400 var(--t-m) / 1.5 var(--f-book);
    color: var(--ink-2);
    max-height: 9em;
    overflow: auto;
  }
  textarea {
    box-sizing: border-box;
    width: 100%;
    resize: vertical;
    min-height: 7em;
    border: 0;
    border-radius: var(--r-m);
    background: var(--read);
    color: var(--ink);
    font: 400 var(--t-m) / 1.5 var(--f-ui);
    padding: 12px 14px;
    outline: none;
  }
  textarea:focus {
    box-shadow: 0 0 0 2px color-mix(in oklab, var(--accent) 45%, transparent);
  }
</style>
