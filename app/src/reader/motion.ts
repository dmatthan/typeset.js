/**
 * Computes the position of the track during turns and drags. The position is measured in columns
 * (the index of the first column in view), and time in seconds.
 *
 * A move to a target is a quintic polynomial from the current position, speed and acceleration to
 * the target with speed and acceleration 0 (a minimum-jerk path). New input starts a new polynomial
 * from the current state, so the track does not stop or jump. Only a tap from rest starts with a
 * speed (`TAP_KICK`). With reduced motion, which is the default, a tap moves the track at once.
 *
 *   tap     moves by all the columns in view (Space) or by one (arrow keys)
 *   direct  a drag moves the track 1:1; on release it settles on the nearest column, or after a
 *           flick on the next one in that direction
 *
 * The course of a move to a target is known when it starts, so it is handed to the compositor as an
 * animation (`glide`). The compositor draws it at the screen's frame rate even if the page gets
 * fewer frames: Safari halves a page's rate in Low Power Mode and when the device is hot. The loop
 * here still runs, for what depends on the position (building the columns ahead, the running head).
 * A drag is followed frame by frame, because its course is not known.
 */

/** Seconds for a turn by one column. Each further column adds `TAP_EXTRA_S`. */
export const TAP_S = 0.55;
const TAP_EXTRA_S = 0.1;
/** A tap from rest starts at this multiple of the move's average speed, so that the track visibly
 *  moves in the first frame. */
const TAP_KICK = 1.15;
/** The most columns that the wheel can put the target ahead of the track. It ignores the rest. */
const WHEEL_LEAD = 16;
/** A drag shorter than a column, but of at least this much of one, goes on to the next column in
 *  its direction instead of going back. */
const INTENT = 0.12;
/** Keyframes per second of a move. The browser draws straight lines between them, which differ from
 *  the curve by well under a pixel. */
const KEYS_HZ = 60;
/** Times from 0 to `T` seconds, at `KEYS_HZ` per second. */
function keyTimes(T: number): number[] {
  const n = Math.max(2, Math.ceil(T * KEYS_HZ));
  return Array.from({ length: n + 1 }, (_, i) => (T * i) / n);
}

/** The current frame's time. Input arrives in the middle of a frame. A move that starts at the
 *  frame's time has already advanced in the next frame, and never goes back. */
const frameNow = () => (document.timeline?.currentTime as number | null) ?? performance.now();

class Quintic {
  private c: number[];
  constructor(
    p0: number,
    v0: number,
    a0: number,
    public p1: number,
    public T: number,
  ) {
    const h = p1 - p0,
      T2 = T * T,
      T3 = T2 * T;
    this.c = [
      p0,
      v0,
      a0 / 2,
      (20 * h - 12 * v0 * T - 3 * a0 * T2) / (2 * T3),
      (-30 * h + 16 * v0 * T + 3 * a0 * T2) / (2 * T3 * T),
      (12 * h - 6 * v0 * T - a0 * T2) / (2 * T3 * T2),
    ];
  }
  at(t: number): [number, number, number] {
    if (t >= this.T) return [this.p1, 0, 0];
    const c = this.c;
    const p = c[0] + t * (c[1] + t * (c[2] + t * (c[3] + t * (c[4] + t * c[5]))));
    const v = c[1] + t * (2 * c[2] + t * (3 * c[3] + t * (4 * c[4] + t * 5 * c[5])));
    const a = 2 * c[2] + t * (6 * c[3] + t * (12 * c[4] + t * 20 * c[5]));
    return [p, v, a];
  }
}

type Mode = 'rest' | 'traj' | 'direct';

export interface MotionHost {
  /** The last position. The first is 0. */
  max(): number;
  /** The columns that a tap moves by. */
  spread(): number;
  reduced(): boolean;
  /** Called for every frame in which the position changes. `glided` is true while the compositor
   *  draws the move. Otherwise the host has to place the track itself, which ends any animation. */
  frame(p: number, v: number, glided?: boolean): void;
  /** Starts an animation at `t0` (a frame's time). `at(t)` is the position after `t` seconds, and
   *  `times` are the times of the keyframes. */
  glide(at: (t: number) => number, times: number[], t0: number): void;
  /** Called once when the track comes to rest on a column. */
  rest(col: number): void;
}

