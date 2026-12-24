/** Turns pages with the wheel or the trackpad, which browsers do not tell apart:
 *  - Each notch of a mouse wheel turns one column. Parts of a notch add up.
 *  - A swipe on a trackpad turns one column when it has gone far enough (`SWIPE`), however long the
 *    swipe and its momentum last. A new swipe starts after a pause, or when the fingers push again
 *    during the momentum of the last one.
 *  The device is guessed when a gesture begins (`isMouse`). In doubt it is a trackpad, and a mouse
 *  whose events stop looking like a wheel's becomes one. A mouse mistaken for a trackpad turns a
 *  few pages too few, but a trackpad mistaken for a mouse would turn a page with each event.
 *  The track does not follow a swipe 1:1, because the momentum (thousands of px in a second) would
 *  move it by several columns.
 *
 *  This module does not use the DOM: `feed` takes events, and `turn` is called for each turn. */

/** The parts of a wheel event that are used here: the delta along its main axis in px, the delta's
 *  unit in the event (0 px, 1 lines, 2 pages), the older `wheelDelta` on the same axis (0 if there
 *  is none), and the time in ms. */
export interface WheelInput {
  delta: number;
  mode: number;
  legacy: number;
  t: number;
}

/** A gesture ends when no event comes for this long, in ms. */
const QUIET = 200;
/** How far a swipe must go before it turns the page, in px. A light touch goes less far. */
const SWIPE = 40;
/** After a turn, the speed of a swipe rises to its peak, and then falls with the momentum. A new
 *  swipe is assumed when the speed has fallen below `FALLEN` of the peak, and then rises to `AGAIN`
 *  times its lowest value, and to at least `AGAIN_MIN` px. */
const FALLEN = 0.6,
  AGAIN = 2.2,
  AGAIN_MIN = 6;

interface Gesture {
  mouse: boolean;
  last: number;
  /** For a mouse, the notches not yet turned, and the size `q` of a notch. For a trackpad, the px
   *  since the swipe began. */
  acc: number;
  q: number;
  /** For a trackpad after a turn: the direction, and the highest and then the lowest speed. */
  turned: boolean;
  dir: number;
  peak: number;
  low: number;
}

/** Whether an event begins a gesture of a mouse wheel. It does if one of these is true:
 *  - its delta is in lines or pages (Firefox);
 *  - its delta is that of a notch already seen;
 *  - its `wheelDelta` is a multiple of 120, which is one notch (Chromium, WebKit), and not three
 *    times the delta (with the sign reversed), as those browsers give for a trackpad on a Mac;
 *  - it has no `wheelDelta`, and its delta is a whole number of 50 px or more (153 in WebKitGTK).
 *  A `wheelDelta` of the same size as the delta is ignored: events created by a script have it. */
function isMouse(e: WheelInput, known: number): boolean {
  if (e.mode !== 0) return true;
  const m = Math.abs(e.delta);
  if (known && Math.abs(m - known) < 0.5) return true;
  const made = Math.sign(e.legacy) === Math.sign(e.delta) || Math.abs(e.legacy) === Math.round(m);
  if (e.legacy && !made) return e.legacy !== -3 * e.delta && e.legacy % 120 === 0 && m >= 15;
  return Number.isInteger(e.delta) && m >= 50;
}

/** Whether an event is still a wheel's: one notch, or several at once in a fast spin. */
const notchy = (v: number, q: number) => {
  const n = Math.abs(v) / q;
  return n >= 0.99 && Math.abs(n - Math.round(n)) < 0.01;
};

export class Wheel {
  private g: Gesture | null = null;
  /** The size of a notch of the last mouse, in px. */
  private notch = 0;

  constructor(private turn: (d: 1 | -1) => void) {}

  feed(e: WheelInput) {
    const v = e.delta;
    if (!v) return;
    let g = this.g;
    if (!g || e.t - g.last > QUIET) g = this.g = this.begin(e);
    g.last = e.t;
    // No longer like a wheel's events, so this is a trackpad, which has already turned a page.
    if (g.mouse && e.mode === 0 && !notchy(v, g.q))
      Object.assign(g, { mouse: false, turned: true, dir: Math.sign(v), peak: Math.abs(v), low: Math.abs(v) });
    if (g.mouse) this.notches(g, v);
    else this.swipe(g, v);
  }

  private begin(e: WheelInput): Gesture {
    const mouse = isMouse(e, this.notch),
      q = Math.abs(e.delta);
    if (mouse) this.notch = q;
    return { mouse, last: e.t, acc: 0, q, turned: false, dir: 0, peak: 0, low: Infinity };
  }

  /** A mouse: one column for each notch. Parts of a notch add up, and turn at half a notch, so that
   *  the page turns at once. A remainder of exactly −½ does not turn it back. */
  private notches(g: Gesture, v: number) {
    g.acc += v / g.q;
    if (Math.abs(g.acc) < 0.5) return;
    do {
      const d = Math.sign(g.acc) as 1 | -1;
      this.turn(d);
      g.acc -= d;
    } while (Math.abs(g.acc) > 0.5);
  }

  /** A trackpad: one turn for each swipe, then none until the fingers push again. */
  private swipe(g: Gesture, v: number) {
    const m = Math.abs(v);
    if (g.turned) {
      if (m > g.peak) {
        g.peak = g.low = m;
        return;
      }
      g.low = Math.min(g.low, m);
      const again = g.low <= g.peak * FALLEN && m >= g.low * AGAIN && m >= AGAIN_MIN && Math.sign(v) === g.dir;
      if (!again) return;
      Object.assign(g, { turned: false, acc: 0 });
    }
    g.acc += v;
    if (Math.abs(g.acc) < SWIPE) return;
    g.dir = Math.sign(g.acc);
    this.turn(g.dir as 1 | -1);
    Object.assign(g, { turned: true, peak: m, low: m });
  }
}
