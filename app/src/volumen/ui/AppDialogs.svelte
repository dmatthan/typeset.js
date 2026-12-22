<script lang="ts">
  /** The app's dialogs, each by its id (`ui.dialog`): the library's, over its shelves, and
   *  those about sharing, over the open book. They are in the app's own colours; the
   *  reader's are in the page's (ReaderDialogs.svelte). */
  import type { Core } from '../../core/types';
  import type { Reader } from '../../reader/reader.svelte';
  import { ui } from '../../state.svelte';
  import Help from '../../ui/Help.svelte';
  import { app } from '../state.svelte';
  import BookDialog from './BookDialog.svelte';
  import DraftDialog from './DraftDialog.svelte';
  import EpubDialog from './EpubDialog.svelte';
  import FeedbackExportDialog from './FeedbackExportDialog.svelte';
  import InviteDialog from './InviteDialog.svelte';
  import NewDraftDialog from './NewDraftDialog.svelte';
  import RemoveDialog from './RemoveDialog.svelte';
  import SendDialog from './SendDialog.svelte';
  import ShareDialog from './ShareDialog.svelte';
  import ShelfDialog from './ShelfDialog.svelte';
  import WelcomeDialog from './WelcomeDialog.svelte';
  import { shelves } from './shelves.svelte';

  let { core, reader }: { core: Core; reader: Reader } = $props();
  const collection = $derived(shelves.list.find(c => c.id === app.collection));
  const onclose = () => (ui.dialog = null);
</script>

{#if ui.view === 'library'}
  {#if ui.dialog === 'help'}<Help {onclose} />{/if}
  {#if ui.dialog === 'invite' && app.invite}<InviteDialog {core} />{/if}
  {#if ui.dialog === 'draft' && app.draft}<DraftDialog {core} {...app.draft} {onclose} />{/if}
  {#if ui.dialog === 'shelf' && collection}<ShelfDialog {collection} {onclose} />{/if}
  {#if app.about}
    {#if ui.dialog === 'book'}<BookDialog book={app.about} {onclose} />{/if}
    {#if ui.dialog === 'share'}<ShareDialog {core} book={app.about} {onclose} />{/if}
    {#if ui.dialog === 'epub'}<EpubDialog {core} book={app.about} {onclose} />{/if}
    {#if ui.dialog === 'remove'}<RemoveDialog {core} book={app.about} {onclose} />{/if}
  {/if}
{:else if reader.book}
  {#if ui.dialog === 'send'}<SendDialog {reader} />{/if}
  {#if ui.dialog === 'welcome'}<WelcomeDialog {reader} />{/if}
  {#if ui.dialog === 'newdraft' && app.newDraft}<NewDraftDialog {reader} />{/if}
  {#if ui.dialog === 'fbexport' && reader.readersNotes}<FeedbackExportDialog {reader} />{/if}
{/if}