export class Motion {
  p = 0;
  v = 0;
  a = 0;
  mode: Mode = 'rest';
  private traj: Quintic | null = null;
  /** When the move began, on the document's timeline. */
  private t0 = 0;
  private raf = 0;
  private samples: [number, number][] = []; // direct: (time, position)

  constructor(private host: MotionHost) {}

  get moving() {
    return this.mode !== 'rest';
  }
  /** Where the track will come to rest without further input. NaN during a drag. */
  get target() {
    return this.mode === 'traj' && this.traj ? this.traj.p1 : this.mode === 'rest' ? this.p : NaN;
  }

  /** Updates the state to this frame's time during a move. The compositor draws the move between
   *  the loop's frames, so a new move must not start from the state in the last frame. */
  private sync() {
    const t = Math.max(0, (frameNow() - this.t0) / 1000);
    if (this.mode === 'traj' && this.traj) [this.p, this.v, this.a] = this.traj.at(t);
  }

  private clamp(x: number) {
    return Math.max(0, Math.min(this.host.max(), x));
  }

  /** Places the track at `col` at once. */
  jump(col: number) {
    this.stopLoop();
    this.p = this.clamp(col);
    this.v = 0;
    this.a = 0;
    this.mode = 'rest';
    this.traj = null;
    this.host.frame(this.p, 0);
  }

  /** Sets the number of the column where the track rests, when the columns are renumbered. */
  renumber(col: number) {
    this.p = col;
  }

  /** Moves to `target` from the current state in `T` seconds. */
  toward(target: number, T?: number, kick = false) {
    this.sync();
    target = this.clamp(Math.round(target));
    const h = target - this.p;
    if (this.host.reduced()) {
      // With reduced motion a tap or a key moves at once. But when a drag has left the track
      // between two columns, it moves the rest of the way in a short animation, because a jump
      // there looks abrupt.
      const midway = Math.abs(this.p - Math.round(this.p)) > 0.02 || this.mode === 'direct';
      if (!midway || Math.abs(h) > 1.5) {
        this.jump(target);
        this.host.rest(target);
        return;
      }
      T = Math.min(0.16, 0.07 + 0.09 * Math.abs(h));
      kick = false;
    }
    if (T == null) T = TAP_S + TAP_EXTRA_S * Math.max(0, Math.abs(h) - 1);
    if (Math.abs(h) < 1e-4 && Math.abs(this.v) < 1e-3) {
      this.jump(target);
      this.host.rest(target);
      return;
    }
    // From rest, start with a speed, so that the track moves in the first frame.
    const v0 = this.mode === 'rest' && kick ? (Math.sign(h) * TAP_KICK * Math.abs(h)) / T : this.v;
    const traj = (this.traj = new Quintic(this.p, v0, this.mode === 'rest' ? 0 : this.a, target, T));
    this.t0 = frameNow();
    this.mode = 'traj';
    this.host.glide(t => traj.at(t)[0], keyTimes(T), this.t0);
    this.loop();
  }

  /** Moves by `n` columns (by default all those in view) from the current target. */
  tap(d: number, n = this.host.spread()) {
    const base = this.mode === 'traj' && this.traj ? this.traj.p1 : Math.round(this.p);
    // A tap has no effect while the target is still more than 1.25 taps away in the same direction.
    if (this.mode === 'traj' && Math.abs(base - this.p) > n * 1.25 && Math.sign(base - this.p) === d) return;
    this.toward(base + d * n, undefined, true);
  }

  /** A wheel notch: moves the current target by one column. Unlike with taps, every notch counts,
   *  up to `WHEEL_LEAD` columns ahead. The one move gets a new target each time, so a fast spin
   *  moves without stops. */
  notch(d: number) {
    const base = this.mode === 'traj' && this.traj ? this.traj.p1 : Math.round(this.p);
    const target = this.clamp(base + d);
    if (target === base || Math.abs(target - this.p) > WHEEL_LEAD) return;
    // In a fast spin the notches come faster than single moves would end. With a larger distance
    // the time per column is shorter, so that the track keeps up.
    const h = Math.abs(target - this.p);
    this.toward(target, h <= 1.05 ? TAP_S : Math.min(1.1, 0.38 + 0.11 * h), true);
  }

