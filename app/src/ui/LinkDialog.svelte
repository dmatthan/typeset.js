<script lang="ts">
  /** Asks before a link out of the book is opened (`openLink` in reader/references.ts). */
  import { shell } from '../core/shell';
  import { ui } from '../state.svelte';
  import Dialog from './Dialog.svelte';

  const url = ui.leaving,
    u = shell.outward(url);
  // For an email link only the address is shown, for a web link the whole URL.
  const where = u?.protocol === 'mailto:' ? u.pathname : url;
  const close = () => {
    ui.dialog = null;
    ui.leaving = '';
  };
  function open() {
    close();
    window.open(u!.href, '_blank', 'noopener,noreferrer');
  }
</script>

<!-- Open has the focus, so that Enter opens the link. -->
<Dialog label="Open this link" onclose={close}>
  <div>
    {#if u?.protocol === 'mailto:'}<p class="eyebrow">Email</p>{/if}
    <h2>Open this link?</h2>
    <p class="where addr">{where}</p>
  </div>
  <div class="acts two">
    <button class="btn" onclick={close}>Cancel</button>
    <button class="btn primary" data-autofocus onclick={open}>Open</button>
  </div>
</Dialog>

<style>
  /* A long URL can break anywhere, so that it stays inside the dialog. */
  .addr {
    overflow-wrap: anywhere;
  }
</style>
