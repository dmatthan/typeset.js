/** Touch screens: detects one, prevents the page from being zoomed, and tracks the area that an
 *  on-screen keyboard covers. */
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

/** Prevents pinch zoom in Safari. Its gesture events come first, so on some elements it zooms
 *  whatever `touch-action` is (tokens.css). */
export function noPageZoom() {
  for (const t of ['gesturestart', 'gesturechange'] as const)
    document.addEventListener(t, e => e.preventDefault(), { passive: false });
}

/** Sets `--vv-top` and `--kb`: how much of the window is not visible at the top and at the bottom,
 *  while an on-screen keyboard is open. iOS does not make a page with fixed height smaller for the
 *  keyboard, which covers its bottom, and it may scroll the view to the focused field. Dialogs use
 *  the two variables to stay above the keyboard. */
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
