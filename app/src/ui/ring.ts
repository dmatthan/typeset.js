/** Shows the focus ring only when the keyboard moved the focus. Tab, or an arrow key that moves the
 *  focus, sets the class `keyed` on the root element, for which tokens.css draws the ring. The next
 *  press of a pointer removes it. The browser's own rule, `:focus-visible`, also matches a text
 *  field that was tapped, and an element that a script focused after any key press. */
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
  // An arrow key in a menu or a list moves the focus at once or a frame later. One that turns the
  // page does not move it.
  addEventListener(
    'focusin',
    () => {
      if (performance.now() - arrow < 100) html.classList.add('keyed');
    },
    true,
  );
  addEventListener('pointerdown', () => html.classList.remove('keyed'), true);
}
