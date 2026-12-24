// Keeps the height of a book's box while the bars of a phone's browser slide in and out. In most
// browsers `vh` does not change then. In the browser inside another app, such as the Google app on
// an iPhone, the window is resized, and `vh` with it. A box with a height in `vh`, as the default
// has, would then lay its book out again at every scroll. The box takes a new height only if the
// window's width changes, or its height by more than a quarter.

/** @type {WeakSet<HTMLElement>} */
const known = new WeakSet();

/** Watches a box until it is removed from the page.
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
  // The size of the window that the box's height belongs to, the last height of 100vh, the height
  // that the page's styles give the box, and whether the box is kept at it.
  let width = 0,
    whole = 0,
    vh = 0,
    own = 0,
    kept = false;
  const keep = (/** @type {boolean} */ on) => {
    kept = on;
    // `!important`, because it is the page's own rule that changes the height.
    const h = `${own}px !important`;
    rule.textContent = on ? `:host(:not([open])) { height: ${h}; min-height: ${h}; max-height: ${h}; }` : '';
  };
  // The resize event comes before the next frame is drawn, so the changed height never shows.
  const resized = () => {
    if (!box.isConnected) {
      removeEventListener('resize', resized);
      watch.disconnect();
      rule.remove();
      clip.remove();
      known.delete(box);
      return;
    }
    const w = document.documentElement.clientWidth,
      now = tall.offsetHeight;
    if (w !== width || Math.abs(now - whole) > whole / 4) {
      keep(false);
      [width, whole] = [w, now];
    } else if (!kept && now !== vh && box.offsetHeight !== own) keep(true);
    vh = now;
    if (!kept) own = box.offsetHeight;
  };
  // The page has changed the box's height, and the window has the same size.
  const watch = new ResizeObserver(() => {
    if (!kept && tall.offsetHeight === vh) own = box.offsetHeight;
  });
  resized();
  addEventListener('resize', resized);
  watch.observe(box);
}