  /** Moves to `target` from the current speed, without overshoot. */
  private landOn(target: number) {
    target = this.clamp(target);
    const h = Math.abs(target - this.p),
      v = Math.abs(this.v);
    const T =
      v > 0.05 && Math.sign(target - this.p) === Math.sign(this.v)
        ? Math.max(0.3, Math.min(1.0, (1.7 * h) / v))
        : Math.max(0.35, Math.min(0.8, 0.45 + 0.25 * h));
    this.toward(target, T);
  }

  /* ---------- direct manipulation (a drag) ---------- */
  private directFrom = 0;
  directStart() {
    this.sync();
    this.stopLoop();
    this.traj = null;
    this.directFrom = this.p;
    this.mode = 'direct';
    this.a = 0;
    this.samples = [[performance.now(), this.p]];
  }

  /** Moves by `dc` columns, with resistance beyond the ends of the book. */
  directBy(dc: number) {
    if (this.mode !== 'direct') this.directStart();
    const hi = this.host.max();
    // Beyond an end the track follows the pointer less and less, up to the limit in `band`. The
    // step is added to the pointer's own position (`unband`), so that dragging back follows the
    // same curve.
    const hand = this.p < 0 ? -this.unband(-this.p) : this.p > hi ? hi + this.unband(this.p - hi) : this.p;
    const h = hand + dc;
    const p = h < 0 ? -this.band(-h) : h > hi ? hi + this.band(h - hi) : h;
    this.p = p;
    const now = performance.now();
    this.samples.push([now, p]);
    while (this.samples.length > 2 && now - this.samples[0][0] > 90) this.samples.shift();
    const [t0, p0] = this.samples[0];
    this.v = now > t0 ? ((p - p0) / (now - t0)) * 1000 : 0;
    this.host.frame(this.p, this.v);
  }
  /** How far the track is past an end when the pointer is `x` columns past it, at most 0.6.
   *  `unband` is the inverse. */
  private band(x: number) {
    return 0.6 * (1 - 1 / (x * 0.9 + 1));
  }
  private unband(e: number) {
    return (1 / (1 - Math.min(e, 0.599999) / 0.6) - 1) / 0.9;
  }

  /** Ends a drag: the track settles on one of the two columns on either side of it. */
  directEnd() {
    if (this.mode !== 'direct') return;
    // If the pointer rested before it was released, the speed is 0.
    const lastT = this.samples.length ? this.samples[this.samples.length - 1][0] : 0;
    const v = performance.now() - lastT > 60 ? 0 : this.v;
    this.v = v;
    // A flick goes on to the next column in its direction. So does a drag of less than a column
    // that was still moving that way when it ended. Otherwise the nearest column is chosen.
    const proj = this.p + v * 0.12;
    const moved = this.p - this.directFrom;
    let target: number;
    if (Math.abs(v) > 0.6) target = v > 0 ? Math.ceil(this.p + 0.02) : Math.floor(this.p - 0.02);
    else if (
      Math.abs(moved) >= INTENT &&
      Math.abs(moved) < 1 &&
      Math.abs(v) > 0.05 &&
      Math.sign(v) === Math.sign(moved)
    )
      target = moved > 0 ? Math.ceil(this.p) : Math.floor(this.p);
    else target = Math.round(proj);
    target = Math.max(Math.floor(this.p), Math.min(Math.ceil(this.p), target));
    this.landOn(target);
  }

  /* ---------- the loop ---------- */
  private loop() {
    if (this.raf) return;
    const tick = (now: number) => {
      this.raf = 0;
      if (this.mode !== 'traj' || !this.traj) return;
      const t = Math.max(0, (now - this.t0) / 1000);
      [this.p, this.v, this.a] = this.traj.at(t);
      this.host.frame(this.p, this.v, true);
      if (t < this.traj.T) {
        this.raf = requestAnimationFrame(tick);
        return;
      }
      this.p = this.traj.p1;
      this.mode = 'rest';
      this.traj = null;
      this.v = 0;
      this.a = 0;
      this.host.rest(this.p);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stopLoop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }
}
