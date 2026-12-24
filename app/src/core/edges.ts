/** Sets the colour that a phone's browser shows behind its status bar and its toolbar. It is the
 *  colour of what is on the screen: the book's paper, or the background of an enlarged picture.
 *  `ms` is the duration of the change.
 *
 *  Browsers take the colour from different places. Chrome on Android uses `theme-color`. Safari 26
 *  on iOS ignores that. It takes the background of a `position: fixed` element that is at least 90%
 *  wide and that a hit test finds 4 px inside the top or bottom edge, or else that of the body, and
 *  fills the area under its bars with it (WebKit `LocalFrameView::fixedContainerEdges`). For Safari
 *  there is therefore a strip of the page's colour at each edge (`.edge-strip` in tokens.css).
 *  Safari samples an element when it appears, so the strips are hidden and shown again after the
 *  colour has changed. */
import { isSafari, whenIdle } from './env';
import { tellPage } from './embed';

let meta: HTMLMetaElement | null = null;
let probe: CanvasRenderingContext2D | null = null;
let strips: HTMLElement[] = [];
let again = 0;

export function edges(color: string, ms: number) {
  const html = document.documentElement;
  // The colour is set on each element, not in a custom property on the root. Every element inherits
  // custom properties, so changing one restyles the whole page, which costs a frame.
  for (const el of [html, document.body, ...strips]) {
    el.style.transitionDuration = `${ms}ms`;
    el.style.backgroundColor = color;
  }
  if (!strips.length && isSafari) {
    strips = ['top', 'bottom'].map(side => {
      const d = document.createElement('div');
      d.className = `edge-strip ${side}`;
      d.setAttribute('aria-hidden', 'true');
      d.style.backgroundColor = color;
      document.body.prepend(d);
      return d;
    });
  }
  clearTimeout(again);
  if (strips.length)
    again = window.setTimeout(() => {
      for (const d of strips) d.style.display = 'none';
      requestAnimationFrame(() => {
        for (const d of strips) d.style.display = '';
      });
    }, ms + 60);
  // `theme-color` is set when the browser is idle, because reading the colour forces a restyle.
  whenIdle(() => {
    if (!meta) {
      for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.remove();
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.append(meta);
    }
    meta.content = hex(resolve(color));
    // typeset.js colours the edges of the host page with it while the book fills the window.
    tellPage('paper', { paper: meta.content });
  });
}

/** Replaces the custom properties in a colour, such as `var(--paper)`, by their values. */
function resolve(color: string): string {
  const cs = getComputedStyle(document.documentElement);
  return color.replace(/var\((--[\w-]+)\)/g, (_, k) => cs.getPropertyValue(k).trim());
}

/** Any CSS colour as #rrggbb. Browsers do not accept every syntax in `theme-color`. */
function hex(color: string): string {
  probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!probe) return color;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = '#000';
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}
