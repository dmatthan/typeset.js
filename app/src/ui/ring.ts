/** The focus ring follows the keyboard: the page is marked `keyed` (tokens.css draws the
 *  ring under it) when Tab moves focus, or an arrow key does; the next press of a pointer
 *  takes it off. The browser's own rule (`:focus-visible`) also rings a text field tapped
 *  and whatever the reader focuses after any key at all, which no keyboard asked for. */
export function ringFollowsKeys() {
  const html = document.documentElement;
  let arrow = -Infinity;
  addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      if (e.key === 'Tab') html.classList.add('keyed');
      else if (e.key.startsWith('Arrow')) arrow = e.timeStamp;
    },
    true,
  );
  // (an arrow that moved focus, in a menu or a list, at once or a frame later; one that
  // turned the page moved none)
  addEventListener(
    'focusin',
    () => {
      if (performance.now() - arrow < 100) html.classList.add('keyed');
    },
    true,
  );
  addEventListener('pointerdown', () => html.classList.remove('keyed'), true);
}
