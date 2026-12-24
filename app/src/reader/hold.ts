/** Fades the old page into the new one when the text is laid out again (another size, typeface or
 *  spacing, or a resized window). The old page stays usable until the new one is ready. In the
 *  frame in which the new one replaces it (`show` in reader.svelte.ts), a copy of the old columns
 *  is placed over the page, and fades out. Clicks and taps go to the page underneath.
 *
 *  While it fades, the copy moves so that the line at the top of the page ends where the same line
 *  is on the new page. The animation uses only opacity and a transform, so the compositor runs it
 *  even when the main thread is busy. With reduced motion there is no fade. */
import { setVars, type Vars } from './paint';
import { reduceMotion } from './settings.svelte';

const FADE_MS = 180;
/** The copy is removed after this time even if its animation has not finished. */
const AT_MOST_MS = 1000;
/** The most that the copy is scaled up or down. Its first line ends exactly on the new one; the
 *  other lines need not match, because the copy has faded by then. */
const SCALE = 0.1;

export interface Point {
  x: number;
  y: number;
}

/** Where a line begins, in `stage`'s coordinates: the last line in `cols` of block `b` (an index in
 *  its section) that starts at or before the offset `off`. */
export function lineStart(stage: HTMLElement, cols: HTMLElement[], b: number, off: number): Point | null {
  let best: HTMLElement | null = null;
  for (const c of cols)
    for (const l of c.querySelectorAll<HTMLElement>(`.ln[data-b="${b}"]`))
      if (+l.dataset.s! <= off && (!best || +l.dataset.s! > +best.dataset.s!)) best = l;
  if (!best) return null;
  const r = best.getBoundingClientRect(),
    st = stage.getBoundingClientRect();
  return { x: r.left - st.left, y: r.top - st.top };
}

export class Hold {
  private el: HTMLElement | null = null;
  /** The element that moves. It is inside `el`, which has the paper and fades. */
  private box: HTMLElement | null = null;
  private fading: Animation | null = null;
  private lost = 0;
  /** Where the line at the top begins in the copy, in the stage's coordinates. */
  private from: Point | null = null;

  /** Places a copy of `cols`, the columns in view, over `stage`, where `track` shows them now.
   *  `vars` are the styles that the columns were laid out with, because the page's own change in
   *  the same frame. `from` is where the line at the top begins, in the stage's coordinates. */
  take(stage: HTMLElement, track: HTMLElement, cols: (HTMLElement | undefined)[], vars: Vars, from: Point | null) {
    this.drop();
    const el = document.createElement('div');
    el.className = 'hold';
    el.setAttribute('aria-hidden', 'true');
    setVars(el, vars);
    const box = document.createElement('div');
    box.className = 'held';
    const t = document.createElement('div');
    t.className = 'track';
    // The computed transform includes a turn that is in progress.
    t.style.transform = getComputedStyle(track).transform;
    // Other code finds columns, notes and marks by their data attributes. It must not find those of
    // the copy.
    for (const c of cols) {
      if (!c) continue;
      const k = c.cloneNode(true) as HTMLElement;
      for (const e of [k, ...k.querySelectorAll<HTMLElement>('*')])
        for (const a of [...e.attributes]) if (a.name.startsWith('data-')) e.removeAttribute(a.name);
      t.append(k);
    }
    box.append(t);
    el.append(box);
    stage.append(el);
    this.el = el;
    this.box = box;
    this.from = from;
    this.lost = window.setTimeout(() => this.drop(), AT_MOST_MS);
  }

  /** Starts the fade, once the new page is displayed. The line at the top moves to `to`, its place
   *  on the new page in the stage's coordinates. `scale` is the ratio of the new type size to the
   *  old one, limited by `SCALE`. */
  release(to: Point | null = null, scale = 1) {
    const el = this.el,
      box = this.box,
      from = this.from;
    if (!el || !box || this.fading) return;
    if (reduceMotion()) {
      this.drop();
      return;
    }
    const timing: KeyframeAnimationOptions = {
      duration: FADE_MS,
      easing: 'cubic-bezier(.3, 0, .2, 1)',
      fill: 'forwards',
    };
    if (from && to) {
      const s = Math.min(1 + SCALE, Math.max(1 - SCALE, scale));
      box.style.transformOrigin = `${from.x}px ${from.y}px`;
      box.animate(
        [{ transform: 'none' }, { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) scale(${s})` }],
        timing,
      );
    }
    const a = (this.fading = el.animate([{ opacity: 1 }, { opacity: 0 }], timing));
    a.onfinish = () => {
      if (this.fading === a) this.drop();
    };
  }

  /** Removes the copy at once. */
  drop() {
    clearTimeout(this.lost);
    this.fading?.cancel();
    this.fading = null;
    this.el?.remove();
    this.el = this.box = null;
    this.from = null;
  }
}
