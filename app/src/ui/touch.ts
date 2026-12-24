/** A touch screen, and a phone's own ways: what is a touch screen, the page never zooming,
 *  what a phone's keyboard covers. */
import { ui } from '../state.svelte';

/** Sets `ui.touch`, and the class `touchui` that the styles use, on a device whose pointer is a
 *  finger, or once the screen is touched. It is about the device, not the window's width: a narrow
 *  window can have a keyboard and a mouse. */
export function watchTouch() {
  const html = document.documentElement;
  const mark = () => {
    ui.touch = true;
    html.classList.add('touchui');
  };
  if (
    matchMedia('(pointer: coarse)').matches ||
    (navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches)
  )
    mark();
  addEventListener('touchstart', mark, { once: true, passive: true });
}

/** Safari zooms the page on a pinch whatever `touch-action` says on some elements (its own
 *  gesture events come first): the page never zooms (tokens.css). */
export function noPageZoom() {
  for (const t of ['gesturestart', 'gesturechange'] as const)
    document.addEventListener(t, e => e.preventDefault(), { passive: false });
}

/** What a phone's keyboard covers: iOS leaves a fixed page its full height and lays the
 *  keyboard over its foot (and may scroll the view to the field being typed in). The
 *  part still visible is given as `--vv-top` and `--kb` (from the top and the bottom), so
 *  dialogs sit above the keyboard rather than under it. */
export function followKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const html = document.documentElement;
  const set = () => {
    const top = Math.max(0, vv.offsetTop),
      kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    html.style.setProperty('--vv-top', `${top}px`);
    html.style.setProperty('--kb', `${kb}px`);
  };
  vv.addEventListener('resize', set);
  vv.addEventListener('scroll', set);
  set();
}
