/** Focus and presses for menus, panels and dialogs. */
import { on } from 'svelte/events';

/** The elements that Tab stops at. */
const STOPS = 'button:not([disabled]), input, [tabindex="0"]';

/** Keeps Tab inside `within`: from the last control to the first, and back. Call it on keydown. */
export function wrapTab(e: KeyboardEvent, within: HTMLElement) {
  const f = [...within.querySelectorAll<HTMLElement>(STOPS)];
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) {
    e.preventDefault();
    f[f.length - 1].focus();
  } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) {
    e.preventDefault();
    f[0].focus();
  }
}

/** Calls `close` when something outside `within` is pressed. With a finger the press does nothing
 *  else, so that it does not turn the page. Returns a function that stops listening. */
export const closeOnPressOutside = (within: (el: Element) => boolean, close: () => void) =>
  on(
    window,
    'pointerdown',
    e => {
      if (within(e.target as Element)) return;
      if (e.pointerType !== 'mouse') e.stopPropagation();
      close();
    },
    { capture: true },
  );
