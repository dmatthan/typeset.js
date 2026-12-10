/** The app's own state, beside the reader's (`../state.svelte.ts`): the library's turn to
 *  be read again, the invitation, welcome and newer draft a link brings, and the sheets
 *  only the app shows. */

/** The app's sheets. They show in the reader's place for a sheet (`ui.sheet`), one sheet
 *  at a time, whoever's it is: the app adds its ids to the reader's. */
declare module '../state.svelte' {
  interface Sheets {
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
  /** An invitation to share books, from its link, until it is used (InviteSheet). */
  invite: '',
  /** A book just arrived by link: who sent it (WelcomeSheet, once per book). */
  welcome: null as null | { by: string },
  /** A newer draft at the link the open book came by (its version): NewDraftSheet. */
  newDraft: null as null | number,
});
