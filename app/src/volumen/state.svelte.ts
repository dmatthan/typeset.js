/** The app's own state, beside the reader's (`../state.svelte.ts`): the library's turn to
 *  be read again, the invitation, welcome and newer draft a link brings, and the dialogs
 *  only the app shows. */

import type { LibEntry } from '../core/types';

/** The app's dialogs. They show in the reader's place for a dialog (`ui.dialog`), one dialog
 *  at a time, whoever's it is: the app adds its ids to the reader's. */
declare module '../state.svelte' {
  interface Dialogs {
    remove: true;
    book: true;
    shelf: true;
    send: true;
    share: true;
    invite: true;
    welcome: true;
    fbexport: true;
    draft: true;
    newdraft: true;
    epub: true;
  }
}

/** Reactive state the app's parts read. */
export const app = $state({
  /** Bumps when the library should be re-read. */
  libVersion: 0,
  /** The book of the library a dialog is about (its own, sharing it, saving it, removing
   *  it), and the collection being renamed or deleted (its id). */
  about: null as null | LibEntry,
  collection: '',
  /** A book just added that looks like a new draft of one in the library: DraftDialog. */
  draft: null as null | { from: LibEntry; to: LibEntry },
  /** An invitation to share books, from its link, until it is used (InviteDialog). */
  invite: '',
  /** A book just arrived by link: who sent it (WelcomeDialog, once per book). */
  welcome: null as null | { by: string },
  /** A newer draft at the link the open book came by (its version): NewDraftDialog. */
  newDraft: null as null | number,
});
