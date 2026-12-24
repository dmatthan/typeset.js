/** The surface: keeps the columns in view, and a few ahead of the motion, in the DOM, and moves the
 *  track that contains them. */
import { whenIdle } from '../core/env';
import { across, slot, type Metrics } from './geometry';
import type { Strip } from './strip';
import { fitColumn } from './verify';

/** Seconds ahead of the motion for which columns must exist. The compositor draws a move also
 *  between the page's frames, which can be 33 ms apart. So the page builds what will be visible
 *  until its next frame, and some more. */
const LEAD_S = 0.1;

/** How long the track rests before the columns of the next turn are built, so that this does not
 *  fall in the last frames of a turn or in the bar's fade. */
const SETTLE_MS = 250;

export interface RenderSource {
  strip: Strip;
  M: Metrics;
  column(col: number): string;
  isLeaf(col: number): boolean;
}

/** The track and the columns that exist at the moment. The positions come from motion.ts. */
export class Surface {
  private cols = new Map<number, HTMLElement>();
  private base = 0;

  /** The move that the compositor is drawing (`glide`). */
  private anim: Animation | null = null;
  /** The timer and the idle callback of `prebuild`. */
  private settle = 0;
  private unidle = () => {};

  constructor(
    public track: HTMLElement,
    private src: () => RenderSource,
  ) {}

  private x(pos: number) {
    const { M } = this.src();
    return slot(M, 0) - across(M, pos - this.base);
  }

  /** The track's transform at `pos`. At a whole column it is rounded to device pixels. */
  private at(pos: number) {
    let x = this.x(pos);
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (Math.abs(pos - Math.round(pos)) < 1e-4) x = Math.round(x * dpr) / dpr;
    return `translate3d(${x.toFixed(3)}px,0,0)`;
  }

  /** Places the track at `pos`. `v` is the speed in columns per second. The columns ahead of the
   *  motion are built early, one per frame, so that none has to be built in the frame in which it
   *  becomes visible. If `glided` is true, the compositor has already moved the track (`glide`).
   *  `to` is where the move ends, or NaN if that is not known. */
  place(pos: number, v = 0, glided = false, to = NaN) {
    if (!glided || !this.anim) {
      this.stop();
      this.track.style.transform = this.at(pos);
    }
    this.ensureVisible(pos, v, to);
  }

  /** Hands a move to the compositor. `at(t)` is the position `t` seconds after `t0` (a frame's time
   *  on the document's timeline). `times` are the times of the keyframes, from 0 to the move's end;
   *  between them the movement is linear. The animation runs at the screen's frame rate, not at the
   *  page's, which Safari halves in Low Power Mode. The track stays where it ends. */
  glide(at: (t: number) => number, times: number[], t0: number) {
    this.stop();
    const T = times[times.length - 1];
    const frames = times.map(t => ({ offset: t / T, transform: this.at(at(t)) }));
    this.track.style.transform = frames[frames.length - 1].transform;
    const a = (this.anim = this.track.animate(frames, { duration: T * 1000, easing: 'linear' }));
    a.startTime = t0;
    a.onfinish = () => {
      if (this.anim === a) this.anim = null;
    };
  }

  private stop() {
    if (!this.anim) return;
    this.anim.cancel();
    this.anim = null;
  }

  /** The first and the last column that are visible while the track moves from `a` to `b`. */
  private seen(a: number, b = a): [number, number] {
    const { M, strip } = this.src();
    return [
      Math.max(0, Math.floor(Math.min(a, b) - (M.x0 + M.G) / M.P)),
      Math.min(strip.N - 1, Math.ceil(Math.max(a, b) + (M.W - M.x0) / M.P)),
    ];
  }

