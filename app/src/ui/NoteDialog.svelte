<script lang="ts">
  /** A highlight's note, with the passage it is on: to write, change or take away. */
  import Dialog from './Dialog.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui } from '../state.svelte';
  import { chapTitle } from '../reader/render';
  import { quoteOf } from '../reader/annotations';
  import { touchUI } from './touch';

  let { reader }: { reader: Reader } = $props();
  // svelte-ignore state_referenced_locally
  const a = reader.ownNotes?.list.find(x => x.id === ui.noteFor);
  let text = $state(a?.note ?? '');
  let ta: HTMLTextAreaElement | undefined = $state();
  // the field ready to write in (on a touch screen a note already written is there to read
  // first: its keyboard comes when the field is tapped)
  $effect(() => {
    if (!a?.note || !touchUI()) ta?.focus();
  });
  // svelte-ignore state_referenced_locally
  const key = a?.ranges[0].key;
  // svelte-ignore state_referenced_locally
  const where = key ? chapTitle(reader.book!, reader.strip!.keyIndex.get(key)?.[0] ?? 0) : '';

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
    <button class="btn quiet" onclick={removeAll}>Remove</button>
    <button class="btn primary" onclick={done}>Done</button>
  </div>
</Dialog>

<style>
  /* the passage, quoted: the book's face, quiet, no fill or rule */
  .q {
    margin: 0;
    /* (a passage over several paragraphs: a blank line between them) */
    white-space: pre-line;
    font: italic 400 var(--t-m) / 1.5 var(--f-book);
    color: var(--ink-2);
    /* (never less than its words: in a phone's window on its side the dialog scrolls) */
    flex: none;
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
