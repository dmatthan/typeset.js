<script lang="ts">
  /** A note with the passage it is on: one's own, to write, change or take away; another
   *  reader's, to read, and settle. */
  import Dialog from './Dialog.svelte';
  import type { Reader } from '../reader/reader.svelte';
  import { ui, toast } from '../state.svelte';
  import { chapTitle } from '../reader/render';
  import { quoteOf } from '../reader/annotations';
  import { when } from '../core/say';
  import { touchUI } from './touch';

  let { reader }: { reader: Reader } = $props();
  // svelte-ignore state_referenced_locally
  const a = reader.ownNotes?.list.find(x => x.id === ui.noteFor);
  // svelte-ignore state_referenced_locally
  const theirs = a ? null : (reader.readersNotes?.find(ui.noteFor) ?? null);
  let text = $state(a?.note ?? '');
  let ta: HTMLTextAreaElement | undefined = $state();
  // the field ready to write in (on a touch screen a note already written is there to read
  // first: its keyboard comes when the field is tapped)
  $effect(() => {
    if (!a?.note || !touchUI()) ta?.focus();
  });
  // svelte-ignore state_referenced_locally
  const key = a?.ranges[0].key ?? theirs?.n.key;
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
  /** Settled: off the page, kept (and reopened) among the readers' notes. */
  function resolve() {
    reader.readersNotes?.resolve(ui.noteFor);
    reader.redraw();
    close();
    toast('Resolved.');
  }
  function keys(e: KeyboardEvent) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      done();
    }
  }
</script>

{#if theirs}
  <Dialog label="Note from {theirs.reader}" onclose={close} wide>
    <div>
      <p class="eyebrow">{where}</p>
      <h2 style="--rc: var(--r{theirs.colour})"><span class="sw" aria-hidden="true"></span>{theirs.reader}</h2>
      <p class="at">{when(theirs.n.updated)}</p>
    </div>
    <blockquote class="q">“{theirs.n.quote}”</blockquote>
    <p class="txt">{theirs.n.note}</p>
    <div class="acts two">
      <button class="btn quiet" onclick={resolve}>Resolve</button>
      <button class="btn primary" onclick={close}>Done</button>
    </div>
  </Dialog>
{:else}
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
{/if}

<style>
  /* the passage, quoted: the book's face, quiet, no fill or rule */
  .q {
    margin: 0;
    /* (a passage over several paragraphs: a blank line between them) */
    white-space: pre-line;
    font: italic 400 var(--t-m) / 1.5 var(--f-book);
    color: var(--ink-2);
    max-height: 9em;
    overflow: auto;
  }
  /* another reader: their colour, as on the page */
  .sw {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 8px;
    border-radius: 50%;
    background: var(--rc);
    vertical-align: 1px;
  }
  .at {
    margin: 2px 0 0;
    font: 400 var(--t-s) / 1.4 var(--f-ui);
    color: var(--ink-3);
  }
  .txt {
    margin: 0;
    white-space: pre-line;
    font: 400 var(--t-m) / 1.5 var(--f-ui);
    max-height: 40vh;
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