  /** Builds the columns that are visible at `pos` or will be before the next frame. If the end of
   *  the move is known (`to`), the columns up to there are built too, one per frame; after a rest
   *  they usually exist already (`prebuild`). In a glide or a drag, columns are built ahead
   *  depending on the speed. */
  private ensureVisible(pos: number, v = 0, to = NaN) {
    const { strip } = this.src();
    const [lo, hi] = this.seen(pos, pos + v * LEAD_S);
    this.quiet();
    const ahead = Math.round(Math.min(10, Math.max(2, Math.abs(v) * 0.6)));
    // Columns outside this range are removed. It contains the visible columns, more of them in the
    // direction of the motion, and all that are visible at the move's end, which can be 16 columns
    // away after a spin of the wheel.
    const [tLo, tHi] = Number.isFinite(to) ? this.seen(to) : [lo, hi];
    const aLo = Math.min(tLo, v < -0.05 ? Math.max(0, lo - ahead) : Math.max(0, lo - 2));
    const aHi = Math.max(tHi, v > 0.05 ? Math.min(strip.N - 1, hi + ahead) : Math.min(strip.N - 1, hi + 2));
    for (const [col, el] of this.cols)
      if (col < aLo - 2 || col > aHi + 2) {
        el.remove();
        this.cols.delete(col);
      }
    for (let col = lo; col <= hi; col++) if (!this.cols.has(col)) this.make(col);
    if (!v && Math.abs(pos - Math.round(pos)) < 1e-4) {
      this.prebuild(lo, hi);
      return;
    }
    if (Number.isFinite(to)) {
      const d = to > pos ? 1 : -1;
      for (let col = d > 0 ? hi + 1 : lo - 1; col >= tLo && col <= tHi; col += d)
        if (!this.cols.has(col)) {
          this.make(col);
          return;
        }
      return;
    }
    // One column ahead per frame, nearest first.
    for (let d = 0; d < ahead + 2; d++) {
      const col = v >= 0 ? hi + 1 + d : lo - 1 - d;
      if (col >= aLo && col <= aHi && !this.cols.has(col)) {
        this.make(col);
        return;
      }
    }
    for (const col of [lo - 1, hi + 1, lo - 2, hi + 2])
      if (col >= aLo && col <= aHi && !this.cols.has(col)) {
        this.make(col);
        return;
      }
  }

  /** Builds the columns that the next turn in either direction will show, so that nothing has to be
   *  built during the turn. This starts when the track has rested for `SETTLE_MS`, and builds one
   *  column at a time while the browser is idle, nearest first. `ensureVisible` keeps up to four on
   *  either side. */
  private prebuild(lo: number, hi: number) {
    const { M, strip } = this.src();
    const want: number[] = [];
    for (let d = 1; d <= Math.min(M.N + 1, 4); d++) want.push(hi + d, lo - d);
    const next = () => {
      const col = want.find(c => c >= 0 && c < strip.N && !this.cols.has(c));
      if (col === undefined) return;
      this.make(col);
      this.unidle = whenIdle(next);
    };
    this.settle = window.setTimeout(() => (this.unidle = whenIdle(next)), SETTLE_MS);
  }

  /** Cancels `prebuild`, because the track moves. */
  private quiet() {
    clearTimeout(this.settle);
    this.unidle();
  }

  private make(col: number) {
    const src = this.src();
    const el = document.createElement('div');
    el.className = src.isLeaf(col) ? 'col leafcol' : 'col';
    // Screen readers read the text from spoken.ts. A leaf in view is exposed (`Reader.arrive`).
    el.setAttribute('aria-hidden', 'true');
    el.dataset.col = String(col);
    el.style.left = `${across(src.M, col - this.base)}px`;
    el.innerHTML = src.column(col);
    // The columns are in reading order in the DOM, so that a selection across columns follows the
    // text.
    let next: HTMLElement | null = null,
      nextCol = Infinity;
    for (const [j, c] of this.cols)
      if (j > col && j < nextCol) {
        nextCol = j;
        next = c;
      }
    this.cols.set(col, el);
    this.track.insertBefore(el, next);
    fitColumn(el, src.M.fs);
  }

  /** Moves the origin of the coordinates to `col`. Far from it, rounding would blur the text. */
  rebase(col: number) {
    if (Math.abs(col - this.base) < 16) return;
    this.stop();
    const { M } = this.src();
    this.base = col;
    for (const [c, el] of this.cols) el.style.left = `${across(M, c - this.base)}px`;
  }

  /** Removes all columns, and cancels `prebuild`. */
  clear() {
    this.quiet();
    // One change to the DOM instead of one per column.
    this.track.replaceChildren();
    this.cols.clear();
  }

  /** Adds `by` to the numbers of the columns. Those for which `stays` returns true are kept as they
   *  are. The others are removed, and the missing ones around `pos` are built. */
  renumber(by: number, pos: number, stays: (el: HTMLElement) => boolean) {
    const was = [...this.cols];
    this.cols.clear();
    this.base += by;
    for (const [col, el] of was) {
      if (!stays(el)) {
        el.remove();
        continue;
      }
      el.dataset.col = String(col + by);
      this.cols.set(col + by, el);
    }
    this.place(pos);
  }

  /** Builds all the columns in view again. */
  reset(pos: number) {
    this.clear();
    this.base = Math.round(pos);
    this.place(pos);
  }

  refresh(col: number) {
    const el = this.cols.get(col);
    if (el) {
      el.innerHTML = this.src().column(col);
      fitColumn(el, this.src().M.fs);
    }
  }

  columnEl(col: number) {
    return this.cols.get(col);
  }
  rendered() {
    return this.cols.entries();
  }
}
