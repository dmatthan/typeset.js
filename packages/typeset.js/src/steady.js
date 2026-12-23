// A book's box keeps its height while a phone app's bars slide. A browser's `vh` stays as it is
// while its bars come and go; the browser inside another app (the Google app's, on an iPhone)
// has a view that itself grows and shrinks with them, `vh` with it, and a box measured in it, the
// element's own height or a site's `80vh`, would set its book again at every scroll. Another
// width (a phone turned, a page zoomed, a window split), or a height more than a quarter away,
// is another size, and the box takes it.

/** @type {WeakSet<HTMLElement>} */
const known = new WeakSet();

/** Watches a box, for as long as it is there.
 *  @param {HTMLElement} box */
export function steady(box) {
  if (known.has(box)) return;
  known.add(box);
  const rule = document.createElement('style'),
    clip = document.createElement('div'),
    tall = document.createElement('div');
  clip.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  tall.style.height = '100vh';
  clip.append(tall);
  box.shadowRoot?.append(rule, clip);
  // the window the box's height is for, `vh` as it last was, the box's height by itself, and
  // whether it is kept at that
  let width = 0,
    whole = 0,
    vh = 0,
    own = 0,
    kept = false;
  const keep = (/** @type {boolean} */ on) => {
    kept = on;
    // (over the page's own rule for it, which is what moves)
    const h = `${own}px !important`;
    rule.textContent = on ? `:host(:not([open])) { height: ${h}; min-height: ${h}; max-height: ${h}; }` : '';
  };
  const watch = new ResizeObserver(() => {
    const w = document.documentElement.clientWidth,
      now = tall.offsetHeight;
    // (taken off the page)
    if (!now) return;
    if (w !== width || Math.abs(now - whole) > whole / 4) {
      keep(false);
      [width, whole] = [w, now];
    } else if (!kept && now !== vh && box.offsetHeight !== own) keep(true);
    vh = now;
    if (!kept) own = box.offsetHeight;
  });
  watch.observe(tall);
  watch.observe(box);
}
