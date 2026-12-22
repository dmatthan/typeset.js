/** The app's own state, beside the reader's (`../state.svelte.ts`): the library's turn to
 *  be read again, the invitation, welcome and newer draft a link brings, and the dialogs
 *  only the app shows. */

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
  /** An invitation to share books, from its link, until it is used (InviteDialog). */
  invite: '',
  /** A book just arrived by link: who sent it (WelcomeDialog, once per book). */
  welcome: null as null | { by: string },
  /** A newer draft at the link the open book came by (its version): NewDraftDialog. */
  newDraft: null as null | number,
});
